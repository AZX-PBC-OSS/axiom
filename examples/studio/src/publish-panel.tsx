import type { AuthoringDocument, PublishedDiffResult } from '@azx-pbc/axiom-builder';
import type { EvidenceRepair, SuggestedCase } from '@azx-pbc/axiom-builder';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useStudioCopy } from './copy.js';
import { Button } from './ui/Button.js';
import { Chip } from './ui/Chip.js';
import type { StudioCopy } from './copy.js';
import { DiagnosticList } from './refusal-view.js';
import { draftChanges } from './studio/changes.js';
import type { DraftChange } from './studio/changes.js';
import { StudioJumpButton } from './studio/navigation.js';
import type { StudioTarget } from './studio/navigation.js';
import type { PublishAttempt } from './studio/publish.js';
import { readinessFacts } from './studio/readiness.js';
import type { MachineTextEvidence } from './studio/machine-text.js';
import type { ReadinessDetail, ReadinessFact } from './studio/readiness.js';
import type { TranslationWork } from './studio/translation-work.js';

/**
 * The publish panel: the verdict the compiler's gate reached, the gaps that stopped it, what the
 * draft would change against the published revision, and the checklist an author works through.
 *
 * The gate's verdict is a tagged result — refused before a build, refused only for text a
 * translator still owes, built but not ready, ready — so an operator reads which question failed
 * rather than a single red light. The checklist beside them answers the follow-up: which part of
 * the document should I open?
 * Every row carries a jump, and a diagnostic names its code, path, cause and repair rather than
 * being reduced to a count.
 *
 * The verdict paragraph keeps its exact words and its `data-publish` state: a page that says
 * "Checked. Publishing will make this version live." says only that, and the checklist is a
 * sibling rather than a second claim.
 */
export function PublishPanel(props: {
  readonly attempt: PublishAttempt;
  readonly diff: PublishedDiffResult | undefined;
  /** The one facts array the header and the rows both read. */
  readonly facts?: readonly ReadinessFact[] | undefined;
  /** The draft the checklist reads; omitted by a panel mounted as a bare verdict. */
  readonly document?: AuthoringDocument;
  /** The document the host published, for the readable change list. */
  readonly published?: AuthoringDocument;
  /** The strict artifact, when the draft built, for the dataset-pin check. */
  readonly schema?: CompiledSchema | undefined;
  /** The machine-written rows and the host's waiver count, when the host records them. */
  readonly machine?: MachineTextEvidence | undefined;
  /** The same translation facts the Languages panel reads. */
  readonly translation?: TranslationWork | undefined;
  /** The exact cases that close each declared evidence gap, from the builder's own walk. */
  readonly evidenceRepairs?: readonly EvidenceRepair[] | undefined;
  /** Writes the suggested cases for one rule; omitted by a bare verdict. */
  readonly onAddCases?: ((ruleId: string, cases: readonly SuggestedCase[]) => void) | undefined;
  /** Writes every suggested case in one action; the repair for a newly authored rule set. */
  readonly onAddAllCases?: (() => void) | undefined;
  /** Advances the edition without publishing; the author's repair for `version_not_advanced`. */
  readonly onAdvanceEdition?: ((version: number) => void) | undefined;
}): ReactElement {
  const copy = useStudioCopy();
  return (
    <div className="ax-publish">
      {props.document === undefined ? null : (
        <Readiness
          diff={props.diff}
          document={props.document}
          attempt={props.attempt}
          schema={props.schema}
          machine={props.machine}
          translation={props.translation}
          {...(props.facts === undefined ? {} : { facts: props.facts })}
        />
      )}
      {props.machine === undefined ? null : <MachineEvidence evidence={props.machine} />}
      {props.evidenceRepairs === undefined ? null : (
        <EvidenceRepairs
          repairs={props.evidenceRepairs}
          {...(props.onAddCases === undefined ? {} : { onAddCases: props.onAddCases })}
          {...(props.onAddAllCases === undefined ? {} : { onAddAllCases: props.onAddAllCases })}
        />
      )}
      {verdict(copy, props.attempt, props.diff, props.machine, props.translation, props.facts)}
      <p data-diff>{revision(copy, props.diff)}</p>
      <RevisionRows
        diff={props.diff}
        {...(props.onAdvanceEdition === undefined
          ? {}
          : { onAdvanceEdition: props.onAdvanceEdition })}
      />
      {props.published === undefined ? null : (
        <Changes diff={props.diff} document={props.document} published={props.published} />
      )}
    </div>
  );
}

/**
 * The publish verdict, its gaps, or the diagnostics that came before it.
 *
 * A build refused only for missing text is not painted as a form error: it is the translation
 * work the Languages panel lists, stated here in the same words and with the same count.
 */
function verdict(
  copy: StudioCopy,
  attempt: PublishAttempt,
  diff: PublishedDiffResult | undefined,
  machine: MachineTextEvidence | undefined,
  translation: TranslationWork | undefined,
  facts: readonly ReadinessFact[] | undefined,
): ReactElement {
  if (attempt.kind === 'refused') {
    return (
      <div data-publish="refused">
        <p>{copy.publish.doesNotBuild(attempt.diagnostics.length)}</p>
        <DiagnosticList diagnostics={attempt.diagnostics} label={copy.readiness.diagnostics} />
      </div>
    );
  }
  if (attempt.kind === 'needs_translation') {
    const missing = translation?.missingCount ?? attempt.notes.length;
    const copied = translation?.copiedCount ?? machine?.unwaived.length ?? 0;
    return (
      <div data-publish="needs-translation" data-translation-note="">
        <p className="ax-note">{copy.translations.summary(missing, copied)}</p>
        <StudioJumpButton
          target={{ kind: 'section', section: 'translations' }}
          name={copy.workspace.jumpTo(copy.section.translations)}
        />
      </div>
    );
  }
  if (attempt.kind === 'ready') {
    const failed = (facts ?? []).filter((fact) => !fact.ok);
    if (failed.length > 0) {
      return (
        <p data-publish="not-ready">
          {copy.readiness.blockedBy}:{' '}
          {failed.map((fact) => copy.readiness.item[fact.id]).join(', ')}
        </p>
      );
    }
    const blocked = revisionBlock(copy, diff);
    if (blocked !== undefined) {
      return <p data-publish="not-ready">{copy.publish.evidenceReadyButBlocked(blocked)}</p>;
    }
    const unwaived = machine?.unwaived.length ?? 0;
    if (unwaived > 0) {
      return <p data-publish="not-ready">{copy.publish.machineTextBlocks(unwaived)}</p>;
    }
    return <p data-publish="ready">{copy.publish.ready}</p>;
  }
  return (
    <div data-publish="not-ready">
      <p>{copy.publish.notReady}</p>
      <ul className="ax-gap-list">
        {attempt.verification.gaps.map((gap) => (
          <li key={`${gap.kind}:${gap.path}:${gap.detail}`} data-gap={gap.kind}>
            <span>{copy.readiness.gap(gap.kind)}</span>{' '}
            <details className="ax-advanced" data-developer-surface="">
              <summary>{copy.workspace.advanced}</summary>
              <code>
                {gap.kind} {gap.path}
              </code>
              <p>{gap.detail}</p>
            </details>{' '}
            <StudioJumpButton
              path={gap.path}
              name={copy.workspace.jumpTo(copy.readiness.item.evidence)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Why an evidence-ready artifact still has no publishable revision. */
function revisionBlock(
  copy: StudioCopy,
  diff: PublishedDiffResult | undefined,
): string | undefined {
  // No published revision is the first edition: there is nothing to differ from, so it is not a
  // block. The descriptive row (`noRevision`) states the absence without stopping the publish.
  if (diff === undefined) return undefined;
  if (diff.kind === 'refused') return copy.publish.revisionRefused(diff.refusal.kind);
  return diff.diff.verdict === 'requires-migration'
    ? copy.publish.revisionNeedsMigration
    : undefined;
}

/** What the draft would change against the revision the host serves, or that there is none. */
function revision(copy: StudioCopy, diff: PublishedDiffResult | undefined): string {
  if (diff === undefined) return copy.publish.noRevision;
  return diff.kind === 'diff'
    ? copy.publish.revision(diff.diff.verdict)
    : copy.publish.revisionRefused(diff.refusal.kind);
}

/**
 * The revision as a diagnostic, with the one repair an author can perform.
 *
 * `version_not_advanced` is the case this exists for: the behaviour moved and the edition did not,
 * so the panel states the two editions and offers the bump the store accepts. Every other refusal
 * is stated in the same row shape — code, path, sentence, repair — rather than as one word beside
 * the diff.
 */
function RevisionRows(props: {
  readonly diff: PublishedDiffResult | undefined;
  readonly onAdvanceEdition?: ((version: number) => void) | undefined;
}): ReactElement | null {
  const copy = useStudioCopy();
  const diff = props.diff;
  if (diff === undefined) return null;
  if (diff.kind === 'diff') {
    if (diff.diff.verdict !== 'requires-migration') return null;
    return (
      <ul className="ax-diagnostic-list">
        <li
          className="ax-diagnostic"
          data-diagnostic="REVISION_MIGRATION"
          data-revision-migration=""
        >
          <p className="ax-diagnostic__head">
            <Chip tone="danger">{copy.publish.revisionNeedsMigration}</Chip>
          </p>
          <p>{copy.publish.migrationRepair}</p>
          <details className="ax-advanced" data-developer-surface="">
            <summary>{copy.workspace.advanced}</summary>
            <code>REVISION_MIGRATION · $</code>
            <p>
              {diff.diff.migrations
                .map((migration) => `${migration.kind}: ${migration.subjects.join(', ')}`)
                .join('; ')}
            </p>
          </details>
          <StudioJumpButton
            target={{ kind: 'section', section: 'publish' }}
            name={copy.workspace.jumpTo(copy.section.publish)}
          />
        </li>
      </ul>
    );
  }
  const refusal = diff.refusal;
  if (refusal.kind !== 'version_not_advanced') {
    return (
      <ul className="ax-diagnostic-list">
        <li
          className="ax-diagnostic"
          data-diagnostic="REVISION_REFUSED"
          data-revision-refusal={refusal.kind}
        >
          <p className="ax-diagnostic__head">
            <Chip tone="danger">{copy.publish.revisionRefused(refusal.kind)}</Chip>
          </p>
          <p>{copy.publish.revisionRepair}</p>
          <details className="ax-advanced" data-developer-surface="">
            <summary>{copy.workspace.advanced}</summary>
            <code>REVISION_REFUSED · {refusal.kind}</code>
          </details>
          <StudioJumpButton
            target={{ kind: 'section', section: 'publish' }}
            name={copy.workspace.jumpTo(copy.section.publish)}
          />
        </li>
      </ul>
    );
  }
  const next = refusal.publishedVersion + 1;
  return (
    <ul className="ax-diagnostic-list">
      <li
        className="ax-diagnostic"
        data-diagnostic="VERSION_NOT_ADVANCED"
        data-revision-refusal="version_not_advanced"
      >
        <p className="ax-diagnostic__head">
          <Chip tone="danger">
            {copy.publish.versionAdvanced(refusal.publishedVersion, refusal.draftVersion)}
          </Chip>
        </p>
        <p>{copy.publish.versionRepair(next)}</p>
        <details className="ax-advanced" data-developer-surface="">
          <summary>{copy.workspace.advanced}</summary>
          <code>VERSION_NOT_ADVANCED · $.schemaVersion</code>
        </details>
        <span className="ax-diagnostic__actions">
          <StudioJumpButton
            path="$.schemaVersion"
            name={copy.workspace.jumpTo(copy.section.publish)}
          />
          {props.onAdvanceEdition === undefined ? null : (
            <Button data-advance-edition={next} onClick={() => props.onAdvanceEdition?.(next)}>
              {copy.publish.advanceEdition(next)}
            </Button>
          )}
        </span>
      </li>
    </ul>
  );
}

/** The exact embedded cases that close each declared evidence gap. */
function EvidenceRepairs(props: {
  readonly repairs: readonly EvidenceRepair[];
  readonly onAddCases?: ((ruleId: string, cases: readonly SuggestedCase[]) => void) | undefined;
  readonly onAddAllCases?: (() => void) | undefined;
}): ReactElement | null {
  const copy = useStudioCopy();
  if (props.repairs.length === 0) return null;
  return (
    <section
      className="ax-evidence-repairs"
      aria-label={copy.publish.evidenceRepairs}
      data-evidence-repairs=""
      data-developer-surface=""
    >
      {props.onAddAllCases === undefined ? null : (
        <Button data-add-all-cases="" onClick={props.onAddAllCases}>
          {copy.publish.addAllCases}
        </Button>
      )}
      {props.repairs.map((repair) => (
        <article
          key={`${repair.ruleId}:${repair.gap.kind}:${repair.gap.path}`}
          data-evidence-repair=""
        >
          <p>
            <code>{repair.ruleId}</code> <span>{repair.gap.kind}</span>
          </p>
          <p>{repair.repair}</p>
          {repair.testCases.length === 0 || props.onAddCases === undefined ? null : (
            <Button
              data-add-cases={repair.ruleId}
              onClick={() => props.onAddCases?.(repair.ruleId, repair.testCases)}
            >
              {copy.publish.addCases}
            </Button>
          )}
        </article>
      ))}
    </section>
  );
}

/** What was copied, and the host's count of the rows it accepted. */
function MachineEvidence(props: { readonly evidence: MachineTextEvidence }): ReactElement {
  const copy = useStudioCopy();
  const { evidence } = props;
  return (
    <section
      className="ax-machine-text"
      aria-label={copy.machineText.title}
      data-machine-evidence=""
      data-machine-unwaived={evidence.unwaived.length}
      data-machine-waived={evidence.waived.length}
    >
      <h4>{copy.machineText.title}</h4>
      <p className="ax-muted">{copy.machineText.intro}</p>
      {evidence.rows.length === 0 ? (
        <p>{copy.machineText.none}</p>
      ) : (
        <ul className="ax-machine-list">
          {evidence.rows.map((row) => (
            <li
              key={`${row.messageKey}:${row.locale}`}
              data-machine-row=""
              data-machine-state={row.waived ? 'waived' : 'unwaived'}
            >
              <p className="ax-machine-list__head">
                <strong>{row.locale.toUpperCase()}</strong>
              </p>
              <p className="ax-machine-list__text">{row.currentText}</p>
              <details className="ax-advanced" data-developer-surface="">
                <summary>{copy.workspace.advanced}</summary>
                <code>{row.messageKey}</code>
              </details>
              <p className="ax-muted">
                <time dateTime={row.recordedAt}>
                  {copy.machineText.recorded(row.recordedBy, row.recordedAt)}
                </time>
              </p>
              {row.waived ? (
                <p className="ax-machine-list__waiver" data-machine-waiver="">
                  {copy.machineText.hostAccepted}
                </p>
              ) : (
                <div className="ax-machine-list__actions">
                  <p className="ax-muted">{copy.machineText.replaceHint}</p>
                  <p className="ax-muted">{copy.machineText.hostDecision}</p>
                </div>
              )}
              <StudioJumpButton
                target={{ kind: 'section', section: 'translations' }}
                name={copy.workspace.jumpTo(copy.section.translations)}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The six questions the gate asks, in the order it asks them. */
function Readiness(props: {
  readonly attempt: PublishAttempt;
  readonly diff: PublishedDiffResult | undefined;
  readonly document: AuthoringDocument;
  readonly schema: CompiledSchema | undefined;
  readonly machine?: MachineTextEvidence | undefined;
  readonly translation?: TranslationWork | undefined;
  readonly facts?: readonly ReadinessFact[] | undefined;
}): ReactElement {
  const copy = useStudioCopy();
  const facts =
    props.facts ??
    readinessFacts({
      document: props.document,
      attempt: props.attempt,
      diff: props.diff,
      schema: props.schema,
      ...(props.machine === undefined ? {} : { machine: props.machine }),
      ...(props.translation === undefined ? {} : { translation: props.translation }),
    });
  const failures = facts.filter((fact) => !fact.ok);
  const blocking = failures[0];
  return (
    <section
      className="ax-readiness"
      aria-label={copy.readiness.title}
      data-readiness=""
      data-blocking-count={failures.length}
    >
      <header className="ax-readiness__head">
        <h4>{copy.readiness.title}</h4>
        {blocking === undefined ? null : (
          <p
            className="ax-readiness__blocked"
            data-blocking-item={blocking.id}
            data-blocking-items={failures.map((failure) => failure.id).join(',')}
            data-blocking-count={failures.length}
          >
            {copy.readiness.blockedBy}{' '}
            {failures.map((failure) => copy.readiness.item[failure.id]).join(', ')}
          </p>
        )}
      </header>
      <ul className="ax-checklist">
        {facts.map((fact) => (
          <ChecklistRow key={fact.id} copy={copy} fact={fact} />
        ))}
      </ul>
    </section>
  );
}

/** One checklist row: its answer, its sentence and the jump that opens the cause. */
function ChecklistRow(props: {
  readonly copy: StudioCopy;
  readonly fact: ReadinessFact;
}): ReactElement {
  const { copy, fact } = props;
  const name = copy.workspace.jumpTo(copy.readiness.item[fact.id]);
  return (
    <li className="ax-checklist__row" data-check={fact.id} data-state={fact.ok ? 'pass' : 'fail'}>
      <Chip tone={fact.ok ? 'accent' : 'danger'} aria-hidden="true">
        {fact.ok ? copy.readiness.pass : copy.readiness.fail}
      </Chip>
      <span className="ax-sr-only">{fact.ok ? copy.readiness.pass : copy.readiness.fail}</span>
      <div className="ax-checklist__body">
        <p className="ax-checklist__label">{copy.readiness.item[fact.id]}</p>
        <p className="ax-checklist__detail">{detailText(copy, fact, fact.detail)}</p>
        {fact.path === undefined ? null : (
          <details className="ax-advanced" data-developer-surface="" data-fact-path={fact.path}>
            <summary>{copy.workspace.advanced}</summary>
            <code>{fact.path}</code>
          </details>
        )}
      </div>
      {fact.path === undefined ? (
        <StudioJumpButton target={fact.target} name={name} />
      ) : (
        <StudioJumpButton path={fact.path} name={name} />
      )}
    </li>
  );
}

/** One checklist answer in the words the active locale carries. */
function detailText(copy: StudioCopy, fact: ReadinessFact, detail: ReadinessDetail): string {
  switch (detail.kind) {
    case 'compiler':
      return copy.readiness.detail.compiler(fact.ok, detail.diagnostics);
    case 'messages':
      return copy.readiness.detail.messages(detail.outstanding);
    case 'machine':
      return copy.readiness.detail.machine(detail.unwaived, detail.waived);
    case 'gates':
      return copy.readiness.detail.gates(detail.gates, detail.primary, detail.items, detail.hard);
    case 'datasets':
      return copy.readiness.detail.datasets(detail.pins, detail.unbound.length);
    case 'evidence':
      // A not-ready verdict with no named gap is still not a pass; "0 unproven branches remain"
      // reads as a failure of nothing. The new sentence states the absence of evidence.
      return !fact.ok && detail.gaps === 0
        ? copy.readiness.evidenceUnproven
        : copy.readiness.detail.evidence(fact.ok, detail.gaps);
    case 'revision':
      return copy.readiness.detail.revision(detail.status);
  }
}

/** What changed against the published revision, in an author's nouns. */
function Changes(props: {
  readonly published: AuthoringDocument;
  readonly document: AuthoringDocument | undefined;
  readonly diff: PublishedDiffResult | undefined;
}): ReactElement {
  const copy = useStudioCopy();
  if (props.document === undefined) return <></>;
  const changes = draftChanges(props.published, props.document, props.diff);
  return (
    <section className="ax-changes" aria-label={copy.changes.title} data-changes="">
      <h4>{copy.changes.title}</h4>
      {changes.length === 0 ? (
        <p className="ax-muted">{copy.changes.none}</p>
      ) : (
        <ul className="ax-change-list">
          {changes.map((change) => {
            const target = changeTarget(change);
            return (
              <li
                key={`${change.kind}:${change.subject}:${change.locales?.join(',') ?? ''}`}
                data-change={change.kind}
              >
                <span>{changeText(change, copy, props.document)}</span>
                {change.from === undefined || change.kind !== 'labelChanged' ? null : (
                  <span className="ax-change-list__detail">
                    {' '}
                    {copy.changes.from(change.from)} {copy.changes.to(change.to ?? '')}
                  </span>
                )}{' '}
                {target === undefined ? null : (
                  <StudioJumpButton
                    target={target}
                    name={copy.workspace.jumpTo(targetName(target, copy))}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** One change as a sentence, naming a question by its text rather than by its id. */
function changeText(
  change: DraftChange,
  copy: StudioCopy,
  document: AuthoringDocument | undefined,
): string {
  switch (change.kind) {
    case 'fieldAdded':
      return copy.changes.fieldAdded(questionLabel(document, change.subject, copy));
    case 'fieldRemoved':
      return copy.changes.fieldRemoved(questionLabel(document, change.subject, copy));
    case 'fieldChanged':
      return copy.changes.fieldChanged(questionLabel(document, change.subject, copy));
    case 'ruleAdded':
      return copy.changes.ruleAdded(change.subject);
    case 'ruleRemoved':
      return copy.changes.ruleRemoved(change.subject);
    case 'ruleChanged':
      return copy.changes.ruleChanged(change.subject);
    case 'labelChanged':
      return copy.changes.labelChanged(change.subject, change.locales?.length ?? 0);
    case 'localeAdded':
      return copy.changes.localeAdded(change.subject);
    case 'localeRemoved':
      return copy.changes.localeRemoved(change.subject);
    case 'versionChanged':
      return copy.changes.versionChanged(change.from ?? '', change.to ?? '');
  }
}

/** The readable text of one question, falling back to a plain word rather than an id. */
function questionLabel(
  document: AuthoringDocument | undefined,
  fieldId: string,
  copy: StudioCopy,
): string {
  const find = (
    fields: AuthoringDocument['fields'],
  ): AuthoringDocument['fields'][number] | undefined => {
    for (const field of fields) {
      if (field.fieldId === fieldId) return field;
      const nested = field.fields === undefined ? undefined : find(field.fields);
      if (nested !== undefined) return nested;
    }
    return undefined;
  };
  const field = document === undefined ? undefined : find(document.fields);
  const key = field?.labelKey;
  if (key === undefined || document === undefined) return copy.changes.fallbackQuestion;
  const messages = document.messages[key];
  return (
    messages?.[document.defaultLocale ?? 'en'] ??
    Object.values(messages ?? {})[0] ??
    copy.changes.fallbackQuestion
  );
}

/** The section a change's jump button names. */
function targetName(target: StudioTarget, copy: StudioCopy): string {
  switch (target.kind) {
    case 'section':
      return copy.section[target.section];
    case 'field':
      return copy.section.fields;
    case 'rule':
      return copy.section.rules;
  }
}

/** The place a change names, when the workspace can open one. */
function changeTarget(change: DraftChange): StudioTarget | undefined {
  switch (change.kind) {
    case 'fieldAdded':
    case 'fieldRemoved':
    case 'fieldChanged':
      return { kind: 'field', fieldId: change.subject };
    case 'ruleAdded':
    case 'ruleRemoved':
    case 'ruleChanged':
      return { kind: 'rule', ruleId: change.subject };
    case 'labelChanged':
      return { kind: 'section', section: 'translations' };
    case 'localeAdded':
    case 'localeRemoved':
      return { kind: 'section', section: 'translations' };
    case 'versionChanged':
      return { kind: 'section', section: 'publish' };
  }
}
