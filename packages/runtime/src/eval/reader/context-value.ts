import type { EvaluationInput } from '../../model/access.js';
import type { CompiledField, WireValue } from '../../model/types.js';
import { isReservedContextRoot, isUndetermined } from '../../model/types.js';
import { isRecord, isWireValue } from '../../model/values.js';
import type { DeclaredPath } from '../reader-paths.js';
import type { Presence } from '../expr/value.js';
import type { RecordIndex, Resolved } from './declarations.js';

/** The reader state a context-root or presence question needs. */
export interface ContextSources {
  readonly index: RecordIndex;
  readonly input: EvaluationInput;
  isContextPath(path: string): boolean;
  walked(path: string): DeclaredPath | undefined;
  overlayAt(walked: DeclaredPath, segments: readonly string[]): Resolved | undefined;
  /** A record with the members a writer owns merged over the submitted one. */
  mergeRecord(field: CompiledField, raw: WireValue | undefined): Resolved | undefined;
  /** A list with every row's written members merged over the submitted ones. */
  mergeRows(field: CompiledField, raw: WireValue | undefined): Resolved | undefined;
}

/**
 * The value one context root is supplied with: the environment's for a reserved root
 * the caller's input for a declared one.
 *
 * A reserved root is only ever read from the environment. A record that supplies a context
 * value under one of those names cannot override it, so `context.record_date` means the
 * same thing to every expression in the evaluation.
 */
export function contextValueFor(
  sources: ContextSources,
  rootPath: string,
): { readonly present: boolean; readonly value: unknown } {
  if (isReservedContextRoot(rootPath)) {
    const reserved = sources.index.reservedRoots?.get(rootPath);
    return reserved === undefined
      ? { present: false, value: undefined }
      : { present: true, value: reserved };
  }
  const context = sources.input.context ?? {};
  return Object.hasOwn(context, rootPath)
    ? { present: true, value: context[rootPath] }
    : { present: false, value: undefined };
}

/**
 * What the submitted tree states at one path, `EXPR-9.1.4`.
 *
 * `missing` is the fact `resolveSubmission` states as its own kind: the walk left the record,
 * so no writer can compose anything below it either. `absent` is a field or member the
 * submission does not hold, which a writer of a member may still compose into a container.
 * `notWire` is an own property holding `undefined`: not a wire value, so presence cannot be
 * confirmed either way rather than being read as absence.
 */
type SubmittedLookup =
  | { readonly kind: 'absent' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'notWire' }
  | { readonly kind: 'value'; readonly value: unknown };

function submittedLookup(
  values: EvaluationInput['values'],
  segments: readonly string[],
): SubmittedLookup {
  const [first, ...rest] = segments;
  if (first === undefined || !Object.hasOwn(values, first)) return { kind: 'absent' };
  let raw: unknown = values[first];
  if (raw === undefined) return { kind: 'notWire' };
  for (const segment of rest) {
    if (!isRecord(raw)) return { kind: 'missing' };
    if (!Object.hasOwn(raw, segment)) return { kind: 'absent' };
    raw = raw[segment];
    if (raw === undefined) return { kind: 'notWire' };
  }
  return { kind: 'value', value: raw };
}

/**
 * The presence a container states once the writers that reach it are applied, `EXPR-9.1.4`.
 *
 * A refused container is answered from the record, and the record's answer includes the members
 * a writer owns: `resolvePath` merges them into the container it resolves, and presence is
 * metadata about that same value. A submission that omits the container — or holds `null`
 * there — therefore still holds it when a writer owns one of its members, and a member the
 * device could not produce leaves the composed container undetermined rather than absent.
 * `undefined` means no writer reaches this container, so the submission alone answers.
 *
 * The subtree is narrowed to a wire value before it is merged. A container the read would have
 * refused answers no presence fact from its content, and the merge is only asked for an absent
 * or `null` submission, so this walk never copies a tree the submission already holds.
 */
function composedPresence(
  sources: ContextSources,
  walked: DeclaredPath | undefined,
  submitted: unknown,
): Presence | undefined {
  if (walked === undefined) return undefined;
  const field = walked.field;
  if (field.primitive !== 'record' && field.primitive !== 'array') return undefined;
  const raw = isWireValue(submitted) ? submitted : undefined;
  const merged =
    field.primitive === 'record' ? sources.mergeRecord(field, raw) : sources.mergeRows(field, raw);
  if (merged?.kind !== 'value') return undefined;
  if (isUndetermined(merged.value)) return 'undetermined';
  return merged.value === null ? 'null' : 'present';
}

/**
 * Whether the record holds a non-`null` value at `path`, answered without any access
 * decision and without reading the value out.
 *
 * Presence is metadata, not the value (`EXPR-9.1.4`, `EXPR-9.1.5`), so an access refusal is not
 * an absence: a masked or hidden value the record holds is still present. The overlay owns the
 * members a writer produced, so a container the submission does not hold is present when a
 * writer composes one of its members — otherwise `absent(p)` would confirm something the record
 * does hold.
 */
export function rawPresence(sources: ContextSources, path: string): Presence {
  if (sources.isContextPath(path)) {
    const rootPath = path.split('.').slice(1).join('.');
    const supplied = contextValueFor(sources, rootPath);
    if (!supplied.present) {
      // A required root that the host did not supply reads as undetermined, never as
      // absent: `CTX-2.1.4` says a rule that depends on it is UNKNOWN, and answering
      // "absent" would let `absent(p)` confirm something the evaluation never saw. Only a
      // declared `optional` root is legitimately absent.
      const declaration = sources.index.contextRoots.get(rootPath);
      return declaration?.nullability === 'optional' ? 'absent' : 'undetermined';
    }
    if (supplied.value === undefined) return 'undetermined';
    return supplied.value === null ? 'null' : 'present';
  }
  const segments = path.split('.');
  // A computed field's presence is answered by the writer's result without delivering the
  // value: presence is metadata, and the access decision already refused the value itself.
  // The overlay owns which declaration wins and how far below it the path descends, including
  // a whole-record writer beside a submitted member it replaced.
  const walked = sources.walked(path);
  if (walked !== undefined) {
    const overlaid = sources.overlayAt(walked, segments);
    if (overlaid?.kind === 'absent') return 'absent';
    if (overlaid?.kind === 'value') {
      if (isUndetermined(overlaid.value)) return 'undetermined';
      return overlaid.value === null ? 'null' : 'present';
    }
  }
  const submitted = submittedLookup(sources.input.values, segments);
  switch (submitted.kind) {
    case 'missing':
      // A path below a parent that holds no record is absent however many writers name a
      // member of it: the value read has no container to merge into.
      return 'absent';
    case 'notWire':
      return 'undetermined';
    case 'absent':
      return composedPresence(sources, walked, undefined) ?? 'absent';
    case 'value':
      // A submitted value answers on the container's own presence; only the empty value can
      // be replaced by a composed container, exactly as an omitted one can.
      if (submitted.value !== null) return 'present';
      return composedPresence(sources, walked, submitted.value) ?? 'null';
  }
}
