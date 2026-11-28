import { getInputHints, useBufferedInput, useField, useFormatMessage } from '@azx-pbc/axiom-react';
import type {
  BufferedFormat,
  FieldError,
  FieldProps,
  MessageFormatter,
} from '@azx-pbc/axiom-react';
import type { CompiledField, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useEffect } from 'react';
import { useStudioCopy } from '../copy.js';
import type { StudioCopy } from '../copy.js';

/**
 * The one control painter of the reference preview.
 *
 * Each field is painted from its own binding (`useField`), so the label, the accessible name, the
 * failures and the write all come from the session the layout tree placed it in. The layout tree
 * decides *where* a control sits and how many columns it spans; this module decides what the
 * control is, and it deliberately paints a documented subset: everything else is named as a
 * host-owned control rather than dropped or guessed.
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
  'select',
  'radio',
  'rating',
  'likert',
  'checkbox',
  'switch',
  'integer',
  'decimal',
  'money',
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

/** A host-owned control stays named in the strict preview rather than disappearing. */
export function HostControlPlaceholder(props: {
  readonly fieldId: string;
  readonly locale: string;
  /** The rows container this control sits in, when it is a row member. */
  readonly rowKey?: string | number;
}): ReactElement | null {
  const field = useField(props.fieldId, props.rowKey);
  const format = useFormatMessage(props.locale);
  if (!field.visible) return null;
  const label =
    field.descriptor.labelKey === undefined ? field.fieldId : format(field.descriptor.labelKey, {});
  return (
    <p data-preview-host-control={field.fieldId}>
      <span>{label}</span> — <code>{field.descriptor.control ?? field.descriptor.primitive}</code>
    </p>
  );
}

/** One field of the strict preview: its label, its control and the failures it shows. */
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
  const write = (value: WireValue | undefined): void => {
    if (value === undefined) field.removeValue();
    else field.setValue(value);
    props.onValueChange(props.fieldId, value);
  };
  if (!field.visible) return null;
  const label =
    field.descriptor.labelKey === undefined ? field.fieldId : format(field.descriptor.labelKey, {});
  const hints = getInputHints(field.descriptor.control);
  const control = field.descriptor.control;
  const buffered = bufferedFormat(control);
  const description =
    field.descriptor.descriptionKey === undefined
      ? undefined
      : format(field.descriptor.descriptionKey, {});
  const element = {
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
    'aria-describedby': field.showError
      ? field.a11y.errorId
      : description === undefined
        ? undefined
        : field.a11y.descriptionId,
  };
  const selectable =
    typeof field.value === 'string' ||
    typeof field.value === 'number' ||
    typeof field.value === 'boolean';
  const selectValue = selectable ? String(field.value) : '';
  return (
    <p data-preview-binding={field.fieldId}>
      <label htmlFor={field.a11y.controlId}>
        {label}
        {control === 'datetime' ? ` ${copy.preview.utc}` : null}
      </label>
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
      ) : control === 'select' ||
        control === 'radio' ||
        control === 'rating' ||
        control === 'likert' ? (
        <select
          {...element}
          value={selectValue}
          onChange={(event) => {
            const selected = (field.descriptor.options ?? []).find(
              (option) => String(option.code) === event.currentTarget.value,
            );
            if (selected === undefined) {
              write(event.currentTarget.value === '' ? undefined : event.currentTarget.value);
            } else if (field.descriptor.primitive === 'boolean') {
              write(selected.code === 'true');
            } else {
              write(selected.code);
            }
          }}
        >
          <option value="">—</option>
          {(field.descriptor.options ?? []).map((option) => (
            <option key={String(option.code)} value={String(option.code)}>
              {option.labelKey === undefined ? String(option.code) : format(option.labelKey, {})}
            </option>
          ))}
        </select>
      ) : control === 'multiselect' || control === 'tags' || control === 'rank' ? (
        <select
          {...element}
          multiple
          value={Array.isArray(field.value) ? field.value.map((entry) => String(entry)) : []}
          onChange={(event) => {
            const chosen = [...event.currentTarget.selectedOptions].map((option) => option.value);
            write(chosen);
          }}
        >
          {(field.descriptor.options ?? []).map((option) => (
            <option key={String(option.code)} value={String(option.code)}>
              {option.labelKey === undefined ? String(option.code) : format(option.labelKey, {})}
            </option>
          ))}
        </select>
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
          describedBy={element['aria-describedby']}
          field={field}
          format={buffered}
          onValueChange={props.onValueChange}
          {...(props.rowKey === undefined ? {} : { rowKey: props.rowKey })}
        />
      )}
      {!field.showError && description !== undefined ? (
        <span id={field.a11y.descriptionId}>{description}</span>
      ) : null}
      {field.showError ? (
        <span aria-live="polite" id={field.a11y.errorId}>
          {failureTextsOf(field, label, format, copy).join(' ')}
        </span>
      ) : null}
    </p>
  );
}

/**
 * The failures this preview reveals, in the artifact's order.
 *
 * A deferred check is a handoff the device has not decided, so it is never painted as a failure —
 * even while another error makes the control invalid. Readiness is where the form reports it.
 */
function visibleErrorsOf(field: FieldProps): readonly FieldError[] {
  return field.errors.filter((error) => error.kind !== 'deferred');
}

/** The localized text of one binding's revealed failures. */
function failureTextsOf(
  field: FieldProps,
  label: string,
  format: MessageFormatter,
  copy: StudioCopy,
): readonly string[] {
  return visibleErrorsOf(field).map((error) => failureTextOf(error, label, format, copy));
}

/**
 * The artifact states a message key for a rule and a gate item, and none for the rest, so the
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
      return copy.form.required(label, error.rowName);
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
function bufferedFormat(control: CompiledField['control']): BufferedFormat | undefined {
  switch (control) {
    case 'integer':
      return { kind: 'integer' };
    case 'decimal':
      return { kind: 'decimal' };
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
  readonly describedBy: string | undefined;
  readonly rowKey?: string | number;
  readonly onValueChange: (fieldId: string, value: WireValue | undefined) => void;
}): ReactElement {
  const buffer = useBufferedInput(props.field.fieldId, props.format, props.rowKey);
  const copy = useStudioCopy();
  const hints = getInputHints(props.field.descriptor.control);
  const value = props.field.value;
  const readOnly = props.field.readOnly;
  const onValueChange = props.onValueChange;
  useEffect(() => {
    if (!readOnly) onValueChange(props.field.fieldId, value);
  }, [props.field.fieldId, value, readOnly, onValueChange]);
  const refusalId = `${props.field.a11y.controlId}@buffer`;
  const refusal =
    buffer.parseKind === 'invalid' && buffer.parseError !== undefined
      ? copy.form.buffer(buffer.parseError, buffer.parseErrorParams)
      : undefined;
  // The control is described by the engine's text and, when the entry is refused, by the reason
  // and repair beside it: a screen reader must hear why, not only that the input is invalid.
  const describedBy = [props.describedBy, refusal === undefined ? undefined : refusalId]
    .filter((id): id is string => id !== undefined)
    .join(' ');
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
            buffer.setText(text);
            return;
          }
          props.field.removeValue();
          buffer.reset();
          props.onValueChange(props.field.fieldId, undefined);
        }}
        onBlur={buffer.onBlur}
      />
      {refusal === undefined ? null : (
        <span aria-live="polite" id={refusalId}>
          {refusal}
        </span>
      )}
    </>
  );
}
