import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseExpr } from '@azx-pbc/axiom-compiler';
import { announce, fuzzParameters } from '../support/systematic.js';

/**
 * The expression reader against arbitrary source.
 *
 * `parseExpr` is the draft-tolerant door: it must answer with an AST or with this language's
 * diagnostics, and must not leak a host exception. The generator mixes structured fragments
 * with raw text so both the lexer's rejection paths and the parser's grammar are exercised;
 * the length bound keeps the resource limits out of the runtime of the property itself.
 *
 * `FC_SEED` controls deterministic replay (including negative seeds fast-check prints), and
 * `FUZZ_RUNS` raises the budget without changing the property.
 */

const RUNS = Number(process.env['FUZZ_RUNS'] ?? 200);

const fragment = fc.constantFrom(
  'f_',
  'amount',
  '(',
  ')',
  '[',
  ']',
  '.',
  ',',
  ' == ',
  ' and ',
  'not ',
  '+',
  '-',
  '*',
  '/',
  '//',
  '%',
  '#',
  '/*',
  '*/',
  '<>',
  '&&',
  '||',
  '!',
  '.trim(',
  '.startsWith(',
  "'",
  '"',
  '\\',
  '??',
  'true',
  'false',
  'null',
  '1',
  '0.1',
  '{}',
  'sum(',
  'if(',
);

const source = fc.oneof(
  fc.string({ maxLength: 200 }),
  fc.array(fragment, { maxLength: 40 }).map((parts) => parts.join('')),
);

beforeAll(() => {
  announce('expression-reader', RUNS);
});

describe('expression reader', () => {
  it('answers with an AST or its own diagnostics for arbitrary source', {
    timeout: 300_000,
  }, () => {
    fc.assert(
      fc.property(source, (text) => {
        const result = parseExpr(text);
        if (result.ok) return;
        expect(result.diagnostics.length).toBeGreaterThan(0);
        for (const diagnostic of result.diagnostics) {
          expect(diagnostic.code).toMatch(/^[A-Z][A-Z0-9_]*$/);
          expect(Number.isInteger(diagnostic.offset)).toBe(true);
          expect(diagnostic.offset).toBeGreaterThanOrEqual(0);
          expect(diagnostic.detail.length).toBeGreaterThan(0);
        }
      }),
      fuzzParameters(RUNS),
    );
  });

  it('replays deterministically when FC_SEED is set (including negative seeds)', () => {
    const first = fc.sample(source, fuzzParameters(15, { FC_SEED: '-424242' }));
    const replay = fc.sample(source, fuzzParameters(15, { FC_SEED: '-424242' }));
    const different = fc.sample(source, fuzzParameters(15, { FC_SEED: '999999' }));
    expect(replay).toEqual(first);
    expect(different).not.toEqual(first);
  });
});
