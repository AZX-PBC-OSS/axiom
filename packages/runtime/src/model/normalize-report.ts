import { objectShapeViolation, prototypeOf, setOwn } from '../canonical/restricted.js';

/**
 * Owning normalization for `FieldRef.rowKey: undefined` inside evaluation report trees.
 *
 * `FieldRef.rowKey` accepts `string | number | undefined` for `exactOptionalPropertyTypes: true`
 * ergonomics, while canonical restricted JSON (`canonicalizeRestricted` / `canonicalizeOwned`)
 * strictly refuses `undefined`. Both `sealReport` and `readSealedReport` call this helper so
 * explicit `rowKey: undefined` on `FieldRef` slots normalizes to an omitted key without weakening
 * the canonicaliser or stripping any other `undefined` property, accessor, symbol, or prototype.
 */

function isPlainDataRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = prototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return objectShapeViolation(value) === undefined;
}

function isPlainDenseArray(value: unknown): value is readonly unknown[] {
  if (!Array.isArray(value)) return false;
  if (Reflect.getPrototypeOf(value) !== Array.prototype) return false;
  return objectShapeViolation(value) === undefined;
}

function emptyLike(record: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return prototypeOf(record) === null ? (Object.create(null) as Record<string, unknown>) : {};
}

function cloneRecordReplacing(
  record: Readonly<Record<string, unknown>>,
  replacements: ReadonlyMap<string, unknown>,
): Record<string, unknown> {
  const copy = emptyLike(record);
  for (const key of Object.keys(record)) {
    setOwn(copy, key, replacements.has(key) ? replacements.get(key) : record[key]);
  }
  return copy;
}

function mapArrayIfChanged(
  items: readonly unknown[],
  transform: (item: unknown) => unknown,
): readonly unknown[] {
  let copy: unknown[] | undefined;
  for (let index = 0; index < items.length; index += 1) {
    // Preserve sparse arrays untouched so `copyRestricted` still refuses them.
    if (!Object.hasOwn(items, index)) return items;
    const item = items[index];
    const next = transform(item);
    if (next !== item) {
      copy ??= items.slice();
      copy[index] = next;
    }
  }
  return copy ?? items;
}

/**
 * Omits ONLY an explicit own `rowKey: undefined` on a plain `FieldRef`-shaped record, leaving
 * every other key, non-plain prototype, getter, or symbol intact so downstream validation still
 * enforces the closed profile.
 */
function normalizeFieldRef(value: unknown): unknown {
  if (!isPlainDataRecord(value)) return value;
  if (!Object.hasOwn(value, 'rowKey') || value['rowKey'] !== undefined) return value;
  const copy = emptyLike(value);
  for (const key of Object.keys(value)) {
    if (key === 'rowKey') continue;
    setOwn(copy, key, value[key]);
  }
  return copy;
}

function normalizeFieldRefList(value: unknown): unknown {
  if (!isPlainDenseArray(value)) return value;
  return mapArrayIfChanged(value, normalizeFieldRef);
}

/**
 * Whether a plain record carries the `signature_ref` shape (`coveredTargets` array alongside its
 * required wire members), so we only normalize `coveredTargets` on signature values.
 */
function isSignatureRefLike(record: Readonly<Record<string, unknown>>): boolean {
  return (
    Object.hasOwn(record, 'coveredTargets') &&
    isPlainDenseArray(record['coveredTargets']) &&
    Object.hasOwn(record, 'dataHash') &&
    Object.hasOwn(record, 'schemaVersion')
  );
}

/** Walks wire payloads (values/params) to normalize `coveredTargets[].rowKey: undefined` on `signature_ref`s. */
function normalizeWirePayload(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  try {
    if (isPlainDenseArray(value)) {
      return mapArrayIfChanged(value, (item) => normalizeWirePayload(item, seen));
    }
    if (!isPlainDataRecord(value)) return value;
    if (isSignatureRefLike(value)) {
      const targets = value['coveredTargets'];
      const normalizedTargets = normalizeFieldRefList(targets);
      if (normalizedTargets === targets) return value;
      return cloneRecordReplacing(value, new Map([['coveredTargets', normalizedTargets]]));
    }
    let replacements: Map<string, unknown> | undefined;
    for (const key of Object.keys(value)) {
      const member = value[key];
      const next = normalizeWirePayload(member, seen);
      if (next !== member) {
        replacements ??= new Map();
        replacements.set(key, next);
      }
    }
    return replacements === undefined ? value : cloneRecordReplacing(value, replacements);
  } finally {
    seen.delete(value);
  }
}

function normalizeOperation(value: unknown, seen: WeakSet<object>): unknown {
  if (!isPlainDataRecord(value)) return value;
  let replacements: Map<string, unknown> | undefined;
  if (Object.hasOwn(value, 'ref')) {
    const nextRef = normalizeFieldRef(value['ref']);
    if (nextRef !== value['ref']) {
      replacements ??= new Map();
      replacements.set('ref', nextRef);
    }
  }
  if (Object.hasOwn(value, 'value')) {
    const nextVal = normalizeWirePayload(value['value'], seen);
    if (nextVal !== value['value']) {
      replacements ??= new Map();
      replacements.set('value', nextVal);
    }
  }
  if (Object.hasOwn(value, 'row')) {
    const nextRow = normalizeWirePayload(value['row'], seen);
    if (nextRow !== value['row']) {
      replacements ??= new Map();
      replacements.set('row', nextRow);
    }
  }
  return replacements === undefined ? value : cloneRecordReplacing(value, replacements);
}

function normalizeSuggestion(value: unknown, seen: WeakSet<object>): unknown {
  if (!isPlainDataRecord(value)) return value;
  if (!Object.hasOwn(value, 'operations') || !isPlainDenseArray(value['operations'])) return value;
  const ops = value['operations'];
  const nextOps = mapArrayIfChanged(ops, (op) => normalizeOperation(op, seen));
  if (nextOps === ops) return value;
  return cloneRecordReplacing(value, new Map([['operations', nextOps]]));
}

function normalizeRuleResult(value: unknown, seen: WeakSet<object>): unknown {
  if (!isPlainDataRecord(value)) return value;
  let replacements: Map<string, unknown> | undefined;
  if (Object.hasOwn(value, 'fields')) {
    const nextFields = normalizeFieldRefList(value['fields']);
    if (nextFields !== value['fields']) {
      replacements ??= new Map();
      replacements.set('fields', nextFields);
    }
  }
  if (Object.hasOwn(value, 'suggestions') && isPlainDenseArray(value['suggestions'])) {
    const nextSuggestions = mapArrayIfChanged(value['suggestions'], (s) =>
      normalizeSuggestion(s, seen),
    );
    if (nextSuggestions !== value['suggestions']) {
      replacements ??= new Map();
      replacements.set('suggestions', nextSuggestions);
    }
  }
  if (Object.hasOwn(value, 'value')) {
    const nextVal = normalizeWirePayload(value['value'], seen);
    if (nextVal !== value['value']) {
      replacements ??= new Map();
      replacements.set('value', nextVal);
    }
  }
  if (Object.hasOwn(value, 'params')) {
    const nextParams = normalizeWirePayload(value['params'], seen);
    if (nextParams !== value['params']) {
      replacements ??= new Map();
      replacements.set('params', nextParams);
    }
  }
  return replacements === undefined ? value : cloneRecordReplacing(value, replacements);
}

function normalizeGateItem(value: unknown, seen: WeakSet<object>): unknown {
  if (!isPlainDataRecord(value)) return value;
  let replacements: Map<string, unknown> | undefined;
  if (Object.hasOwn(value, 'fields')) {
    const nextFields = normalizeFieldRefList(value['fields']);
    if (nextFields !== value['fields']) {
      replacements ??= new Map();
      replacements.set('fields', nextFields);
    }
  }
  if (Object.hasOwn(value, 'params')) {
    const nextParams = normalizeWirePayload(value['params'], seen);
    if (nextParams !== value['params']) {
      replacements ??= new Map();
      replacements.set('params', nextParams);
    }
  }
  return replacements === undefined ? value : cloneRecordReplacing(value, replacements);
}

function normalizeGateReport(value: unknown, seen: WeakSet<object>): unknown {
  if (!isPlainDataRecord(value)) return value;
  if (!Object.hasOwn(value, 'items') || !isPlainDenseArray(value['items'])) return value;
  const items = value['items'];
  const nextItems = mapArrayIfChanged(items, (item) => normalizeGateItem(item, seen));
  if (nextItems === items) return value;
  return cloneRecordReplacing(value, new Map([['items', nextItems]]));
}

function normalizeScreenReason(value: unknown, seen: WeakSet<object>): unknown {
  if (!isPlainDataRecord(value)) return value;
  if (!Object.hasOwn(value, 'params')) return value;
  const nextParams = normalizeWirePayload(value['params'], seen);
  if (nextParams === value['params']) return value;
  return cloneRecordReplacing(value, new Map([['params', nextParams]]));
}

function normalizeScreenReport(value: unknown, seen: WeakSet<object>): unknown {
  if (!isPlainDataRecord(value)) return value;
  if (!Object.hasOwn(value, 'reasons') || !isPlainDenseArray(value['reasons'])) return value;
  const reasons = value['reasons'];
  const nextReasons = mapArrayIfChanged(reasons, (reason) => normalizeScreenReason(reason, seen));
  if (nextReasons === reasons) return value;
  return cloneRecordReplacing(value, new Map([['reasons', nextReasons]]));
}

function normalizeDiagnostic(value: unknown, seen: WeakSet<object>): unknown {
  if (!isPlainDataRecord(value)) return value;
  if (!Object.hasOwn(value, 'params')) return value;
  const nextParams = normalizeWirePayload(value['params'], seen);
  if (nextParams === value['params']) return value;
  return cloneRecordReplacing(value, new Map([['params', nextParams]]));
}

function normalizeRecordMap(value: unknown, transform: (entry: unknown) => unknown): unknown {
  if (!isPlainDataRecord(value)) return value;
  let replacements: Map<string, unknown> | undefined;
  for (const key of Object.keys(value)) {
    const entry = value[key];
    const next = transform(entry);
    if (next !== entry) {
      replacements ??= new Map();
      replacements.set(key, next);
    }
  }
  return replacements === undefined ? value : cloneRecordReplacing(value, replacements);
}

/**
 * Normalizes explicit `rowKey: undefined` on `FieldRef` slots inside a report or report body.
 * Returns the original object untouched (zero allocations) when no `FieldRef` carries `rowKey: undefined`.
 */
export function normalizeReportFieldRefs<T>(report: T): T {
  if (!isPlainDataRecord(report)) return report;
  const seen = new WeakSet<object>();
  seen.add(report);
  let replacements: Map<string, unknown> | undefined;
  if (Object.hasOwn(report, 'rules') && isPlainDenseArray(report['rules'])) {
    const nextRules = mapArrayIfChanged(report['rules'], (rule) => normalizeRuleResult(rule, seen));
    if (nextRules !== report['rules']) {
      replacements ??= new Map();
      replacements.set('rules', nextRules);
    }
  }
  if (Object.hasOwn(report, 'gates')) {
    const nextGates = normalizeRecordMap(report['gates'], (gate) =>
      normalizeGateReport(gate, seen),
    );
    if (nextGates !== report['gates']) {
      replacements ??= new Map();
      replacements.set('gates', nextGates);
    }
  }
  if (Object.hasOwn(report, 'screens')) {
    const nextScreens = normalizeRecordMap(report['screens'], (screen) =>
      normalizeScreenReport(screen, seen),
    );
    if (nextScreens !== report['screens']) {
      replacements ??= new Map();
      replacements.set('screens', nextScreens);
    }
  }
  if (Object.hasOwn(report, 'diagnostics') && isPlainDenseArray(report['diagnostics'])) {
    const nextDiagnostics = mapArrayIfChanged(report['diagnostics'], (diagnostic) =>
      normalizeDiagnostic(diagnostic, seen),
    );
    if (nextDiagnostics !== report['diagnostics']) {
      replacements ??= new Map();
      replacements.set('diagnostics', nextDiagnostics);
    }
  }
  if (replacements === undefined) return report;
  // Every normalized key preserves its member type while omitting only `FieldRef.rowKey: undefined`.
  return cloneRecordReplacing(report, replacements) as T;
}
