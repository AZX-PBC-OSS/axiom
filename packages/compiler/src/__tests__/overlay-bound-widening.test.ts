import { describe, expect, it } from 'vitest';
import { compileOverlay } from '@azx-pbc/axiom-compiler';
import type { OverlaySource } from '@azx-pbc/axiom-compiler';

/**
 * Every bound a field declares, under `[EVOL-4.1.3]`: "An overlay MAY narrow a validation ...
 * It MUST NOT widen a safety shutoff." `composeBounds` enforces that rule across `minLength`,
 * `maxLength`, `minimum`, `maximum`, `minItems`, `maxItems`, `maxScale`, `minBytes`, `maxBytes`,
 * and `accept`.
 *
 * `maxScale` (the fractional digits a `decimal` may carry), `minBytes`/`maxBytes` (the size a
 * captured file may have), and `accept` (the media types a capture admits) are narrowing-only
 * bounds. These tests pin both widening refusals and narrowing admissions for all four.
 */

function overlay(overlayId: string, document: unknown): OverlaySource {
  return { overlayId, source: JSON.stringify(document) };
}

/** A base document with one bounded field, and no rules of its own. */
function base(field: Record<string, unknown>): string {
  return JSON.stringify({
    schemaId: 'overlay_bounds',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    messages: { 'm.bound': { en: 'Out of bounds.' } },
    rules: [],
  });
}

describe('an overlay may narrow a bound, never widen one', () => {
  it('refuses widening the fractional-digit bound of a decimal', () => {
    const result = compileOverlay(
      base({
        fieldId: 'f_amount',
        primitive: 'decimal',
        control: 'decimal',
        maxScale: 2,
        maxScaleMessageKey: 'm.bound',
      }),
      [
        overlay('tenant', {
          schemaVersion: 2,
          fields: [{ fieldId: 'f_amount', maxScale: 6 }],
        }),
      ],
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => diagnostic.detail).join(' ')).toContain('widens');
  });

  it('refuses raising the byte ceiling of a capture', () => {
    const result = compileOverlay(
      base({
        fieldId: 'f_scan',
        primitive: 'media_ref',
        control: 'media_capture',
        accept: ['application/pdf'],
        maxBytes: 1024,
      }),
      [
        overlay('tenant', {
          schemaVersion: 2,
          fields: [{ fieldId: 'f_scan', maxBytes: 1048576 }],
        }),
      ],
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => diagnostic.detail).join(' ')).toContain('widens');
  });

  it('refuses a wider accepted-media list', () => {
    const result = compileOverlay(
      base({
        fieldId: 'f_scan',
        primitive: 'media_ref',
        control: 'media_capture',
        accept: ['application/pdf'],
      }),
      [
        overlay('tenant', {
          schemaVersion: 2,
          fields: [{ fieldId: 'f_scan', accept: ['application/pdf', 'image/png'] }],
        }),
      ],
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => diagnostic.detail).join(' ')).toContain('widens');
  });

  it('refuses lowering the byte floor of a capture', () => {
    const result = compileOverlay(
      base({
        fieldId: 'f_scan',
        primitive: 'media_ref',
        control: 'media_capture',
        accept: ['application/pdf'],
        minBytes: 1024,
      }),
      [
        overlay('tenant', {
          schemaVersion: 2,
          fields: [{ fieldId: 'f_scan', minBytes: 512 }],
        }),
      ],
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => diagnostic.detail).join(' ')).toContain('widens');
  });

  it('refuses widening accept from a concrete type to a wildcard', () => {
    const result = compileOverlay(
      base({
        fieldId: 'f_scan',
        primitive: 'media_ref',
        control: 'media_capture',
        accept: ['image/png'],
      }),
      [
        overlay('tenant', {
          schemaVersion: 2,
          fields: [{ fieldId: 'f_scan', accept: ['image/*'] }],
        }),
      ],
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((diagnostic) => diagnostic.detail).join(' ')).toContain('widens');
  });

  it('admits narrowing maxScale, minBytes, maxBytes, and accept', () => {
    const decimalNarrow = compileOverlay(
      base({
        fieldId: 'f_amount',
        primitive: 'decimal',
        control: 'decimal',
        maxScale: 4,
        maxScaleMessageKey: 'm.bound',
      }),
      [
        overlay('tenant', {
          schemaVersion: 2,
          fields: [{ fieldId: 'f_amount', maxScale: 2 }],
        }),
      ],
    );
    expect(decimalNarrow.ok).toBe(true);

    const mediaNarrow = compileOverlay(
      base({
        fieldId: 'f_scan',
        primitive: 'media_ref',
        control: 'media_capture',
        accept: ['application/pdf', 'image/*'],
        minBytes: 512,
        maxBytes: 1048576,
      }),
      [
        overlay('tenant', {
          schemaVersion: 2,
          fields: [
            {
              fieldId: 'f_scan',
              accept: ['image/png'],
              minBytes: 1024,
              maxBytes: 4096,
            },
          ],
        }),
      ],
    );
    expect(mediaNarrow.ok).toBe(true);
  });
});
