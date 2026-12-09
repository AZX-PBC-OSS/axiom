import type {
  DatasetColumn,
  LiteralDomain,
  LookupMissReason,
  LookupPort,
  LookupProvenance,
  Outcome,
} from '../../model/types.js';
import { isScalarPrimitive } from '../../model/types.js';
import { isRecord } from '../../model/guards.js';
import type { Evaluated, Presence } from './value.js';

/**
 * Everything expression evaluation needs from the world it reads: resolved paths, the
 * declared domain of a path, presence and relevance metadata, and the environment's
 * capability flags. Rules and standalone guard evaluation supply different readers, but
 * the language's own semantics live once, above this seam.
 */
export interface ExpressionHost {
  /** Reads a declared path, memoised by the reader for one evaluation. */
  read(path: string): Evaluated;
  /** The declared primitive of a path, for the operand typing the artifact states. */
  domainOf(path: string): LiteralDomain | undefined;
  /**
   * The declared members of a record path, in declaration order, or `undefined` when the path
   * is not a closed record.
   *
   * A `record` field's members are declared by the artifact; a record-typed context root's are
   * not. `keys` and `values` read this rather than the value's own keys, so a field the record
   * omits is still one of its declared members and an open root is refused rather than read as
   * whatever the host happened to send.
   */
  recordMembersOf(path: string): Readonly<Record<string, LiteralDomain>> | undefined;
  /**
   * The declared members of a record array's rows, with each member's domain, or `undefined`
   * when the array's items are not declared records. A comprehension over a declared array of
   * rows binds each row as a closed record, so `map(r in f_rows: keys(r))` is well defined.
   */
  recordItemMembersOf(path: string): Readonly<Record<string, LiteralDomain>> | undefined;
  /**
   * The declared element domain of an array path, or `undefined` when the declaration states
   * none (an open list) or names record items rather than a primitive.
   */
  elementDomainOf(path: string): LiteralDomain | undefined;
  /** Presence metadata for a path, which is not the same question as its value. */
  presence(path: string): Presence;
  /**
   * Whether this device may read the value at `path` at all. Presence and
   * access are different questions: a masked, hidden or not-yet-written `write_only` field is
   * present to the record and still unreadable here.
   */
  canRead(path: string): boolean;
  /** Relevance metadata for a path: it never reads the value. */
  isRelevant(path: string): boolean;
  /** A non-authorisation capability flag supplied by the environment. */
  hasCapability(name: string): boolean;
  /**
   * The canonical row key of one item of a declared array. `undefined`
   * means the row cannot be identified here, so a binding that needs one fails closed
   * rather than matching an array position.
   */
  rowKeyOf(arrayPath: string, index: number): string | number | undefined;
  /**
   * Marks the current position in the disclosure-taint stream. A read of a value a payload may
   * not state taints the stream so a caller can keep that value out of the report.
   */
  taintMark?(): number;
  /**
   * The fields a read since `mark` touched whose value a payload must not state: a hidden and
   * excluded one, one delivery withholds, or a `write_only` value this session wrote.
   */
  taintedSince?(mark: number): readonly string[];
  /**
   * Records that the rule in force read an input that held no decided value, `RULES-2.1.1`.
   *
   * The evaluator answers this for a binder read the reader never sees: a row member the row does
   * not carry, or a member no writer produced. The reader answers its own value reads, and the two
   * are the complement of the refusals an access answer records.
   */
  noteMissingInput?(): void;
  /**
   * Records a withheld member read through a binder against the rule instance consuming it.
   * The container read records which row supplied the withheld member; a `$prev` or `$next` read
   * must also record the refusal for the row whose rule actually consumed it.
   */
  noteRefusedInput?(fieldId: string): void;
  /**
   * Records that the rule in force read a value the server holds, `[ACCESS-3.1.2]`.
   *
   * The evaluator answers this for a binder read, which the reader never sees. The handoff survives
   * a Kleene fold that turns the `DEFERRED` into `UNKNOWN`, so readiness still states it.
   */
  noteDeferredInput?(): void;
  /**
   * Records that a binder read resolved to a host-redacted binding (`[ACCESS-3.1.2]`), distinct
   * from a server-tier compute deferral.
   */
  noteRedactedInput?(): void;
}

/**
 * The dataset seam: the store a host installed for this call, and where a resolution is
 * reported.
 *
 * The store answers what a table holds; the report is the caller's, because provenance and
 * a stale table belong to the evaluation being reported, not to the catalogue. A host that
 * installed no store leaves every table missing, which is `STALE_DATA` rather than an
 * empty answer.
 */
export interface LookupHost {
  readonly port: LookupPort | undefined;
  /**
   * The declared columns of one table, read from the store the host installed before the
   * evaluation's own wrappers replaced it.
   *
   * A resolution hands back bare output records, so the declaration that a column is a
   * `decimal` is lost at the store boundary unless the caller that holds the store states it.
   * `declaredColumnsOf` builds this from a port that answers `columns(tableId)`; a port that
   * does not leaves it absent, and the strict comparator and the domain-driven aggregates
   * then answer undecided rather than reading a spelling.
   */
  readonly columnsOf?: (tableId: string) => readonly DatasetColumn[] | undefined;
  /**
   * The host's record date: the date a data-bound set resolves against when
   * the call names no `asOf` of its own. Absent, an as-of-less membership
   * call on a data table stays stale.
   */
  readonly recordDate: string | undefined;
  /** Records one resolution's provenance, hit or miss. */
  recordProvenance(provenance: LookupProvenance): void;
  /** Reports that a required table version could not be resolved. */
  recordStaleData(tableId: string, reason: LookupMissReason): void;
}

/** Whether a value the store stated is the column list the table seam promises. */
function isColumnList(value: unknown): value is readonly DatasetColumn[] {
  if (!Array.isArray(value)) return false;
  const entries: readonly unknown[] = value;
  return entries.every(
    (entry) =>
      isRecord(entry) &&
      typeof entry['columnId'] === 'string' &&
      isScalarPrimitive(entry['primitive']) &&
      (entry['role'] === 'key' || entry['role'] === 'output'),
  );
}

/**
 * The columns capability of one store, or `undefined` when it states none.
 *
 * The capability is read structurally because the port contract is owned by the store seam:
 * a store that implements `columns(tableId)` answers here, and every store that does not
 * simply leaves the aggregate input domains undeclared. The returned list is validated at
 * this boundary rather than trusted, so a malformed store answer is ignored like no answer.
 *
 * This is called where the evaluation is assembled, before the pass replaces the store with
 * its memoised and version-pinned wrappers, so the capability reaches the expression without
 * the wrappers having to forward a method every store need not implement.
 */
export function declaredColumnsOf(
  port: LookupPort | undefined,
): ((tableId: string) => readonly DatasetColumn[] | undefined) | undefined {
  if (port === undefined) return undefined;
  const read: unknown = Reflect.get(port, 'columns');
  if (typeof read !== 'function') return undefined;
  return (tableId: string) => {
    const stated: unknown = Reflect.apply(read, port, [tableId]);
    return isColumnList(stated) ? stated : undefined;
  };
}

/**
 * The rule-scoped seam behind `rule_ok`, `no_blocking` and the step folds.
 *
 * Each reads fellow rules of the evaluation it runs inside, so only a rule engine can answer
 * them; a standalone guard supplies no host and the built-ins are refused there. The compiler
 * already restricts them to gate expressions.
 */
export interface RuleHost {
  /** The outcome of another rule under this evaluation. */
  outcomeOf(ruleId: string): Outcome;
  /** Whether no `block`-severity result of `kind` blocks under `RULES-1.1.5`. */
  noBlocking(kind: string): boolean;
  /**
   * Every rule the named step places folded to one outcome (`RULES-1.1.12`).
   *
   * Absent on a host that does not index the artifact's layout; the call then answers
   * `UNKNOWN` rather than guessing that the step passed.
   */
  readonly outcomeOfStep?: (stepId: string) => Outcome;
  /** Whether no `block`-severity rule the named step places blocks. */
  readonly noBlockingIn?: (stepId: string) => boolean;
  /** Whether every `required` rule the named step places is satisfied, folded to a four-state outcome. */
  readonly requiredIn?: (stepId: string) => Outcome;
}
