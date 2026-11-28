/**
 * Executing the extracted documentation-example corpus against the runtime.
 *
 * The extractor, the Node docs gate and the Hermes corpus bundle all need to run the same
 * vectors and judge the same declared result, so the execution rules live here — a module
 * with no host dependency, which is what lets the Hermes IIFE carry it.
 */
import {
  AxiomError,
  assertNever,
  canonicalizeRestricted,
  isUndetermined,
  liftOutcome,
} from '@azx-pbc/axiom-runtime';
import { evaluateExample } from '@azx-pbc/axiom-runtime/docs';
import type { DiagnosticCode, Outcome, RuntimeValue, WireValue } from '@azx-pbc/axiom-runtime';
import type { ExampleNode } from '@azx-pbc/axiom-runtime/docs';

/** What a documentation example declares its result to be. */
export type Expectation =
  | { readonly kind: 'value'; readonly value: WireValue }
  | { readonly kind: 'undetermined'; readonly value: 'UNKNOWN' | 'DEFERRED' }
  | { readonly kind: 'outcome'; readonly outcome: Outcome }
  | { readonly kind: 'error'; readonly code: DiagnosticCode };

/** One executable corpus vector, in the shape the corpus requires. */
export interface CorpusVector {
  /** The example's stable id: its page and heading-scoped anchor, `docs/expr/README.md#examples/1`. */
  readonly id: string;
  readonly expr: string;
  /** The executable form of `expr`, so a target evaluates a vector without a parser. */
  readonly ast: ExampleNode;
  readonly expected: Expectation;
  readonly clauses: readonly string[];
}

/** The extracted documentation-example corpus. */
export interface DocExampleCorpus {
  readonly corpusId: string;
  readonly description: string;
  readonly vectors: readonly CorpusVector[];
}

/** One vector whose execution did not produce its declared result. */
export interface CorpusFailure {
  readonly id: string;
  readonly detail: string;
}

/** One vector executed, with its declared result and what it actually produced. */
export interface CorpusResult {
  readonly id: string;
  readonly expr: string;
  /** The declared result, in the corpus notation. */
  readonly expected: string;
  /** What running the vector produced, in the same notation. */
  readonly actual: string;
  readonly satisfied: boolean;
}

/** Every vector executed, and the ones that did not behave as documented. */
export interface CorpusRun {
  readonly corpusId: string;
  readonly results: readonly CorpusResult[];
  readonly failures: readonly CorpusFailure[];
}

function describeValue(value: RuntimeValue): string {
  return isUndetermined(value) ? value.undetermined : canonicalizeRestricted(value);
}

/** The result of executing one vector: the value it produced, or the refusal it raised. */
type VectorOutcome =
  | { readonly kind: 'produced'; readonly value: RuntimeValue }
  | { readonly kind: 'raised'; readonly error: unknown };

/** Executes one vector's compiled expression against the runtime. */
function runVector(vector: CorpusVector): VectorOutcome {
  try {
    return { kind: 'produced', value: evaluateExample(vector.ast) };
  } catch (error) {
    return { kind: 'raised', error };
  }
}

/** The outcome in the corpus notation, so two engines' results compare as text. */
function describeOutcome(outcome: VectorOutcome): string {
  return outcome.kind === 'produced' ? describeValue(outcome.value) : describeThrown(outcome.error);
}

/** The declared result in the notation a failure message reports it in. */
function describeExpectation(expected: Expectation): string {
  switch (expected.kind) {
    case 'value':
      return canonicalizeRestricted(expected.value);
    case 'undetermined':
      return expected.value;
    case 'outcome':
      return expected.outcome;
    case 'error':
      return `error(${expected.code})`;
  }
}

function describeThrown(error: unknown): string {
  if (error instanceof AxiomError) return `error(${error.code}: ${error.message})`;
  return error instanceof Error ? error.message : String(error);
}

function satisfiesExpectation(expected: Expectation, outcome: VectorOutcome): boolean {
  if (expected.kind === 'error') {
    return (
      outcome.kind === 'raised' &&
      outcome.error instanceof AxiomError &&
      outcome.error.code === expected.code
    );
  }
  if (outcome.kind === 'raised') return false;
  const actual = outcome.value;
  switch (expected.kind) {
    case 'value':
      return (
        !isUndetermined(actual) &&
        canonicalizeRestricted(actual) === canonicalizeRestricted(expected.value)
      );
    case 'undetermined':
      return isUndetermined(actual) && actual.undetermined === expected.value;
    case 'outcome':
      return (
        (typeof actual === 'boolean' || isUndetermined(actual)) &&
        liftOutcome(actual) === expected.outcome
      );
    default:
      return assertNever(expected);
  }
}

/** Executes every vector, reports each result, and names each one that drifted. */
export function runCorpus(corpus: DocExampleCorpus): CorpusRun {
  const results: CorpusResult[] = [];
  const failures: CorpusFailure[] = [];
  for (const vector of corpus.vectors) {
    const outcome = runVector(vector);
    const expected = describeExpectation(vector.expected);
    const actual = describeOutcome(outcome);
    const satisfied = satisfiesExpectation(vector.expected, outcome);
    results.push({ id: vector.id, expr: vector.expr, expected, actual, satisfied });
    if (satisfied) continue;
    const verb = outcome.kind === 'raised' ? 'raised' : 'produced';
    failures.push({ id: vector.id, detail: `expected ${expected} but ${verb} ${actual}` });
  }
  return { corpusId: corpus.corpusId, results, failures };
}

/** Executes every vector and reports each one that did not behave as documented. */
export function executeCorpus(corpus: DocExampleCorpus): readonly CorpusFailure[] {
  return runCorpus(corpus).failures;
}
