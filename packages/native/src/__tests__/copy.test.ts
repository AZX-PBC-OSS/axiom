import { describe, expect, it } from 'vitest';
import type { BufferRefusalReason } from '@azx-pbc/axiom-react';
import type { FieldAccess } from '@azx-pbc/axiom-runtime';
import type { OfflineRefusal, PublishRefusal } from '@azx-pbc/axiom-runtime/cache';
import { HOST_COPY_LOCALES, hostCopy } from '@azx-pbc/axiom-native/copy';
import type { ExtraBufferReason } from '@azx-pbc/axiom-native/copy';
import { columnStyle, controlA11yProps, toNativeProps } from '@azx-pbc/axiom-native/projection';

const ALL_BUFFER_REASONS: readonly (BufferRefusalReason | ExtraBufferReason)[] = [
  'buffer.decimal.one_point',
  'buffer.decimal.digits',
  'buffer.decimal.fraction_digits',
  'buffer.decimal.not_canonical',
  'buffer.integer.digits',
  'buffer.integer.no_point',
  'buffer.integer.not_safe',
  'buffer.money.not_amount',
  'buffer.money.scale_exceeded',
  'buffer.quantity.scale_exceeded',
  'buffer.percentage.digits',
  'buffer.percentage.no_point',
  'buffer.percentage.not_safe',
  'buffer.integer.minimum',
  'buffer.integer.maximum',
  'buffer.integer.range',
  'buffer.integer.step',
  'buffer.phone.e164',
  'buffer.date.nonexistent_day',
  'buffer.date.format',
];

const ALL_ACCESS: readonly FieldAccess[] = [
  'masked',
  'hidden',
  'write_only',
  'read_only',
  'read_write',
];

const ALL_OFFLINE_REFUSALS: readonly OfflineRefusal[] = [
  { kind: 'refused', reason: 'artifact_hash', expected: 'a', actual: 'b' },
  { kind: 'refused', reason: 'no_record_date', tables: ['t_rates'] },
  {
    kind: 'refused',
    reason: 'table_digest_missing',
    tables: [{ tableId: 't_rates', tableVersion: 1 }],
  },
  {
    kind: 'refused',
    reason: 'table_digest_mismatch',
    tables: [{ tableId: 't_rates', tableVersion: 1, expected: 'a', actual: 'b' }],
  },
  { kind: 'refused', reason: 'table_missing', missing: [], stale: [] },
  { kind: 'refused', reason: 'table_stale', missing: [], stale: [] },
];

const ALL_PUBLISH_REFUSALS: readonly PublishRefusal[] = [
  { kind: 'refused', reason: 'artifact_digest_mismatch', expected: 'a', actual: 'b' },
  {
    kind: 'refused',
    reason: 'artifact_conflict',
    artifactId: 'a',
    artifactVersion: 1,
    held: 'x',
    offered: 'y',
  },
  {
    kind: 'refused',
    reason: 'dataset_digest_mismatch',
    tables: [{ tableId: 't_rates', tableVersion: 1, expected: 'a', actual: 'b' }],
  },
  {
    kind: 'refused',
    reason: 'dataset_conflict',
    tables: [{ tableId: 't_rates', tableVersion: 1, expected: 'a', actual: 'b' }],
  },
  {
    kind: 'refused',
    reason: 'dataset_unpinned',
    tables: [{ tableId: 't_rates', tableVersion: 1 }],
  },
];

describe('the shipped nine-locale native host copy catalogue', () => {
  it.each(HOST_COPY_LOCALES)('produces non-empty sentences for every branch in %s', (locale) => {
    const copy = hostCopy(locale);

    expect(copy.required('Amount').length).toBeGreaterThan(0);
    expect(copy.required('Amount', 'Row 1').length).toBeGreaterThan(0);

    // Cardinality across zero, singular, dual, few, many, and plural counts.
    expect(copy.cardinality('Items', 'minItems', 0, 0)).toBeUndefined();
    for (const count of [0, 1, 2, 3, 5, 11, 21]) {
      expect(
        copy.cardinality('Items', 'minItems', count, count === 0 ? 1 : count)?.length,
      ).toBeGreaterThan(0);
      expect(
        copy.cardinality('Items', 'maxItems', count, count === 0 ? 1 : count)?.length,
      ).toBeGreaterThan(0);
    }

    // Media constraints across accept (extensions, known MIME nouns, unknown MIME, scalar), minBytes, and maxBytes.
    expect(
      copy.mediaConstraint(
        'Photo',
        'accept',
        ['.jpg', 'image/png', 'audio/mpeg', 'video/mp4', 'application/pdf', 'application/x-custom'],
        'image/avif',
      ).length,
    ).toBeGreaterThan(0);
    expect(
      copy.mediaConstraint('Photo', 'accept', ['image/jpeg'], 'application/octet-stream').length,
    ).toBeGreaterThan(0);
    expect(copy.mediaConstraint('Photo', 'accept', 100, 'audio/wav').length).toBeGreaterThan(0);
    // Every audio extension a capture field states names its media type rather than echoing the
    // extension, and a type spelled as a word reads as a word in all nine locales.
    for (const entry of ['.aac', '.flac', '.m4a', '.ogg', '.opus', 'audio/aac', 'audio/opus']) {
      const sentence = copy.mediaConstraint('Recording', 'accept', [entry], 'audio/mp4');
      expect(sentence, `${locale}:${entry}`).not.toContain(entry);
    }
    expect(copy.mediaConstraint('Photo', 'minBytes', 512, 128).length).toBeGreaterThan(0);
    expect(copy.mediaConstraint('Photo', 'minBytes', 2_500, 1_000).length).toBeGreaterThan(0);
    expect(copy.mediaConstraint('Photo', 'maxBytes', 5_000_000, 12_500_000).length).toBeGreaterThan(
      0,
    );
    expect(copy.mediaConstraint('Photo', 'maxBytes', ['5 MB'], '12 MB').length).toBeGreaterThan(0);

    // Row count across expected/actual, ceiling (with & without explicit ceiling), integer, and negative.
    for (const n of [0, 1, 2, 3, 5, 11, 21]) {
      expect(copy.rowCount('Lines', n, n, 'Count').length).toBeGreaterThan(0);
    }
    expect(copy.rowCount('Lines', 5, 6, 'Count', 'ceiling', 10).length).toBeGreaterThan(0);
    expect(copy.rowCount('Lines', 5, 6, 'Count', 'ceiling').length).toBeGreaterThan(0);
    expect(copy.rowCount('Lines', 5, 6, 'Count', 'integer').length).toBeGreaterThan(0);
    expect(copy.rowCount('Lines', 5, 6, 'Count', 'negative').length).toBeGreaterThan(0);

    expect(copy.invalidValue('Plan').length).toBeGreaterThan(0);
    expect(copy.unavailableOption('Plan').length).toBeGreaterThan(0);
    expect(copy.emptyOptions().length).toBeGreaterThan(0);
    expect(copy.optionsNeedDependencies([]).length).toBeGreaterThan(0);
    expect(copy.optionsNeedDependencies(['State', 'County']).length).toBeGreaterThan(0);
    expect(copy.undeterminedOption('Plan', 'Gold', 'deferred').length).toBeGreaterThan(0);
    expect(copy.undeterminedOption('Plan', 'Gold', 'unknown').length).toBeGreaterThan(0);
    expect(copy.loadMoreOptions().length).toBeGreaterThan(0);
    expect(copy.deferredValue().length).toBeGreaterThan(0);

    for (const access of ALL_ACCESS) {
      expect(copy.notEditable('SSN', access).length).toBeGreaterThan(0);
    }

    expect(copy.rowKey('Code').length).toBeGreaterThan(0);
    expect(copy.rowKey('Code', 'A-1').length).toBeGreaterThan(0);

    expect(copy.sectionToggle(undefined, true).length).toBeGreaterThan(0);
    expect(copy.sectionToggle(undefined, false).length).toBeGreaterThan(0);
    expect(copy.sectionToggle('Details', true).length).toBeGreaterThan(0);
    expect(copy.sectionToggle('Details', false).length).toBeGreaterThan(0);

    expect(copy.rowsEmpty().length).toBeGreaterThan(0);
    expect(copy.nestedListRefused().length).toBeGreaterThan(0);
    for (const remaining of [0, 1, 2, 3, 5, 11, 21]) {
      expect(copy.rowRemoved(remaining).length).toBeGreaterThan(0);
    }
    expect(copy.rowAtPosition(1).length).toBeGreaterThan(0);
    expect(copy.addRow().length).toBeGreaterThan(0);
    expect(copy.removeRow('Row 1').length).toBeGreaterThan(0);
    expect(copy.rowRemoveFailed().length).toBeGreaterThan(0);
    expect(copy.rowAddFailed().length).toBeGreaterThan(0);
    expect(copy.rowRefused().length).toBeGreaterThan(0);

    expect(copy.signed('2026-09-01T09:00:00.000Z', 3).length).toBeGreaterThan(0);
    expect(copy.signed(undefined, undefined).length).toBeGreaterThan(0);
    expect(copy.captureSignature('Consent').length).toBeGreaterThan(0);
    expect(copy.captureFailed().length).toBeGreaterThan(0);
    expect(copy.signerFailed().length).toBeGreaterThan(0);
    expect(copy.scanBarcode('Serial number').length).toBeGreaterThan(0);
    expect(copy.barcodeScanning().length).toBeGreaterThan(0);
    expect(copy.barcodeFailed().length).toBeGreaterThan(0);
    expect(copy.attachMedia().length).toBeGreaterThan(0);
    expect(copy.removeMedia('a.pdf').length).toBeGreaterThan(0);
    expect(copy.mediaFailed().length).toBeGreaterThan(0);

    expect(copy.positionCapture('Site').length).toBeGreaterThan(0);
    expect(copy.positionRequesting().length).toBeGreaterThan(0);
    expect(copy.positionDenied().length).toBeGreaterThan(0);
    expect(copy.positionUnavailable().length).toBeGreaterThan(0);
    expect(copy.positionTimedOut().length).toBeGreaterThan(0);
    expect(copy.positionFailed().length).toBeGreaterThan(0);
    expect(copy.positionInvalidReading().length).toBeGreaterThan(0);
    expect(copy.positionClear('Site').length).toBeGreaterThan(0);
    expect(copy.coordinateLatitude().length).toBeGreaterThan(0);
    expect(copy.coordinateLongitude().length).toBeGreaterThan(0);
    expect(copy.coordinateRange('-90', '90').length).toBeGreaterThan(0);
    expect(copy.coordinateOutOfRange('Latitude', '-90', '90').length).toBeGreaterThan(0);
    expect(copy.coordinateNotDecimal('Latitude').length).toBeGreaterThan(0);
    expect(copy.integerStep('Count', 'increase').length).toBeGreaterThan(0);
    expect(copy.integerStep('Count', 'decrease').length).toBeGreaterThan(0);
    expect(copy.rowAdded(1, 2).length).toBeGreaterThan(0);
    expect(copy.rankMoved('Row 1', 1, 2).length).toBeGreaterThan(0);
    expect(copy.noMatches().length).toBeGreaterThan(0);
    expect(copy.searchOptions('State').length).toBeGreaterThan(0);
    expect(copy.stepPrevious().length).toBeGreaterThan(0);
    expect(copy.stepNext().length).toBeGreaterThan(0);
    expect(copy.timeFormat().length).toBeGreaterThan(0);
    expect(copy.instantFormat().length).toBeGreaterThan(0);

    expect(copy.screenUnavailable('screen_1').length).toBeGreaterThan(0);

    // Buffer refusals both with explicit params and with undefined params (fallback branches).
    const sampleParams = { maxScale: 2, minimum: 1, maximum: 10, step: 2 };
    for (const reason of ALL_BUFFER_REASONS) {
      expect(copy.buffer(reason, sampleParams).length).toBeGreaterThan(0);
      expect(copy.buffer(reason, undefined).length).toBeGreaterThan(0);
    }

    // Value display: booleans, lists (including null & scalar items), and fallthrough to undefined.
    expect(copy.display(true)?.length).toBeGreaterThan(0);
    expect(copy.display(false)?.length).toBeGreaterThan(0);
    expect(copy.display([true, false, null, 'x'])?.length).toBeGreaterThan(0);
    expect(copy.display('plain')).toBeUndefined();

    // Offline cache and publish screens.
    expect(copy.cacheLoading().length).toBeGreaterThan(0);
    expect(copy.cacheOpenFailed().length).toBeGreaterThan(0);
    expect(copy.cacheOpenFailedDetail().length).toBeGreaterThan(0);
    expect(copy.cacheReopenFailed().length).toBeGreaterThan(0);
    expect(copy.cacheOffline().length).toBeGreaterThan(0);
    expect(copy.cacheRetry().length).toBeGreaterThan(0);
    expect(copy.cacheSubmit().length).toBeGreaterThan(0);
    expect(copy.cacheSubmitWriteFailed().length).toBeGreaterThan(0);
    expect(copy.cacheSubmitInvalid().length).toBeGreaterThan(0);
    expect(copy.cacheSavedQueued().length).toBeGreaterThan(0);
    expect(copy.cacheSavedExisting().length).toBeGreaterThan(0);
    expect(copy.cacheDraftTitle().length).toBeGreaterThan(0);
    expect(copy.cacheDraftBody('2026-11-27T12:00:00Z').length).toBeGreaterThan(0);
    expect(copy.cacheDraftResume().length).toBeGreaterThan(0);
    expect(copy.cacheDraftDiscard().length).toBeGreaterThan(0);
    expect(copy.signatureUnavailable('Consent').length).toBeGreaterThan(0);

    for (const refusal of ALL_OFFLINE_REFUSALS) {
      expect(copy.cacheRefusal(refusal).length).toBeGreaterThan(0);
    }
    for (const refusal of ALL_PUBLISH_REFUSALS) {
      expect(copy.cachePublishRefusal(refusal).length).toBeGreaterThan(0);
    }
  });

  it('falls back to English when locale is undefined or unrecognised', () => {
    expect(hostCopy(undefined)).toBe(hostCopy('en'));
    expect(hostCopy('')).toBe(hostCopy('en'));
    expect(hostCopy('sv-SE')).toBe(hostCopy('en'));
  });

  it('localizes media byte sizes, display values, requiredMarker, and draft timestamps without Intl', () => {
    expect(hostCopy('fr').mediaConstraint('Photo', 'maxBytes', 1_500_000, 2_500_000)).toContain(
      '2,5 Mo',
    );
    expect(hostCopy('fr').mediaConstraint('Photo', 'minBytes', 5_000, 2_500)).toContain('2,5 ko');
    expect(hostCopy('fr').mediaConstraint('Photo', 'maxBytes', 500, 120)).toContain('120 o');
    expect(hostCopy('ru').mediaConstraint('Фото', 'maxBytes', 1_500_000, 2_500_000)).toContain(
      '2,5 МБ',
    );
    expect(hostCopy('ar').mediaConstraint('صورة', 'maxBytes', 1_500_000, 2_500_000)).toContain(
      '2.5 ميغابايت',
    );
    expect(hostCopy('zh').mediaConstraint('照片', 'maxBytes', 500, 120)).toContain('120 字节');

    expect(hostCopy('en').display('2026')).toBeUndefined();
    expect(hostCopy('en').display('2026', 'string')).toBeUndefined();
    expect(hostCopy('en').display('1234.5', 'decimal')).toBe('1,234.5');
    expect(hostCopy('de').display('1234.5', 'decimal')).toBe('1.234,5');
    expect(hostCopy('de').display({ value: '1234.5', unit: 'sqm' })).toBe('1.234,5 sqm');
    expect(hostCopy('ru').display({ amount: 2, unit: 'hours' })).toBe('2 часа');
    expect(hostCopy('ar').display({ amount: 2, unit: 'minutes' })).toBe('دقيقتان');
    expect(hostCopy('de').display('2026-03-04')).toBe('4. März 2026');
    expect(hostCopy('de').display('2026-03-04T09:30:00.000Z')).toBe('4. März 2026, 09:30 UTC');

    expect(hostCopy('es').requiredMarker()).toBe('obligatorio');
    expect(hostCopy('fr').requiredMarker()).toBe('obligatoire');
    expect(hostCopy('de').cacheDraftBody('2026-03-04T09:30:00.000Z')).toContain(
      '4. März 2026, 09:30 UTC',
    );
  });

  it('translates the loading and failed lines a host domain picker states', () => {
    for (const locale of HOST_COPY_LOCALES) {
      expect(hostCopy(locale).loadingOptions().length, `${locale}:loading`).toBeGreaterThan(0);
      expect(hostCopy(locale).optionsFailed().length, `${locale}:failed`).toBeGreaterThan(0);
    }
    expect(hostCopy('es').loadingOptions()).toBe('Cargando opciones…');
    expect(hostCopy('es').optionsFailed()).toBe('Las opciones no se cargaron.');
  });

  it('uses the consonant article for word-pronounced uppercase audio names like FLAC', () => {
    expect(
      hostCopy('en').mediaConstraint('Recording', 'accept', ['audio/wav'], 'audio/flac'),
    ).toContain('a FLAC audio file');
    expect(
      hostCopy('en').mediaConstraint('Recording', 'accept', ['audio/wav'], 'audio/mpeg'),
    ).toContain('an MP3 audio file');
    expect(
      hostCopy('en').mediaConstraint('Document', 'accept', ['application/pdf'], 'application/xml'),
    ).toContain('an XML file');
  });

  it.each(['constructor', '__proto__', 'toString'] as const)(
    'never leaks Object.prototype properties for %j in mediaConstraint, media_ref, or money display',
    (key) => {
      const copy = hostCopy('en');
      const constraint = copy.mediaConstraint('Photo', 'accept', ['image/jpeg'], key);
      expect(constraint).toContain('a type this field does not take');
      expect(constraint).not.toContain('Object');
      expect(constraint).not.toContain('[native code]');
      expect(constraint).not.toContain('undefined');

      const mediaText = copy.display(
        {
          id: 'm_proto',
          sha256: 'a'.repeat(64),
          mime: key,
          byteSize: 4100,
          tags: [],
          status: 'CAPTURED',
        },
        'media_ref',
      );
      expect(mediaText).toBe('4.1 KB');
      expect(mediaText).not.toContain('Object');
      expect(mediaText).not.toContain('[native code]');

      const moneyText = copy.display({ minor: '1250', currency: key, scale: 2 }, 'money');
      expect(moneyText).toBe(`${key}\u00A012.50`);
      expect(moneyText).not.toContain('Object');
      expect(moneyText).not.toContain('[native code]');
    },
  );
});

/**
 * The timeslot a host offers without a label.
 *
 * The wire states the service's civil day in its own calendar and the window as UTC instants, so
 * the fallback a device can give is those two facts and no third: the service day in the locale's
 * date words, then the window in UTC clocks.
 */
describe('a timeslot in the display port', () => {
  const SLOT = {
    slotId: 'slot_1',
    localDate: '2026-09-09',
    start: '2026-09-09T09:00:00.000Z',
    end: '2026-09-09T11:00:00.000Z',
  } as const;

  it.each([
    ['en', '9 September 2026, 9:00 AM–11:00 AM UTC'],
    ['es', '9 de septiembre de 2026, 09:00–11:00 UTC'],
    ['pt', '9 de setembro de 2026, 09:00–11:00 UTC'],
    ['fr', '9 septembre 2026, 09:00–11:00 UTC'],
    ['ar', '9 سبتمبر 2026، 9:00 ص–11:00 ص UTC'],
    ['de', '9. September 2026, 09:00–11:00 UTC'],
    ['it', '9 settembre 2026, 09:00–11:00 UTC'],
    ['ru', '9 сентября 2026, 09:00–11:00 UTC'],
    ['zh', '2026年9月9日 09:00–11:00 UTC'],
  ] as const)('%s states the service day and the UTC window', (locale, sentence) => {
    // The declared primitive and an untyped read answer the same text: a timeslot carries the
    // same facts whichever caller names its type.
    expect(hostCopy(locale).display(SLOT)).toBe(sentence);
    expect(hostCopy(locale).display(SLOT, 'timeslot')).toBe(sentence);
  });

  it.each([...HOST_COPY_LOCALES])('never prints the wire window in %s', (locale) => {
    const text = hostCopy(locale).display(SLOT) ?? '';
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/u);
    expect(text).not.toContain('slot_1');
  });

  it('derives the date label from the UTC start instant across midnight in both directions', () => {
    // A service ahead of UTC sells the local morning of the 10th, which starts on the 9th in UTC.
    // Pairing `localDate` with UTC clock digits would shift the start by a full day, so both the
    // date words and the clock range come from the UTC instants.
    expect(
      hostCopy('en').display({
        slotId: 'slot_east',
        localDate: '2026-09-10',
        start: '2026-09-09T23:00:00.000Z',
        end: '2026-09-10T01:00:00.000Z',
      }),
    ).toBe('9 September 2026, 11:00 PM–1:00 AM UTC');

    // A service behind UTC sells the local evening of the 9th, which starts on the 10th in UTC.
    expect(
      hostCopy('en').display({
        slotId: 'slot_west',
        localDate: '2026-09-09',
        start: '2026-09-10T01:00:00.000Z',
        end: '2026-09-10T03:00:00.000Z',
      }),
    ).toBe('10 September 2026, 1:00 AM–3:00 AM UTC');

    expect(
      hostCopy('fr').display({
        slotId: 'slot_east_fr',
        localDate: '2026-09-10',
        start: '2026-09-09T23:00:00.000Z',
        end: '2026-09-10T01:00:00.000Z',
      }),
    ).toBe('9 septembre 2026, 23:00–01:00 UTC');

    expect(
      hostCopy('zh').display({
        slotId: 'slot_west_zh',
        localDate: '2026-09-09',
        start: '2026-09-10T01:00:00.000Z',
        end: '2026-09-10T03:00:00.000Z',
      }),
    ).toBe('2026年9月10日 01:00–03:00 UTC');
  });

  it('states the seconds a window start carries', () => {
    expect(
      hostCopy('en').display({
        slotId: 'slot_3',
        localDate: '2026-09-09',
        start: '2026-09-09T09:00:30.000Z',
        end: '2026-09-09T11:00:00.000Z',
      }),
    ).toBe('9 September 2026, 9:00:30 AM–11:00:00 AM UTC');
  });

  it.each([
    ['a day no calendar states', { ...SLOT, localDate: '2026-02-30' }],
    ['a window that is not an instant', { ...SLOT, start: '09:00' }],
    ['a record with no window', { slotId: SLOT.slotId, localDate: SLOT.localDate }],
    ['a record with no slot id', { localDate: SLOT.localDate, start: SLOT.start, end: SLOT.end }],
    ['an empty slot id', { ...SLOT, slotId: '' }],
    ['a zero-length window', { ...SLOT, end: SLOT.start }],
    ['a backward window', { ...SLOT, start: SLOT.end, end: SLOT.start }],
    ['an undeclared extra member', { ...SLOT, seat: 'A1' }],
    ['a four-member class instance', Object.assign(new Map<string, string>(), SLOT)],
  ] as const)('leaves %s to the renderer rather than inventing prose', (_name, value) => {
    expect(Reflect.apply(hostCopy('en').display, undefined, [value])).toBeUndefined();
  });

  it('reads a timeslot list as its windows rather than as a count of rows', () => {
    const later = {
      ...SLOT,
      slotId: 'slot_2',
      start: '2026-09-09T14:00:00.000Z',
      end: '2026-09-09T16:00:00.000Z',
    };
    expect(hostCopy('en').display([SLOT, later])).toBe(
      '9 September 2026, 9:00 AM–11:00 AM UTC, 9 September 2026, 2:00 PM–4:00 PM UTC',
    );
  });

  it('keeps a slot whose window it cannot read out of the row count', () => {
    // A record shaped like a timeslot is a slot the device cannot police, not a repeating record:
    // counting it as one would claim the record holds a table where it holds a broken window.
    const unreadable = { ...SLOT, localDate: '2026-02-30' };
    const text = hostCopy('en').display([unreadable]);
    expect(text).toBe('');
    expect(text).not.toBe('1 row');
  });
});

/**
 * The address a read-only readout states.
 *
 * A country that issues no postal codes states an address without one: the optional member is
 * no segment at all. A postal code that is present but not text is a malformed record the port
 * refuses rather than coerces into prose.
 */
describe('an address in the display port', () => {
  const WITHOUT_POSTAL_CODE = { line1: '1 Main St', city: 'Springfield', country: 'US' } as const;

  it.each([
    ['en', '1 Main St, Springfield, US'],
    ['es', '1 Main St, Springfield, US'],
    ['pt', '1 Main St, Springfield, US'],
    ['fr', '1 Main St, Springfield, US'],
    ['ar', '1 Main St، Springfield، US'],
    ['de', '1 Main St, Springfield, US'],
    ['it', '1 Main St, Springfield, US'],
    ['ru', '1 Main St, Springfield, US'],
    ['zh', '1 Main St、Springfield、US'],
  ] as const)('%s formats an address with no postal code cleanly', (locale, sentence) => {
    expect(hostCopy(locale).display(WITHOUT_POSTAL_CODE)).toBe(sentence);
  });

  it('carries a stated postal code in its postal position', () => {
    expect(hostCopy('en').display({ ...WITHOUT_POSTAL_CODE, postalCode: '78704' })).toBe(
      '1 Main St, Springfield, 78704, US',
    );
  });

  it('leaves a postal code that is not text to the generic renderer', () => {
    expect(hostCopy('en').display({ ...WITHOUT_POSTAL_CODE, postalCode: 78704 })).toBeUndefined();
  });
});

describe('a media_ref in the display port', () => {
  const UNNAMED = {
    id: 'm_storage_secret_99',
    mime: 'image/jpeg',
    byteSize: 4100,
    sha256: 'a'.repeat(64),
    tags: [],
    status: 'CAPTURED',
  } as const;

  const NAMED = {
    ...UNNAMED,
    id: 'm_storage_secret_100',
    name: 'site-photo.jpg',
  } as const;

  it.each(HOST_COPY_LOCALES)(
    '%s states type and localized size without leaking the storage id',
    (locale) => {
      const unnamedText = hostCopy(locale).display(UNNAMED, 'media_ref') ?? '';
      expect(unnamedText).toContain('JPEG');
      expect(unnamedText).not.toContain('m_storage_secret_99');

      const namedText = hostCopy(locale).display(NAMED, 'media_ref') ?? '';
      expect(namedText).toContain('site-photo.jpg');
      expect(namedText).toContain('JPEG');
      expect(namedText).not.toContain('m_storage_secret_100');

      const listText = hostCopy(locale).display([UNNAMED, NAMED], 'array', 'media_ref') ?? '';
      expect(listText).toContain('site-photo.jpg');
      expect(listText).not.toContain('m_storage_secret_99');
      expect(listText).not.toContain('m_storage_secret_100');
    },
  );

  it('resolves known MIME short names from the closed table and suppresses unknown MIME subtypes', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Word'],
      ['audio/mpeg', 'MP3'],
      ['image/webp', 'WebP'],
      ['image/jpg', 'JPEG'],
      ['text/plain; charset=utf-8', 'TXT'],
      ['application/octet-stream', 'Binary'],
    ];
    for (const [mime, expectedShortName] of cases) {
      const text = hostCopy('en').display({ ...UNNAMED, mime }, 'media_ref');
      expect(text).toBe(`${expectedShortName} · 4.1 KB`);
    }

    const unknownText = hostCopy('en').display(
      { ...UNNAMED, mime: 'application/vnd.acme.custom-payload' },
      'media_ref',
    );
    expect(unknownText).toBe('4.1 KB');
    expect(unknownText).not.toContain('acme');
    expect(unknownText).not.toContain('CUSTOM');
    expect(unknownText).not.toContain('application/');
  });

  it('formats a partial media_ref without sha256 when primitive is media_ref and never leaks id', () => {
    const partial = {
      id: 'm_partial_secret_42',
      mime: 'application/pdf',
      byteSize: 2048,
    };
    const text = hostCopy('en').display(partial, 'media_ref');
    expect(text).toBe('PDF · 2 KB');
    expect(text).not.toContain('m_partial_secret_42');
    // Untyped record missing sha256 is not misclassified as a media_ref.
    expect(hostCopy('en').display(partial)).toBeUndefined();
  });

  it('scales byte sizes through GB and TB with carry promotion and rejects negative or non-finite counts', () => {
    expect(hostCopy('en').display({ ...UNNAMED, byteSize: 5_100_000_000 }, 'media_ref')).toBe(
      'JPEG · 5.1 GB',
    );
    expect(hostCopy('en').display({ ...UNNAMED, byteSize: 2_500_000_000_000 }, 'media_ref')).toBe(
      'JPEG · 2.5 TB',
    );
    expect(hostCopy('fr').display({ ...UNNAMED, byteSize: 5_100_000_000 }, 'media_ref')).toBe(
      'JPEG · 5,1 Go',
    );
    expect(hostCopy('ru').display({ ...UNNAMED, byteSize: 2_500_000_000_000 }, 'media_ref')).toBe(
      'JPEG · 2,5 ТБ',
    );
    // 999.95 carry promotion promotes to the next unit rather than printing 1,000 of the smaller unit.
    expect(hostCopy('en').display({ ...UNNAMED, byteSize: 999_950 }, 'media_ref')).toBe(
      'JPEG · 1 MB',
    );
    expect(hostCopy('en').display({ ...UNNAMED, byteSize: 999_950_000 }, 'media_ref')).toBe(
      'JPEG · 1 GB',
    );
    expect(
      hostCopy('en').mediaConstraint('Video', 'maxBytes', 5_000_000_000, 6_200_000_000),
    ).toContain('6.2 GB');
    expect(
      hostCopy('en').mediaConstraint('Video', 'maxBytes', 5_000_000_000, 6_200_000_000),
    ).toContain('5 GB');
    // Negative and non-finite byte counts produce no size segment.
    expect(hostCopy('en').display({ ...UNNAMED, byteSize: -10 }, 'media_ref')).toBe('JPEG');
    expect(hostCopy('en').display({ ...UNNAMED, byteSize: Number.NaN }, 'media_ref')).toBe('JPEG');
  });
});

describe('a signature_ref in the display port', () => {
  const SIGNATURE = {
    id: 'sig_storage_secret_77',
    mediaRefId: 'm_sig_77',
    signerRole: 'RESPONDENT',
    signedAt: '2026-09-01T09:00:00.000Z',
    schemaVersion: 1,
    coveredTargets: [{ fieldId: 'f_a' }, { fieldId: 'f_b' }, { fieldId: 'f_c' }],
    dataHash: 'c'.repeat(64),
    status: 'SIGNED',
  } as const;

  it.each(HOST_COPY_LOCALES)(
    '%s formats signature_ref via signed(...) without leaking the storage id',
    (locale) => {
      const copy = hostCopy(locale);
      const expected = copy.signed('2026-09-01T09:00:00.000Z', 3);
      expect(copy.display(SIGNATURE)).toBe(expected);
      expect(copy.display(SIGNATURE, 'signature_ref')).toBe(expected);
      expect(expected).not.toContain('sig_storage_secret_77');
    },
  );

  it('formats a partial signature_ref when primitive is signature_ref and never leaks id', () => {
    const partial = { id: 'sig_partial_secret_88', status: 'CAPTURED' };
    const text = hostCopy('en').display(partial, 'signature_ref');
    expect(text).toBe('Signed');
    expect(text).not.toContain('sig_partial_secret_88');
    // Untyped record missing signature wire members is not misclassified as a signature_ref.
    expect(hostCopy('en').display(partial)).toBeUndefined();
  });

  it('formats a list of signatures per entry instead of collapsing to a row count', () => {
    const expected = hostCopy('en').signed('2026-09-01T09:00:00.000Z', 3);
    expect(hostCopy('en').display([SIGNATURE])).toBe(expected);
  });
});

/**
 * The two doors a host may load without a device: the copy catalogue and the projection.
 *
 * This suite runs in the Node lane, which cannot resolve `react-native` at all, so reaching both
 * doors here is itself the proof that neither pulls the renderer in: a formatter or a projector
 * that imported it would fail to load the file rather than fail an assertion.
 */
describe('the platform-free doors', () => {
  it('exposes the pure copy and projection doors without loading react-native', () => {
    expect(HOST_COPY_LOCALES).toHaveLength(9);
    expect(hostCopy('es').attachMedia()).toBe('Adjuntar archivo');
    expect(columnStyle(2, 1)).toEqual({ width: '50%' });
    const projected = toNativeProps({
      kind: 'divider',
      nodeId: 'layout[0]',
    });
    expect(controlA11yProps(projected)).toEqual({ accessibilityLabel: '' });
  });
});
