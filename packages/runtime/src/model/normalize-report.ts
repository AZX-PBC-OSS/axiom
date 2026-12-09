import { objectShapeViolation, prototypeOf, setOwn } from '../canonical/restricted.js';
import { assertNever } from './errors.js';
import type {
  EvaluatedSuggestion,
  FieldRef,
  GateItemResult,
  GateReport,
  GatesReport,
  ReportFacts,
  RuleResult,
  SuggestedOperation,
} from './types.js';

/**
 * Known-slot normalization for `FieldRef.rowKey: undefined` inside evaluation reports.
 *
 * `FieldRef.rowKey` accepts `string | number | undefined` for `exactOptionalPropertyTypes: true`
 * ergonomics, while canonical restricted JSON (`canonicalizeRestricted` / `canonicalizeOwned`)
 * strictly refuses `undefined`. Only the three `FieldRef` slots declared on `EvaluationReport`
 * (`rules[].fields`, `rules[].suggestions[].operations[].ref`, and `gates[id].items[].fields`)
 * are normalized; every other `undefined` property, extra member, accessor, symbol, sparse array,
 * or non-plain prototype is left untouched by this module.
 *
 * The two doors have distinct downstream contracts and paired helper walks:
 * - `normalizeSealedReportFieldRefs` (untyped `unknown` walk) runs ahead of `copyRestricted` in
 *   `readSealedReport`, where untrusted offline input is re-checked and any extra member,
 *   accessor, symbol, sparse array, non-plain prototype, or other `undefined` property is refused.
 * - `normalizeReportBody` (typed `ReportFacts` walk) runs ahead of `canonicalHashOwned` in
 *   `sealReport`, which trusts the producer contract and hashes own enumerable data without
 *   re-running the restricted-profile shape checks (still refusing `undefined` values).
 *
 * Both walks cover the same three `FieldRef` slots; adding a new `FieldRef` slot to
 * `EvaluationReport` requires updating both the typed and unknown helpers together.
 */

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = prototypeOf(value);
  return (
    (proto === Object.prototype || proto === null) && objectShapeViolation(value) === undefined
  );
}

function isPlainDenseArray(value: unknown): value is readonly unknown[] {
  return (
    Array.isArray(value) &&
    Reflect.getPrototypeOf(value) === Array.prototype &&
    objectShapeViolation(value) === undefined
  );
}

function mapArrayIfChanged<T>(items: readonly T[], transform: (item: T) => T): readonly T[] {
  let copy: T[] | undefined;
  for (const [index, item] of items.entries()) {
    if (!Object.hasOwn(items, index)) return items;
    const next = transform(item);
    if (next !== item) {
      copy ??= items.slice();
      copy[index] = next;
    }
  }
  return copy ?? items;
}

function isFieldRefWithUndefinedRowKey(
  value: unknown,
): value is { readonly fieldId: string; readonly rowKey: undefined } {
  return (
    isPlainObject(value) &&
    Object.hasOwn(value, 'rowKey') &&
    value['rowKey'] === undefined &&
    Object.keys(value).length === 2 &&
    typeof value['fieldId'] === 'string'
  );
}

function normalizeFieldRef(ref: FieldRef): FieldRef {
  return isFieldRefWithUndefinedRowKey(ref) ? { fieldId: ref.fieldId } : ref;
}

function normalizeOperation(operation: SuggestedOperation): SuggestedOperation {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove': {
      const ref = normalizeFieldRef(operation.ref);
      return ref === operation.ref ? operation : { ...operation, ref };
    }
    case 'append':
    case 'removeRow':
      return operation;
    default:
      return assertNever(operation);
  }
}

function normalizeSuggestion(suggestion: EvaluatedSuggestion): EvaluatedSuggestion {
  const operations = mapArrayIfChanged(suggestion.operations, normalizeOperation);
  return operations === suggestion.operations ? suggestion : { ...suggestion, operations };
}

function normalizeRule(rule: RuleResult): RuleResult {
  const fields =
    rule.fields === undefined ? undefined : mapArrayIfChanged(rule.fields, normalizeFieldRef);
  const suggestions =
    rule.suggestions === undefined
      ? undefined
      : mapArrayIfChanged(rule.suggestions, normalizeSuggestion);
  if (fields === rule.fields && suggestions === rule.suggestions) return rule;
  return {
    ...rule,
    ...(fields === undefined ? {} : { fields }),
    ...(suggestions === undefined ? {} : { suggestions }),
  };
}

function normalizeGateItem(item: GateItemResult): GateItemResult {
  if (item.fields === undefined) return item;
  const fields = mapArrayIfChanged(item.fields, normalizeFieldRef);
  return fields === item.fields ? item : { ...item, fields };
}

function normalizeGate(gate: GateReport): GateReport {
  if (!('items' in gate)) return gate;
  const items = mapArrayIfChanged(gate.items, normalizeGateItem);
  return items === gate.items ? gate : { ...gate, items };
}

function normalizeGates(gates: GatesReport): GatesReport {
  let copy: Record<string, GateReport> | undefined;
  for (const key of Object.keys(gates)) {
    const gate = gates[key];
    if (gate === undefined) continue;
    const next = normalizeGate(gate);
    if (next !== gate) {
      copy ??= { ...gates };
      setOwn(copy, key, next);
    }
  }
  return copy ?? gates;
}

/**
 * Normalizes explicit `rowKey: undefined` on the known `FieldRef` slots of a typed report body.
 * Returns `body` untouched with zero allocations when no `FieldRef` carries `rowKey: undefined`.
 */
export function normalizeReportBody(body: ReportFacts): ReportFacts {
  const rules = mapArrayIfChanged(body.rules, normalizeRule);
  const gates = body.gates === undefined ? undefined : normalizeGates(body.gates);
  if (rules === body.rules && gates === body.gates) return body;
  return {
    ...body,
    rules,
    ...(gates === undefined ? {} : { gates }),
  };
}

function replaceOwn(
  record: Readonly<Record<string, unknown>>,
  key: string,
  next: unknown,
): Record<string, unknown> {
  const copy: Record<string, unknown> = prototypeOf(record) === null ? Object.create(null) : {};
  for (const existing of Object.keys(record)) {
    setOwn(copy, existing, existing === key ? next : record[existing]);
  }
  return copy;
}

function normalizeOwnSlot(
  record: Readonly<Record<string, unknown>>,
  key: string,
  transform: (member: unknown) => unknown,
): Readonly<Record<string, unknown>> {
  if (!Object.hasOwn(record, key)) return record;
  const current = record[key];
  const next = transform(current);
  return next === current ? record : replaceOwn(record, key, next);
}

function normalizeUnknownFieldRef(value: unknown): unknown {
  return isFieldRefWithUndefinedRowKey(value) ? { fieldId: value.fieldId } : value;
}

function normalizeUnknownFieldRefList(value: unknown): unknown {
  return isPlainDenseArray(value) ? mapArrayIfChanged(value, normalizeUnknownFieldRef) : value;
}

function normalizeUnknownOperation(value: unknown): unknown {
  if (!isPlainObject(value)) return value;
  const kind = value['kind'];
  if (kind !== 'value' && kind !== 'null' && kind !== 'remove') return value;
  return normalizeOwnSlot(value, 'ref', normalizeUnknownFieldRef);
}

function normalizeUnknownSuggestion(value: unknown): unknown {
  if (!isPlainObject(value)) return value;
  return normalizeOwnSlot(value, 'operations', (ops) =>
    isPlainDenseArray(ops) ? mapArrayIfChanged(ops, normalizeUnknownOperation) : ops,
  );
}

function normalizeUnknownRule(value: unknown): unknown {
  if (!isPlainObject(value)) return value;
  const withFields = normalizeOwnSlot(value, 'fields', normalizeUnknownFieldRefList);
  return normalizeOwnSlot(withFields, 'suggestions', (suggestions) =>
    isPlainDenseArray(suggestions)
      ? mapArrayIfChanged(suggestions, normalizeUnknownSuggestion)
      : suggestions,
  );
}

function normalizeUnknownGateItem(value: unknown): unknown {
  if (!isPlainObject(value)) return value;
  return normalizeOwnSlot(value, 'fields', normalizeUnknownFieldRefList);
}

function normalizeUnknownGate(value: unknown): unknown {
  if (!isPlainObject(value)) return value;
  return normalizeOwnSlot(value, 'items', (items) =>
    isPlainDenseArray(items) ? mapArrayIfChanged(items, normalizeUnknownGateItem) : items,
  );
}

function normalizeUnknownGates(value: unknown): unknown {
  if (!isPlainObject(value)) return value;
  let current: Readonly<Record<string, unknown>> = value;
  for (const key of Object.keys(value)) {
    const entry = value[key];
    const next = normalizeUnknownGate(entry);
    if (next !== entry) current = replaceOwn(current, key, next);
  }
  return current;
}

/**
 * Normalizes explicit `rowKey: undefined` on the three known `FieldRef` slots of an untrusted
 * report record before `copyRestricted` validates and copies the tree.
 */
export function normalizeSealedReportFieldRefs(
  record: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const withRules = normalizeOwnSlot(record, 'rules', (rules) =>
    isPlainDenseArray(rules) ? mapArrayIfChanged(rules, normalizeUnknownRule) : rules,
  );
  return normalizeOwnSlot(withRules, 'gates', normalizeUnknownGates);
}
