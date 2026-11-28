import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '../eval/evaluate-expr.js';
import type { ExpressionDeclarations } from '../model/types.js';

/**
 * A member read on an array element carries the element's declared domain.
 *
 * `money` and an attachment state their members in the language rather than in a `fields` list,
 * and an array of one states them on its element. The compiler resolves `r.minor` through the
 * element type; the reader must resolve the same path to the same domain, or every ordered
 * comparison is refused and every aggregate is undecided — a rule that compiles and then quietly
 * fails to decide anything, which is the one failure mode a safety check cannot have.
 */

const DECLARATIONS: ExpressionDeclarations = {
  schemaVersion: 1,
  fields: [
    {
      fieldId: 'f_prices',
      primitive: 'array',
      items: { primitive: 'money', currency: 'AUD', scale: 2 },
      rowKey: { mode: 'assigned' },
    },
    {
      fieldId: 'f_photos',
      primitive: 'array',
      items: { primitive: 'media_ref' },
      rowKey: { mode: 'assigned' },
    },
  ],
};

const MONEY = [
  { minor: '500', currency: 'AUD', scale: 2 },
  { minor: '800', currency: 'AUD', scale: 2 },
];

const PHOTOS = [
  {
    id: 'm1',
    sha256: 'a'.repeat(64),
    mime: 'image/jpeg',
    byteSize: 900,
    tags: [],
    status: 'APPROVED',
  },
  {
    id: 'm2',
    sha256: 'b'.repeat(64),
    mime: 'image/png',
    byteSize: 1200,
    tags: [],
    status: 'APPROVED',
  },
];

function evaluate(expr: string, values: Readonly<Record<string, unknown>>): unknown {
  const compiled = compileExpr(expr, DECLARATIONS);
  if (!compiled.ok) throw new Error(`${expr} did not compile: ${compiled.diagnostics[0]?.detail}`);
  const result = evaluateExpr(compiled.expression, { values }, {});
  return result.kind === 'value' || result.kind === 'outcome' ? result.value : result;
}

describe('a member of an array whose element is an intrinsic value', () => {
  it('decides a sum over the element money members', () => {
    expect(evaluate('sum(r in f_prices: r.minor)', { f_prices: MONEY })).toBe('1300');
  });

  it('decides an ordered comparison between an element member and a constant', () => {
    expect(evaluate('all(r in f_prices: r.minor > decimal "0")', { f_prices: MONEY })).toBe(true);
    expect(evaluate('all(r in f_prices: r.minor > decimal "600")', { f_prices: MONEY })).toBe(
      false,
    );
  });

  it('decides a comparison on an element instant member', () => {
    const taken = PHOTOS.map((photo, index) => ({
      ...photo,
      capturedAt: index === 0 ? '2026-01-01T00:00:00.000Z' : '2026-06-01T00:00:00.000Z',
    }));
    expect(
      evaluate('all(p in f_photos: p.capturedAt < instant "2026-07-01T00:00:00.000Z")', {
        f_photos: taken,
      }),
    ).toBe(true);
  });

  it('reads a member of a nested intrinsic member', () => {
    const located = PHOTOS.map((photo) => ({
      ...photo,
      geo: { lat: '51.5', lon: '-0.1', accuracyM: '5' },
    }));
    expect(evaluate('all(p in f_photos: p.geo.lat > decimal "0")', { f_photos: located })).toBe(
      true,
    );
  });
});
