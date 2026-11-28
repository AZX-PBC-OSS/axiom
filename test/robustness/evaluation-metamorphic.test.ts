import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { canonicalizeRestricted, evaluate, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  CompiledExpression,
  EvaluationInput,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';
import { propertyOptions } from '../support/property.js';
import {
  VALID_DOCUMENT_TEXT,
  VALID_VALUES,
  compareCanonicalDecimals,
  decimalText,
  hostileUnknown,
  integerList,
  validArtifact,
} from './support.js';

/**
 * Metamorphic properties of the evaluator and the expression language.
 *
 * These state relationships between answers rather than the answers themselves: two evaluations
 * of one input agree; an unread value cannot move a decision; equality is symmetric, `<` is
 * asymmetric and decimal text orders numerically rather than lexically; and an aggregate agrees
 * with a fold written in JavaScript. A metamorphic property is cheap to state, hard to satisfy
 * accidentally, and fails with the two inputs that disagreed, which is what makes it worth
 * having beside the example suite. (The composite row token's injectivity is proved beside the
 * encoder it belongs to, in `row-addressing.test.ts`.)
 */

const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_a', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_b', primitive: 'decimal', control: 'decimal' },
    {
      fieldId: 'f_values',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_value', primitive: 'integer', control: 'integer' }],
    },
  ],
};

/** Compiles one expression the properties below share, failing loudly on a refusal. */
function compileFor(source: string): CompiledExpression {
  const result = compileExpr(source, DECLARATIONS);
  if (!result.ok) {
    throw new Error(
      `the metamorphic fixture \`${source}\` was refused: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return result.expression;
}

const EQUAL = compileFor('f_a == f_b');
const LESS = compileFor('f_a < f_b');
const SUM = compileFor('sum(r in f_values: r.f_value)');
const MIN = compileFor('min(r in f_values: r.f_value)');
const MAX = compileFor('max(r in f_values: r.f_value)');
const LENGTH = compileFor('len(f_values)');
const POSITIVES = compileFor('count_where(v in f_values: v.f_value > 0)');

/** The record rows that carry a generated integer list to a comprehension. */
function rowsOf(values: readonly number[]): readonly { readonly f_value: number }[] {
  return values.map((value) => ({ f_value: value }));
}

/** Whether a compiled boolean expression decided true; a sentinel is a property failure. */
function decided(expression: CompiledExpression, values: EvaluationInput['values']): boolean {
  const result = evaluateExpr(expression, { values });
  if (result.kind === 'failed') {
    throw new Error(`the expression failed: ${result.diagnostic.code}`);
  }
  if (result.kind === 'outcome') {
    if (result.outcome === 'PASS') return true;
    if (result.outcome === 'FAIL') return false;
    throw new Error(`the expression was undetermined: ${result.outcome}`);
  }
  throw new Error(`the expression answered a value, not an outcome: ${String(result.value)}`);
}

/** The value of a compiled scalar expression, or the sentinel it answered. */
function scalar(expression: CompiledExpression, values: EvaluationInput['values']): unknown {
  const result = evaluateExpr(expression, { values });
  if (result.kind === 'failed') {
    throw new Error(`the expression failed: ${result.diagnostic.code}`);
  }
  return result.value;
}

/** The decision a report states, as data a property can compare between two runs. */
function decisions(report: ReturnType<typeof evaluate>): readonly string[] {
  return [
    `status:${report.status}`,
    ...report.rules.map((rule) => `${rule.ruleId}:${rule.status}`),
    ...report.diagnostics.map((diagnostic) => `diagnostic:${diagnostic.code}`),
  ];
}

/** A record over every declared field, with the shapes a submission can carry. */
const valuesArbitrary = fc.record({
  f_count: fc.integer({ min: -20, max: 20 }),
  f_note: fc.oneof(fc.constant('bad'), fc.constant(''), fc.string({ maxLength: 8 })),
  f_amounts: fc.array(fc.record({ f_value: fc.integer({ min: -50, max: 50 }) }), { maxLength: 6 }),
});

describe('determinism', () => {
  it('answers the same report and reportHash for one artifact and record, 50 times over', () => {
    const artifact = validArtifact();
    fc.assert(
      fc.property(valuesArbitrary, (values) => {
        const first = evaluate(artifact, { values }, {});
        const second = evaluate(artifact, { values }, {});
        expect(canonicalizeRestricted(second)).toBe(canonicalizeRestricted(first));
        expect(second.reportHash).toBe(first.reportHash);
        expect(second.status).toBe(first.status);
      }),
      propertyOptions(50),
    );
  });

  it('answers the same bytes in a second process', { timeout: 60_000 }, () => {
    // A second V8 heap is a different object layout, a different hash seed and a different
    // module instantiation order. If the report or its digest followed any of them, the two
    // processes would disagree on the same evidence.
    const artifact = validArtifact();
    const parent = evaluate(artifact, { values: VALID_VALUES }, {});
    const child = childReport();
    expect(child.canonical).toBe(canonicalizeRestricted(parent));
    expect(child.reportHash).toBe(parent.reportHash);
  });
});

describe('an unread value cannot move a decision', () => {
  it('leaves every rule decision identical when an undeclared value is added', () => {
    const artifact = validArtifact();
    fc.assert(
      fc.property(valuesArbitrary, hostileUnknown, (values, extra) => {
        const baseline = evaluate(artifact, { values }, {});
        const extended = evaluate(artifact, { values: { ...values, f_undeclared: extra } }, {});
        expect(decisions(extended)).toEqual(decisions(baseline));
      }),
      propertyOptions(),
    );
  });
});

describe('comparison and equality', () => {
  it('is symmetric, and `<` never decides both ways', () => {
    fc.assert(
      fc.property(decimalText, decimalText, (left, right) => {
        const equal = decided(EQUAL, { f_a: left, f_b: right });
        expect(decided(EQUAL, { f_a: right, f_b: left })).toBe(equal);
        const less = decided(LESS, { f_a: left, f_b: right });
        const greater = decided(LESS, { f_a: right, f_b: left });
        expect(less && greater).toBe(false);
        const order = compareCanonicalDecimals(left, right);
        expect(less).toBe(order < 0);
        expect(equal).toBe(order === 0);
        // Exactly one of `<`, `==` and `>` holds for two decided decimals.
        expect([less, greater, equal].filter(Boolean)).toHaveLength(1);
      }),
      propertyOptions(),
    );
  });

  it('compares list elements under the same equality, element by element', () => {
    fc.assert(
      fc.property(integerList, integerList, (left, right) => {
        const expected =
          left.length === right.length && left.every((value, index) => value === right[index]);
        expect(listEquality(left, right)).toBe(expected);
      }),
      propertyOptions(),
    );
  });
});

describe('aggregates agree with a JavaScript fold', () => {
  it('sums, counts and measures the list element by element', () => {
    fc.assert(
      fc.property(integerList, (values) => {
        const total = values.reduce((running, value) => running + value, 0);
        const rows = rowsOf(values);
        expect(scalar(SUM, { f_values: rows })).toBe(String(total));
        expect(scalar(LENGTH, { f_values: rows })).toBe(values.length);
        expect(scalar(POSITIVES, { f_values: rows })).toBe(
          values.filter((value) => value > 0).length,
        );
      }),
      propertyOptions(),
    );
  });

  it('chooses the same minimum and maximum', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -1_000, max: 1_000 }), { minLength: 1, maxLength: 32 }),
        (values) => {
          const rows = rowsOf(values);
          expect(scalar(MIN, { f_values: rows })).toBe(Math.min(...values));
          expect(scalar(MAX, { f_values: rows })).toBe(Math.max(...values));
        },
      ),
      propertyOptions(),
    );
  });

  it('answers the documented empty-list value for each aggregate', () => {
    // `sum([])` is decimal `0`, `len([])` is `0` and a predicate count is `0`; `min`/`max` have
    // no element to choose and answer the undetermined sentinel, never a made-up value.
    expect(scalar(SUM, { f_values: [] })).toBe('0');
    expect(scalar(LENGTH, { f_values: [] })).toBe(0);
    expect(scalar(POSITIVES, { f_values: [] })).toBe(0);
    for (const aggregate of [MIN, MAX]) {
      const result = evaluateExpr(aggregate, { values: { f_values: [] } });
      expect(result.kind).toBe('outcome');
      if (result.kind === 'outcome') expect(result.outcome).toBe('UNKNOWN');
    }
  });
});

/** Compares two generated integer lists as list literals, so duplicates stay admissible. */
function listEquality(left: readonly number[], right: readonly number[]): boolean {
  const source = `${listLiteral(left)} == ${listLiteral(right)}`;
  const result = compileExpr(source, DECLARATIONS);
  if (!result.ok) {
    throw new Error(
      `the list equality \`${source}\` was refused: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return decided(result.expression, {});
}

function listLiteral(values: readonly number[]): string {
  return `[${values.map((value) => String(value)).join(', ')}]`;
}

/** Runs the fixed document and record in a fresh Node process and returns its answer. */
function childReport(): { readonly canonical: string; readonly reportHash: string } {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const script = [
    "import { compile } from '@azx-pbc/axiom-compiler';",
    "import { canonicalizeRestricted, evaluate } from '@azx-pbc/axiom-runtime';",
    `const compiled = compile(${JSON.stringify(VALID_DOCUMENT_TEXT)});`,
    'if (!compiled.ok) {',
    '  process.stdout.write(JSON.stringify({ error: compiled.diagnostics }));',
    '  process.exit(2);',
    '}',
    `const report = evaluate(compiled.schema, { values: ${JSON.stringify(VALID_VALUES)} }, {});`,
    'process.stdout.write(JSON.stringify({',
    '  canonical: canonicalizeRestricted(report),',
    '  reportHash: report.reportHash,',
    '}));',
  ].join('\n');
  const output = execFileSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: root,
    encoding: 'utf8',
    timeout: 30_000,
  });
  const parsed: unknown = JSON.parse(output);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('the child process answered no object');
  }
  const canonical: unknown = Reflect.get(parsed, 'canonical');
  const reportHash: unknown = Reflect.get(parsed, 'reportHash');
  if (typeof canonical !== 'string' || typeof reportHash !== 'string') {
    throw new Error(`the child process answered no report: ${output.slice(0, 200)}`);
  }
  return { canonical, reportHash };
}
