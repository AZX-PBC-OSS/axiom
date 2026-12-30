import {
  describeFormState,
  sameWireValue,
  toWireValue,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  AccessSource,
  CompiledField,
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  FieldRef,
  FormState,
  LayoutNode,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type { SignatureCaptureRequest } from '@azx-pbc/axiom-web';
import { evaluateAdmitted } from '@azx-pbc/example-shared/fixtures';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';
import type { SavedDraft } from './draft';
import { chromeFor } from './host-copy';
import { captureServedSignature } from './served';

/**
 * The form facts the workspace and its inspection views share.
 *
 * A panel that states a rule's live result must evaluate exactly the session it is looking at —
 * the same record, the same access answer, the same context and the same environment — so the
 * translation from provider props to an evaluation input lives once. Two copies would let the
 * Rules view disagree with the form it describes, which is the failure this module exists to
 * prevent.
 */

/** Every declared field of an artifact, a repeating record's members included. */
export function visitFields(
  fields: readonly CompiledField[],
  visit: (field: CompiledField) => void,
): void {
  for (const field of fields) {
    visit(field);
    if (field.fields !== undefined) visitFields(field.fields, visit);
  }
}

/**
 * The access a device that means the form to be editable states.
 *
 * The runtime resolves any field an overlay does not mention to `read_only`, because failing
 * closed is the only safe default when a host has not decided. This example is the host, and it
 * grants `read_write` on every field the artifact declares — a repeating record's members
 * included, because a member is its own field reference. A real host resolves the projection
 * from its own authorisation decision instead.
 */
export function editableAccess(artifact: CompiledSchema): readonly AccessEntry[] {
  const entries: AccessEntry[] = [];
  visitFields(artifact.fields, (field) => {
    entries.push({ fieldId: field.fieldId, access: 'read_write' });
  });
  return entries;
}

/**
 * The host's stand-in for every field a `masked` access answer withholds.
 *
 * It is the host's answer and is never derived from the value or its length; this generic
 * renderer has one answer for every declaration because it knows nothing about the document it
 * paints. It is applied by the bindings only to a binding whose access is `masked`, so an entry
 * for an unmasked field is inert.
 */
const MASKED_TEXT = '••••';

export function maskedDisplayOf(artifact: CompiledSchema): Readonly<Record<string, string>> {
  const display: Record<string, string> = {};
  visitFields(artifact.fields, (field) => {
    display[field.fieldId] = MASKED_TEXT;
  });
  return display;
}

/** The record an artifact starts from, or the refusal the wire contract states for it. */
export type StartingValues =
  | { readonly kind: 'values'; readonly values: Readonly<Record<string, WireValue>> }
  | { readonly kind: 'refused'; readonly detail: string };

/**
 * The declared fields a raw record carries, read through the runtime's wire boundary.
 *
 * A record the wire contract refuses — a value whose shape the declaration does not admit — is
 * answered as a refusal rather than thrown from render, so a served record the device cannot
 * read paints a failure screen instead of unmounting the tree.
 */
export function initialValuesOf(artifact: CompiledSchema, values: unknown): StartingValues {
  const source: Readonly<Record<string, unknown>> =
    typeof values === 'object' && values !== null && !Array.isArray(values)
      ? (values as Readonly<Record<string, unknown>>)
      : {};
  const wire: Record<string, WireValue> = {};
  try {
    for (const field of artifact.fields) {
      const raw = source[field.fieldId];
      if (raw === undefined) continue;
      wire[field.fieldId] = toWireValue(raw, `$.values.${field.fieldId}`, wireDeclarationOf(field));
    }
  } catch (error) {
    return {
      kind: 'refused',
      detail: error instanceof Error ? error.message : 'the record is not a collection of values',
    };
  }
  return { kind: 'values', values: wire };
}

/** The values the page currently shows, which are the only values a signer may bind. */
export function visibleValuesOf(
  form: FormHandle,
  fixture: AdmittedFixture,
): Readonly<Record<string, WireValue>> {
  const values: Record<string, WireValue> = {};
  for (const field of fixture.artifact.fields) {
    const state = form.getField(field.fieldId);
    if (!state.visible || state.value.kind !== 'value') continue;
    values[field.fieldId] = state.value.value;
  }
  return values;
}

/**
 * The host's sign action: the reader draws a signature, the host stores the image, and the signer
 * binds the record this page shows to that stored reference.
 *
 * The values are read through the handle, so a hidden branch is not among them: the signer signs
 * what the page shows. A capture the reader cancels resolves `undefined` and writes nothing. A
 * page that could not read a value has none to send, and one whose writes the session refuses
 * reports the refusal rather than showing a signature the record does not carry.
 *
 * `canApply` is the caller's submission lifecycle, re-read at every await boundary and once more
 * immediately before the write, so a submission that starts or seals mid-capture can never take
 * a signature the sealed record does not carry.
 */
export function signatureCaptureWith(
  form: FormHandle,
  fixture: AdmittedFixture,
  principal: string,
  captureImage: (
    fieldId: string,
    request?: SignatureCaptureRequest,
  ) => Promise<WireRecord | undefined>,
  locale?: string,
  canApply?: () => boolean,
): (fieldId: string, request?: SignatureCaptureRequest) => Promise<string | undefined> {
  return async (fieldId, request) => {
    if (request?.signal?.aborted) return undefined;
    const chrome = chromeFor(locale);
    if (canApply !== undefined && !canApply()) return chrome.signatureWhileSubmitting;
    const image = await captureImage(fieldId, request);
    if (image === undefined || request?.signal?.aborted) return undefined;
    if (canApply !== undefined && !canApply()) return chrome.signatureSubmissionStarted;
    const mediaRefId = typeof image['id'] === 'string' ? image['id'] : undefined;
    if (mediaRefId === undefined) return chrome.signatureMissingReference;
    const values = visibleValuesOf(form, fixture);
    const outcome = await captureServedSignature(
      fixture.name,
      values,
      principal,
      mediaRefId,
      locale,
      request?.signal,
    );
    if (request?.signal?.aborted) return undefined;
    if (canApply !== undefined && !canApply()) return chrome.signatureSubmissionStarted;
    if (outcome.kind === 'failed') return outcome.detail;
    // A response signed over an earlier record is stale. Never adopt it over a later edit.
    if (!sameWireValue(values, visibleValuesOf(form, fixture))) {
      return chrome.signatureStaleRecord;
    }
    const declaration = declarationIn(fixture.artifact.fields, fieldId);
    if (declaration === undefined) {
      return chrome.signatureUndeclaredField;
    }
    try {
      if (canApply !== undefined && !canApply()) return chrome.signatureSubmissionStarted;
      // A signature is the host's ceremony, not a user write: `[ACCESS-1.2.4]` refuses the
      // `user` origin on a `signature_ref` whatever the overlay says, so the capture is the
      // `system` origin the runtime reserves for it.
      const written = form.batch([
        {
          kind: 'value',
          ref: {
            fieldId,
            ...(request?.rowKey === undefined ? {} : { rowKey: request.rowKey }),
          },
          value: toWireValue(outcome.signature, '$.signature', wireDeclarationOf(declaration)),
          origin: 'system',
        },
      ]);
      return written.outcome === 'refused' ? chrome.signatureWriteRefused : undefined;
    } catch {
      return chrome.signatureInvalidPayload;
    }
  };
}

/** One field's declaration, record members included. */
export function declarationIn(
  fields: readonly CompiledField[],
  fieldId: string,
): CompiledField | undefined {
  for (const field of fields) {
    if (field.fieldId === fieldId) return field;
    const nested = field.fields === undefined ? undefined : declarationIn(field.fields, fieldId);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/** Every declared field's label key, record members included. */
export function labelKeysOf(fields: readonly CompiledField[]): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  visitFields(fields, (field) => {
    if (field.labelKey !== undefined) labels.set(field.fieldId, field.labelKey);
  });
  return labels;
}

/** The identity each row of every repeating record holds in the form's current state. */
export function draftRowKeysOf(
  form: FormHandle,
  fixture: AdmittedFixture,
): Readonly<Record<string, readonly (string | number)[]>> {
  const rowKeys: Record<string, readonly (string | number)[]> = {};
  for (const field of fixture.artifact.fields) {
    if (field.primitive !== 'array') continue;
    rowKeys[field.fieldId] = (form.getField(field.fieldId).rows ?? []).map((row) => row.rowKey);
  }
  return rowKeys;
}

/** A draft captured from the live session, whose values are already wire-validated. */
export interface SavedSnapshot extends SavedDraft {
  readonly values: WireRecord;
}

/** The values this page shows, and the identity each row of every repeating record holds. */
export function savedDraftOf(form: FormHandle, fixture: AdmittedFixture): SavedSnapshot {
  return {
    schemaId: fixture.artifact.schemaId,
    schemaVersion: fixture.artifact.schemaVersion,
    values: form.exportSubmission(),
    rowKeys: draftRowKeysOf(form, fixture),
  };
}

/**
 * The same snapshot, or `undefined` when the current projection cannot be exported.
 *
 * Live autosave and post-publish reconciliation read a record the user may still be editing,
 * so a signature-coverage refusal is an ordinary outcome for them rather than a failure.
 */
export function trySavedDraftOf(
  form: FormHandle,
  fixture: AdmittedFixture,
): SavedSnapshot | undefined {
  const exported = form.tryExportSubmission();
  if (!exported.ok) return undefined;
  return {
    schemaId: fixture.artifact.schemaId,
    schemaVersion: fixture.artifact.schemaVersion,
    values: exported.values,
    rowKeys: draftRowKeysOf(form, fixture),
  };
}

/**
 * One draft's committed content, as a single string two drafts can be compared by.
 *
 * The values come out of the session in declaration order and the row-key lists in the same
 * order, so two reads of one record spell the same text: a comparison is "did the committed
 * record move", not "did the page render".
 */
export function draftSignature(draft: SavedDraft): string {
  return JSON.stringify({
    schemaId: draft.schemaId,
    schemaVersion: draft.schemaVersion,
    values: draft.values,
    rowKeys: draft.rowKeys,
  });
}

/**
 * The assigned row identities a draft carries, in the shape a session replays.
 *
 * A natural key is already a value, so reopening the record rebuilds it. An assigned key is
 * minted, and a session that seeded a fresh set would address rows the saved record never held;
 * the manifest is how the saved draft keeps the identities it was written with. Only arrays
 * whose keys are assigned are stated.
 */
export function rowManifestOf(
  artifact: CompiledSchema,
  draft: SavedDraft,
): Readonly<Record<string, readonly string[]>> | undefined {
  const manifest: Record<string, readonly string[]> = {};
  for (const field of artifact.fields) {
    if (field.primitive !== 'array' || field.rowKey?.mode !== 'assigned') continue;
    const keys = draft.rowKeys[field.fieldId];
    if (keys === undefined || !keys.every((key) => typeof key === 'string')) continue;
    manifest[field.fieldId] = keys;
  }
  return Object.keys(manifest).length === 0 ? undefined : manifest;
}

/**
 * A reading layout for a retained version that ships none.
 *
 * The compiled successor carries declarations and rules but no layout, because the document it
 * retains is the behavioural change and not a redesign. The page still owes the reader a form,
 * so it paints one section in declaration order.
 */
export function withPreviewLayout(artifact: CompiledSchema): CompiledSchema {
  if (artifact.layout !== undefined && artifact.layout.length > 0) return artifact;
  const children: readonly LayoutNode[] = artifact.fields.map((field) => ({
    kind: 'field',
    fieldId: field.fieldId,
    colSpan: 1,
  }));
  const layout: readonly LayoutNode[] = [
    { kind: 'section', titleKey: 'form.title', columns: 1, children },
  ];
  return { ...artifact, layout };
}

/** The provider props a live re-evaluation must reproduce, without the values. */
export interface EvaluationBase {
  readonly artifact: CompiledSchema;
  readonly env: EvaluationEnv;
  readonly context: Readonly<Record<string, unknown>>;
  readonly access: AccessSource;
  readonly redacted?: readonly FieldRef[];
}

/** One evaluation input from the session facts and a record. */
export function evaluationInputOf(
  values: Readonly<Record<string, unknown>>,
  base: EvaluationBase,
): EvaluationInput {
  return {
    values,
    context: base.context,
    ...(base.redacted === undefined ? {} : { redacted: base.redacted }),
    ...base.access,
  };
}

/**
 * The form state of the record the session currently holds.
 *
 * It is the same evaluation the bindings run, run once more for a view that is not the form.
 * The panel mounts when its tab is opened, so "current" is the record as the user left it; a
 * failure to evaluate is caught by the caller and reported beside the view rather than thrown
 * from render.
 */
export function liveStateOf(
  values: Readonly<Record<string, unknown>>,
  base: EvaluationBase,
): FormState {
  return describeFormState(base.artifact, evaluationInputOf(values, base), base.env);
}

/** One evaluation's answer, or the failure that kept it from being one. */
export type LiveStateOutcome =
  | { readonly kind: 'state'; readonly state: FormState }
  | { readonly kind: 'failed'; readonly detail: string };

/**
 * The live form state, with an evaluation failure kept as a value.
 *
 * A component that renders an inspection view must not wrap the evaluation in `try`/`catch`:
 * the React Compiler treats a component-level exception boundary as a bailout. The boundary
 * lives here, at the seam that owns it, and the caller branches on the tagged answer.
 */
export function liveStateOutcomeOf(
  values: Readonly<Record<string, unknown>>,
  base: EvaluationBase,
): LiveStateOutcome {
  try {
    return { kind: 'state', state: liveStateOf(values, base) };
  } catch (error) {
    return {
      kind: 'failed',
      detail: error instanceof Error ? error.message : 'the record could not be evaluated',
    };
  }
}

/** One offline evaluation's canonical report, or the failure that kept it from being one. */
export type OfflineReportOutcome =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'failed'; readonly detail: string };

/** The offline report for a record, with the evaluation's failure kept as a value. */
export function offlineReportOf(
  fixture: AdmittedFixture,
  values: Readonly<Record<string, unknown>>,
): OfflineReportOutcome {
  try {
    return { kind: 'text', text: evaluateAdmitted(fixture, values) };
  } catch (error) {
    return {
      kind: 'failed',
      detail: error instanceof Error ? error.message : 'the record could not be evaluated',
    };
  }
}
