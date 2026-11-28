import type { CompiledSchema } from '../model/schema.js';
import type { CompiledField, CompiledRule, Outcome } from '../model/types.js';
import { ruleTargets } from '../model/types.js';

/**
 * The `visible` rules that can hide each declared field, `spec/semantics/rules-v1.md`
 *
 *
 * Data visibility lives only in the hashed rules, and one rule decides a set of fields:
 * `fieldIds` names them, and a rule naming a container decides everything that container
 * declares, so hiding a record hides its members and hiding an array hides its rows' fields
 * Two consumers ask the same question — `is_relevant`
 * through the reader's visibility seam, and the submission projection — so
 * the index is derived once per artifact instead of each of them walking the declarations.
 *
 * An `item`-scoped `visible` rule is refused by the compiler (`RULES-1.1.10`), but a hand-built
 * artifact may still carry one. It cannot answer per row here, so it is indexed against the
 * declaration it names and hides the whole declaration when any row fails: a value the author
 * withheld must never travel, and over-hiding is the fail-closed reading of a shape the
 * artifact should not have produced.
 */

/** The visible rules that reach each declared field, in declaration order. */
export interface VisibilityIndex {
  readonly byField: ReadonlyMap<string, readonly CompiledRule[]>;
}

const INDEXES: WeakMap<CompiledSchema, VisibilityIndex> = new WeakMap();

/** The visibility index of a compiled artifact, derived once per artifact. */
export function artifactVisibility(compiled: CompiledSchema): VisibilityIndex {
  const cached = INDEXES.get(compiled);
  if (cached !== undefined) return cached;
  const index = buildVisibilityIndex(compiled.fields, compiled.rules ?? []);
  INDEXES.set(compiled, index);
  return index;
}

function buildVisibilityIndex(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[],
): VisibilityIndex {
  const declared = declarationsById(fields);
  const byField = new Map<string, CompiledRule[]>();
  const add = (fieldId: string, rule: CompiledRule): void => {
    const named = byField.get(fieldId);
    if (named === undefined) byField.set(fieldId, [rule]);
    else named.push(rule);
  };
  for (const rule of rules) {
    if (rule.kind !== 'visible') continue;
    // An item-scoped rule names its row member in `targetFieldId` (its `fieldId` is the array);
    // a hand-built artifact without one is read as hiding the array it names.
    const targets =
      rule.scope === 'item'
        ? rule.targetFieldId === undefined
          ? ruleTargets(rule)
          : [rule.targetFieldId]
        : ruleTargets(rule);
    for (const target of targets) {
      add(target, rule);
      for (const declaration of declared.get(target) ?? []) addDeclared(declaration, rule, add);
    }
  }
  return { byField };
}

/** Every field a declaration holds, at any nesting level. */
function addDeclared(
  field: CompiledField,
  rule: CompiledRule,
  add: (fieldId: string, rule: CompiledRule) => void,
): void {
  for (const member of field.fields ?? []) {
    add(member.fieldId, rule);
    addDeclared(member, rule, add);
  }
}

/**
 * The declared fields of an artifact by `fieldId`, keeping every declaration one identifier
 * names. makes the identifier unique, but a hand-built artifact that declares
 * two must hide both subtrees rather than take whichever the walk reached first.
 */
function declarationsById(
  fields: readonly CompiledField[],
): ReadonlyMap<string, readonly CompiledField[]> {
  const byId = new Map<string, CompiledField[]>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      const named = byId.get(member.fieldId);
      if (named === undefined) byId.set(member.fieldId, [member]);
      else named.push(member);
      visit(member.fields ?? []);
    }
  };
  visit(fields);
  return byId;
}

/**
 * Whether a `visible` rule reaching this field decided `FAIL`. Only a
 * decided `FAIL` hides: an undecided rule leaves the field visible, because hiding is never
 * used to make an undetermined value disappear. An outcome this artifact states no result
 * for is treated the same way.
 */
export function isHiddenBy(
  index: VisibilityIndex,
  statusOf: (rule: CompiledRule) => Outcome | undefined,
  fieldId: string,
): boolean {
  const rules = index.byField.get(fieldId);
  if (rules === undefined) return false;
  for (const rule of rules) {
    if (statusOf(rule) === 'FAIL') return true;
  }
  return false;
}
