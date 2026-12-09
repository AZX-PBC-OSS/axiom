import { DATASET_BUILTINS, isRecord } from '@azx-pbc/axiom-runtime';
import type { ExprNode, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { MalformedCompiledNode, exprNodeOf } from '../expr/boundary.js';
import { ExpressionCompileError } from '../expr/diagnostics.js';
import { checkExpressionBudget, parseExpression } from '../expr/parser.js';
import { checkExpression } from '../expr/typecheck.js';
import type { ComputedFieldIndex, ComputedStatus } from '../expr/values/inline.js';
import { listAt, textAt } from '../document-read.js';

/**
 * The definitions a document states through its `compute` rules.
 *
 * A rule group is keyed by the field it writes. Exactly one pure `compute` writer is a
 * definition; two writers, a `defaultCompute`, an item-scoped writer, or a writer that reads
 * a dataset or a host fact is a status the substitution pass reports rather than a definition
 * it inlines. Reading the authored rule list here keeps that decision independent of the
 * compiled entries, so a slot is checked against the same definition the author wrote.
 */

const HOST_CALLS: ReadonlySet<string> = new Set([
  'has_cap',
  'is_relevant',
  'rule_ok',
  'no_blocking',
  'rule_ok_in',
  'no_blocking_in',
  'required_in',
]);

interface RawDefinition {
  readonly fieldId: string;
  /** The declaration whose value the rule produces: the target member for an item writer. */
  readonly written: string;
  readonly path: string;
  readonly ruleId: string;
  readonly kind: 'compute' | 'defaultCompute';
  readonly scope: string;
  readonly source: unknown;
}

/**
 * One rule that produces a declaration's value, as a check that refuses a second writer sees it.
 *
 * The key is the declaration whose value the rule produces rather than the member it names: an
 * item-scoped writer's `fieldId` is the array it addresses and its `targetFieldId` is the member
 * of one row it writes, which is the value that has an owner.
 */
interface ComputedWriter {
  readonly ruleId: string;
  readonly kind: 'compute' | 'defaultCompute';
}

/** The computed facts of one document: what a slot may inline, and who owns each value. */
export interface ComputedWriterIndex extends ComputedFieldIndex {
  /** The writer of each produced declaration, including the members a produced container carries. */
  readonly writers: ReadonlyMap<string, ComputedWriter>;
}

function readDefinition(rule: Record<string, unknown>, index: number): RawDefinition | undefined {
  const kind = textAt(rule, 'kind');
  if (kind !== 'compute' && kind !== 'defaultCompute') return undefined;
  const fieldId = textAt(rule, 'fieldId');
  const ruleId = textAt(rule, 'ruleId');
  if (fieldId === undefined || ruleId === undefined) return undefined;
  const targetFieldId =
    textAt(rule, 'scope') === 'item' ? textAt(rule, 'targetFieldId') : undefined;
  return {
    fieldId,
    written: targetFieldId ?? fieldId,
    path: `$.rules[${String(index)}].expr`,
    ruleId,
    kind,
    scope: textAt(rule, 'scope') ?? 'field',
    source: rule['expr'],
  };
}

interface ParsedDefinition {
  readonly node: ExprNode;
  readonly offsets: WeakMap<ExprNode, number>;
  readonly powerOperators?: WeakSet<ExprNode>;
  readonly lengthProperties?: WeakSet<ExprNode>;
}

function parseDefinition(source: unknown): ParsedDefinition | undefined {
  try {
    if (typeof source === 'string') {
      const parsed = parseExpression(source);
      return {
        node: parsed.node,
        offsets: parsed.offsets,
        powerOperators: parsed.powerOperators,
        lengthProperties: parsed.lengthProperties,
      };
    }
    if (isRecord(source)) {
      return { node: exprNodeOf(source, 'definition'), offsets: new WeakMap() };
    }
    return undefined;
  } catch (error) {
    if (error instanceof ExpressionCompileError || error instanceof MalformedCompiledNode) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Applies check-time lowerings (`.length` to `len`, string `in` to `contains`) to a pure
 * computed definition before inlining so interval and lint analysis read the canonical form.
 * A definition that fails static checking keeps its parsed tree; its own slot reports the error.
 */
function lowerDefinition(
  parsed: ParsedDefinition,
  declarations: ExpressionDeclarations | undefined,
  allowRegex: boolean,
): ExprNode {
  if (declarations === undefined) return parsed.node;
  try {
    checkExpressionBudget(parsed.node);
    checkExpression(
      declarations,
      parsed.node,
      parsed.offsets,
      { allowRegex },
      parsed.powerOperators,
      parsed.lengthProperties,
    );
  } catch (error) {
    if (!(error instanceof ExpressionCompileError)) throw error;
  }
  return parsed.node;
}

/** The first side condition that makes a computed expression not a pure definition. */
function impurity(node: ExprNode): string | undefined {
  switch (node.kind) {
    case 'literal':
      return undefined;
    case 'path':
      return node.path === 'context' || node.path.startsWith('context.')
        ? `reads the host fact \`${node.path}\``
        : undefined;
    case 'if':
      return 'uses `if`, whose branch is a side condition';
    case 'list': {
      for (const item of node.items) {
        const found = impurity(item);
        if (found !== undefined) return found;
      }
      return undefined;
    }
    case 'comprehension': {
      const source = impurity(node.source);
      if (source !== undefined) return source;
      if (node.valueExpr !== undefined) {
        const value = impurity(node.valueExpr);
        if (value !== undefined) return value;
      }
      return node.predicate === undefined ? undefined : impurity(node.predicate);
    }
    case 'call': {
      if (DATASET_BUILTINS.has(node.op)) {
        return `reads a dataset with \`${node.op}\``;
      }
      if (HOST_CALLS.has(node.op)) {
        return `reads host or session state with \`${node.op}\``;
      }
      for (const arg of node.args) {
        const found = impurity(arg);
        if (found !== undefined) return found;
      }
      return undefined;
    }
    default: {
      for (const arg of node.args) {
        const found = impurity(arg);
        if (found !== undefined) return found;
      }
      return undefined;
    }
  }
}

function statusOf(
  definitions: readonly RawDefinition[],
  declarations: ExpressionDeclarations | undefined,
  allowRegex: boolean,
): ComputedStatus {
  const [only] = definitions;
  if (only === undefined) throw new Error('a computed status needs at least one definition');
  if (definitions.length > 1) {
    return {
      kind: 'multiple',
      fieldId: only.fieldId,
      paths: definitions.map((definition) => definition.path),
    };
  }
  if (only.scope === 'item') {
    return {
      kind: 'impure',
      fieldId: only.fieldId,
      path: only.path,
      ruleId: only.ruleId,
      reason: 'writes one row member rather than a field the substitution can address',
    };
  }
  if (only.kind !== 'compute') {
    return {
      kind: 'impure',
      fieldId: only.fieldId,
      path: only.path,
      ruleId: only.ruleId,
      reason: 'is a `defaultCompute` writer, whose value a host override can replace',
    };
  }
  const parsed = parseDefinition(only.source);
  if (parsed === undefined) {
    return {
      kind: 'unparsed',
      fieldId: only.fieldId,
      path: only.path,
      ruleId: only.ruleId,
      reason: 'it is not an expression this compiler can read',
    };
  }
  const reason = impurity(parsed.node);
  if (reason !== undefined) {
    return {
      kind: 'impure',
      fieldId: only.fieldId,
      path: only.path,
      ruleId: only.ruleId,
      reason,
    };
  }
  const expr = lowerDefinition(parsed, declarations, allowRegex);
  return {
    kind: 'pure',
    definition: {
      fieldId: only.fieldId,
      path: only.path,
      ruleId: only.ruleId,
      expr,
    },
  };
}

/** Index the document's computed writers, in declaration order. */
export function computedFieldIndex(
  document: Record<string, unknown>,
  declarations?: ExpressionDeclarations,
  allowRegex = true,
): ComputedWriterIndex {
  const grouped = new Map<string, RawDefinition[]>();
  listAt(document, 'rules').forEach((rule, index) => {
    if (!isRecord(rule)) return;
    const definition = readDefinition(rule, index);
    if (definition === undefined) return;
    const list = grouped.get(definition.fieldId) ?? [];
    list.push(definition);
    grouped.set(definition.fieldId, list);
  });
  const definitions = new Map<string, ComputedStatus>();
  const writers = new Map<string, ComputedWriter>();
  for (const [fieldId, group] of grouped) {
    definitions.set(fieldId, statusOf(group, declarations, allowRegex));
    // Every writer's own target is recorded, because two item-scoped writers of one array write
    // different members and each owns its own. Two writers of one value are refused by their own
    // check, which names both rules; the first entry still answers who owns it, so a second writer
    // is never reported as no writer at all.
    for (const definition of group) {
      if (writers.has(definition.written)) continue;
      writers.set(definition.written, { ruleId: definition.ruleId, kind: definition.kind });
    }
  }
  // A produced container carries its members, so its writer owns those values too. Propagate the
  // nearest writer down the declaration tree; an exact writer wins where an invalid document has
  // both, which the duplicate-writer check already names rather than leaving this index to choose.
  const inheritWriters = (
    fields: readonly unknown[],
    inherited: ComputedWriter | undefined,
  ): void => {
    for (const field of fields) {
      if (!isRecord(field)) continue;
      const fieldId = textAt(field, 'fieldId');
      const own = fieldId === undefined ? undefined : writers.get(fieldId);
      const owner = own ?? inherited;
      if (fieldId !== undefined && own === undefined && owner !== undefined) {
        writers.set(fieldId, owner);
      }
      inheritWriters(listAt(field, 'fields'), owner);
    }
  };
  inheritWriters(listAt(document, 'fields'), undefined);
  return { definitions, writers };
}
