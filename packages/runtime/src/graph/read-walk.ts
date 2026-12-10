import { compareCodePoints } from '../expr/strings.js';
import { AxiomError, assertNever } from '../model/errors.js';
import { childNodes } from '../model/expr-children.js';
import { DATASET_BUILTINS, toContextRootKey } from '../model/types.js';
import type {
  CompiledField,
  CompiledRule,
  CompiledSuggestion,
  ExprNode,
  GateItemDeclaration,
} from '../model/types.js';
import type { CompiledSchema } from '../model/schema.js';
import { isContextRootPath } from '../eval/reader.js';
import type { RecordIndex } from '../eval/reader.js';
import { schemaIndex } from './record-index.js';

/**
 * What a set of expressions reads.
 *
 * Three consumers need the same answer: a report states the fields a rule read, the compiler
 * refuses a computed cycle before it can reach a device, and a reactive engine needs the
 * recalculation order. Deriving them in one walk keeps those three from disagreeing about what a
 * rule depends on, and lets an authoring tool ask the same question about a draft that has not
 * compiled.
 */

/**
 * One field a rule read, and whether the read happened through the rule's own item scope.
 * A row-scoped read names a row its result carries; a container-level one does not.
 */
export interface ReadRef {
  readonly fieldId: string;
  readonly rowScoped: boolean;
}

/** The binder names in force, mapped to the declared path each one iterates. */
type BinderOrigins = ReadonlyMap<string, string | undefined>;

/** The implicit binders of an enclosing comprehension or item scope. */
const IMPLICIT_BINDERS: readonly string[] = ['$it', '$prev', '$next'];

/**
 * The declared path a comprehension source iterates, so a member read through its binder is
 * reported as a read of the array the source names. `undefined` where no declaration backs
 * it: a computed list, a context root, or a source that is itself an index.
 */
function sourceOrigin(
  node: ExprNode,
  binders: BinderOrigins,
  index: RecordIndex,
): string | undefined {
  if (node.kind !== 'path') return undefined;
  const segments = node.path.split('.');
  const head = segments[0] ?? '';
  if (head.startsWith('$') || binders.has(head)) {
    const origin = binders.get(head);
    if (origin === undefined) return undefined;
    const rest = segments.slice(1);
    return rest.length === 0 ? origin : `${origin}.${rest.join('.')}`;
  }
  if (isContextRootPath(node.path, index)) return undefined;
  return node.path;
}

/** The record fields and context roots one set of expressions reads. */
export interface CollectedReads {
  readonly reads: readonly ReadRef[];
  readonly contextReads: readonly string[];
}

/** The read facts rule preparation needs, including which paths ended at each declaration. */
export interface CollectedReadDetails extends CollectedReads {
  /** Terminal declarations expressions read as values, excluding ancestors that only carry a path. */
  readonly quotedFields: ReadonlySet<string>;
}

/**
 * Every record field and context root a set of expressions reads, in sorted order.
 *
 * A nested read traverses every container on the way to the member it lands on, and all of them
 * are fields it read: reporting only the outermost would hide the member a `write_only`
 * projection refused, and reporting only the outermost and the innermost would hide a refused
 * container in between. A path read through a comprehension binder is reported against the
 * array the binder iterates, including the binder's own member segments. A `context.` prefix is
 * a root only where the reader resolves one — a declared record field of that name is a field
 * the rule read.
 *
 * This is the one read walk. A compiled artifact reports a rule's dependencies through it, and
 * an authoring tool asks it what a rule would read in a draft that has not compiled, so the two
 * answers cannot disagree about which declaration a path names or which reads are row-scoped.
 */
export function collectReadRefs(
  nodes: readonly ExprNode[],
  index: RecordIndex,
  itemFieldId: string | undefined,
): CollectedReads {
  const { reads, contextReads } = collectReadDetails(nodes, index, itemFieldId);
  return { reads, contextReads };
}

/** The same walk, retaining terminal reads for the evidence derivation's container question. */
export function collectReadDetails(
  nodes: readonly ExprNode[],
  index: RecordIndex,
  itemFieldId: string | undefined,
): CollectedReadDetails {
  const refs = new Map<string, ReadRef>();
  const contextRefs = new Set<string>();
  const quotedFields = new Set<string>();
  const addSegments = (path: string, rowScoped: boolean, quotesValue = true): void => {
    const segments = path.split('.').filter((segment) => segment !== '');
    const terminal = segments.at(-1);
    if (quotesValue && terminal !== undefined) quotedFields.add(terminal);
    for (const segment of segments) {
      refs.set(`${rowScoped ? 'row:' : 'field:'}${segment}`, { fieldId: segment, rowScoped });
    }
  };
  const visitPath = (
    path: string,
    binders: BinderOrigins,
    itemRowInScope: boolean,
    quotesValue = true,
  ): void => {
    const segments = path.split('.');
    const head = segments[0] ?? '';
    const rest = segments.slice(1);
    if (binders.has(head)) {
      const origin = binders.get(head);
      if (origin === undefined) {
        // The binder iterates a list no declaration backs (a computed source), so which field
        // the elements came from is unknown — but the member the expression read still names
        // one, and requires every path read to be reported.
        addSegments(rest.join('.'), false);
        return;
      }
      // The iterated array is a read of the whole container, never of one row's member, so only
      // the binder's own segments carry the row a row-scoped read belongs to. A neighbour binder
      // (`$prev`/`$next`) reads another row's member, and that row's key is not knowable
      // statically, so the read is reported unkeyed rather than against the wrong row.
      // The array a binder iterates is the source of the member reads, not necessarily a value
      // the expression quotes whole. A direct read of that array elsewhere still marks it below.
      addSegments(origin, false, false);
      const rowScoped = itemRowInScope && head === '$it' && origin === itemFieldId;
      if (rest.length === 0) {
        // A bare row binder reads every member the row carries, including computed members.
        // Expanding the declaration is what makes a bare `$it` a writer's self-read and a
        // transitive read of every other computed member, rather than only a container read.
        const prefix = `${origin}.`;
        for (const declaredPath of index.fieldsByPath.keys()) {
          if (declaredPath.startsWith(prefix))
            addSegments(declaredPath.slice(prefix.length), rowScoped);
        }
      }
      addSegments(rest.join('.'), rowScoped);
      return;
    }
    if (head.startsWith('$')) return;
    if (isContextRootPath(path, index)) {
      // A context read is not a record-field read, but it is still a dependency: a session
      // that changes this root must recompute the rules that read it. Dropping the path here
      // would leave the reactive closure blind to `setContext`.
      contextRefs.add(path);
      return;
    }
    addSegments(path, false, quotesValue);
  };
  const visit = (node: ExprNode, binders: BinderOrigins, itemRowInScope: boolean): void => {
    if (typeof node !== 'object' || node === null) {
      throw new AxiomError('ENGINE_ERROR', 'expression node is not an object');
    }
    switch (node.kind) {
      case 'path':
        visitPath(node.path, binders, itemRowInScope);
        return;
      case 'literal':
        return;
      case 'list':
        for (const item of node.items) visit(item, binders, itemRowInScope);
        return;
      case 'comprehension': {
        // A bare source path is iterated, not quoted as a whole row payload. Any other source
        // expression (for example `slice(f_rows, ...)`) consumes its own value reads normally.
        if (node.source.kind === 'path') {
          visitPath(node.source.path, binders, itemRowInScope, false);
        } else {
          visit(node.source, binders, itemRowInScope);
        }
        const origin = sourceOrigin(node.source, binders, index);
        const inner = new Map(binders);
        for (const name of [node.binder.name, ...IMPLICIT_BINDERS]) inner.set(name, origin);
        inner.set('$i', undefined);
        // A comprehension's binders address its own current element, never the enclosing
        // item rule's row, including when both iterate the same declared array.
        if (node.valueExpr !== undefined) visit(node.valueExpr, inner, false);
        if (node.predicate !== undefined) visit(node.predicate, inner, false);
        return;
      }
      case 'call': {
        if (!isExpressionList(node.args)) {
          throw new AxiomError('ENGINE_ERROR', 'expression node has no argument list');
        }
        // A dataset built-in's first argument names a table, not a field,
        // so it is not a read the rule performed and must not appear in its `fields`.
        const start = DATASET_BUILTINS.has(node.op) ? 1 : 0;
        for (const arg of node.args.slice(start)) visit(arg, binders, itemRowInScope);
        return;
      }
      default:
        if (!isExpressionList(node.args)) {
          throw new AxiomError('ENGINE_ERROR', 'expression node has no argument list');
        }
        for (const arg of node.args) visit(arg, binders, itemRowInScope);
    }
  };
  const initial: Map<string, string | undefined> = new Map();
  if (itemFieldId !== undefined) {
    for (const name of IMPLICIT_BINDERS) initial.set(name, itemFieldId);
    initial.set('$i', undefined);
  }
  for (const node of nodes) visit(node, initial, itemFieldId !== undefined);
  return {
    reads: [...refs.values()].sort(
      (a, b) =>
        compareCodePoints(a.fieldId, b.fieldId) ||
        (a.rowScoped === b.rowScoped ? 0 : a.rowScoped ? -1 : 1),
    ),
    contextReads: [...contextRefs].sort(compareCodePoints),
    quotedFields,
  };
}

function isExpressionList(value: unknown): value is readonly ExprNode[] {
  return Array.isArray(value);
}

/**
 * Every expression slot a rule carries, with the artifact path it lives at.
 *
 * This is the one walk: `ruleExpressions` derives the nodes from it, and the submission door's
 * table allow-list reads the same slots with the paths a refusal names. A second hand-written
 * list of slots is how a gate item or a screen reason escaped the walk that the rest of the
 * engine uses, so the slots are enumerated once here and nowhere else.
 */
export interface RuleExpressionSlot {
  readonly node: ExprNode;
  /** The artifact path of the slot, e.g. `$.rules.r_gate.gate.items[0].expr`. */
  readonly path: string;
}

/** Every expression slot one rule carries, in the order the artifact declares them. */
export function ruleExpressionSlots(rule: CompiledRule): readonly RuleExpressionSlot[] {
  const base = `$.rules.${rule.ruleId}`;
  const slots: RuleExpressionSlot[] = [{ node: rule.expr, path: `${base}.expr` }];
  if (rule.referWhen !== undefined) {
    slots.push({ node: rule.referWhen, path: `${base}.referWhen` });
  }
  for (const [name, node] of Object.entries(rule.params ?? {})) {
    slots.push({ node, path: `${base}.params.${name}` });
  }
  for (const [index, reason] of (rule.kind === 'screen' ? (rule.reasons ?? []) : []).entries()) {
    slots.push({ node: reason.when, path: `${base}.reasons[${String(index)}].when` });
    for (const [name, node] of Object.entries(reason.params ?? {})) {
      slots.push({ node, path: `${base}.reasons[${String(index)}].params.${name}` });
    }
  }
  if (rule.gate?.activeWhen !== undefined) {
    slots.push({ node: rule.gate.activeWhen, path: `${base}.gate.activeWhen` });
  }
  for (const [index, item] of (rule.gate?.items ?? []).entries()) {
    slots.push({ node: item.expr, path: `${base}.gate.items[${String(index)}].expr` });
    for (const [name, node] of Object.entries(item.params ?? {})) {
      slots.push({
        node,
        path: `${base}.gate.items[${String(index)}].params.${name}`,
      });
    }
  }
  // An alternative is a change set a host may apply, and its expressions read the record exactly
  // as the rule's own slots do: a value expression may reach a dataset table, and the compiled
  // operation is data the artifact carries.
  slots.push(...suggestionExpressionSlots(rule.suggests, `${base}.suggests`));
  return slots;
}

/**
 * Every expression slot one list of alternatives carries, `RULES-6.1.2`.
 *
 * Only `value` and an `append` template state an expression; `null`, `remove` and a row key are
 * values. A rule's alternatives and a declared option's are the same shape, so one walk answers
 * both and a new operation kind reaches both through the `assertNever` arm.
 */
function suggestionExpressionSlots(
  suggestions: readonly CompiledSuggestion[] | undefined,
  at: string,
): readonly RuleExpressionSlot[] {
  const slots: RuleExpressionSlot[] = [];
  for (const [index, suggestion] of (suggestions ?? []).entries()) {
    for (const [operationIndex, operation] of suggestion.operations.entries()) {
      const operationAt = `${at}[${String(index)}].operations[${String(operationIndex)}]`;
      switch (operation.kind) {
        case 'value':
          slots.push({ node: operation.value, path: `${operationAt}.value` });
          break;
        case 'append':
          for (const [name, node] of Object.entries(operation.row)) {
            slots.push({ node, path: `${operationAt}.row.${name}` });
          }
          break;
        case 'null':
        case 'remove':
        case 'removeRow':
          break;
        default:
          assertNever(operation);
      }
    }
  }
  return slots;
}

/**
 * One expression slot a declared field carries, with the artifact path it lives at and the
 * declaration that carries it.
 *
 * `fieldId` is the field a refusal names, which is the declaration holding the slot rather than a
 * read of it: a table a field's condition names belongs to that field's declaration.
 */
interface FieldExpressionSlot {
  readonly node: ExprNode;
  readonly path: string;
  readonly fieldId: string;
}

/**
 * Every expression one declared field carries: its `rowsFrom` count and every declared option's
 * availability condition, reason arguments and alternatives.
 *
 * These are the expressions the device evaluates outside a rule, so they are the field's own
 * slots for the same reasons a rule's are: a dataset table they name is a table the artifact must
 * pin, and a table it never declares is a read the submission door refuses. Enumerating them here
 * keeps that list from being re-derived wherever a field's reachability is asked for.
 */
function fieldExpressionSlots(field: CompiledField): readonly FieldExpressionSlot[] {
  const base = `$.fields.${field.fieldId}`;
  const slots: FieldExpressionSlot[] = [];
  const add = (slot: RuleExpressionSlot): void => {
    slots.push({ node: slot.node, path: slot.path, fieldId: field.fieldId });
  };
  if (field.rowsFrom !== undefined) add({ node: field.rowsFrom, path: `${base}.rowsFrom` });
  for (const [index, option] of (field.options ?? []).entries()) {
    const at = `${base}.options[${String(index)}]`;
    if (option.availableWhen !== undefined) {
      add({ node: option.availableWhen, path: `${at}.availableWhen` });
    }
    for (const [name, node] of Object.entries(option.unavailableParams ?? {})) {
      add({ node, path: `${at}.unavailableParams.${name}` });
    }
    for (const slot of suggestionExpressionSlots(option.suggests, `${at}.suggests`)) add(slot);
  }
  return slots;
}

/** Every expression slot every declared field carries, at any nesting level. */
export function declaredFieldExpressions(
  fields: readonly CompiledField[],
): readonly FieldExpressionSlot[] {
  const slots: FieldExpressionSlot[] = [];
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      slots.push(...fieldExpressionSlots(member));
      if (member.fields !== undefined) visit(member.fields);
    }
  };
  visit(fields);
  return slots;
}

/**
 * The record fields and context roots one declared field's own expressions read, keyed by the
 * field that carries them.
 *
 * A field's derived entry depends on these reads: an availability condition decides from the
 * record and context, so a write to either moves what the declaring field states. No rule
 * expression names the edge, so a reactive pass cannot see it in the rule closure and would
 * reuse an entry the inputs have moved.
 */
export function declaredFieldReads(compiled: CompiledSchema): ReadonlyMap<
  string,
  {
    readonly fields: readonly string[];
    readonly contextRoots: readonly string[];
  }
> {
  const index = schemaIndex(compiled);
  const reads = new Map<
    string,
    { readonly fields: Set<string>; readonly contextRoots: Set<string> }
  >();
  const visit = (members: readonly CompiledField[], itemFieldId: string | undefined): void => {
    for (const field of members) {
      const collected = collectReadRefs(
        fieldExpressionSlots(field).map((slot) => slot.node),
        index,
        itemFieldId,
      );
      if (collected.reads.length > 0 || collected.contextReads.length > 0) {
        const read = reads.get(field.fieldId) ?? {
          fields: new Set<string>(),
          contextRoots: new Set<string>(),
        };
        for (const ref of collected.reads) read.fields.add(ref.fieldId);
        for (const root of collected.contextReads) {
          read.contextRoots.add(toContextRootKey(root));
        }
        reads.set(field.fieldId, read);
      }
      visit(field.fields ?? [], field.primitive === 'array' ? field.fieldId : itemFieldId);
    }
  };
  visit(compiled.fields, undefined);
  return new Map(
    [...reads].map(
      ([fieldId, read]) =>
        [
          fieldId,
          {
            fields: [...read.fields].sort(compareCodePoints),
            contextRoots: [...read.contextRoots].sort(compareCodePoints),
          },
        ] as const,
    ),
  );
}

/**
 * Every expression slot a rule carries: its own expression, message parameters, a
 * screen's refer condition and declared reasons, every gate item and the condition its
 * gate is switched by — each item's expression and the arguments its message binds — and every
 * expression an alternative's operations carry. A read in any of them is a read the rule
 * performed.
 */
export function ruleExpressions(rule: CompiledRule): readonly ExprNode[] {
  return ruleExpressionSlots(rule).map((slot) => slot.node);
}

/** Every record and context read one rule's expressions make. */
export function ruleReadDetails(
  compiled: CompiledSchema,
  rule: CompiledRule,
): CollectedReadDetails {
  return collectReadDetails(ruleExpressions(rule), schemaIndex(compiled), itemScopeOf(rule));
}

/** The record fields one rule's expressions read. */
export function ruleReads(compiled: CompiledSchema, rule: CompiledRule): readonly ReadRef[] {
  return ruleReadDetails(compiled, rule).reads;
}

/** The declared context roots one rule's expressions read, in code-point order. */
export function ruleContextReads(compiled: CompiledSchema, rule: CompiledRule): readonly string[] {
  return collectReadRefs(ruleExpressions(rule), schemaIndex(compiled), itemScopeOf(rule))
    .contextReads;
}

/** The record fields one gate item reads, reported per row for an item-scoped gate item. */
export function gateItemReads(
  compiled: CompiledSchema,
  rule: CompiledRule,
  item: GateItemDeclaration,
): readonly ReadRef[] {
  const nodes: ExprNode[] = [item.expr, ...Object.values(item.params ?? {})];
  return collectReadRefs(nodes, schemaIndex(compiled), itemScopeOf(rule)).reads;
}

/** The array an item-scoped rule addresses, or `undefined` for every other scope. */
function itemScopeOf(rule: CompiledRule): string | undefined {
  return rule.scope === 'item' ? rule.fieldId : undefined;
}

/** The rule ids a gate rule names through `rule_ok`: its outcome folds theirs. */
export function ruleOkTargets(rule: CompiledRule): readonly string[] {
  const targets = new Set<string>();
  const visit = (node: ExprNode): void => {
    // The walk states only what it looks for; the child list is `childNodes`, so a node kind added
    // to the union reaches this walk without an edit here.
    if (node.kind === 'call' && node.op === 'rule_ok') {
      const [target] = node.args;
      if (target?.kind === 'literal' && typeof target.value === 'string') {
        targets.add(target.value);
      }
    }
    for (const child of childNodes(node)) visit(child);
  };
  for (const node of ruleExpressions(rule)) visit(node);
  return [...targets].sort(compareCodePoints);
}
