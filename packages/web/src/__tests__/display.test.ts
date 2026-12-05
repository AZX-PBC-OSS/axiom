import { describe, expect, it } from 'vitest';
import { renderDisplayText, renderValueText, UNDECIDED_VALUE_TEXT } from '@azx-pbc/axiom-react';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { formCopy } from '../copy.js';

/**
 * The host's display port for values a control shows but does not edit.
 *
 * A row array is the case that matters: every entry is a record, a record has no neutral text,
 * and joining those blanks with a comma renders a separator between nothing. The host says how
 * many rows there are, in its own words, and a single row uses the singular.
 */
describe('the host display port', () => {
  const rows: readonly WireValue[] = [{ label: 'attic' }, { label: 'wall' }, { label: 'roof' }];

  it('summarises a row array as a count in the host locale', () => {
    expect(formCopy('en').display(rows)).toBe('3 rows');
    expect(formCopy('es').display(rows)).toBe('3 filas');
    expect(formCopy('pt').display(rows)).toBe('3 linhas');
  });

  it('uses the singular for one row', () => {
    const one: readonly WireValue[] = [{ label: 'attic' }];
    expect(formCopy('en').display(one)).toBe('1 row');
    expect(formCopy('es').display(one)).toBe('1 fila');
  });

  it('falls back to English for a locale the catalogue does not carry', () => {
    expect(formCopy('nl').display(rows)).toBe('3 rows');
  });

  it('joins a scalar list, which does have a spelling per entry', () => {
    expect(formCopy('en').display(['a', 'b'])).toBe('a, b');
  });

  it('spells a boolean in the host words rather than as true or false', () => {
    expect(formCopy('en').display(true)).toBe('Yes');
    expect(formCopy('es').display(false)).toBe('No');
  });

  it('leaves an untyped empty list to the canonical text, which is empty', () => {
    expect(formCopy('en').display([])).toBe('');
    // Without a declared item primitive the summary has no count to state, so the value reads
    // as undecided where the dashboard paints it.
    expect(renderDisplayText(renderValueText([], formCopy('en').display))).toBe(
      UNDECIDED_VALUE_TEXT,
    );
  });

  it.each([
    ['en', '0 rows'],
    ['es', '0 filas'],
    ['pt', '0 linha'],
    ['fr', '0 ligne'],
    ['ar', '0 صفوف'],
    ['de', '0 Zeilen'],
    ['it', '0 righe'],
    ['ru', '0 строк'],
    ['zh', '0 行'],
  ] as const)('%s states a declared empty record array as zero rows', (locale, summary) => {
    expect(formCopy(locale).display([], 'array', 'record')).toBe(summary);
  });

  it('renders the zero-row summary where the undecided dash used to paint', () => {
    expect(renderDisplayText(renderValueText([], formCopy('en').display, 'array', 'record'))).toBe(
      '0 rows',
    );
    expect(renderDisplayText(renderValueText([], formCopy('ar').display, 'array', 'record'))).toBe(
      '0 صفوف',
    );
  });

  it('formats decimal strings and finite numbers in the host locale marks', () => {
    expect(formCopy('en').display('1234.5')).toBe('1,234.5');
    expect(formCopy('de').display('1234.5')).toBe('1.234,5');
    expect(formCopy('es').display('1234.5')).toBe('1234,5');
    expect(formCopy('fr').display('1234.5')).toBe('1\u202F234,5');
    expect(formCopy('ru').display('1234.5')).toBe('1\u00A0234,5');
    expect(formCopy('ar').display('1234.5')).toBe('1,234.5');
    expect(formCopy('de').display(1234)).toBe('1.234');
  });

  it('does not re-group plain string values while formatting declared decimals', () => {
    expect(formCopy('en').display('2026')).toBeUndefined();
    expect(formCopy('en').display('1234567')).toBeUndefined();
    expect(formCopy('en').display('2026', 'string')).toBeUndefined();
    expect(formCopy('en').display('1234567', 'string')).toBeUndefined();
    expect(formCopy('en').display('1234.5', 'string')).toBeUndefined();
    expect(formCopy('en').display('2026', 'decimal')).toBe('2,026');
    expect(formCopy('en').display('1234.5', 'decimal')).toBe('1,234.5');
    expect(formCopy('de').display('1234.5', 'decimal')).toBe('1.234,5');
  });

  it('formats measured quantities with localized amounts and preserves the declared unit', () => {
    expect(formCopy('de').display({ value: '1234.5', unit: 'sqm' })).toBe('1.234,5 sqm');
    expect(formCopy('es').display({ value: '1234.5', unit: 'sqm' })).toBe('1234,5 sqm');
    expect(formCopy('fr').display({ value: '1234.50', unit: 'sqm' })).toBe('1\u202F234,50 sqm');
  });

  it('formats decided durations with localized plural units in all nine locales', () => {
    expect(formCopy('en').display({ amount: 1, unit: 'minutes' })).toBe('1 minute');
    expect(formCopy('en').display({ amount: 90, unit: 'minutes' })).toBe('90 minutes');
    expect(formCopy('de').display({ amount: 90, unit: 'minutes' })).toBe('90 Minuten');
    expect(formCopy('de').display({ amount: 1, unit: 'hours' })).toBe('1 Stunde');
    expect(formCopy('ru').display({ amount: 2, unit: 'hours' })).toBe('2 часа');
    expect(formCopy('ru').display({ amount: 5, unit: 'hours' })).toBe('5 часов');
    expect(formCopy('ru').display({ amount: 21, unit: 'minutes' })).toBe('21 минута');
    expect(formCopy('ar').display({ amount: 2, unit: 'minutes' })).toBe('دقيقتان');
    expect(formCopy('ar').display({ amount: 5, unit: 'minutes' })).toBe('5 دقائق');
    expect(formCopy('ar').display({ amount: 90, unit: 'minutes' })).toBe('90 دقيقة');
    expect(formCopy('zh').display({ amount: 90, unit: 'minutes' })).toBe('90 分钟');
    expect(formCopy('de').display({ amount: 1200, unit: 'seconds' })).toBe('1.200 Sekunden');
  });

  it('formats canonical UTC instants in the host locale without raw ISO markers', () => {
    expect(formCopy('en').display('2026-03-04T09:30:00.000Z')).toBe('4 March 2026, 09:30 UTC');
    expect(formCopy('de').display('2026-03-04T09:30:00.000Z')).toBe('4. März 2026, 09:30 UTC');
    expect(formCopy('de').display('2026-03-04T09:30:45.000Z')).toBe('4. März 2026, 09:30:45 UTC');
    expect(formCopy('ar').display('2026-03-04T09:30:00.000Z')).toBe('4 مارس 2026، 09:30 UTC');
    expect(formCopy('zh').display('2026-03-04T09:30:00.000Z')).toBe('2026年3月4日 09:30 UTC');
    expect(formCopy('en').display('2026-02-30T09:30:00.000Z')).toBeUndefined();
  });

  it('formats media_ref scalars and lists with friendly type and size, never the storage id', () => {
    const photo: WireValue = {
      id: 'm_storage_secret_1',
      sha256: 'a'.repeat(64),
      mime: 'image/jpeg',
      byteSize: 4100,
      tags: [],
      status: 'CAPTURED',
    };
    const named: WireValue = {
      ...photo,
      id: 'm_storage_secret_2',
      mime: 'image/webp',
      name: 'facade.webp',
    };
    const unknownMime: WireValue = {
      ...photo,
      id: 'm_storage_secret_3',
      mime: 'application/x-proprietary',
    };

    expect(formCopy('en').display(photo)).toBe('JPEG · 4.1 KB');
    expect(formCopy('en').display(photo, 'media_ref')).toBe('JPEG · 4.1 KB');
    expect(formCopy('de').display(photo, 'media_ref')).toBe('JPEG · 4,1 KB');
    expect(formCopy('en').display(named, 'media_ref')).toBe('facade.webp · WebP · 4.1 KB');
    expect(formCopy('en').display(unknownMime, 'media_ref')).toBe('4.1 KB');
    expect(formCopy('en').display([photo, named], 'array', 'media_ref')).toBe(
      'JPEG · 4.1 KB, facade.webp · WebP · 4.1 KB',
    );
    expect(
      renderValueText(
        { id: 'm_storage_secret_4', mime: 'application/x-unknown' },
        formCopy('en').display,
        'media_ref',
      ),
    ).toBe('');
  });

  it('formats signature_ref via copy.signed without leaking the internal id', () => {
    const signature: WireValue = {
      id: 'sig_secret_42',
      mediaRefId: 'm_sig_42',
      signerRole: 'RESPONDENT',
      signedAt: '2026-09-01T09:30:00.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_a' }, { fieldId: 'f_b' }],
      dataHash: 'a'.repeat(64),
      status: 'SIGNED',
    };

    const enCopy = formCopy('en');
    expect(enCopy.display(signature)).toBe(enCopy.signed('2026-09-01T09:30:00.000Z', 2));
    expect(enCopy.display(signature, 'signature_ref')).toBe(
      enCopy.signed('2026-09-01T09:30:00.000Z', 2),
    );
    expect(enCopy.display(signature, 'signature_ref')).not.toContain('sig_secret_42');

    const deCopy = formCopy('de');
    expect(deCopy.display(signature, 'signature_ref')).toBe(
      deCopy.signed('2026-09-01T09:30:00.000Z', 2),
    );
    expect(deCopy.display(signature, 'signature_ref')).not.toContain('sig_secret_42');

    // A partial signature record with declared primitive still formats via signed and withholds id.
    const partial: WireValue = { id: 'sig_partial_99', status: 'CAPTURED' };
    expect(enCopy.display(partial, 'signature_ref')).toBe('Signed');
    expect(enCopy.display(partial, 'signature_ref')).not.toContain('sig_partial_99');
    expect(enCopy.display(partial)).toBeUndefined();

    // Lists of signatures format per entry rather than collapsing to a row count.
    expect(enCopy.display([signature])).toBe(enCopy.signed('2026-09-01T09:30:00.000Z', 2));
  });

  it.each(['constructor', '__proto__', 'toString'] as const)(
    'never leaks Object.prototype properties for %j in media_ref or money display',
    (key) => {
      const media: WireValue = {
        id: 'm_proto',
        sha256: 'a'.repeat(64),
        mime: key,
        byteSize: 4100,
        tags: [],
        status: 'CAPTURED',
      };
      const mediaText = formCopy('en').display(media, 'media_ref');
      expect(mediaText).toBe('4.1 KB');
      expect(mediaText).not.toContain('Object');
      expect(mediaText).not.toContain('[native code]');

      const money: WireValue = { minor: '1250', currency: key, scale: 2 };
      const moneyText = formCopy('en').display(money, 'money');
      expect(moneyText).toBe(`${key}\u00A012.50`);
      expect(moneyText).not.toContain('Object');
      expect(moneyText).not.toContain('[native code]');
    },
  );
});
