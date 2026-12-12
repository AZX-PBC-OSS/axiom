import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringRefusal,
  DispatchOutcome,
  DocumentReview,
  EvidenceRepair,
  EvidenceSummary,
  PublishedDiffResult,
  SuggestedCase,
} from '@azx-pbc/axiom-builder';
import { declaredEvidenceRepairs, evidenceSummary } from '@azx-pbc/axiom-builder';
import type { CompileResult, ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import { verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useMemo } from 'react';
import { useStudioCopy } from '../copy.js';
import { PageFrame } from '../editor/PageFrame.js';
import { STUDIO_TABLES, STUDIO_TABLE_DOCUMENTS } from '../fixtures/tables.js';
import { PublishPanel } from '../publish-panel.js';
import { RefusalNotice } from '../refusal-view.js';
import type { CommandOutcome } from '../studio/authoring.js';
import type { StoredPublished, StoredPublishState } from '../studio/draft-storage.js';
import { machineTextBlocks } from '../studio/machine-text.js';
import type { MachineTextEvidence } from '../studio/machine-text.js';
import { buildDraft, refusalAttempt, reviewedDocument } from '../studio/publish.js';
import type { PublishAttempt } from '../studio/publish.js';
import { readinessFacts } from '../studio/readiness.js';
import type { ReadinessFact } from '../studio/readiness.js';
import type { DraftSession } from '../studio/session.js';
import type { TranslationWork } from '../studio/translation-work.js';
import type { HeaderGateState, PublishedEditionBadge } from './EditorHeader.js';

export interface PublishedSnapshot {
  readonly schema: CompiledSchema;
  readonly document: AuthoringDocument;
}

/** Rebuilds the published artifact a saved session held, or declines it if it no longer builds. */
export function hydratePublished(stored: StoredPublished | undefined):
  | {
      readonly host: PublishedSnapshot;
      readonly state: StoredPublishState;
    }
  | undefined {
  if (stored === undefined) return undefined;
  const built = buildDraft(stored.document, { tables: STUDIO_TABLES });
  if (!built.ok) return undefined;
  return { host: { schema: built.schema, document: stored.document }, state: stored.state };
}

export interface PublishReviewInput {
  readonly document: AuthoringDocument;
  readonly documentHash: string;
  readonly baselineHash: string | null;
  readonly initialDocument: AuthoringDocument;
  readonly baseline: CompileResult;
  readonly hostPublished: PublishedSnapshot | undefined;
  readonly publishIdentity: PublishedEditionBadge | undefined;
  readonly evidence: readonly ScenarioSuiteDocument[];
  /**
   * Whether this render paints the Publish tab, and so asks for the evidence walk's repairs.
   *
   * The walk synthesises candidate records for every missing rule branch, which no other panel
   * reads: the header's readiness badge, the checklist and `bumpAndPublish` all read
   * `verifyPublishReadiness`. Asking for it while the tab is hidden is work nobody sees.
   */
  readonly includeEvidenceRepairs: boolean;
  readonly machineText: MachineTextEvidence;
  readonly translation: TranslationWork;
  readonly session: DraftSession;
  readonly onApplyOutcome: (outcome: DispatchOutcome, announcement?: string) => CommandOutcome;
  readonly onAnnounce: (text: string) => void;
  readonly onClearAnnouncement: () => void;
  readonly onJumpToPublish: () => void;
  readonly onRecordPublished: (
    snapshot: PublishedSnapshot,
    behaviorHash: string,
    documentHash: string,
  ) => void;
}

export interface PublishReviewState {
  readonly review: DocumentReview;
  readonly evidenceCount: EvidenceSummary | undefined;
  readonly evidenceRepairs: readonly EvidenceRepair[];
  readonly publishAttempt: PublishAttempt;
  readonly diff: PublishedDiffResult | undefined;
  readonly strictSchema: CompiledSchema | undefined;
  readonly publishedDocument: AuthoringDocument;
  readonly readinessReport: readonly ReadinessFact[];
  readonly canPublish: boolean;
  readonly publishedEdition: PublishedEditionBadge | undefined;
  readonly nextEditionVersion: number | undefined;
  readonly gateState: HeaderGateState;
  readonly publishNow: () => void;
  readonly bumpAndPublish: (version: number) => void;
  readonly advanceEdition: (version: number) => void;
  readonly addEvidenceCases: (ruleId: string, cases: readonly SuggestedCase[]) => void;
  readonly addAllEvidenceCases: () => void;
}

/**
 * Derives the strict build review, publish readiness facts, revision diff, and publish/repair
 * actions shared by the editor header, scenarios panel, source panel, and publish tab.
 */
export function usePublishReview(input: PublishReviewInput): PublishReviewState {
  const copy = useStudioCopy();
  const {
    document,
    documentHash,
    baselineHash,
    initialDocument,
    baseline,
    hostPublished,
    publishIdentity,
    evidence,
    includeEvidenceRepairs,
    machineText,
    translation,
    session,
  } = input;

  const publishedDocument = hostPublished?.document ?? initialDocument;
  const publishedSchema = hostPublished?.schema ?? (baseline.ok ? baseline.schema : undefined);

  // One strict build answers the checklist, the revision diff and the publish gate; the evidence
  // verdict is asked separately so a captured suite re-runs without recompiling the document. It
  // is held stable while only the evidence changes, and it is the gate's input alone: the preview
  // compiles the draft for itself, because a draft missing a translation has no strict artifact.
  const review = useMemo(
    () =>
      reviewedDocument(document, {
        ...(publishedSchema === undefined ? {} : { published: publishedSchema }),
        tables: STUDIO_TABLES,
      }),
    [document, publishedSchema],
  );

  // A strict build refuses on missing text as well as on malformed declarations. `refusalAttempt`
  // keeps the two categories apart: card errors stay in the editor, translation notes go to the
  // Languages panel, and no error count is inflated by a sentence nobody has written yet.
  const readiness = useMemo(
    () =>
      review.build.ok
        ? verifyPublishReadiness(review.build.schema, {
            suites: evidence,
            datasets: STUDIO_TABLE_DOCUMENTS,
          })
        : undefined,
    [review.build, evidence],
  );

  // The exact embedded cases that close each declared gap: the gate names a branch and the
  // builder's own repair walk names the case that proves it.
  const evidenceCount = useMemo(
    () =>
      review.build.ok && readiness !== undefined
        ? evidenceSummary(review.build.schema, readiness)
        : undefined,
    [readiness, review.build],
  );

  const evidenceRepairs = useMemo(
    () =>
      includeEvidenceRepairs && review.build.ok
        ? declaredEvidenceRepairs(review.build.declaredEvidence, review.build.schema)
        : [],
    [includeEvidenceRepairs, review.build],
  );

  const publishAttempt: PublishAttempt = (() => {
    if (!review.build.ok) return refusalAttempt(review.build.diagnostics);
    if (readiness === undefined || !readiness.ready) {
      return { kind: 'not_ready', verification: readiness ?? { ready: false, gaps: [] } };
    }
    return { kind: 'ready', verification: readiness, artifact: review.build.schema };
  })();

  const diff: PublishedDiffResult | undefined = (() => {
    if (review.diff !== undefined) return review.diff;
    if (publishedSchema === undefined || review.build.ok) return undefined;
    // The review stops at the build, but the revision question still has an answer a panel can
    // state: the draft does not compile, and these are the reasons.
    return {
      kind: 'refused',
      refusal: { kind: 'draft_not_compiling', diagnostics: review.build.diagnostics },
    };
  })();

  const strictSchema = review.build.ok ? review.build.schema : undefined;

  // One facts array answers the header check and the checklist rows. A second derivation would
  // let the button say "ready" while a row says "fail", which is the inconsistency this replaces.
  const readinessReport = useMemo(
    () =>
      readinessFacts({
        document,
        attempt: publishAttempt,
        diff,
        schema: strictSchema,
        machine: machineText,
        translation,
      }),
    [document, publishAttempt, diff, strictSchema, machineText, translation],
  );

  const allChecksPass = readinessReport.every((fact) => fact.ok);

  // The badge's baseline is the published document's hash once one exists. One hash is read for
  // both "the draft is clean" and "this draft is the published one", so the two answers agree.
  const alreadyPublished =
    hostPublished !== undefined && baselineHash !== null && baselineHash === documentHash;

  // A draft the host has never published has no revision to compare against; that is the first
  // edition, not a failed comparison (the same reading `publishFrom` takes of an absent diff).
  const canPublish =
    !alreadyPublished &&
    allChecksPass &&
    review.build.ok &&
    readiness?.ready === true &&
    (diff === undefined || (diff.kind === 'diff' && diff.diff.verdict !== 'requires-migration'));

  const publishedEdition =
    alreadyPublished && publishIdentity !== undefined
      ? { edition: publishIdentity.edition, behaviorHash: publishIdentity.behaviorHash }
      : undefined;

  // The one revision refusal whose repair the header can perform itself.
  const nextEditionVersion =
    diff?.kind === 'refused' && diff.refusal.kind === 'version_not_advanced'
      ? diff.refusal.publishedVersion + 1
      : undefined;

  // The header must not claim "ready" while the revision comparison refuses the publish: the
  // gate's verdict and the revision's are two questions, and the action shows their conjunction.
  const gateState: HeaderGateState =
    publishAttempt.kind !== 'ready' || !allChecksPass
      ? publishAttempt.kind === 'ready' || publishAttempt.kind === 'needs_translation'
        ? 'blocked'
        : publishAttempt.kind
      : diff === undefined
        ? 'ready'
        : diff.kind === 'refused' || diff.diff.verdict === 'requires-migration'
          ? 'blocked'
          : 'ready';

  // The same one-slot review the hook itself holds, so the bumped revision is reviewed once: the
  // `setSchemaVersion` dispatch re-renders this hook with the advanced document, and that render
  // reads the review this call already compiled instead of compiling a second artifact.
  const reviewOf = (source: AuthoringDocument): DocumentReview =>
    reviewedDocument(source, {
      ...(publishedSchema === undefined ? {} : { published: publishedSchema }),
      tables: STUDIO_TABLES,
    });

  /**
   * Publishes one reviewed draft, or moves the author to the panel that states why it cannot.
   *
   * There is no optimistic success: every gate is re-read here, and the published edition and
   * behaviour hash are only stated once all of them answered yes. A failure changes nothing the
   * store holds; the review the panel already renders says which question failed.
   */
  const publishFrom = (source: AuthoringDocument, reviewed: DocumentReview): void => {
    if (!reviewed.build.ok) {
      input.onJumpToPublish();
      return;
    }
    const revisionDiff = reviewed.diff;
    if (
      revisionDiff !== undefined &&
      (revisionDiff.kind !== 'diff' || revisionDiff.diff.verdict === 'requires-migration')
    ) {
      input.onJumpToPublish();
      return;
    }
    const verification = verifyPublishReadiness(reviewed.build.schema, {
      suites: evidence,
      datasets: STUDIO_TABLE_DOCUMENTS,
    });
    if (!verification.ready) {
      input.onJumpToPublish();
      return;
    }
    if (machineTextBlocks(machineText)) {
      input.onAnnounce(copy.publish.machineTextBlocks(machineText.unwaived.length));
      input.onJumpToPublish();
      return;
    }
    input.onRecordPublished(
      { schema: reviewed.build.schema, document: source },
      revisionDiff === undefined ? verification.behaviorHash : revisionDiff.diff.draftBehaviorHash,
      canonicalHash(source),
    );
    input.onAnnounce(copy.publish.publishedEdition(source.schemaVersion));
  };

  const publishNow = (): void => publishFrom(document, review);

  /**
   * Starts a new edition without publishing it.
   *
   * A behaviour change states the edition it continues; the author advancing it is the repair
   * the gate names, and the publish decision stays a separate action the author takes once the
   * checklist is green.
   */
  const advanceEdition = (version: number): void => {
    input.onApplyOutcome(session.dispatch({ kind: 'setSchemaVersion', schemaVersion: version }));
  };

  /** The one repair a `version_not_advanced` refusal offers: advance, then publish the same draft. */
  const bumpAndPublish = (version: number): void => {
    const outcome = session.dispatch({ kind: 'setSchemaVersion', schemaVersion: version });
    if (!outcome.ok) {
      input.onClearAnnouncement();
      return;
    }
    const advanced = session.getState().document;
    publishFrom(advanced, reviewOf(advanced));
  };

  /** Writes the embedded cases the evidence walk names in one atomic batch. */
  const addEvidenceCases = (ruleId: string, cases: readonly SuggestedCase[]): void => {
    if (cases.length === 0) return;
    input.onApplyOutcome(
      session.dispatchAll(
        cases.map((suggested) => ({
          kind: 'addRuleTestCase',
          ruleId,
          testCase: {
            caseId: suggested.caseId,
            expected: suggested.expected,
            values: suggested.values,
          },
        })),
      ),
    );
  };

  /** Every suggested case in one atomic action: a new rule set is a set, not N separate repairs. */
  const addAllEvidenceCases = (): void => {
    const commands: AuthoringCommand[] = evidenceRepairs.flatMap((repair) =>
      repair.testCases.map((suggested) => ({
        kind: 'addRuleTestCase',
        ruleId: repair.ruleId,
        testCase: {
          caseId: suggested.caseId,
          expected: suggested.expected,
          values: suggested.values,
        },
      })),
    );
    if (commands.length === 0) return;
    input.onApplyOutcome(session.dispatchAll(commands));
  };

  return {
    review,
    evidenceCount,
    evidenceRepairs,
    publishAttempt,
    diff,
    strictSchema,
    publishedDocument,
    readinessReport,
    canPublish,
    publishedEdition,
    nextEditionVersion,
    gateState,
    publishNow,
    bumpAndPublish,
    advanceEdition,
    addEvidenceCases,
    addAllEvidenceCases,
  };
}

export interface PublishTabPanelProps {
  readonly document: AuthoringDocument;
  readonly refusal: AuthoringRefusal | undefined;
  readonly machineText: MachineTextEvidence;
  readonly translation: TranslationWork;
  readonly publish: PublishReviewState;
}

/** The Publish tab: wraps the publish gate panel inside the standard page frame. */
export function PublishTabPanel(props: PublishTabPanelProps): ReactElement {
  const copy = useStudioCopy();
  const { publish } = props;
  return (
    <PageFrame
      section="publish"
      title={copy.section.publish}
      notice={<RefusalNotice name="draft" refusal={props.refusal} />}
    >
      <PublishPanel
        facts={publish.readinessReport}
        attempt={publish.publishAttempt}
        diff={publish.diff}
        document={props.document}
        published={publish.publishedDocument}
        schema={publish.strictSchema}
        machine={props.machineText}
        translation={props.translation}
        evidenceRepairs={publish.evidenceRepairs}
        onAddCases={publish.addEvidenceCases}
        onAddAllCases={publish.addAllEvidenceCases}
        onAdvanceEdition={publish.advanceEdition}
      />
    </PageFrame>
  );
}
