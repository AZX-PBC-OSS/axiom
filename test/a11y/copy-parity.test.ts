import { describe, expect, it } from 'vitest';
import {
  formatTimeslotClockMinutes,
  renderValueText,
  usesTimeslotHour12,
} from '@azx-pbc/axiom-react';
import {
  COPY_LOCALES,
  createMediaConstraint,
  resolveCopyLocale,
  sharedFormCopy,
  signedTimeText,
} from '@azx-pbc/axiom-react/copy';
import * as copyAr from '@azx-pbc/axiom-react/copy/ar';
import * as copyDe from '@azx-pbc/axiom-react/copy/de';
import * as copyEn from '@azx-pbc/axiom-react/copy/en';
import * as copyEs from '@azx-pbc/axiom-react/copy/es';
import * as copyFr from '@azx-pbc/axiom-react/copy/fr';
import * as copyIt from '@azx-pbc/axiom-react/copy/it';
import * as copyPt from '@azx-pbc/axiom-react/copy/pt';
import * as copyRu from '@azx-pbc/axiom-react/copy/ru';
import * as copyZh from '@azx-pbc/axiom-react/copy/zh';
import type { MediaConstraintFormatters, SharedFormCopy } from '@azx-pbc/axiom-react/copy';
import type { TimeslotClockProjector } from '@azx-pbc/axiom-react';
import type { Primitive, TimeslotValue, WireValue } from '@azx-pbc/axiom-runtime';
import { MEDIA_EXTENSION_TYPES } from '@azx-pbc/axiom-runtime';
import type { OfflineRefusal, PublishRefusal } from '@azx-pbc/axiom-runtime/cache';
import { FORM_COPY_LOCALES, formCopy, scheduleText } from '@azx-pbc/axiom-web';
import * as webCopyAr from '@azx-pbc/axiom-web/copy/ar';
import * as webCopyDe from '@azx-pbc/axiom-web/copy/de';
import * as webCopyEn from '@azx-pbc/axiom-web/copy/en';
import * as webCopyEs from '@azx-pbc/axiom-web/copy/es';
import * as webCopyFr from '@azx-pbc/axiom-web/copy/fr';
import * as webCopyIt from '@azx-pbc/axiom-web/copy/it';
import * as webCopyPt from '@azx-pbc/axiom-web/copy/pt';
import * as webCopyRu from '@azx-pbc/axiom-web/copy/ru';
import * as webCopyZh from '@azx-pbc/axiom-web/copy/zh';
import type { FormCopy } from '@azx-pbc/axiom-web';
import { HOST_COPY_LOCALES, hostCopy } from '@azx-pbc/axiom-native/copy';
import type { HostCopy } from '@azx-pbc/axiom-native/copy';
import { STUDIO_CHROME_LOCALES, studioCopy } from '../../examples/studio/src/copy.js';

/**
 * The copy catalogues that must agree, compared sentence by sentence.
 *
 * Three surfaces render the same form, and a sentence that drifts between them is a bug a
 * translator reads rather than a compile error. This gate names each sentence in every locale:
 *
 * - `@azx-pbc/axiom-web`'s `FormCopy` is the owner. All nine locales must carry every key, at
 *   the same function arity, and no locale may silently reuse the English sentence.
 * - The native example composes `@azx-pbc/axiom-react/copy` into its own catalogue rather than
 *   restating it, so its shared keys must be the shared table's own function references. Its
 *   owned platform sentences are asserted absent from `FormCopy`, so a silent subset cannot hide
 *   behind "it is native".
 * - The Studio reads the preview's words from that same `FormCopy` (object identity, not "the
 *   English happens to match"), and keeps its table chrome in its own catalogue.
 *
 * `INVARIANT_IN_ENGLISH` is the only place a locale may read exactly as English. A symbol, a
 * UTC civil time and the French/Portuguese cognates for latitude are translated by being the
 * same; every other entry must differ, so a copied English string fails rather than passing as a
 * translation.
 */

/** Every sentence `FormCopy` states. A key added to the interface has no case until it is listed. */
const COPY_KEYS = [
  'required',
  'cardinality',
  'mediaConstraint',
  'mediaTypeName',
  'rowCount',
  'invalidValue',
  'unavailableOption',
  'undeterminedOption',
  'invalidSelection',
  'withheldValue',
  'withheldMessage',
  'deferredValue',
  'notEditable',
  'rowKey',
  'unanswered',
  'notAnswered',
  'rowAdded',
  'selectPlaceholder',
  'comboboxHint',
  'emptyOptions',
  'noMatches',
  'deprecatedSuffix',
  'freeformTagsHint',
  'freeformTagsCount',
  'summaryHeading',
  'requiredMarker',
  'signed',
  'captureSignature',
  'captureFailed',
  'signerFailed',
  'signatureUnavailable',
  'attachMedia',
  'removeMedia',
  'mediaFailed',
  'mediaTooLarge',
  'mediaServerRefused',
  'scanBarcode',
  'barcodeScanning',
  'barcodeFailed',
  'formRenderError',
  'sectionToggle',
  'stepsLabel',
  'stepAnnouncement',
  'stepStateCurrent',
  'stepStateComplete',
  'stepStateUnvisited',
  'stepStateBlocked',
  'rowsEmpty',
  'nestedListRefused',
  'rowRemoved',
  'rowHeading',
  'rowAtPosition',
  'addRow',
  'removeRow',
  'rowRemoveFailed',
  'rowAddFailed',
  'writeRefused',
  'rowRefused',
  'loadingOptions',
  'optionsFailed',
  'loadMoreOptions',
  'rankMoveUp',
  'rankMoveDown',
  'rankRemove',
  'rankAdd',
  'rankEmpty',
  'rankAddTo',
  'rankMoved',
  'rankRemoved',
  'quantityAmount',
  'quantityUnit',
  'quantityStep',
  'integerStep',
  'percentageSign',
  'durationUnit',
  'addressLine1',
  'addressLine2',
  'addressCity',
  'addressRegion',
  'addressPostalCode',
  'addressCountry',
  'addressCountryPlaceholder',
  'memberScope',
  'countryName',
  'coordinateLatitude',
  'coordinateLongitude',
  'coordinateRange',
  'coordinateOutOfRange',
  'coordinateNotDecimal',
  'positionCapture',
  'positionRequesting',
  'positionIdleHint',
  'positionManualHint',
  'positionDenied',
  'positionUnavailable',
  'positionTimedOut',
  'positionFailed',
  'positionInvalidReading',
  'positionAccuracyLabel',
  'positionCapturedAtLabel',
  'positionMetres',
  'positionCapturedAt',
  'buffer',
  'display',
] as const satisfies readonly (keyof FormCopy)[];

type CopyKey = (typeof COPY_KEYS)[number];

/** One call per sentence, so the catalogue's words are compared rather than its function names. */
const COPY_CASES = {
  required: (copy) => copy.required('Amount', 'kitchen'),
  cardinality: (copy) => copy.cardinality('Rows', 'minItems', 1, 2) ?? '<none>',
  mediaConstraint: (copy) => copy.mediaConstraint('Photo', 'accept', ['image/png'], 'image/gif'),
  mediaTypeName: (copy) => copy.mediaTypeName('application/x-unknown'),
  rowCount: (copy) => copy.rowCount('Rows', 3, 2, 'names'),
  invalidValue: (copy) => copy.invalidValue('Amount'),
  unavailableOption: (copy) => copy.unavailableOption('Amount'),
  undeterminedOption: (copy) => copy.undeterminedOption('Amount', 'gold', 'unknown'),
  selectPlaceholder: (copy) => copy.selectPlaceholder(),
  comboboxHint: (copy) => copy.comboboxHint(),
  emptyOptions: (copy) => copy.emptyOptions(),
  noMatches: (copy) => copy.noMatches(),
  deprecatedSuffix: (copy) => copy.deprecatedSuffix(),
  freeformTagsHint: (copy) => copy.freeformTagsHint(),
  freeformTagsCount: (copy) => copy.freeformTagsCount(2),
  invalidSelection: (copy) => copy.invalidSelection(),
  withheldValue: (copy) => copy.withheldValue(),
  withheldMessage: (copy) => copy.withheldMessage(),
  deferredValue: (copy) => copy.deferredValue(),
  notEditable: (copy) => copy.notEditable('Amount', 'write_only'),
  rowKey: (copy) => copy.rowKey('Amount', 'kitchen'),
  unanswered: (copy) => copy.unanswered(2),
  notAnswered: (copy) => copy.notAnswered('Amount', 'kitchen'),
  rowAdded: (copy) => copy.rowAdded(2, 3),
  summaryHeading: (copy) => copy.summaryHeading(),
  requiredMarker: (copy) => copy.requiredMarker(),
  signed: (copy) => copy.signed('2026-09-01T09:30', 2),
  captureSignature: (copy) => copy.captureSignature('Amount'),
  captureFailed: (copy) => copy.captureFailed(),
  signerFailed: (copy) => copy.signerFailed(),
  signatureUnavailable: (copy) => copy.signatureUnavailable('Consent'),
  attachMedia: (copy) => copy.attachMedia(),
  removeMedia: (copy) => copy.removeMedia('a.png'),
  mediaFailed: (copy) => copy.mediaFailed(),
  mediaTooLarge: (copy) => copy.mediaTooLarge('12 MB', '5 MB'),
  mediaServerRefused: (copy) => copy.mediaServerRefused(),
  scanBarcode: (copy) => copy.scanBarcode('Amount'),
  barcodeScanning: (copy) => copy.barcodeScanning(),
  barcodeFailed: (copy) => copy.barcodeFailed(),
  formRenderError: (copy) => copy.formRenderError(),
  sectionToggle: (copy) => copy.sectionToggle('Notes', true),
  stepsLabel: (copy) => copy.stepsLabel(),
  stepAnnouncement: (copy) => copy.stepAnnouncement(2, 3, 'Payment'),
  stepStateCurrent: (copy) => copy.stepStateCurrent(),
  stepStateComplete: (copy) => copy.stepStateComplete(),
  stepStateUnvisited: (copy) => copy.stepStateUnvisited(),
  stepStateBlocked: (copy) => copy.stepStateBlocked(2),
  rowsEmpty: (copy) => copy.rowsEmpty(),
  nestedListRefused: (copy) => copy.nestedListRefused(),
  rowRemoved: (copy) => copy.rowRemoved(2),
  rowHeading: (copy) => copy.rowHeading(2, 'kitchen'),
  rowAtPosition: (copy) => copy.rowAtPosition(2),
  addRow: (copy) => copy.addRow(),
  removeRow: (copy) => copy.removeRow('kitchen'),
  rowRemoveFailed: (copy) => copy.rowRemoveFailed(),
  rowAddFailed: (copy) => copy.rowAddFailed(),
  writeRefused: (copy) => copy.writeRefused(),
  rowRefused: (copy) => copy.rowRefused(),
  loadingOptions: (copy) => copy.loadingOptions(),
  optionsFailed: (copy) => copy.optionsFailed(),
  loadMoreOptions: (copy) => copy.loadMoreOptions(),
  rankMoveUp: (copy) => copy.rankMoveUp('Option'),
  rankMoveDown: (copy) => copy.rankMoveDown('Option'),
  rankRemove: (copy) => copy.rankRemove('Option'),
  rankAdd: (copy) => copy.rankAdd(),
  rankEmpty: (copy) => copy.rankEmpty(),
  rankAddTo: (copy) => copy.rankAddTo('Option'),
  rankMoved: (copy) => copy.rankMoved('Option', 2, 3),
  rankRemoved: (copy) => copy.rankRemoved('Option', 2),
  quantityAmount: (copy) => copy.quantityAmount('Area'),
  quantityUnit: (copy) => copy.quantityUnit('Area'),
  quantityStep: (copy) => copy.quantityStep('Area', 'increase'),
  integerStep: (copy) => copy.integerStep('Count', 'decrease'),
  percentageSign: (copy) => copy.percentageSign(),
  durationUnit: (copy) => copy.durationUnit('hours'),
  addressLine1: (copy) => copy.addressLine1(),
  addressLine2: (copy) => copy.addressLine2(),
  addressCity: (copy) => copy.addressCity(),
  addressRegion: (copy) => copy.addressRegion(),
  addressPostalCode: (copy) => copy.addressPostalCode(),
  addressCountry: (copy) => copy.addressCountry(),
  addressCountryPlaceholder: (copy) => copy.addressCountryPlaceholder(),
  memberScope: (copy) => copy.memberScope('Address'),
  countryName: (copy) => copy.countryName('DE'),
  coordinateLatitude: (copy) => copy.coordinateLatitude(),
  coordinateLongitude: (copy) => copy.coordinateLongitude(),
  coordinateRange: (copy) => copy.coordinateRange('1', '2'),
  coordinateOutOfRange: (copy) => copy.coordinateOutOfRange('Latitude', '1', '2'),
  coordinateNotDecimal: (copy) => copy.coordinateNotDecimal('Latitude'),
  positionCapture: (copy) => copy.positionCapture('Site'),
  positionRequesting: (copy) => copy.positionRequesting(),
  positionIdleHint: (copy) => copy.positionIdleHint(),
  positionManualHint: (copy) => copy.positionManualHint(),
  positionDenied: (copy) => copy.positionDenied(),
  positionUnavailable: (copy) => copy.positionUnavailable(),
  positionTimedOut: (copy) => copy.positionTimedOut(),
  positionFailed: (copy) => copy.positionFailed(),
  positionInvalidReading: (copy) => copy.positionInvalidReading(),
  positionAccuracyLabel: (copy) => copy.positionAccuracyLabel(),
  positionCapturedAtLabel: (copy) => copy.positionCapturedAtLabel(),
  positionMetres: (copy) => copy.positionMetres('12'),
  positionCapturedAt: (copy) => copy.positionCapturedAt('2026-09-01T09:30'),
  buffer: (copy) => copy.buffer('buffer.integer.digits', undefined),
  display: (copy) => copy.display([true]) ?? '<no display>',
} satisfies Readonly<Record<CopyKey, (copy: FormCopy) => string>>;

/**
 * The sentences that are translated by being identical to English, and why.
 *
 * Adding a line here is the decision that a locale does not need a different word. It is not the
 * way to make a copied string pass: the gate asserts equality *exactly* for these keys and
 * inequality everywhere else.
 */
const INVARIANT_IN_ENGLISH = {
  es: new Set<CopyKey>(['percentageSign', 'positionCapturedAt', 'positionMetres']),
  pt: new Set<CopyKey>([
    'coordinateLatitude',
    'coordinateLongitude',
    'percentageSign',
    'positionCapturedAt',
    'positionMetres',
  ]),
  fr: new Set<CopyKey>([
    'coordinateLatitude',
    'coordinateLongitude',
    'percentageSign',
    'positionCapturedAt',
    'positionMetres',
  ]),
  ar: new Set<CopyKey>(['positionCapturedAt']),
  de: new Set<CopyKey>(['percentageSign', 'positionMetres']),
  it: new Set<CopyKey>(['percentageSign', 'positionCapturedAt', 'positionMetres']),
  ru: new Set<CopyKey>(['percentageSign']),
  zh: new Set<CopyKey>(['percentageSign']),
} satisfies Readonly<
  Record<Exclude<(typeof FORM_COPY_LOCALES)[number], 'en'>, ReadonlySet<CopyKey>>
>;

/** The sentences this example shares with the reference renderer, and must read identically. */
const NATIVE_SHARED = [
  'required',
  'cardinality',
  'mediaConstraint',
  'rowCount',
  'invalidValue',
  'unavailableOption',
  'emptyOptions',
  'noMatches',
  'undeterminedOption',
  'loadMoreOptions',
  'deferredValue',
  'withheldMessage',
  'notEditable',
  'rowKey',
  'notAnswered',
  'sectionToggle',
  'stepsLabel',
  'stepAnnouncement',
  'stepStateCurrent',
  'stepStateComplete',
  'stepStateUnvisited',
  'stepStateBlocked',
  'rowsEmpty',
  'nestedListRefused',
  'rowAdded',
  'rowRemoved',
  'rowAtPosition',
  'requiredMarker',
  'addRow',
  'removeRow',
  'rowRemoveFailed',
  'rowAddFailed',
  'rowRefused',
  'loadingOptions',
  'optionsFailed',
  'rankMoveUp',
  'rankMoveDown',
  'rankRemove',
  'rankMoved',
  'integerStep',
  'addressLine1',
  'addressLine2',
  'addressCity',
  'addressRegion',
  'addressPostalCode',
  'addressCountry',
  'coordinateLatitude',
  'coordinateLongitude',
  'coordinateRange',
  'coordinateOutOfRange',
  'coordinateNotDecimal',
  'signed',
  'captureSignature',
  'captureFailed',
  'signerFailed',
  'signatureUnavailable',
  'attachMedia',
  'removeMedia',
  'mediaFailed',
  'scanBarcode',
  'barcodeScanning',
  'barcodeFailed',
  'formRenderError',
  'positionCapture',
  'positionRequesting',
  'positionIdleHint',
  'positionManualHint',
  'positionDenied',
  'positionUnavailable',
  'positionTimedOut',
  'positionFailed',
  'positionInvalidReading',
  'durationUnit',
  'buffer',
  'display',
] as const satisfies readonly (keyof HostCopy & CopyKey)[];

/**
 * The sentences the native example owns, asserted absent from `FormCopy` below.
 *
 * `screenUnavailable` states the screen id because this example has no artifact catalogue;
 * `optionsNeedDependencies` prompts for unanswered host-source prerequisite fields; and the
 * cache keys belong to the offline draft cache screen. Each locale's reasons live in
 * `packages/native/src/copy/<locale>.ts`.
 */
const NATIVE_OWNED = [
  'screenUnavailable',
  'optionsNeedDependencies',
  'searchOptions',
  'stepPrevious',
  'stepNext',
  'positionClear',
  'timeFormat',
  'instantFormat',
  // The offline draft cache is this example's own surface: the reference renderer takes the
  // cache's copy from the host that owns the store.
  'cacheLoading',
  'cacheOpenFailed',
  'cacheOpenFailedDetail',
  'cacheReopenFailed',
  'cacheOffline',
  'cacheRetry',
  'cacheSubmit',
  'cacheSubmitWriteFailed',
  'cacheSubmitInvalid',
  'cacheSavedQueued',
  'cacheSavedExisting',
  'cacheDraftTitle',
  'cacheDraftBody',
  'cacheDraftResume',
  'cacheDraftDiscard',
  'cacheDraftDiscardFailed',
  'cacheDraftReadFailed',
  'cacheRefusal',
  'cachePublishRefusal',
] as const satisfies readonly (keyof HostCopy)[];

/** One key of the shared table, which both catalogues must therefore state identically. */
type SharedCopyKey = keyof SharedFormCopy & CopyKey;

/**
 * The shared keys both catalogues must hold by reference, not merely by sentence.
 *
 * Every shared sentence is one module-static function in `@azx-pbc/axiom-react/copy`, composed into
 * each catalogue at module init, so a renderer that restated one would answer a different function
 * for the same words. The two members excluded here are composed per renderer on purpose:
 * `display` reads that renderer's numeric and date tables, and `mediaConstraint` is bound to them.
 */
const SHARED_FORM_KEYS: readonly SharedCopyKey[] = NATIVE_SHARED.filter(
  (key): key is SharedCopyKey => key !== 'display' && key !== 'mediaConstraint',
);

/**
 * The sentences `FormCopy` states and the native example deliberately does not.
 *
 * A key belongs here only when the native renderer paints no surface that would say it, and never
 * as a placeholder for an omission still to be filled: the list is the whole of the difference
 * between the two catalogues, so a case below asserts that nothing in `COPY_KEYS` sits outside
 * `NATIVE_SHARED`, `NATIVE_OWNED` and this table.
 *
 * - A browser dropdown's chrome is a browser's. A device paints offered options as visible chips
 *   (with a search input on `combobox` that uses `searchOptions` and `noMatches`), so it has no
 *   select placeholder, no keyboard combobox hint, no freeform tag entry hint/count, no
 *   deprecated suffix, and no country dropdown to name or expand (`selectPlaceholder`,
 *   `comboboxHint`, `freeformTagsHint`, `freeformTagsCount`, `deprecatedSuffix`,
 *   `addressCountryPlaceholder`, `countryName`).
 * - The error summary states its reasons and no heading (`summaryHeading`), and native paints no
 *   tally line of its own for unanswered fields, held values, refused writes, or a row's heading:
 *   a control shows the value it holds, the summary names each failing field, and a row is named
 *   by `rowAtPosition` (`invalidSelection`, `withheldValue`, `writeRefused`, `unanswered`,
 *   `rowHeading`).
 * - A captured file or coordinate formats its media type, byte sizes, and recorded accuracy or
 *   capture timestamp through the display port rather than separate web summary chrome
 *   (`mediaTypeName`, `mediaTooLarge`, `mediaServerRefused`, `positionAccuracyLabel`,
 *   `positionCapturedAtLabel`, `positionMetres`, `positionCapturedAt`).
 * - A quantity is an amount entry with a unit choice, a slider uses `integerStep`, and a ranking
 *   toggles chips directly and announces moves with `rankMoved`, so the browser's add-to-rank,
 *   empty-rank, rank-removed, quantity stepper, percentage affix, and hidden member-scope
 *   sentences are not said (`rankAdd`, `rankEmpty`, `rankAddTo`, `rankRemoved`, `quantityAmount`,
 *   `quantityUnit`, `quantityStep`, `percentageSign`, `memberScope`).
 */
const NATIVE_OMITS = [
  'mediaTypeName',
  'invalidSelection',
  'withheldValue',
  'unanswered',
  'selectPlaceholder',
  'comboboxHint',
  'deprecatedSuffix',
  'freeformTagsHint',
  'freeformTagsCount',
  'summaryHeading',
  'mediaTooLarge',
  'mediaServerRefused',
  'rowHeading',
  'writeRefused',
  'rankAdd',
  'rankEmpty',
  'rankAddTo',
  'rankRemoved',
  'quantityAmount',
  'quantityUnit',
  'quantityStep',
  'percentageSign',
  'addressCountryPlaceholder',
  'memberScope',
  'countryName',
  'positionAccuracyLabel',
  'positionCapturedAtLabel',
  'positionMetres',
  'positionCapturedAt',
] as const satisfies readonly Exclude<CopyKey, keyof HostCopy>[];

/** A refusal with one reason, so a per-reason sentence can be read without a fixture. */
const OFFLINE_REFUSAL: OfflineRefusal = {
  kind: 'refused',
  reason: 'artifact_hash',
  expected: 'e'.repeat(64),
  actual: 'a'.repeat(64),
};

/** A publication refusal with one reason, so a per-reason sentence can be read. */
const PUBLISH_REFUSAL: PublishRefusal = {
  kind: 'refused',
  reason: 'artifact_digest_mismatch',
  expected: 'e'.repeat(64),
  actual: 'a'.repeat(64),
};

/**
 * Every stable buffer refusal key: the parser's twelve and the web layer's eight.
 *
 * The key is the stable identity a headless layer states, so the catalogue is closed over this
 * list in both directions: a missing sentence is a compile error in the tables, and a table that
 * still falls back to printing the key fails the cases below.
 */
const BUFFER_REASONS = [
  'buffer.decimal.one_point',
  'buffer.decimal.digits',
  'buffer.decimal.fraction_digits',
  'buffer.decimal.not_canonical',
  'buffer.integer.digits',
  'buffer.integer.no_point',
  'buffer.integer.not_safe',
  'buffer.money.not_amount',
  'buffer.money.scale_exceeded',
  'buffer.phone.e164',
  'buffer.date.nonexistent_day',
  'buffer.date.format',
  'buffer.quantity.scale_exceeded',
  'buffer.percentage.digits',
  'buffer.percentage.no_point',
  'buffer.percentage.not_safe',
  'buffer.integer.minimum',
  'buffer.integer.maximum',
  'buffer.integer.range',
  'buffer.integer.step',
] as const;

/** The values the interpolating arms read, so every sentence is stated rather than skipped. */
const BUFFER_PARAMS = {
  scale: 2,
  minimum: 0,
  maximum: 10,
  step: 5,
} as const;

/** One call for every sentence the native example owns rather than shares with the reference. */
const NATIVE_OWNED_CASES = {
  screenUnavailable: (copy) => copy.screenUnavailable('s_verify'),
  optionsNeedDependencies: (copy) => copy.optionsNeedDependencies(['Start date', 'End date']),
  searchOptions: (copy) => copy.searchOptions('State'),
  stepPrevious: (copy) => copy.stepPrevious(),
  stepNext: (copy) => copy.stepNext(),
  positionClear: (copy) => copy.positionClear('Site'),
  timeFormat: (copy) => copy.timeFormat(),
  instantFormat: (copy) => copy.instantFormat(),
  cacheLoading: (copy) => copy.cacheLoading(),
  cacheOpenFailed: (copy) => copy.cacheOpenFailed(),
  cacheOpenFailedDetail: (copy) => copy.cacheOpenFailedDetail(),
  cacheReopenFailed: (copy) => copy.cacheReopenFailed(),
  cacheOffline: (copy) => copy.cacheOffline(),
  cacheRetry: (copy) => copy.cacheRetry(),
  cacheSubmit: (copy) => copy.cacheSubmit(),
  cacheSubmitWriteFailed: (copy) => copy.cacheSubmitWriteFailed(),
  cacheSubmitInvalid: (copy) => copy.cacheSubmitInvalid(),
  cacheSavedQueued: (copy) => copy.cacheSavedQueued(),
  cacheSavedExisting: (copy) => copy.cacheSavedExisting(),
  cacheDraftTitle: (copy) => copy.cacheDraftTitle(),
  cacheDraftBody: (copy) => copy.cacheDraftBody('2026-09-01'),
  cacheDraftResume: (copy) => copy.cacheDraftResume(),
  cacheDraftDiscard: (copy) => copy.cacheDraftDiscard(),
  cacheDraftDiscardFailed: (copy) => copy.cacheDraftDiscardFailed(),
  cacheDraftReadFailed: (copy) => copy.cacheDraftReadFailed(),
  cacheRefusal: (copy) => copy.cacheRefusal(OFFLINE_REFUSAL),
  cachePublishRefusal: (copy) => copy.cachePublishRefusal(PUBLISH_REFUSAL),
} satisfies Readonly<Record<(typeof NATIVE_OWNED)[number], (copy: HostCopy) => string>>;

const COPY_KEY_SET: ReadonlySet<string> = new Set<string>(COPY_KEYS);

describe('the form copy catalogue', () => {
  it('names every sentence the gate compares', () => {
    expect([...COPY_KEYS].sort()).toEqual(Object.keys(formCopy('en')).sort());
  });

  it('carries all nine locales rather than falling back to English', () => {
    const reference = formCopy('en');
    for (const locale of FORM_COPY_LOCALES) {
      const copy = formCopy(locale);
      if (locale !== 'en') {
        expect(copy, `${locale} is the English fallback`).not.toBe(reference);
      }
      expect(Object.keys(copy).sort(), `${locale} keys`).toEqual([...COPY_KEYS].sort());
      const wrongArity = COPY_KEYS.filter((key) => copy[key].length !== reference[key].length);
      expect(wrongArity, `${locale} arity`).toEqual([]);
    }
    expect(formCopy(undefined), 'the default is the English table').toBe(reference);
    expect(formCopy('ja'), 'an unshipped locale falls back to English').toBe(reference);
    expect(formCopy('es-MX'), 'a regional tag reads its base locale').toBe(formCopy('es'));
  });

  it('names the field in every localized scan action on both renderers', () => {
    for (const locale of FORM_COPY_LOCALES) {
      expect(formCopy(locale).scanBarcode('Serial number'), locale).toContain('Serial number');
      expect(hostCopy(locale).scanBarcode('Serial number'), locale).toContain('Serial number');
    }
  });

  it('translated every sentence, and reuses English only where the invariants say so', () => {
    const reference = formCopy('en');
    for (const locale of FORM_COPY_LOCALES) {
      if (locale === 'en') continue;
      const copy = formCopy(locale);
      const invariants = INVARIANT_IN_ENGLISH[locale];
      for (const key of COPY_KEYS) {
        const english = COPY_CASES[key](reference);
        const translated = COPY_CASES[key](copy);
        const allowed = invariants.has(key);
        expect(
          translated === english,
          allowed
            ? `${locale}:${key} was declared identical to English but now reads ${JSON.stringify(translated)}; update the invariant list`
            : `${locale}:${key} is the English sentence ${JSON.stringify(english)}`,
        ).toBe(allowed);
      }
    }
  });
});

describe('every buffer refusal in every locale', () => {
  it.each(
    FORM_COPY_LOCALES.flatMap((locale) =>
      BUFFER_REASONS.map((reason) => [locale, reason] as const),
    ),
  )('%s:%s states a sentence rather than printing the key', (locale, reason) => {
    const sentence = formCopy(locale).buffer(reason, BUFFER_PARAMS);
    expect(sentence).not.toBe('');
    expect(sentence).not.toContain(reason);
    if (locale !== 'en') {
      expect(sentence, `${locale}:${reason} is the English sentence`).not.toBe(
        formCopy('en').buffer(reason, BUFFER_PARAMS),
      );
    }
  });

  it.each(
    FORM_COPY_LOCALES.flatMap((locale) =>
      BUFFER_REASONS.map((reason) => [locale, reason] as const),
    ),
  )('the native table matches the reference at %s:%s', (locale, reason) => {
    expect(hostCopy(locale).buffer(reason, BUFFER_PARAMS)).toBe(
      formCopy(locale).buffer(reason, BUFFER_PARAMS),
    );
  });
});

/**
 * The other arm of every sentence that reads an optional argument.
 *
 * `COPY_CASES` reads each sentence once, which leaves the arms a second argument selects unread: a
 * named row, the other cardinality bound, each withholding an access can state, a count of zero,
 * an absent limit, the other stepping direction, a money with no mark and where each locale puts
 * it. A catalogue that answered English on one of those arms, or printed `undefined` where an
 * argument is absent, would pass a gate that only ever called the first arm. Each variant is
 * therefore called in all nine locales and compared with English sentence for sentence.
 */
interface VariantCase {
  /** The key this variant reads, named so the invariant lists below apply to its parent. */
  readonly key: CopyKey;
  /** Which arm of the sentence, so a failure names it rather than a tuple index. */
  readonly arm: string;
  readonly render: (copy: FormCopy) => string;
  /** Whether the sentence restates its own argument, which no locale translates. */
  readonly echoes?: true;
  /**
   * The locales whose spelling of this value is English's spelling.
   *
   * A money in Chinese writes the mark before the grouped amount with no gap, exactly as English
   * does, and a latitude and longitude pair uses the comma both catalogues separate a list with.
   * The list is per arm because the parent key is translated even when one value family is not.
   */
  readonly englishIn?: readonly (typeof FORM_COPY_LOCALES)[number][];
}

/** Whether one variant's sentence is the English sentence by contract in one locale. */
function isInvariantIn(variant: VariantCase, locale: (typeof FORM_COPY_LOCALES)[number]): boolean {
  if (variant.echoes === true) return true;
  if (variant.englishIn !== undefined) return variant.englishIn.includes(locale);
  return locale === 'en' ? false : INVARIANT_IN_ENGLISH[locale].has(variant.key);
}

const VARIANT_CASES = [
  { key: 'required', arm: 'no row', render: (copy) => copy.required('Amount') },
  {
    key: 'required',
    arm: 'a name that looks generated',
    render: (copy) => copy.required('Amount', 'row_1'),
  },
  {
    key: 'cardinality',
    arm: 'maxItems',
    render: (copy) => copy.cardinality('Rows', 'maxItems', 3, 2) ?? '<none>',
  },
  {
    key: 'cardinality',
    arm: 'one entry on either side of the bound',
    render: (copy) => copy.cardinality('Rows', 'maxItems', 1, 1) ?? '<none>',
  },
  {
    key: 'mediaConstraint',
    arm: 'minimum bytes',
    render: (copy) => copy.mediaConstraint('Photo', 'minBytes', 5_000, 2_000),
  },
  {
    key: 'mediaConstraint',
    arm: 'maximum megabytes',
    render: (copy) => copy.mediaConstraint('Photo', 'maxBytes', 5_000_000, 12_000_000),
  },
  {
    key: 'rowCount',
    arm: 'a ceiling reason',
    render: (copy) => copy.rowCount('Rows', 3, 4, 'names', 'ceiling', 4),
  },
  {
    key: 'rowCount',
    arm: 'a ceiling reason with no ceiling stated',
    render: (copy) => copy.rowCount('Rows', 3, 4, 'names', 'ceiling'),
  },
  {
    key: 'rowCount',
    arm: 'an integer reason',
    render: (copy) => copy.rowCount('Rows', 3, 2, 'names', 'integer'),
  },
  { key: 'notEditable', arm: 'masked', render: (copy) => copy.notEditable('Amount', 'masked') },
  { key: 'notEditable', arm: 'hidden', render: (copy) => copy.notEditable('Amount', 'hidden') },
  {
    key: 'notEditable',
    arm: 'read_only',
    render: (copy) => copy.notEditable('Amount', 'read_only'),
  },
  {
    key: 'notEditable',
    arm: 'read_write',
    render: (copy) => copy.notEditable('Amount', 'read_write'),
  },
  { key: 'notAnswered', arm: 'no row', render: (copy) => copy.notAnswered('Amount') },
  {
    key: 'notAnswered',
    arm: 'a name that looks generated',
    render: (copy) => copy.notAnswered('Amount', 'row_1'),
  },
  {
    key: 'notAnswered',
    arm: 'a named row',
    render: (copy) => copy.notAnswered('Amount', 'kitchen'),
  },
  {
    key: 'rowKey',
    arm: 'no display name',
    render: (copy) => copy.rowKey('Amount'),
  },
  {
    key: 'rowKey',
    arm: 'a name that looks generated',
    render: (copy) => copy.rowKey('Amount', 'row_1'),
  },
  {
    key: 'signed',
    arm: 'a time with no covered count',
    render: (copy) => copy.signed('2026-09-01T09:30', undefined),
  },
  { key: 'signed', arm: 'a count with no time', render: (copy) => copy.signed(undefined, 2) },
  { key: 'signed', arm: 'neither', render: (copy) => copy.signed(undefined, undefined) },
  {
    key: 'signed',
    arm: 'an instant the sentence cannot read',
    render: (copy) => copy.signed('not-an-instant', 2),
  },
  {
    key: 'mediaServerRefused',
    arm: 'a refused file',
    render: (copy) => copy.mediaServerRefused(),
  },
  { key: 'rowRemoved', arm: 'no rows remain', render: (copy) => copy.rowRemoved(0) },
  {
    key: 'rowHeading',
    arm: 'a row with no key',
    render: (copy) => copy.rowHeading(2, ''),
  },
  {
    key: 'sectionToggle',
    arm: 'an untitled section, collapsed',
    render: (copy) => copy.sectionToggle(undefined, false),
  },
  {
    key: 'sectionToggle',
    arm: 'a titled section, collapsed',
    render: (copy) => copy.sectionToggle('Notes', false),
  },
  {
    key: 'sectionToggle',
    arm: 'an untitled section, expanded',
    render: (copy) => copy.sectionToggle(undefined, true),
  },
  {
    key: 'rankRemoved',
    arm: 'nothing remains',
    render: (copy) => copy.rankRemoved('Option', 0),
  },
  {
    key: 'rowCount',
    arm: 'one row expected and one present',
    render: (copy) => copy.rowCount('Rows', 1, 1, 'names'),
  },
  {
    key: 'mediaConstraint',
    arm: 'a bound stated in bytes',
    render: (copy) => copy.mediaConstraint('Photo', 'maxBytes', 500, 120),
  },
  {
    key: 'positionFailed',
    arm: 'a failed reading',
    render: (copy) => copy.positionFailed(),
  },
  {
    key: 'positionCapturedAt',
    arm: 'a value that is not an instant',
    render: (copy) => copy.positionCapturedAt('not-an-instant'),
    echoes: true,
  },
  {
    key: 'countryName',
    arm: 'a well-formed code the table does not carry',
    render: (copy) => copy.countryName('ZZ'),
    echoes: true,
  },
  {
    key: 'countryName',
    arm: 'a code of the wrong shape',
    render: (copy) => copy.countryName('de'),
    echoes: true,
  },
  {
    key: 'undeterminedOption',
    arm: 'a deferred availability',
    render: (copy) => copy.undeterminedOption('Amount', 'gold', 'deferred'),
  },
  {
    key: 'quantityStep',
    arm: 'decrease',
    render: (copy) => copy.quantityStep('Area', 'decrease'),
  },
  {
    key: 'integerStep',
    arm: 'increase',
    render: (copy) => copy.integerStep('Count', 'increase'),
  },
  {
    key: 'durationUnit',
    arm: 'minutes',
    render: (copy) => copy.durationUnit('minutes'),
    englishIn: ['fr'],
  },
  {
    key: 'durationUnit',
    arm: 'seconds',
    render: (copy) => copy.durationUnit('seconds'),
  },
  {
    key: 'positionMetres',
    arm: 'a fractional accuracy radius',
    render: (copy) => copy.positionMetres('12.5'),
    // Arabic and Chinese localize the metre symbol (`م`, `米`); the five comma-decimal Latin
    // locales and Russian localize the decimal separator (`12,5`).
    englishIn: [],
  },
  {
    key: 'display',
    arm: 'a money with no fraction',
    render: (copy) => copy.display({ minor: '1234', currency: 'AUD', scale: 0 }) ?? '<none>',
    englishIn: ['zh'],
  },
  {
    key: 'display',
    arm: 'a money whose currency has no mark',
    render: (copy) => copy.display({ minor: '123400', currency: 'XYZ', scale: 2 }) ?? '<none>',
    englishIn: ['zh'],
  },
  {
    key: 'display',
    arm: 'a negative money with no fraction',
    render: (copy) => copy.display({ minor: '-400', currency: 'JPY', scale: 0 }) ?? '<none>',
    englishIn: ['zh'],
  },
  {
    key: 'display',
    arm: 'an address with both optional members',
    render: (copy) =>
      copy.display({
        line1: '12 Main St',
        line2: 'Apt 4',
        city: 'Austin',
        region: 'TX',
        postalCode: '78701',
        country: 'US',
      }) ?? '<none>',
  },
  {
    key: 'display',
    arm: 'an address with neither optional member',
    render: (copy) =>
      copy.display({ line1: '12 Main St', city: 'Austin', postalCode: '78701', country: 'US' }) ??
      '<none>',
  },
  {
    key: 'display',
    arm: 'an address with no postal code',
    render: (copy) =>
      copy.display({ line1: '12 Main St', city: 'Austin', country: 'US' }) ?? '<none>',
  },
  {
    key: 'display',
    arm: 'a half-shaped address',
    render: (copy) => copy.display({ line1: '12 Main St' }) ?? '<none>',
    echoes: true,
  },
  {
    key: 'display',
    arm: 'a coordinate with an accuracy radius',
    render: (copy) =>
      copy.display({ latitude: '51.5', longitude: '-0.12', accuracy: '5' }) ?? '<none>',
    englishIn: ['es', 'pt', 'fr', 'de', 'it'],
  },
  {
    key: 'display',
    arm: 'a coordinate with no accuracy radius',
    render: (copy) => copy.display({ latitude: '51.5', longitude: '-0.12' }) ?? '<none>',
    // With no radius the pair is the separator and nothing else, and Russian separates with the
    // same comma; its metre symbol is the only word the radius arm adds.
    englishIn: ['es', 'pt', 'fr', 'de', 'it', 'ru'],
  },
  {
    key: 'display',
    arm: 'a civil date',
    render: (copy) => copy.display('2026-09-01') ?? '<none>',
  },
  {
    key: 'display',
    arm: 'a UTC instant',
    render: (copy) => copy.display('2026-03-04T09:30:00.000Z') ?? '<none>',
  },
  {
    key: 'display',
    arm: 'a decimal amount',
    render: (copy) => copy.display('1234.5') ?? '<none>',
    englishIn: ['ar', 'zh'],
  },
  {
    key: 'display',
    arm: 'a measured quantity',
    render: (copy) => copy.display({ value: '1234.5', unit: 'sqm' }) ?? '<none>',
    englishIn: ['ar', 'zh'],
  },
  {
    key: 'display',
    arm: 'a decided duration',
    render: (copy) => copy.display({ amount: 90, unit: 'minutes' }) ?? '<none>',
    englishIn: ['fr'],
  },
  { key: 'display', arm: 'a boolean', render: (copy) => copy.display(true) ?? '<none>' },
  {
    key: 'display',
    arm: 'a list holding a withheld entry',
    render: (copy) => copy.display([true, null]) ?? '<none>',
  },
  {
    key: 'display',
    arm: 'a record the port has no spelling for',
    render: (copy) => copy.display({}) ?? '<none>',
    echoes: true,
  },
] as const satisfies readonly VariantCase[];

describe('every arm of a sentence, in every locale', () => {
  it.each(VARIANT_CASES.map((variant) => [variant.key, variant.arm, variant] as const))(
    '%s (%s) states a sentence in every locale',
    (_key, _arm, variant) => {
      const english = variant.render(formCopy('en'));
      expect(english, `${variant.key}:${variant.arm} states nothing in English`).not.toBe('');
      for (const locale of FORM_COPY_LOCALES) {
        const sentence = variant.render(formCopy(locale));
        const where = `${locale}:${variant.key} (${variant.arm})`;
        expect(sentence, `${where} states nothing`).not.toBe('');
        expect(sentence, `${where} prints a missing argument`).not.toMatch(/undefined|\[object/iu);
        if (locale === 'en') continue;
        const allowed = isInvariantIn(variant, locale);
        expect(
          sentence === english,
          allowed
            ? `${where} was declared identical to English but now reads ${JSON.stringify(sentence)}`
            : `${where} is the English sentence ${JSON.stringify(english)}`,
        ).toBe(allowed);
      }
    },
  );

  it.each([
    'buffer.money.scale_exceeded',
    'buffer.quantity.scale_exceeded',
    'buffer.integer.minimum',
    'buffer.integer.maximum',
    'buffer.integer.range',
    'buffer.integer.step',
  ] as const)('%s states the number the reason omits rather than a placeholder', (reason) => {
    for (const locale of FORM_COPY_LOCALES) {
      const sentence = formCopy(locale).buffer(reason, undefined);
      expect(sentence, `${locale}:${reason}`).not.toMatch(/undefined/iu);
      expect(sentence, `${locale}:${reason}`).not.toBe('');
    }
  });
});

describe('a two-value native list', () => {
  it('joins an Arabic list with the Arabic comma, as the reference does', () => {
    expect(hostCopy('ar').display([true, false])).toBe('نعم، لا');
    expect(hostCopy('ar').display([true, false])).toBe(formCopy('ar').display([true, false]));
  });
});

/**
 * The counts whose categories English does not have.
 *
 * The one case per key reads the count at two, where Arabic falls back to `other` if its `two`
 * arm is missing and Russian falls back likewise if its `few` arm is. These cases read zero and
 * two as whole sentences in the two languages that select them, so a missing arm is a failure
 * rather than a sentence that happens to contain the right number.
 */
const COUNT_CASES = {
  unanswered: (copy, count) => copy.unanswered(count),
  freeformTagsCount: (copy, count) => copy.freeformTagsCount(count),
  rowRemoved: (copy, count) => copy.rowRemoved(count),
  rankRemoved: (copy, count) => copy.rankRemoved('A', count),
  signed: (copy, count) => copy.signed(undefined, count),
  cardinality: (copy, count) => copy.cardinality('Rows', 'minItems', count, count),
  cardinalityMaxItems: (copy, count) => copy.cardinality('Rows', 'maxItems', count, count),
} satisfies Readonly<Record<string, (copy: FormCopy, count: number) => string | undefined>>;

describe('the zero and two arms of a count', () => {
  it.each([
    ['ar', 'unanswered', 0, '0 عناصر لم تُجب بعد.'],
    ['ar', 'unanswered', 2, 'عنصران لم يُجبا بعد.'],
    ['ru', 'unanswered', 0, 'Без ответа: 0 пунктов.'],
    ['ru', 'unanswered', 2, 'Без ответа: 2 пункта.'],
    ['ar', 'freeformTagsCount', 0, '0 إدخالات.'],
    ['ar', 'freeformTagsCount', 2, 'إدخالان.'],
    ['ru', 'freeformTagsCount', 0, '0 элементов.'],
    ['ru', 'freeformTagsCount', 2, '2 элемента.'],
    ['ar', 'rowRemoved', 0, 'تمت إزالة الصف. لم تبقَ صفوف.'],
    ['ar', 'rowRemoved', 2, 'تمت إزالة الصف. بقي صفان.'],
    ['ru', 'rowRemoved', 0, 'Строка удалена. Список пуст.'],
    ['ru', 'rowRemoved', 2, 'Строка удалена. Осталось 2 строки.'],
    ['ar', 'rankRemoved', 0, 'تمت إزالة A. لم تبقَ خيارات.'],
    ['ar', 'rankRemoved', 2, 'تمت إزالة A. بقي خياران.'],
    ['ru', 'rankRemoved', 0, 'Удалено: A. Список пуст.'],
    ['ru', 'rankRemoved', 2, 'Удалено: A. Осталось 2 варианта.'],
    ['ar', 'signed', 0, 'موقّع · 0 حقول مغطاة'],
    ['ar', 'signed', 2, 'موقّع · حقلان مغطيان'],
    ['ru', 'signed', 0, 'Подписано · охвачено 0 полей'],
    ['ru', 'signed', 2, 'Подписано · охвачено 2 поля'],
    ['ar', 'cardinality', 2, 'Rows يحتاج إلى صفين على الأقل. فيه صفين.'],
    ['ar', 'cardinalityMaxItems', 2, 'Rows يسمح بـ صفين كحد أقصى. فيه صفين.'],
    ['ar', 'cardinalityMaxItems', 3, 'Rows يسمح بـ 3 صفوف كحد أقصى. فيه 3 صفوف.'],
    ['ar', 'cardinalityMaxItems', 11, 'Rows يسمح بـ 11 صفًا كحد أقصى. فيه 11 صفًا.'],
    ['ru', 'cardinality', 2, 'Rows: нужно не меньше 2 строк. Сейчас в записи 2 строки.'],
  ] as const)('%s:%s(%i) selects the arm, not the fallback', (locale, key, count, sentence) => {
    expect(COUNT_CASES[key](formCopy(locale), count)).toBe(sentence);
  });

  it.each(FORM_COPY_LOCALES)(
    '%s states nothing for a minimum of zero, because it cannot fail',
    (locale) => {
      expect(formCopy(locale).cardinality('Rows', 'minItems', 0, 0)).toBeUndefined();
    },
  );
});

describe('the row noun in the display port', () => {
  const rows = (count: number): readonly Record<string, string>[] =>
    Array.from({ length: count }, () => ({ label: 'attic' }));

  it.each([
    ['en', 'row', 'rows'],
    ['es', 'fila', 'filas'],
    ['pt', 'linha', 'linhas'],
    ['fr', 'ligne', 'lignes'],
    ['ar', 'صف', 'صفوف'],
    ['de', 'Zeile', 'Zeilen'],
    ['it', 'riga', 'righe'],
    ['ru', 'строка', 'строк'],
    ['zh', '行', '行'],
  ] as const)('%s selects the CLDR singular and plural nouns', (locale, one, five) => {
    const copy = formCopy(locale);
    expect(copy.display(rows(1))).toBe(`1 ${one}`);
    expect(copy.display(rows(5))).toBe(`5 ${five}`);
  });

  it('uses the Russian few form for two rows', () => {
    expect(formCopy('ru').display(rows(2))).toBe('2 строки');
  });
});

/** The formatters one renderer hands the shared media constraint sentence. */
const MEDIA_FORMATTERS: MediaConstraintFormatters = {
  formatBytes: (bytes, locale) => `${locale}:${String(bytes)}B`,
  mediaTypeName: (locale, mediaType) => `${locale}:file:${mediaType}`,
  mediaTypePlural: (locale, mediaType) => `${locale}:files:${mediaType}`,
  mediaTypeSeparator: () => ' / ',
};

/** Each per-locale door beside the language it states, in the manifest's order. */
const LOCALE_COPY_DOORS = [
  ['en', copyEn],
  ['es', copyEs],
  ['pt', copyPt],
  ['fr', copyFr],
  ['ar', copyAr],
  ['de', copyDe],
  ['it', copyIt],
  ['ru', copyRu],
  ['zh', copyZh],
] as const;

/** The numeric date order each language owns, independent of the aggregate dispatch. */
const SIGNED_TIME_BY_LOCALE = {
  en: '02/09/2026 11:00 UTC',
  es: '02/09/2026 11:00 UTC',
  pt: '02/09/2026 11:00 UTC',
  fr: '02/09/2026 11:00 UTC',
  ar: '02/09/2026 11:00 UTC',
  de: '02.09.2026 11:00 UTC',
  it: '02/09/2026 11:00 UTC',
  ru: '02.09.2026 11:00 UTC',
  zh: '2026/09/02 11:00 UTC',
} as const;

describe('the shared copy door', () => {
  it('carries the same locales, in the same order, as both catalogues', () => {
    expect([...COPY_LOCALES]).toEqual([...FORM_COPY_LOCALES]);
    expect([...COPY_LOCALES]).toEqual([...HOST_COPY_LOCALES]);
  });

  it('states exactly the shared sentences the two catalogues hold in common', () => {
    // The door's table is the authority both catalogues compose from: a member it adds or drops is
    // a sentence stated twice, or stated nowhere, until this claim is restated with it.
    for (const locale of FORM_COPY_LOCALES) {
      expect(Object.keys(sharedFormCopy(locale)).sort(), locale).toEqual(
        [...SHARED_FORM_KEYS].sort(),
      );
    }
  });

  it('is the one table both catalogues read for every shared sentence', () => {
    for (const locale of FORM_COPY_LOCALES) {
      const shared = sharedFormCopy(locale);
      const reference = formCopy(locale);
      const native = hostCopy(locale);
      expect(Object.isFrozen(shared), `${locale}: frozen`).toBe(true);
      for (const key of SHARED_FORM_KEYS) {
        expect(reference[key], `${locale}:FormCopy:${key}`).toBe(shared[key]);
        expect(native[key], `${locale}:HostCopy:${key}`).toBe(shared[key]);
      }
    }
  });

  it('resolves a host tag once, so both catalogues pick the same locale for it', () => {
    for (const tag of ['PT', 'es_MX', '  fr  ', 'zh-Hant', 'ja', '', 'es-MX-x-private']) {
      const resolved = resolveCopyLocale(tag);
      expect(formCopy(tag), `web:${tag}`).toBe(formCopy(resolved));
      expect(hostCopy(tag), `native:${tag}`).toBe(hostCopy(resolved));
    }
  });

  it('binds every media constraint input to the caller’s formatters', () => {
    const constraint = createMediaConstraint('en', MEDIA_FORMATTERS);

    expect(constraint('Upload', 'accept', ['image/png', 'image/jpeg'], 'application/zip')).toBe(
      'Upload takes en:files:image/png / en:files:image/jpeg. The file is en:file:application/zip.',
    );
    expect(constraint('Upload', 'minBytes', 100, 50)).toBe(
      'Upload is en:50B; the minimum is en:100B.',
    );
    expect(constraint('Upload', 'maxBytes', 100, 150)).toBe(
      'Upload is en:150B; the limit is en:100B.',
    );
  });
});

describe('the per-locale copy doors', () => {
  it.each(LOCALE_COPY_DOORS)(
    '%s states the aggregate door’s own table and mechanics',
    (locale, door) => {
      expect(door.sharedFormCopy(), locale).toBe(sharedFormCopy(locale));
      const signed = door.signedTimeText('2026-09-02T11:00:00Z');
      expect(signed, `${locale} uses its own date order`).toBe(SIGNED_TIME_BY_LOCALE[locale]);
      expect(signed, locale).toBe(signedTimeText('2026-09-02T11:00:00Z', locale));
      for (const [member, limit, value] of [
        ['accept', ['image/png', 'image/jpeg'], 'application/zip'],
        ['minBytes', 5_000, 2_500],
        ['maxBytes', 5_000_000, 12_500_000],
      ] as const) {
        const sentence = door.createMediaConstraint(MEDIA_FORMATTERS)(
          'Photo',
          member,
          limit,
          value,
        );
        expect(sentence, `${locale}:${member} binds its own locale`).toContain(`${locale}:`);
        expect(sentence, `${locale}:${member}`).toBe(
          createMediaConstraint(locale, MEDIA_FORMATTERS)('Photo', member, limit, value),
        );
      }
    },
  );
});

/** Each web locale door beside the language it states, in the manifest's order. */
const WEB_LOCALE_COPY_DOORS = [
  ['en', webCopyEn],
  ['es', webCopyEs],
  ['pt', webCopyPt],
  ['fr', webCopyFr],
  ['ar', webCopyAr],
  ['de', webCopyDe],
  ['it', webCopyIt],
  ['ru', webCopyRu],
  ['zh', webCopyZh],
] as const;

describe('the web per-locale copy doors', () => {
  it.each(WEB_LOCALE_COPY_DOORS)(
    '%s answers the aggregate door’s own catalogue',
    (locale, door) => {
      const copy: FormCopy = door.formCopy();
      expect(copy, locale).toBe(formCopy(locale));
      // The door is address-complete: a single language still names its own countries.
      expect(copy.countryName('DE'), `${locale} names a region`).not.toBe('DE');
      expect(door.countryNames['DE'], `${locale} publishes its table`).toBe(copy.countryName('DE'));
    },
  );

  it('projects every door through one cache, so a projector yields the aggregate’s object', () => {
    const projector: TimeslotClockProjector = () => ({
      localDate: '2026-09-02',
      startMinutes: 540,
      endMinutes: 600,
      zoneLabel: 'CEST',
    });
    for (const [locale, door] of WEB_LOCALE_COPY_DOORS) {
      const projected = door.formCopy(projector);
      expect(projected, locale).toBe(formCopy(locale, projector));
      expect(projected, `${locale} is not the unprojected singleton`).not.toBe(door.formCopy());
    }
  });

  it('composes a catalogue without a region table, or with the host’s', () => {
    for (const [locale, door] of WEB_LOCALE_COPY_DOORS) {
      expect(door.createFormCopy().countryName('DE'), `${locale} falls back`).toBe('DE');
      expect(
        door.createFormCopy({ countryNames: { DE: `host:${locale}` } }).countryName('DE'),
        `${locale} uses the host table`,
      ).toBe(`host:${locale}`);
    }
  });
});

describe('the native example copy', () => {
  it('carries the same locales, in the same order, as the reference catalogue', () => {
    expect([...HOST_COPY_LOCALES]).toEqual([...FORM_COPY_LOCALES]);
  });

  it('declares exactly the shared sentences plus its own', () => {
    const declared = [...NATIVE_SHARED, ...NATIVE_OWNED].sort();
    const english = hostCopy('en');
    for (const locale of FORM_COPY_LOCALES) {
      const native = hostCopy(locale);
      if (locale !== 'en') {
        expect(native, `${locale} is the English fallback`).not.toBe(english);
      }
      expect(Object.keys(native).sort(), `${locale} keys`).toEqual(declared);
    }
    for (const key of NATIVE_OWNED) {
      expect(COPY_KEY_SET.has(key), `${key} belongs in FormCopy, not only native`).toBe(false);
    }
  });

  it('accounts for every sentence in the reference catalogue exactly once', () => {
    const lists = [
      ['NATIVE_SHARED', NATIVE_SHARED],
      ['NATIVE_OWNED', NATIVE_OWNED],
      ['NATIVE_OMITS', NATIVE_OMITS],
    ] as const satisfies readonly (readonly [string, readonly string[]])[];
    const seen = new Set<string>();
    const statedTwice: string[] = [];
    for (const [name, keys] of lists) {
      for (const key of keys) {
        if (seen.has(key)) statedTwice.push(`${name}:${key}`);
        seen.add(key);
      }
    }
    // Two lists stating one key state two different facts about it: a sentence shared with the
    // reference and omitted from this example cannot both be true.
    expect(statedTwice, 'stated in more than one list').toEqual([]);
    expect(
      [...COPY_KEYS].filter((key) => !seen.has(key)),
      'a key the native example silently drops',
    ).toEqual([]);
    // The omission list is a claim about the table, so it is read against it: a key that is
    // omitted and declared would be a sentence this example paints in English.
    const english = hostCopy('en');
    expect(
      NATIVE_OMITS.filter((key) => key in english),
      'declared omitted and declared in the native table',
    ).toEqual([]);
  });

  it('matches the reference arity and sentence for every shared key', () => {
    for (const locale of FORM_COPY_LOCALES) {
      const reference = formCopy(locale);
      const native = hostCopy(locale);
      // Native's table overlays its own functions on the reference. Only the shared keys are
      // called through the cases below, so this view exists to reuse the one case table
      // without casting the catalogue to a type it does not satisfy.
      const mixed: FormCopy = { ...reference, ...native };
      for (const key of NATIVE_SHARED) {
        expect(native[key].length, `${locale}:${key} arity`).toBe(reference[key].length);
        expect(COPY_CASES[key](mixed), `${locale}:${key}`).toBe(COPY_CASES[key](reference));
      }
      // The shared case reads hours; the other two units are separate cells in every table.
      for (const unit of ['hours', 'minutes', 'seconds'] as const) {
        expect(native.durationUnit(unit), `${locale}:durationUnit:${unit}`).toBe(
          reference.durationUnit(unit),
        );
      }
      // Byte-size media constraints (bytes, kilobytes, and fractional megabytes) and localized
      // display formatting must agree across web and native in every shipped locale.
      expect(native.mediaConstraint('Photo', 'maxBytes', 500, 120), `${locale}:mediaBytes`).toBe(
        reference.mediaConstraint('Photo', 'maxBytes', 500, 120),
      );
      expect(
        native.mediaConstraint('Photo', 'minBytes', 5_000, 2_500),
        `${locale}:mediaKilobytes`,
      ).toBe(reference.mediaConstraint('Photo', 'minBytes', 5_000, 2_500));
      expect(
        native.mediaConstraint('Photo', 'maxBytes', 5_000_000, 12_500_000),
        `${locale}:mediaMegabytes`,
      ).toBe(reference.mediaConstraint('Photo', 'maxBytes', 5_000_000, 12_500_000));
      expect(native.requiredMarker(), `${locale}:requiredMarker`).toBe(reference.requiredMarker());
      expect(native.display('1234.5', 'decimal'), `${locale}:display:decimal`).toBe(
        reference.display('1234.5', 'decimal'),
      );
      expect(native.display('2026', 'string'), `${locale}:display:string`).toBeUndefined();
      expect(native.display({ value: '1234.5', unit: 'sqm' }), `${locale}:display:quantity`).toBe(
        reference.display({ value: '1234.5', unit: 'sqm' }),
      );
      expect(native.display({ amount: 90, unit: 'minutes' }), `${locale}:display:duration`).toBe(
        reference.display({ amount: 90, unit: 'minutes' }),
      );
      expect(native.display('2026-09-01'), `${locale}:display:date`).toBe(
        reference.display('2026-09-01'),
      );
      expect(native.display('2026-03-04T09:30:00.000Z'), `${locale}:display:instant`).toBe(
        reference.display('2026-03-04T09:30:00.000Z'),
      );
    }
  });

  it('translates its shared and platform sentences in all nine locales', () => {
    const reference = formCopy('en');
    for (const locale of FORM_COPY_LOCALES) {
      if (locale === 'en') continue;
      const native = hostCopy(locale);
      const mixed: FormCopy = { ...reference, ...native };
      const invariants = INVARIANT_IN_ENGLISH[locale];
      for (const key of NATIVE_SHARED) {
        const allowed = invariants.has(key);
        expect(COPY_CASES[key](mixed) === COPY_CASES[key](reference), `${locale}:${key}`).toBe(
          allowed,
        );
      }
      expect(
        native.screenUnavailable('s_verify'),
        `${locale}:screenUnavailable is the English sentence`,
      ).not.toBe(hostCopy('en').screenUnavailable('s_verify'));
    }
  });

  it('translates every sentence it owns, including the cached-screen frame', () => {
    const english = hostCopy('en');
    for (const locale of FORM_COPY_LOCALES) {
      if (locale === 'en') continue;
      const native = hostCopy(locale);
      for (const key of NATIVE_OWNED) {
        expect(
          NATIVE_OWNED_CASES[key](native),
          `${locale}:${key} is the English sentence`,
        ).not.toBe(NATIVE_OWNED_CASES[key](english));
      }
    }
  });
});

describe('display parity across all primitives and all nine locales', () => {
  interface PrimitiveMatrixCase {
    readonly name: string;
    readonly value: WireValue;
    readonly primitive: Primitive;
    readonly itemPrimitive?: Primitive;
    /** When true, web expands ISO alpha-2 country names while native keeps the ISO code. */
    readonly addressCountryDiff?: true;
  }

  const PRIMITIVE_MATRIX: readonly PrimitiveMatrixCase[] = [
    { name: 'string', value: '2026', primitive: 'string' },
    { name: 'decimal', value: '1234.5', primitive: 'decimal' },
    {
      name: 'money (USD)',
      value: { minor: '123450', currency: 'USD', scale: 2 },
      primitive: 'money',
    },
    {
      name: 'money (EUR negative)',
      value: { minor: '-400', currency: 'EUR', scale: 2 },
      primitive: 'money',
    },
    {
      name: 'money (unmapped code)',
      value: { minor: '123400', currency: 'XYZ', scale: 2 },
      primitive: 'money',
    },
    { name: 'quantity', value: { value: '1234.5', unit: 'sqm' }, primitive: 'quantity' },
    { name: 'duration (singular)', value: { amount: 1, unit: 'hours' }, primitive: 'duration' },
    { name: 'duration (dual/few)', value: { amount: 2, unit: 'minutes' }, primitive: 'duration' },
    {
      name: 'address (ISO code)',
      value: {
        line1: '12 Main St',
        line2: 'Apt 4',
        city: 'Austin',
        region: 'TX',
        postalCode: '78701',
        country: 'US',
      },
      primitive: 'address',
      addressCountryDiff: true,
    },
    {
      name: 'address (unmapped code)',
      value: { line1: '12 Main St', city: 'Austin', postalCode: '78701', country: 'ZZ' },
      primitive: 'address',
    },
    {
      name: 'coordinate (with accuracy)',
      value: { latitude: '51.5', longitude: '-0.12', accuracy: '12.5' },
      primitive: 'coordinate',
    },
    {
      name: 'coordinate (without accuracy)',
      value: { latitude: '51.5', longitude: '-0.12' },
      primitive: 'coordinate',
    },
    { name: 'date', value: '2026-09-01', primitive: 'date' },
    { name: 'instant', value: '2026-03-04T09:30:00.000Z', primitive: 'instant' },
    {
      name: 'media_ref',
      value: {
        id: 'm_photo_1',
        name: 'site.jpg',
        mime: 'image/jpeg',
        byteSize: 2048,
        sha256: 'a'.repeat(64),
        tags: [],
        status: 'CAPTURED',
      },
      primitive: 'media_ref',
    },
    {
      name: 'signature_ref',
      value: {
        id: 'sig_parity_1',
        mediaRefId: 'm_sig_1',
        signerRole: 'RESPONDENT',
        signedAt: '2026-09-01T09:30:00.000Z',
        schemaVersion: 1,
        coveredTargets: [{ fieldId: 'f_a' }, { fieldId: 'f_b' }],
        dataHash: 'c'.repeat(64),
        status: 'SIGNED',
      },
      primitive: 'signature_ref',
    },
    {
      name: 'string[]',
      value: ['2.5', '2026'],
      primitive: 'array',
      itemPrimitive: 'string',
    },
    {
      name: 'decimal[]',
      value: ['1234', '1234.5'],
      primitive: 'array',
      itemPrimitive: 'decimal',
    },
    {
      name: 'money[]',
      value: [
        { minor: '123450', currency: 'USD', scale: 2 },
        { minor: '5000', currency: 'EUR', scale: 2 },
      ],
      primitive: 'array',
      itemPrimitive: 'money',
    },
    {
      name: 'quantity[]',
      value: [
        { value: '1234.5', unit: 'sqm' },
        { value: '50', unit: 'kg' },
      ],
      primitive: 'array',
      itemPrimitive: 'quantity',
    },
    {
      name: 'duration[]',
      value: [
        { amount: 1, unit: 'hours' },
        { amount: 30, unit: 'minutes' },
      ],
      primitive: 'array',
      itemPrimitive: 'duration',
    },
    {
      name: 'media_ref[]',
      value: [
        {
          id: 'm_photo_1',
          name: 'site.jpg',
          mime: 'image/jpeg',
          byteSize: 2048,
          sha256: 'a'.repeat(64),
          tags: [],
          status: 'CAPTURED',
        },
        {
          id: 'm_photo_2',
          mime: 'application/pdf',
          byteSize: 4096,
          sha256: 'b'.repeat(64),
          tags: [],
          status: 'CAPTURED',
        },
      ],
      primitive: 'array',
      itemPrimitive: 'media_ref',
    },
    {
      name: 'records[] (1 row)',
      value: [{ label: 'attic' }],
      primitive: 'array',
    },
    {
      name: 'records[] (2 rows)',
      value: [{ label: 'attic' }, { label: 'cellar' }],
      primitive: 'array',
    },
    {
      name: 'records[] (5 rows)',
      value: Array.from({ length: 5 }, (_, index) => ({ label: `room_${String(index)}` })),
      primitive: 'array',
    },
  ];

  it.each(
    FORM_COPY_LOCALES.flatMap((locale) =>
      PRIMITIVE_MATRIX.map((entry) => [locale, entry.name, entry] as const),
    ),
  )(
    '%s:%s matches between web and native without empty or bare-separator artifacts',
    (locale, _name, entry) => {
      const webText = renderValueText(
        entry.value,
        formCopy(locale).display,
        entry.primitive,
        entry.itemPrimitive,
      );
      const nativeText = renderValueText(
        entry.value,
        hostCopy(locale).display,
        entry.primitive,
        entry.itemPrimitive,
      );

      expect(webText, `${locale}:${entry.name} web blank`).not.toBe('');
      expect(nativeText, `${locale}:${entry.name} native blank`).not.toBe('');
      expect(nativeText, `${locale}:${entry.name} bare separator`).not.toMatch(
        /^[,\u060C\u3001\s]+$/u,
      );
      expect(nativeText, `${locale}:${entry.name} undecided dash`).not.toBe('—');

      if (entry.addressCountryDiff === true) {
        // Native keeps the ISO code to stay within mobile bundle budget, while matching web's
        // postal ordering and locale list separator.
        expect(nativeText).toContain('12 Main St');
        expect(nativeText).toContain('Apt 4');
        expect(nativeText).toContain('Austin');
        expect(nativeText).toContain('78701');
        expect(nativeText).toContain('US');
        const webPrefix = webText.slice(0, webText.lastIndexOf('78701') + '78701'.length);
        expect(nativeText.startsWith(webPrefix)).toBe(true);
      } else {
        expect(nativeText, `${locale}:${entry.name}`).toBe(webText);
      }
    },
  );

  it('preserves string[] decimals while formatting decimal[] items in de and fr across web and native', () => {
    for (const locale of ['de', 'fr'] as const) {
      expect(renderValueText(['2.5', '1234'], formCopy(locale).display, 'array', 'string')).toBe(
        '2.5, 1234',
      );
      expect(renderValueText(['2.5', '1234'], hostCopy(locale).display, 'array', 'string')).toBe(
        '2.5, 1234',
      );
    }
    expect(renderValueText(['1234', '1234.5'], formCopy('de').display, 'array', 'decimal')).toBe(
      '1.234, 1.234,5',
    );
    expect(renderValueText(['1234', '1234.5'], hostCopy('de').display, 'array', 'decimal')).toBe(
      '1.234, 1.234,5',
    );
  });

  it('formats money[], quantity[], duration[], and media_ref[] element values rather than row counts in all nine locales', () => {
    const moneyItems: WireValue = [
      { minor: '1200', currency: 'USD', scale: 2 },
      { minor: '2500', currency: 'EUR', scale: 2 },
    ];
    const quantityItems: WireValue = [
      { value: '12', unit: 'sqm' },
      { value: '30', unit: 'kg' },
    ];
    const durationItems: WireValue = [
      { amount: 1, unit: 'hours' },
      { amount: 30, unit: 'minutes' },
    ];
    const mediaItems: WireValue = [
      {
        id: 'm_photo_1',
        name: 'site.jpg',
        mime: 'image/jpeg',
        byteSize: 2048,
        sha256: 'a'.repeat(64),
        tags: [],
        status: 'CAPTURED',
      },
      {
        id: 'm_photo_2',
        mime: 'application/pdf',
        byteSize: 4096,
        sha256: 'b'.repeat(64),
        tags: [],
        status: 'CAPTURED',
      },
    ];
    const recordRows: WireValue = [{ label: 'attic' }, { label: 'cellar' }];

    for (const locale of FORM_COPY_LOCALES) {
      const web = formCopy(locale).display;
      const native = hostCopy(locale).display;
      const twoRows = renderValueText(recordRows, web, 'array', 'record');
      expect(renderValueText(recordRows, native, 'array', 'record'), `${locale}:records[]`).toBe(
        twoRows,
      );
      expect(web(recordRows), `${locale}:records[] untyped`).toBe(twoRows);
      expect(native(recordRows), `${locale}:records[] untyped native`).toBe(twoRows);

      for (const [label, items, itemPrimitive] of [
        ['money[]', moneyItems, 'money'],
        ['quantity[]', quantityItems, 'quantity'],
        ['duration[]', durationItems, 'duration'],
        ['media_ref[]', mediaItems, 'media_ref'],
      ] as const) {
        const webTyped = renderValueText(items, web, 'array', itemPrimitive);
        const nativeTyped = renderValueText(items, native, 'array', itemPrimitive);
        expect(webTyped, `${locale}:${label} misformatted as row count`).not.toBe(twoRows);
        expect(nativeTyped, `${locale}:${label} parity`).toBe(webTyped);
        // Untyped display calls also format element values rather than falling back to row count.
        const webUntyped = renderValueText(items, web);
        const nativeUntyped = renderValueText(items, native);
        expect(webUntyped, `${locale}:${label} untyped misformatted as row count`).not.toBe(
          twoRows,
        );
        expect(nativeUntyped, `${locale}:${label} untyped parity`).toBe(webUntyped);
      }

      const mediaSummary = renderValueText(mediaItems, web, 'array', 'media_ref');
      expect(mediaSummary).toContain('site.jpg');
      expect(mediaSummary).toContain('PDF');
      expect(mediaSummary).not.toContain('m_photo_2');
      expect(renderValueText(quantityItems, web, 'array', 'quantity')).toContain('sqm');
      expect(renderValueText(quantityItems, web, 'array', 'quantity')).toContain('kg');
    }
  });

  it('summarizes declared record[] with duration-overlapping keys as row counts, and states a timeslot window the reference renderer leaves as wire text', () => {
    const overlappingRows: WireValue = [
      { amount: 2, unit: 'hours', note: 'work' },
      { amount: 3, unit: 'minutes', note: 'prep' },
    ];
    const plainTwoRows: WireValue = [{ label: 'a' }, { label: 'b' }];
    const plainOneRow: WireValue = [{ label: 'a' }];
    const singleTimeslot: WireValue = [
      {
        slotId: 'slot-1',
        localDate: '2026-09-09',
        start: '2026-09-09T09:00:00.000Z',
        end: '2026-09-09T10:00:00.000Z',
      },
    ];
    const twoTimeslots: WireValue = [
      ...singleTimeslot,
      {
        slotId: 'slot-2',
        localDate: '2026-09-10',
        start: '2026-09-10T14:00:00.000Z',
        end: '2026-09-10T15:00:00.000Z',
      },
    ];

    for (const locale of FORM_COPY_LOCALES) {
      const web = formCopy(locale).display;
      const native = hostCopy(locale).display;
      const expectedTwoRows = renderValueText(plainTwoRows, web, 'array', 'record');
      const expectedOneRow = renderValueText(plainOneRow, web, 'array', 'record');

      // Declared record[] must summarize as localized row count even when fields overlap duration keys.
      const webOverlapping = renderValueText(overlappingRows, web, 'array', 'record');
      const nativeOverlapping = renderValueText(overlappingRows, native, 'array', 'record');
      expect(webOverlapping, `${locale}:overlapping record[] web`).toBe(expectedTwoRows);
      expect(nativeOverlapping, `${locale}:overlapping record[] native`).toBe(expectedTwoRows);

      // A browser hands a timeslot to its schedule picker and leaves `display` without a window
      // arm, so its text is the wire's ISO pair. A device paints the option's own label instead,
      // and a host that offers none gets the clean fallback below rather than that ISO pair.
      expect(renderValueText(singleTimeslot, web), `${locale}:web timeslot`).toContain(
        '2026-09-09T09:00:00.000Z',
      );

      const dayText = formCopy(locale).display('2026-09-09') ?? '';
      const secondDayText = formCopy(locale).display('2026-09-10') ?? '';
      const expectedFirstRange = `${formatTimeslotClockMinutes(540, locale)}–${formatTimeslotClockMinutes(600, locale)} UTC`;
      const expectedSecondRange = `${formatTimeslotClockMinutes(840, locale)}–${formatTimeslotClockMinutes(900, locale)} UTC`;
      const nativeOneSlot = renderValueText(singleTimeslot, native);
      expect(nativeOneSlot, `${locale}:timeslot[1] is a row count`).not.toBe(expectedOneRow);
      expect(nativeOneSlot, `${locale}:timeslot[1] states no service day`).toContain(dayText);
      expect(nativeOneSlot, `${locale}:timeslot[1] states no window`).toContain(expectedFirstRange);
      expect(nativeOneSlot, `${locale}:timeslot[1] prints the wire window`).not.toMatch(
        /\d{4}-\d{2}-\d{2}T/u,
      );
      // The declared item primitive must not change the answer: a timeslot is a timeslot whether
      // the caller knows the array's item type or not.
      expect(renderValueText(singleTimeslot, native, 'array', 'timeslot')).toBe(nativeOneSlot);

      const nativeTwoSlots = renderValueText(twoTimeslots, native);
      expect(nativeTwoSlots, `${locale}:timeslot[2] is a row count`).not.toBe(expectedTwoRows);
      expect(nativeTwoSlots, `${locale}:timeslot[2] first day`).toContain(dayText);
      expect(nativeTwoSlots, `${locale}:timeslot[2] second day`).toContain(secondDayText);
      expect(nativeTwoSlots, `${locale}:timeslot[2] second window`).toContain(expectedSecondRange);
    }
  });

  it('paints identical projected and UTC-fallback timeslot strings on Web and Native across all nine locales', () => {
    const slot: TimeslotValue = {
      slotId: 'slot_parity',
      localDate: '2026-09-01',
      start: '2026-09-01T09:00:00.000Z',
      end: '2026-09-01T10:30:00.000Z',
    };
    const projectedClock: TimeslotClockProjector = () => ({
      localDate: '2026-09-01',
      startMinutes: 1260,
      endMinutes: 1380,
      zoneLabel: 'EDT',
    });
    const utcFallback: TimeslotClockProjector = () => undefined;

    for (const locale of FORM_COPY_LOCALES) {
      const webProjected = formCopy(locale, projectedClock).display(slot, 'timeslot');
      const nativeProjected = hostCopy(locale, projectedClock).display(slot, 'timeslot');
      expect(nativeProjected, `${locale}:projected timeslot parity`).toBe(webProjected);

      const webUtc = formCopy(locale, utcFallback).display(slot, 'timeslot');
      const nativeUtc = hostCopy(locale, utcFallback).display(slot, 'timeslot');
      expect(nativeUtc, `${locale}:UTC fallback timeslot parity`).toBe(webUtc);
    }

    // Explicitly pin the 12-hour (`en`, `ar`) vs 24-hour (`de`, `es`, `fr`) conventions.
    expect(hostCopy('en', utcFallback).display(slot, 'timeslot')).toBe(
      '1 September 2026, 9:00 AM–10:30 AM UTC',
    );
    expect(hostCopy('ar', utcFallback).display(slot, 'timeslot')).toBe(
      '1 سبتمبر 2026، 9:00 ص–10:30 ص UTC',
    );
    expect(hostCopy('de', utcFallback).display(slot, 'timeslot')).toBe(
      '1. September 2026, 09:00–10:30 UTC',
    );
    expect(hostCopy('en', projectedClock).display(slot, 'timeslot')).toBe(
      '1 September 2026, 9:00 PM–11:00 PM EDT',
    );
  });

  it('paints identical projected and UTC-fallback sub-minute timeslots (seconds and milliseconds) across all nine locales', () => {
    const slotWithSeconds: TimeslotValue = {
      slotId: 'slot_seconds',
      localDate: '2026-09-01',
      start: '2026-09-01T21:00:30.000Z',
      end: '2026-09-01T23:00:00.000Z',
    };
    const slotWithMillis: TimeslotValue = {
      slotId: 'slot_millis',
      localDate: '2026-09-01',
      start: '2026-09-01T21:00:30.250Z',
      end: '2026-09-01T23:00:00.005Z',
    };
    const slotWithMillisOnly: TimeslotValue = {
      slotId: 'slot_millis_only',
      localDate: '2026-09-01',
      start: '2026-09-01T21:00:00.500Z',
      end: '2026-09-01T23:00:00.000Z',
    };
    const projectedClock: TimeslotClockProjector = () => ({
      localDate: '2026-09-01',
      startMinutes: 1260,
      endMinutes: 1380,
      zoneLabel: 'EDT',
    });
    const utcFallback: TimeslotClockProjector = () => undefined;

    for (const locale of FORM_COPY_LOCALES) {
      for (const slot of [slotWithSeconds, slotWithMillis, slotWithMillisOnly]) {
        expect(
          hostCopy(locale, projectedClock).display(slot, 'timeslot'),
          `${locale}:${slot.slotId}:projected`,
        ).toBe(formCopy(locale, projectedClock).display(slot, 'timeslot'));

        expect(
          hostCopy(locale, utcFallback).display(slot, 'timeslot'),
          `${locale}:${slot.slotId}:utcFallback`,
        ).toBe(formCopy(locale, utcFallback).display(slot, 'timeslot'));
      }

      if (usesTimeslotHour12(locale)) {
        const text = scheduleText(locale);
        expect(formatTimeslotClockMinutes(0, locale), `${locale}:am period`).toBe(
          `12:00 ${text.am}`,
        );
        expect(formatTimeslotClockMinutes(720, locale), `${locale}:pm period`).toBe(
          `12:00 ${text.pm}`,
        );
      }
    }

    expect(hostCopy('en', projectedClock).display(slotWithSeconds, 'timeslot')).toBe(
      '1 September 2026, 9:00:30 PM–11:00:00 PM EDT',
    );
    expect(hostCopy('ar', projectedClock).display(slotWithSeconds, 'timeslot')).toBe(
      '1 سبتمبر 2026، 9:00:30 م–11:00:00 م EDT',
    );
    expect(hostCopy('de', projectedClock).display(slotWithSeconds, 'timeslot')).toBe(
      '1. September 2026, 21:00:30–23:00:00 EDT',
    );
    expect(hostCopy('en', projectedClock).display(slotWithMillis, 'timeslot')).toBe(
      '1 September 2026, 9:00:30.250 PM–11:00:00.005 PM EDT',
    );
    expect(hostCopy('ar', projectedClock).display(slotWithMillis, 'timeslot')).toBe(
      '1 سبتمبر 2026، 9:00:30.250 م–11:00:00.005 م EDT',
    );
    expect(hostCopy('de', projectedClock).display(slotWithMillis, 'timeslot')).toBe(
      '1. September 2026, 21:00:30.250–23:00:00.005 EDT',
    );
    expect(hostCopy('en', projectedClock).display(slotWithMillisOnly, 'timeslot')).toBe(
      '1 September 2026, 9:00:00.500 PM–11:00:00 PM EDT',
    );
  });
});

describe('the studio copy', () => {
  it('reads the preview sentences from the one form catalogue', () => {
    for (const locale of FORM_COPY_LOCALES) {
      expect(studioCopy(locale).form, `${locale} reads its own form catalogue`).toBe(
        formCopy(locale),
      );
    }
    expect(studioCopy('de').form).toBe(formCopy('de'));
  });

  it('carries the four chrome languages its fixtures declare', () => {
    // The fixture-to-chrome equality is asserted in the studio's own lane
    // (`examples/studio/src/__tests__/studio-copy-source.test.ts`), where the fixtures are part
    // of the project. This gate states the set, so a fifth language cannot appear here by
    // accident, and proves each carried language is translated rather than copied.
    expect([...STUDIO_CHROME_LOCALES]).toEqual(['en', 'es', 'pt', 'fr']);
    for (const locale of STUDIO_CHROME_LOCALES) {
      if (locale === 'en') continue;
      expect(studioCopy(locale).title, `${locale} chrome is English`).not.toBe(
        studioCopy('en').title,
      );
    }
  });

  it('states the chrome gap rather than hiding it', () => {
    // The preview's form catalogue carries Arabic; the studio's chrome does not. Adding a fixture
    // in a new language fails the case above until the chrome is translated, and adding a locale
    // to FormCopy fails here until this boundary is restated.
    const withoutChrome = FORM_COPY_LOCALES.filter(
      (locale) => !STUDIO_CHROME_LOCALES.some((known) => known === locale),
    );
    expect(withoutChrome).toEqual(['ar', 'de', 'it', 'ru', 'zh']);
  });

  it('keeps its own words out of the shared catalogue', () => {
    const formKeys = COPY_KEY_SET;
    const leaked = Object.keys(studioCopy('en')).filter((key) => formKeys.has(key));
    expect(leaked).toEqual([]);
    // The table's row announcement is the studio's; the renderer's says "Row …".
    expect(studioCopy('en').preview.rowAdded(2, 3)).toContain('in the table');
  });

  it('reads every form failure from the shared catalogue and owns only the screen sentence', () => {
    const errorKeys = Object.keys(studioCopy('en').errors);
    expect(errorKeys).toEqual(['screenUnavailable']);
    for (const key of errorKeys) {
      expect(COPY_KEY_SET.has(key), `${key} belongs in FormCopy, not the studio`).toBe(false);
    }
    for (const locale of STUDIO_CHROME_LOCALES) {
      if (locale === 'en') continue;
      expect(studioCopy(locale).errors.screenUnavailable('s_verify'), `${locale} screen`).not.toBe(
        studioCopy('en').errors.screenUnavailable('s_verify'),
      );
    }
  });
});

/**
 * The audio extensions a phone or a field recorder produces, and the media type each denotes.
 *
 * A capture field states one of these as an extension, a host reports the media type, and both
 * surfaces must name it as a noun phrase. A type the table does not carry reads as the generic
 * "a type this field does not take", which is how a missing entry hides rather than crashes.
 */
describe('every declared media extension names its type', () => {
  // The runtime's extension map is the authority an `accept` list is written against, so the
  // invariant is stated over the map itself rather than a hand-copied list: an extension the
  // compiler admits but these catalogues cannot name formats its constraint sentence as refusal
  // copy, which is the defect `.xml` shipped as.
  it.each([...MEDIA_EXTENSION_TYPES])(
    '%s (%s) states a noun phrase in every locale, web and native',
    (extension, mime) => {
      for (const locale of FORM_COPY_LOCALES) {
        const copy = formCopy(locale);
        const fallback = copy.mediaTypeName('application/x-unknown');
        const named = copy.mediaTypeName(mime);
        expect(named, `${locale}:${mime} falls back to the unknown type`).not.toBe(fallback);
        expect(named, `${locale}:${mime} leaks the wire spelling`).not.toContain('/');
        expect(named, `${locale}:${mime} leaks the extension`).not.toContain(extension);
        // The native table has no standalone type-name key; its constraint sentence names the
        // value through the same mirror, so sentence equality carries the parity.
        expect(
          hostCopy(locale).mediaConstraint('Recording', 'accept', [extension], mime),
          `${locale}:${extension} native sentence`,
        ).toBe(copy.mediaConstraint('Recording', 'accept', [extension], mime));
      }
    },
  );
});

const AUDIO_MEDIA = [
  ['.aac', 'audio/aac'],
  ['.flac', 'audio/flac'],
  ['.m4a', 'audio/mp4'],
  ['.ogg', 'audio/ogg'],
  ['.opus', 'audio/opus'],
] as const;

describe('the audio media type labels', () => {
  it.each(AUDIO_MEDIA)(
    '%s states a noun phrase in every locale rather than its wire spelling',
    (extension, mime) => {
      for (const locale of FORM_COPY_LOCALES) {
        const copy = formCopy(locale);
        const fallback = copy.mediaTypeName('application/x-unknown');
        const named = copy.mediaTypeName(extension);
        expect(named, `${locale}:${extension} falls back to the unknown type`).not.toBe(fallback);
        expect(named, `${locale}:${extension} leaks the wire spelling`).not.toContain('/');
        expect(copy.mediaTypeName(mime), `${locale}:${mime}`).toBe(named);
        expect(
          hostCopy(locale).mediaConstraint('Recording', 'accept', [extension], mime),
          `${locale}:${extension} native`,
        ).toBe(copy.mediaConstraint('Recording', 'accept', [extension], mime));
      }
    },
  );

  it('names audio/aac and audio/opus in all nine locales rather than the unknown-type phrase', () => {
    for (const locale of FORM_COPY_LOCALES) {
      const copy = formCopy(locale);
      const fallback = copy.mediaTypeName('application/x-unknown');
      for (const mime of ['audio/aac', 'audio/opus'] as const) {
        expect(copy.mediaTypeName(mime), `${locale}:${mime}`).not.toBe(fallback);
        expect(
          hostCopy(locale).mediaConstraint('Recording', 'accept', [mime], mime),
          `${locale}:${mime} native`,
        ).toBe(copy.mediaConstraint('Recording', 'accept', [mime], mime));
      }
    }
  });

  it.each(FORM_COPY_LOCALES)(
    '%s states an accepted audio extension and the captured type as words',
    (locale) => {
      const sentence = formCopy(locale).mediaConstraint(
        'Recording',
        'accept',
        ['.m4a', '.opus'],
        'audio/aac',
      );
      expect(sentence).not.toContain('.m4a');
      expect(sentence).not.toContain('audio/aac');
      expect(
        hostCopy(locale).mediaConstraint('Recording', 'accept', ['.m4a', '.opus'], 'audio/aac'),
        `${locale}:native`,
      ).toBe(sentence);
    },
  );
});
