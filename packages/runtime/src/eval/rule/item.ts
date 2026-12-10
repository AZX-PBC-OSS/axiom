import { AxiomError } from '../../model/errors.js';
import type {
  CompiledField,
  CompiledRule,
  Outcome,
  RuleResult,
  WireValue,
} from '../../model/types.js';
import { isUndetermined, UNKNOWN } from '../../model/types.js';
import { isWireArray } from '../../model/values.js';
import { rowKeyToken } from '../../model/wire.js';
import { addressingOfItems, addressingOfReadRows, rowKeyOfItem } from '../addressing.js';
import type { ArrayAddressing } from '../addressing.js';
import { BudgetExceededError } from '../budget.js';
import type { PreOverrideDefaultEvidence } from '../default-evidence.js';
import { valueOf } from '../expr/value.js';
import { bindRow, clearRow, statedRowKey } from './current-row.js';
import { recordDiagnostic, recordEngineError } from './diagnostics.js';
import { markComputedUndetermined } from './compute.js';
import {
  baseResult,
  failedResult,
  NO_PARAMS,
  outcomeResult,
  rowIdentityStateable,
} from './result.js';
import type { EvaluationState } from './state.js';

export interface ItemRuleOutcome {
  readonly results: readonly RuleResult[];
  readonly overridden?: ReadonlySet<RuleResult>;
  readonly preOverrideDefaults?: ReadonlyMap<RuleResult, PreOverrideDefaultEvidence>;
}

/** What one row's body produced, beyond its report result. */
export interface ItemRowBody {
  readonly result: RuleResult;
  readonly overridden?: true;
  readonly preOverrideDefault?: PreOverrideDefaultEvidence;
}

/**
 * One `item`-scoped rule evaluated once per row of the array it addresses,
 * Each result and diagnostic names the row by its natural or assigned key, so a
 * host can map it to one row without relying on array position.
 */
export function evaluateItemRule(
  state: EvaluationState,
  rule: CompiledRule,
  evaluateBody: (rule: CompiledRule) => ItemRowBody,
): ItemRuleOutcome {
  if (rule.kind === 'gate' || rule.kind === 'screen') {
    throw new AxiomError(
      'ENGINE_ERROR',
      `an item-scoped ${rule.kind} rule has no per-row report section`,
      rule.ruleId,
    );
  }
  const fieldId = rule.fieldId;
  if (fieldId === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'an item-scoped rule declares the array field it addresses',
      rule.ruleId,
    );
  }
  const arrayPath = state.reader.declarationPathOf(fieldId);
  // An item rule answers one row at a time, so it reads the rows rather than the container value:
  // a row-exact restriction is that row's answer and leaves its siblings decided
  // (`[ACCESS-1.3.1]`). A redacted array, or one whose rows the record cannot name, is still
  // refused or deferred whole by that read.
  const read = state.reader.readRows(arrayPath);
  const array = read.evaluated;
  // an absent or `null` list is undetermined, never an empty one, and a
  // redacted one is computed elsewhere. No row exists to carry such a result, so the
  // rule reports once against its array instead of inventing rows.
  if (array.kind === 'absent' || (array.kind === 'value' && array.value === null)) {
    reportRequiredUnknown(state, rule);
    return { results: [outcomeResult(state, rule, 'UNKNOWN')] };
  }
  if (array.kind === 'value' && isUndetermined(array.value)) {
    reportRequiredUnknown(state, rule);
    return { results: [outcomeResult(state, rule, array.value.undetermined)] };
  }
  if (array.kind !== 'value' || !isWireArray(array.value)) {
    throw new AxiomError('ENGINE_ERROR', `${fieldId} is not a list`, arrayPath);
  }
  // The item scope binds one element per row, so it is held to the same source cap a
  // comprehension is: a hostile record is refused before an unbounded binding list exists.
  state.evaluator.refuseElements(array.value.length);
  const field = state.reader.index.fieldsByPath.get(arrayPath);
  if (field === undefined || field.primitive !== 'array') {
    throw new AxiomError('ENGINE_ERROR', `${fieldId} is not a declared array`, arrayPath);
  }
  // A row-exact read states the key of each row whose key it had to remove to deliver the row
  // (`ACCESS-1.3.4`). Without that identity a withheld natural key would leave the whole array
  // unaddressable and no rule about it could decide.
  const addressing =
    read.rowKeys === undefined
      ? addressingOfItems(field, array.value, state.reader.index.assignedRowKeys?.(field.fieldId))
      : addressingOfReadRows(field, array.value, read.rowKeys);
  // The one row-identity contract: a duplicate key is data the record carries, so it is
  // answered per row with the key the record states. A duplicate is never collapsed into one
  // undifferentiated engine error, and it is never refused at open (`IDENT-2.1.9`).
  if (addressing.outcome === 'duplicate') {
    return {
      results: duplicateRowResults(
        state,
        rule,
        field,
        array.value,
        read.rowKeys,
        addressing.rowKey,
      ),
    };
  }
  if (addressing.outcome !== 'addressed') {
    return { results: [identityRefusalResult(state, rule, field, addressing)] };
  }
  // An item rule answers once per row, so its row count is the block of report entries it is
  // about to allocate. Checking before mapping keys or row wrappers refuses an over-ceiling
  // array before allocating row-key, row-wrapper, or report arrays.
  state.evaluator.ensureDecisionRoom(array.value.length, 'item rule');
  const rowKeys = addressing.rows.map((row) => row.rowKey);
  // A declared row is a closed record: its members are the array's declared fields, in
  // declaration order, whether or not this row stated each one. Carrying them lets an item
  // rule ask `keys($it)` without inferring a type from the row's current enumerable keys.
  const rowMemberNames = field.fields?.map((member) => member.fieldId) ?? [];
  const elements = array.value.map((item) => {
    const evaluated = valueOf(item);
    return rowMemberNames.length === 0
      ? evaluated
      : {
          ...evaluated,
          closedMembers: rowMemberNames,
        };
  });
  // The read states the members each row withheld, including sideband a computed writer carried
  // through the overlay. A row no longer carries those members, so the binder must answer
  // `UNKNOWN` rather than the absence their removal would state. The ordered array aligns with
  // `elements`, which is what a scope reading `$prev`/`$next` needs.
  const withheld =
    array.withheldRows ?? rowKeys.map((rowKey) => state.reader.withheldAt(arrayPath, rowKey));
  // The same read states the members a writer could not produce, with the sentinel each one
  // answers. It is per row like `withheld`, but its answer is the sentinel itself, so a row's
  // `DEFERRED` member never becomes another row's `UNKNOWN` or the array's undecided state.
  const undetermined = array.undeterminedRows;
  const targetRow = state.targetRow?.rule === rule ? state.targetRow : undefined;
  let start = 0;
  let end = elements.length;
  if (targetRow !== undefined) {
    // Strict equality keeps wire types apart (for example `1` vs `'1'`) while retaining full-array
    // `elements`, `withheld`, and `undetermined` indices for `$i`, `$prev`, and `$next`.
    const matched = rowKeys.findIndex((key) => key === targetRow.rowKey);
    if (matched < 0) return { results: [] };
    start = matched;
    end = matched + 1;
  }
  const results: RuleResult[] = [];
  let overridden: Set<RuleResult> | undefined;
  let preOverrideDefaults: Map<RuleResult, PreOverrideDefaultEvidence> | undefined;
  for (let index = start; index < end; index += 1) {
    const rowKey = rowKeys[index];
    if (rowKey === undefined) continue;
    // The rule decides for this row whatever its key's access says; only the key's spelling is
    // the access answer's to refuse (`ACCESS-1.3.4`). Row-scoped redaction withholds this key
    // without withholding a sibling's identity.
    bindRow(state, rowKey, rowIdentityStateable(state, field, rowKey));
    const ref = { fieldId, rowKey };
    // A scalar element has no member walk to strip it. Answer the row itself before its raw value
    // reaches an expression; a record row's own restriction is already carried by its cell walk.
    if (state.reader.isRedacted(ref)) {
      state.reader.noteRedactedInput();
      results.push(outcomeResult(state, rule, 'DEFERRED'));
      clearRow(state);
      continue;
    }
    if (!state.reader.isReadable(ref)) {
      state.reader.recordDenied(fieldId, rowKey);
      if (rule.kind === 'required') reportRequiredUnknown(state, rule);
      if (rule.kind === 'compute') markComputedUndetermined(state, rule, UNKNOWN);
      results.push(outcomeResult(state, rule, 'UNKNOWN'));
      clearRow(state);
      continue;
    }
    try {
      const body = state.evaluator.withItemScope(
        arrayPath,
        elements,
        index,
        () => evaluateBody(rule),
        withheld,
        undetermined,
      );
      results.push(body.result);
      if (body.overridden === true) {
        overridden ??= new Set();
        overridden.add(body.result);
      }
      if (body.preOverrideDefault !== undefined) {
        preOverrideDefaults ??= new Map();
        preOverrideDefaults.set(body.result, body.preOverrideDefault);
      }
    } catch (error) {
      if (!(error instanceof AxiomError)) throw error;
      // A budget refusal belongs to the rule's evaluation, not to the row that happened to cross
      // it. Continuing would repeat an exhausted allowance on every remaining row and turn one
      // loud refusal into thousands of duplicate results and diagnostics.
      if (error instanceof BudgetExceededError) throw error;
      // One row's expression raising decides that row only; the other
      // rows were never the same claim.
      recordEngineError(state, rule.ruleId, error);
      // A computed write that raised has no value for this row: record the row's
      // undetermined entry so a read of its target can never fall through to the submission.
      if (rule.kind === 'compute') markComputedUndetermined(state, rule, UNKNOWN);
      results.push(failedResult(state, rule));
    } finally {
      clearRow(state);
    }
  }
  return {
    results,
    ...(overridden === undefined ? {} : { overridden }),
    ...(preOverrideDefaults === undefined ? {} : { preOverrideDefaults }),
  };
}

/** A `required` rule that could not read its rows is unsatisfied and says why (). */
function reportRequiredUnknown(state: EvaluationState, rule: CompiledRule): void {
  if (rule.kind !== 'required') return;
  const written = rule.scope === 'item' ? rule.targetFieldId : rule.fieldId;
  recordDiagnostic(state, 'REQUIRED_UNKNOWN', {
    ruleId: rule.ruleId,
    ...(written === undefined ? {} : { fieldId: written }),
  });
}

/**
 * One result per row whose key another row also states, each naming that key.
 *
 * Two rows sharing one key identify neither (`IDENT-2.1.6`), so neither is matched to the
 * other. The failure is still representable as data — one result per offending row, carrying
 * the key the record itself states — instead of an engine error that names no row. `validate`
 * fails the row it names; a kind whose `FAIL` is a branch (`visible`, `required`, `enabled`)
 * is undecided instead, so a duplicate never reads as "not required".
 */
function duplicateRowResults(
  state: EvaluationState,
  rule: CompiledRule,
  field: CompiledField,
  items: readonly WireValue[],
  readRowKeys: readonly (string | number)[] | undefined,
  rowKey: string | number,
): readonly RuleResult[] {
  const manifest = state.reader.index.assignedRowKeys?.(field.fieldId);
  const resolvedKeys: (string | number | undefined)[] = [];
  const counts = new Map<string, number>();
  for (let index = 0; index < items.length; index += 1) {
    const key = readRowKeys?.[index] ?? rowKeyOfItem(field, items, index, manifest);
    resolvedKeys.push(key);
    if (key === undefined) continue;
    const token = rowKeyToken(key);
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  // A key the device may not state must not be spelled by any result or diagnostic
  // (`ACCESS-1.3.4`, `ACCESS-7.1.6`). Check every offending duplicate key rather than only the
  // first: a visible duplicate ahead of a session-written `write_only` or lifted `masked`
  // duplicate must never leak the later key.
  let allStateable = rowIdentityStateable(state, field, rowKey);
  if (allStateable) {
    const checked = new Set<string>();
    for (const key of resolvedKeys) {
      if (key === undefined) continue;
      const token = rowKeyToken(key);
      if ((counts.get(token) ?? 0) < 2 || checked.has(token)) continue;
      checked.add(token);
      if (!rowIdentityStateable(state, field, key)) {
        allStateable = false;
        break;
      }
    }
  }
  if (!allStateable) {
    recordDiagnostic(state, 'ROW_IDENTITY', {
      ruleId: rule.ruleId,
      fieldId: field.fieldId,
      params: { reason: 'duplicate', fieldId: field.fieldId },
    });
    if (rule.kind === 'required') reportRequiredUnknown(state, rule);
    if (rule.kind === 'compute') markComputedUndetermined(state, rule, UNKNOWN);
    return [outcomeResult(state, rule, 'UNKNOWN')];
  }
  const status: Outcome = rule.kind === 'validate' ? 'FAIL' : 'UNKNOWN';
  // The duplicate path produces one entry per offending duplicate row (or one fallback entry),
  // so it reserves only that offending count rather than every row in the array.
  let duplicateCount = 0;
  for (const count of counts.values()) {
    if (count >= 2) duplicateCount += count;
  }
  state.evaluator.ensureDecisionRoom(Math.max(1, duplicateCount), 'item rule');
  const results: RuleResult[] = [];
  for (let index = 0; index < resolvedKeys.length; index += 1) {
    const key = resolvedKeys[index];
    if (key === undefined || (counts.get(rowKeyToken(key)) ?? 0) < 2) continue;
    bindRow(state, key, true);
    try {
      recordDiagnostic(state, 'ROW_IDENTITY', {
        ruleId: rule.ruleId,
        fieldId: field.fieldId,
        params: duplicateParams(state, field),
      });
      if (rule.kind === 'required') reportRequiredUnknown(state, rule);
      if (rule.kind === 'compute') markComputedUndetermined(state, rule, UNKNOWN);
      results.push(
        rule.kind === 'compute'
          ? { ...baseResult(state, rule, status, rule.severity ?? 'block', NO_PARAMS), value: null }
          : baseResult(state, rule, status, rule.severity ?? 'block', NO_PARAMS),
      );
    } finally {
      clearRow(state);
    }
  }
  // `rowKey` is the first duplicate the addressing authority named; the loop above finds every
  // one from the same items. If they ever disagree the loop is the answer, so this member is
  // only asserted against the authority by the contract test.
  if (results.length === 0 && rowKey !== undefined) {
    bindRow(state, rowKey, true);
    try {
      recordDiagnostic(state, 'ROW_IDENTITY', {
        ruleId: rule.ruleId,
        fieldId: field.fieldId,
        params: duplicateParams(state, field),
      });
      results.push(failedResult(state, rule));
    } finally {
      clearRow(state);
    }
  }
  return results;
}

/** The message arguments one duplicate states, naming the row only where the key may be stated. */
function duplicateParams(
  state: EvaluationState,
  field: CompiledField,
): Readonly<Record<string, WireValue>> {
  const rowKey = statedRowKey(state);
  return {
    reason: 'duplicate',
    fieldId: field.fieldId,
    ...(rowKey === undefined ? {} : { rowKey }),
  };
}

/**
 * The one answer an array with no reconciled identity states: undecided, against the array,
 * with the reason and the array named. No row is invented, and the cause is `ROW_IDENTITY`
 * rather than an `ENGINE_ERROR` that says only that evaluation stopped (`IDENT-2.1.9`).
 */
function identityRefusalResult(
  state: EvaluationState,
  rule: CompiledRule,
  field: CompiledField,
  addressing: Exclude<ArrayAddressing, { readonly outcome: 'addressed' }>,
): RuleResult {
  const reason = addressing.outcome === 'duplicate' ? 'duplicate' : addressing.reason;
  recordDiagnostic(state, 'ROW_IDENTITY', {
    ruleId: rule.ruleId,
    fieldId: field.fieldId,
    params: { reason, fieldId: field.fieldId },
  });
  if (rule.kind === 'required') reportRequiredUnknown(state, rule);
  if (rule.kind === 'compute') markComputedUndetermined(state, rule, UNKNOWN);
  return outcomeResult(state, rule, 'UNKNOWN');
}
