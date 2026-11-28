import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { canonicalizeRestricted, evaluate, isRecord, isWireValue } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationReport } from '@azx-pbc/axiom-runtime';
import {
  artifactArbitrary,
  evaluationInputArbitrary,
  recordArbitrary,
} from '../property/evaluator-generators.js';
import { reverseMemberOrder } from '../support/property.js';
import {
  announce,
  assertProperty,
  outcomeOf,
  summarize,
  SYSTEMATIC_RUNS,
  SYSTEMATIC_SEED,
} from '../support/systematic.js';

/**
 * Evaluator totality and determinism.
 *
 * Three invariants, each about a different promise:
 *
 * - `evaluate` returns for every generated artifact and input, and every leaf of the report is
 *   a value the wire contract admits. A host exception here is a shape the caller never saw.
 * - An error the engine cannot decide a rule from is an `ENGINE_ERROR` diagnostic with a
 *   message key, never a rule result that silently claims a decision.
 * - One artifact and one record produce the same canonical bytes and digest twice in a process,
 *   across a caller's member insertion order, and in a second V8 heap.
 *
 * The report's `readiness` accessor is non-enumerable, so the byte comparison reads the own
 * enumerable body rather than the envelope; `reportHash` covers that same body.
 */

const FAULT_EXPRESSIONS: readonly string[] = ['f_int // f_divisor == 1', 'f_int % f_divisor == 1'];

function compileFixture(expr: string): CompiledSchema {
  const result = compile(
    JSON.stringify({
      schemaId: `systematic_fault_${expr.replace(/[^a-z0-9]+/gu, '_')}`,
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_int', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_divisor', primitive: 'integer', control: 'integer' },
      ],
      rules: [
        {
          ruleId: 'r_fault',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_int',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.fault',
          expr,
        },
      ],
      messages: { 'm.fault': { en: 'the engine could not decide this check' } },
    }),
  );
  if (!result.ok) {
    throw new Error(
      `the fault fixture \`${expr}\` did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

const FAULT_ARTIFACTS: readonly CompiledSchema[] = FAULT_EXPRESSIONS.map(compileFixture);

/** The own enumerable members of a report: the body `reportHash` seals. */
function reportBody(report: EvaluationReport): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(report).filter(([key]) => key !== 'readiness'),
  ) as Readonly<Record<string, unknown>>;
}

/** Every leaf under a value is a wire value; an accessor is skipped rather than read. */
function everyLeafIsWireValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.every(everyLeafIsWireValue);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).every(([, member]) => everyLeafIsWireValue(member));
  }
  return isWireValue(value);
}

/** Whether a report has the shape its type promises. */
function isReportShape(value: unknown): value is EvaluationReport {
  if (typeof value !== 'object' || value === null) return false;
  return (
    Array.isArray(Reflect.get(value, 'rules')) &&
    typeof Reflect.get(value, 'reportHash') === 'string' &&
    typeof Reflect.get(value, 'status') === 'string'
  );
}

/** A canonical spelling of the sealed body, used as the byte oracle. */
function canonicalReport(report: EvaluationReport): string {
  return canonicalizeRestricted(reportBody(report));
}

beforeAll(() => {
  announce('evaluator-totality');
});

describe('evaluator totality', () => {
  it('returns a report for every generated artifact and input, never a host exception', {
    timeout: 300_000,
  }, () => {
    assertProperty({
      name: 'evaluate returns a report for a generated artifact and input',
      area: 'evaluator',
      arbitrary: fc.tuple(artifactArbitrary, evaluationInputArbitrary),
      render: ([artifact, input]) =>
        `artifact ${artifact.schemaId} v${String(artifact.schemaVersion)} with ${summarize(input)}`,
      regression: ([artifact, input]) =>
        [
          `const artifact = readArtifact(${JSON.stringify(artifact)});`,
          'expect(artifact.ok).toBe(true);',
          'if (!artifact.ok) return;',
          `const input = ${JSON.stringify(input)};`,
          'const report = evaluate(artifact.artifact, input, {});',
          'expect(Array.isArray(report.rules)).toBe(true);',
          'expect(typeof report.reportHash).toBe("string");',
        ].join('\n'),
      imports: ["import { evaluate, readArtifact } from '@azx-pbc/axiom-runtime';"],
      predicate: ([artifact, input]) => {
        const outcome = outcomeOf(() => evaluate(artifact, input, {}));
        expect(
          outcome.kind,
          outcome.kind === 'threw'
            ? `evaluate threw ${summarize(outcome.error)} on ${summarize(input)}`
            : undefined,
        ).toBe('returned');
        if (outcome.kind !== 'returned') return;
        expect(isReportShape(outcome.value), 'evaluate returned an untagged value').toBe(true);
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('leaves every value in the report body inside the wire profile', { timeout: 300_000 }, () => {
    assertProperty({
      name: 'every report leaf is a wire value',
      area: 'evaluator',
      arbitrary: fc.tuple(artifactArbitrary, evaluationInputArbitrary),
      render: ([artifact, input]) => `artifact ${artifact.schemaId} with ${summarize(input)}`,
      regression: ([artifact, input]) =>
        [
          `const artifact = readArtifact(${JSON.stringify(artifact)});`,
          'expect(artifact.ok).toBe(true);',
          'if (!artifact.ok) return;',
          `const report = evaluate(artifact.artifact, ${JSON.stringify(input)}, {});`,
          'const body = Object.fromEntries(Object.entries(report).filter(([key]) => key !== "readiness"));',
          'expect(isWireValue(body)).toBe(true);',
        ].join('\n'),
      imports: ["import { evaluate, isWireValue, readArtifact } from '@azx-pbc/axiom-runtime';"],
      predicate: ([artifact, input]) => {
        const report = evaluate(artifact, input, {});
        const body = reportBody(report);
        expect(
          everyLeafIsWireValue(body),
          `the report body left the wire profile: ${summarize(body)}`,
        ).toBe(true);
        expect(isWireValue(body), `isWireValue refused the report body`).toBe(true);
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('reports an expression the engine cannot decide as ENGINE_ERROR with a message key', {
    timeout: 300_000,
  }, () => {
    assertProperty({
      name: 'a failing expression is an ENGINE_ERROR diagnostic with a message',
      area: 'evaluator',
      arbitrary: fc.tuple(fc.constantFrom(...FAULT_ARTIFACTS), fc.integer({ min: -50, max: 50 })),
      render: ([artifact, value]) => `artifact ${artifact.schemaId} with f_int=${String(value)}`,
      regression: ([artifact, value]) =>
        [
          `const artifact = readArtifact(${JSON.stringify(artifact)});`,
          'expect(artifact.ok).toBe(true);',
          'if (!artifact.ok) return;',
          `const report = evaluate(artifact.artifact, { values: { f_int: ${String(value)}, f_divisor: 0 } }, {});`,
          'const errors = report.diagnostics.filter((diagnostic) => diagnostic.code === "ENGINE_ERROR");',
          'expect(errors.length).toBeGreaterThan(0);',
          'for (const error of errors) expect(error.messageKey.length).toBeGreaterThan(0);',
        ].join('\n'),
      imports: ["import { evaluate, readArtifact } from '@azx-pbc/axiom-runtime';"],
      predicate: ([artifact, value]) => {
        const report = evaluate(artifact, { values: { f_int: value, f_divisor: 0 } }, {});
        const errors = report.diagnostics.filter(
          (diagnostic) => diagnostic.code === 'ENGINE_ERROR',
        );
        expect(
          errors.length,
          `no ENGINE_ERROR diagnostic for ${summarize(report.diagnostics)}`,
        ).toBeGreaterThan(0);
        for (const error of errors) {
          expect(error.messageKey.length).toBeGreaterThan(0);
          const path: unknown = error.params?.['path'];
          if (path !== undefined) expect(typeof path).toBe('string');
        }
        const result = report.rules.find((rule) => rule.ruleId === 'r_fault');
        expect(result?.status).toBe('UNKNOWN');
      },
      runs: SYSTEMATIC_RUNS,
    });
  });
});

describe('evaluator determinism', () => {
  it('answers the same canonical bytes and reportHash twice for one artifact and input', {
    timeout: 300_000,
  }, () => {
    assertProperty({
      name: 'two evaluations of one input are byte-identical',
      area: 'determinism',
      arbitrary: fc.tuple(artifactArbitrary, evaluationInputArbitrary),
      render: ([artifact, input]) => `artifact ${artifact.schemaId} with ${summarize(input)}`,
      regression: ([artifact, input]) =>
        [
          `const artifact = readArtifact(${JSON.stringify(artifact)});`,
          'expect(artifact.ok).toBe(true);',
          'if (!artifact.ok) return;',
          `const input = ${JSON.stringify(input)};`,
          'const first = evaluate(artifact.artifact, input, {});',
          'const second = evaluate(artifact.artifact, input, {});',
          'const body = (report) => Object.fromEntries(Object.entries(report).filter(([key]) => key !== "readiness"));',
          'expect(canonicalizeRestricted(body(second))).toBe(canonicalizeRestricted(body(first)));',
          'expect(second.reportHash).toBe(first.reportHash);',
        ].join('\n'),
      imports: [
        "import { canonicalizeRestricted, evaluate, readArtifact } from '@azx-pbc/axiom-runtime';",
      ],
      predicate: ([artifact, input]) => {
        const first = evaluate(artifact, input, {});
        const second = evaluate(artifact, input, {});
        expect(canonicalReport(second)).toBe(canonicalReport(first));
        expect(second.reportHash).toBe(first.reportHash);
        expect(second.status).toBe(first.status);
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('does not depend on the order the caller inserted record members', {
    timeout: 300_000,
  }, () => {
    assertProperty({
      name: 'record member order does not move the report',
      area: 'determinism',
      arbitrary: fc.tuple(artifactArbitrary, recordArbitrary),
      render: ([artifact, values]) => `artifact ${artifact.schemaId} with ${summarize(values)}`,
      regression: ([artifact, values]) =>
        [
          `const artifact = readArtifact(${JSON.stringify(artifact)});`,
          'expect(artifact.ok).toBe(true);',
          'if (!artifact.ok) return;',
          `const values = ${JSON.stringify(values)};`,
          'const forward = evaluate(artifact.artifact, { values }, {});',
          'const reversed = evaluate(artifact.artifact, { values: reverseMemberOrder(values) }, {});',
          'const body = (report) => Object.fromEntries(Object.entries(report).filter(([key]) => key !== "readiness"));',
          'expect(canonicalizeRestricted(body(reversed))).toBe(canonicalizeRestricted(body(forward)));',
          'expect(reversed.reportHash).toBe(forward.reportHash);',
        ].join('\n'),
      imports: [
        "import { canonicalizeRestricted, evaluate, readArtifact } from '@azx-pbc/axiom-runtime';",
        "import { reverseMemberOrder } from '../../support/property.js';",
      ],
      predicate: ([artifact, values]) => {
        const permuted = reverseMemberOrder(values);
        if (!isRecord(permuted)) {
          throw new Error('a generated record reversed is a record');
        }
        const forward = evaluate(artifact, { values }, {});
        const reversed = evaluate(artifact, { values: permuted }, {});
        expect(canonicalReport(reversed)).toBe(canonicalReport(forward));
        expect(reversed.reportHash).toBe(forward.reportHash);
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('answers the same bytes and digest in a second process', { timeout: 60_000 }, () => {
    // A second V8 heap has another layout, another hash seed and another module instantiation
    // order. The sample is drawn from the same seed, so a replay is the same artifact and
    // record on both sides.
    const [artifact] = fc.sample(artifactArbitrary, { seed: SYSTEMATIC_SEED, numRuns: 1 });
    const [values] = fc.sample(recordArbitrary, { seed: SYSTEMATIC_SEED + 1, numRuns: 1 });
    if (artifact === undefined || values === undefined) throw new Error('no sample was drawn');
    const parent = evaluate(artifact, { values }, {});
    const child = childReport(artifact, values);
    expect(child.canonical).toBe(canonicalReport(parent));
    expect(child.reportHash).toBe(parent.reportHash);
  });
});

interface ChildReport {
  readonly canonical: string;
  readonly reportHash: string;
}

/** Runs one artifact and record in a fresh Node process and reads its sealed body back. */
function childReport(
  artifact: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
): ChildReport {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const script = [
    "import { canonicalizeRestricted, evaluate, readArtifact } from '@azx-pbc/axiom-runtime';",
    `const artifact = readArtifact(${JSON.stringify(artifact)});`,
    'if (!artifact.ok) {',
    '  process.stdout.write(JSON.stringify({ error: artifact.refusal }));',
    '  process.exit(2);',
    '}',
    `const report = evaluate(artifact.artifact, { values: ${JSON.stringify(values)} }, {});`,
    'const body = Object.fromEntries(Object.entries(report).filter(([key]) => key !== "readiness"));',
    'process.stdout.write(JSON.stringify({',
    '  canonical: canonicalizeRestricted(body),',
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
