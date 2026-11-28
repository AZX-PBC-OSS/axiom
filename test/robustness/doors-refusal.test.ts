import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compile, compileDocument, compileExpr, compileYaml } from '@azx-pbc/axiom-compiler';
import type { CompileExprResult, CompileResult } from '@azx-pbc/axiom-compiler';
import { evaluate, evaluateSubmission } from '@azx-pbc/axiom-runtime';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { FUZZ_RUNS } from '../support/arbitraries.js';
import { propertyOptions } from '../support/property.js';
import {
  describeThrown,
  hostileText,
  hostileUnknown,
  isTaggedResult,
  isTypedRefusal,
  nestedObject,
  validArtifact,
} from './support.js';

/**
 * Every public door answers untrusted input with a tagged answer, never a host fault.
 *
 * The values below are the ones a host can hold after `JSON.parse`, a `structuredClone` or a
 * forwarded request: `NaN`, `Infinity`, a `-0` number, a sparse array, an own `__proto__` or
 * `constructor` member, an unpaired surrogate, a function, a symbol, a `BigInt`, a cycle and a
 * value nested far past the profile's bound. TypeScript never saw any of them, so every door
 * reads a value whose type it cannot trust and must answer with:
 *
 * - a `Result` (`compile`, `compileExpr`, ingestion) whose `ok` is a boolean and whose refusal
 *   carries the language's own diagnostics, or
 * - a tagged value (`evaluate`'s report, `evaluateSubmission`'s success/refusal arm), or
 * - a thrown `AxiomError`/`JsonIngestError` — the language's typed refusal, never a string,
 *   `TypeError`, `RangeError` or a host message.
 *
 * "Never throws" is stated as "never throws an untyped value": `evaluate` takes an
 * `EvaluationInput` a caller assembled, and its documented contract throws on a shape mistake
 * (`toEvaluationInput`). What must never happen is a raw host exception escaping the reader, and
 * the property says so.
 */

/** An expression declaration set for the standalone compiler door. */
const DECLARATIONS: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_amounts',
      primitive: 'array',
      items: { primitive: 'integer' },
      control: 'integer',
    },
  ],
};

/** A value the compile door answers with a `CompileResult`, narrowed without a cast. */
function isCompileResult(value: unknown): value is CompileResult {
  if (!isTaggedResult(value)) return false;
  if (value.ok) return true;
  return Array.isArray(Reflect.get(value, 'diagnostics'));
}

/** A value the expression door answers with a `CompileExprResult`. */
function isCompileExprResult(value: unknown): value is CompileExprResult {
  if (!isTaggedResult(value)) return false;
  if (value.ok) return true;
  return Array.isArray(Reflect.get(value, 'diagnostics'));
}

/** The report shape `evaluate` must return, narrowed structurally. */
interface ReportShape {
  readonly rules: readonly unknown[];
  readonly reportHash: string;
}

function isEvaluationReport(value: unknown): value is ReportShape {
  if (typeof value !== 'object' || value === null) return false;
  return (
    Array.isArray(Reflect.get(value, 'rules')) &&
    typeof Reflect.get(value, 'reportHash') === 'string'
  );
}

/** `evaluateSubmission`'s two arms: a report on success, a structured refusal otherwise. */
function isSubmissionEvaluation(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const outcome: unknown = Reflect.get(value, 'outcome');
  if (outcome !== 'evaluated' && outcome !== 'refused') return false;
  const arm: unknown = Reflect.get(value, outcome === 'evaluated' ? 'report' : 'refusal');
  return typeof arm === 'object' && arm !== null;
}

/** Invokes a door whose JavaScript signature admits less than its caller can pass. */
function applyCompile(source: unknown): unknown {
  return Reflect.apply(compile, undefined, [source]);
}

function applyCompileExpr(source: unknown): unknown {
  return Reflect.apply(compileExpr, undefined, [source, DECLARATIONS]);
}

function applyCompileYaml(source: unknown): unknown {
  return Reflect.apply(compileYaml, undefined, [source]);
}

function applyCompileDocument(source: unknown, format: 'json' | 'yaml'): unknown {
  return Reflect.apply(compileDocument, undefined, [source, format]);
}

/**
 * A short spelling of an input for a failure message.
 *
 * `JSON.stringify` throws on a `BigInt` and on a cycle, both of which the generators produce;
 * the message must not become the failure it was written to describe.
 */
function summarize(value: unknown): string {
  try {
    const text: unknown = JSON.stringify(value);
    return typeof text === 'string' ? text.slice(0, 120) : String(text);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/** One call that either returns a value or throws, without a `try` around an assertion. */
type CallOutcome =
  | { readonly kind: 'returned'; readonly value: unknown }
  | { readonly kind: 'threw'; readonly error: unknown };

function outcomeOf(call: () => unknown): CallOutcome {
  try {
    return { kind: 'returned', value: call() };
  } catch (error) {
    return { kind: 'threw', error };
  }
}

describe('the compile door', () => {
  it('answers arbitrary text with a CompileResult, never a host exception', () => {
    fc.assert(
      fc.property(hostileText, (source) => {
        const outcome = outcomeOf(() => compile(source));
        expect(
          outcome.kind,
          outcome.kind === 'threw'
            ? `compile threw ${describeThrown(outcome.error)} on ${summarize(source)}`
            : '',
        ).toBe('returned');
        if (outcome.kind !== 'returned') return;
        expect(isCompileResult(outcome.value)).toBe(true);
        if (!isCompileResult(outcome.value) || outcome.value.ok) return;
        expect(outcome.value.diagnostics.length).toBeGreaterThan(0);
        for (const diagnostic of outcome.value.diagnostics) {
          expect(diagnostic.code).toMatch(/^[A-Z][A-Z0-9_]*$/u);
          expect(typeof diagnostic.detail).toBe('string');
        }
      }),
      propertyOptions(FUZZ_RUNS),
    );
  });

  it('refuses a source that is not text with the same structured diagnostic', () => {
    const nonText: readonly unknown[] = [
      undefined,
      null,
      42,
      -0,
      1.5,
      true,
      {},
      [],
      () => undefined,
      Symbol('source'),
      10n,
    ];
    for (const source of nonText) {
      const outcome = outcomeOf(() => applyCompile(source));
      expect(
        outcome.kind === 'threw'
          ? `compile threw ${describeThrown(outcome.error)} on ${String(source)}`
          : '',
      ).toBe('');
      if (outcome.kind !== 'returned') continue;
      expect(isCompileResult(outcome.value)).toBe(true);
      if (isCompileResult(outcome.value)) expect(outcome.value.ok).toBe(false);
    }
  });
});

describe('the expression door', () => {
  it('answers arbitrary source with a CompileExprResult, never a host exception', () => {
    fc.assert(
      fc.property(hostileText, (source) => {
        const outcome = outcomeOf(() => compileExpr(source, DECLARATIONS));
        expect(
          outcome.kind,
          outcome.kind === 'threw'
            ? `compileExpr threw ${describeThrown(outcome.error)} on ${summarize(source)}`
            : '',
        ).toBe('returned');
        if (outcome.kind !== 'returned') return;
        expect(isCompileExprResult(outcome.value)).toBe(true);
        if (!isCompileExprResult(outcome.value) || outcome.value.ok) return;
        expect(outcome.value.diagnostics.length).toBeGreaterThan(0);
        for (const diagnostic of outcome.value.diagnostics) {
          expect(diagnostic.code).toMatch(/^[A-Z][A-Z0-9_]*$/u);
          expect(typeof diagnostic.detail).toBe('string');
        }
      }),
      propertyOptions(FUZZ_RUNS),
    );
  });

  it('refuses a source that is not text rather than reading it', () => {
    for (const source of [undefined, null, 7, true, {}, [], Symbol('source'), 7n]) {
      const outcome = outcomeOf(() => applyCompileExpr(source));
      expect(
        outcome.kind === 'threw'
          ? `compileExpr threw ${describeThrown(outcome.error)} on ${String(source)}`
          : '',
      ).toBe('');
      if (outcome.kind === 'returned') expect(isCompileExprResult(outcome.value)).toBe(true);
    }
  });
});

describe('the YAML and document compile doors', () => {
  it('answers arbitrary text through compileYaml with a CompileResult', () => {
    fc.assert(
      fc.property(hostileText, (source) => {
        const outcome = outcomeOf(() => compileYaml(source));
        expect(
          outcome.kind,
          outcome.kind === 'threw'
            ? `compileYaml threw ${describeThrown(outcome.error)} on ${summarize(source)}`
            : '',
        ).toBe('returned');
        if (outcome.kind !== 'returned') return;
        expect(isCompileResult(outcome.value)).toBe(true);
        if (!isCompileResult(outcome.value) || outcome.value.ok) return;
        expect(outcome.value.diagnostics.length).toBeGreaterThan(0);
        for (const diagnostic of outcome.value.diagnostics) {
          expect(diagnostic.code).toMatch(/^[A-Z][A-Z0-9_]*$/u);
          expect(diagnostic.path.startsWith('$')).toBe(true);
          expect(typeof diagnostic.detail).toBe('string');
        }
      }),
      propertyOptions(FUZZ_RUNS),
    );
  });

  it('refuses a source that is not text through compileYaml without throwing', () => {
    for (const source of [undefined, null, 7, true, {}, [], Symbol('source'), 7n]) {
      const outcome = outcomeOf(() => applyCompileYaml(source));
      expect(
        outcome.kind === 'threw'
          ? `compileYaml threw ${describeThrown(outcome.error)} on ${String(source)}`
          : '',
      ).toBe('');
      if (outcome.kind !== 'returned') continue;
      expect(isCompileResult(outcome.value)).toBe(true);
      if (isCompileResult(outcome.value)) {
        expect(outcome.value.ok).toBe(false);
        if (!outcome.value.ok) {
          expect(outcome.value.diagnostics[0]?.code).toBe('YAML_INGEST_ERROR');
        }
      }
    }
  });

  it.each(['json', 'yaml'] as const)(
    'answers arbitrary text as %s through compileDocument with a CompileResult',
    (format) => {
      fc.assert(
        fc.property(hostileText, (source) => {
          const outcome = outcomeOf(() => applyCompileDocument(source, format));
          expect(
            outcome.kind,
            outcome.kind === 'threw'
              ? `compileDocument(${format}) threw ${describeThrown(outcome.error)} on ${summarize(source)}`
              : '',
          ).toBe('returned');
          if (outcome.kind !== 'returned') return;
          expect(isCompileResult(outcome.value)).toBe(true);
          if (!isCompileResult(outcome.value) || outcome.value.ok) return;
          expect(outcome.value.diagnostics.length).toBeGreaterThan(0);
          for (const diagnostic of outcome.value.diagnostics) {
            expect(diagnostic.code).toMatch(/^[A-Z][A-Z0-9_]*$/u);
            expect(diagnostic.path.startsWith('$')).toBe(true);
            expect(typeof diagnostic.detail).toBe('string');
          }
        }),
        propertyOptions(FUZZ_RUNS),
      );
    },
  );

  it.each(['json', 'yaml'] as const)(
    'refuses a source that is not text as %s through compileDocument without throwing',
    (format) => {
      for (const source of [undefined, null, 7, true, {}, [], Symbol('source'), 7n]) {
        const outcome = outcomeOf(() => applyCompileDocument(source, format));
        expect(
          outcome.kind === 'threw'
            ? `compileDocument(${format}) threw ${describeThrown(outcome.error)} on ${String(source)}`
            : '',
        ).toBe('');
        if (outcome.kind !== 'returned') continue;
        expect(isCompileResult(outcome.value)).toBe(true);
        if (isCompileResult(outcome.value)) expect(outcome.value.ok).toBe(false);
      }
    },
  );
});

describe('the evaluation doors', () => {
  it('evaluate returns a report or throws its own typed refusal for arbitrary input', () => {
    const artifact = validArtifact();
    fc.assert(
      fc.property(hostileUnknown, (input) => {
        const outcome = outcomeOf(() => Reflect.apply(evaluate, undefined, [artifact, input, {}]));
        if (outcome.kind === 'threw') {
          expect(
            isTypedRefusal(outcome.error),
            `evaluate threw an untyped value: ${describeThrown(outcome.error)}`,
          ).toBe(true);
          return;
        }
        expect(
          isEvaluationReport(outcome.value),
          `evaluate returned an untagged value for ${summarize(input)}`,
        ).toBe(true);
      }),
      propertyOptions(FUZZ_RUNS),
    );
  });

  it('evaluateSubmission answers an arbitrary body with a refusal or a report', () => {
    const artifact = validArtifact();
    fc.assert(
      fc.property(hostileUnknown, (body) => {
        const outcome = outcomeOf(() =>
          Reflect.apply(evaluateSubmission, undefined, [artifact, body, {}]),
        );
        expect(
          outcome.kind,
          outcome.kind === 'threw'
            ? `evaluateSubmission threw ${describeThrown(outcome.error)} on ${summarize(body)}`
            : '',
        ).toBe('returned');
        if (outcome.kind !== 'returned') return;
        expect(
          isSubmissionEvaluation(outcome.value),
          'evaluateSubmission returned a value with neither a report nor a refusal',
        ).toBe(true);
      }),
      propertyOptions(FUZZ_RUNS),
    );
  });

  it('refuses a 10,000-container value without a stack overflow', () => {
    const artifact = validArtifact();
    const deep = nestedObject(10_000);
    const outcome = outcomeOf(() =>
      Reflect.apply(evaluate, undefined, [artifact, { values: { f_count: deep } }, {}]),
    );
    expect(
      outcome.kind,
      outcome.kind === 'threw' ? `evaluate threw ${describeThrown(outcome.error)}` : '',
    ).toBe('returned');
    if (outcome.kind !== 'returned' || !isEvaluationReport(outcome.value)) return;
    const [rule] = outcome.value.rules;
    expect(rule).toBeDefined();
    expect(Reflect.get(rule ?? {}, 'status')).toBe('UNKNOWN');
  });
});
