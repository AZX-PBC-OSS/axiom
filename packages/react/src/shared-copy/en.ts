import { assertNever } from '@azx-pbc/axiom-runtime';
import { bufferCopy } from './buffer.js';
import { DURATION_UNIT_LABELS } from './duration-units.js';
import type { SharedFormCopy } from './form-copy.js';
import { countForm } from './plural.js';
import { SIGNED_COPY } from './signature.js';

/** The English sentences this catalogue shares with every renderer. */
export const en: SharedFormCopy = {
  required: (label, rowName) =>
    rowName === undefined ? `${label} is required` : `${label} in ${rowName} is required`,
  cardinality: (label, bound, count, limit) => {
    // A minimum of zero cannot block, so there is no sentence to state: the caller omits it.
    if (bound === 'minItems' && limit === 0) return undefined;
    const limitNoun = countForm('en', limit, { one: 'entry', other: 'entries' });
    const countNoun = countForm('en', count, { one: 'entry', other: 'entries' });
    return bound === 'minItems'
      ? `${label} needs at least ${String(limit)} ${limitNoun}. It has ${String(count)} ${countNoun}.`
      : `${label} allows at most ${String(limit)} ${limitNoun}. It has ${String(count)} ${countNoun}.`;
  },
  invalidValue: (label) => `${label} no longer has that choice. Pick another one.`,
  unavailableOption: (label) => `${label} is not available for this answer. Pick another option.`,
  undeterminedOption: (label, optionLabel, cause) => {
    const because =
      cause === 'deferred'
        ? 'The server has not answered yet.'
        : 'The check could not be answered here.';
    return `Could not check whether ${optionLabel} is available for ${label}. ${because}`;
  },
  withheldMessage: () => 'This entry does not meet a restricted requirement.',
  deferredValue: () => 'The server did not send this value. You can still answer the field.',
  notEditable: (label, access) => {
    // Three different withholdings, and only one of them means "you cannot change this". A
    // write-only field is editable by design; telling its user it is "not editable" states a
    // state they can act on wrongly.
    switch (access) {
      case 'masked':
        return `${label} is hidden here.`;
      case 'hidden':
        return `${label} is not shown.`;
      case 'write_only':
        return `You can add ${label}, but you cannot read it back.`;
      case 'read_only':
      case 'read_write':
        return `${label} is not editable`;
      default:
        return assertNever(access);
    }
  },
  rowKey: (label, rowName) =>
    rowName === undefined
      ? `${label}: two rows share the same key. Change one so each row is distinct.`
      : `${label}: another row already uses ${rowName}. Pick a different one.`,
  notAnswered: (label, rowName) =>
    rowName === undefined
      ? `${label} still needs an answer.`
      : `${label} in ${rowName} still needs an answer.`,
  rowAdded: (position, total) => {
    const noun = countForm('en', total, { one: 'row', other: 'rows' });
    return `Row ${String(position)} added. The list now has ${String(total)} ${noun}.`;
  },
  requiredMarker: () => 'required',
  signed: SIGNED_COPY.en,
  rowCount: (label, expected, actual, source, reason, ceiling) => {
    const expectedNoun = countForm('en', expected, { one: 'row', other: 'rows' });
    const actualNoun = countForm('en', actual, { one: 'row', other: 'rows' });
    return reason === undefined
      ? `${label}: expected ${String(expected)} ${expectedNoun} from ${source}; the record has ${String(actual)} ${actualNoun}.`
      : reason === 'ceiling'
        ? `${label}: the row count ${source} exceeds the limit of ${String(ceiling ?? expected)}.`
        : `${label}: the row count ${source} is not a valid whole number.`;
  },
  captureSignature: (label) => `Sign ${label}`,
  captureFailed: () => 'No signature was captured.',
  signerFailed: () => 'The signature pad stopped responding.',
  signatureUnavailable: (label) => `${label} cannot be signed on this device.`,
  attachMedia: () => 'Attach file',
  removeMedia: (name) => `Remove ${name}`,
  mediaFailed: () => 'The file was not attached.',
  scanBarcode: (label) => `Scan barcode for ${label}`,
  barcodeScanning: () => 'Scanning barcode…',
  barcodeFailed: () => 'The barcode could not be scanned. Enter the code manually instead.',
  formRenderError: () =>
    'This form could not be displayed. The answers already entered are still held.',
  sectionToggle: (title, expanded) =>
    title === undefined
      ? `${expanded ? 'Hide' : 'Show'} this section`
      : `${expanded ? 'Hide' : 'Show'} ${title}`,
  stepsLabel: () => 'Steps',
  stepAnnouncement: (position, total, title) =>
    `Step ${String(position)} of ${String(total)}: ${title}`,
  stepStateCurrent: () => 'current step',
  stepStateComplete: () => 'complete',
  stepStateUnvisited: () => 'not started',
  stepStateBlocked: (count) =>
    countForm('en', count, {
      one: `${String(count)} problem to fix`,
      other: `${String(count)} problems to fix`,
    }),
  rowsEmpty: () => 'No rows yet.',
  nestedListRefused: () =>
    'This list contains another list, and this form cannot show that yet. Move the inner list to the top level.',
  rowRemoved: (count) =>
    count === 0
      ? 'Row removed. No rows remain.'
      : countForm('en', count, {
          one: `Row removed. ${String(count)} row remains.`,
          other: `Row removed. ${String(count)} rows remain.`,
        }),
  rowAtPosition: (position) => `row ${String(position)}`,
  addRow: () => 'Add row',
  removeRow: (name) => `Remove row ${name}`,
  rowRemoveFailed: () => 'The row was not removed.',
  rowAddFailed: () => 'The row was not added.',
  rowRefused: () => 'the form did not accept the change',
  loadingOptions: () => 'Loading options…',
  optionsFailed: () => 'The options did not load.',
  loadMoreOptions: () => 'Load more options',
  rankMoveUp: (label) => `Move ${label} up`,
  rankMoveDown: (label) => `Move ${label} down`,
  rankRemove: (label) => `Remove ${label}`,
  rankMoved: (label, position, total) =>
    `${label} is now at position ${String(position)} of ${String(total)}.`,
  integerStep: (label, direction) =>
    direction === 'increase' ? `Increase ${label}` : `Decrease ${label}`,
  durationUnit: (unit) => DURATION_UNIT_LABELS.en[unit],
  addressLine1: () => 'Line 1',
  addressLine2: () => 'Line 2',
  addressCity: () => 'City',
  addressRegion: () => 'Region / state',
  addressPostalCode: () => 'Postal code',
  addressCountry: () => 'Country',
  coordinateLatitude: () => 'Latitude',
  coordinateLongitude: () => 'Longitude',
  coordinateRange: (low, high) => `Between ${low} and ${high}`,
  coordinateOutOfRange: (member, low, high) =>
    `Enter a ${member.toLowerCase()} between ${low} and ${high}.`,
  coordinateNotDecimal: (member) => `${member}: enter a decimal number, for example -33.8688.`,
  positionCapture: (label) => `Use my location for ${label}`,
  positionRequesting: () => 'Requesting your location…',
  positionIdleHint: () => 'Use your current location, or enter the coordinates below.',
  positionManualHint: () => 'Enter the coordinates below.',
  positionDenied: () => 'Location permission was denied. Enter the coordinates below instead.',
  positionUnavailable: () =>
    'This device cannot provide a location. Enter the coordinates below instead.',
  positionTimedOut: () => 'The location request timed out. Enter the coordinates below instead.',
  positionFailed: () => 'The location could not be read.',
  positionInvalidReading: () =>
    'The device returned a position outside the valid range. Enter the coordinates below instead.',
  buffer: (reason, params) => bufferCopy('en', reason, params),
  emptyOptions: () => 'This field has no options.',
  noMatches: () => 'No options match that search.',
};
