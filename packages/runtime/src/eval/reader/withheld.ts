import type { CompiledField } from '../../model/types.js';
import type { DeclaredPath } from '../reader-paths.js';
import type { WithheldFields } from './declarations.js';

/**
 * Why one read's value is off a surface that would state it: delivery withholds it, or only
 * quoting does.
 *
 * `delivery` implies both — a value no binding may be given is also one no payload may quote.
 * `quote` is reserved for the one answer the two disagree on: a `write_only` value this session
 * wrote, which its control, the rules and the submission projection read and which a message
 * parameter, a suggestion, a presentation readout or a lookup key must still not state
 * (`[ACCESS-1.3.4]`).
 */
type TaintKind = 'delivery' | 'quote';

/** One withheld read of one declaration. */
interface TaintEntry {
  readonly fieldId: string;
  readonly kind: TaintKind;
}

/**
 * The disclosure-taint stream: every read that touched a value the report must not state, in
 * read order. The report must not quote such a value in a parameter, a lookup key or a
 * presentation readout, so the caller marks the stream and asks what its own read observed.
 *
 * Three facts make a value unstateable. A `visible` rule can hide a field whose policy is
 * `exclude`, which is the visibility half; the resolved access can withhold delivery —
 * `masked`, `hidden`, a stored `write_only`, or a container or host redaction above the field;
 * and a `write_only` field this session wrote is delivered and still not quotable. The first
 * two are delivery's and independent of `allowMaskedRead`: that list lifts a mask for expression
 * reads and never for delivery, so a read it unlocks still taints. The third is quoting's alone,
 * which is why this log tags each entry: a caller that decides something rather than quoting it
 * asks {@link deliverySince}, and a payload asks {@link since}. Both views answer about the same
 * reads, so no caller can pair a mark with a stream that records different facts.
 *
 * The value is still delivered to the expression: a `visible` rule never stops an expression
 * reading a hidden field, `allowMaskedRead` never stops one reading a masked field, and a session
 * write never stops one reading the value the respondent typed. A value derived from such a read
 * is the computation's own and may be reported; only the read's payload, not what an expression
 * computes from it, is withheld. This log exists to keep the value out of the report, not out of
 * the language.
 */
export class WithheldTaint {
  private readonly log: TaintEntry[] = [];
  private readonly withheld: WithheldFields | undefined;
  private readonly walked: (path: string) => DeclaredPath | undefined;
  private readonly deliveryWithheld: (fieldId: string) => boolean;
  private readonly quoteWithheld: (fieldId: string) => boolean;
  /** Whether a session write names one declaration whose value quoting still refuses. */
  private readonly sessionWrittenUnquotable: (fieldId: string) => boolean;

  constructor(
    withheld: WithheldFields | undefined,
    walked: (path: string) => DeclaredPath | undefined,
    deliveryWithheld: (fieldId: string) => boolean = () => false,
    quoteWithheld: (fieldId: string) => boolean = () => false,
    sessionWrittenUnquotable: (fieldId: string) => boolean = () => false,
  ) {
    this.withheld = withheld;
    this.walked = walked;
    this.deliveryWithheld = deliveryWithheld;
    this.quoteWithheld = quoteWithheld;
    this.sessionWrittenUnquotable = sessionWrittenUnquotable;
  }

  /** The current position in the taint stream. */
  mark(): number {
    return this.log.length;
  }

  /** Every withheld field a read since `mark` touched, deduplicated in read order. */
  since(mark: number): readonly string[] {
    return distinctFields(this.log.slice(mark));
  }

  /**
   * The fields a read since `mark` touched whose value *delivery* withholds.
   *
   * A caller that decides something instead of quoting it asks this view: an availability or a
   * visibility predicate may read the value this session wrote and may not decide from one the
   * access answer withholds, and the two answers differ by exactly those session-written fields.
   */
  deliverySince(mark: number): readonly string[] {
    return distinctFields(this.log.slice(mark).filter((entry) => entry.kind === 'delivery'));
  }

  /**
   * Records the withheld fields one path's read touched.
   *
   * `withheldRows` is one array read's own statement of the member paths it removed, per row.
   */
  note(path: string, withheldRows?: readonly (readonly string[])[]): void {
    const walked = this.walked(path);
    if (walked === undefined) return;
    for (const fieldId of walked.declared) this.noteField(fieldId);
    if (walked.field.primitive === 'array') {
      // An array read states, per row, the members it removed (`withheldRows`). A member it
      // removed never reached the expression's value, so a payload folded from what it did
      // deliver is not quoting that member — and the binder over the same read answers the
      // removed cell `UNKNOWN` rather than its absence. A withheld member the read still
      // carries (a mask lifted for expression reads, a visibility exclusion, or a cell a
      // session write unlocked) is disclosed by any payload that quotes it, so it stays tainted.
      // Tainting every declaration instead would blank a readout folded from readable cells
      // beside a withheld sibling.
      this.noteCarriedMembers(walked.field, strippedMembersOf(withheldRows), '');
      return;
    }
    // A record travels as one payload, so a withheld member is disclosed even when the
    // expression addressed the record rather than the member: the payload cannot be split.
    this.noteMembers(walked.field);
  }

  /** Records one field, with the reason its value may not be stated. */
  noteField(fieldId: string): void {
    const kind = this.kindOf(fieldId);
    if (kind !== undefined) this.log.push({ fieldId, kind });
  }

  /**
   * Why one field is withheld, or `undefined` when a payload may quote it.
   *
   * The delivery half comes first and keeps the order it always had — the visibility exclusion,
   * then the access answer — so both views agree about everything delivery withholds, and
   * `'quote'` means "the payload alone refuses it".
   */
  private kindOf(fieldId: string): TaintKind | undefined {
    if (this.withholds(fieldId)) return 'delivery';
    return this.quoteWithheld(fieldId) ? 'quote' : undefined;
  }

  /** Whether one field's value is hidden-and-excluded, or withheld from delivery by access. */
  private withholds(fieldId: string): boolean {
    const withheld = this.withheld;
    if (
      withheld !== undefined &&
      withheld.candidates.has(fieldId) &&
      withheld.isWithheld(fieldId)
    ) {
      return true;
    }
    return this.deliveryWithheld(fieldId);
  }

  private noteMembers(field: CompiledField): void {
    for (const member of field.fields ?? []) {
      this.noteField(member.fieldId);
      this.noteMembers(member);
    }
  }

  /**
   * Taints the members of a delivered array that the value still carries although a payload may
   * not quote them.
   *
   * `stripped` is the read's own statement of the member paths it removed, relative to the row and
   * dotted through any record the row carries. A member outside that set was delivered to the
   * expression (a mask lifted by `allowMaskedRead`, a field hidden by a `visible` rule, or a cell a
   * session write unlocked), which is exactly the payload the report and the layout must not quote.
   * A member the set names was removed from *a* row, so it is tainted only when this session wrote
   * that declaration: the row that kept it is the one a payload would state.
   */
  private noteCarriedMembers(
    field: CompiledField,
    stripped: ReadonlySet<string>,
    prefix: string,
  ): void {
    for (const member of field.fields ?? []) {
      const path = prefix === '' ? member.fieldId : `${prefix}.${member.fieldId}`;
      if (!stripped.has(path)) {
        this.noteField(member.fieldId);
      } else if (this.sessionWrittenUnquotable(member.fieldId)) {
        // Recorded as quoting directly instead of through `kindOf`: the field-wide answer may
        // withhold delivery while this row's cell is delivered, and a delivery entry here would
        // make an availability predicate over the same read undecided for no reason.
        this.log.push({ fieldId: member.fieldId, kind: 'quote' });
      }
      this.noteCarriedMembers(member, stripped, path);
    }
  }
}

/** The distinct fields one window of the taint log names, in read order. */
function distinctFields(entries: readonly TaintEntry[]): readonly string[] {
  return [...new Set(entries.map((entry) => entry.fieldId))];
}

/** The union of the member paths one array read removed, over every row it delivered. */
function strippedMembersOf(
  withheldRows: readonly (readonly string[])[] | undefined,
): ReadonlySet<string> {
  if (withheldRows === undefined) return EMPTY_MEMBERS;
  const stripped = new Set<string>();
  for (const row of withheldRows) for (const path of row) stripped.add(path);
  return stripped;
}

const EMPTY_MEMBERS: ReadonlySet<string> = new Set();
