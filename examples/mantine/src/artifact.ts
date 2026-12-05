import { renderValueText } from '@azx-pbc/axiom-react';
import { isRecord, readArtifact } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import artifactDocument from './fixtures/mantine.artifact.json';

/**
 * The committed artifact, admitted through the runtime's own boundary.
 *
 * The JSON import is only `unknown`: a module loader promises JSON, not a compiled artifact.
 * `readArtifact` is the one place a stored document becomes a `CompiledSchema` without a cast,
 * and its refusal carries the path a reader needs. A host that fetches an artifact from its API
 * uses the same call; the example keeps the bytes in the bundle so the page has no server.
 */
const admission = readArtifact(artifactDocument);
if (!admission.ok) {
  throw new Error(`examples/mantine: ${admission.refusal.path}: ${admission.refusal.detail}`);
}

export const COMPILED: CompiledSchema = admission.artifact;

/**
 * The record the page opens with.
 *
 * A visit count and one line item are present so the computed total is decided before the user
 * types, and so the only missing required value is the contact name the example uses to show a
 * refused submission. The provider owns these values from mount; they are a starting record,
 * not a controlled prop.
 */
export const INITIAL_VALUES: Readonly<Record<string, WireValue>> = {
  f_visit_count: 1,
  // A visible rule that reads an absent boolean is undecided, and presentation fails open. The
  // host states the starting answer so the dependent field is hidden until the user says otherwise.
  f_urgent: false,
  f_rows: [{ f_row_code: 'row_1', f_row_quantity: 1 }],
};

/**
 * Every field this principal may write, in the flattened `access` projection.
 *
 * Access is fail-closed: an unmentioned field resolves to `read_only`. The computed total is
 * named explicitly as `read_only` so the example states why its control is not offered a write,
 * rather than relying on the default for a field a reader may expect to be editable.
 */
export const EDITABLE: readonly AccessEntry[] = [
  { fieldId: 'f_contact_name', access: 'read_write' },
  { fieldId: 'f_notes', access: 'read_write' },
  { fieldId: 'f_visit_count', access: 'read_write' },
  { fieldId: 'f_visit_date', access: 'read_write' },
  { fieldId: 'f_visit_time', access: 'read_write' },
  { fieldId: 'f_visit_duration', access: 'read_write' },
  { fieldId: 'f_region', access: 'read_write' },
  { fieldId: 'f_channels', access: 'read_write' },
  { fieldId: 'f_on_site', access: 'read_write' },
  { fieldId: 'f_urgent', access: 'read_write' },
  { fieldId: 'f_urgent_note', access: 'read_write' },
  { fieldId: 'f_priority', access: 'read_write' },
  { fieldId: 'f_satisfaction', access: 'read_write' },
  { fieldId: 'f_effort', access: 'read_write' },
  { fieldId: 'f_follow_up', access: 'read_write' },
  { fieldId: 'f_site_address', access: 'read_write' },
  { fieldId: 'f_asset_code', access: 'read_write' },
  { fieldId: 'f_site_location', access: 'read_write' },
  { fieldId: 'f_material_quantity', access: 'read_write' },
  { fieldId: 'f_keywords', access: 'read_write' },
  { fieldId: 'f_ranked_priorities', access: 'read_write' },
  { fieldId: 'f_photo', access: 'read_write' },
  { fieldId: 'f_signature', access: 'read_write' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_code', access: 'read_write' },
  { fieldId: 'f_row_quantity', access: 'read_write' },
  { fieldId: 'f_total_quantity', access: 'read_only' },
];

/**
 * The host's text for a value no control edits.
 *
 * The library has no locale, so a boolean and a list — whose canonical wire spellings are not
 * display text — render as empty text without this port. The example is English-only; a host
 * with a catalogue resolves the same call through its own messages.
 */
export function displayValue(value: Exclude<WireValue, null>): string | undefined {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    return value.map((entry) => renderValueText(entry, displayValue)).join(', ');
  }
  if (!isRecord(value)) return undefined;
  // The runtime renders money, a timeslot, a quantity and a media reference itself. The three
  // structured values whose members are the host's words are formatted here.
  const duration = durationText(value);
  if (duration !== undefined) return duration;
  const address = addressText(value);
  if (address !== undefined) return address;
  const coordinate = coordinateText(value);
  if (coordinate !== undefined) return coordinate;
  return undefined;
}

/** A duration reads as its whole amount and the unit it names. */
function durationText(value: Readonly<Record<string, unknown>>): string | undefined {
  const amount = value['amount'];
  const unit = value['unit'];
  return typeof amount === 'number' && typeof unit === 'string'
    ? `${String(amount)} ${unit}`
    : undefined;
}

/** An address reads as the lines the office would write on an envelope. */
function addressText(value: Readonly<Record<string, unknown>>): string | undefined {
  const line1 = value['line1'];
  const city = value['city'];
  const country = value['country'];
  if (typeof line1 !== 'string' || typeof city !== 'string' || typeof country !== 'string') {
    return undefined;
  }
  const postalCode = value['postalCode'];
  if (postalCode !== undefined && typeof postalCode !== 'string') return undefined;
  const line2 = value['line2'];
  const region = value['region'];
  const locality = `${city}${typeof region === 'string' ? `, ${region}` : ''}`;
  const parts = [
    line1,
    typeof line2 === 'string' ? line2 : undefined,
    postalCode === undefined ? locality : `${locality} ${postalCode}`,
    country,
  ].filter((entry): entry is string => entry !== undefined);
  return parts.join(', ');
}

/** A coordinate reads as its signed pair, with the captured radius when one is present. */
function coordinateText(value: Readonly<Record<string, unknown>>): string | undefined {
  const latitude = value['latitude'];
  const longitude = value['longitude'];
  if (typeof latitude !== 'string' || typeof longitude !== 'string') return undefined;
  const accuracy = value['accuracy'];
  return typeof accuracy === 'string'
    ? `${latitude}, ${longitude} (±${accuracy} m)`
    : `${latitude}, ${longitude}`;
}
