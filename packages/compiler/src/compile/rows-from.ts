import type { CompiledRule, ExprNode } from '@azx-pbc/axiom-runtime';
import { collectReadRefs, recordIndexFromDeclarations } from '@azx-pbc/axiom-runtime';
import { compileExpressionSlot } from './expression.js';
import { refuse } from './compilation.js';
import { crossCheckExpression } from './cross-checks.js';
import { crossCheckOptionCodes } from './option-codes.js';
import type { Compilation } from './compilation.js';
import { fieldDeclarations, textAt } from '../schema/document.js';
import { typeName } from '../expr/typecheck.js';

/**
 * The `rowsFrom` expression of one array, `MODEL-2.1.22`.
 *
 * The expected row count is an Expr v1 integer expression evaluated in the array's scope. It is
 * a decided fact rather than a rule, so it travels on the field: the compiler types it, refuses
 * one that reads the array it sizes, and refuses a cycle through other `rowsFrom` members. The
 * runtime evaluates it once per record and folds a difference into readiness as a blocker.
 */
export interface CompiledRowsFrom {
  readonly expr: ExprNode;
  /** The authored text, so a blocker can state the source the author wrote. */
  readonly source: string;
}

/** Every field read an expression states, by `fieldId`. */
function readsOf(
  expressions: readonly ExprNode[],
  index: ReturnType<typeof recordIndexFromDeclarations>,
  itemFieldId?: string,
): readonly string[] {
  return collectReadRefs(expressions, index, itemFieldId).reads.map((ref) => ref.fieldId);
}

/** Whether one field's computed writer reads `target`, following further writers transitively. */
function writerReaches(
  target: string,
  start: readonly string[],
  writerReads: ReadonlyMap<string, readonly string[]>,
): string | undefined {
  const seen = new Set<string>();
  const queue = [...start];
  while (queue.length > 0) {
    const field = queue.shift();
    if (field === undefined || seen.has(field)) continue;
    seen.add(field);
    const writer = writerReads.get(field);
    if (writer === undefined) continue;
    if (writer.includes(target)) return field;
    queue.push(...writer);
  }
  return undefined;
}

/**
 * Compiles and checks every `rowsFrom` slot, returning the AST and source per array field.
 *
 * A refusal names the member and the repair: a non-integer expression, an expression that reads
 * the array it sizes (directly or through a computed writer), a cycle through other `rowsFrom`
 * members, and a negative integer literal. The runtime owns a negative value an expression
 * computes and the admitted ceiling.
 */
export function compileRowsFrom(
  compilation: Compilation,
  document: Record<string, unknown>,
  rules: readonly CompiledRule[],
): ReadonlyMap<string, CompiledRowsFrom> {
  const declarations = fieldDeclarations(document);
  const index = recordIndexFromDeclarations(compilation.declarations.fields ?? [], undefined);
  const compiled = new Map<string, CompiledRowsFrom>();
  for (const [fieldId, declaration] of declarations) {
    const raw = declaration.field['rowsFrom'];
    if (raw === undefined) continue;
    const at = `${declaration.path}.rowsFrom`;
    if (textAt(declaration.field, 'primitive') !== 'array') {
      refuse(
        compilation,
        'SCHEMA_INVALID',
        at,
        `\`rowsFrom\` sizes an \`array\` field; \`${fieldId}\` is a \`${String(textAt(declaration.field, 'primitive'))}\` value — move the member to the array it describes`,
      );
      continue;
    }
    if (declaration.rowArray !== undefined) {
      refuse(
        compilation,
        'INVALID_RULE_SCOPE',
        at,
        `\`rowsFrom\` on array \`${fieldId}\` sizes an array declared inside array \`${String(declaration.rowArray)}\`; v1 addresses no row for a nested array, so move the array to the top level`,
      );
      continue;
    }
    if (typeof raw !== 'string') {
      // A compiled form reaches this pass only from a caller that already produced it; the
      // authored door is a string, and the compiled artifact carries the AST.
      continue;
    }
    const slot = compileExpressionSlot(compilation, raw, at);
    if (slot === undefined) continue;
    // `rowsFrom` is authored Expr v1, so a rule reference, a step fold or an option code in it
    // earns the same checks it would in a rule: the slot is not exempt because it sizes rows.
    crossCheckExpression(compilation, at, slot.node, undefined, compilation.layoutTargets);
    crossCheckOptionCodes(compilation, at, slot.node, undefined);
    if (
      slot.type.kind !== 'primitive' ||
      slot.type.primitive !== 'integer' ||
      slot.type.nullable === true
    ) {
      refuse(
        compilation,
        'TYPE_MISMATCH',
        at,
        `\`rowsFrom\` on array \`${fieldId}\` is ${typeName(slot.type)}; it must be an integer expression such as \`f_pet_count\`, \`len(f_pet_names)\` or \`f_adults + f_children\``,
      );
      continue;
    }
    if (
      slot.node.kind === 'literal' &&
      typeof slot.node.value === 'number' &&
      slot.node.value < 0
    ) {
      refuse(
        compilation,
        'SCHEMA_INVALID',
        at,
        `\`rowsFrom\` on array \`${fieldId}\` is the negative literal ${String(slot.node.value)}; a row count cannot be negative — state a non-negative integer expression`,
      );
      continue;
    }
    const reads = readsOf([slot.node], index);
    if (reads.includes(fieldId)) {
      refuse(
        compilation,
        'SCHEMA_INVALID',
        at,
        `\`rowsFrom\` on array \`${fieldId}\` reads the array it sizes (\`${raw}\`); a count cannot be derived from the rows it creates — read an integer field or the length of a different list`,
      );
      continue;
    }
    compiled.set(fieldId, { expr: slot.node, source: raw });
  }

  // A computed field the expression reads may itself read the sized array. The writer map makes
  // that transitive read a refusal rather than a count that depends on the rows it produces.
  const writerReads = new Map<string, readonly string[]>();
  for (const rule of rules) {
    if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') continue;
    const written = rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
    if (written === undefined) continue;
    const reads = readsOf(
      [rule.expr, ...Object.values(rule.params ?? {})],
      index,
      rule.scope === 'item' ? rule.fieldId : undefined,
    );
    writerReads.set(written, [...(writerReads.get(written) ?? []), ...reads]);
  }
  for (const [fieldId, rowsFrom] of compiled) {
    const at = `${declarations.get(fieldId)?.path ?? '$.fields'}.rowsFrom`;
    const reached = writerReaches(fieldId, readsOf([rowsFrom.expr], index), writerReads);
    if (reached !== undefined) {
      refuse(
        compilation,
        'SCHEMA_INVALID',
        at,
        `\`rowsFrom\` on array \`${fieldId}\` reads \`${reached}\`, whose writer reads \`${fieldId}\`; a count cannot depend on the rows it creates — state an integer field or another list's length`,
      );
    }
  }

  // A cycle through row counts: f_a sizes from f_b and f_b sizes from f_a. The walk states the
  // field it returned to, so the refusal names the loop rather than one edge of it.
  const rowsFromReads = new Map<string, readonly string[]>();
  for (const [fieldId, rowsFrom] of compiled) {
    rowsFromReads.set(fieldId, readsOf([rowsFrom.expr], index));
  }
  const visitCycle = (origin: string): string[] | undefined => {
    const path: string[] = [];
    const seen = new Set<string>();
    const walk = (fieldId: string): string[] | undefined => {
      if (fieldId === origin && path.length > 0) return [...path, fieldId];
      if (seen.has(fieldId)) return undefined;
      seen.add(fieldId);
      path.push(fieldId);
      for (const read of rowsFromReads.get(fieldId) ?? []) {
        if (!rowsFromReads.has(read)) continue;
        const found = walk(read);
        if (found !== undefined) return found;
      }
      path.pop();
      return undefined;
    };
    return walk(origin);
  };
  const reported = new Set<string>();
  for (const fieldId of compiled.keys()) {
    const cycle = visitCycle(fieldId);
    if (cycle === undefined) continue;
    const key = [...cycle].sort().join(',');
    if (reported.has(key)) continue;
    reported.add(key);
    refuse(
      compilation,
      'CYCLE_DETECTED',
      `${declarations.get(fieldId)?.path ?? '$.fields'}.rowsFrom`,
      `\`rowsFrom\` on array \`${fieldId}\` forms a cycle through ${cycle.map((id) => `\`${id}\``).join(' → ')}; one array's expected count must not depend on another count that depends on it`,
    );
  }
  return compiled;
}

/** The compiled `rowsFrom` slots attached to the field tree the artifact is narrowed from. */
export function withRowsFrom(
  fields: unknown,
  compiled: ReadonlyMap<string, CompiledRowsFrom>,
): unknown {
  if (!Array.isArray(fields)) return fields;
  return fields.map((field) => {
    if (typeof field !== 'object' || field === null || Array.isArray(field)) return field;
    const record = field as Record<string, unknown>;
    const fieldId = typeof record['fieldId'] === 'string' ? record['fieldId'] : undefined;
    const slot = fieldId === undefined ? undefined : compiled.get(fieldId);
    const nested = withRowsFrom(record['fields'], compiled);
    return {
      ...record,
      ...(slot === undefined ? {} : { rowsFrom: slot.expr, rowsFromSource: slot.source }),
      ...(Array.isArray(record['fields']) ? { fields: nested } : {}),
    };
  });
}
