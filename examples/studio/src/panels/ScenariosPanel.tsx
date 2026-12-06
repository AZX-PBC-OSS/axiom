import type { AuthoringDocument, AuthoringRefusal, EvidenceSummary } from '@azx-pbc/axiom-builder';
import type { ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { useStudioCopy } from '../copy.js';
import type { StudioCopy } from '../copy.js';
import { PageFrame } from '../editor/PageFrame.js';
import { STUDIO_LOOKUP, STUDIO_TABLES, STUDIO_TABLE_DOCUMENTS } from '../fixtures/tables.js';
import { RefusalNotice } from '../refusal-view.js';
import { buildDraft } from '../studio/publish.js';
import { capture, importCsvSuite, importJsonSuite, replay } from '../studio/scenarios.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';

/** One scenario result, kept as data so a locale change re-renders its words. */
type RunNote =
  | { readonly kind: 'cannotCapture' }
  | { readonly kind: 'cannotReplay' }
  | { readonly kind: 'captureRefused'; readonly codes: string }
  | { readonly kind: 'suiteRefused'; readonly codes: string }
  | { readonly kind: 'captured'; readonly scenarioId: string }
  | {
      readonly kind: 'suiteStatus';
      readonly status: 'passed' | 'failed';
      readonly count: number;
    };

/** The live evidence verdict: the same cases and the same gaps the publish section lists. */
function evidenceNoteText(copy: StudioCopy, summary: EvidenceSummary): string {
  if (summary.allPassed) return copy.scenarios.suiteStatus('passed', summary.cases);
  if (summary.failed > 0) return copy.scenarios.suiteStatus('failed', summary.cases);
  if (summary.pending > 0) return copy.readiness.detail.evidence(false, summary.pending);
  return copy.scenarios.idle;
}

/** The current locale's sentence for one scenario result. */
function runNoteText(copy: StudioCopy, note: RunNote | undefined): string {
  if (note === undefined) return copy.scenarios.idle;
  switch (note.kind) {
    case 'cannotCapture':
      return copy.scenarios.cannotCapture;
    case 'cannotReplay':
      return copy.scenarios.cannotReplay;
    case 'captureRefused':
      return copy.scenarios.captureRefused(note.codes);
    case 'suiteRefused':
      return copy.scenarios.suiteRefused(note.codes);
    case 'captured':
      return copy.scenarios.captured(note.scenarioId);
    case 'suiteStatus':
      return copy.scenarios.suiteStatus(note.status, note.count);
    default:
      return assertNever(note);
  }
}

export interface ScenariosPanelProps {
  readonly document: AuthoringDocument;
  readonly canCapture: boolean;
  readonly previewValues: Readonly<Record<string, WireValue>>;
  readonly evidenceCount: EvidenceSummary | undefined;
  readonly refusal: AuthoringRefusal | undefined;
  readonly onAppendEvidence: (suite: ScenarioSuiteDocument) => void;
  readonly onReplaceEvidence: (suite: ScenarioSuiteDocument) => void;
}

/**
 * Capture, import and replay: the scenario surface an author proves a draft with.
 */
export function ScenariosPanel(props: ScenariosPanelProps): ReactElement {
  const copy = useStudioCopy();
  const [suiteText, setSuiteText] = useState('');
  const [suiteKind, setSuiteKind] = useState<'json' | 'csv'>('csv');
  // A result is data, not a sentence frozen in the locale that produced it.
  const [runNote, setRunNote] = useState<RunNote | undefined>(undefined);

  /** Captures the record the strict build evaluates, with every rule as a target. */
  const applyCapture = (): void => {
    const built = buildDraft(props.document, { tables: STUDIO_TABLES });
    if (!built.ok) {
      setRunNote({ kind: 'cannotCapture' });
      return;
    }
    const result = capture(
      built.schema,
      { values: props.previewValues },
      { lookup: STUDIO_LOOKUP },
      {
        scenarioId: `${props.document.schemaId}_captured`,
        targets: (built.schema.rules ?? []).map((rule) => ({
          kind: 'rule' as const,
          ruleId: rule.ruleId,
        })),
      },
    );
    if (!result.ok) {
      setRunNote({
        kind: 'captureRefused',
        codes: result.diagnostics.map((entry) => entry.code).join(', '),
      });
      return;
    }
    props.onAppendEvidence(result.suite);
    setSuiteText(result.text);
    setSuiteKind('json');
    setRunNote({
      kind: 'captured',
      scenarioId: result.suite.scenarios[0]?.scenarioId ?? '',
    });
  };

  /** Imports the suite the author holds, in the format they chose, and replays it. */
  const applyRun = (): void => {
    const built = buildDraft(props.document, { tables: STUDIO_TABLES });
    if (!built.ok) {
      setRunNote({ kind: 'cannotReplay' });
      return;
    }
    const parsed =
      suiteKind === 'csv' ? importCsvSuite(suiteText, built.schema) : importJsonSuite(suiteText);
    if (!parsed.ok) {
      setRunNote({
        kind: 'suiteRefused',
        codes: parsed.diagnostics.map((entry) => entry.code).join(', '),
      });
      return;
    }
    props.onReplaceEvidence(parsed.suite);
    const report = replay(built.schema, parsed.suite, { datasets: STUDIO_TABLE_DOCUMENTS });
    setRunNote(
      report.status === 'invalid'
        ? {
            kind: 'suiteRefused',
            codes: report.diagnostics.map((entry) => entry.code).join(', '),
          }
        : { kind: 'suiteStatus', status: report.status, count: report.scenarios.length },
    );
  };

  // One answer, from the gate's own evidence summary. A successful suite is not
  // "all tests passed" when a path it does not cover is still unproven: the run's
  // sentence was scoped to the suite, and the gate's question is coverage. Only a
  // failed action (a refusal, an unreadable suite) speaks for itself; every
  // successful one defers to the same count the Publish panel reads.
  const resolvedNote =
    runNote !== undefined &&
    (runNote.kind === 'cannotCapture' ||
      runNote.kind === 'cannotReplay' ||
      runNote.kind === 'captureRefused' ||
      runNote.kind === 'suiteRefused' ||
      runNote.kind === 'captured')
      ? runNoteText(copy, runNote)
      : props.evidenceCount === undefined
        ? runNoteText(copy, runNote)
        : evidenceNoteText(copy, props.evidenceCount);

  return (
    <PageFrame
      section="scenarios"
      title={copy.section.scenarios}
      notice={<RefusalNotice name="draft" refusal={props.refusal} />}
    >
      <div className="ax-inline-panel">
        <p className="ax-muted">{copy.scenarios.intro}</p>
        <p className="ax-actions">
          <Button variant="primary" disabled={!props.canCapture} onClick={applyCapture}>
            {copy.scenarios.capture}
          </Button>{' '}
          <Button onClick={applyRun}>{copy.scenarios.run}</Button>
        </p>
        <p role="status" aria-live="polite" data-run-note data-evidence-summary>
          {resolvedNote}
        </p>
        <details className="ax-advanced" data-scenario-import="">
          <summary>{copy.scenarios.importLabel}</summary>
          <Field id="suite-kind" label={copy.scenarios.format}>
            {(control) => (
              <select
                {...control}
                value={suiteKind}
                onChange={(event) =>
                  setSuiteKind(event.currentTarget.value === 'json' ? 'json' : 'csv')
                }
              >
                <option value="csv">{copy.scenarios.csv}</option>
                <option value="json">{copy.scenarios.json}</option>
              </select>
            )}
          </Field>
          <Field id="suite-text" label={copy.scenarios.suite}>
            {(control) => (
              <textarea
                {...control}
                rows={6}
                cols={60}
                value={suiteText}
                onChange={(event) => setSuiteText(event.currentTarget.value)}
              />
            )}
          </Field>
        </details>
      </div>
    </PageFrame>
  );
}
