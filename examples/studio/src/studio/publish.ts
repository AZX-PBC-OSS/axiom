import { buildDocument, reviewDocument } from '@azx-pbc/axiom-builder';
import type {
  AuthoredDatasetDocument,
  AuthoringDocument,
  BuildDocumentOptions,
  DatasetInput,
  DatasetSource,
  DocumentReview,
  PublishedBaseline,
  ReviewDocumentOptions,
} from '@azx-pbc/axiom-builder';
import { verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type {
  CompileResult,
  PublishGap,
  PublishVerification,
  ScenarioSuiteDocument,
  SchemaDiagnostic,
} from '@azx-pbc/axiom-compiler';
import type { CompiledField, CompiledSchema, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { classifyBuildDiagnostics } from './translation-work.js';

/**
 * The publish gate, which is two questions the compiler answers in order.
 *
 * `buildDocument` is the strict build: every declared locale complete, every reference resolved,
 * every table the document pins supplied — the artifact a device receives. A draft that fails it
 * has no revision to publish, and the studio paints the diagnostics rather than a verdict.
 *
 * One refusal is not a defect: an entry a declared locale has no text for. That is translation
 * work the author already knows about, so it is its own attempt kind rather than a list of form
 * problems. The build still refused — the artifact genuinely lacks the text — but the Studio can
 * present the count where a translator is asked for it, without painting a question as broken.
 *
 * `verifyPublishReadiness` is the evidence question, asked of the artifact the build produced:
 * each rule's firing table proved by a case that ran. It is asked here exactly as the CLI asks it,
 * with the suites the author captured or imported, so a green studio and a green `axiom-cli test`
 * cannot disagree.
 */
export type PublishAttempt =
  | { readonly kind: 'refused'; readonly diagnostics: readonly SchemaDiagnostic[] }
  | {
      /**
       * The strict build refused only because declared languages have no text.
       *
       * `notes` are the compiler's own completeness findings; the work list itself is derived
       * from the document by `translationWork`.
       */
      readonly kind: 'needs_translation';
      readonly notes: readonly SchemaDiagnostic[];
    }
  | {
      readonly kind: 'not_ready';
      readonly verification: {
        readonly ready: false;
        readonly gaps: readonly PublishGap[];
      };
    }
  | {
      readonly kind: 'ready';
      readonly verification: Extract<PublishVerification, { readonly ready: true }>;
      readonly artifact: CompiledSchema;
    };

/** Whether a table input is a live store rather than the immutable document it holds. */
function isDatasetSource(input: DatasetInput): input is DatasetSource {
  return 'getState' in input && typeof input.getState === 'function';
}

/** The immutable table document a build reads from one authored document or live store. */
function tableDocumentOf(input: DatasetInput): AuthoredDatasetDocument {
  return isDatasetSource(input) ? input.getState().document : input;
}

/**
 * The inputs a build reads besides the document, in a fixed order so two calls compare.
 *
 * A table store is live, but its document is an immutable snapshot. Comparing the store or its
 * containing array would reuse an artifact after an edit; comparing each current document keeps
 * both halves of the cache contract.
 */
function buildInputs(options: BuildDocumentOptions): readonly unknown[] {
  return [
    options.target,
    options.producerVersion,
    ...(options.tables?.map(tableDocumentOf) ?? []),
    options.datasets,
  ];
}

/** One held compile, with the document and the inputs it answered. */
interface HeldCompile<T> {
  readonly document: AuthoringDocument;
  readonly inputs: readonly unknown[];
  readonly value: T;
}

/** Whether two input lists name the same declarations, by identity. */
function sameInputs(left: readonly unknown[], right: readonly unknown[]): boolean {
  return left.length === right.length && left.every((entry, at) => entry === right[at]);
}

/** Whether a slot already answers this document and these inputs. */
function answers<T>(
  slot: HeldCompile<T> | undefined,
  document: AuthoringDocument,
  inputs: readonly unknown[],
): slot is HeldCompile<T> {
  return slot !== undefined && slot.document === document && sameInputs(slot.inputs, inputs);
}

/**
 * The last build this session asked for, and the document and inputs it answered.
 *
 * A build is a pure function of the document and the declarations it supplies, and a document is
 * an immutable snapshot, so the same document answers the same artifact. Holding it is what keeps
 * the artifact's *identity* a fact of the document rather than of the render that asked for it:
 * React may discard a `useMemo`, and the React binding keys a form session on the artifact and
 * refuses a provider handed a different object.
 *
 * **One slot, not a map.** This was a `WeakMap` keyed by every document the session saw, and the
 * store retains one document per undo step: two hundred steps then retained two hundred compiled
 * artifacts. Only the document asked about next can reuse a build, so one slot answers every reuse
 * a session can offer and a second document replaces it rather than filing a second entry. Asking
 * again about an older document compiles again, which is the price of a bound that does not grow
 * with the history.
 */
let heldBuild: HeldCompile<CompileResult> | undefined;

/** The strict artifact of a document, or the reasons there is none. */
export function buildDraft(
  document: AuthoringDocument,
  options: BuildDocumentOptions = {},
): CompileResult {
  const inputs = buildInputs(options);
  if (answers(heldBuild, document, inputs)) return heldBuild.value;
  const value = buildDocument(document, options);
  heldBuild = { document, inputs, value };
  return value;
}

/** The last review this session asked for, for the same reason one build is held. */
let heldReview: HeldCompile<DocumentReview> | undefined;

/**
 * One review per document, because a review compiles the document the preview also builds.
 *
 * Two reviews of one document are two artifacts with the same content and different identities,
 * and a caller that hands the artifact to the React binding needs the one its form session was
 * opened over. The document, not the render, decides which it is, and one slot bounds what that
 * costs.
 */
export function reviewedDocument(
  document: AuthoringDocument,
  options: ReviewDocumentOptions = {},
): DocumentReview {
  const inputs = [
    ...buildInputs(options),
    options.published,
    options.diff,
    options.suites,
    options.verify,
  ];
  if (answers(heldReview, document, inputs)) return heldReview.value;
  const value = reviewDocument(document, options);
  heldReview = { document, inputs, value };
  return value;
}

/**
 * A build refusal as the attempt the Studio paints.
 *
 * Findings about a declaration stay errors. Completeness findings become translation notes, and a
 * refusal that holds nothing else is the distinct `needs_translation` arm, so no error count
 * includes a sentence nobody has written yet.
 */
export function refusalAttempt(
  document: AuthoringDocument,
  diagnostics: readonly SchemaDiagnostic[],
): PublishAttempt {
  const split = classifyBuildDiagnostics(document, diagnostics);
  if (split.errors.length === 0 && split.notes.length > 0) {
    return { kind: 'needs_translation', notes: split.notes };
  }
  return {
    kind: 'refused',
    diagnostics: split.errors.length > 0 ? split.errors : diagnostics,
  };
}

/** What the publish gate reads beyond the document's own declarations. */
export interface PublishDraftOptions {
  /** The suites the publish verdict executes; omitted runs the artifact's embedded vectors. */
  readonly suites?: readonly ScenarioSuiteDocument[];
  /** The tables this host holds, so a pinned lookup rule can be checked and built. */
  readonly tables?: readonly DatasetInput[];
  /** The table documents the evidence run installs, so a lookup rule can be evaluated. */
  readonly verifyDatasets?: readonly LookupTableDocument[];
  /** The tier the artifact is for; the server artifact is the default. */
  readonly target?: 'client' | 'server';
}

/** Builds the draft and answers the publish verdict, or the build refusal that precedes it. */
export function publishDraft(
  document: AuthoringDocument,
  options: PublishDraftOptions = {},
): PublishAttempt {
  const built = buildDraft(document, {
    ...(options.tables === undefined ? {} : { tables: options.tables }),
    ...(options.target === undefined ? {} : { target: options.target }),
  });
  if (!built.ok) return refusalAttempt(document, built.diagnostics);
  const verification = verifyPublishReadiness(built.schema, {
    ...(options.suites === undefined ? {} : { suites: options.suites }),
    ...(options.verifyDatasets === undefined ? {} : { datasets: options.verifyDatasets }),
  });
  return verification.ready
    ? { kind: 'ready', verification, artifact: built.schema }
    : { kind: 'not_ready', verification };
}

/** Every field id a compiled artifact declares, at any nesting level. */
function compiledFieldIds(fields: readonly CompiledField[]): readonly string[] {
  const found: string[] = [];
  for (const field of fields) {
    found.push(field.fieldId);
    if (field.fields !== undefined) found.push(...compiledFieldIds(field.fields));
  }
  return found;
}

/**
 * The baseline a host records for a revision it published.
 *
 * The store reads published-ness from the intersection of this set and the draft's own
 * declarations, so the baseline is the compiled artifact's field ids and the edition it states —
 * the one fact the studio cannot derive from the draft in front of it. It is built from the
 * compiled revision rather than from the fixture's authored text, because the artifact is what a
 * device reads.
 */
export function publishedBaseline(schema: CompiledSchema): PublishedBaseline {
  return {
    schemaVersion: schema.schemaVersion,
    fields: compiledFieldIds(schema.fields),
    rules: (schema.rules ?? []).map((rule) => rule.ruleId),
  };
}
