/**
 * `@azx-pbc/axiom-native/copy/en`: the English catalogue, one language and no sibling.
 *
 * A host that already knows its language imports this door rather than the aggregate
 * `@azx-pbc/axiom-native/copy`, so its Metro bundle instantiates one language's sentences and
 * one catalogue engine, not nine. `hostCopy()` returns the aggregate door's own object for this
 * language, so a form that reads both gets one sentence.
 */
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import { createMediaConstraint, sharedFormCopy } from '@azx-pbc/axiom-react/copy/en';
import type { MediaConstraintFormatters } from '@azx-pbc/axiom-react/copy/en';
import { createLocaleHostCopy, projectShippedHostCopy } from './core.js';
import type { HostCopy, LocaleHostCopySpec, OwnedHostCopy } from './core.js';
import { bytesText, draftTimestampText, LATIN_BYTE_UNITS } from './display.js';
import type { DateWords, DisplayWords } from './display.js';
import { mediaTypeNameIn, mediaTypePluralIn } from './media.js';
import type { MediaWords } from './media.js';

export type { BufferParams, ExtraBufferReason, HostCopy, HostCopyLocale } from './core.js';

/** The words English answers a boolean with. */
const YES_NO: { readonly yes: string; readonly no: string } = { yes: 'Yes', no: 'No' };

/** What separates the members of a list in English. */
const LIST_SEPARATOR: string = ', ';

/** The marks English prints between digits, and when it starts grouping. */
const NUMERIC: DisplayWords['numeric'] = { group: ',', decimal: '.', minimumGroupingDigits: 1 };

/** The month names English reads, January first. */
const MONTHS: readonly string[] = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** What English places between a date and the clock that follows it. */
const INSTANT_GLUE: string = ', ';

/** The unit names English reads for a duration. */
const DURATION_FORMS: DisplayWords['durationUnits'] = Object.freeze({
  hours: { one: 'hour', other: 'hours' },
  minutes: { one: 'minute', other: 'minutes' },
  seconds: { one: 'second', other: 'seconds' },
});

/** The noun a list of unspellable records is counted with. */
const ROW_NOUNS: DisplayWords['rowNouns'] = { one: 'row', other: 'rows' };

/** Where English places a currency mark beside the amount. */
const MONEY: DisplayWords['money'] = { side: 'before', gap: '' };

/** The metre symbol beside a coordinate accuracy radius. */
const METRE: string = 'm';

/** The byte-size unit symbols English prints. */
const BYTE_UNITS: DisplayWords['byteUnits'] = LATIN_BYTE_UNITS;

/** How English writes a civil date, and the glue before a clock. */
const DATE: DateWords = {
  kind: 'named',
  months: MONTHS,
  style: 'day-month-year',
  dateTimeGlue: INSTANT_GLUE,
};

/** The media nouns English names a file with. */
const MEDIA_NOUNS: MediaWords['nouns'] = {
  image: 'image',
  audio: 'audio file',
  video: 'video',
  file: 'file',
};

/** The plural of each media noun. */
const MEDIA_PLURALS: MediaWords['plurals'] = {
  image: 'images',
  audio: 'audio files',
  video: 'videos',
  file: 'files',
};

/** What English calls a type this field does not take. */
const UNKNOWN_TYPE: { readonly one: string; readonly many: string } = {
  one: 'a type this field does not take',
  many: 'other file types',
};

/** How English frames a media type in a sentence. */
const MEDIA: MediaWords = {
  nouns: MEDIA_NOUNS,
  plurals: MEDIA_PLURALS,
  unknownType: UNKNOWN_TYPE.one,
  unknownTypes: UNKNOWN_TYPE.many,
  separator: ' or ',
  grammar: { kind: 'english' },
};

/** The English value vocabulary the display port and the media constraint sentence read. */
const DISPLAY: DisplayWords = {
  yes: YES_NO.yes,
  no: YES_NO.no,
  listSeparator: LIST_SEPARATOR,
  numeric: NUMERIC,
  date: DATE,
  durationUnits: DURATION_FORMS,
  rowNouns: ROW_NOUNS,
  money: MONEY,
  metreSymbol: METRE,
  byteUnits: BYTE_UNITS,
};

/** The sentences only this renderer states, in English. */
const OWNED: OwnedHostCopy = {
  optionsNeedDependencies: (labels) =>
    labels.length === 0
      ? 'Complete the required earlier fields to see options.'
      : `Answer ${labels.join(LIST_SEPARATOR)} first to see options.`,
  screenUnavailable: (_screenId) =>
    'This form cannot be submitted yet. One of its checks could not be decided, so try again when the connection returns.',
  positionClear: (label) => `Clear ${label}`,
  searchOptions: (label) => `Search ${label}`,
  stepPrevious: () => 'Previous',
  stepNext: () => 'Next',
  timeFormat: () => 'Use the format HH:MM or HH:MM:SS.',
  instantFormat: () => 'Use the format YYYY-MM-DDTHH:mm:ss.sssZ.',
  cacheLoading: () => 'Opening the cached form…',
  cacheOpenFailed: () => 'This form cannot be opened from the cache.',
  cacheOpenFailedDetail: () =>
    'The saved copy could not be read. Try again, and check for an update if it keeps failing.',
  cacheReopenFailed: () =>
    'The cache could not be reopened. Your answers are still on this screen.',
  cacheOffline: () => 'This form cannot be opened offline.',
  cacheRetry: () => 'Try again',
  cacheSubmit: () => 'Submit',
  cacheSubmitWriteFailed: () =>
    'The cache refused the write. Your answers are still on this screen, so try again.',
  cacheSubmitInvalid: () =>
    'The form could not be submitted. Check the highlighted fields and try again.',
  cacheSavedQueued: () => 'Saved on this device. It will send when you are back online.',
  cacheSavedExisting: () =>
    'This was already saved on this device. It will send when you are back online.',
  cacheDraftTitle: () => 'Resume your saved answers?',
  cacheDraftBody: (updatedAt) =>
    `You have saved answers from ${draftTimestampText(updatedAt, DATE)}. You can resume them or start fresh.`,
  cacheDraftResume: () => 'Resume saved answers',
  cacheDraftDiscard: () => 'Start fresh',
  cacheDraftDiscardFailed: () =>
    'Your saved answers could not be deleted. They are still on this device, so try again.',
  cacheDraftReadFailed: () =>
    'Your saved answers could not be read. Nothing was replaced on this device, so try again.',
  cacheRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_hash':
        return 'The saved form does not match the expected copy. Check for an update and try again.';
      case 'no_record_date':
        return 'This form needs a record date to open offline. Open it with a date set.';
      case 'table_digest_missing':
        return 'A table this form needs cannot be verified on this device. Check for an update and try again.';
      case 'table_digest_mismatch':
        return 'A saved table does not match the form that pins it. Check for an update and try again.';
      case 'table_missing':
        return 'A table this form needs is not saved on this device yet. Check for an update and try again.';
      case 'table_stale':
        return 'A saved table is out of date for this record. Check for an update and try again.';
    }
  },
  cachePublishRefusal: (refusal) => {
    switch (refusal.reason) {
      case 'artifact_digest_mismatch':
        return 'The saved form does not match the expected copy, so it was not installed. Check for an update and try again.';
      case 'artifact_conflict':
        return 'A different copy of this form is already saved on this device. Check for an update and try again.';
      case 'dataset_digest_mismatch':
        return 'A table does not match the form that pins it, so nothing was installed. Check for an update and try again.';
      case 'dataset_conflict':
        return 'A different copy of a table is already saved on this device. Check for an update and try again.';
      case 'dataset_unpinned':
        return 'The update carries a table this form does not use, so nothing was installed. Check for an update and try again.';
    }
  },
};

/**
 * The byte and type tables this catalogue's media constraint sentence is bound to.
 *
 * Every formatter answers in this file's language, which is the only one its sentence states.
 */
const MEDIA_FORMATTERS: MediaConstraintFormatters = {
  formatBytes: (bytes) => bytesText(bytes, NUMERIC, BYTE_UNITS),
  mediaTypeName: (_locale, mediaType) => mediaTypeNameIn(MEDIA, mediaType),
  mediaTypePlural: (_locale, mediaType) => mediaTypePluralIn(MEDIA, mediaType),
  mediaTypeSeparator: () => MEDIA.separator,
};

/** Everything the English catalogue is composed from. */
const SPEC: LocaleHostCopySpec = {
  locale: 'en',
  shared: sharedFormCopy(),
  mediaConstraint: createMediaConstraint(MEDIA_FORMATTERS),
  owned: OWNED,
  display: DISPLAY,
  media: MEDIA,
};

/** The English catalogue, composed once from this file's words. */
const SHIPPED: HostCopy = createLocaleHostCopy(SPEC);

/**
 * The English catalogue, optionally bound to a host display clock.
 *
 * Without a projector this is the module-static singleton; with one it is the cached copy the
 * aggregate door returns for the same projector, so the two spellings are one object.
 */
export function hostCopy(projectTimeslot?: TimeslotClockProjector): HostCopy {
  return projectTimeslot === undefined ? SHIPPED : projectShippedHostCopy(SHIPPED, projectTimeslot);
}
