import { AxiomError, assertNever } from '../../model/errors.js';
import type {
  CompiledField,
  CompiledRule,
  ComputedValue,
  Diagnostic,
  FieldAccess,
  FieldOption,
  FieldRef,
  OptionSource,
  Outcome,
  RuleResult,
  Severity,
  WireValue,
} from '../../model/types.js';
import { ruleTargets } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import type { Presence } from '../expr/value.js';
import { isRecord, isWireArray, wireMembers } from '../../model/values.js';
import { fractionalDigitCount, tryDecimalString } from '../../expr/decimal.js';
import { ROW_COUNT_CEILING } from '../../model/types.js';
import { mediaAcceptMatches } from '../../model/media.js';
import { rowKeyToken, toWireValue, wireDeclarationOf } from '../../model/wire.js';
import { diagnosticOfEngineError } from '../error-diagnostic.js';
import { addressingOf, addressingOfItems, declarationOf } from '../addressing.js';
import type { AddressableRow, RowKeyMode } from '../addressing.js';
import { meetAccess } from '../access/overlay.js';
import { fieldKey } from '../access/projection.js';
import { ineligibleOptionValue, ineligibleWireValue, optionCodeValue } from '../options.js';
import type { OptionValue } from '../options.js';
import {
  declaredUnavailableOptions,
  hostUnavailableItems,
  hostUnavailableOption,
} from './unavailable-options.js';
import type { UnavailableOption } from './unavailable-options.js';
export type { UnavailableOption } from './unavailable-options.js';
import { permitsUserWrite } from '../access/write.js';
import { indexUndecidedCauses } from '../undecided.js';
import type { UndecidedCauses } from '../undecided.js';
import type { FormSnapshot } from './snapshot.js';
import type { FormStateOptions } from './options.js';
import { classifyValue } from './value-state.js';
import type { ValueState, WithheldReason } from './value-state.js';
import {
  noteAddressingBuild,
  noteCompiledRuleRead,
  noteDerivedEntry,
  noteReportRowTokenBuild,
  noteRuleResultRead,
} from './measurement.js';

/**
 * Whether a required field, or one row's required member, holds a value `empty()` calls empty.
 *
 * `deferred` is a server handoff, not an open question: a value the server redacted is held by
 * another tier and is `DEFERRED` by contract (`ACCESS-3.1.2`, `EXPR-9.1.8`), so it neither
 * accuses the respondent of a gap nor asks them to decide something only the server can. The
 * answer leaves local readiness clean and sets `hasDeferredChecks` instead.
 */
export type RequiredStatus = 'missing' | 'satisfied' | 'undetermined' | 'deferred';

/** How an array's rows are addressed: by their natural key, value, assigned id or not at all. */
export type RowAddressing = RowKeyMode | 'unsupported';

/**
 * The declared entry-count state of one array, `MODEL-2.1.17`.
 *
 * A count is a fact about the record, not a rule result: `belowMin` and `aboveMax` are decided
 * and block, and an absent array counts as zero entries. `undetermined` is the one case where
 * the device cannot count (a value it may not read whose rows it cannot name, or a writer that
 * has not decided), and it never blocks, exactly as an undecided required answer never accuses
 * the user.
 */
export type ArrayCardinality =
  | {
      readonly kind: 'within';
      readonly count: number;
      readonly minItems?: number;
      readonly maxItems?: number;
    }
  | { readonly kind: 'belowMin'; readonly count: number; readonly minItems: number }
  | { readonly kind: 'aboveMax'; readonly count: number; readonly maxItems: number }
  | {
      readonly kind: 'undetermined';
      readonly minItems?: number;
      readonly maxItems?: number;
    };

/**
 * The expected and actual row count of an array that declares `rowsFrom`, `MODEL-2.1.22`.
 *
 * The expected count is the expression's value; the actual count is the array's length. A
 * difference is a decided blocker. A count that cannot be read is `undetermined`; a negative
 * value or one above the admitted ceiling is a named `refused`, never a silently empty list.
 */
export type RowCountState =
  | {
      readonly kind: 'within';
      readonly expected: number;
      readonly actual: number;
      readonly source: string;
    }
  | {
      readonly kind: 'mismatch';
      readonly expected: number;
      readonly actual: number;
      readonly source: string;
      /** The admitted ceiling, present when the expected value is above it. */
      readonly ceiling?: number;
    }
  | {
      readonly kind: 'refused';
      readonly reason: 'integer' | 'negative' | 'ceiling';
      readonly expected: number;
      readonly actual: number;
      readonly source: string;
      readonly ceiling?: number;
    }
  | { readonly kind: 'undetermined'; readonly source: string };

/**
 * The declared fractional-digit bound of a `decimal` field, `MODEL-2.1.27`.
 *
 * The bound counts the fractional digits the value's canonical text carries, so `1.25` is two
 * and `1.5` is one. A value above the bound is `aboveMax` and blocks, an absent value and the
 * authored `null` are `within` with no scale to state, and a value the device may not read (or a
 * computed value that has not decided) is `undetermined` and never blocks.
 */
export type DecimalScale =
  | { readonly kind: 'within'; readonly maxScale: number; readonly scale?: number }
  | {
      readonly kind: 'aboveMax';
      readonly maxScale: number;
      readonly scale: number;
      /** The canonical decimal text that carries the extra digits, named by the blocker. */
      readonly value: string;
      /** The sentence the declaration required with the bound, when the artifact states it. */
      readonly messageKey?: string;
    }
  | { readonly kind: 'undetermined'; readonly maxScale: number };

/** One captured `media_ref` that violates a declared constraint, `MODEL-2.1.20`. */
export type MediaConstraintViolation =
  | {
      readonly kind: 'accept';
      readonly mime: string;
      /** The admitted media types, so the blocker states the limit without re-reading. */
      readonly limit: readonly string[];
      /** The element of an `array` field, so a list names the entry that failed. */
      readonly index?: number;
    }
  | {
      readonly kind: 'minBytes';
      readonly byteSize: number;
      readonly limit: number;
      readonly index?: number;
    }
  | {
      readonly kind: 'maxBytes';
      readonly byteSize: number;
      readonly limit: number;
      readonly index?: number;
    };

/**
 * The declared media constraints of one capture field, `MODEL-2.1.20`.
 *
 * A constraint is a fact about a captured value, not a rule result: a value no `accept` entry
 * admits or one outside the byte range is `violated` and blocks, while a value the device may
 * not read is `undetermined` and exposes no media type or size. An absent value and the authored
 * `null` are neither: no capture was made, and presence belongs to a `required` rule.
 */
export type MediaConstraints =
  | { readonly kind: 'within' }
  | { readonly kind: 'undetermined' }
  | { readonly kind: 'violated'; readonly violations: readonly MediaConstraintViolation[] };

/** One message a rule produced for a field: a key, never prose or a value. */
export interface FieldMessage {
  readonly ruleId: string;
  readonly severity: Severity;
  readonly status: Exclude<Outcome, 'PASS'>;
  readonly messageKey: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
}

/** The value a writer produced for a field, or why a control has none. */
export type FieldComputation =
  | { readonly kind: 'none' }
  | { readonly kind: 'value'; readonly value: WireValue; readonly overridden?: true }
  | {
      readonly kind: 'undetermined';
      readonly status: Exclude<Outcome, 'PASS'>;
      readonly overridden?: true;
    }
  | { readonly kind: 'withheld'; readonly overridden?: true };

/**
 * A value the record holds and its declaration refuses, `[ENGINE-7.1.5]`.
 *
 * The contract: a value the declaration refuses is a decided failure of that field, never an
 * absence. The tolerant read path a displayed form takes cannot deliver the value — no canonical
 * `WireValue` exists for it — so the field's `value` stays `absent`, and this states the refusal
 * the reader raised instead of swallowing it. `code` is the reader's own (`ENGINE_ERROR`),
 * `severity` is `block`, `path` is where the declaration refused the value (`$.values.f_qty.unit`
 * for a quantity unit outside the declared list), and `detail` is the value-free cause.
 */
export interface FieldValueRefusal extends Diagnostic {
  readonly fieldId: string;
  /** The path the declaration refused the value at, as the wire reader stated it. */
  readonly path: string;
  /** The value-free cause the reader named, safe to relay in a report. */
  readonly detail: string;
}

/** One row's derived state: the facts a row-scoped rule decides for one addressable item. */
export interface FormRowState {
  readonly rowKey: string | number;
  /**
   * The access answer for this row alone: a container's row rule, met with the member's own
   * answer where the row is a member of an array. A control that renders one row reads this,
   * and it is the answer the write guard resolves for the same reference.
   */
  readonly access: FieldAccess;
  /** The row's own value, classified against the row's access and this session's writes. */
  readonly value: ValueState;
  /** This row's held value when the field's closed option domain refuses it. */
  readonly invalidValue?: WireValue;
  /**
   * The value the declaration refuses at this row's cell.
   *
   * A cell's value is validated against the member's declaration exactly as a field's value is,
   * so a refusal lives once per row and names the row's key.
   */
  readonly refusal?: FieldValueRefusal;
  /**
   * The declared `accept` and byte constraints of this row's capture, `MODEL-2.1.20`.
   *
   * Present exactly on a `media_ref` row member — or an array row member whose items are
   * `media_ref` — that declares one of the constraints. A member's capture lives once per row,
   * so this is where its constraint is answered: a violation is a decided blocker naming the
   * row, and a value the device may not read states `undetermined` and exposes neither member.
   */
  readonly media?: MediaConstraints;
  /**
   * The declared fractional-digit bound of this row's `decimal` member, `MODEL-2.1.27`.
   *
   * A member's value lives once per row, so this is where its scale is answered: a value above
   * the bound is a decided blocker naming the row, and a value the device may not read states
   * `undetermined`.
   */
  readonly decimalScale?: DecimalScale;
  /** The value a row-scoped writer produced for this member, or why it has none. */
  readonly computation: FieldComputation;
  /**
   * Every declared or host-loaded option code this row's cell may not offer now, `ENGINE-7.1.7`.
   *
   * A member of an array holds one option domain per row, so availability is a per-row fact,
   * exactly as its declared scale and media bounds are.
   */
  readonly unavailableOptions?: readonly UnavailableOption[];
  readonly required: boolean;
  readonly enabled: boolean;
  readonly fillable: boolean;
  readonly missingRequired: RequiredStatus;
  /**
   * The strongest severity among the rules that hold this row's requirement. A `warn`/`info`
   * requirement still renders the asterisk but never refuses the submission; present exactly
   * when `required` is true.
   */
  readonly requiredSeverity?: Severity;
  /**
   * The sentence the `required` rule that holds this row's requirement declared, when it
   * declared one. A missing requirement otherwise has no artifact message: the host writes the
   * sentence, so the absent key is stated rather than invented.
   */
  readonly requiredMessageKey?: string;
  readonly requiredParams?: Readonly<Record<string, WireValue>>;
  readonly requiredParamsWithheld?: true;
  readonly messages: readonly FieldMessage[];
}

/**
 * One field's derived state, `[ENGINE-7.1.5]`.
 *
 * The entry is the whole answer a control or an agent loop renders: what the value is, what
 * this device may do with it, why it cannot be filled, and the messages the artifact raised.
 * It never carries a value the access answer withholds.
 */
export interface FormFieldState {
  readonly fieldId: string;
  /** Where the value lives in the submitted record; an item member's value lives once per row. */
  readonly path: readonly string[];
  readonly primitive: CompiledField['primitive'];
  readonly control?: CompiledField['control'];
  readonly labelKey?: string;
  readonly descriptionKey?: string;
  readonly access: FieldAccess;
  /**
   * Whether the field is on the screen: neither it nor a container above it resolves to
   * `hidden` access, and no `visible` rule failed for it or for a container that holds it.
   */
  readonly visible: boolean;
  /**
   * Whether a control may accept user input: `writable` *and* every declared `enabled` rule
   * passes. A `read_only` field is therefore not enabled with no rule involved, and an
   * undetermined rule fails closed.
   */
  readonly enabled: boolean;
  /** Whether a `required` rule currently holds: a field's own rule, or for an array member, any
   * row's requirement.
   */
  readonly required: boolean;
  /** Whether the resolved access permits a user write at all, `[ACCESS-1.2.1]`. */
  readonly writable: boolean;
  /**
   * Whether a caller may fill this field now. It follows writability, not readability, so a
   * stored `write_only` field is fillable; a field a writer owns and a `signature_ref` never
   * are, because no user write reaches either.
   */
  readonly fillable: boolean;
  /** Whether a `compute`/`defaultCompute` rule owns the value, so no control may fill it. */
  readonly systemComputed: boolean;
  readonly value: ValueState;
  readonly computation: FieldComputation;
  /**
   * The `empty()` answer for a required field: `missing` when nothing was recorded,
   * `undetermined` when the record holds a value the declaration refuses, and `deferred` when
   * the server redacted the value and only that tier can settle the requirement. Presence is
   * metadata, so a stored `write_only` value this device may not read is `satisfied`. An array
   * member holds no value of its own, so its answer folds up from its non-hidden rows
   * (`row.access !== 'hidden'`).
   */
  readonly missingRequired: RequiredStatus;
  /**
   * The strongest severity among the rules that hold this field's requirement. A `warn`/`info`
   * requirement still renders the asterisk but never refuses the submission; present exactly
   * when `required` is true.
   */
  readonly requiredSeverity?: Severity;
  /**
   * The sentence the `required` rule holds this field's requirement declared, when it declared
   * one. A row member states its own rule's message on each row instead.
   */
  readonly requiredMessageKey?: string;
  readonly requiredParams?: Readonly<Record<string, WireValue>>;
  readonly requiredParamsWithheld?: true;
  readonly options?: readonly FieldOption[];
  readonly optionSource?: OptionSource;
  /**
   * Every declared or host-loaded option code this binding may not offer now, `ENGINE-7.1.7`.
   *
   * Present exactly where a condition did not decide `available` or a host page marked an item
   * unavailable, whether the record holds the code or only offers it. A member of an array holds
   * one domain per row, so its answer is stated on each `rows` entry instead; an array that
   * addresses no row states the member's one row-less answer here.
   */
  readonly unavailableOptions?: readonly UnavailableOption[];
  readonly messages: readonly FieldMessage[];
  /** The held value a closed option domain refuses. */
  readonly invalidValue?: WireValue;
  /**
   * The value the record holds that its declaration refuses.
   *
   * Present exactly where the record holds a value this device may read and the wire reader
   * refuses it; readiness turns it into a block-severity `invalidOption` blocker. It is not an
   * absence: the field has no readable value because the declaration rejected the one there is.
   */
  readonly refusal?: FieldValueRefusal;
  /** The direct member declarations of a record or array. */
  readonly members?: readonly string[];
  /**
   * The row keys an array's rows are addressed by.
   *
   * A natural key is a value of its key member and a value-mode key is the item itself, so an
   * array whose identity the access answer withholds states no key at all: it is `unsupported`
   * with an empty list, rather than spelling a withheld value here (`[ACCESS-7.1.6]`). An array
   * declared inside another array is `unsupported` too: v1 has no row key for a nested row, so
   * it addresses none of its own and never answers with the enclosing array's keys.
   */
  readonly addressableRows?: readonly (string | number)[];
  readonly rowAddressing?: RowAddressing;
  /**
   * The declared entry count of an array, and whether it is inside the declared range.
   *
   * Present exactly on an `array` that declares `minItems` or `maxItems`. A count outside the
   * range is a decided blocker. An array whose own access withholds it, or whose rows cannot be
   * named, states `undetermined`; a partially withheld array counts the rows it addresses.
   */
  readonly cardinality?: ArrayCardinality;
  /**
   * The declared `accept` and byte constraints of a capture field, `MODEL-2.1.20`.
   *
   * Present exactly on a `media_ref` field, or an `array` whose items are `media_ref`, that
   * declares one of the constraints. A violation is a decided blocker; a value the device may
   * not read states `undetermined` and exposes neither the media type nor the size. A member
   * of an array holds one capture per row and none of its own, so its answer is stated on
   * each `rows` entry instead.
   */
  readonly media?: MediaConstraints;
  /**
   * The declared fractional-digit bound of a `decimal` field, `MODEL-2.1.27`.
   *
   * Present exactly on a `decimal` field that declares `maxScale`. A value above the bound is a
   * decided blocker; an absent value or the authored `null` is `within`; a value the device may
   * not read, or a computed value not yet decided, is `undetermined`. A member of an array
   * holds one value per row and none of its own, so its answer is stated on each `rows` entry.
   */
  readonly decimalScale?: DecimalScale;
  /**
   * The declared and actual row count of an array that declares `rowsFrom`, `MODEL-2.1.22`.
   *
   * Present exactly on such an array. A difference is a decided blocker; the engine derives the
   * count from the expression and never creates a row, so the host reconciles the list.
   */
  readonly rowCount?: RowCountState;
  /**
   * One entry per addressed row, keyed by the row's own wire key.
   *
   * A member of an array has one entry per row of the array that holds it, carrying the member's
   * value in that row — for an array declared inside another array, that container's own rows
   * are `unsupported` while its per-row cells are still the enclosing row's.
   */
  readonly rows?: readonly FormRowState[];
}

/** The rule and result index one derivation reads, built once from the report. */
export interface DerivedRules {
  readonly byField: ReadonlyMap<string, readonly CompiledRule[]>;
  readonly itemByArray: ReadonlyMap<string, readonly CompiledRule[]>;
  readonly ruleById: ReadonlyMap<string, CompiledRule>;
  /**
   * The first result a rule stated, in report order.
   *
   * Every field-level question reads a rule's first result and no other, so the index keeps that
   * one instead of an array per rule: a report states one result per row an item rule addressed,
   * and allocating a list for each of those results was work no reader asked for.
   */
  readonly firstResult: ReadonlyMap<string, RuleResult>;
  /**
   * Every row-scoped result, by rule and canonical row-key token, so a row lookup is a map hit
   * rather than a scan of every result the rule reported.
   */
  readonly rowResults: ReadonlyMap<string, ReadonlyMap<string, RuleResult>>;
  /**
   * Every row-less result one rule stated. An identity refusal states one; an item rule whose rows
   * may not be named states one per row, and readiness must not discard a later row's outcome.
   */
  readonly rowlessResults: ReadonlyMap<string, readonly RuleResult[]>;
  /**
   * The first `block`-severity `UNKNOWN` result a rule stated.
   *
   * Readiness asks every rule whether it left something undecided. Answering that by scanning a
   * rule's results made one pass the rules times the rows; the index states it while it is
   * already walking the report once.
   */
  readonly firstUndecided: ReadonlyMap<string, RuleResult>;
  /**
   * The causes one evaluation recorded, indexed by rule and canonical row-key token.
   *
   * Readiness and the field derivation ask for a result's cause once per result. Walking the
   * binding list each time made an item rule over N rows cost O(N²); the index is built in the one
   * pass that already groups the rules and results.
   */
  readonly undecided: UndecidedCauses;
  /** Whether any result is `DEFERRED`, so a server-tier decision remains. */
  readonly hasDeferred: boolean;
}

/**
 * The writer targets of one artifact: the fields a field-scope `compute`/`defaultCompute` owns,
 * and the `(array, member)` pairs an item-scoped writer owns.
 *
 * Both are derived in one pass over the rule list and read as set membership per field. Asking
 * each field whether *some* rule writes it by walking every rule was the artifact's fields times
 * its rules, which is why the two sets exist rather than the predicate.
 */
export interface WriterTargets {
  readonly fields: ReadonlySet<string>;
  readonly itemMembers: ReadonlySet<string>;
  /** Defaults with no overlay entry leave the stored value in force rather than withholding it. */
  readonly defaultFields: ReadonlySet<string>;
  readonly defaultItemMembers: ReadonlySet<string>;
}

/** Everything one field derivation reads. */
export interface FieldContext {
  readonly compiled: CompiledSchema;
  readonly snapshot: FormSnapshot;
  readonly rules: DerivedRules;
  readonly options: FormStateOptions;
  /** The ids `input.redacted` names, as a set the derivation tests once per field. */
  readonly redacted: ReadonlySet<string>;
  /** The fields and item members a writer owns, derived once per pass. */
  readonly writers: WriterTargets;
  /** The declared fields a hidden layout section places, `MODEL-3.1.9`. */
  readonly layoutHidden: ReadonlySet<string>;
}

/** The pair an item-scoped writer is keyed by: the array that holds the row and the member it owns. */
function itemWriterKey(arrayFieldId: string, memberFieldId: string): string {
  return `${arrayFieldId}\u0000${memberFieldId}`;
}

/** Every writer target of one artifact, in one pass over its rules. */
export function writerTargetsOf(compiled: CompiledSchema): WriterTargets {
  const fields = new Set<string>();
  const itemMembers = new Set<string>();
  const defaultFields = new Set<string>();
  const defaultItemMembers = new Set<string>();
  for (const rule of compiled.rules ?? []) {
    noteCompiledRuleRead();
    if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') continue;
    if (rule.scope === 'item') {
      if (rule.fieldId !== undefined && rule.targetFieldId !== undefined) {
        const key = itemWriterKey(rule.fieldId, rule.targetFieldId);
        itemMembers.add(key);
        if (rule.kind === 'defaultCompute') defaultItemMembers.add(key);
      }
      continue;
    }
    for (const fieldId of ruleTargets(rule)) {
      fields.add(fieldId);
      if (rule.kind === 'defaultCompute') defaultFields.add(fieldId);
    }
  }
  return { fields, itemMembers, defaultFields, defaultItemMembers };
}

/** The entries a pass may carry over, and the fields whose facts the commit may have moved. */
export interface FieldDerivationReuse {
  /** The entries one committed form delivered, keyed by field id. */
  readonly previous: ReadonlyMap<string, FormFieldState>;
  /** The fields whose entry this pass must derive; `all` derives every declaration. */
  readonly affected: ReadonlySet<string> | 'all';
}

/** Indexes the artifact's rules by the field they decide and the report's results by rule. */
export function indexDerivedRules(
  compiled: CompiledSchema,
  report: FormSnapshot['report'],
  undecided: FormSnapshot['undecided'] = new Map(),
): DerivedRules {
  const byField = new Map<string, CompiledRule[]>();
  const itemByArray = new Map<string, CompiledRule[]>();
  const ruleById = new Map<string, CompiledRule>();
  const firstResult = new Map<string, RuleResult>();
  const rowResults = new Map<string, Map<string, RuleResult>>();
  const rowlessResults = new Map<string, RuleResult[]>();
  const firstUndecided = new Map<string, RuleResult>();
  const undecidedCauses = indexUndecidedCauses(undecided);
  let hasDeferred = false;
  for (const rule of compiled.rules ?? []) {
    noteCompiledRuleRead();
    // Keep the former lookup's first answer if a hand-built artifact repeats an id.
    if (!ruleById.has(rule.ruleId)) ruleById.set(rule.ruleId, rule);
    if (rule.scope === 'item') {
      if (rule.fieldId === undefined) continue;
      push(itemByArray, rule.fieldId, rule);
      continue;
    }
    for (const fieldId of ruleTargets(rule)) push(byField, fieldId, rule);
  }
  for (const result of report.rules) {
    noteRuleResultRead();
    // The first result is the one every field-level question asks; a later one belongs to
    // another row of the same item rule.
    if (!firstResult.has(result.ruleId)) firstResult.set(result.ruleId, result);
    // A `DEFERRED` result is the handoff it states, and a rule that did not decide but read a
    // value the server holds leaves the same handoff: a Kleene fold can turn `DEFERRED` into
    // `UNKNOWN`, and a permissive gate policy can turn an undecided verdict into `PASS`, so the
    // result alone cannot say whether the server still owes the record an answer (`RULES-2.1.1`).
    if (
      result.status === 'DEFERRED' ||
      undecidedCauses.causeOf(result.ruleId, result.rowKey)?.handoff === true
    ) {
      hasDeferred = true;
    }
    if (
      result.severity === 'block' &&
      result.status === 'UNKNOWN' &&
      !firstUndecided.has(result.ruleId)
    ) {
      firstUndecided.set(result.ruleId, result);
    }
    if (result.rowKey === undefined) {
      // Withholding a natural key makes every per-row result row-less. Keep them all: a validate
      // failure and a required condition's UNKNOWN have different readiness meanings, so no single
      // outcome can represent the set.
      const rowless = rowlessResults.get(result.ruleId);
      if (rowless === undefined) rowlessResults.set(result.ruleId, [result]);
      else rowless.push(result);
      continue;
    }
    let byRow = rowResults.get(result.ruleId);
    if (byRow === undefined) {
      byRow = new Map();
      rowResults.set(result.ruleId, byRow);
    }
    const token = rowKeyToken(result.rowKey);
    // A report states one result per addressed row; the first keeps the former scan's answer
    // if an artifact ever repeated a key.
    if (!byRow.has(token)) byRow.set(token, result);
  }
  return {
    byField,
    itemByArray,
    ruleById,
    firstResult,
    rowResults,
    rowlessResults,
    firstUndecided,
    undecided: undecidedCauses,
    hasDeferred,
  };
}

function push<T>(index: Map<string, T[]>, key: string, value: T): void {
  const list = index.get(key);
  if (list === undefined) index.set(key, [value]);
  else list.push(value);
}

/** How one array's rows are addressed for this derivation, and the rows themselves. */
interface Addressing {
  readonly rowAddressing: RowAddressing;
  readonly rows: readonly AddressableRow[];
}

/** The addressing an array states when none of its rows is addressable. */
const UNSUPPORTED_ADDRESSING: Addressing = { rowAddressing: 'unsupported', rows: [] };

/**
 * One pass's array addressing, keyed by the array's field id.
 *
 * A container and every member of it ask one question — which rows does this array address —
 * so one pass answers it once per declared array rather than once per field that reads it.
 */
type AddressingCache = Map<string, Addressing>;

/** Whether a requirement holds, and whether another condition left that answer undecided. */
interface Requirement {
  readonly required: boolean;
  readonly undetermined: boolean;
  /**
   * The strongest severity among the rules that hold the requirement.
   *
   * A `warn`/`info` requirement still marks the control required — the asterisk is a
   * presentation fact — but only a `block` requirement refuses the submission
   * (`RULES-1.1.5`). Absent when no rule holds it.
   */
  readonly severity?: Severity;
  /** The sentence the deciding `required` rule declared, when it declared one. */
  readonly messageKey?: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly paramsWithheld?: true;
}

/** The severity order readiness folds: a stricter rule outranks a looser one. */
const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  block: 2,
  warn: 1,
  info: 0,
};

/** The stricter of two severities, ignoring an absent one. */
function strongestSeverity(
  current: Severity | undefined,
  next: Severity | undefined,
): Severity | undefined {
  if (next === undefined) return current;
  if (current === undefined) return next;
  return SEVERITY_RANK[next] > SEVERITY_RANK[current] ? next : current;
}

/** A declared field together with where its value lives and the containers that hold it. */
interface DeclaredField {
  readonly field: CompiledField;
  /**
   * The array whose rows hold this field, at any depth inside its rows: a member of the array
   * itself or a member of a record the row carries.
   */
  readonly array: CompiledField | undefined;
  /** The path from the row root to this field; empty outside an array. */
  readonly rowPath: readonly string[];
  readonly valuePath: readonly string[];
  readonly deliverable: boolean;
  /**
   * Whether this declaration's value is delivered once per row rather than as a container payload.
   *
   * A direct non-container member of an array is: its own row entry delivers its cell, so a
   * row-exact restriction is that row's answer. A record or array inside a row, and any member of
   * that record, is one payload inside the row and keeps the folded answer, so a cell of an
   * undelivered payload is never stated (`[ACCESS-1.3.1]`).
   */
  readonly rowScoped: boolean;
  /**
   * Whether this declaration's control is stated per row rather than withheld as a payload.
   *
   * It is the access question, and it differs from `rowScoped` for nested records and arrays:
   * a row-addressed record member and its descendants still travel as one intra-row record payload
   * for delivery (`rowScoped: false`), while each row states its own visibility so a per-row
   * `hidden` entry hides only that row (`[ACCESS-1.3.5]`). A top-level array one row merely masks
   * stays on screen with that row's value withheld, while an array a row *hides* takes the whole
   * row set off screen; nested arrays inside rows are unaddressable in v1 and fold.
   */
  readonly rowsOnScreen: boolean;
  /** Whether every ancestor that carries this field's value permits delivery. */
  readonly ancestorsDeliverable: boolean;
  /**
   * Whether the containers above its array deliver their own value, for row identity: the
   * array's own answer is the question `addressRows` asks, and a folded answer here would
   * withhold the keys of rows the array still delivers.
   */
  readonly identityAncestorsDeliverable: boolean;
  readonly visible: boolean;
  /** The non-item requirement for the field; it reaches every row. */
  readonly requirement: Requirement;
  /** Whether every non-item `enabled` rule for the field passes; it reaches every row. */
  readonly enabledByRules: boolean;
}

/**
 * Derives every declared field's state, in declaration order.
 *
 * A record's members are read through the container value the record holds, so a member of a
 * container this device may not read is itself withheld rather than reported as absent. An
 * array's members are derived once per addressable row, because a row rule decides that row
 * and no other.
 *
 * `reuse` names the entries a caller already holds and the fields whose facts the commit may
 * have moved. A field outside that set is carried over whole: its declaration, value path,
 * rows and rule answers are facts no change in this pass reached, so re-deriving it would
 * repeat work whose result is already frozen in `previous`.
 */
export function deriveFields(
  context: FieldContext,
  reuse?: FieldDerivationReuse,
): readonly FormFieldState[] {
  const declared = walkDeclarations(
    context,
    context.compiled.fields,
    [],
    undefined,
    [],
    true,
    true,
    true,
  );
  // One addressing per array for the whole pass. A member shares the container's answer
  // whenever its own delivery chain is the array's; a caller with a stricter chain is answered
  // on its own, so the shared entry never widens what a record cell inside a row withheld.
  const addressed: AddressingCache = new Map();
  const arrays = new Map(
    declared
      .filter((entry) => entry.field.primitive === 'array')
      .map((entry) => [entry.field.fieldId, entry] as const),
  );
  return withFieldSourceEligibility(
    context,
    declared.map((entry) => {
      if (
        reuse === undefined ||
        reuse.affected === 'all' ||
        reuse.affected.has(entry.field.fieldId)
      ) {
        return deriveField(context, entry, addressed, arrays);
      }
      // The compiled artifact is static for a session, so every declaration still has an entry;
      // a missing one is a caller's incomplete map, not a reason to state a stale fact.
      return (
        reuse.previous.get(entry.field.fieldId) ?? deriveField(context, entry, addressed, arrays)
      );
    }),
    declared,
  );
}

/**
 * The addressing of one array, built once per pass.
 *
 * A container and every member of it ask the same question — which rows does this array
 * address — so the pass answers it once per array. Building it per member made an artifact with
 * M members allocate M+1 copies of every row object and M+1 token sets for the same rows. A
 * caller whose delivery chain is stricter than the array's own (a record the row carries, whose
 * own answer is a cell's) is answered on its own rather than handed a wider answer.
 */
function addressingFor(
  addressed: AddressingCache,
  arrays: ReadonlyMap<string, DeclaredField>,
  context: FieldContext,
  arrayFieldId: string,
  ancestorsDeliverable: boolean,
): Addressing {
  const array = arrays.get(arrayFieldId);
  if (array === undefined) return UNSUPPORTED_ADDRESSING;
  if (array.identityAncestorsDeliverable !== ancestorsDeliverable) {
    return addressRows(context, array.field, ancestorsDeliverable);
  }
  const cached = addressed.get(arrayFieldId);
  if (cached !== undefined) return cached;
  noteAddressingBuild();
  const addressing = addressRows(context, array.field, array.identityAncestorsDeliverable);
  addressed.set(arrayFieldId, addressing);
  return addressing;
}

/**
 * The value a domain built from another field's recorded array offers, `[MODEL-3.1.8]`.
 *
 * Only a delivered value is read: a source this device may not read (`withheld` for `masked`,
 * `write_only` or `hidden`) decides nothing, so eligibility can never be used to infer a value
 * the access answer withholds. A readable absence is an empty domain — the list the user ranked
 * was cleared — and therefore refuses every non-empty selection.
 */
function optionDomainOf(value: ValueState): readonly WireValue[] | undefined {
  switch (value.kind) {
    case 'value':
      if (value.value === null) return [];
      return isWireArray(value.value) ? value.value : undefined;
    case 'absent':
      return [];
    case 'withheld':
      return undefined;
  }
}

/**
 * Fills in the eligibility a `field` option source states.
 *
 * The source is another field's recorded array, so the answer needs the derived state of a
 * field that may be declared after the one reading it; this runs once over the finished list
 * rather than threading a declaration index through every field. A row-scoped declarer reads a
 * sibling member in the same row; every other declarer reads the source's field-level value.
 * The entries a wrong or unchanged answer would leave alone keep their object identity.
 *
 * A writer owns the cell a rule reads through the overlay, so eligibility reads that same value:
 * a row-scoped `optionSource` whose cell an item writer produced offers the written domain, not
 * the submitted one (or none). A cell the access answer withholds decides nothing, and a writer
 * the device may not read is never consulted for it.
 */
function withFieldSourceEligibility(
  context: FieldContext,
  fields: readonly FormFieldState[],
  declared: readonly DeclaredField[],
): readonly FormFieldState[] {
  const byId = new Map(fields.map((field) => [field.fieldId, field] as const));
  const rowScoped = new Set(
    declared.filter((entry) => entry.array !== undefined).map((entry) => entry.field.fieldId),
  );
  /** The array whose rows hold each row-scoped declaration, for the writer-target key. */
  const arrayOf = new Map(
    declared.flatMap((entry) =>
      entry.array === undefined ? [] : [[entry.field.fieldId, entry.array.fieldId] as const],
    ),
  );
  return fields.map((field) => {
    const source = field.optionSource;
    if (source?.kind !== 'field') return field;
    const sourceField = byId.get(source.fieldId);
    if (sourceField === undefined) return field;
    const sourceScoped = rowScoped.has(source.fieldId);
    // Built on the first delivered selection, not for an empty reader with no domain to judge.
    let sourceRows: ReadonlyMap<string, FormRowState> | undefined;
    const arrayFieldId = arrayOf.get(source.fieldId);
    /** Whether a writer owns the source cell, so the stored value is not its answer. */
    const owned = (): boolean =>
      arrayFieldId === undefined
        ? context.writers.fields.has(source.fieldId)
        : context.writers.itemMembers.has(itemWriterKey(arrayFieldId, source.fieldId));
    /** Whether that writer is a default whose absent entry means the stored value is in force. */
    const defaulted =
      arrayFieldId === undefined
        ? context.writers.defaultFields.has(source.fieldId)
        : context.writers.defaultItemMembers.has(itemWriterKey(arrayFieldId, source.fieldId));
    /** The domain the writer produced for this cell, when one owns it. */
    const writtenDomain = (
      rowKey: string | number | undefined,
    ): readonly WireValue[] | undefined | typeof NOT_WRITTEN => {
      const written = sourceScoped
        ? rowKey === undefined
          ? undefined
          : context.snapshot.computed.getRow(source.fieldId, rowKey)
        : context.snapshot.computed.get(source.fieldId);
      if (written === undefined) return owned() && !defaulted ? undefined : NOT_WRITTEN;
      // An undecided writer states no domain: an empty one would refuse every selection.
      return written.kind === 'decided'
        ? optionDomainOf({ kind: 'value', value: written.value })
        : undefined;
    };
    const domainFor = (rowKey: string | number | undefined): readonly WireValue[] | undefined => {
      const stored = sourceScoped
        ? rowKey === undefined
          ? undefined
          : (sourceRows ??= new Map(
              (sourceField.rows ?? []).map((row) => [rowKeyToken(row.rowKey), row] as const),
            )).get(rowKeyToken(rowKey))
        : sourceField;
      // A cell this device may not read decides nothing, and its writer is not an oracle for it.
      if (stored !== undefined && stored.value.kind === 'withheld') return undefined;
      const written = writtenDomain(rowKey);
      if (written !== NOT_WRITTEN) return written;
      return stored === undefined ? undefined : optionDomainOf(stored.value);
    };
    const own = rowScoped.has(field.fieldId);
    // Only a binding that holds a selection needs the domain; an empty field still pays nothing
    // for a source array that may hold thousands of values.
    const fieldLevel =
      own || field.value.kind !== 'value'
        ? field
        : withInvalidValue(field, field.value, domainFor(undefined));
    if (field.rows === undefined) return fieldLevel;
    let moved = false;
    const rows = field.rows.map((row) => {
      if (row.value.kind !== 'value') return row;
      const next = withRowInvalidValue(row, domainFor(own ? row.rowKey : undefined));
      if (next !== row) moved = true;
      return next;
    });
    // A container whose rows all state the same refusal is the entry that already exists, so a
    // pass that carried it over does not replace it with an equal copy.
    return moved ? { ...fieldLevel, rows } : fieldLevel;
  });
}

/** No overlay entry displaces the stored value: no writer owns the cell, or its default is overridden. */
const NOT_WRITTEN: unique symbol = Symbol('not written');

/** One field entry with the refusal its domain states, keeping the object when none moved. */
function withInvalidValue(
  field: FormFieldState,
  value: { readonly kind: 'value'; readonly value: WireValue },
  domain: readonly WireValue[] | undefined,
): FormFieldState {
  if (domain === undefined) return field;
  const invalidValue = ineligibleWireValue(value.value, domain);
  if (invalidValue === field.invalidValue) return field;
  const { invalidValue: _previous, ...rest } = field;
  return invalidValue === undefined ? rest : { ...rest, invalidValue };
}

/** One row entry with the refusal its domain states, keeping the object when none moved. */
function withRowInvalidValue(
  row: FormRowState,
  domain: readonly WireValue[] | undefined,
): FormRowState {
  if (domain === undefined || row.value.kind !== 'value') return row;
  const invalidValue = ineligibleWireValue(row.value.value, domain);
  if (invalidValue === row.invalidValue) return row;
  const { invalidValue: _previous, ...rest } = row;
  return invalidValue === undefined ? rest : { ...rest, invalidValue };
}

/**
 * Walks every declared field, carrying the value path and the container's delivery answer.
 *
 * Delivery is per reference, but what "per reference" means differs by container shape. A record
 * value is delivered as one payload and a read of it is refused when any member is unreadable, so
 * a record member is withheld with its container. A member of an array is delivered once per row
 * by that member's own row entry — the reader carries the members it may read and removes the one
 * it may not — so an array's members are judged on their own and a withheld sibling withholds
 * only itself. A record inside a row keeps the row that holds it, so a member of that record is
 * still a member of the array: its value lives in the row's cell, never at a path that crosses
 * the list.
 */
function walkDeclarations(
  context: FieldContext,
  members: readonly CompiledField[],
  valuePath: readonly string[],
  row: { readonly path: readonly string[]; readonly array: CompiledField } | undefined,
  ancestors: readonly CompiledField[],
  containerPayload: boolean,
  containerVisible: boolean,
  ancestorsDeliverable: boolean,
): readonly DeclaredField[] {
  const declared: DeclaredField[] = [];
  const parent = ancestors[ancestors.length - 1];
  const itemMember = parent?.primitive === 'array';
  for (const field of members) {
    const fieldPath = [...valuePath, field.fieldId];
    // A record member is read through its container; an item member of an array has one
    // value per row, so its field-level value path is the array that holds it.
    const path = itemMember ? valuePath : fieldPath;
    // A record member inherits its container's payload answer; a member of an array is judged once
    // per row and needs only the chain above the array to deliver, because the array's rows are
    // delivered by the member's own entries rather than inside the array's value.
    const rowScoped = rowScopedMember(itemMember, field);
    const own = rowScoped
      ? context.snapshot.access.ownDelivery(field.fieldId).deliverable
      : subtreeDeliverable(context, field);
    const deliverable = itemMember ? ancestorsDeliverable && own : containerPayload && own;
    const fieldRow =
      itemMember && parent !== undefined
        ? { path: [field.fieldId], array: parent }
        : row === undefined
          ? undefined
          : { path: [...row.path, field.fieldId], array: row.array };
    const rowsOnScreen =
      (fieldRow !== undefined && field.primitive !== 'array') ||
      (!itemMember &&
        field.primitive === 'array' &&
        !context.snapshot.access.hiddenRow(field.fieldId));
    const visible =
      containerVisible &&
      !context.layoutHidden.has(field.fieldId) &&
      derivedAccess(context, rowsOnScreen, field) !== 'hidden' &&
      !hiddenByRule(context, field.fieldId);
    const identityAncestorCount = itemMember ? ancestors.length - 1 : ancestors.length;
    const identityAncestorsDeliverable = ancestors.every(
      (ancestor, index) =>
        index >= identityAncestorCount || declarationOwnDeliverable(context, ancestor),
    );
    declared.push({
      field,
      array: fieldRow?.array,
      rowPath: fieldRow?.path ?? [],
      valuePath: path,
      deliverable,
      rowScoped,
      rowsOnScreen,
      ancestorsDeliverable,
      identityAncestorsDeliverable,
      visible,
      // A field-scope rule naming a member of an array decides the member in every row, so
      // the answer is carried here and reaches the row facts below.
      requirement: requirementByRules(context, field.fieldId),
      enabledByRules: enabledByRules(context, field.fieldId),
    });
    if (field.fields !== undefined && field.fields.length > 0) {
      declared.push(
        ...walkDeclarations(
          context,
          field.fields,
          field.primitive === 'array' ? path : fieldPath,
          // A nested array's children are its own rows; a record's children stay in this row.
          field.primitive === 'array' ? undefined : fieldRow,
          [...ancestors, field],
          deliverable,
          visible,
          ancestorsDeliverable && declarationDeliverable(context, field),
        ),
      );
    }
  }
  return declared;
}

/**
 * Whether one declaration's answers are asked once per row rather than for a container payload.
 *
 * A member of an array is delivered once per row by that member's own row entry, so a row-exact
 * restriction withholds that row's cell and never the field, its siblings or the row beside it
 * (`[ACCESS-1.3.1]`). A record or array inside a row is one payload, and a container is one value,
 * so their own answers still fold what they carry: no cell of an undelivered payload is stated.
 */
function rowScopedMember(itemMember: boolean, field: CompiledField): boolean {
  return itemMember && field.primitive !== 'record' && field.primitive !== 'array';
}

/**
 * The access a declaration's own field-level facts are stated from.
 *
 * A declaration whose answers are asked per row states its own access rather than the fold over
 * its rows: the fold says `hidden` when one row is restricted, which would take the control off
 * screen and keep readiness from carrying the other rows' answers.
 */
function derivedAccess(
  context: FieldContext,
  rowsOnScreen: boolean,
  field: CompiledField,
): FieldAccess {
  return rowsOnScreen
    ? context.snapshot.access.ownAccess(field.fieldId)
    : context.snapshot.access.accessFor({ fieldId: field.fieldId });
}

/**
 * Whether one declaration's own access answer delivers its value, ignoring its members.
 *
 * The window owns the answer, so this derivation, the report's writer path and an alternative's
 * target filter cannot classify one binding differently.
 */
function declarationDeliverable(context: FieldContext, field: CompiledField): boolean {
  return context.snapshot.access.delivery({ fieldId: field.fieldId }).deliverable;
}

/**
 * Whether a declaration's own field-wide answer delivers it, before a per-row answer narrows it.
 *
 * Row identity is the one question this separates from the payload answer above:
 *
 * - a container the field-wide levels withhold is not delivered at all, so its derived state
 *   states no row key, no length and no derived property (`[ACCESS-1.3.4]`);
 * - a container whose only withheld value is one row's still delivers the rows the device may
 *   name, and each row states its own value as withheld, because one row's restriction
 *   withholds that row and not the rows and members the device may read (`[ACCESS-1.3.1]`).
 *
 * Stating a row's key is stating the identity of a value, so the first answer decides it. The
 * second answer still decides each row's *value*, and a folded refusal keeps every row withheld.
 *
 * A per-row level that withholds every row (a masked `template`) is not a declaration answer, so
 * the fold decides it and the container states nothing either: the two documented access inputs
 * then agree about the identity a template withholds.
 */
function declarationOwnDeliverable(context: FieldContext, field: CompiledField): boolean {
  return context.snapshot.access.ownDelivery(field.fieldId).deliverable;
}

/** Whether the field and every member it declares may be delivered to this device. */
function subtreeDeliverable(context: FieldContext, field: CompiledField): boolean {
  return context.snapshot.access.subtreeDelivers(field.fieldId);
}

/** Whether a `visible` rule decided `FAIL` for this field. */
function hiddenByRule(context: FieldContext, fieldId: string): boolean {
  for (const rule of context.rules.byField.get(fieldId) ?? []) {
    if (rule.kind !== 'visible') continue;
    if (statusOf(context, rule) === 'FAIL') return true;
  }
  return false;
}

/** One rule's single field-level status; every non-item rule reports exactly one result. */
function statusOf(context: FieldContext, rule: CompiledRule): Outcome {
  return resultOf(context, rule).status;
}

/** The result of one field-level rule, or a loud failure when the report omits it. */
function resultOf(context: FieldContext, rule: CompiledRule): RuleResult {
  const first = context.rules.firstResult.get(rule.ruleId);
  if (first === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      'the evaluation report carries no result for a declared rule',
      rule.ruleId,
    );
  }
  return first;
}

/** One declared field's derived state. */
function deriveField(
  context: FieldContext,
  declared: DeclaredField,
  addressed: AddressingCache,
  arrays: ReadonlyMap<string, DeclaredField>,
): FormFieldState {
  noteDerivedEntry();
  const { field, valuePath, deliverable } = declared;
  const ref: FieldRef = { fieldId: field.fieldId };
  // A row-answered declaration states its own answer: the fold would report `hidden` for a control
  // one row's restriction leaves on screen (`[ACCESS-1.3.1]`).
  const access = derivedAccess(context, declared.rowsOnScreen, field);
  const writable = permitsUserWrite(access);
  const raw =
    declared.array === undefined ? rawAt(context.snapshot.input.values, valuePath) : undefined;
  // A member of an array has no field-level value: its value lives once per row, and the rows
  // read the cell. Only a container's own declaration validates a value at a field path.
  const read =
    declared.array === undefined
      ? readValueAt(context.snapshot.input.values, valuePath, field)
      : undefined;
  const wire = read?.kind === 'value' ? read.value : undefined;
  const systemComputed = isSystemComputed(context, field.fieldId, declared.array?.fieldId);
  const computed =
    declared.array === undefined ? context.snapshot.computed.get(field.fieldId) : undefined;
  // Only an actual overlay entry owns the value. A default whose override is unreadable, or
  // whose evaluation is server-deferred, has no entry and leaves the submitted value in force.
  const presence = presenceOfField(context, raw, field, wire, computed);
  const effectiveAccess = classifyAccess(access, deliverable);
  // A writer is the sole authority for the value it owns, so its decided result is the wire
  // value the control reads. Passing the submitted value here reported a computed field as
  // absent every time nothing was submitted — the `computation` said one thing and `value`
  // another.
  const deliveredWire = computed?.kind === 'decided' ? computed.value : wire;
  const value = classifyValue(
    presence,
    effectiveAccess,
    context.snapshot.access.sessionWriteKeys,
    deliveredWire,
    ref,
  );
  const refusal = refusalOf(
    read,
    context,
    presence,
    effectiveAccess,
    field.fieldId,
    computed !== undefined,
  );
  const visible = declared.visible;
  const enabled = writable && declared.enabledByRules;
  const members = (field.fields ?? []).map((member) => member.fieldId);
  const addressing =
    field.primitive === 'array'
      ? addressingFor(
          addressed,
          arrays,
          context,
          field.fieldId,
          declared.identityAncestorsDeliverable,
        )
      : undefined;
  // A member's rows are the rows of the array that holds it: one entry per row, holding this
  // member's value in that row. An array declared inside another array states no row of its
  // own — its addressing answers `unsupported` — but its per-row cells are still those of the
  // parent, exactly as a scalar member's are.
  const memberAddressing =
    declared.array === undefined
      ? undefined
      : addressingFor(
          addressed,
          arrays,
          context,
          declared.array.fieldId,
          declared.identityAncestorsDeliverable,
        );
  const memberAddressed =
    memberAddressing !== undefined && memberAddressing.rowAddressing !== 'unsupported';
  const rows =
    declared.array === undefined
      ? addressing === undefined
        ? undefined
        : arrayRowStates(
            context,
            field,
            addressing.rows,
            deliverable,
            // A named row's element is judged by the container's own answer, and one row a
            // container *hides* takes every element with it. The payload fold would withhold a
            // sibling's element for one masked or redacted row, which is that row's answer alone.
            !context.snapshot.access.hiddenRow(field.fieldId) &&
              declarationOwnDeliverable(context, field),
            rowValuesOf(computed, wire),
          )
      : memberRowStates(context, field, declared, memberAddressing ?? UNSUPPORTED_ADDRESSING);
  // A member of an array has no field-level value, so its requirement is the rows'
  // requirement folded up: the rows carry it, and the field states their answer.
  const required = declared.requirement.required || (rows ?? []).some((row) => row.required);
  let requiredSeverity = declared.requirement.required ? declared.requirement.severity : undefined;
  for (const row of rows ?? []) {
    if (row.required) requiredSeverity = strongestSeverity(requiredSeverity, row.requiredSeverity);
  }
  const invalidValue = invalidValueOf(context, field, value, ref);
  // A field-level list's entries are the rows its addressing names when the payload itself is
  // withheld: every row's key is already stated, so the count discloses nothing new and a
  // declared bound stays enforceable (`[ACCESS-1.3.4]`, `MODEL-2.1.17`). A list whose rows the
  // device cannot name keeps no count, because the length itself is then the withheld fact.
  const addressedCount =
    addressing === undefined || addressing.rowAddressing === 'unsupported'
      ? undefined
      : addressing.rows.length;
  const entryCount =
    field.primitive === 'array' && declared.array === undefined
      ? arrayCountOf(value, computed, wire, raw, addressedCount)
      : undefined;
  // A member of an array has no field-level list: its entries live once per row, and a nested
  // array states no row of its own. Counting the absent field-level value read as a decided
  // zero, which turned a nested `minItems` into a blocker on every record. The same guard the
  // field-level `media` and `decimalScale` take leaves the count to the rows that hold it.
  const cardinality =
    field.primitive === 'array' && declared.array === undefined
      ? cardinalityOf(field, entryCount)
      : undefined;
  // A member of an array has no field-level capture: its value lives once per row, and each row
  // states its own media answer below. Reading the absent field-level value here reported
  // `within` for a capture the rows refused.
  const media =
    declared.array === undefined
      ? mediaConstraintsOf(field, value, computed, wire, raw)
      : undefined;
  // A member of an array has no field-level value, so its scale is answered once per row below.
  const decimalScale =
    declared.array === undefined ? decimalScaleOf(field, value, computed, wire, raw) : undefined;
  // A nested `rowsFrom` is the same case: the expected count belongs to a field-level list the
  // member does not have, so the field states no count rather than a mismatch against zero.
  const rowCount =
    field.primitive === 'array' &&
    declared.array === undefined &&
    field.rowsFromSource !== undefined
      ? rowCountOf(field, context, entryCount)
      : undefined;
  // A member of an array holds one option domain per row, so its availability is stated on each
  // row below; the field-level answer would describe no row in particular. An array that
  // addresses no row is the exception: its member has one row-less answer from the availability
  // pass, and leaving it undefined would read as "every code is available" while readiness is
  // `UNDETERMINED` (`ENGINE-7.1.7`).
  const unavailableOptions =
    declared.array === undefined || !memberAddressed
      ? unavailableOptionsOf(context, field, ref)
      : undefined;
  return {
    fieldId: field.fieldId,
    path: valuePath,
    primitive: field.primitive,
    ...(field.control === undefined ? {} : { control: field.control }),
    ...(field.labelKey === undefined ? {} : { labelKey: field.labelKey }),
    ...(field.descriptionKey === undefined ? {} : { descriptionKey: field.descriptionKey }),
    access,
    visible,
    enabled,
    required,
    writable,
    fillable:
      visible && enabled && writable && !systemComputed && field.primitive !== 'signature_ref',
    systemComputed,
    value,
    computation: computationOf(context, field, deliverable),
    missingRequired:
      declared.array === undefined
        ? requiredStatus(
            declared.requirement,
            presence,
            context.snapshot.access.mayFill({ fieldId: field.fieldId }),
          )
        : foldedRequired(rows ?? [], memberAddressed, memberRequirement(context, declared)),
    ...(requiredSeverity === undefined ? {} : { requiredSeverity }),
    ...(declared.requirement.messageKey === undefined
      ? {}
      : { requiredMessageKey: declared.requirement.messageKey }),
    ...(declared.requirement.params === undefined
      ? {}
      : { requiredParams: declared.requirement.params }),
    ...(declared.requirement.paramsWithheld === true
      ? { requiredParamsWithheld: declared.requirement.paramsWithheld }
      : {}),
    ...(field.options === undefined ? {} : { options: field.options }),
    ...(field.optionSource === undefined ? {} : { optionSource: field.optionSource }),
    ...(unavailableOptions === undefined ? {} : { unavailableOptions }),
    messages: messagesOf(context, field.fieldId),
    ...(invalidValue === undefined ? {} : { invalidValue }),
    ...(refusal === undefined ? {} : { refusal }),
    ...(members.length === 0 ? {} : { members }),
    ...(addressing === undefined
      ? {}
      : {
          addressableRows: addressing.rows.map((row) => row.rowKey),
          rowAddressing: addressing.rowAddressing,
        }),
    ...(cardinality === undefined ? {} : { cardinality }),
    ...(media === undefined ? {} : { media }),
    ...(decimalScale === undefined ? {} : { decimalScale }),
    ...(rowCount === undefined ? {} : { rowCount }),
    ...(rows === undefined ? {} : { rows }),
  };
}

/**
 * The declared and actual row count of one array, `MODEL-2.1.22`.
 *
 * The expected value is the `rowsFrom` expression's evaluation from the snapshot; the actual is
 * the delivered array's length (an absent array is zero). A count the device cannot read, or a
 * length it may not state, is `undetermined`. A negative or over-ceiling value is `refused` and
 * names the reason, so a host never paints a negative count as an empty list.
 */
function rowCountOf(
  field: CompiledField,
  context: FieldContext,
  actual: number | undefined,
): RowCountState {
  const source = field.rowsFromSource ?? '';
  const expected = context.snapshot.rowCounts.get(field.fieldId);
  if (expected === undefined || expected.kind === 'undetermined') {
    return { kind: 'undetermined', source };
  }
  if (expected.kind === 'refused') {
    return {
      kind: 'refused',
      reason: expected.reason,
      expected: expected.value,
      actual: actual ?? 0,
      source,
      ...(expected.reason === 'ceiling' ? { ceiling: ROW_COUNT_CEILING } : {}),
    };
  }
  if (actual === undefined) return { kind: 'undetermined', source };
  if (expected.expected === actual) {
    return { kind: 'within', expected: expected.expected, actual, source };
  }
  return {
    kind: 'mismatch',
    expected: expected.expected,
    actual,
    source,
    ...(expected.expected > ROW_COUNT_CEILING ? { ceiling: ROW_COUNT_CEILING } : {}),
  };
}

/** The raw value the record holds at one field's value path. */
export function rawAt(values: unknown, path: readonly string[]): unknown {
  let current: unknown = values;
  for (const segment of path) {
    if (!isRecord(current)) return undefined;
    if (!Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

/**
 * What one value read at a field path produced: no value, a canonical value, or the declaration's
 * refusal of the value the record holds.
 *
 * The refusal is a fact rather than an error to raise here: a host displaying a form must be able
 * to paint the field and its reason, so the tolerant derivation carries the refusal upward instead
 * of throwing. The doors that decide a submission state the same value at the record boundary.
 */
export type ValueRead =
  | { readonly kind: 'absent' }
  | { readonly kind: 'value'; readonly value: WireValue }
  | { readonly kind: 'refused'; readonly error: AxiomError };

/**
 * The value at one field's path, read against the field's declaration.
 *
 * Validation is the same boundary parse a value read performs, so the derived value and the
 * evaluated value agree. A value the declaration refuses returns the refusal, never `absent`: the
 * caller states it as a decided failure instead of reporting the value as missing.
 */
export function readValueAt(
  values: unknown,
  path: readonly string[],
  field: CompiledField,
): ValueRead {
  const raw = rawAt(values, path);
  if (raw === undefined) return { kind: 'absent' };
  try {
    return {
      kind: 'value',
      value: toWireValue(raw, `$.values.${path.join('.')}`, wireDeclarationOf(field)),
    };
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    return { kind: 'refused', error };
  }
}

/**
 * The refusal a displayed field states about a value its declaration refuses, when it states one.
 *
 * Two conditions decide it. The value must be *the field's own*: a writer that decided the value
 * owns it, and a value the device may not read (`masked`, `hidden`, `redacted`) must not have its
 * refusal — or the reader's cause — disclosed. And it must actually be a refusal of a present
 * value: `presence` is `undetermined` exactly then, because `presenceOfDeclared` cannot call a
 * value the declaration rejects either present or absent. The result is a block-severity
 * `ENGINE_ERROR` at the reader's path, which readiness folds into an `invalidOption` blocker.
 */
function refusalOf(
  read: ValueRead | undefined,
  context: FieldContext,
  presence: Presence,
  access: FieldAccess,
  fieldId: string,
  owned: boolean,
  rowKey?: string | number,
): FieldValueRefusal | undefined {
  if (read?.kind !== 'refused') return undefined;
  // A writer owns its target's value, so the submitted value's refusal says nothing about it.
  if (owned) return undefined;
  if (presence !== 'undetermined') return undefined;
  if (context.redacted.has(fieldId)) return undefined;
  if (access !== 'read_write' && access !== 'read_only') return undefined;
  const diagnostic = diagnosticOfEngineError(read.error, {
    operation: 'value',
    ...(rowKey === undefined ? {} : { rowKey }),
  });
  return { ...diagnostic, fieldId, path: read.error.path, detail: read.error.detail };
}

/** Presence is metadata: a withheld value is still present when the record holds one. */
function presenceOf(raw: unknown, redacted: ReadonlySet<string>, fieldId: string): Presence {
  if (redacted.has(fieldId)) return 'redacted';
  if (raw === undefined) return 'absent';
  return raw === null ? 'null' : 'present';
}

/**
 * Presence for a field's own value, where the declaration decides whether the record holds
 * one.
 *
 * A value the record holds but its declaration refuses is a question `empty()` answers
 * `UNKNOWN` — the reader reports `ENGINE_ERROR` rather than calling the path populated — so
 * presence is undetermined there. Counting it as present would report a required field as
 * satisfied on a value nothing can read, and readiness would submit it.
 */
function presenceOfDeclared(
  raw: unknown,
  redacted: ReadonlySet<string>,
  fieldId: string,
  wire: WireValue | undefined,
): Presence {
  const presence = presenceOf(raw, redacted, fieldId);
  return presence === 'present' && wire === undefined ? 'undetermined' : presence;
}

/**
 * Presence for one field, honouring which value the field actually has.
 *
 * A writer owns its target's value, and the reader answers the writer's value rather than the
 * submitted one, so a submitted value the declaration refuses says nothing about a field a
 * writer decided. Every other field's value is the record's, where the declaration decides
 * whether a value is there at all.
 */
function presenceOfField(
  context: FieldContext,
  raw: unknown,
  field: CompiledField,
  wire: WireValue | undefined,
  computed: ComputedValue | undefined,
  rowKey?: string | number,
): Presence {
  // A host may hold one row of a member rather than the whole declaration, so the question is asked
  // per reference: the row it names states `redacted` and its siblings answer for themselves
  // (`[ACCESS-3.1.2]`).
  if (
    rowKey !== undefined &&
    context.snapshot.access.isRedacted({ fieldId: field.fieldId, rowKey })
  ) {
    return 'redacted';
  }
  const metadata = presenceOf(raw, context.redacted, field.fieldId);
  if (metadata === 'redacted') return metadata;
  if (computed !== undefined) {
    if (computed.kind === 'undetermined') return 'undetermined';
    return computed.value === null ? 'null' : 'present';
  }
  return presenceOfDeclared(raw, context.redacted, field.fieldId, wire);
}

/**
 * The reason one array row's element cannot be stated, or `undefined` when it can.
 *
 * The element is one value carrying every member the row holds, so a member this device may not
 * receive withholds the element with it and names its own reason. The members beside it answer for
 * themselves through their own row entries, and the container's own answer decides whether the
 * rows are shown at all.
 */
function rowElementWithheld(
  context: FieldContext,
  field: CompiledField,
  rowKey: string | number,
): WithheldReason | undefined {
  const visit = (members: readonly CompiledField[]): WithheldReason | undefined => {
    for (const member of members) {
      const answer = context.snapshot.access.delivery({ fieldId: member.fieldId, rowKey });
      if (answer.reason === 'redacted' || answer.reason === 'masked') return answer.reason;
      if (answer.reason === 'hidden' || answer.reason === 'write_only') return answer.reason;
      const nested = visit(member.fields ?? []);
      if (nested !== undefined) return nested;
    }
    return undefined;
  };
  return visit(field.fields ?? []);
}

/** Whether one member's complete value may be stated for this row, descendants included. */
function rowMemberDelivers(
  context: FieldContext,
  declared: DeclaredField,
  array: CompiledField,
  rowKey: string | number,
): boolean {
  // A direct scalar member answers for its own cell. A record or nested array is one payload,
  // so every member of that payload, siblings included, decides whether any leaf may be stated.
  const rootId = declared.rowPath[0];
  const payload = declared.rowScoped
    ? declared.field
    : (array.fields?.find((member) => member.fieldId === rootId) ?? declared.field);
  return (
    rowElementWithheld(context, payload, rowKey) === undefined &&
    context.snapshot.access.enclosingDelivers({ fieldId: declared.field.fieldId, rowKey })
  );
}

/**
 * The access to classify a value against. A field's own withholding state names the reason the
 * value is withheld; a field this device may not receive because a container above it is
 * undeliverable is hidden, whatever its own state says.
 */
function classifyAccess(access: FieldAccess, deliverable: boolean): FieldAccess {
  if (access === 'masked' || access === 'hidden' || access === 'write_only') return access;
  return deliverable ? access : 'hidden';
}

/** Whether every declared `enabled` rule for one field passes. */
function enabledByRules(context: FieldContext, fieldId: string): boolean {
  for (const rule of context.rules.byField.get(fieldId) ?? []) {
    if (rule.kind !== 'enabled') continue;
    if (statusOf(context, rule) !== 'PASS') return false;
  }
  return true;
}

/** The requirement one field's non-item rules state, including an undecided condition. */
function requirementByRules(context: FieldContext, fieldId: string): Requirement {
  let required = false;
  let undetermined = false;
  let severity: Severity | undefined;
  let messageKey: string | undefined;
  let params: Readonly<Record<string, WireValue>> | undefined;
  let paramsWithheld: true | undefined;
  for (const rule of context.rules.byField.get(fieldId) ?? []) {
    if (rule.kind !== 'required') continue;
    const result = resultOf(context, rule);
    if (result.status === 'PASS') {
      required = true;
      severity = strongestSeverity(severity, result.severity);
      // A required rule's message is the sentence the host uses instead of writing one. Take
      // the first declared sentence among the rules that made the field required.
      if (messageKey === undefined && result.messageKey !== undefined) {
        messageKey = result.messageKey;
        params = result.params;
        paramsWithheld = result.paramsWithheld;
      }
      continue;
    }
    // Only a block-severity condition can leave a requirement open for admission; a `warn`/`info`
    // condition that did not decide opted out of refusing the record.
    if (result.severity !== 'block') continue;
    // A check this device could never decide holds nobody to it, and a deferred condition is the
    // server's to enforce: neither accuses the respondent of a gap (`RULES-2.1.5`).
    if (context.rules.undecided.dispositionOf(rule.ruleId, result) === 'undetermined')
      undetermined = true;
  }
  return {
    required,
    undetermined,
    ...(severity === undefined ? {} : { severity }),
    ...(messageKey === undefined ? {} : { messageKey }),
    ...(params === undefined ? {} : { params }),
    ...(paramsWithheld === true ? { paramsWithheld } : {}),
  };
}

/**
 * The declared entry-count state of one array, `MODEL-2.1.17`.
 *
 * The count is the number of entries the record holds, independent of row addressing. Stating a
 * length is stating a fact about a value, so a payload this device may not read answers
 * `undetermined` unless its rows are addressed: those keys are already stated, and a count that
 * equals their number is the same fact. An absent array answers a decided zero, while a
 * malformed one answers no count at all.
 */
function cardinalityOf(
  field: CompiledField,
  count: number | undefined,
): ArrayCardinality | undefined {
  const minItems = field.minItems;
  const maxItems = field.maxItems;
  if (minItems === undefined && maxItems === undefined) return undefined;
  if (count === undefined) {
    return {
      kind: 'undetermined',
      ...(minItems === undefined ? {} : { minItems }),
      ...(maxItems === undefined ? {} : { maxItems }),
    };
  }
  if (minItems !== undefined && count < minItems) return { kind: 'belowMin', count, minItems };
  if (maxItems !== undefined && count > maxItems) return { kind: 'aboveMax', count, maxItems };
  return {
    kind: 'within',
    count,
    ...(minItems === undefined ? {} : { minItems }),
    ...(maxItems === undefined ? {} : { maxItems }),
  };
}

/** How many entries the delivered array holds, or `undefined` when the device cannot count. */
function arrayCountOf(
  value: ValueState,
  computed: ComputedValue | undefined,
  wire: WireValue | undefined,
  raw: unknown,
  addressedCount: number | undefined,
): number | undefined {
  // Access decides before the writer's value: a hidden computed list has no count merely because
  // its value exists in the overlay. A partially withheld list counts only the rows whose keys the
  // same derived state already states.
  if (value.kind === 'withheld') return addressedCount;
  if (computed !== undefined) {
    if (computed.kind === 'undetermined') return undefined;
    return listLength(computed.value);
  }
  // An absent array is zero entries; a record that holds a malformed array is not a count.
  if (value.kind === 'absent') return raw === undefined ? 0 : undefined;
  if (wire === undefined) return undefined;
  return listLength(wire);
}

/**
 * The declared `accept` and byte constraints of one capture field, `MODEL-2.1.20`.
 *
 * A single `media_ref` and each element of a `media_ref[]` are checked alike, against the
 * `mime` and `byteSize` the wire already validated. A recorded value the declaration refuses,
 * or one the access answer withholds, is `undetermined` and states neither member; an absent
 * field or the authored `null` is no capture and satisfies every constraint.
 */
function mediaConstraintsOf(
  field: CompiledField,
  value: ValueState,
  computed: ComputedValue | undefined,
  wire: WireValue | undefined,
  raw: unknown,
): MediaConstraints | undefined {
  const { accept, minBytes, maxBytes } = field;
  if (accept === undefined && minBytes === undefined && maxBytes === undefined) return undefined;
  const isArray = field.primitive === 'array';
  let subject: WireValue | undefined;
  if (computed !== undefined) {
    if (computed.kind === 'undetermined') return { kind: 'undetermined' };
    subject = computed.value;
  } else {
    if (value.kind === 'withheld') return { kind: 'undetermined' };
    subject = wire;
    if (value.kind === 'absent' && raw === undefined) return { kind: 'within' };
    if (subject === undefined) return { kind: 'undetermined' };
  }
  if (subject === null) return { kind: 'within' };
  const elements = isArray ? (isWireArray(subject) ? subject : undefined) : [subject];
  if (elements === undefined) return { kind: 'undetermined' };
  const violations: MediaConstraintViolation[] = [];
  elements.forEach((element, index) => {
    if (element === null) return;
    const members = wireMembers(element);
    if (members === undefined) return;
    const mime = members['mime'];
    const byteSize = members['byteSize'];
    if (
      typeof mime !== 'string' ||
      typeof byteSize !== 'number' ||
      !Number.isSafeInteger(byteSize) ||
      byteSize < 0
    ) {
      return;
    }
    const at = isArray ? { index } : {};
    if (accept !== undefined && !mediaAcceptMatches(accept, mime)) {
      violations.push({ kind: 'accept', mime, limit: accept, ...at });
    }
    if (minBytes !== undefined && byteSize < minBytes) {
      violations.push({ kind: 'minBytes', byteSize, limit: minBytes, ...at });
    }
    if (maxBytes !== undefined && byteSize > maxBytes) {
      violations.push({ kind: 'maxBytes', byteSize, limit: maxBytes, ...at });
    }
  });
  // A non-record element cannot be a `media_ref` the wire admitted, so the value is unreadable
  // rather than compliant: `return` above skipped it and only a shape check would notice.
  if (!isArray && !isRecord(subject)) return { kind: 'undetermined' };
  if (isArray && !elements.every((element) => element === null || isRecord(element))) {
    return { kind: 'undetermined' };
  }
  return violations.length === 0 ? { kind: 'within' } : { kind: 'violated', violations };
}

/** The entry count of a wire list, where `null` is the authored empty list. */
function listLength(value: WireValue): number | undefined {
  if (value === null) return 0;
  return isWireArray(value) ? value.length : undefined;
}

/**
 * The declared fractional-digit bound of one `decimal` value, `MODEL-2.1.27`.
 *
 * The scale is read from the value's canonical decimal text, the same text every other decimal
 * reader accepts. An absent value and the authored `null` are no value to judge, so they are
 * `within`; a value the device may not read and a computation that has not decided are
 * `undetermined` and never block. A string that is not canonical decimal text is unreadable
 * rather than compliant: the wire reader refused it before it could become a value.
 */
function decimalScaleOf(
  field: CompiledField,
  value: ValueState,
  computed: ComputedValue | undefined,
  wire: WireValue | undefined,
  raw: unknown,
): DecimalScale | undefined {
  const maxScale = field.maxScale;
  if (maxScale === undefined) return undefined;
  let subject: string | undefined;
  if (computed !== undefined) {
    if (computed.kind === 'undetermined') return { kind: 'undetermined', maxScale };
    if (computed.value === null) return { kind: 'within', maxScale };
    subject = typeof computed.value === 'string' ? computed.value : undefined;
  } else {
    if (value.kind === 'withheld') return { kind: 'undetermined', maxScale };
    if (value.kind === 'absent' && (raw === undefined || raw === null)) {
      return { kind: 'within', maxScale };
    }
    // The authored `null` is no value to judge; presence is `required`'s question.
    if (wire === null) return { kind: 'within', maxScale };
    subject = typeof wire === 'string' ? wire : undefined;
  }
  if (subject === undefined) return { kind: 'undetermined', maxScale };
  const decimal = tryDecimalString(subject);
  if (decimal === undefined) return { kind: 'undetermined', maxScale };
  const scale = fractionalDigitCount(decimal);
  return scale <= maxScale
    ? { kind: 'within', maxScale, scale }
    : {
        kind: 'aboveMax',
        maxScale,
        scale,
        value: decimal,
        ...(field.maxScaleMessageKey === undefined ? {} : { messageKey: field.maxScaleMessageKey }),
      };
}

/**
 * The `empty()` four-state answer for one required field (`missing`, `satisfied`, `undetermined`,
 * `deferred`), `RULES-2.1.5`.
 *
 * Only a gap the respondent may close is a blocker. A binding the access answer does not let a
 * user write is filled by the tier that holds it, so an absent or `null` value there is the same
 * handoff a redaction is (`ACCESS-3.1.2`): a `read_only` control with no value is not an
 * unfixable gap, and a `masked` or `hidden` one is not the respondent's question at all.
 */
export function requiredStatus(
  requirement: Requirement,
  presence: Presence,
  fillable: boolean,
): RequiredStatus {
  // Failing optional does not make an unreadable condition a satisfied requirement.
  if (requirement.undetermined) return 'undetermined';
  if (!requirement.required) return 'satisfied';
  switch (presence) {
    case 'absent':
    case 'null':
      return fillable ? 'missing' : 'deferred';
    case 'redacted':
      // Redaction is the server's handoff, not a question for the respondent. `empty()` on the
      // same path already answers `DEFERRED` (`ACCESS-3.1.2`, `EXPR-9.1.8`).
      return 'deferred';
    case 'undetermined':
      return 'undetermined';
    case 'present':
    case 'unreadable':
      // Presence is metadata: a stored `write_only` value the device may not read was still
      // recorded, so the requirement is satisfied without reading it.
      return 'satisfied';
  }
}

/**
 * An item member's requirement, folded up from its non-hidden rows (`row.access !== 'hidden'`).
 *
 * A member of an array holds one value per row and none of its own, so asking `empty()` at a
 * field-level path would answer `missing` for every record. The rows answer instead: a visible
 * row missing the member makes the field `missing`, a visible row that cannot decide makes it
 * `undetermined`, hidden rows (`row.access === 'hidden'`) are excluded from the fold, and zero
 * non-hidden rows satisfy it vacuously.
 *
 * Zero rows only satisfy a requirement when the engine actually addressed the rows: an array
 * whose identity is withheld or does not reconcile has no rows to answer, so a requirement that
 * reaches it was never decided and is `undetermined`, never `satisfied`.
 */
function foldedRequired(
  rows: readonly FormRowState[],
  addressed: boolean,
  requirement: boolean,
): RequiredStatus {
  if (rows.some((row) => row.access !== 'hidden' && row.missingRequired === 'missing')) {
    return 'missing';
  }
  if (rows.some((row) => row.access !== 'hidden' && row.missingRequired === 'undetermined')) {
    return 'undetermined';
  }
  // A row the server redacted is a handoff; one row's missing value still outranks it above.
  if (rows.some((row) => row.access !== 'hidden' && row.missingRequired === 'deferred')) {
    return 'deferred';
  }
  return !addressed && requirement ? 'undetermined' : 'satisfied';
}

/**
 * Whether a `required` rule names one member of an array, in either scope.
 *
 * The rows carry a decided requirement, so with no rows this is what says a question still
 * exists: a field-scope rule the derivation could not read for lack of a row, or an item-scope
 * rule the report could not address at all.
 */
function memberRequirement(context: FieldContext, declared: DeclaredField): boolean {
  if (declared.requirement.required || declared.requirement.undetermined) return true;
  const array = declared.array;
  if (array === undefined) return false;
  return (context.rules.itemByArray.get(array.fieldId) ?? []).some(
    (rule) => rule.kind === 'required' && rule.targetFieldId === declared.field.fieldId,
  );
}

/** Whether a writer owns one field, so no control may fill it. */
function isSystemComputed(
  context: FieldContext,
  fieldId: string,
  arrayFieldId: string | undefined,
): boolean {
  if (context.writers.fields.has(fieldId)) return true;
  if (arrayFieldId === undefined) return false;
  return context.writers.itemMembers.has(itemWriterKey(arrayFieldId, fieldId));
}

/** The result of a field-scope writer, when one owns the field. */
function writerResultOf(context: FieldContext, field: CompiledField): RuleResult | undefined {
  for (const rule of context.rules.byField.get(field.fieldId) ?? []) {
    if (rule.kind === 'compute' || rule.kind === 'defaultCompute') return resultOf(context, rule);
  }
  return undefined;
}

/** The value a field-scope writer produced for a field, honouring delivery. */
function computationOf(
  context: FieldContext,
  field: CompiledField,
  deliverable: boolean,
): FieldComputation {
  const result = writerResultOf(context, field);
  if (result === undefined) return { kind: 'none' };
  const overridden = context.snapshot.overridden?.has(result) === true;
  if (result.status !== 'PASS') {
    return {
      kind: 'undetermined',
      status: result.status,
      ...(overridden ? { overridden: true as const } : {}),
    };
  }
  // A PASS writer owns the field whether or not the report states its value. The report omits
  // the value of a target delivery withholds (`[ACCESS-7.1.6]`), and the entry must say the
  // value is withheld rather than that no rule produced one.
  return deliverable && result.value !== undefined
    ? { kind: 'value', value: result.value, ...(overridden ? { overridden: true as const } : {}) }
    : { kind: 'withheld', ...(overridden ? { overridden: true as const } : {}) };
}

/** The validate messages a field-scope rule raised for one field. */
function messagesOf(context: FieldContext, fieldId: string): readonly FieldMessage[] {
  const messages: FieldMessage[] = [];
  for (const rule of context.rules.byField.get(fieldId) ?? []) {
    if (rule.kind !== 'validate') continue;
    const result = resultOf(context, rule);
    pushMessage(messages, result);
  }
  return messages;
}

/** Adds one rule result's message, when it is one a caller shows. */
function pushMessage(messages: FieldMessage[], result: RuleResult): void {
  if (result.status === 'PASS' || result.messageKey === undefined) return;
  messages.push({
    ruleId: result.ruleId,
    severity: result.severity,
    status: result.status,
    messageKey: result.messageKey,
    ...(result.params === undefined ? {} : { params: result.params }),
    ...(result.paramsWithheld === true ? { paramsWithheld: result.paramsWithheld } : {}),
  });
}

/**
 * The held value an option domain refuses, `[DATA-5.1.3]`.
 *
 * The declared domain comes from the artifact; a `host` source's domain is the one the host's
 * loader returned for this binding, so a selection the loader no longer offers is reported
 * here once and nowhere else. A domain that has not been loaded decides nothing: an unanswered
 * question is not a refusal. The comparison is `sameWireValue`, so an integer code and its
 * text spelling stay two options.
 *
 * A `field` source is deliberately absent here: its domain is another field's derived state,
 * which may be declared after this one, so `withFieldSourceEligibility` fills that arm once
 * every field exists. This function decides only the domains an entry already carries.
 */
function invalidValueOf(
  context: FieldContext,
  field: CompiledField,
  value: ValueState,
  ref: FieldRef,
): WireValue | undefined {
  if (value.kind !== 'value') return undefined;
  const domain =
    field.options !== undefined
      ? declaredDomainOf(field)
      : field.optionSource?.kind === 'host'
        ? context.options.optionDomains?.get(fieldKey(ref))
        : undefined;
  if (domain === undefined) return undefined;
  return ineligibleOptionValue(value.value, domain);
}

/**
 * The declared and host-loaded option codes one binding may not offer now, `ENGINE-7.1.7`.
 *
 * A declared answer comes from the evaluation that decided it, and a host page's answer is taken
 * as given: the engine evaluates no declaration for a code it does not know. The two sources are
 * one list because a control paints one list, and a code is only ever in one of them.
 */
function unavailableOptionsOf(
  context: FieldContext,
  field: CompiledField,
  ref: FieldRef,
): readonly UnavailableOption[] | undefined {
  const key = fieldKey(ref);
  const declared = declaredUnavailableOptions(
    context.snapshot.optionAvailability.get(key)?.options,
  );
  const host =
    field.optionSource?.kind === 'host'
      ? hostUnavailableItems(context.options.optionDomains?.get(key)).flatMap((item) => {
          const option = hostUnavailableOption(item);
          return option === undefined ? [] : [option];
        })
      : [];
  const options = [...declared, ...host];
  return options.length === 0 ? undefined : options;
}

/**
 * The declared domain as the wire values the control can hold, `[MODEL-3.1.5]`.
 *
 * The mapping from a code to the value the record holds is `optionCodeValue`, shared with the
 * availability answer that has to name the code a held value belongs to.
 */
function declaredDomainOf(field: CompiledField): readonly OptionValue[] {
  return (field.options ?? []).map((option) => ({ value: optionCodeValue(field, option.code) }));
}

/**
 * Whether the declaration that supplies a natural row's identity may be stated by this device.
 *
 * A natural row key is a value of the key member, so an access answer that withholds the member
 * withholds the identity it would spell. That is the quoting answer rather than delivery: a
 * `write_only` key this session wrote is delivered and still never stated
 * (`[ACCESS-1.3.4]`), so a row whose only name is that value states no key. Resolving the same
 * projection without the session writes is the stricter question, so a quotable declaration is one
 * delivery also permits. A value-mode key *is* the item, and the array's own answer already decided
 * that question (`declarationOwnDeliverable`), so only a key member is asked here. The redaction set is
 * consulted first because it collapses a row-scoped `(fieldId, rowKey)` pair to the field,
 * exactly as the reader does: a withheld member supplies no key for any row.
 */
function identityStateable(context: FieldContext, fieldId: string): boolean {
  return context.snapshot.access.mayQuote({ fieldId });
}

/**
 * The rows an array addresses, and how their identity is derived.
 *
 * Which rows an array has and what names each one is one fact, and the addressing authority
 * owns it, so the engine's identity and this derivation can never disagree about a row key. An
 * array that addresses nothing — an unreconciled manifest, an array declared inside another
 * array — states no row rather than a guessed one.
 *
 * Identity is a record value in two of the three modes, and a value the access answer withholds
 * is one the derivation must not spell ([ACCESS-7.1.6]): the array is therefore not addressable
 * at all when its own declaration is undeliverable, not only when its key member is. A withheld
 * container must state no key, length or derived property ([ACCESS-1.3.4]), and a row's key is
 * all three. An `assigned` identity is the host's manifest rather than a record value, so the
 * key member question does not arise; the container's own delivery still does.
 *
 * A writer that owns the whole array produces the value the report keys rows from, so the rows
 * are read from that value rather than from the submitted record. An undecided writer states no
 * mode at all: claiming the declared mode over zero rows would contradict the row keys the
 * report carries.
 */
function addressRows(
  context: FieldContext,
  field: CompiledField,
  ancestorsDeliverable: boolean,
): Addressing {
  if (!ancestorsDeliverable || !declarationOwnDeliverable(context, field)) {
    return UNSUPPORTED_ADDRESSING;
  }
  const declaration = declarationOf(context.compiled, field.fieldId);
  if (declaration === undefined || !declaration.topLevel) return UNSUPPORTED_ADDRESSING;
  const own = context.snapshot.computed.get(field.fieldId);
  const addressing =
    own === undefined
      ? addressingOf(
          context.compiled,
          field.fieldId,
          context.snapshot.input.values,
          context.options.identity,
        )
      : computedAddressing(field, own, context.options.identity?.get(field.fieldId));
  if (addressing.outcome !== 'addressed') return UNSUPPORTED_ADDRESSING;
  const identityFieldId = addressing.mode === 'natural' ? addressing.identityFieldId : undefined;
  // A natural key that a writer owns is a key the report already spells from the written value,
  // while this derivation would read the submitted one: two answers to one question. The array
  // is left unaddressable rather than restating the submission's key.
  if (
    identityFieldId !== undefined &&
    identitySourceComputed(context, field.fieldId, identityFieldId)
  ) {
    return UNSUPPORTED_ADDRESSING;
  }
  if (identityFieldId !== undefined && !identityStateable(context, identityFieldId)) {
    return UNSUPPORTED_ADDRESSING;
  }
  if (
    identityFieldId !== undefined &&
    addressing.rows.some(
      (row) => !context.snapshot.access.mayQuote({ fieldId: identityFieldId, rowKey: row.rowKey }),
    )
  ) {
    // A key is a value too: one row whose key may not be stated makes the row set unaddressable
    // rather than spelling that key through `addressableRows` or a row entry.
    return UNSUPPORTED_ADDRESSING;
  }
  return { rowAddressing: addressing.mode, rows: addressing.rows };
}

/**
 * The list a container's derived rows read their values from.
 *
 * A writer's decided value is the list the report keys rows from, so the rows state it; a
 * submitted list is the wire reader's answer, and none when it refused it.
 */
function rowValuesOf(
  computed: ComputedValue | undefined,
  submittedWire: WireValue | undefined,
): readonly WireValue[] | undefined {
  if (computed !== undefined) {
    return computed.kind === 'decided' ? effectiveListOf(computed.value) : undefined;
  }
  return submittedWire !== undefined && isWireArray(submittedWire) ? submittedWire : undefined;
}

/** The items a writer's decided array value holds; `null` is the authored empty list. */
function effectiveListOf(value: WireValue): readonly WireValue[] | undefined {
  if (value === null) return [];
  return isWireArray(value) ? value : undefined;
}

/** The addressing a writer's own entry states for the array it owns. */
function computedAddressing(
  field: CompiledField,
  entry: ComputedValue,
  manifest: readonly (string | number)[] | undefined,
): ReturnType<typeof addressingOfItems> {
  if (entry.kind === 'undetermined') {
    return { outcome: 'unsupported', reason: 'undetermined' };
  }
  const items = effectiveListOf(entry.value);
  if (items === undefined) return { outcome: 'unsupported', reason: 'not-a-list' };
  return addressingOfItems(field, items, manifest);
}

/** Whether a writer owns the declaration that supplies one array's row identity. */
function identitySourceComputed(
  context: FieldContext,
  arrayFieldId: string,
  identityFieldId: string,
): boolean {
  if (context.writers.fields.has(identityFieldId)) return true;
  return context.writers.itemMembers.has(itemWriterKey(arrayFieldId, identityFieldId));
}

/** The messages a row-wide validate rule raised, attached to the array field and row. */
function arrayRowStates(
  context: FieldContext,
  field: CompiledField,
  rows: readonly AddressableRow[],
  deliverable: boolean,
  elementDelivers: boolean,
  items: readonly WireValue[] | undefined,
): readonly FormRowState[] {
  const rowWide = (context.rules.itemByArray.get(field.fieldId) ?? []).filter(
    (rule) => rule.kind === 'validate' && rule.targetFieldId === undefined,
  );
  // A row's value is the element the container's own wire validation accepted, at the same
  // index: `ValueState` promises a canonical value, and a record holding a member its
  // declaration refuses has none to deliver. Every row then reports `absent` exactly as the
  // container does, rather than spelling the refused member to a caller that trusts the type.
  const checked = items;
  return rows.map((row, index) => {
    const messages: FieldMessage[] = [];
    if (rowWide.length > 0) {
      // One token for the row, however many row-wide rules ask about it.
      const token = rowToken(row.rowKey);
      for (const rule of rowWide) {
        const result = resultForRowOrRule(context, rule.ruleId, token);
        if (result !== undefined) pushMessage(messages, result);
      }
    }
    const access = context.snapshot.access.accessFor({
      fieldId: field.fieldId,
      rowKey: row.rowKey,
    });
    const value = checked?.[index];
    // A row element carries every member the row holds, so one this device may not receive
    // withholds the element with it, and states why (`[ACCESS-3.1.2]`). A value-mode array
    // declares no members: its element *is* the container's own value, so the payload answer
    // decides it.
    const named = (field.fields ?? []).length > 0;
    const withheld = named ? rowElementWithheld(context, field, row.rowKey) : undefined;
    const classified: ValueState =
      withheld === undefined
        ? classifyValue(
            presenceOf(value, context.redacted, field.fieldId),
            classifyAccess(access, named ? elementDelivers : deliverable),
            context.snapshot.access.sessionWriteKeys,
            value,
            { fieldId: field.fieldId, rowKey: row.rowKey },
          )
        : { kind: 'withheld', reason: withheld };
    // A scalar array's domain belongs to the container selection. Each value row judges its
    // member against that same domain, exactly as the container's multi-select answer does.
    const invalidValue = invalidValueOf(context, field, classified, {
      fieldId: field.fieldId,
    });
    return {
      rowKey: row.rowKey,
      access,
      value: classified,
      ...(invalidValue === undefined ? {} : { invalidValue }),
      computation: { kind: 'none' },
      required: false,
      enabled: permitsUserWrite(access) && enabledByRules(context, field.fieldId),
      fillable: false,
      missingRequired: 'satisfied',
      messages,
    };
  });
}

/**
 * One item member's per-row facts: the value, whether the row's rule leaves it fillable, the
 * requirement it must satisfy and the cell messages a `validate` rule attached to it.
 *
 * A field-scope `required` or `enabled` rule naming the member decides it in every row, so its
 * answer is conjuncted into the row facts rather than left at a field path no row holds. The
 * cell is read from the row at the member's own path inside it, so a member of a record the row
 * carries is not mistaken for a member of the array itself.
 */
function memberRowStates(
  context: FieldContext,
  field: CompiledField,
  declared: DeclaredField,
  addressing: Addressing,
): readonly FormRowState[] {
  const array = declared.array;
  if (array === undefined) return [];
  const rules = (context.rules.itemByArray.get(array.fieldId) ?? []).filter(
    (rule) => rule.targetFieldId === field.fieldId,
  );
  const visible = declared.visible;
  const systemComputed = isSystemComputed(context, field.fieldId, array.fieldId);
  return addressing.rows.map((row) => {
    // Meet the array's row access with every intermediate record container and the member itself
    // so per-row restrictions on a nested record propagate to its descendants in that row.
    let access = context.snapshot.access.accessFor({
      fieldId: array.fieldId,
      rowKey: row.rowKey,
    });
    for (const segment of declared.rowPath) {
      access = meetAccess(
        access,
        context.snapshot.access.accessFor({ fieldId: segment, rowKey: row.rowKey }),
      );
    }
    const raw = rawAt(row.item, declared.rowPath);
    const read = readValueAt(row.item, declared.rowPath, field);
    const wire = read.kind === 'value' ? read.value : undefined;
    const computed =
      context.snapshot.computed.getRow(field.fieldId, row.rowKey) ??
      context.snapshot.computed.get(field.fieldId);
    const presence = presenceOfField(context, raw, field, wire, computed, row.rowKey);
    // The writer is the sole authority for the cell it owns, exactly as it is for a field-level
    // target: passing the submitted cell here reported a computed member as the value it
    // replaced, so the row binding and the patch list disagreed with the writer's own result
    // (`[ENGINE-3.1.2]`). A default with no overlay entry leaves the stored cell in force.
    const deliveredWire = computed?.kind === 'decided' ? computed.value : wire;
    const rowDelivers =
      !context.snapshot.access.hiddenRow(array.fieldId) &&
      rowMemberDelivers(context, declared, array, row.rowKey);
    const rowAccess = classifyAccess(access, rowDelivers);
    const value = classifyValue(
      presence,
      rowAccess,
      context.snapshot.access.sessionWriteKeys,
      deliveredWire,
      { fieldId: field.fieldId, rowKey: row.rowKey },
    );
    const refusal = refusalOf(
      read,
      context,
      presence,
      rowAccess,
      field.fieldId,
      computed !== undefined,
      row.rowKey,
    );
    const invalidValue = invalidValueOf(context, field, value, {
      fieldId: field.fieldId,
      rowKey: row.rowKey,
    });
    // The capture lives in this row, so the declared `accept` and byte bounds are answered
    // against the row's own validated value — never against the member's absent field-level
    // one, which made an authored capture policy compile and silently admit anything.
    const rowMedia = mediaConstraintsOf(field, value, computed, wire, raw);
    const rowDecimalScale = decimalScaleOf(field, value, computed, wire, raw);
    const unavailableOptions = unavailableOptionsOf(context, field, {
      fieldId: field.fieldId,
      rowKey: row.rowKey,
    });
    // Every per-row rule answer is one map hit, so the row's token is built once and shared by
    // the requirement, the enablement, the messages and the writer.
    const facts =
      rules.length === 0
        ? NO_ROW_RULE_FACTS
        : rowRuleFacts(context, rules, rowToken(row.rowKey), rowDelivers);
    const required = declared.requirement.required || facts.requirement.required;
    const requiredSeverity = strongestSeverity(
      declared.requirement.required ? declared.requirement.severity : undefined,
      facts.requirement.required ? facts.requirement.severity : undefined,
    );
    // A row can be required by a field-scope rule that reaches every row and by an item rule;
    // the sentence is the first of those that declared one, so neither source is silently
    // preferred over the other.
    const requirementMessage =
      facts.requirement.required && facts.requirement.messageKey !== undefined
        ? facts.requirement
        : declared.requirement.required && declared.requirement.messageKey !== undefined
          ? declared.requirement
          : undefined;
    const enabled = permitsUserWrite(access) && declared.enabledByRules && facts.enabled;
    return {
      rowKey: row.rowKey,
      access,
      value,
      ...(invalidValue === undefined ? {} : { invalidValue }),
      ...(refusal === undefined ? {} : { refusal }),
      ...(rowMedia === undefined ? {} : { media: rowMedia }),
      ...(rowDecimalScale === undefined ? {} : { decimalScale: rowDecimalScale }),
      ...(unavailableOptions === undefined ? {} : { unavailableOptions }),
      computation: facts.computation,
      required,
      enabled,
      fillable:
        visible &&
        enabled &&
        permitsUserWrite(access) &&
        !systemComputed &&
        field.primitive !== 'signature_ref',
      missingRequired: requiredStatus(
        {
          required,
          undetermined: declared.requirement.undetermined || facts.requirement.undetermined,
        },
        presence,
        context.snapshot.access.mayFill({ fieldId: field.fieldId, rowKey: row.rowKey }),
      ),
      ...(requiredSeverity === undefined ? {} : { requiredSeverity }),
      ...(requirementMessage?.messageKey === undefined
        ? {}
        : { requiredMessageKey: requirementMessage.messageKey }),
      ...(requirementMessage?.params === undefined
        ? {}
        : { requiredParams: requirementMessage.params }),
      ...(requirementMessage?.paramsWithheld === true
        ? { requiredParamsWithheld: requirementMessage.paramsWithheld }
        : {}),
      messages: facts.messages,
    };
  });
}

/** The per-row facts a member states when no item rule names it. */
const NO_ROW_RULE_FACTS: RowRuleFacts = {
  requirement: { required: false, undetermined: false },
  enabled: true,
  computation: { kind: 'none' },
  messages: [],
};

/** Everything one row's item rules state about a member. */
interface RowRuleFacts {
  readonly requirement: Requirement;
  readonly enabled: boolean;
  readonly computation: FieldComputation;
  readonly messages: readonly FieldMessage[];
}

/**
 * Every per-row fact of one member in one pass over the rules that name it.
 *
 * The four questions a row answers — is it required, is it enabled, what did its writer produce,
 * which cells failed — read the same rules, so they are answered together. Asking each question
 * in its own loop walked the member's rules four times per row, which is four times the rows
 * times the rules on every commit that re-derives the array.
 */
function rowRuleFacts(
  context: FieldContext,
  rules: readonly CompiledRule[],
  token: string,
  deliverable: boolean,
): RowRuleFacts {
  let required = false;
  let undetermined = false;
  let severity: Severity | undefined;
  let requiredMessageKey: string | undefined;
  let requiredParams: Readonly<Record<string, WireValue>> | undefined;
  let requiredParamsWithheld: true | undefined;
  let enabled = true;
  const messages: FieldMessage[] = [];
  let computation: FieldComputation | undefined;
  for (const rule of rules) {
    switch (rule.kind) {
      case 'required': {
        const result = resultForRow(context, rule.ruleId, token);
        if (result === undefined) {
          // A required rule that could not address its rows reports once for the whole rule.
          // Silently satisfying the row would let an unreadable condition look satisfied, so the
          // row-less answer decides: it leaves the row open only when the device could decide it
          // and did not (`RULES-2.1.1`). Only a block-severity requirement can do that.
          if ((rule.severity ?? 'block') !== 'block') break;
          const rowless = context.rules.rowlessResults.get(rule.ruleId)?.[0];
          if (
            rowless === undefined ||
            context.rules.undecided.dispositionOf(rule.ruleId, rowless) === 'undetermined'
          ) {
            undetermined = true;
          }
          break;
        }
        if (result.status === 'PASS') {
          required = true;
          severity = strongestSeverity(severity, result.severity);
          // One sentence per requirement: the first declaring rule that held, in declaration
          // order, is the row's message.
          if (requiredMessageKey === undefined && result.messageKey !== undefined) {
            requiredMessageKey = result.messageKey;
            requiredParams = result.params;
            requiredParamsWithheld = result.paramsWithheld;
          }
          break;
        }
        // A block-severity condition the device could never decide, or one the server settles,
        // holds this row to nothing: only a gap the row can be asked to close stays open
        // (`RULES-2.1.1`, `RULES-2.1.5`).
        if (
          result.severity === 'block' &&
          context.rules.undecided.dispositionOf(rule.ruleId, result) === 'undetermined'
        ) {
          undetermined = true;
        }
        break;
      }
      case 'enabled': {
        const result = resultForRow(context, rule.ruleId, token);
        if (result === undefined || result.status !== 'PASS') enabled = false;
        break;
      }
      case 'validate': {
        const result = resultForRowOrRule(context, rule.ruleId, token);
        if (result !== undefined) pushMessage(messages, result);
        break;
      }
      case 'compute':
      case 'defaultCompute': {
        // The first writer with an answer owns the cell; a later one would be a second writer
        // the compiler refuses.
        if (computation !== undefined) break;
        const result = resultForRowOrRule(context, rule.ruleId, token);
        if (result === undefined) break;
        const overridden = context.snapshot.overridden?.has(result) === true;
        if (result.status !== 'PASS') {
          computation = {
            kind: 'undetermined',
            status: result.status,
            ...(overridden ? { overridden: true as const } : {}),
          };
          break;
        }
        // As at field scope: a PASS writer owns the row whether or not the report states the
        // value, so a value delivery withholds is `withheld`, not `none`.
        computation =
          deliverable && result.value !== undefined
            ? {
                kind: 'value',
                value: result.value,
                ...(overridden ? { overridden: true as const } : {}),
              }
            : { kind: 'withheld', ...(overridden ? { overridden: true as const } : {}) };
        break;
      }
      case 'visible':
      case 'gate':
      case 'screen':
        // Not per-row member facts: visibility, a gate verdict and a screen decision each
        // answer for the declaration or the whole record, never for one row's member.
        break;
      default:
        // A new kind must state how it answers a row, not silently contribute nothing.
        return assertNever(rule);
    }
  }
  return {
    requirement: {
      required,
      undetermined,
      ...(severity === undefined ? {} : { severity }),
      ...(requiredMessageKey === undefined ? {} : { messageKey: requiredMessageKey }),
      ...(requiredParams === undefined ? {} : { params: requiredParams }),
      ...(requiredParamsWithheld === true ? { paramsWithheld: requiredParamsWithheld } : {}),
    },
    enabled,
    computation: computation ?? { kind: 'none' },
    messages,
  };
}

/**
 * One row's lookup token, built once and shared by every rule result the row answers.
 *
 * The token is the map key every row result is indexed by. Building it inside each lookup made
 * one pass build a token per (rule, row) pair; a row derived against K rules built K tokens for
 * the same string.
 */
function rowToken(rowKey: string | number): string {
  noteReportRowTokenBuild();
  return rowKeyToken(rowKey);
}

/** The result one item rule produced for one row, matched by its wire-typed key. */
function resultForRow(
  context: FieldContext,
  ruleId: string,
  token: string,
): RuleResult | undefined {
  return context.rules.rowResults.get(ruleId)?.get(token);
}

/**
 * One rule's answer for one row: the row's own result, or the whole-rule result a rule states
 * when it could not address its rows at all (a server-tier deferral, an unreadable array).
 * Attaching the row-less answer to every addressed row keeps an offline handoff visible per
 * row instead of making the rows look decided.
 */
function resultForRowOrRule(
  context: FieldContext,
  ruleId: string,
  token: string,
): RuleResult | undefined {
  return resultForRow(context, ruleId, token) ?? context.rules.rowlessResults.get(ruleId)?.[0];
}
