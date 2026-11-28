import type { CompiledField } from '../../model/types.js';
import type { DeclaredPath } from '../reader-paths.js';
import type { WithheldFields } from './declarations.js';

/**
 * The disclosure-taint stream: every read that touched a value the report must not state, in
 * read order. The report must not quote such a value in a parameter, a lookup key or a
 * presentation readout, so the caller marks the stream and asks what its own read observed.
 *
 * Two facts make a value unstateable. A `visible` rule can hide a field whose policy is
 * `exclude`, which is the visibility half; and the resolved access can withhold delivery —
 * `masked`, `hidden`, a stored `write_only`, or a container or host redaction above the field.
 * The second half is independent of `allowMaskedRead`: that list lifts a mask for expression
 * reads and never for delivery, so a read it unlocks still taints. A value derived from a
 * masked read is the computation's own and may be reported; only the read's payload, not what
 * an expression computes from it, is withheld.
 *
 * The value is still delivered to the expression: a `visible` rule never stops an expression
 * reading a hidden field, and `allowMaskedRead` never stops one reading a masked field. This log
 * exists to keep the value out of the report, not out of the language.
 */
export class WithheldTaint {
  private readonly log: string[] = [];
  private readonly withheld: WithheldFields | undefined;
  private readonly walked: (path: string) => DeclaredPath | undefined;
  private readonly deliveryWithheld: (fieldId: string) => boolean;

  constructor(
    withheld: WithheldFields | undefined,
    walked: (path: string) => DeclaredPath | undefined,
    deliveryWithheld: (fieldId: string) => boolean = () => false,
  ) {
    this.withheld = withheld;
    this.walked = walked;
    this.deliveryWithheld = deliveryWithheld;
  }

  /** The current position in the taint stream. */
  mark(): number {
    return this.log.length;
  }

  /** The withheld fields a read since `mark` touched, deduplicated in read order. */
  since(mark: number): readonly string[] {
    return [...new Set(this.log.slice(mark))];
  }

  /** Records the withheld fields one path's read touched. */
  note(path: string, withheldRows?: readonly (readonly string[])[]): void {
    const walked = this.walked(path);
    if (walked === undefined) return;
    for (const fieldId of walked.declared) this.noteField(fieldId);
    if (walked.field.primitive === 'array') {
      // An array read states, per row, the members it removed (`withheldRows`). A member it
      // removed never reached the expression's value, so a payload folded from what it did
      // deliver is not quoting that member — and the binder over the same read answers the
      // removed cell `UNKNOWN` rather than its absence. A withheld member the read still
      // carries (a mask lifted for expression reads, or a visibility exclusion) is disclosed by
      // any payload that quotes it, so it stays tainted. Tainting every declaration instead
      // would blank a readout folded from readable cells beside a withheld sibling.
      this.noteCarriedMembers(walked.field, strippedMembersOf(withheldRows), '');
      return;
    }
    // A record travels as one payload, so a withheld member is disclosed even when the
    // expression addressed the record rather than the member: the payload cannot be split.
    this.noteMembers(walked.field);
  }

  /** Records one field, when the report may not state its value. */
  noteField(fieldId: string): void {
    if (this.withholds(fieldId)) this.log.push(fieldId);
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
   * Taints the members of a delivered array that the value still carries although the access
   * answer withholds them.
   *
   * `stripped` is the read's own statement of the member paths it removed, relative to the row
   * and dotted through any record the row carries. A member outside that set was delivered to
   * the expression (a mask lifted by `allowMaskedRead`, or a field hidden by a `visible` rule),
   * which is exactly the payload the report and the layout must not quote.
   */
  private noteCarriedMembers(
    field: CompiledField,
    stripped: ReadonlySet<string>,
    prefix: string,
  ): void {
    for (const member of field.fields ?? []) {
      const path = prefix === '' ? member.fieldId : `${prefix}.${member.fieldId}`;
      if (!stripped.has(path)) this.noteField(member.fieldId);
      this.noteCarriedMembers(member, stripped, path);
    }
  }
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
