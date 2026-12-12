import {
  renderDisplayText,
  translateMessage,
  useCaptureRequest,
  useFieldArray,
  useForm,
  useFormState,
  useUnaddressedRowKeys,
} from '@azx-pbc/axiom-react';
import type { FieldArray, FieldProps, RenderTranslate } from '@azx-pbc/axiom-react';
import {
  WriteRefusedError,
  canonicalizeRestricted,
  isRecord,
  mediaAcceptMatches,
  sameWireValue,
} from '@azx-pbc/axiom-runtime';
import type { Control, FormBlocker, WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { browserCaptureController } from '../capture-controller.js';
import { useHostCopy } from '../copy/context.js';
import type { HostCopy } from '../copy/core.js';
import { isKnownMediaType } from '../format/media-type.js';
import { useHostActions, useLocale } from '../host.js';
import {
  friendlyMediaType,
  humanSize,
  isAudioMedia,
  isImageMedia,
  mediaBytes,
  mediaDisplayLine,
  mediaLine,
  mediaMime,
} from '../media.js';
import { usePendingTriggerFocus } from '../pending-focus.js';
import { isWireArray } from '../wire-value.js';
import { ReadOnlyValue, controlClassName, visibleErrorsOf, writeTo } from './shared.js';

/**
 * A captured signature as a person reads it.
 *
 * The wire id (`sig_1`) is an internal reference, never visible text. What matters is that the
 * record is signed, when, and how many declared fields the signature covers; a value that does
 * not carry those facts falls back to the ordinary read-only value.
 */
function SignatureValue({
  field,
  id,
  control,
  extraDescribedBy,
}: {
  readonly field: FieldProps;
  readonly id: string;
  readonly control: Control;
  readonly extraDescribedBy?: string;
}): ReactElement {
  const copy = useHostCopy();
  // A hook must run before the branches that fall back to the ordinary read-only value.
  const deferred = field.withheld === true;
  if (field.maskedText !== undefined || field.access === 'masked') {
    return (
      <ReadOnlyValue
        field={field}
        id={id}
        control={control}
        {...(extraDescribedBy === undefined ? {} : { extraDescribedBy })}
      />
    );
  }
  const value = field.computation.kind === 'value' ? field.computation.value : field.value;
  const record = isRecord(value) ? value : undefined;
  const signedAt =
    record !== undefined && typeof record['signedAt'] === 'string' ? record['signedAt'] : undefined;
  const targets =
    record !== undefined && Array.isArray(record['coveredTargets'])
      ? record['coveredTargets']
      : undefined;
  if (signedAt === undefined && targets === undefined) {
    return (
      <ReadOnlyValue
        field={field}
        id={id}
        control={control}
        {...(extraDescribedBy === undefined ? {} : { extraDescribedBy })}
      />
    );
  }
  const covered = targets?.length ?? field.descriptor.covers?.length;
  const describedBy = [
    visibleErrorsOf(field).length > 0 ? field.a11y.errorId : undefined,
    field.a11y.descriptionId,
    deferred ? `${id}-deferred` : undefined,
    extraDescribedBy,
  ]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  return (
    <output
      id={id}
      tabIndex={-1}
      className={controlClassName(control)}
      data-readonly={field.fieldId}
      aria-invalid={field.a11y.invalid}
      {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
    >
      <bdi>{copy.signed(signedAt, covered)}</bdi>
    </output>
  );
}

/**
 * A captured signature: its value, and the host's sign action when this page has a signer.
 *
 * The binding is read like every other host-domain control: nothing here writes a signature the
 * wire contract did not produce, and the action asks the host to sign the record as it stands.
 * A page with no signer (an offline build or a host without a capture port) paints the value
 * alongside a localized notice explaining that this device cannot sign, rather than offering a
 * button that can only fail or leaving a blocked field unexplained.
 */
export function SignatureEntry({
  field,
  id,
  control,
  translate,
}: {
  readonly field: FieldProps;
  readonly id: string;
  readonly control: Control;
  readonly translate: RenderTranslate;
}): ReactElement {
  const { captureSignature } = useHostActions();
  const copy = useHostCopy();
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const captureRequest = useCaptureRequest({
    writer: field.setValue,
    retire: () => setFailure(undefined),
    createController: browserCaptureController,
  });
  const { pending } = captureRequest;
  const triggerRef = usePendingTriggerFocus(pending);
  // `maySign` is the runtime's one gate for whether this binding may capture a signature: visible,
  // enabled, `read_write` access, `signature_ref` declaration, and no writer owning the value.
  if (!field.maySign) return <SignatureValue field={field} id={id} control={control} />;
  const label = translateMessage(
    translate,
    field.descriptor.labelKey ?? field.fieldId,
    undefined,
    undefined,
    copy.withheldMessage,
  );
  if (captureSignature === undefined) {
    const unavailableId = `${id}-signature-unavailable`;
    return (
      <>
        <SignatureValue field={field} id={id} control={control} extraDescribedBy={unavailableId} />
        <p className="ax-hint" id={unavailableId}>
          {copy.signatureUnavailable(label)}
        </p>
      </>
    );
  }
  const fail = (error: unknown): void => {
    setFailure(
      error instanceof Error && error.message !== '' ? error.message : copy.signerFailed(),
    );
  };
  const capture = (): void => {
    captureRequest.start({
      invoke: (signal) =>
        captureSignature(field.fieldId, {
          label,
          ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
          signal,
        }),
      onStart: () => setFailure(undefined),
      onSuccess: setFailure,
      onError: fail,
      onUnavailable: () => setFailure(copy.signerFailed()),
    });
  };
  return (
    <>
      <SignatureValue field={field} id={id} control={control} />
      <div className="ax-actions">
        <button
          ref={triggerRef}
          type="button"
          className="ax-button ax-button--secondary"
          onClick={capture}
          disabled={pending}
          aria-busy={pending ? true : undefined}
        >
          {copy.captureSignature(label)}
        </button>
      </div>
      {failure === undefined ? null : (
        <div className="ax-error" role="alert">
          <p>{copy.captureFailed()}</p>
          <p className="ax-hint">{failure}</p>
        </div>
      )}
    </>
  );
}

/** The object URL a media reference can be previewed from, when the host answers one. */
function mediaSrcOf(
  mediaSrc: ((reference: Readonly<Record<string, WireValue>>) => string | undefined) | undefined,
  value: WireValue,
): string | undefined {
  if (mediaSrc === undefined || !isRecord(value)) return undefined;
  return mediaSrc(value);
}

/**
 * Whether the media list may still be written when an asynchronous capture settles.
 *
 * The props from the render that opened the picker can be stale by then, so this reads committed
 * state through the session rather than the list the closure holds. `undefined` refuses the
 * append when the binding is gone or its latest state is withheld: appending to a list this device
 * may not read would commit a value the reader is then told the server never sent. The append
 * itself is the store's own structural operation, so the list it extends is committed state, not
 * the copy in this answer.
 */
function latestMediaItems(
  form: ReturnType<typeof useForm>,
  field: FieldProps,
): readonly WireValue[] | undefined {
  try {
    const state = form.getField(field.fieldId, field.rowKey);
    if (state.value.kind === 'withheld') return undefined;
    if (state.value.kind === 'value' && isWireArray(state.value.value)) {
      return state.value.value;
    }
    return [];
  } catch {
    return undefined;
  }
}

/**
 * One row per reference, keyed by the key the list allocated for it.
 *
 * A media list's rows are the session's own identities (`useFieldArray`) wherever the container
 * has them: two entries may hold the same reference, and only the identity says which of them the
 * reader removed. A key derived from the value cannot, even with an occurrence count: removing the
 * first of two identical rows leaves the second carrying what was the first's key, so React keeps
 * the player of the row that is gone and unmounts the one still on screen; playback stops and the
 * metadata is fetched again for a file the reader did not touch.
 *
 * A list the engine addresses no rows for (a `media_ref[]` inside a repeating record row) takes
 * its keys from `useUnaddressedRowKeys` instead, which is where that list's keys are kept across
 * the removals this control performs. The value-derived key below fills in a key `keys` does not
 * carry, which is the answer such a list has always had when nothing planned its current shape.
 */
function mediaRows(
  values: readonly WireValue[],
  keys: readonly string[],
): readonly { readonly key: string; readonly value: WireValue }[] {
  const occurrences = new Map<string, number>();
  const rows: { key: string; value: WireValue }[] = [];
  for (const [index, value] of values.entries()) {
    const canonical = canonicalizeRestricted(value);
    const occurrence = occurrences.get(canonical) ?? 0;
    occurrences.set(canonical, occurrence + 1);
    // A stated key is the identity alone: a value-derived suffix would move with the occurrence
    // count and hand the surviving row the removed row's key. The suffix is only the gap filler.
    rows.push({ key: keys[index] ?? `${canonical}#${String(occurrence)}`, value });
  }
  return rows;
}

/**
 * The detail a structural refusal carries, in the host's own words when the engine gave any.
 *
 * A failed append or removal is painted, never thrown out of a click handler and never swallowed:
 * the reader pressed a button and nothing changed, so the list has to say why.
 */
function mediaRefusalDetail(error: unknown, copy: HostCopy): string {
  return error instanceof Error ? error.message : copy.rowRefused();
}

/**
 * A media reference's preview: the host's object URL for an image, an inline player for audio, or a
 * neutral glyph and the media type. A missing preview is a capability answer, never a broken image
 * frame. `name` is the localized field or item name, so several players in a list stay distinct.
 *
 * A player the browser cannot decode is the fourth case. A missing codec fires `error` on an
 * `<audio>` and leaves a control that does nothing when pressed, with no way to reach the bytes, so
 * the failed source is remembered and replaced by the neutral glyph and a link to the same URL. The
 * failed source is the state rather than a boolean: a new `src` is a different recording, and
 * comparing it on render clears the fallback without an effect that would paint one stale frame.
 */
function MediaPreview({
  value,
  src,
  name,
}: {
  readonly value: WireValue;
  readonly src: string | undefined;
  readonly name: string;
}): ReactElement {
  const copy = useHostCopy();
  const locale = useLocale();
  const [failedSrc, setFailedSrc] = useState<string | undefined>(undefined);
  const mime = mediaMime(value);
  if (src !== undefined && isImageMedia(value)) {
    return <img className="ax-media-thumb" src={src} alt="" loading="lazy" />;
  }
  if (src !== undefined && isAudioMedia(value)) {
    // The visible label is the host's own name for the type. The closed table decides whether the
    // default catalogue's phrase can stand as a label at all: its unknown-type phrase is refusal
    // copy, so a type the table does not carry falls back to the file line unless the host has
    // answered for that type itself. Asking the table rather than comparing the host's two answers
    // keeps a host that labels every type the same way from losing its label on a known type.
    const typeName = copy.mediaTypeName(mime);
    const description =
      isKnownMediaType(mime) || typeName !== copy.mediaTypeName('application/x-unknown')
        ? typeName
        : mediaLine(value, locale);
    if (failedSrc === src) {
      return (
        <span className="ax-media-thumb ax-media-thumb--glyph" data-media-glyph="">
          <span className="ax-media-glyph" aria-hidden="true">
            ▧
          </span>
          <a className="ax-media-type ax-media-link" href={src} rel="noreferrer" target="_blank">
            {description === '' ? name : description}
          </a>
        </span>
      );
    }
    return (
      <audio
        className="ax-media-audio"
        src={src}
        controls
        preload="metadata"
        aria-label={description === '' ? name : `${name}: ${description}`}
        onError={() => setFailedSrc(src)}
      />
    );
  }
  const typeLabel = friendlyMediaType(mime);
  return (
    <span className="ax-media-thumb ax-media-thumb--glyph" data-media-glyph="">
      <span className="ax-media-glyph" aria-hidden="true">
        ▧
      </span>
      {typeLabel === '' ? null : <span className="ax-media-type">{typeLabel}</span>}
    </span>
  );
}

/** The media blockers a summary is painting for one file of one field. */
function mediaBlockersOf(
  blockers: readonly FormBlocker[],
  fieldId: string,
  index: number | undefined,
  rowKey: string | number | undefined,
): readonly Extract<FormBlocker, { readonly kind: 'media' }>[] {
  return blockers.flatMap((blocker) =>
    blocker.kind === 'media' &&
    blocker.fieldId === fieldId &&
    blocker.index === index &&
    blocker.rowKey === rowKey
      ? [blocker]
      : [],
  );
}

/** The host's sentence for a media constraint, under the file it is about. */
function MediaConstraintErrors({
  blockers,
  fieldId,
  label,
}: {
  readonly blockers: readonly Extract<FormBlocker, { readonly kind: 'media' }>[];
  readonly fieldId: string;
  readonly label: string;
}): ReactElement | null {
  const copy = useHostCopy();
  if (blockers.length === 0) return null;
  return (
    <>
      {blockers.map((blocker) => (
        <p
          className="ax-error"
          role="alert"
          key={`${fieldId}:${blocker.member}:${String(blocker.value)}`}
        >
          {copy.mediaConstraint(label, blocker.member, blocker.limit, blocker.value)}
        </p>
      ))}
    </>
  );
}

/** How one capture failed, kept structural so the sentence is chosen here, not by the host. */
type MediaFailure =
  | { readonly kind: 'too-large'; readonly bytes: number; readonly limit: number }
  | { readonly kind: 'server'; readonly limit: number | undefined }
  | {
      readonly kind: 'constraint';
      readonly member: 'accept' | 'minBytes';
      readonly limit: readonly string[] | number;
      readonly value: string | number;
    }
  | { readonly kind: 'remove'; readonly detail: string }
  | { readonly kind: 'write' }
  // A capture the runtime could not start, before any host work existed to fail.
  | { readonly kind: 'start' }
  | { readonly kind: 'detail'; readonly detail: string };

/** The catalogue sentence one capture failure states, and the host detail kept apart from it. */
interface MediaFailureText {
  readonly sentence: string;
  readonly detail?: string;
}

/** The host sentence one capture failure states, with both sizes in the host's own units. */
function mediaFailureText(
  failure: MediaFailure,
  label: string,
  copy: HostCopy,
  locale: string | undefined,
): MediaFailureText {
  switch (failure.kind) {
    case 'too-large':
      return {
        sentence: copy.mediaTooLarge(
          humanSize(failure.bytes, locale),
          humanSize(failure.limit, locale),
        ),
      };
    case 'server':
      return { sentence: copy.mediaServerRefused() };
    case 'constraint':
      return {
        sentence: copy.mediaConstraint(label, failure.member, failure.limit, failure.value),
      };
    case 'remove':
      return { sentence: copy.rowRemoveFailed(), detail: failure.detail };
    case 'write':
      return { sentence: copy.writeRefused() };
    case 'start':
      return { sentence: copy.mediaFailed() };
    case 'detail':
      return { sentence: copy.mediaFailed(), detail: failure.detail };
  }
}

/** The declaration facts a capture reference is checked against, before it is written. */
interface MediaBounds {
  readonly accept: readonly string[] | undefined;
  readonly minBytes: number | undefined;
  readonly maxBytes: number | undefined;
}

/**
 * Why a captured reference is outside its declaration, in the declaration's own terms.
 *
 * The adapter never uploads, but a host can return a reference it already stored. `maxBytes`
 * has its own catalogue sentence; a `minBytes` or `accept` violation is stated as the detail the
 * host sentence wraps, because those two need the file's own type and size to be actionable.
 */
function mediaOutsideDeclared(reference: WireValue, bounds: MediaBounds): MediaFailure | undefined {
  const bytes = mediaBytes(reference);
  if (bytes !== undefined && bounds.maxBytes !== undefined && bytes > bounds.maxBytes) {
    return { kind: 'too-large', bytes, limit: bounds.maxBytes };
  }
  if (bytes !== undefined && bounds.minBytes !== undefined && bytes < bounds.minBytes) {
    return { kind: 'constraint', member: 'minBytes', limit: bounds.minBytes, value: bytes };
  }
  const mime = mediaMime(reference);
  if (
    mime !== '' &&
    bounds.accept !== undefined &&
    bounds.accept.length > 0 &&
    !mediaAcceptMatches(bounds.accept, mime)
  ) {
    return { kind: 'constraint', member: 'accept', limit: bounds.accept, value: mime };
  }
  return undefined;
}

/**
 * The failure a rejected capture action states.
 *
 * A host that already knows why (the file's type or size) throws `CaptureRefusedError`, whose
 * message is a clause the catalogue sentence wraps; any other rejection is the store's, and its
 * status code is never repeated. A synchronous throw and a rejected promise are the same case.
 */
function mediaCaptureFailure(error: unknown, bounds: MediaBounds): MediaFailure {
  if (error instanceof Error && error.name === 'AxiomCaptureRefused' && error.message !== '') {
    return { kind: 'detail', detail: error.message };
  }
  return { kind: 'server', limit: bounds.maxBytes };
}

/**
 * One `media_ref`: the reference the host already resolved, and the host's capture action.
 *
 * The adapter never uploads. `captureMedia` is host code that opens a picker and returns the
 * closed `media_ref` it chose (id, digest, media type, size); this control writes that answer.
 * A media blocker carries no artifact message, so its host sentence is painted here, under the
 * file it names, when the blocker has no array index.
 */
export function MediaEntry({
  field,
  id,
  translate,
  accept,
  minBytes,
  maxBytes,
}: {
  readonly field: FieldProps;
  readonly id: string;
  readonly translate: RenderTranslate;
  readonly accept: readonly string[] | undefined;
  readonly minBytes: number | undefined;
  readonly maxBytes: number | undefined;
}): ReactElement {
  const { captureMedia, mediaSrc } = useHostActions();
  const copy = useHostCopy();
  const locale = useLocale();
  const summary = useFormState();
  const [failure, setFailure] = useState<MediaFailure | undefined>(undefined);
  const captureRequest = useCaptureRequest({
    writer: field.setValue,
    retire: () => setFailure(undefined),
    createController: browserCaptureController,
  });
  const { pending } = captureRequest;
  const triggerRef = usePendingTriggerFocus(pending);
  const value = field.value;
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const hasValue = value !== undefined && value !== null;
  // A capture is a write, so the trigger is offered exactly where a write would be accepted.
  // `mayWrite` is that one answer: it admits an empty `write_only` scalar, which an equality
  // against `read_write` hid.
  const canCapture = captureMedia !== undefined && field.mayWrite;
  const src = value === undefined || value === null ? undefined : mediaSrcOf(mediaSrc, value);
  const blockers = mediaBlockersOf(summary.visibleBlockers, field.fieldId, undefined, field.rowKey);
  const bounds: MediaBounds = { accept, minBytes, maxBytes };
  const acceptCaptured = (reference: WireRecord | undefined): void => {
    if (reference === undefined) return;
    const refused = mediaOutsideDeclared(reference, bounds);
    if (refused !== undefined) {
      setFailure(refused);
      return;
    }
    setFailure(writeTo(field, reference).kind === 'accepted' ? undefined : { kind: 'write' });
  };
  const capture = (): void => {
    if (captureMedia === undefined) return;
    captureRequest.start({
      invoke: (signal) =>
        captureMedia(field.fieldId, {
          label,
          ...(accept === undefined ? {} : { accept }),
          ...(minBytes === undefined ? {} : { minBytes }),
          ...(maxBytes === undefined ? {} : { maxBytes }),
          ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
          signal,
        }),
      onStart: () => setFailure(undefined),
      onSuccess: acceptCaptured,
      onError: (error: unknown) => setFailure(mediaCaptureFailure(error, bounds)),
      onUnavailable: () => setFailure({ kind: 'start' }),
    });
  };
  const refusalId = `${id}-media-refusal`;
  // An id may be stated only when its element is rendered: the persistent error region is named
  // only when failures are visible, the description only when declared, the deferral note only
  // when withheld, and the capture refusal only after a rejected capture.
  const describedBy = [
    visibleErrorsOf(field).length > 0 ? field.a11y.errorId : undefined,
    field.a11y.descriptionId,
    field.withheld === true ? `${id}-deferred` : undefined,
    failure === undefined ? undefined : refusalId,
  ]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  const describedAttr = describedBy === '' ? undefined : describedBy;
  const invalid = field.a11y.invalid || failure !== undefined;
  const failureText =
    failure === undefined ? undefined : mediaFailureText(failure, label, copy, locale);
  return (
    <>
      {hasValue ? (
        <output
          id={id}
          // A summary's media-constraint link lands here; programmatic focus must follow it.
          tabIndex={-1}
          className={`${controlClassName('media_capture')} ax-media`}
          data-readonly={field.fieldId}
          aria-invalid={invalid}
          aria-describedby={describedAttr}
        >
          <MediaPreview value={value} src={src} name={label} />
          <span className="ax-media-body">
            <span className="ax-media-line ax-row-key" title={mediaLine(value, locale)}>
              {mediaDisplayLine(value, 28, locale)}
            </span>
            {canCapture ? (
              <span className="ax-actions">
                <button
                  ref={triggerRef}
                  type="button"
                  className="ax-button ax-button--secondary"
                  aria-describedby={describedAttr}
                  onClick={capture}
                  disabled={pending}
                  aria-busy={pending ? true : undefined}
                >
                  {copy.attachMedia()}
                </button>
                <button
                  type="button"
                  className="ax-button ax-button--danger"
                  onClick={() =>
                    setFailure(
                      writeTo(field, null).kind === 'accepted' ? undefined : { kind: 'write' },
                    )
                  }
                >
                  {copy.removeMedia(label)}
                </button>
              </span>
            ) : null}
          </span>
        </output>
      ) : (
        // The empty value is still the binding's element: the field's label points at this id, so
        // an empty media field that can be filled must paint the output too, or its label names
        // nothing. `data-readonly` marks a static display, so a field this renderer offers to fill
        // does not claim it.
        <output
          id={id}
          tabIndex={-1}
          className={controlClassName('media_capture')}
          {...(canCapture ? {} : { 'data-readonly': field.fieldId })}
          aria-invalid={invalid}
          aria-describedby={describedAttr}
        >
          {renderDisplayText('', field.withheld)}
        </output>
      )}
      {!hasValue && canCapture ? (
        <div className="ax-actions">
          <button
            ref={triggerRef}
            type="button"
            className="ax-button ax-button--secondary"
            aria-describedby={describedAttr}
            onClick={capture}
            disabled={pending}
            aria-busy={pending ? true : undefined}
          >
            {copy.attachMedia()}
          </button>
        </div>
      ) : null}
      <MediaConstraintErrors blockers={blockers} fieldId={field.fieldId} label={label} />
      {failureText === undefined ? null : (
        <>
          <p className="ax-error" role="alert" id={refusalId} data-media-failure={failure?.kind}>
            {failureText.sentence}
          </p>
          {failureText.detail === undefined ? null : (
            <p className="ax-hint">{failureText.detail}</p>
          )}
        </>
      )}
    </>
  );
}

/**
 * A `media_ref[]` value: the captured references, and the host's capture action per file.
 *
 * `minItems` is the count contract, so adding the first reference is what clears a `belowMin`
 * blocker and removing the last restores it. Nothing is uploaded; the host owns storage. A media
 * blocker with an `index` is painted under that entry, where the file it names is visible.
 */
interface MediaListEntryProps {
  readonly field: FieldProps;
  readonly id: string;
  readonly translate: RenderTranslate;
  readonly accept: readonly string[] | undefined;
  readonly minBytes: number | undefined;
  readonly maxBytes: number | undefined;
}

export function MediaListEntry(props: MediaListEntryProps): ReactElement {
  // `useFieldArray` addresses a top-level container only. A media list inside a repeating record
  // already has its row binding and must keep the row-keyed value write instead of asking for a
  // second, row-less binding that the engine refuses.
  if (props.field.rowKey !== undefined) return <MediaListEntryCore {...props} />;
  return <AddressedMediaListEntry {...props} />;
}

function AddressedMediaListEntry(props: MediaListEntryProps): ReactElement {
  const array = useFieldArray(props.field.fieldId);
  return <MediaListEntryCore {...props} array={array} />;
}

function MediaListEntryCore({
  field,
  id,
  translate,
  accept,
  minBytes,
  maxBytes,
  array,
}: MediaListEntryProps & { readonly array?: FieldArray }): ReactElement {
  const { captureMedia, mediaSrc } = useHostActions();
  const copy = useHostCopy();
  const locale = useLocale();
  const form = useForm();
  const summary = useFormState();
  const [failure, setFailure] = useState<MediaFailure | undefined>(undefined);
  const captureRequest = useCaptureRequest({
    writer: field.setValue,
    retire: () => setFailure(undefined),
    createController: browserCaptureController,
  });
  const { pending } = captureRequest;
  const triggerRef = usePendingTriggerFocus(pending);
  // A picker outlives the render that opened it. An outer natural-key rename keeps this control
  // and its writer mounted but moves the row address a call-time read must name.
  const latestField = useRef(field);
  useLayoutEffect(() => {
    latestField.current = field;
  });
  const values: readonly WireValue[] = Array.isArray(field.value) ? field.value : [];
  // The rows are the session's identities where the container has them, so a removal keeps every
  // surviving row's player. A row-bound or otherwise unaddressed list has no identity to read, so
  // it keeps the keys it allocated for the list it committed (`useUnaddressedRowKeys`).
  const arrayRows = array?.rows ?? [];
  const unaddressed = useUnaddressedRowKeys(values);
  const keys =
    arrayRows.length === values.length ? arrayRows.map((row) => row.renderKey) : unaddressed.keys;
  const rows = mediaRows(values, keys);
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  // An append needs a list the reader can see. A redacted list is not one: appending would replace
  // the server's items with `[reference]`. A withheld list is not one either, and `withheld` is the
  // whole answer: it is false for a `write_only` list the record holds nothing in, which is the
  // blind list a reader can still fill — the session's own append delivers it — and true for one
  // that already holds rows, which this control may neither inspect nor append to on the reader's
  // behalf. `mayWrite` carries the rest.
  const canCapture = captureMedia !== undefined && field.mayWrite && field.withheld !== true;
  const bounds: MediaBounds = { accept, minBytes, maxBytes };
  // A settled capture appends to the list the session holds now: the append is the store's own
  // structural operation, so a write that landed while the picker was open survives it, and the
  // rows already on screen keep their identities instead of being re-minted under new keys.
  const appendCaptured = (reference: WireValue): void => {
    const current = latestMediaItems(form, latestField.current);
    if (current === undefined) return;
    try {
      if (array === undefined) {
        // The appended row needs a key, and the rows on screen keep theirs only if the list about to
        // be committed is the one they were keyed for.
        if (sameWireValue(current, values)) unaddressed.expectAppend(reference);
        if (writeTo(field, [...current, reference]).kind === 'refused')
          setFailure({ kind: 'write' });
      } else {
        array.append(reference);
      }
    } catch (error) {
      setFailure(
        error instanceof WriteRefusedError
          ? { kind: 'write' }
          : { kind: 'detail', detail: mediaRefusalDetail(error, copy) },
      );
    }
  };
  // Removal is the same story: an identity-addressed remove keeps the other rows' players, while
  // rewriting the whole list re-reconciles a manifest whose length just changed. A list this
  // binding addresses no rows for falls back to the container write it has always used.
  const removeAt = (index: number, canonical: string): void => {
    setFailure(undefined);
    const identity = arrayRows[index];
    if (array === undefined || identity === undefined) {
      // The write is the session's own list, not this render's, for the same reason the append
      // reads it: a write that landed while the row was on screen survives this removal. Its keys
      // are planned against this render's list, so a list that already moved is committed without
      // a plan and re-derives its keys rather than naming a row that is not the one removed.
      const current = latestMediaItems(form, latestField.current);
      if (current === undefined) return;
      // A concurrent insertion or removal can move the value this button named away from its
      // rendered position. Remove that value, not whichever attachment now holds the position.
      const atExactIndex = current[index];
      const removeAt =
        atExactIndex !== undefined && canonicalizeRestricted(atExactIndex) === canonical
          ? index
          : current.findIndex((entry) => canonicalizeRestricted(entry) === canonical);
      if (removeAt === -1) return;
      if (sameWireValue(current, values)) unaddressed.expectRemoval(removeAt);
      if (
        writeTo(
          field,
          current.filter((_, at) => at !== removeAt),
        ).kind === 'refused'
      ) {
        setFailure({ kind: 'write' });
      }
      return;
    }
    try {
      array.remove(identity.rowKey);
    } catch (error) {
      setFailure(
        error instanceof WriteRefusedError
          ? { kind: 'write' }
          : { kind: 'remove', detail: mediaRefusalDetail(error, copy) },
      );
    }
  };
  const capture = (): void => {
    if (captureMedia === undefined) return;
    captureRequest.start({
      invoke: (signal) =>
        captureMedia(field.fieldId, {
          label,
          ...(accept === undefined ? {} : { accept }),
          ...(minBytes === undefined ? {} : { minBytes }),
          ...(maxBytes === undefined ? {} : { maxBytes }),
          ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
          signal,
        }),
      onStart: () => setFailure(undefined),
      onSuccess: (reference) => {
        if (reference === undefined) return;
        const refused = mediaOutsideDeclared(reference, bounds);
        if (refused !== undefined) {
          setFailure(refused);
          return;
        }
        appendCaptured(reference);
      },
      onError: (error: unknown) => setFailure(mediaCaptureFailure(error, bounds)),
      onUnavailable: () => setFailure({ kind: 'start' }),
    });
  };
  // An id may be stated only when its element is rendered: the persistent error region is named
  // only when the failure is painted, the description only when declared, and the deferral note
  // only when withheld. An unconditional relation to either conditional node would promise
  // nothing: axe reports it as incomplete and a screen reader reads no description, or whatever
  // later takes the id.
  const describedBy = [
    field.showError ? field.a11y.errorId : undefined,
    field.a11y.descriptionId,
    field.withheld === true ? `${id}-deferred` : undefined,
  ]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  const failureText =
    failure === undefined ? undefined : mediaFailureText(failure, label, copy, locale);
  // Capture and removal already follow `canCapture`. Disabling the fieldset itself would also
  // disable every audio player in it, even though playing a stored attachment writes nothing.
  return (
    <fieldset
      className="ax-checklist"
      id={id}
      tabIndex={-1}
      aria-invalid={field.a11y.invalid || failure !== undefined}
      {...(describedBy === '' ? {} : { 'aria-describedby': describedBy })}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        field.onBlur();
      }}
    >
      <legend className="ax-label">{label}</legend>
      {/* A withheld list is not empty: the record holds items this device may not read, so the
          deferral note is the answer and the empty-list hint would contradict it. */}
      {field.withheld !== true && rows.length === 0 ? (
        <p className="ax-hint">{copy.rowsEmpty()}</p>
      ) : null}
      {rows.length === 0 ? null : (
        <ul id={`${id}-list`} className="ax-rows ax-media-list">
          {rows.map(({ value, key }, index) => {
            const name = `${label} ${String(index + 1)}`;
            const blockers = mediaBlockersOf(
              summary.visibleBlockers,
              field.fieldId,
              index,
              field.rowKey,
            );
            let removed = false;
            return (
              <li key={key} className="ax-row ax-media-item">
                <MediaPreview value={value} src={mediaSrcOf(mediaSrc, value)} name={name} />
                <span className="ax-media-body">
                  <span className="ax-media-line ax-row-key" title={mediaLine(value, locale)}>
                    {mediaDisplayLine(value, 28, locale)}
                  </span>
                  {canCapture ? (
                    <span className="ax-actions">
                      <button
                        type="button"
                        className="ax-button ax-button--danger"
                        onClick={() => {
                          // Two events from one stale press must not remove the next attachment
                          // after the first write moves this row's position.
                          if (removed) return;
                          removed = true;
                          removeAt(index, canonicalizeRestricted(value));
                        }}
                      >
                        {copy.removeMedia(name)}
                      </button>
                    </span>
                  ) : null}
                </span>
                <MediaConstraintErrors blockers={blockers} fieldId={field.fieldId} label={label} />
              </li>
            );
          })}
        </ul>
      )}
      {canCapture ? (
        <div className="ax-actions">
          <button
            ref={triggerRef}
            type="button"
            className="ax-button ax-button--secondary"
            onClick={capture}
            disabled={pending}
            aria-busy={pending ? true : undefined}
          >
            {copy.attachMedia()}
          </button>
        </div>
      ) : null}
      {failureText === undefined ? null : (
        <>
          <p className="ax-error" role="alert" data-media-failure={failure?.kind}>
            {failureText.sentence}
          </p>
          {failureText.detail === undefined ? null : (
            <p className="ax-hint">{failureText.detail}</p>
          )}
        </>
      )}
    </fieldset>
  );
}
