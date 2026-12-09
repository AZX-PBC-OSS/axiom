import type { CompiledField, Primitive, WireValue } from '@azx-pbc/axiom-runtime';
import { isDurationUnit, isRecord, moneyAmountText } from '@azx-pbc/axiom-runtime';
import type { FieldProps } from '../field-props.js';

/**
 * The text a submitter reads for a value no control edits.
 *
 * A read-only binding, a summary readout and a summary card's field list all show a wire value
 * as text, and the wire spelling of a money amount or a timeslot is not that text. This is a
 * plain renderer's answer, not a locale service: it never reads a platform `Intl`, so the same
 * record reads the same on a browser and on Hermes.
 *
 * A value whose text is a word — a boolean — or a list whose separator is a locale fact has no
 * neutral spelling. The library therefore ships none: `valueDisplay` is the host's port for
 * those, and without it they render as empty text rather than as English.
 */

/**
 * The host's display formatter for one value a control shows but does not edit.
 *
 * It returns the text the value reads as in the host's locale, or `undefined` for a value it does
 * not format. A value this port does not answer falls back to the canonical text below; a boolean
 * and a list have no fallback because `true`/`false` and `, ` are English conventions. When a
 * binding's declared `primitive` is known, it is passed so a numeric-looking `string` such as a
 * year or reference number is never re-grouped as a decimal.
 */
export type ValueDisplay = (
  value: Exclude<WireValue, null>,
  primitive?: Primitive,
  itemPrimitive?: Primitive,
) => string | undefined;

/** A timeslot's date and window, when the value carries them. */
function slotText(value: Readonly<Record<string, unknown>>): string | undefined {
  const localDate = value['localDate'];
  const start = value['start'];
  const end = value['end'];
  if (typeof localDate !== 'string') return undefined;
  const window = typeof start === 'string' && typeof end === 'string' ? ` ${start}–${end}` : '';
  return `${localDate}${window}`;
}

/** Reads an own property without consulting the prototype chain. */
function ownMember(value: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.hasOwn(value, key) ? value[key] : undefined;
}

/** Closed, locale-neutral short labels for common media types when no host display port answers. */
const MEDIA_TYPE_LABELS: ReadonlyMap<string, string> = new Map([
  ['image/jpeg', 'JPEG'],
  ['image/jpg', 'JPEG'],
  ['image/png', 'PNG'],
  ['image/gif', 'GIF'],
  ['image/webp', 'WebP'],
  ['image/heic', 'HEIC'],
  ['image/heif', 'HEIF'],
  ['image/svg+xml', 'SVG'],
  ['image/bmp', 'BMP'],
  ['image/tiff', 'TIFF'],
  ['image/avif', 'AVIF'],
  ['audio/mpeg', 'MP3'],
  ['audio/aac', 'AAC'],
  ['audio/mp4', 'M4A'],
  ['audio/ogg', 'Ogg'],
  ['audio/opus', 'Opus'],
  ['audio/wav', 'WAV'],
  ['audio/x-wav', 'WAV'],
  ['audio/webm', 'WebM'],
  ['audio/flac', 'FLAC'],
  ['video/mp4', 'MP4'],
  ['video/webm', 'WebM'],
  ['video/quicktime', 'QuickTime'],
  ['video/ogg', 'Ogg'],
  ['application/pdf', 'PDF'],
  ['application/zip', 'ZIP'],
  ['application/json', 'JSON'],
  ['application/xml', 'XML'],
  ['text/plain', 'TXT'],
  ['text/csv', 'CSV'],
  ['application/msword', 'Word'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Word'],
  ['application/vnd.ms-excel', 'Excel'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Excel'],
  ['application/octet-stream', 'Binary'],
]);

/** Whether a record matches the wire shape of a captured `media_ref` value. */
function isMediaRefRecord(value: Readonly<Record<string, unknown>>): boolean {
  return (
    typeof ownMember(value, 'id') === 'string' &&
    typeof ownMember(value, 'mime') === 'string' &&
    typeof ownMember(value, 'byteSize') === 'number' &&
    typeof ownMember(value, 'sha256') === 'string'
  );
}

/** Whether a record matches the wire shape of a captured `signature_ref` value. */
function isSignatureRefRecord(value: Readonly<Record<string, unknown>>): boolean {
  return (
    typeof ownMember(value, 'id') === 'string' &&
    typeof ownMember(value, 'mediaRefId') === 'string' &&
    typeof ownMember(value, 'signerRole') === 'string' &&
    typeof ownMember(value, 'signedAt') === 'string' &&
    typeof ownMember(value, 'dataHash') === 'string'
  );
}

/**
 * Display text for a `media_ref` value without a host display port.
 *
 * The wire `id` is an internal storage handle and is never shown to a reader. A host-supplied
 * display name or filename is shown when present; otherwise the closed friendly media-type label
 * is returned, or empty text when the type is unknown.
 */
function mediaRefText(value: Readonly<Record<string, unknown>>): string {
  const name = ownMember(value, 'name');
  if (typeof name === 'string' && name.trim() !== '') return name;
  const filename = ownMember(value, 'filename');
  if (typeof filename === 'string' && filename.trim() !== '') return filename;
  const mime = ownMember(value, 'mime');
  if (typeof mime === 'string') {
    const base = (mime.trim().toLowerCase().split(';')[0] ?? '').trim();
    const label = MEDIA_TYPE_LABELS.get(base);
    if (label !== undefined) return label;
  }
  return '';
}

/**
 * One wire value as text, in the canonical vocabulary each primitive states.
 *
 * `display` is asked first, so a host can format a money amount as currency or a date as prose.
 * Without an answer, a scalar's canonical spelling is shown; a boolean and an array render as
 * empty text, because their display text is a locale decision the library must not make.
 */
export function renderValueText(
  value: WireValue | undefined,
  display?: ValueDisplay,
  primitive?: Primitive,
  itemPrimitive?: Primitive,
): string {
  if (value === undefined || value === null) return '';
  const shown = display?.(value, primitive, itemPrimitive);
  if (shown !== undefined) return shown;
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return '';
  if (Array.isArray(value)) return '';
  if (!isRecord(value)) return '';
  const minor = ownMember(value, 'minor');
  const scale = ownMember(value, 'scale');
  if (typeof minor === 'string' && typeof scale === 'number') {
    const text = moneyAmountText(minor, scale);
    if (text !== undefined) return text;
  }
  const slot = slotText(value);
  if (slot !== undefined) return slot;
  // A quantity carries its own unit, `MODEL-2.1.21`. The unit code is the declaration's
  // vocabulary, not display prose, but stating it beside the amount is the canonical spelling a
  // reader can act on: `24 sqm` is the measurement, where `24` alone names no measure.
  const amount = ownMember(value, 'value');
  const unit = ownMember(value, 'unit');
  if (typeof amount === 'string' && typeof unit === 'string') return `${amount} ${unit}`;
  // A duration carries a whole amount and a declared unit, `MODEL-2.1.24`. Returning the canonical
  // pair when no host display formatter answered keeps a decided duration from painting as the
  // undecided dash.
  const durationAmount = ownMember(value, 'amount');
  if (
    typeof durationAmount === 'number' &&
    Number.isFinite(durationAmount) &&
    isDurationUnit(unit)
  ) {
    return `${String(durationAmount)} ${unit}`;
  }
  // A `media_ref` carries an internal storage `id` that must never fall through to generic
  // record display. Show only a host-supplied filename or the closed friendly media-type label.
  if (primitive === 'media_ref' || isMediaRefRecord(value)) {
    return mediaRefText(value);
  }
  // A `signature_ref` carries an internal storage `id` and has no locale-neutral text without
  // a host display port; withhold it rather than falling through to generic `id` display.
  if (primitive === 'signature_ref' || isSignatureRefRecord(value)) {
    return '';
  }
  const name = ownMember(value, 'name');
  if (typeof name === 'string') return name;
  const id = ownMember(value, 'id');
  if (typeof id === 'string') return id;
  return '';
}

/**
 * The placeholder shown when a read-only binding or summary readout has no decided text.
 *
 * A blank cell reads as "this value does not exist"; the dash (U+2014) says the value is
 * undecided without leaving an empty cell. Owned here so DOM and native adapters render the same
 * placeholder.
 */
export const UNDECIDED_VALUE_TEXT = '—';

/**
 * Projects rendered display text for a read-only control or summary cell.
 *
 * A non-empty value renders as-is. An empty value that is withheld renders blank so the
 * accompanying deferral or withholding note stands alone; any other empty value renders
 * `UNDECIDED_VALUE_TEXT`.
 */
export function renderDisplayText(text: string, withheld?: boolean): string {
  if (text !== '') return text;
  return withheld === true ? '' : UNDECIDED_VALUE_TEXT;
}

/**
 * The text a binding shows, wherever its value lives.
 *
 * A computed value is not the record's value: the writer owns it, so the binding reports it under
 * `computation` and leaves `value` absent. A host that printed `value` alone would render every
 * computed total as empty, so the one place that decides a binding's display text reads both.
 */
export function renderFieldText(
  field: Pick<FieldProps, 'value' | 'maskedText' | 'computation'> & {
    readonly descriptor?: Pick<CompiledField, 'primitive' | 'items'>;
  },
  display?: ValueDisplay,
): string {
  if (field.maskedText !== undefined) return field.maskedText;
  const primitive = field.descriptor?.primitive;
  const itemPrimitive = field.descriptor?.items?.primitive;
  if (field.computation.kind === 'value') {
    return renderValueText(field.computation.value, display, primitive, itemPrimitive);
  }
  return renderValueText(field.value, display, primitive, itemPrimitive);
}
