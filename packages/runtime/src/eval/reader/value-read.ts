import { DEFERRED, UNKNOWN } from '../../model/types.js';
import type { UndeterminedRows } from '../../model/types.js';
import { isWireArray } from '../../model/values.js';
import { ABSENT, valueOf } from '../expr/value.js';
import type { Evaluated } from '../expr/value.js';
import type { Resolved } from './declarations.js';

/** The reader state one value read needs, including the cache it writes back to. */
export interface ValueRead {
  cachedRead(path: string): Evaluated | undefined;
  rememberRead(path: string, evaluated: Evaluated): void;
  resolveCached(path: string): Resolved;
  /** Records the read's refusals and returns whether this path was refused. */
  noteReadDenials(path: string): boolean;
  /**
   * Records that the read held no decided value for a reason no refusal explains,
   * `RULES-2.1.1`: an absent or null input, or a value no writer produced.
   */
  noteMissingInput(): void;
  /** Records that the read answered a value the server holds, `[ACCESS-3.1.2]`. */
  noteDeferredInput(): void;
  /** Records that the read resolved to a host-redacted binding (`[ACCESS-3.1.2]`). */
  noteRedactedInput(): void;
  /** Whether the cached resolution for `path` was a host-redacted binding. */
  isRedactedRead(path: string): boolean;
  /**
   * Records the members one array read withheld, per row. It is the read's own sideband, so the
   * disclosure taint can tell a member the value no longer carries from one it does.
   */
  noteWithheld(path: string, withheldRows?: readonly (readonly string[])[]): void;
  noteWithheldField(fieldId: string): void;
  isComputedAffected(path: string): boolean;
  /** The members each element of a withheld array read this device may not read. */
  withheldRows(path: string): readonly (readonly string[])[] | undefined;
  /** The members each element of a redacted array read the server holds. */
  deferredRows(path: string): readonly (readonly string[])[] | undefined;
}

/** The withheld sideband one evaluated value carries, when it is a value at all. */
function withheldRowsOf(evaluated: Evaluated): readonly (readonly string[])[] | undefined {
  return evaluated.kind === 'value' ? evaluated.withheldRows : undefined;
}

/**
 * Whether one read answered no value, `RULES-2.1.1`.
 *
 * An absent path is the one a `??` idiom handles and a `len` or comparison folds to `UNKNOWN`,
 * a held `null` is a gap the respondent may fill, and a value read carrying the `UNKNOWN` sentinel
 * is one no writer or host supplied. `DEFERRED` is not one of them: a redacted value is the
 * server's handoff, which `hasDeferredChecks` already states.
 */
function holdsNoValue(evaluated: Evaluated): boolean {
  return (
    evaluated.kind === 'absent' ||
    (evaluated.kind === 'value' && (evaluated.value === UNKNOWN || evaluated.value === null))
  );
}

/** Whether one read answered a value the server holds rather than a value this device has. */
function holdsServerValue(evaluated: Evaluated): boolean {
  return evaluated.kind === 'value' && evaluated.value === DEFERRED;
}

/**
 * One path's resolved value, cached for the evaluation unless a computed writer can still
 * change it. A read reports the refusals and the withheld fields it observed on every call,
 * including a cache hit: those are facts about the read, not about the resolution.
 *
 * Resolution already validated the value — `resolvePath` is the one place a submission
 * crosses the wire reader — so this function only turns it into the evaluator's value. A
 * missing required context root arrives as the `UNKNOWN` sentinel, which is not a value of
 * the declared primitive and is handed on as it stands.
 */
export function readValue(source: ValueRead, path: string): Evaluated {
  const cached = source.cachedRead(path);
  if (cached !== undefined) {
    const refused = source.noteReadDenials(path);
    source.noteWithheld(path, withheldRowsOf(cached));
    if (!refused && holdsNoValue(cached)) source.noteMissingInput();
    if (holdsServerValue(cached)) source.noteDeferredInput();
    if (source.isRedactedRead(path)) source.noteRedactedInput();
    return cached;
  }
  const resolved = source.resolveCached(path);
  const refused = source.noteReadDenials(path);
  let evaluated: Evaluated;
  switch (resolved.kind) {
    case 'value':
      evaluated = valueOf(resolved.value, resolved.primitive);
      break;
    case 'absent':
      evaluated = ABSENT;
      break;
    case 'unreadable':
      evaluated = valueOf(UNKNOWN, resolved.primitive);
      break;
    case 'redacted':
      evaluated = valueOf(DEFERRED, resolved.primitive);
      break;
  }
  // An absent or null input and a value no refusal explains are inputs this device may read that
  // held no answer, `RULES-2.1.1`. A refusal already recorded its own cause, and a redacted or
  // deferred value is a handoff the server still owes rather than an open question.
  if (!refused && holdsNoValue(evaluated)) source.noteMissingInput();
  if (holdsServerValue(evaluated)) source.noteDeferredInput();
  if (resolved.kind === 'redacted') source.noteRedactedInput();
  const complete = evaluatedOf(source, path, resolved);
  source.noteWithheld(path, complete.kind === 'value' ? complete.withheldRows : undefined);
  if (!source.isComputedAffected(path)) source.rememberRead(path, complete);
  return complete;
}

/**
 * One resolved value as the evaluator sees it, with the sidebands a binder answers from.
 *
 * A value read carries the members the device may not read, so a binder over it can answer
 * `UNKNOWN` rather than reading the removal as an absence. A member the server holds is
 * `DEFERRED` through the same sideband a writer's unproduced member uses, so one row's `DEFERRED`
 * member never becomes another row's absence (`EXPR-9.1.7`). A computed value brings the sideband
 * its writer's expression carried; the access answer for this read adds anything it stripped.
 */
export function evaluatedOf(source: ValueRead, path: string, resolved: Resolved): Evaluated {
  const evaluated: Evaluated =
    resolved.kind === 'value'
      ? valueOf(resolved.value, resolved.primitive)
      : resolved.kind === 'absent'
        ? ABSENT
        : valueOf(resolved.kind === 'redacted' ? DEFERRED : UNKNOWN, resolved.primitive);
  const computed = resolved.kind === 'value' ? resolved : undefined;
  const accessRows =
    evaluated.kind === 'value' && isWireArray(evaluated.value)
      ? source.withheldRows(path)
      : undefined;
  const withheldRows = mergeWithheldRows(computed?.withheldRows, accessRows);
  const undeterminedRows = mergeUndeterminedRows(
    computed?.undeterminedRows,
    evaluated.kind === 'value' && isWireArray(evaluated.value)
      ? source.deferredRows(path)
      : undefined,
  );
  // A per-row read states the sidebands its walk recorded even when no computed writer exists.
  if (
    evaluated.kind === 'absent' ||
    (computed?.withheldMembers === undefined &&
      withheldRows === undefined &&
      undeterminedRows === undefined)
  ) {
    return evaluated;
  }
  return {
    ...evaluated,
    ...(computed?.withheldMembers === undefined
      ? {}
      : { withheldMembers: computed.withheldMembers }),
    ...(withheldRows === undefined ? {} : { withheldRows }),
    ...(undeterminedRows === undefined ? {} : { undeterminedRows }),
  };
}

/** One array read's redacted members as the `DEFERRED` sideband a binder answers from. */
function mergeUndeterminedRows(
  computed: UndeterminedRows | undefined,
  access: readonly (readonly string[])[] | undefined,
): UndeterminedRows | undefined {
  if (access === undefined) return computed;
  const rows = access.map((members) => members.map((path) => [path, DEFERRED] as const));
  if (computed === undefined) return rows;
  // Access is decided before the writer overlay, so a host redaction outranks an unproduced
  // member's `UNKNOWN`: the binder reads the first sentinel for a path.
  return computed.map((entries, index) => [...(rows[index] ?? []), ...entries]);
}

/** The two access statements one computed read carries, aligned with its elements. */
function mergeWithheldRows(
  computed: readonly (readonly string[])[] | undefined,
  access: readonly (readonly string[])[] | undefined,
): readonly (readonly string[])[] | undefined {
  if (computed === undefined) return access;
  if (access === undefined) return computed;
  return computed.map((members, index) => [...new Set([...members, ...(access[index] ?? [])])]);
}
