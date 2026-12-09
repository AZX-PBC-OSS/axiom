import { verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type {
  CompileResult,
  PublishVerification,
  ScenarioSuiteDocument,
} from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument } from '../schema/document.js';
import type { BuildDocumentOptions } from './build.js';
import { buildDocument } from './build.js';
import type { DiffAgainstCompiledOptions, PublishedDiffResult } from './diff.js';
import { diffAgainstCompiled } from './diff.js';

/**
 * One compile, every verdict a publish panel asks for.
 *
 * The panel needs three answers about one draft: does it build, what would publishing it change,
 * and does its evidence support publishing. Each of the builder's older entries compiled the
 * draft for its own answer, so a Studio paid three compiles per edit. This entry compiles once —
 * through `buildDocument`, with the draft's own pinned tables — and derives the diff from that
 * artifact. `compilePreview` remains a compile of its own, because it compiles a single-locale
 * fallback the strict build cannot use; a host that shows a preview and a review therefore pays
 * two compiles, not three.
 */
export interface ReviewDocumentOptions extends BuildDocumentOptions {
  /** The artifact the host serves, so the review can say what publishing the draft would change. */
  readonly published?: CompiledSchema | undefined;
  /** The classifier, catalogue and upcasters `diffAgainstPublished` reads. */
  readonly diff?: DiffAgainstCompiledOptions | undefined;
  /**
   * The scenario suites the publish verdict executes. Stating a list asks for a verdict even when
   * it is empty; omitting both this and `verify` skips the evidence walk.
   */
  readonly suites?: readonly ScenarioSuiteDocument[] | undefined;
  /** Ask for the publish verdict over the artifact's own vectors when no suites are supplied. */
  readonly verify?: boolean | undefined;
}

/** What one compile says about a draft. */
export interface DocumentReview {
  /** The strict build; its diagnostics are the reason there is no diff or verdict. */
  readonly build: CompileResult;
  /** The revision diff, when the caller supplied a published artifact and the build succeeded. */
  readonly diff?: PublishedDiffResult;
  /** The publish verdict, when the caller asked for one and the build succeeded. */
  readonly readiness?: PublishVerification;
}

/** Compiles a draft once and reads its publish diff and evidence verdict off that artifact. */
export function reviewDocument(
  document: AuthoringDocument,
  options: ReviewDocumentOptions = {},
): DocumentReview {
  const build = buildDocument(document, options);
  if (!build.ok) return { build };
  const schema = build.schema;
  return {
    build,
    ...(options.published === undefined
      ? {}
      : { diff: diffAgainstCompiled(options.published, schema, options.diff ?? {}) }),
    ...(options.verify === true || options.suites !== undefined
      ? {
          readiness: verifyPublishReadiness(
            schema,
            options.suites === undefined ? {} : { suites: options.suites },
          ),
        }
      : {}),
  };
}
