/**
 * The Hermes V1 corpus runner.
 *
 * This module is the whole of what the single-file bundle executes: the compiled
 * walking-skeleton artifact, the golden report it must reproduce byte for byte, a
 * non-ASCII UTF-8 vector, the CLDR plural rules and compiled message rendering the
 * runtime carries instead of `Intl`, and every extracted documentation example. It has
 * no host dependency — no `fs`, no clock, no locale database — which is what lets the
 * same bytes come out of Node 26 and out of the Hermes release React Native 0.88.1 pins,
 * built the way React Native builds it (`tools/hermes-ci.sh`). The same bundle also runs
 * with `globalThis.Intl` deleted, which is a host with no locale database at all.
 *
 * A vector that does not behave as declared fails the run, on both engines alike: a
 * report printed over a drifted result would be a claim, not a check.
 */
import {
  AxiomError,
  canonicalizeRestricted,
  evaluate,
  sha256Hex,
  toContextRoots,
} from '@azx-pbc/axiom-runtime';
import { cardinalCategory, formatMessage } from '@azx-pbc/axiom-runtime/messages';
import type {
  CompiledMessage,
  CompiledSchema,
  ContextRoot,
  EvaluationEnv,
  EvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type { PluralCategory } from '@azx-pbc/axiom-runtime/messages';
import { runCorpus } from './doc-examples.js';
import type { CorpusResult, DocExampleCorpus } from './doc-examples.js';
import { schemaVectorProblems } from './schema-expectation.js';
import type { SchemaVectorCase } from './schema-expectation.js';

/** The walking skeleton the bundle evaluates, beside the golden report it must produce. */
export interface HermesWalkingSkeleton {
  readonly schema: CompiledSchema;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  /** Restricted canonical JSON of the golden report, computed outside the engine. */
  readonly expectedReportJson: string;
  readonly expectedReportHash: string;
}

/** One golden corpus vector: the artifact, the request, and the report it must produce. */
export interface CorpusCase {
  readonly vectorId: string;
  readonly schema: CompiledSchema;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  /** Restricted canonical JSON of the golden report, computed outside the engine. */
  readonly expectedReportJson: string;
  readonly expectedReportHash: string;
}

/** One documented whole-document pattern, compiled at build time with the claim it makes. */
export interface SchemaCase extends SchemaVectorCase {
  readonly id: string;
}

/**
 * One case an adopter's own document declares, compiled for the device at build time.
 *
 * The artifact is the document compiled with `target: 'client'`, so the device evaluates exactly
 * the document it would ship. A client artifact keeps the cases of its client-tier rules, and the
 * build refuses a case that does not hold on it; the hash the bundle carries is the report that
 * held, so the device leg is a reproduction rather than a second judgement.
 */
export interface AdoptedCase {
  readonly ruleId: string;
  readonly caseId: string;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  /** Restricted canonical report hash the case must reproduce on the device. */
  readonly expectedReportHash: string;
}

/** One adopted document: the artifact it compiles to and the cases the device must reproduce. */
export interface AdoptedDocument {
  /** The document's path, relative to the repository root, so a failure names the file. */
  readonly document: string;
  readonly schema: CompiledSchema;
  readonly cases: readonly AdoptedCase[];
}

/** A non-ASCII string whose UTF-8 SHA-256 an independent implementation computed. */
export interface Utf8Vector {
  readonly text: string;
  readonly sha256: string;
}

/**
 * One fixed host context, declared and supplied nested, that the device converts.
 *
 * `toContextRoots()` is a host-side helper, so the parity risk is that it reads a dotted
 * declaration, copies a structured leaf, or assigns a key in a way that only Node provides.
 * Carrying one witness in the bundle makes the device prove the conversion it performs, and the
 * Node leg pins the exact flat record it must produce. The declarations mix both authored
 * spellings (`context.` present and absent) because both reach the artifact the same way.
 */
export interface ContextRootsWitness {
  readonly declarations: readonly ContextRoot[];
  /** The nested host object, which supplies both nested and flat keys. */
  readonly input: Readonly<Record<string, unknown>>;
}

/** One CLDR cardinal category the engine must resolve from `make-plural` alone. */
export interface PluralCase {
  readonly locale: string;
  readonly count: string;
}

/** One rendering of the corpus message, which must not consult a locale database. */
export interface MessageCase {
  readonly locale: string;
  readonly count: number;
}

/** Everything the bundle executes. Assembled at build time from the repository corpus. */
export interface HermesCorpus {
  readonly corpusId: string;
  readonly walkingSkeleton: HermesWalkingSkeleton;
  /** Every golden vector the manifest registers, with its expected report. */
  readonly vectors: readonly CorpusCase[];
  readonly utf8: readonly Utf8Vector[];
  readonly contextRoots: ContextRootsWitness;
  readonly plural: readonly PluralCase[];
  readonly message: CompiledMessage;
  readonly messages: readonly MessageCase[];
  readonly docExamples: DocExampleCorpus;
  /** Every documented schema pattern, compiled, so the device needs no compiler. */
  readonly schemaVectors: readonly SchemaCase[];
  /**
   * Every adopted document, compiled for the device, with the cases its client-tier rules carry.
   * Empty unless the bundle was built with `--from`.
   */
  readonly documents: readonly AdoptedDocument[];
}

/** The report the bundle prints, as canonical JSON. */
export interface HermesCorpusReport {
  readonly corpusId: string;
  readonly walkingSkeleton: {
    readonly reportHash: string;
    readonly reportJson: string;
  };
  readonly vectors: readonly {
    readonly vectorId: string;
    readonly reportHash: string;
  }[];
  readonly utf8: readonly { readonly text: string; readonly sha256: string }[];
  /** The flat record `toContextRoots()` produced from the carried witness. */
  readonly contextRoots: Readonly<Record<string, unknown>>;
  readonly plural: readonly {
    readonly locale: string;
    readonly count: string;
    readonly category: PluralCategory;
  }[];
  readonly messages: readonly {
    readonly locale: string;
    readonly count: number;
    readonly text: string;
  }[];
  readonly docExamples: readonly CorpusResult[];
  readonly schemaVectors: readonly { readonly id: string; readonly satisfied: boolean }[];
  /** One line per adopted case: the document that declared it, the rule and the report it held. */
  readonly documents: readonly {
    readonly document: string;
    readonly ruleId: string;
    readonly caseId: string;
    readonly reportHash: string;
  }[];
}

function fail(detail: string): never {
  throw new Error(`hermes corpus: ${detail}`);
}

/**
 * The context a host hydrates from nested domain objects, declared the way an artifact declares
 * it, and the nested object the device converts with `toContextRoots()`.
 *
 * One declaration carries the `context.` prefix an authored artifact may state and one does not,
 * because both spellings reach the compiled artifact. The supplied object mixes a nested two-level
 * root, a flat root and a declared `record` root, so the witness proves the declaration-guided
 * walk, the leaf-first stop that keeps a structured value whole, and the prefix stripping in one
 * conversion whose flat result the Node leg pins.
 */
export const CONTEXT_ROOTS_WITNESS = {
  declarations: [
    { path: 'context.policy.exposure_cap', primitive: 'integer' },
    { path: 'subject.region', primitive: 'string' },
    { path: 'applicant', primitive: 'record' },
  ],
  input: {
    policy: { exposure_cap: 5_000_000 },
    'subject.region': 'US',
    applicant: { name: 'Aroha', tags: ['vip'] },
  },
} as const satisfies ContextRootsWitness;

/**
 * The flat record the carried witness converts to, or a corpus failure naming what refused it.
 */
function convertContextWitness(witness: ContextRootsWitness): Readonly<Record<string, unknown>> {
  let roots: Readonly<Record<string, unknown>> | undefined;
  try {
    roots = toContextRoots({ context: { roots: witness.declarations } }, witness.input);
  } catch (error) {
    if (error instanceof AxiomError) {
      fail(`the context-root witness was refused at ${error.path}: ${error.detail}`);
    }
    throw error;
  }
  if (roots === undefined) fail('the context-root witness carries no record');
  return roots;
}

/**
 * Runs every vector. The returned text is restricted canonical JSON, so the two engines'
 * stdout differ only if a value differs, never because a key was written in another order.
 */
export function runHermesCorpus(corpus: HermesCorpus): string {
  const { schema, input, env, expectedReportJson, expectedReportHash } = corpus.walkingSkeleton;
  const report = evaluate(schema, input, env);
  const reportJson = canonicalizeRestricted(report);
  if (report.reportHash !== expectedReportHash) {
    fail(
      `walking skeleton reportHash ${report.reportHash} is not the golden ${expectedReportHash}`,
    );
  }
  if (reportJson !== expectedReportJson) {
    fail(
      `walking skeleton report is not the golden report:\n  expected ${expectedReportJson}\n  produced ${reportJson}`,
    );
  }

  // Every golden vector is evaluated on the device engine and must reproduce the bytes the
  // oracle derived: a report the bundle prints without checking would be a claim, not a check.
  const vectors = corpus.vectors.map((vector) => {
    const report = evaluate(vector.schema, vector.input, vector.env);
    if (report.reportHash !== vector.expectedReportHash) {
      fail(
        `${vector.vectorId}: reportHash ${report.reportHash} is not the golden ${vector.expectedReportHash}`,
      );
    }
    const reportJson = canonicalizeRestricted(report);
    if (reportJson !== vector.expectedReportJson) {
      fail(`${vector.vectorId}: the report is not the golden report`);
    }
    return { vectorId: vector.vectorId, reportHash: report.reportHash };
  });

  const utf8 = corpus.utf8.map((vector) => {
    const digest = sha256Hex(vector.text);
    if (digest !== vector.sha256) {
      fail(`sha256 of ${JSON.stringify(vector.text)} is ${digest}, not ${vector.sha256}`);
    }
    return { text: vector.text, sha256: digest };
  });

  const contextRoots = convertContextWitness(corpus.contextRoots);

  const plural = corpus.plural.map((vector) => ({
    locale: vector.locale,
    count: vector.count,
    category: cardinalCategory(vector.locale, vector.count),
  }));

  const messages = corpus.messages.map((vector) => ({
    locale: vector.locale,
    count: vector.count,
    text: formatMessage(corpus.message, vector.locale, { count: vector.count }),
  }));

  const docExamples = runCorpus(corpus.docExamples);
  if (docExamples.failures.length > 0) {
    fail(
      `documentation examples drifted:\n${docExamples.failures
        .map((failure) => `  ${failure.id}: ${failure.detail}`)
        .join('\n')}`,
    );
  }

  // The documented whole-document patterns are claims about reports no expression example can
  // state — gates, screens, hiding, datasets — so the device evaluates them too, against the
  // same judgement the documentation gate applies.
  const schemaVectors = corpus.schemaVectors.map((vector) => {
    const problems = schemaVectorProblems(vector);
    if (problems.length > 0) {
      fail(`schema vector ${vector.id} drifted: ${problems.join('; ')}`);
    }
    return { id: vector.id, satisfied: problems.length === 0 };
  });

  // The adopter's own cases run here on the device engine. The build proved each expectation
  // holds; the hash is what the same record must reproduce, so a report that drifted between
  // the build engine and this one is a failure rather than a printed claim.
  const documents = corpus.documents.flatMap((entry) =>
    entry.cases.map((testCase) => {
      const report = evaluate(entry.schema, testCase.input, testCase.env);
      if (report.reportHash !== testCase.expectedReportHash) {
        fail(
          `${entry.document}: case \`${testCase.caseId}\` on \`${testCase.ruleId}\` reports ${report.reportHash}, not the golden ${testCase.expectedReportHash}`,
        );
      }
      return {
        document: entry.document,
        ruleId: testCase.ruleId,
        caseId: testCase.caseId,
        reportHash: report.reportHash,
      };
    }),
  );

  const document: HermesCorpusReport = {
    corpusId: corpus.corpusId,
    walkingSkeleton: { reportHash: report.reportHash, reportJson },
    vectors,
    utf8,
    contextRoots,
    plural,
    messages,
    docExamples: docExamples.results,
    schemaVectors,
    documents,
  };
  return canonicalizeRestricted(document);
}

/**
 * The two host hooks the report reaches: Hermes provides `print`, Node provides `console`.
 * Naming neither `process` nor a Node built-in keeps the bundle free of host APIs, so the
 * bundle is the same artifact on both. Both are declared locally because the ES2023 floor
 * this module is type-checked against carries no host globals.
 */
declare const print: ((text: string) => void) | undefined;
declare const console: { readonly log: (text: string) => void };

export function emitReport(text: string): void {
  if (typeof print === 'function') {
    print(text);
    return;
  }
  console.log(text);
}
