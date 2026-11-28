import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { compile, compileYaml } from '@azx-pbc/axiom-compiler';
import { readArtifact } from '@azx-pbc/axiom-runtime';
import {
  announce,
  assertProperty,
  outcomeOf,
  summarize,
  SYSTEMATIC_RUNS,
} from '../support/systematic.js';

/**
 * Hostile input is a refusal with a code, never a throw and never a silent admission.
 *
 * The generator states the five shapes the brief names and the profile has an explicit ceiling
 * for: a deeply nested document (past the 128-container bound), a wide one (many members), a
 * duplicate key, an unpaired surrogate and an integer magnitude or exponent the canonical
 * number form cannot carry. Each answer is checked as a tagged result: `ok: false` with a
 * non-empty diagnostic list whose first entry names a code, a `$` path and a detail, or
 * `ok: true` only for a document that then reads back.
 *
 * **The memory ceiling is not asserted here.** A property can state that the reader refuses and
 * does not throw; it cannot observe peak heap reliably inside a shared parallel suite.
 * `test/security/resource-abuse.test.ts` asserts work-count ceilings and structured refusals
 * rather than RSS. Process-level memory ceilings live in the isolated performance project
 * (`test/performance/cliff.smoke.test.ts` for hostile datasets under `pnpm perf`, and
 * `test/performance/memory.smoke.test.ts` for the largest legal dataset under `pnpm perf:all`),
 * and no per-commit gate measures memory. The declared ceilings this file exercises are the
 * reader's own (`MAX_NESTING_DEPTH` = 128) and the compile budgets.
 */

type Hostile =
  | { readonly kind: 'deepObject'; readonly depth: number }
  | { readonly kind: 'deepArray'; readonly depth: number }
  | { readonly kind: 'wideArray'; readonly width: number }
  | { readonly kind: 'wideObject'; readonly width: number }
  | { readonly kind: 'duplicate' }
  | { readonly kind: 'surrogate'; readonly low: boolean }
  | { readonly kind: 'hugeInteger'; readonly digits: number }
  | { readonly kind: 'hugeExponent' }
  | { readonly kind: 'protoMember' };

const hostileArbitrary: fc.Arbitrary<Hostile> = fc.oneof(
  fc.record({
    kind: fc.constant('deepObject' as const),
    depth: fc.integer({ min: 1, max: 300 }),
  }),
  fc.record({
    kind: fc.constant('deepArray' as const),
    depth: fc.integer({ min: 1, max: 300 }),
  }),
  fc.record({
    kind: fc.constant('wideArray' as const),
    width: fc.integer({ min: 1, max: 400 }),
  }),
  fc.record({
    kind: fc.constant('wideObject' as const),
    width: fc.integer({ min: 1, max: 400 }),
  }),
  fc.record({ kind: fc.constant('duplicate' as const) }),
  fc.record({ kind: fc.constant('surrogate' as const), low: fc.boolean() }),
  fc.record({
    kind: fc.constant('hugeInteger' as const),
    digits: fc.integer({ min: 17, max: 200 }),
  }),
  fc.record({ kind: fc.constant('hugeExponent' as const) }),
  fc.record({ kind: fc.constant('protoMember' as const) }),
);

/** The JSON (or JSON-as-YAML) text one generated shape spells. */
function textOf(shape: Hostile): string {
  switch (shape.kind) {
    case 'deepObject':
      return `${'{"a":'.repeat(shape.depth)}1${'}'.repeat(shape.depth)}`;
    case 'deepArray':
      return `${'['.repeat(shape.depth)}${']'.repeat(shape.depth)}`;
    case 'wideArray':
      return `[${Array.from({ length: shape.width }, (_unused, index) => String(index)).join(',')}]`;
    case 'wideObject':
      return `{${Array.from(
        { length: shape.width },
        (_unused, index) => `"k${String(index)}":${String(index)}`,
      ).join(',')}}`;
    case 'duplicate':
      return '{"a":1,"a":2}';
    case 'surrogate':
      return shape.low ? '{"a":"\\udfff"}' : '{"a":"\\ud800"}';
    case 'hugeInteger':
      return `{"a":${'9'.repeat(shape.digits)}}`;
    case 'hugeExponent':
      return '{"a":1e400}';
    case 'protoMember':
      return '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}';
  }
}

const RENDER = (shape: Hostile): string => `${shape.kind}: ${summarize(textOf(shape))}`;

const REGRESSION_IMPORTS = [
  "import { compile, compileYaml } from '@azx-pbc/axiom-compiler';",
  "import { readArtifact } from '@azx-pbc/axiom-runtime';",
];

/** Asserts a door's answer is a tagged result, and a refusal states a code and a path. */
function expectAnswer(label: string, source: string, outcome: ReturnType<typeof outcomeOf>): void {
  expect(
    outcome.kind,
    outcome.kind === 'threw'
      ? `${label} threw ${summarize(outcome.error)} on ${summarize(source)}`
      : undefined,
  ).toBe('returned');
  if (outcome.kind !== 'returned') return;
  const value = outcome.value;
  if (typeof value !== 'object' || value === null) {
    throw new Error(`${label} returned a non-object for ${summarize(source)}`);
  }
  const ok: unknown = Reflect.get(value, 'ok');
  expect(typeof ok).toBe('boolean');
  if (ok === true) {
    const admission = readArtifact(Reflect.get(value, 'schema'));
    expect(admission.ok, `${label} admitted a document readArtifact refused`).toBe(true);
    return;
  }
  const diagnostics: unknown = Reflect.get(value, 'diagnostics');
  expect(Array.isArray(diagnostics)).toBe(true);
  if (!Array.isArray(diagnostics)) return;
  expect(diagnostics.length, `${label} refused without a diagnostic`).toBeGreaterThan(0);
  for (const diagnostic of diagnostics as readonly Readonly<Record<string, unknown>>[]) {
    expect(String(diagnostic['code'])).toMatch(/^[A-Z][A-Z0-9_]*$/u);
    expect(String(diagnostic['path']).startsWith('$')).toBe(true);
    expect(String(diagnostic['detail']).length).toBeGreaterThan(0);
  }
}

beforeAll(() => {
  announce('hostile-input');
});

describe('hostile input', () => {
  it('refuses a generated hostile shape with a code and never throws', { timeout: 300_000 }, () => {
    expect.hasAssertions();
    assertProperty({
      name: 'a hostile JSON shape is refused with a code',
      area: 'hostile',
      arbitrary: hostileArbitrary,
      render: RENDER,
      imports: REGRESSION_IMPORTS,
      regression: (shape) =>
        [
          `const source = ${JSON.stringify(textOf(shape))};`,
          'const outcome = (() => {',
          '  try {',
          '    return { kind: "returned", value: compile(source) };',
          '  } catch (error) {',
          '    return { kind: "threw", error };',
          '  }',
          '})();',
          'expect(outcome.kind).toBe("returned");',
          'if (outcome.kind === "returned") {',
          '  if (outcome.value.ok) {',
          '    expect(readArtifact(outcome.value.schema).ok).toBe(true);',
          '  } else {',
          '    expect(outcome.value.diagnostics.length).toBeGreaterThan(0);',
          '  }',
          '}',
        ].join('\n'),
      predicate: (shape) => {
        const source = textOf(shape);
        expectAnswer(
          'compile',
          source,
          outcomeOf(() => compile(source)),
        );
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('answers the same hostile shapes through the YAML front door without an escaping exception', {
    timeout: 300_000,
  }, () => {
    expect.hasAssertions();
    assertProperty({
      name: 'a hostile YAML shape is answered without a host exception',
      area: 'hostile',
      arbitrary: hostileArbitrary,
      render: RENDER,
      imports: REGRESSION_IMPORTS,
      regression: (shape) =>
        [
          `const source = ${JSON.stringify(textOf(shape))};`,
          'const outcome = (() => {',
          '  try {',
          '    return { kind: "returned", value: compileYaml(source) };',
          '  } catch (error) {',
          '    return { kind: "threw", error };',
          '  }',
          '})();',
          'expect(outcome.kind).toBe("returned");',
          'if (outcome.kind === "returned") {',
          '  if (outcome.value.ok) {',
          '    expect(readArtifact(outcome.value.schema).ok).toBe(true);',
          '  } else {',
          '    expect(outcome.value.diagnostics.length).toBeGreaterThan(0);',
          '  }',
          '}',
        ].join('\n'),
      predicate: (shape) => {
        const source = textOf(shape);
        expectAnswer(
          'compileYaml',
          source,
          outcomeOf(() => compileYaml(source)),
        );
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('refuses a 100,000-level document without a stack overflow', { timeout: 300_000 }, () => {
    expect.hasAssertions();
    // The depth bound is checked when a container opens, so the reader must answer before the
    // recursive walk can exhaust the host stack. A million-character scalar is the sibling
    // shape: large, not deep, and still a refusal rather than a hang.
    const deep = `${'{"a":'.repeat(100_000)}1${'}'.repeat(100_000)}`;
    expectAnswer(
      'compile',
      deep,
      outcomeOf(() => compile(deep)),
    );
    const wide = JSON.stringify({ a: 'x'.repeat(1_000_000) });
    expectAnswer(
      'compile',
      wide,
      outcomeOf(() => compile(wide)),
    );
  });
});
