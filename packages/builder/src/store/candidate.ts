import {
  compile,
  compileInspected,
  inspectSchemaDocument,
  layoutShapeContext,
  layoutShapeErrors,
  readLayout,
} from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument } from '../schema/document.js';
import { serializeDocument } from '../schema/document.js';
import type { HeldPreviewArtifact } from '../preview/held.js';
import { heldCompile, holdPreviewArtifact } from '../preview/held.js';
import { noteCandidateCompile } from './measurement.js';
import type { AuthoringRefusal } from './refusals.js';
import { authoringRefusal, closedShapeRefusal } from './refusals.js';

/**
 * The gate a candidate document passes before it becomes the store's state.
 *
 * The hard refusals are the compiler's own predicates, not a second copy of them: the compiled
 * document's inspection (`inspectSchemaDocument`, whose closed-shape walk this gate states as
 * refusals), the layout's grammar, C11 and column arithmetic (`layoutShapeErrors`), and the
 * structural codes of the whole compile's verdict.
 *
 * The layout pass runs **between** the inspection and the compile, and that order is load bearing
 * rather than an optimisation. `checkSchema` is `compile()` as one call, and its stages stop at
 * the first that fails: a draft with a missing translation fails the catalogue stage and never
 * reaches the layout walk, so its verdict says nothing about an illegal placement. The store's
 * drafts carry missing translations almost all the time, so relying on the verdict alone would
 * admit exactly the layouts this gate exists to refuse. The inspection's diagnostics are read
 * here for the same reason and in the documented stage order: a closed-shape refusal first (the
 * document cannot be walked), then the layout, then the compile's other hard codes.
 *
 * The inspection is also the compile's own first stage, so an accepted one is handed back to the
 * compiler instead of being parsed and validated a second time: the authored document is checked
 * once per candidate, not once by each stage. The refusal this gate states first is the
 * closed-shape walk's own (`Inspection.closedShape`), not the compile's reported rendering of it:
 * a curated member check replaces the metaschema clause it restates with a reason that names the
 * member and the repair, and the gate's answer is the clause — the same refusal it stated when it
 * ran that walk itself rather than reading the compile's report.
 *
 * Everything the compile reports that is *not* one of those is a diagnostic: a draft may hold an
 * unfinished expression, an unresolved reference, a cycle or a missing translation, and the store
 * accepts it while reporting exactly what is wrong. That is the soft-acceptance half of the
 * contract — the author is mid-edit, and a store that refused every intermediate state could not
 * be typed into.
 */

/** The refusal a structural layout diagnostic earns, decided by the structured reason it states. */
function layoutRefusal(diagnostic: SchemaDiagnostic): AuthoringRefusal {
  switch (diagnostic.layoutReason) {
    case 'c11':
      return authoringRefusal('C11_VIOLATION', diagnostic.path, diagnostic.detail);
    case 'columns':
      return authoringRefusal('COLUMN_OVERFLOW', diagnostic.path, diagnostic.detail);
    case 'duplicate_field':
    case 'duplicate_step':
      return authoringRefusal('DUPLICATE_ID', diagnostic.path, diagnostic.detail);
    case 'unknown_kind':
    case 'containment':
    case 'foreign_member':
    case 'tone':
    case 'field_missing':
    case 'section_anchor':
    case 'gate_reference':
    case 'summary_field':
      return authoringRefusal('INVALID_LAYOUT', diagnostic.path, diagnostic.detail);
    case undefined:
      // A structural layout diagnostic with no reason predates the structured field; the
      // layout walk is the authority and it now states one, so this arm is the total default.
      return authoringRefusal('INVALID_LAYOUT', diagnostic.path, diagnostic.detail);
    default:
      return assertNever(diagnostic.layoutReason);
  }
}

/**
 * The refusal a hard compile diagnostic earns, or `undefined` when a draft may carry it.
 *
 * Every code of the closed set is listed, the soft half included: a code the compiler adds is a
 * typecheck failure here rather than a diagnostic that silently commits a document the store was
 * meant to refuse.
 */
function hardRefusal(diagnostic: SchemaDiagnostic): AuthoringRefusal | undefined {
  switch (diagnostic.code) {
    case 'JSON_INGEST_ERROR':
    case 'YAML_INGEST_ERROR':
    case 'INVALID_CONTROL':
    case 'INVALID_ROW_KEY':
    case 'INVALID_RULE_SCOPE':
      return authoringRefusal('INVALID_STRUCTURE', diagnostic.path, diagnostic.detail);
    case 'SCHEMA_INVALID':
      return closedShapeRefusal(diagnostic);
    case 'DUPLICATE_IDENTIFIER':
      return authoringRefusal('DUPLICATE_ID', diagnostic.path, diagnostic.detail);
    case 'LAYOUT_STRUCTURE':
      return layoutRefusal(diagnostic);
    // The soft half: a draft may carry each of these while the author works, so the store
    // commits the state and reports the diagnostic on it.
    case 'DUPLICATE_WRITER':
    case 'CYCLE_DETECTED':
    case 'SIGNATURE_COVERAGE':
    case 'INVALID_TEST_VALUE':
    case 'UNRESOLVED_MESSAGE_KEY':
    case 'MESSAGE_LOCALE':
    case 'DATASET_DECLARATION_MISSING':
    case 'MESSAGE_COMPILE_ERROR':
    case 'MESSAGE_BINDING':
    case 'RULE_REFERENCE':
    case 'UNKNOWN_OPTION':
    case 'PRIMARY_SELECTION':
    case 'EXPR_PARSE_ERROR':
    case 'TYPE_MISMATCH':
    case 'UNKNOWN_IDENTIFIER':
    case 'MONEY_ARITHMETIC':
    case 'PATTERN_UNSUPPORTED':
    case 'COST_BUDGET_EXCEEDED':
    case 'TABLE_NOT_DECLARED':
    case 'OVERLAY_REFUSED':
    case 'CAPABILITY_REFUSED':
    case 'INVALID_CONSTANT_EXPRESSION':
      return undefined;
    default:
      return assertNever(diagnostic.code);
  }
}

/** Only the hard diagnostics of one compile, each as the refusal it earns. */
function firstHardRefusal(diagnostics: readonly SchemaDiagnostic[]): AuthoringRefusal | undefined {
  for (const diagnostic of diagnostics) {
    const refusal = hardRefusal(diagnostic);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/** Whether a candidate document may become the store's state, and what it reports if so. */
export type CandidateCheck =
  | {
      readonly ok: true;
      readonly diagnostics: readonly SchemaDiagnostic[];
      /**
       * The artifact the compile produced, with the source it read, when the candidate compiled.
       * A draft the compile refuses as a whole (a missing translation) has none.
       */
      readonly artifact: HeldPreviewArtifact | undefined;
    }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

/**
 * Checks one candidate: the compiled document's inspection, the layout walk between it and the
 * compile, then the compile whose diagnostics the state carries.
 *
 * The inspection comes first for the reason the module states — a document whose closed shape is
 * wrong cannot be walked by the semantic stages, and one that fails the catalogue stage never
 * reaches the layout walk inside `compile()`. An inspection that finds only soft reasons is not a
 * refusal: the layout pass still runs before the draft is accepted, which is the state an author
 * types in.
 */
export function checkCandidate(document: AuthoringDocument): CandidateCheck {
  const source = serializeDocument(document);
  const inspection = inspectSchemaDocument(source);
  if (!inspection.ok) {
    // The stage order the compile documents, read from one fusion of its first stage: the
    // closed-shape walk's own first reason, then the layout, then the compile's remaining hard
    // codes.
    const closedFirst = inspection.closedShape[0];
    if (closedFirst !== undefined) {
      return { ok: false, refusal: closedShapeRefusal(closedFirst) };
    }
    const layoutFirst = layoutShapeErrors(readLayout(document), layoutShapeContext(document))[0];
    if (layoutFirst !== undefined) return { ok: false, refusal: layoutRefusal(layoutFirst) };
    const hard = firstHardRefusal(inspection.diagnostics);
    if (hard !== undefined) return { ok: false, refusal: hard };
    return { ok: true, diagnostics: inspection.diagnostics, artifact: undefined };
  }

  const layoutFirst = layoutShapeErrors(readLayout(document), layoutShapeContext(document))[0];
  if (layoutFirst !== undefined) return { ok: false, refusal: layoutRefusal(layoutFirst) };

  // The accepted inspection is the compile's own first stage, kept as the artifact instead of
  // discarded: the preview of the state this candidate becomes evaluates it rather than
  // compiling the draft again.
  noteCandidateCompile();
  const checked = compileInspected(inspection);
  if (checked.ok) {
    return {
      ok: true,
      diagnostics: [],
      artifact: { source, schema: checked.schema, result: checked },
    };
  }
  const refusal = firstHardRefusal(checked.diagnostics);
  if (refusal !== undefined) return { ok: false, refusal };
  return { ok: true, diagnostics: checked.diagnostics, artifact: undefined };
}

/**
 * The diagnostics a starting document reports, and the artifact it files for the state it opens.
 *
 * A caller may hand the store a document it did not build; the state must describe what a build
 * would say about it, so this reads the compile's whole verdict, including a hard reason, which
 * the caller sees here rather than only on the first dispatch that is refused.
 *
 * The compile is the default one a build runs, which is also the one a preview runs when it needs
 * no locale fallback: the server tier, the compiler's own producer, no table declarations. An
 * accepted draft files its artifact in the one-slot hold, so the preview and the build of the
 * state this store opens evaluate the verdict computed here; a draft whose own source the hold
 * already answers for reuses it rather than compiling again. A refused draft states its
 * diagnostics and files nothing, so a hold an earlier document owns keeps answering for that
 * document.
 */
export function initialDiagnostics(document: AuthoringDocument): readonly SchemaDiagnostic[] {
  const source = serializeDocument(document);
  // A verdict held for this exact draft is the one this open would compute, so the state reports
  // no diagnostics and keeps that verdict for the preview and the build of the state it opens.
  if (heldCompile(document, source) !== undefined) return [];
  const checked = compile(source);
  if (!checked.ok) return checked.diagnostics;
  holdPreviewArtifact(document, { source, schema: checked.schema, result: checked });
  return [];
}
