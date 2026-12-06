import type { FieldError, RenderTranslate } from '@azx-pbc/axiom-react';
import type { CompiledField, FormBlocker } from '@azx-pbc/axiom-runtime';

/**
 * The sentences this host writes itself.
 *
 * Axiom states the machine fact and never a locale: a missing required value, a row count outside
 * its declared range, a refused structural change and a host capability that failed all carry a
 * tagged shape rather than English. Every string here is the example's own catalogue.
 */
export const HOST_COPY = {
  required: (label: string): string => `${label} is required.`,
  cardinality: (
    label: string,
    bound: 'minItems' | 'maxItems',
    count: number,
    limit: number,
  ): string =>
    bound === 'minItems'
      ? `${label} needs at least ${String(limit)} ${limit === 1 ? 'entry' : 'entries'} (${String(count)} present).`
      : `${label} allows at most ${String(limit)} ${limit === 1 ? 'entry' : 'entries'} (${String(count)} present).`,
  invalidValue: (label: string): string => `${label} does not offer that value any more.`,
  unavailableOption: (label: string): string => `${label} cannot be chosen with this record.`,
  reviewNeeded: 'This form needs a review before it can be submitted.',
  notWritable: (label: string, _access: string): string =>
    `You cannot change ${label} with the access this record gives you.`,
  rowKey: (label: string, rowKey: string): string => `${label} already has a row keyed ${rowKey}.`,
  rowCount: (label: string, expected: number, actual: number): string =>
    `${label} needs ${String(expected)} ${expected === 1 ? 'row' : 'rows'} (${String(actual)} present).`,
  rowAddFailed: 'Could not add a new row.',
  rowRemoveFailed: 'Could not remove the row.',
  nestedListRefused:
    'This list contains another list, and this form cannot show that yet. Move the inner list to the top level.',
  signFailed: (detail: string): string => `The signature was not captured: ${detail}.`,
  uploadFailed: (detail: string): string => `The file could not be read: ${detail}.`,
  submitBlocked: 'This form cannot be submitted yet',
  submitHint: 'The server still validates the submission.',
  recordTitle: 'Record',
  recordToggle: 'Show the record',
  recordHide: 'Hide the record',
  removeRow: (rowKey: string): string => `Remove row ${rowKey}`,
  addRow: 'Add line',
  sign: 'Sign',
  // The barcode scan trigger and its two outcomes. A page that supplies no scanner never paints
  // the trigger; the manual entry is always offered. The failure states the manual path, and the
  // host's own reason when it gives one, so a refused scan is not a silent button.
  scanBarcode: (label: string): string => `Scan barcode for ${label}`,
  scan: 'Scan',
  barcodeScanning: 'Scanning barcode…',
  barcodeFailed: (detail?: string): string =>
    detail === undefined
      ? 'The barcode could not be scanned. Enter the code manually instead.'
      : `The barcode could not be scanned: ${detail}. Enter the code manually instead.`,
  next: 'Next',
  back: 'Back',
  ready: 'This step is ready',
  needsAttention: (count: number): string =>
    `${String(count)} ${count === 1 ? 'item needs' : 'items need'} attention`,
  // Address member labels: the artifact names the field, and the host names the members of the
  // closed address shape it writes (`MODEL-2.1.25`).
  addressLine1: 'Address line 1',
  addressLine2: 'Address line 2',
  addressCity: 'City',
  addressRegion: 'Region',
  addressPostalCode: 'Postcode',
  addressCountry: 'Country',
  // Coordinate member labels and its capture outcome words. A host that supplies no capture port
  // never paints the button; the manual path is always offered.
  latitude: 'Latitude',
  longitude: 'Longitude',
  accuracy: 'Accuracy (metres)',
  latitudeRange: 'Decimal degrees from -90 to 90.',
  longitudeRange: 'Decimal degrees from -180 to 180.',
  capturePosition: 'Use my current position',
  captureRequesting: 'Getting your current position…',
  captureDenied: 'Location access was denied. Enter the coordinates manually.',
  captureUnavailable: 'Location is unavailable on this device. Enter the coordinates manually.',
  captureFailed: (detail: string): string => `Could not read your location: ${detail}.`,
  // Quantity, rank and tag interactions the artifact does not name.
  unit: 'Unit',
  addRanked: 'Add a priority',
  moveUp: (label: string): string => `Move ${label} up`,
  moveDown: (label: string): string => `Move ${label} down`,
  noRanked: 'No priorities yet.',
  slotsLoading: 'Loading available slots…',
  slotsFailed: (detail: string): string => `Could not load available slots: ${detail}.`,
  // The draft and the receipt are the host's own records, not artifact values.
  draftTitle: 'Draft on this device',
  draftSave: 'Save draft locally',
  draftSaved: (at: string): string => `Draft saved on this device at ${at}.`,
  draftSaveFailed: (detail: string): string => `The draft could not be saved: ${detail}.`,
  draftAvailable: (at: string): string => `A draft saved at ${at} is stored on this device.`,
  draftRestore: 'Restore draft',
  draftDiscard: 'Discard draft',
  draftRestored: 'The draft was restored into the form.',
  draftRestoreFailed: (detail: string): string => `The draft could not be restored: ${detail}.`,
  draftDiscarded: 'The draft was discarded.',
  offline: 'Offline',
  online: 'Online',
  receiptTitle: 'Receipt',
  receiptIssued: (id: string): string => `Receipt ${id}`,
  receiptFields: (count: number): string => `${String(count)} answers recorded`,
  receiptDigest: (digest: string): string => `Record digest ${digest}`,
} as const;

/** A stable React key for one blocking reason: its own identity, never its position. */
export function blockerKeyOf(blocker: FormBlocker): string {
  switch (blocker.kind) {
    case 'rule':
      return `rule:${blocker.ruleId}:${blocker.messageKey}:${String(blocker.rowKey ?? '')}`;
    case 'required':
      return `required:${blocker.fieldId}:${String(blocker.rowKey ?? '')}`;
    case 'gate':
      return `gate:${blocker.gateId}:${blocker.itemId}`;
    case 'cardinality':
      return `cardinality:${blocker.fieldId}:${blocker.bound}`;
    case 'scale':
      return `scale:${blocker.fieldId}:${String(blocker.scale)}/${String(blocker.limit)}`;
    case 'media':
      return `media:${blocker.fieldId}:${blocker.member}:${String(blocker.index ?? '')}`;
    case 'rowCount':
      return `rowCount:${blocker.fieldId}`;
    case 'invalidOption':
      return `invalidOption:${blocker.fieldId}:${String(blocker.rowKey ?? '')}`;
    case 'unavailableOption':
      return `unavailableOption:${blocker.fieldId}:${String(blocker.rowKey ?? '')}:${String(blocker.code)}`;
    case 'screen':
      return `screen:${blocker.screenId}:${blocker.outcome}`;
  }
}

/** The field a blocking reason belongs to, or `undefined` for a record-scope reason. */
export function blockerFieldId(blocker: FormBlocker): string | undefined {
  switch (blocker.kind) {
    case 'rule':
      return blocker.fieldId;
    case 'required':
    case 'cardinality':
    case 'scale':
    case 'media':
    case 'rowCount':
    case 'invalidOption':
    case 'unavailableOption':
      return blocker.fieldId;
    case 'gate':
    case 'screen':
      return undefined;
  }
}

/** Every declared field's label key, a repeating record's members included. */
export function labelKeysOf(fields: readonly CompiledField[]): ReadonlyMap<string, string> {
  const keys = new Map<string, string>();
  const visit = (declarations: readonly CompiledField[]): void => {
    for (const field of declarations) {
      if (field.labelKey !== undefined) keys.set(field.fieldId, field.labelKey);
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(fields);
  return keys;
}

/** The translated label of one field, falling back to the identifier. */
export function labelOf(
  keys: ReadonlyMap<string, string>,
  format: RenderTranslate,
  fieldId: string,
): string {
  const key = keys.get(fieldId);
  return key === undefined ? fieldId : format(key);
}

/**
 * One field failure as the host's sentence.
 *
 * The artifact states a `messageKey` for a rule, a gate item and a deferred check, and a
 * `required` error only when its rule declared one. The kinds that state none are the host's copy:
 * a missing value, a count, a refused option and a write the access withholds.
 */
export function errorSentence(error: FieldError, label: string, format: RenderTranslate): string {
  switch (error.kind) {
    case 'validate':
    case 'deferred':
    case 'gate':
      return format(error.messageKey, error.params);
    case 'required':
      return error.messageKey === undefined
        ? HOST_COPY.required(label)
        : format(error.messageKey, error.params);
    case 'cardinality':
      return HOST_COPY.cardinality(label, error.bound, error.count, error.limit);
    case 'invalid-value':
      return HOST_COPY.invalidValue(label);
    case 'access':
      return HOST_COPY.notWritable(label, error.access);
    case 'screen': {
      const sentence = format(error.messageKey);
      const reasons = error.reasons.map((reason) => format(reason.messageKey, reason.params));
      return reasons.length === 0 ? sentence : `${sentence} ${reasons.join('; ')}`;
    }
    case 'row-key':
      return HOST_COPY.rowKey(label, String(error.rowKey));
  }
}

/**
 * One blocking reason as the summary's sentence.
 *
 * A rule or gate reason carries the artifact's text; a required value and a count carry the
 * host's, because the artifact declares no sentence for them unless its author wrote one.
 */
export function blockerSentence(
  blocker: FormBlocker,
  label: string,
  format: RenderTranslate,
): string {
  switch (blocker.kind) {
    case 'rule':
    case 'gate':
      return format(blocker.messageKey, blocker.params);
    case 'required':
      return blocker.messageKey === undefined
        ? HOST_COPY.required(label)
        : format(blocker.messageKey, blocker.params);
    case 'cardinality':
      return HOST_COPY.cardinality(label, blocker.bound, blocker.count, blocker.limit);
    case 'scale':
      // The declaration requires `maxScaleMessageKey`, so the artifact states the sentence; a
      // hand-built artifact that omitted it names the field rather than inventing host copy.
      return blocker.messageKey === undefined ? label : format(blocker.messageKey);
    case 'media':
      return mediaSentence(blocker, label);
    case 'rowCount':
      return HOST_COPY.rowCount(label, blocker.expected, blocker.actual);
    case 'invalidOption':
      return HOST_COPY.invalidValue(label);
    case 'unavailableOption':
      // A declaration or a host page may state its own sentence; without one the host writes it,
      // exactly as it does for a missing required value, and names the cause rather than reusing
      // the sentence for a value the domain no longer offers.
      return blocker.messageKey === undefined
        ? HOST_COPY.unavailableOption(label)
        : format(blocker.messageKey, blocker.params);
    case 'screen': {
      const sentence =
        blocker.messageKey === undefined ? HOST_COPY.reviewNeeded : format(blocker.messageKey);
      const reasons = blocker.reasons.map((reason) => format(reason.messageKey, reason.params));
      return reasons.length === 0 ? sentence : `${sentence} ${reasons.join('; ')}`;
    }
  }
}

/** A captured file the declaration refuses: the host names the constraint and the capture. */
function mediaSentence(blocker: Extract<FormBlocker, { kind: 'media' }>, label: string): string {
  switch (blocker.member) {
    case 'accept':
      return `${label} accepts only ${blocker.limit.join(', ')} (captured ${blocker.value}).`;
    case 'minBytes':
      return `${label} needs at least ${String(blocker.limit)} bytes (captured ${String(blocker.value)}).`;
    case 'maxBytes':
      return `${label} allows at most ${String(blocker.limit)} bytes (captured ${String(blocker.value)}).`;
  }
}
