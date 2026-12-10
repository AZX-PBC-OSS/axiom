import type { CompiledField, CompiledRule } from '../../model/types.js';
import type { ReadRef } from '../../graph/index.js';
import { withheldReference } from './result.js';
import type { PreparedSchema } from './prepare.js';
import type { EvaluationState } from './state.js';

/** One declaration a rule's value derives from, and the row the question is asked of. */
interface DerivationStep {
  readonly fieldId: string;
  /**
   * `true` when the read is one the artifact reports as a read of the row in force, so it is
   * asked about that row. `false` asks the declaration, which is what a neighbour (`$prev`,
   * `$next`) or a comprehension read requires: the read walk reports those unkeyed because the row
   * they name cannot be known statically (`[ACCESS-1.3.4]`).
   */
  readonly ofRow: boolean;
}

/**
 * Whether what a `defaultCompute` would produce derives from a value the evidence may not state,
 * `RULES-2.1.8`.
 *
 * A default's own reads are observed as it runs: a mask lifted only for expressions, a host
 * redaction, a refused read or a `write_only` cell all mark the isolate's disclosure streams, and
 * `eval/rule/pre-override.ts` asks those. A *computed* operand leaves no such mark: the writer that
 * produced it ran before any evidence window opened, and a value a computation derived is reported
 * as the computation's own (`eval/reader/withheld.ts`). The evidence channel is stricter than the
 * report, so this answers that half from the artifact instead: every declaration the default's
 * expression reads, and every declaration the writer of each computed field it reads reads in turn,
 * until nothing is left that the completed visibility answer, the access answer or a host
 * redaction withholds.
 *
 * Only the withhold question depends on the record, so the declarations are derived once per
 * artifact and rule (`derivationStepsOf`) and one call is a flat pass over them. An item default
 * asks this once per row, so rebuilding the graph per row would allocate a set per rule per row.
 *
 * The answer is conservative by construction, and that is the contract: a value derived from a
 * value the report may not quote is one the evidence may not quote, even where the expression
 * folded the withheld operand away.
 */
export function derivesFromWithheld(
  state: EvaluationState,
  visibility: EvaluationState,
  rule: CompiledRule,
): boolean {
  const rowKey = state.currentRowKey;
  for (const step of derivationStepsOf(state.prepared, rule)) {
    if (withheldReference(visibility, 'quote', step.fieldId, step.ofRow ? rowKey : undefined)) {
      return true;
    }
  }
  return false;
}

/**
 * The declarations one rule's value derives from, in the order the walk reaches them.
 *
 * The read graph is the artifact's own: a rule reads declarations, and a writer owns the field it
 * writes, so following both edges closes over every computed value an expression can see. Each
 * edge is followed once per question — for the row in force and for the declaration — because one
 * expression can reach a writer both ways (`$it.f_score` beside `$prev.f_score`), and an answer
 * taken from the keyed visit alone would state the row a neighbour read. Only those two questions
 * exist, so the walk is bounded however the artifact is shaped.
 */
function derivationStepsOf(
  prepared: PreparedSchema,
  rule: CompiledRule,
): readonly DerivationStep[] {
  const perArtifact = DERIVATIONS.get(prepared);
  const cached = perArtifact?.get(rule);
  if (cached !== undefined) return cached;

  const writers = writersByField(prepared);
  const steps: DerivationStep[] = [];
  const reached = new Set<string>();
  const expanded = new Set<string>();
  const answered = new Set<string>();

  /**
   * Records one declaration the walk reached, and the members a read of it quotes.
   *
   * The two facts are kept apart because a container can be reached twice: once as the value a
   * rule quoted, once as the prefix of a member another rule read. Whichever comes first, a
   * quoted read still contributes the members it carries, so the answer does not depend on the
   * order the walk happens to take.
   */
  const reach = (field: CompiledField, ofRow: boolean, quotesMembers: boolean): void => {
    const key = `${ofRow ? 'row:' : 'field:'}${field.fieldId}`;
    if (!reached.has(key)) {
      reached.add(key);
      steps.push({ fieldId: field.fieldId, ofRow });
    }
    if (!quotesMembers || expanded.has(key)) return;
    expanded.add(key);
    for (const member of field.fields ?? []) reach(member, ofRow, quotesMembers);
  };

  /** One rule's own reads. `ofRow` states whether its row-scoped reads name this record's row. */
  const visit = (current: CompiledRule, ofRow: boolean): void => {
    const key = `${ofRow ? 'row:' : 'field:'}${current.ruleId}`;
    if (answered.has(key)) return;
    answered.add(key);
    const references = prepared.ruleFields.get(current) ?? [];
    const quoted = quotedContainersOf(
      prepared,
      references,
      prepared.ruleQuotedFields.get(current) ?? NO_QUOTED_FIELDS,
    );
    for (const reference of references) {
      // A path the artifact does not declare holds no value to withhold: the read is absent or
      // refused, so the evidence states a sentinel rather than a value.
      const field = prepared.fieldById.get(reference.fieldId);
      if (field === undefined) continue;
      const atRow = reference.rowScoped && ofRow;
      reach(field, atRow, quoted.has(reference.fieldId));
      const writer = writers.get(reference.fieldId);
      if (writer === undefined) continue;
      // A row key names one row only within the array that minted it. A writer scoped to another
      // array is asked field-wide, because its rows are not this rule's rows.
      visit(writer, atRow && writer.scope === 'item' && writer.fieldId === current.fieldId);
    }
  };

  visit(rule, true);

  const derived = steps;
  const map = perArtifact ?? new Map<CompiledRule, readonly DerivationStep[]>();
  map.set(rule, derived);
  DERIVATIONS.set(prepared, map);
  return derived;
}

/**
 * The containers one rule quotes as values.
 *
 * Most of this answer comes from the read set: a container beside no member it carries was read
 * whole, while an array binder beside a member names the source of that member read. When an
 * expression reads both a container itself and one member, the container still carries every
 * other member into the value. The read walk's terminal-read set preserves that fact for records
 * and arrays, while excluding an array used only as a comprehension source, which the
 * deduplicated read set alone cannot represent.
 */
function quotedContainersOf(
  prepared: PreparedSchema,
  references: readonly ReadRef[],
  directlyQuoted: ReadonlySet<string>,
): ReadonlySet<string> {
  const read = new Set(references.map((reference) => reference.fieldId));
  const quoted = new Set<string>();
  for (const fieldId of read) {
    const field = prepared.fieldById.get(fieldId);
    if (field?.fields === undefined) continue;
    if (directlyQuoted.has(fieldId) || !carriesReadMember(prepared, field.fields, read)) {
      quoted.add(fieldId);
    }
  }
  return quoted;
}

/** Whether one of these declarations, or a member of one, is a field the read named. */
function carriesReadMember(
  prepared: PreparedSchema,
  declarations: readonly CompiledField[],
  read: ReadonlySet<string>,
): boolean {
  return declarations.some(
    (declaration) =>
      read.has(declaration.fieldId) ||
      carriesReadMember(prepared, prepared.fieldById.get(declaration.fieldId)?.fields ?? [], read),
  );
}

/** A rule with no expression reads quotes no declaration. */
const NO_QUOTED_FIELDS: ReadonlySet<string> = new Set();

/** The declarations each rule's value derives from, derived once per prepared artifact. */
const DERIVATIONS: WeakMap<
  PreparedSchema,
  Map<CompiledRule, readonly DerivationStep[]>
> = new WeakMap();

/** The writer that owns each field's value, derived once per prepared artifact. */
const WRITERS_BY_FIELD: WeakMap<PreparedSchema, ReadonlyMap<string, CompiledRule>> = new WeakMap();

function writersByField(prepared: PreparedSchema): ReadonlyMap<string, CompiledRule> {
  const cached = WRITERS_BY_FIELD.get(prepared);
  if (cached !== undefined) return cached;
  const writers = new Map<string, CompiledRule>();
  for (const rule of prepared.computedOrder ?? []) {
    const owned = rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
    if (owned !== undefined) writers.set(owned, rule);
  }
  WRITERS_BY_FIELD.set(prepared, writers);
  return writers;
}
