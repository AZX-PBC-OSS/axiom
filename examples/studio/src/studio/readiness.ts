import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { MachineTextEvidence } from './machine-text.js';
import { translationWork } from './translation-work.js';
import type { TranslationWork } from './translation-work.js';
import type { StudioTarget } from './navigation.js';
import type { PublishAttempt } from './publish.js';
import type { PublishedDiffResult } from '@azx-pbc/axiom-builder';

/**
 * The publish gate as a checklist an administrator can act on.
 *
 * The compiler already answers "may this publish?"; what it does not answer is "which part of my
 * document should I open next?". Each fact below is one question the gate asks, in the order it
 * asks them, with the sentence a panel renders and the place a jump control opens. The list is
 * derived, never stored: one document plus the gate's own verdict is the whole input.
 */

/** One question the publish gate asks. */
export type ReadinessId =
  | 'compiler'
  | 'messages'
  | 'machine'
  | 'gates'
  | 'datasets'
  | 'evidence'
  | 'revision';

/** The evidence a checklist sentence is made from, before it is put into words. */
export type ReadinessDetail =
  | { readonly kind: 'compiler'; readonly diagnostics: number }
  | { readonly kind: 'messages'; readonly outstanding: number }
  | { readonly kind: 'machine'; readonly unwaived: number; readonly waived: number }
  | {
      readonly kind: 'gates';
      readonly gates: number;
      readonly primary: boolean;
      readonly items: number;
      readonly hard: boolean | undefined;
    }
  | { readonly kind: 'datasets'; readonly pins: number; readonly unbound: readonly string[] }
  | { readonly kind: 'evidence'; readonly gaps: number }
  | {
      readonly kind: 'revision';
      readonly status: 'none' | 'additive' | 'requires-migration' | 'refused' | 'uncompared';
    };

/** One checklist row: the question, its answer, and where an author repairs it. */
export interface ReadinessFact {
  readonly id: ReadinessId;
  readonly ok: boolean;
  readonly detail: ReadinessDetail;
  readonly target: StudioTarget;
  /** The diagnostic path when the failure has one; a jump can then name the exact member. */
  readonly path?: string;
}

/** The inputs the checklist reads. */
export interface ReadinessInput {
  readonly document: AuthoringDocument;
  readonly attempt: PublishAttempt;
  readonly diff: PublishedDiffResult | undefined;
  /** The strict artifact, when the draft built, so a pin's digest can be checked. */
  readonly schema: CompiledSchema | undefined;
  /** The machine-written rows and their waivers, when the host records them. */
  readonly machine?: MachineTextEvidence | undefined;
  /** The same facts the panels read; derived from the document when omitted. */
  readonly translation?: TranslationWork | undefined;
}

/** Whether every declared table pin is bound by the artifact's own dataset pins. */
function unboundPins(
  document: AuthoringDocument,
  schema: CompiledSchema | undefined,
): readonly string[] {
  const pins = document.datasets ?? [];
  if (pins.length === 0) return [];
  return pins.flatMap((pin) => {
    const bound = schema?.datasets?.some(
      (dataset) =>
        dataset.tableId === pin.tableId &&
        dataset.tableVersion === pin.tableVersion &&
        dataset.sha256 !== undefined,
    );
    return bound === true ? [] : [pin.tableId];
  });
}

/** Every checklist row, in the order the gate asks its questions. */
export function readinessFacts(input: ReadinessInput): readonly ReadinessFact[] {
  const { document, attempt, diff, schema } = input;
  const rules = document.rules ?? [];
  const gates = rules.filter((rule) => rule.kind === 'gate');
  const machine = input.machine ?? { rows: [], unwaived: [], waived: [] };
  const translation = input.translation ?? translationWork(document, machine);
  const primary =
    document.primaryGateId === undefined
      ? undefined
      : gates.find((rule) => rule.ruleId === document.primaryGateId);
  const items = primary?.gate?.items.length ?? 0;
  const unbound = unboundPins(document, schema);
  const firstDiagnostic = attempt.kind === 'refused' ? attempt.diagnostics[0] : undefined;
  const firstMissing = translation.rows.find((row) => row.state === 'missing');
  const firstCopied = translation.rows.find((row) => row.state === 'copied');
  return [
    {
      id: 'compiler',
      ok: attempt.kind !== 'refused',
      detail: {
        kind: 'compiler',
        diagnostics: attempt.kind === 'refused' ? attempt.diagnostics.length : 0,
      },
      target: { kind: 'section', section: 'fields' },
      ...(firstDiagnostic === undefined ? {} : { path: firstDiagnostic.path }),
    },
    {
      id: 'messages',
      // The build refuses while any declared language lacks text. This is the gate's own
      // `MESSAGE_LOCALE` question, read from the completeness walk rather than a card's paint.
      ok: translation.missingCount === 0,
      detail: { kind: 'messages', outstanding: translation.missingCount },
      target: { kind: 'section', section: 'translations' },
      ...(firstMissing === undefined ? {} : { path: firstMissing.path }),
    },
    {
      id: 'machine',
      ok: translation.copiedCount === 0,
      detail: {
        kind: 'machine',
        unwaived: translation.copiedCount,
        waived: translation.acceptedCount,
      },
      target: { kind: 'section', section: 'translations' },
      ...(firstCopied === undefined ? {} : { path: firstCopied.path }),
    },
    {
      id: 'gates',
      // A gate is publishable when the primary gate has at least one item. `hard` is a policy the
      // document may set either way — a soft gate still blocks a record, it only allows an override.
      ok: gates.length === 0 || (primary !== undefined && items > 0),
      detail: {
        kind: 'gates',
        gates: gates.length,
        primary: primary !== undefined,
        items,
        hard: primary?.gate?.hard,
      },
      target:
        primary === undefined
          ? { kind: 'section', section: 'rules' }
          : { kind: 'rule', ruleId: primary.ruleId },
    },
    {
      id: 'datasets',
      ok: unbound.length === 0,
      detail: { kind: 'datasets', pins: document.datasets?.length ?? 0, unbound },
      target: { kind: 'section', section: 'source' },
    },
    {
      id: 'evidence',
      ok: attempt.kind === 'ready',
      detail: {
        kind: 'evidence',
        gaps: attempt.kind === 'not_ready' ? attempt.verification.gaps.length : 0,
      },
      target: { kind: 'section', section: 'scenarios' },
    },
    {
      id: 'revision',
      // A draft the host has never published has no revision to compare against; that is the
      // first edition, not a failed comparison. Once a baseline exists, only a clean diff passes.
      ok:
        diff === undefined || (diff.kind === 'diff' && diff.diff.verdict !== 'requires-migration'),
      detail: {
        kind: 'revision',
        status:
          diff === undefined
            ? 'uncompared'
            : diff.kind === 'refused'
              ? 'refused'
              : diff.diff.verdict,
      },
      target: { kind: 'section', section: 'publish' },
    },
  ];
}

/** The first question the draft answers with "no", which is the one an author repairs first. */
export function blockingFact(facts: readonly ReadinessFact[]): ReadinessFact | undefined {
  return facts.find((fact) => !fact.ok);
}
