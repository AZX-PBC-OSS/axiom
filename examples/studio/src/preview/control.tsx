import {
  errorKey,
  getInputHints,
  useBufferedInput,
  useField,
  useFields,
  useFormHandle,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type {
  BufferedFormat,
  FieldError,
  FieldProps,
  MessageFormatter,
} from '@azx-pbc/axiom-react';
import { percentageReasonOf } from '@azx-pbc/axiom-react/copy/mechanics';
import type { CompiledField, UnavailableOption, WireValue } from '@azx-pbc/axiom-runtime';
import {
  WriteRefusedError,
  canonicalizeRestricted,
  isRecord,
  optionCodeValue,
  sameWireValue,
} from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useEffect, useState } from 'react';
import { useStudioCopy } from '../copy.js';
import type { StudioCopy } from '../copy.js';
import {
  DEMO_SCAN_CODE,
  DEMO_SLOTS,
  demoMediaReference,
  demoSignature,
  demoSlotLabel,
  demoTimeslot,
} from './demo-actions.js';
import { withKeys } from './keys.js';

/**
 * The one control painter of the reference preview.
 *
 * Each field is painted from its own binding (`useField`), so the label, the accessible name, the
 * failures and the write all come from the session the layout tree placed it in. The layout tree
 * decides *where* a control sits and how many columns it spans; this module decides what the
 * control is.
 *
 * Every write goes through `attempt`, which answers a refused write beside the control instead of
 * throwing it out of a DOM handler: a read-only grant that changed between the paint and the
 * press is an answer to the interaction, and the browser would otherwise report an uncaught error
 * and leave the control showing a value the record never took.
 *
 * A buffered control (an integer, a decimal, a date, a phone number) may hold text that is not a
 * value. The refusal is the bindings' stable reason key, translated here through the host
 * catalogue and announced beside the control it refused, so an author who cannot commit `1.5` is
 * told why.
 */

/** The controls the reference pane paints; every other control is a host's own affordance. */
const PAINTED_CONTROLS: ReadonlySet<string> = new Set([
  'text',
  'textarea',
  'email',
  'phone',
  'url',
  'barcode',
  'select',
  'radio',
  'rating',
  'likert',
  'checkbox',
  'switch',
  'integer',
  'decimal',
  'money',
  'percentage',
  'date',
  'datetime',
  'timeslot',
  'multiselect',
  'tags',
  'rank',
  'media_capture',
  'signature_capture',
]);

/** Whether the reference pane owns this control's wire conversion as well as its markup. */
export function canPaintField(field: CompiledField): boolean {
  if (field.control === 'checkbox' && field.primitive !== 'boolean') return false;
  return PAINTED_CONTROLS.has(field.control ?? '');
}

/**
 * One write attempt, answering the session's refusal as a value.
 *
 * A refused write is an answer to an interaction, not a defect: the record keeps the value it held
 * and the control states why. Anything that is not a refusal is a programmer error and is thrown
 * to the boundary that paints it.
 */
function attempt<T>(
  write: () => T,
): { readonly ok: true; readonly value: T } | { readonly ok: false } {
  try {
    return { ok: true, value: write() };
  } catch (error) {
    if (error instanceof WriteRefusedError) return { ok: false };
    throw error;
  }
}

/** A host-owned control stays named in the live preview rather than disappearing. */
export function HostControlPlaceholder(props: {
  readonly fieldId: string;
  readonly locale: string;
  /** The rows container this control sits in, when it is a row member. */
  readonly rowKey?: string | number;
}): ReactElement | null {
  const field = useField(props.fieldId, props.rowKey);
  const format = useFormatMessage(props.locale);
  const copy = useStudioCopy();
  if (!field.visible) return null;
  const label =
    field.descriptor.labelKey === undefined ? field.fieldId : format(field.descriptor.labelKey, {});
  const failures = field.announce ?? [];
  return (
    <div
      data-preview-host-control={field.fieldId}
      id={field.a11y.controlId}
      tabIndex={-1}
      aria-describedby={failures.length === 0 ? undefined : field.a11y.errorId}
    >
      <p>
        <span>{label}</span>: <code>{field.descriptor.control ?? field.descriptor.primitive}</code>
      </p>
      {failureListOf(failures, label, format, copy, field.a11y.errorId)}
    </div>
  );
}

/** The props every authored preview control spreads onto its own element. */
interface PreviewElement {
  readonly id: string;
  readonly name: string;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly required: boolean;
  readonly 'aria-invalid': boolean;
  readonly onBlur: () => void;
  readonly 'aria-describedby': string | undefined;
}

/**
 * A barcode: the code the author types, and the preview's own scan beside it.
 *
 * The studio has no scanner wired to it, so the scan is a demonstration that writes the code a
 * site author would read off an equipment label. Manual entry stays the first affordance and the
 * one a host without a scanner relies on, so a reader always has a way to answer the field.
 */
function BarcodePreviewInput(props: {
  readonly element: PreviewElement;
  readonly field: FieldProps;
  readonly label: string;
  readonly write: (value: WireValue | undefined) => boolean;
}): ReactElement {
  const copy = useStudioCopy();
  return (
    <>
      <input
        {...props.element}
        type="text"
        inputMode="text"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        value={props.field.text}
        onChange={(event) =>
          props.write(event.currentTarget.value === '' ? undefined : event.currentTarget.value)
        }
      />
      {props.field.mayWrite ? (
        <button
          type="button"
          disabled={props.field.disabled}
          onClick={() => {
            props.write(DEMO_SCAN_CODE);
          }}
        >
          {copy.form.scanBarcode(props.label)}
        </button>
      ) : null}
    </>
  );
}

/**
 * A media capture: the stand-in reference the preview commits, with the actions around it.
 *
 * The preview stores no bytes, so the capture commits a reference of a media type the
 * declaration accepts. A capture narrowed to `audio/*` therefore receives audio, and the media
 * type the reader sees is the one the field admitted rather than the demo's invention.
 */
function MediaPreviewInput(props: {
  readonly element: PreviewElement;
  readonly field: FieldProps;
  readonly label: string;
  readonly write: (value: WireValue | undefined) => boolean;
}): ReactElement {
  const copy = useStudioCopy();
  const accept = props.field.descriptor.accept;
  const mime = mediaMimeOf(props.field.value);
  return (
    <>
      <output
        id={props.element.id}
        tabIndex={-1}
        aria-invalid={props.element['aria-invalid']}
        aria-describedby={props.element['aria-describedby']}
      >
        {props.field.maskedText ?? (mime === undefined ? '\u2014' : copy.form.mediaTypeName(mime))}
      </output>
      {props.field.mayWrite ? (
        <>
          <button
            type="button"
            disabled={props.field.disabled}
            onClick={() => {
              props.write(demoMediaReference(accept));
            }}
          >
            {copy.form.attachMedia()}
          </button>
          {props.field.value === undefined || props.field.value === null ? null : (
            <button
              type="button"
              disabled={props.field.disabled}
              onClick={() => {
                props.write(undefined);
              }}
            >
              {copy.form.removeMedia(props.label)}
            </button>
          )}
        </>
      ) : null}
    </>
  );
}

/**
 * A list of captured media: each reference with the action that removes it, and an add action.
 *
 * The tray's Photos shape is an `array` of `media_ref`, so the control's value is a list the
 * author grows one stand-in at a time. A `<select multiple>` has no options to offer here and
 * would look like a control that does nothing; this list states what the record holds.
 */
function MediaListPreview(props: {
  readonly element: PreviewElement;
  readonly field: FieldProps;
  readonly labelledBy: string;
  readonly write: (value: WireValue | undefined) => boolean;
}): ReactElement {
  const copy = useStudioCopy();
  const entries = isWireList(props.field.value) ? props.field.value : [];
  const accept = props.field.descriptor.accept;
  const remove = (index: number): void => {
    props.write(entries.filter((_entry, position) => position !== index));
  };
  return (
    <>
      <ul
        id={props.element.id}
        tabIndex={-1}
        aria-labelledby={props.labelledBy}
        aria-describedby={props.element['aria-describedby']}
        aria-invalid={props.element['aria-invalid']}
        data-preview-media-list=""
      >
        {withKeys(entries, (entry) => mediaIdOf(entry) ?? JSON.stringify(entry)).map(
          ({ item, key, index }) => {
            const mime = mediaMimeOf(item);
            const name = mime === undefined ? '\u2014' : copy.form.mediaTypeName(mime);
            return (
              <li key={key}>
                <span>{name}</span>
                {props.field.mayWrite ? (
                  <button
                    type="button"
                    disabled={props.field.disabled}
                    onClick={() => remove(index)}
                  >
                    {copy.form.removeMedia(name)}
                  </button>
                ) : null}
              </li>
            );
          },
        )}
      </ul>
      {props.field.mayWrite ? (
        <button
          type="button"
          disabled={props.field.disabled}
          onClick={() => {
            props.write([...entries, demoMediaReference(accept)]);
          }}
        >
          {copy.form.attachMedia()}
        </button>
      ) : null}
    </>
  );
}

/**
 * A list of text answers: a written entry, the entries the record holds, and the action that
 * removes one.
 *
 * A `tags` control on a scalar array states a free-entry list, which is the one shape with no
 * declared option domain to render. A multi-select over no options is an empty box, so the
 * entries themselves are the control.
 */
function FreeTextListPreview(props: {
  readonly element: PreviewElement;
  readonly field: FieldProps;
  readonly write: (value: WireValue | undefined) => boolean;
}): ReactElement {
  const copy = useStudioCopy();
  const [draft, setDraft] = useState('');
  const entries = isWireList(props.field.value) ? props.field.value : [];
  const add = (): void => {
    const text = draft.trim();
    if (text === '') return;
    if (props.write([...entries, text])) setDraft('');
  };
  return (
    <>
      <input
        {...props.element}
        type="text"
        value={draft}
        placeholder={copy.preview.listPlaceholder}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          // The entry is a list member, not a form submission.
          event.preventDefault();
          add();
        }}
      />
      {props.field.mayWrite ? (
        <button type="button" disabled={props.field.disabled} onClick={add}>
          {copy.preview.listAdd}
        </button>
      ) : null}
      <ul data-preview-list="">
        {withKeys(entries, entryText).map(({ item, key, index }) => {
          const name = entryText(item);
          return (
            <li key={key}>
              <span>{name}</span>
              {props.field.mayWrite ? (
                <button
                  type="button"
                  disabled={props.field.disabled}
                  onClick={() => {
                    props.write(entries.filter((_entry, position) => position !== index));
                  }}
                >
                  {copy.preview.listRemove(name)}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/**
 * A bookable slot: the demo's two windows for the local day, written as a `timeslot` record.
 *
 * The value is the closed `{ slotId, localDate, start, end }` shape, never the option's text:
 * the record carries the identity of the slot the reader picked, and the dates are the browser's
 * own local day converted to the canonical UTC instants the wire states.
 */
function TimeslotPreviewInput(props: {
  readonly element: PreviewElement;
  readonly field: FieldProps;
  readonly write: (value: WireValue | undefined) => boolean;
}): ReactElement {
  const current = slotIdOf(props.field.value);
  return (
    <select
      {...props.element}
      value={current ?? ''}
      onChange={(event) => {
        const chosen = DEMO_SLOTS.find((slot) => slot.slotId === event.currentTarget.value);
        props.write(chosen === undefined ? undefined : demoTimeslot(chosen, new Date()));
      }}
    >
      <option value="">{'\u2014'}</option>
      {DEMO_SLOTS.map((slot) => (
        <option key={slot.slotId} value={slot.slotId}>
          {demoSlotLabel(slot)}
        </option>
      ))}
    </select>
  );
}

/**
 * A signature: signing the record as the preview shows it, and clearing a captured signature.
 *
 * A signature is the host's ceremony rather than a user write: the runtime refuses the `user`
 * origin on a `signature_ref` whatever the access overlay says, so the capture goes through the
 * session's `system` origin. The digest is the runtime's own binding over the declared coverage
 * and the values those fields hold now, so an artifact that verifies a stored signature accepts
 * this one. The edition the digest binds is the session's own, so a preview session signs the
 * draft the same way a compiled one signs the record.
 */
function SignaturePreviewInput(props: {
  readonly element: PreviewElement;
  readonly field: FieldProps;
  readonly label: string;
  readonly rowKey?: string | number;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const fields = useFields();
  const form = useFormHandle();
  const [refused, setRefused] = useState(false);
  const failure = refused ? copy.form.writeRefused() : undefined;
  const failureId = `${props.element.id}@signature`;
  const describedBy =
    [props.element['aria-describedby'], failure === undefined ? undefined : failureId]
      .filter((id): id is string => id !== undefined)
      .join(' ') || undefined;
  const signature = signatureOf(props.field.value);
  const maySign = props.field.maySign;
  const ref = {
    fieldId: props.field.fieldId,
    ...(props.rowKey === undefined ? {} : { rowKey: props.rowKey }),
  };
  const capture = (): void => {
    const value = demoSignature({
      covers: props.field.descriptor.covers ?? [],
      fields,
      values: form.getValues(),
      schemaVersion: form.getReport().schemaVersion,
      signedAt: new Date().toISOString(),
    });
    if (value === undefined) {
      setRefused(true);
      return;
    }
    const written = attempt(() => form.batch([{ kind: 'value', ref, value, origin: 'system' }]));
    const committed = written.ok && written.value.outcome !== 'refused';
    setRefused(!committed);
    if (committed) props.onValueChange(props.field.fieldId, value);
  };
  const clear = (): void => {
    const written = attempt(() => form.batch([{ kind: 'remove', ref, origin: 'system' }]));
    const committed = written.ok && written.value.outcome !== 'refused';
    setRefused(!committed);
    if (committed) props.onValueChange(props.field.fieldId, undefined);
  };
  return (
    <>
      <output
        id={props.element.id}
        tabIndex={-1}
        aria-invalid={props.element['aria-invalid']}
        aria-describedby={describedBy}
      >
        {props.field.maskedText ??
          (signature === undefined
            ? '\u2014'
            : copy.form.signed(signature.signedAt, signature.covered))}
      </output>
      {maySign ? (
        <>
          <button type="button" disabled={props.field.disabled} onClick={capture}>
            {copy.form.captureSignature(props.label)}
          </button>
          {signature === undefined ? null : (
            <button type="button" disabled={props.field.disabled} onClick={clear}>
              {copy.preview.clearSignature(props.label)}
            </button>
          )}
        </>
      ) : null}
      {failure === undefined ? null : (
        <span aria-live="polite" id={failureId}>
          {failure}
        </span>
      )}
    </>
  );
}

/** The list a control's value holds, or no entries when the value is not a list. */
function isWireList(value: WireValue | undefined): value is readonly WireValue[] {
  return Array.isArray(value);
}

/**
 * One free-text list entry as the words the control shows.
 *
 * A text list writes strings, so that arm is the ordinary case. A stored member that is not text —
 * a record or a list a host round-tripped — is shown as its canonical JSON rather than as
 * `[object Object]`, and reads as the same identity in the entry's React key.
 */
function entryText(entry: WireValue): string {
  return typeof entry === 'string' ? entry : canonicalizeRestricted(entry);
}

/** The media type a stored reference states, or `undefined` when the value carries none. */
function mediaMimeOf(value: WireValue | undefined): string | undefined {
  if (!isRecord(value)) return undefined;
  const mime = value['mime'];
  return typeof mime === 'string' ? mime : undefined;
}

/** The identity a stored media reference states, or `undefined` when it carries none. */
function mediaIdOf(value: WireValue): string | undefined {
  if (!isRecord(value)) return undefined;
  const id = value['id'];
  return typeof id === 'string' ? id : undefined;
}

/** The slot a stored `timeslot` names, or `undefined` when the value is not one. */
function slotIdOf(value: WireValue | undefined): string | undefined {
  if (!isRecord(value)) return undefined;
  const slotId = value['slotId'];
  return typeof slotId === 'string' ? slotId : undefined;
}

/** What a stored signature states in the words a reader needs. */
function signatureOf(
  value: WireValue | undefined,
): { readonly signedAt: string | undefined; readonly covered: number } | undefined {
  if (!isRecord(value)) return undefined;
  const signedAt = value['signedAt'];
  const covered = value['coveredTargets'];
  return {
    signedAt: typeof signedAt === 'string' ? signedAt : undefined,
    covered: isWireList(covered) ? covered.length : 0,
  };
}

/** The DOM code for one recorded value, matched through the runtime's option mapping. */
function selectedCode(field: FieldProps, value: WireValue | undefined): string | undefined {
  if (value === undefined) return undefined;
  const selected = (field.descriptor.options ?? []).find((option) =>
    sameWireValue(optionCodeValue(field.descriptor, option.code), value),
  );
  return selected === undefined ? undefined : String(selected.code);
}

/** Localized unavailability or undetermined reason for one option, from its declared key or host copy. */
function unavailableOptionReason(
  entry: UnavailableOption,
  format: MessageFormatter,
  copy: StudioCopy,
): string {
  if (entry.messageKey !== undefined) {
    return format(entry.messageKey, entry.params ?? {});
  }
  if (entry.state === 'undetermined') {
    return copy.preview.optionUndetermined(entry.cause ?? 'unknown');
  }
  return copy.preview.optionUnavailable;
}

/** One field of the live preview: its label, its control and the failures it shows. */
export function PreviewField(props: {
  readonly fieldId: string;
  readonly locale: string;
  /** The rows container this control sits in, when it is a row member. */
  readonly rowKey?: string | number;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement | null {
  const field = useField(props.fieldId, props.rowKey);
  const format = useFormatMessage(props.locale);
  const copy = useStudioCopy();
  const [refused, setRefused] = useState(false);
  const refusal = refused ? copy.form.writeRefused() : undefined;
  const refusalId = `${field.a11y.controlId}@refused`;
  const write = (value: WireValue | undefined): boolean => {
    const written = attempt(() => {
      if (value === undefined) field.removeValue();
      else field.setValue(value);
    });
    setRefused(!written.ok);
    if (!written.ok) return false;
    props.onValueChange(field.fieldId, value);
    return true;
  };
  if (!field.visible) return null;
  const label =
    field.descriptor.labelKey === undefined ? field.fieldId : format(field.descriptor.labelKey, {});
  const hints = getInputHints(field.descriptor.control);
  const control = field.descriptor.control;
  const failures = field.announce ?? [];
  const description =
    field.descriptor.descriptionKey === undefined
      ? undefined
      : format(field.descriptor.descriptionKey, {});
  const describedBy =
    [
      // A control that announces a failure is described by it instead of by its help text: a
      // reader must hear the reason the value is wrong before the guidance it no longer needs.
      failures.length > 0 ? field.a11y.errorId : field.a11y.descriptionId,
      refusal === undefined ? undefined : refusalId,
    ]
      .filter((id): id is string => id !== undefined)
      .join(' ') || undefined;
  const element: PreviewElement = {
    id: field.a11y.controlId,
    name: field.fieldId,
    disabled: field.disabled,
    readOnly: field.readOnly,
    required: field.required,
    'aria-invalid': field.a11y.invalid,
    // A control the user leaves is the visit that reveals a failure the record already holds, and
    // the display rule (`onChange`, `onBlur`, `onTouched`) is a decision about that visit. Without
    // this pointer, a failure is revealed only by writing into the control; visiting it and
    // leaving reveals nothing, which is the behaviour a host asking for `onBlur` did not choose.
    onBlur: field.onBlur,
    'aria-describedby': describedBy,
  };
  const selectValue = selectedCode(field, field.value) ?? '';
  const optionSelect =
    control === 'select' || control === 'radio' || control === 'rating' || control === 'likert';
  const listSelect = control === 'multiselect' || control === 'rank';
  const tagsSelect = control === 'tags' && (field.descriptor.options ?? []).length > 0;
  const mediaList = control === 'tags' && field.descriptor.items?.primitive === 'media_ref';
  const freeTextList = control === 'tags' && !mediaList && !tagsSelect;
  const buffered = bufferedFormatOf(field.descriptor);
  const unavailableOptions = field.unavailableOptions ?? [];
  const optionEntries = (field.descriptor.options ?? []).map((option) => {
    const optionLabel =
      option.labelKey === undefined ? String(option.code) : format(option.labelKey, {});
    const unavailable = unavailableOptions.find((entry) => sameWireValue(entry.code, option.code));
    const reason =
      unavailable === undefined ? undefined : unavailableOptionReason(unavailable, format, copy);
    return {
      code: option.code,
      label: optionLabel,
      unavailable: unavailable !== undefined,
      state: unavailable?.state,
      cause: unavailable?.cause,
      reason,
    };
  });
  const unavailableEntries =
    optionSelect || listSelect || tagsSelect
      ? optionEntries.filter((entry) => entry.unavailable && entry.reason !== undefined)
      : [];
  // A list of captured media is a list, not a labelable control, so its label is the list's own
  // name rather than a `for` that would point at an element the browser cannot associate.
  const labelId = `${field.a11y.controlId}@label`;
  return (
    <div data-preview-binding={field.fieldId}>
      {mediaList ? (
        <span className="ax-preview-label" id={labelId}>
          {label}
        </span>
      ) : (
        <label htmlFor={field.a11y.controlId}>
          {label}
          {control === 'datetime' ? ` ${copy.preview.utc}` : null}
          {control === 'percentage' ? ` ${copy.form.percentageSign()}` : null}
        </label>
      )}
      {control === 'textarea' ? (
        <textarea
          {...element}
          value={field.text}
          onChange={(event) =>
            // An emptied text control records absence, not an empty string. `empty("")` is
            // deliberately false, so recording `""` would leave a required answer satisfied.
            write(event.currentTarget.value === '' ? undefined : event.currentTarget.value)
          }
        />
      ) : optionSelect ? (
        <select
          {...element}
          value={selectValue}
          onChange={(event) => {
            const selected = (field.descriptor.options ?? []).find(
              (option) => String(option.code) === event.currentTarget.value,
            );
            if (selected === undefined) {
              write(event.currentTarget.value === '' ? undefined : event.currentTarget.value);
            } else {
              write(optionCodeValue(field.descriptor, selected.code));
            }
          }}
        >
          <option value="">{'\u2014'}</option>
          {optionEntries.map((option) => (
            <option
              key={String(option.code)}
              value={String(option.code)}
              disabled={option.unavailable}
            >
              {option.reason === undefined ? option.label : `${option.label} (${option.reason})`}
            </option>
          ))}
        </select>
      ) : listSelect || tagsSelect ? (
        <select
          {...element}
          multiple
          value={
            isWireList(field.value)
              ? field.value.flatMap((entry) => {
                  const code = selectedCode(field, entry);
                  return code === undefined ? [] : [code];
                })
              : []
          }
          onChange={(event) => {
            const options = field.descriptor.options ?? [];
            const chosen = [...event.currentTarget.selectedOptions].map((option) => {
              // DOM option values are text; the runtime maps the code to the declared wire value.
              const declared = options.find((candidate) => String(candidate.code) === option.value);
              return declared === undefined
                ? option.value
                : optionCodeValue(field.descriptor, declared.code);
            });
            write(chosen);
          }}
        >
          {optionEntries.map((option) => (
            <option
              key={String(option.code)}
              value={String(option.code)}
              disabled={option.unavailable}
            >
              {option.reason === undefined ? option.label : `${option.label} (${option.reason})`}
            </option>
          ))}
        </select>
      ) : mediaList ? (
        <MediaListPreview element={element} field={field} labelledBy={labelId} write={write} />
      ) : freeTextList ? (
        <FreeTextListPreview element={element} field={field} write={write} />
      ) : control === 'timeslot' ? (
        <TimeslotPreviewInput element={element} field={field} write={write} />
      ) : control === 'signature_capture' ? (
        <SignaturePreviewInput
          element={element}
          field={field}
          label={label}
          onValueChange={props.onValueChange}
          {...(props.rowKey === undefined ? {} : { rowKey: props.rowKey })}
        />
      ) : control === 'datetime' ? (
        <input
          {...element}
          type={hints.web.type}
          inputMode={hints.web.inputMode}
          autoComplete={hints.web.autoComplete}
          step={0.001}
          value={toDateTimeLocalInput(field.text)}
          onChange={(event) => write(fromDateTimeLocalInput(event.currentTarget.value))}
        />
      ) : control === 'barcode' ? (
        <BarcodePreviewInput element={element} field={field} label={label} write={write} />
      ) : control === 'media_capture' ? (
        <MediaPreviewInput element={element} field={field} label={label} write={write} />
      ) : buffered === undefined ? (
        <input
          {...element}
          type={hints.web.type}
          inputMode={hints.web.inputMode}
          autoComplete={hints.web.autoComplete}
          checked={
            control === 'checkbox' || control === 'switch' ? field.value === true : undefined
          }
          value={control === 'checkbox' || control === 'switch' ? undefined : field.text}
          onChange={(event) =>
            write(
              control === 'checkbox' || control === 'switch'
                ? event.currentTarget.checked
                : event.currentTarget.value === ''
                  ? undefined
                  : event.currentTarget.value,
            )
          }
        />
      ) : (
        <BufferedPreviewInput
          describedBy={describedBy}
          field={field}
          format={buffered}
          locale={props.locale}
          onValueChange={props.onValueChange}
          {...(props.rowKey === undefined ? {} : { rowKey: props.rowKey })}
        />
      )}
      {unavailableEntries.length === 0 ? null : (
        <ul className="ax-preview-unavailable" data-unavailable-options="">
          {unavailableEntries.map((entry) => (
            <li
              key={String(entry.code)}
              data-unavailable-option={String(entry.code)}
              data-option-state={entry.state}
              data-option-cause={entry.cause}
            >
              <strong>{entry.label}</strong>: {entry.reason}
            </li>
          ))}
        </ul>
      )}
      {failures.length === 0 && description !== undefined ? (
        <span id={field.a11y.descriptionId}>{description}</span>
      ) : null}
      {failureListOf(failures, label, format, copy, field.a11y.errorId)}
      {refusal === undefined ? null : (
        <span aria-live="polite" id={refusalId}>
          {refusal}
        </span>
      )}
    </div>
  );
}

/**
 * The failures this preview reveals, in the draft's order.
 *
 * Each failure states whether it stops a submission, so a warning reads as a note rather than as
 * an error that has turned the control red. A deferred check is a handoff the device has not
 * decided, so the session never announces it here.
 */
function failureListOf(
  failures: readonly FieldError[],
  label: string,
  format: MessageFormatter,
  copy: StudioCopy,
  errorId?: string,
): ReactElement | null {
  if (failures.length === 0) return null;
  return (
    <span aria-live="polite" {...(errorId === undefined ? {} : { id: errorId })}>
      {failures.map((failure) => (
        <span key={errorKey(failure)} data-severity={failure.blocking ? 'block' : 'warn'}>
          {failureTextOf(failure, label, format, copy)}
        </span>
      ))}
    </span>
  );
}

/**
 * The draft states a message key for a rule and a gate item, and none for the rest, so the
 * message-less kinds carry the studio's copy in the preview's locale.
 */
function failureTextOf(
  error: FieldError,
  label: string,
  format: MessageFormatter,
  copy: StudioCopy,
): string {
  switch (error.kind) {
    case 'validate':
    case 'deferred':
    case 'gate':
      return format(error.messageKey, error.params ?? {});
    case 'required':
      return error.messageKey === undefined
        ? copy.form.required(label, error.rowName)
        : format(error.messageKey, error.params ?? {});
    case 'cardinality':
      return copy.form.cardinality(label, error.bound, error.count, error.limit) ?? '';
    case 'invalid-value':
      return copy.form.invalidValue(label);
    case 'access':
      return copy.form.notEditable(label, error.access);
    case 'screen':
      return copy.errors.screenUnavailable(error.screenId);
    case 'row-key':
      // The entry, not the record: the value on screen still belongs to the row it showed.
      return copy.form.rowKey(label, error.rowName);
    default:
      return assertNeverError(error);
  }
}

/** A union arm the compiler proves unreachable. */
function assertNeverError(value: never): never {
  throw new Error(`unreachable field error: ${JSON.stringify(value)}`);
}

/** The browser's local-date-time spelling of the canonical UTC instant the wire holds. */
function toDateTimeLocalInput(instant: string): string {
  return instant.endsWith('Z') ? instant.slice(0, -1) : instant;
}

/** The canonical UTC instant a millisecond-precision entry states in the control labelled UTC. */
function fromDateTimeLocalInput(text: string): string | undefined {
  if (text === '') return undefined;
  const [whole = '', fraction] = text.split('.');
  const withSeconds = whole.length === 16 ? `${whole}:00` : whole;
  return `${withSeconds}.${(fraction ?? '000').padEnd(3, '0')}Z`;
}

/** The text formats whose raw keystrokes are not yet a wire value. */
function bufferedFormatOf(descriptor: CompiledField): BufferedFormat | undefined {
  switch (descriptor.control) {
    case 'integer':
      return { kind: 'integer' };
    case 'decimal':
      return { kind: 'decimal' };
    case 'percentage':
      // A percentage's canonical value is a plain number: the sign is the control's, not the wire's.
      return descriptor.primitive === 'integer' ? { kind: 'integer' } : { kind: 'decimal' };
    case 'money':
      return { kind: 'money' };
    case 'date':
      return { kind: 'date' };
    case 'phone':
      return { kind: 'phone' };
    default:
      return undefined;
  }
}

/** A buffered control; only its committed wire value reaches the draft's capture record. */
function BufferedPreviewInput(props: {
  readonly field: FieldProps;
  readonly format: BufferedFormat;
  readonly locale: string;
  readonly describedBy: string | undefined;
  readonly rowKey?: string | number;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  // The preview locale is the author's chosen language, so the entry reads the preview's decimal
  // and grouping marks: a comma-decimal draft is one amount, and the record still receives the
  // canonical text.
  const buffer = useBufferedInput(props.field.fieldId, props.format, props.rowKey, {
    locale: props.locale,
  });
  const copy = useStudioCopy();
  const hints = getInputHints(props.field.descriptor.control);
  const value = props.field.value;
  const readOnly = props.field.readOnly;
  const onValueChange = props.onValueChange;
  const [refused, setRefused] = useState(false);
  const refusal = refused ? copy.form.writeRefused() : undefined;
  useEffect(() => {
    if (!readOnly) onValueChange(props.field.fieldId, value);
  }, [props.field.fieldId, value, readOnly, onValueChange]);
  const refusalId = `${props.field.a11y.controlId}@buffer`;
  const parseReason =
    buffer.parseError === undefined
      ? undefined
      : props.field.descriptor.control === 'percentage' && props.format.kind === 'integer'
        ? percentageReasonOf(buffer.parseError)
        : buffer.parseError;
  const parseRefusal =
    buffer.parseKind === 'invalid' && parseReason !== undefined
      ? copy.form.buffer(parseReason, buffer.parseErrorParams)
      : undefined;
  const reason = refusal ?? parseRefusal;
  // The control is described by the engine's text and, when the entry is refused, by the reason
  // and repair beside it: a screen reader must hear why, not only that the input is invalid.
  const describedBy = [props.describedBy, reason === undefined ? undefined : refusalId]
    .filter((id): id is string => id !== undefined)
    .join(' ');
  // The buffer writes through the binding on a complete entry, so a refusal leaves this handler
  // rather than the record: it is reported beside the control the entry belongs to.
  const guard = (action: () => void): boolean => {
    const written = attempt(action);
    setRefused(!written.ok);
    return written.ok;
  };
  return (
    <>
      <input
        id={props.field.a11y.controlId}
        name={props.field.fieldId}
        disabled={props.field.disabled}
        readOnly={readOnly}
        required={props.field.required}
        aria-invalid={props.field.a11y.invalid || buffer.parseKind === 'invalid'}
        aria-describedby={describedBy === '' ? undefined : describedBy}
        type={hints.web.type}
        inputMode={hints.web.inputMode}
        autoComplete={hints.web.autoComplete}
        value={buffer.text}
        onChange={(event) => {
          const text = event.currentTarget.value;
          if (text !== '') {
            guard(() => {
              buffer.setText(text);
            });
            return;
          }
          if (
            guard(() => {
              props.field.removeValue();
              buffer.reset();
            })
          ) {
            props.onValueChange(props.field.fieldId, undefined);
          }
        }}
        onBlur={() => {
          // The buffer's blur operation owns both the commit and the visit; guarding that one
          // operation avoids a second, unguarded commit through `buffer.onBlur`.
          guard(buffer.onBlur);
        }}
      />
      {reason === undefined ? null : (
        <span aria-live="polite" id={refusalId}>
          {reason}
        </span>
      )}
    </>
  );
}
