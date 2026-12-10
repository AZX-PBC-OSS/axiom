// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AxiomError, canonicalizeRestricted, fieldKey } from '@azx-pbc/axiom-runtime';
import { sealsPerformed } from '@azx-pbc/axiom-runtime/testing';
import type {
  AccessEntry,
  AccessOverlay,
  CompiledField,
  CompiledSchema,
  FieldRef,
  FormBlocker,
  OptionPage,
  ValueState,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  AccessSourceError,
  PreviewFormProvider,
  useAsyncOptions,
  useField,
  useForm,
  useFormState,
  useGate,
  useWatch,
  seededIdFactory,
} from '@azx-pbc/axiom-react';
import type {
  AsyncOptionList,
  FieldError,
  FieldProps,
  FormHandle,
  FormSummary,
  GateView,
  OptionRequest,
  PreviewFormProviderProps,
} from '@azx-pbc/axiom-react';
import { previewSource } from '../../../../test/support/preview-source.js';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES, WITHHELD_SIGNATURE } from './hooks-fixture.js';

afterEach(cleanup);

/**
 * The session doors over an opaque preview draft: submission, gates, and the live inputs a host
 * replaces while the user is typing.
 *
 * A preview is a draft a host evaluates live, so every one of these is a state a studio reaches:
 * a refused submit, a repaired record, an export the runtime refuses, a revoked value and an
 * access answer replaced imperatively.
 */

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly watches: Map<string, ValueState>;
  readonly handles: Map<string, FormHandle>;
  readonly summaries: Map<string, FormSummary>;
  readonly gates: Map<string, GateView | undefined>;
  readonly lists: Map<string, AsyncOptionList>;
}

function createLog(): Log {
  return {
    fields: new Map(),
    watches: new Map(),
    handles: new Map(),
    summaries: new Map(),
    gates: new Map(),
    lists: new Map(),
  };
}

function FieldReader({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: Log;
}): ReactElement {
  const field = useField(fieldId);
  log.fields.set(fieldId, field);
  log.watches.set(fieldId, useWatch(fieldId));
  return <span data-testid={fieldId} data-access={field.access} />;
}

function SessionReaders({
  log,
  fieldIds,
  gates = false,
}: {
  readonly log: Log;
  readonly fieldIds: readonly string[];
  readonly gates?: boolean;
}): ReactElement {
  const form = useForm();
  log.handles.set('form', form);
  log.summaries.set('current', useFormState());
  return (
    <>
      {gates ? <GateReaders log={log} /> : null}
      {fieldIds.map((fieldId) => (
        <FieldReader key={fieldId} fieldId={fieldId} log={log} />
      ))}
    </>
  );
}

/** The two gates the advanced draft declares: the designated one and a soft one. */
function GateReaders({ log }: { readonly log: Log }): ReactElement {
  log.gates.set('primary', useGate());
  log.gates.set('other', useGate('g_other'));
  return <span />;
}

interface MountProps {
  readonly log: Log;
  readonly schema?: CompiledSchema;
  readonly values?: Readonly<Record<string, WireValue>>;
  readonly access?: readonly AccessEntry[];
  readonly fieldIds?: readonly string[];
  readonly gates?: boolean;
  readonly redacted?: readonly FieldRef[];
  readonly sessionWrites?: readonly FieldRef[];
  readonly env?: { readonly recordDate?: string };
  readonly requests?: OptionRequest[];
  readonly idFactory?: () => string;
  readonly rowManifest?: Readonly<Record<string, readonly string[]>>;
}

function Mount({
  log,
  schema = ADVANCED_SCHEMA,
  values = ADVANCED_VALUES,
  access = ADVANCED_ACCESS,
  fieldIds = ['f_line', 'f_other'],
  gates = true,
  redacted,
  sessionWrites,
  env,
  requests,
  idFactory,
  rowManifest,
}: MountProps): ReactElement {
  return (
    <PreviewFormProvider
      preview={previewSource(schema)}
      initialValues={values}
      access={access}
      {...(redacted === undefined ? {} : { redacted })}
      {...(sessionWrites === undefined ? {} : { sessionWrites })}
      {...(env === undefined ? {} : { env })}
      {...(idFactory === undefined ? {} : { idFactory })}
      {...(rowManifest === undefined ? {} : { rowManifest })}
      {...(requests === undefined
        ? {}
        : {
            optionSources: {
              s_choice: (request: OptionRequest): Promise<OptionPage> => {
                requests.push(request);
                return Promise.resolve({ items: [], nextCursor: null });
              },
            },
          })}
    >
      <SessionReaders log={log} fieldIds={fieldIds} gates={gates} />
      {requests === undefined ? null : <OptionsReader log={log} />}
    </PreviewFormProvider>
  );
}

function OptionsReader({ log }: { readonly log: Log }): ReactElement {
  log.lists.set('f_choice', useAsyncOptions('f_choice'));
  return <span />;
}

function handleOf(log: Log): FormHandle {
  const handle = log.handles.get('form');
  if (handle === undefined) throw new Error('the handle never rendered');
  return handle;
}

function fieldOf(log: Log, fieldId: string): FieldProps {
  const field = log.fields.get(fieldId);
  if (field === undefined) throw new Error(`${fieldId} never rendered`);
  return field;
}

function summaryOf(log: Log): FormSummary {
  const summary = log.summaries.get('current');
  if (summary === undefined) throw new Error('the summary never rendered');
  return summary;
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

/** The fixture's access with one binding answered read-only instead. */
function readOnly(access: readonly AccessEntry[], fieldId: string): readonly AccessEntry[] {
  return [...access.filter((entry) => entry.fieldId !== fieldId), { fieldId, access: 'read_only' }];
}

describe('a preview session answers a submission', () => {
  it('refuses an incomplete draft, naming the failures and stating the verdict', async () => {
    const log = createLog();
    render(<Mount log={log} />);
    const onValid = vi.fn();
    const onInvalid =
      vi.fn<(errors: readonly FieldError[], blockers: readonly FormBlocker[]) => void>();

    await act(async () => {
      await handleOf(log).handleSubmit(onValid, onInvalid);
    });

    expect(onValid).not.toHaveBeenCalled();
    expect(onInvalid).toHaveBeenCalledTimes(1);
    const [errors, blockers] = onInvalid.mock.calls[0] ?? [];
    expect(errors?.map((error) => error.kind)).toContain('required');
    expect(blockers?.map((blocker) => blocker.kind)).toContain('gate');
    expect(summaryOf(log)).toMatchObject({
      verdict: 'BLOCKED',
      isSubmitting: false,
      isSubmitSuccessful: false,
      verdictStated: true,
      verdictSequence: 1,
    });
  });

  it('reaches onValid once the draft is repaired and retires the announcement', async () => {
    const log = createLog();
    render(<Mount log={log} />);
    const onValid = vi.fn();

    act(() => {
      handleOf(log).setValue('f_line', '10');
      handleOf(log).setValue('f_phone', '0123');
      handleOf(log).setValue('f_date', '2026-03-01');
    });

    await act(async () => {
      await handleOf(log).handleSubmit(onValid);
    });

    expect(onValid).toHaveBeenCalledTimes(1);
    const [values] = onValid.mock.calls[0] ?? [];
    expect(values).toMatchObject({ f_line: '10', f_phone: '0123', f_date: '2026-03-01' });
    expect(summaryOf(log)).toMatchObject({
      isSubmitting: false,
      isSubmitSuccessful: true,
      verdictStated: false,
      verdictSequence: 0,
    });
  });

  it('routes an export refusal to the host channel and resolves', async () => {
    const log = createLog();
    render(
      <Mount
        log={log}
        schema={HOOKS_SCHEMA}
        values={{ ...HOOKS_VALUES, f_signature: { ...WITHHELD_SIGNATURE } }}
        access={HOOKS_ACCESS}
        fieldIds={['f_note']}
        gates={false}
      />,
    );
    act(() => {
      handleOf(log).setValue('f_note', 'ready');
    });
    const onValid = vi.fn();
    const onExportRefused = vi.fn<(error: AxiomError) => void>();

    await act(async () => {
      await handleOf(log).handleSubmit(onValid, undefined, { onExportRefused });
    });

    expect(onValid).not.toHaveBeenCalled();
    expect(onExportRefused).toHaveBeenCalledTimes(1);
    const [refusal] = onExportRefused.mock.calls[0] ?? [];
    expect(refusal?.code).toBe('SIGNATURE_COVER_EXCLUDED');
    expect(summaryOf(log)).toMatchObject({
      isSubmitting: false,
      isSubmitSuccessful: false,
      verdictStated: true,
      verdictSequence: 1,
    });
  });

  it('refuses a proposal whose basis moved rather than throwing it', () => {
    const log = createLog();
    const { rerender } = render(<Mount log={log} />);
    const proposed = handleOf(log).propose([
      { kind: 'value', ref: { fieldId: 'f_line' }, value: '12', origin: 'user' },
    ]);
    if (proposed.outcome !== 'proposed') throw new Error(`refused: ${proposed.code}`);

    // A live input change re-opens the engine the proposal was derived from, so the candidate
    // names a basis the session no longer holds.
    rerender(<Mount log={log} env={{ recordDate: '2026-05-05' }} />);

    let refused: { readonly outcome: string; readonly code?: string } | undefined;
    act(() => {
      refused = handleOf(log).applyProposal(proposed);
    });

    // The apply door answers with the engine's refusal, so a host branches on an outcome
    // instead of catching an error the compiled arm never raises.
    expect(refused).toMatchObject({ outcome: 'refused', code: 'STALE_BASIS' });
    expect(handleOf(log).getValues()['f_line']).toBe('4');
  });

  it('runs every imperative door against the draft', async () => {
    const log = createLog();
    render(<Mount log={log} />);
    const handle = handleOf(log);

    act(() => {
      handle.setNull('f_other');
    });
    expect(handle.getValues()['f_other']).toBeNull();

    act(() => {
      handle.removeValue('f_other');
    });
    expect(Object.hasOwn(handle.getValues(), 'f_other')).toBe(false);

    let outcome: string | undefined;
    act(() => {
      outcome = handle.batch([
        { kind: 'value', ref: { fieldId: 'f_line' }, value: '20', origin: 'user' },
      ]).outcome;
    });
    expect(outcome).toBe('committed');
    expect(handle.getField('f_line').value).toEqual({ kind: 'value', value: '20' });
    expect(handle.getState().dirtyFields).toContain('f_line');
    expect(handle.exportSubmission({ writableOnly: true })['f_line']).toBe('20');

    act(() => {
      handle.reset();
    });
    expect(handle.getValues()['f_line']).toBe('4');

    // The deprecated thunk door shares the submit path, including its refused verdict.
    await act(async () => {
      await handle.submitHandler(vi.fn())();
    });
    expect(handle.getState().verdictStated).toBe(true);
    expect(handle.getState().isSubmitting).toBe(false);
  });

  it('gates the draft from the same folded state a submission reads', () => {
    const log = createLog();
    render(<Mount log={log} />);
    expect(log.gates.get('primary')?.gateId).toBe('g_line');
    expect(log.gates.get('primary')?.open).toBe(false);
    expect(log.gates.get('other')?.open).toBe(true);

    act(() => {
      handleOf(log).setValue('f_line', '10');
    });
    expect(log.gates.get('primary')?.open).toBe(true);
  });

  it('states the export-aligned identity of the rows the exported body carries without sealing a report', () => {
    const log = createLog();
    render(<Mount log={log} fieldIds={['f_rows']} gates={false} />);
    const handle = handleOf(log);
    const before = sealsPerformed();

    const identity = handle.getRowIdentity();
    expect(Object.keys(identity)).toEqual(['f_rows']);
    const people = identity['f_rows'];
    expect(people?.mode).toBe('natural');
    if (people?.mode !== 'natural') throw new Error('the draft declares a natural-key array');
    expect(people.rows.map((row) => (row.kind === 'key' ? row.rowKey : row.kind))).toEqual(
      Array.from({ length: 20 }, (_, index) => `r${String(index)}`),
    );
    // `f_tags` is a value list: its rows carry no identity of their own.
    expect(identity['f_tags']).toBeUndefined();

    const full = handle.tryExportSubmission();
    if (!full.ok) throw new Error('the draft record exports');
    // The submission answer names no report or behaviour digest; a draft states neither.
    expect(Object.keys(full).sort()).toEqual([
      'ok',
      'rowIdentity',
      'rowManifest',
      'values',
      'withheld',
    ]);
    expect(full.rowIdentity).toEqual(identity);
    expect(full.values['f_rows']).toHaveLength(people.rows.length);

    const writable = handle.tryExportSubmission({ writableOnly: true });
    if (!writable.ok) throw new Error('the draft record exports');
    expect(handle.getRowIdentity({ writableOnly: true })).toEqual(writable.rowIdentity);
    expect(sealsPerformed() - before).toBe(0);
  });

  it('withholds a member the host states redacted even though the payload never carried it', () => {
    const log = createLog();
    render(
      <Mount
        log={log}
        values={{
          ...ADVANCED_VALUES,
          f_rows: [
            { f_row_id: 'r0', f_row_kind: 'a', f_row_choice: 'a' },
            { f_row_id: 'r1', f_row_kind: 'a', f_row_choice: 'a', f_row_value: 'carried' },
          ],
        }}
        redacted={[{ fieldId: 'f_row_value', rowKey: 'r0' }]}
        fieldIds={['f_rows']}
        gates={false}
      />,
    );
    const handle = handleOf(log);

    const exported = handle.tryExportSubmission();
    if (!exported.ok) throw new Error('the draft record exports');
    expect(exported.withheld).toEqual([fieldKey({ fieldId: 'f_row_value', rowKey: 'r0' })]);
    expect(exported.rowIdentity).toEqual(handle.getRowIdentity());
    expect(exported.rowIdentity['f_rows']).toEqual({
      mode: 'natural',
      rows: [
        { kind: 'key', rowKey: 'r0' },
        { kind: 'key', rowKey: 'r1' },
      ],
    });
  });

  it('states a natural key the access policy withholds as withheld', () => {
    const log = createLog();
    const access = ADVANCED_ACCESS.map((entry) =>
      entry.fieldId === 'f_row_id'
        ? ({ fieldId: entry.fieldId, access: 'hidden' } as const)
        : entry,
    );
    render(<Mount log={log} access={access} fieldIds={['f_rows']} gates={false} />);
    const identity = handleOf(log).getRowIdentity();

    const people = identity['f_rows'];
    expect(people?.mode).toBe('natural');
    if (people?.mode !== 'natural') throw new Error('the draft declares a natural-key array');
    expect(people.rows).toHaveLength(20);
    expect(people.rows.every((row) => row.kind === 'withheld')).toBe(true);
    expect(canonicalizeRestricted(identity)).not.toContain('r0');
  });
});

describe('a preview session follows the inputs a host replaces', () => {
  it('withholds a value the host redacts on a later render and delivers it again', () => {
    const log = createLog();
    const { rerender } = render(<Mount log={log} />);
    expect(fieldOf(log, 'f_other').value).toBe('note');

    rerender(<Mount log={log} redacted={[{ fieldId: 'f_other' }]} />);
    expect(log.watches.get('f_other')).toEqual({ kind: 'withheld', reason: 'redacted' });

    rerender(<Mount log={log} />);
    expect(fieldOf(log, 'f_other').value).toBe('note');
  });

  it('delivers a write_only value the host declares a session write', () => {
    const log = createLog();
    const hooks = {
      log,
      schema: HOOKS_SCHEMA,
      values: HOOKS_VALUES,
      access: HOOKS_ACCESS,
      fieldIds: ['f_secret'],
      gates: false,
    } as const;
    const { rerender } = render(<Mount {...hooks} />);
    expect(log.watches.get('f_secret')).toEqual({ kind: 'withheld', reason: 'write_only' });

    rerender(<Mount {...hooks} sessionWrites={[{ fieldId: 'f_secret' }]} />);
    expect(log.watches.get('f_secret')).toEqual({
      kind: 'value',
      value: 'SENTINEL-WRITE-ONLY',
    });
  });

  it('applies an access prop and an imperative overlay without losing the record', () => {
    const log = createLog();
    const { rerender } = render(<Mount log={log} />);
    expect(fieldOf(log, 'f_other').access).toBe('read_write');

    rerender(<Mount log={log} access={readOnly(ADVANCED_ACCESS, 'f_other')} />);
    expect(fieldOf(log, 'f_other').access).toBe('read_only');
    expect(fieldOf(log, 'f_line').value).toBe('4');

    cleanup();
    const imperative = createLog();
    render(
      <PreviewFormProvider
        preview={previewSource(ADVANCED_SCHEMA)}
        initialValues={ADVANCED_VALUES}
        idPrefix="draft"
      >
        <SessionReaders log={imperative} fieldIds={['f_other']} gates={false} />
      </PreviewFormProvider>,
    );
    // A provider stating no access source keeps the fail-closed default.
    expect(fieldOf(imperative, 'f_other').access).toBe('read_only');

    act(() => {
      handleOf(imperative).setAccess({
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [],
      });
    });
    expect(fieldOf(imperative, 'f_other').access).toBe('read_write');
  });

  it('commits a context root the draft declares and refuses one it does not', () => {
    const CONTEXT_SCHEMA: CompiledSchema = {
      ...ADVANCED_SCHEMA,
      schemaId: 'react_preview_context_fixture',
      context: {
        roots: [{ path: 'visit_sequence', primitive: 'integer', nullability: 'optional' }],
      },
    };
    const log = createLog();
    render(<Mount log={log} schema={CONTEXT_SCHEMA} />);

    let committed: string | undefined;
    act(() => {
      committed = handleOf(log).setContext('visit_sequence', 3).outcome;
    });
    expect(committed).toBe('committed');
    // The root the draft does not declare is the engine's refusal, not a silent write.
    expect(handleOf(log).setContext('nope', 1).outcome).toBe('refused');
    expect(fieldOf(log, 'f_line').value).toBe('4');
  });

  it('reloads an option list when the record date moves, by prop and by handle', async () => {
    const requests: OptionRequest[] = [];
    const log = createLog();
    const { rerender } = render(<Mount log={log} requests={requests} />);
    await settle();
    expect(requests).toHaveLength(1);

    rerender(<Mount log={log} requests={requests} env={{ recordDate: '2026-02-02' }} />);
    await settle();
    expect(requests).toHaveLength(2);
    expect(log.lists.get('f_choice')?.meta).toBeUndefined();

    act(() => {
      handleOf(log).setEnv({ recordDate: '2026-03-03' });
    });
    await settle();
    expect(requests).toHaveLength(3);
  });

  it('mints assigned row identities from the host factory and replays a manifest', () => {
    const ASSIGNED_ITEMS: readonly CompiledField[] = [
      {
        fieldId: 'f_scores',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'decimal' },
        rowKey: { mode: 'assigned' },
      },
    ];
    const ASSIGNED_SCHEMA: CompiledSchema = {
      schemaId: 'react_preview_assigned_fixture',
      schemaVersion: 1,
      exprVersion: 1,
      fields: ASSIGNED_ITEMS,
    };
    const ASSIGNED_ACCESS: readonly AccessEntry[] = [{ fieldId: 'f_scores', access: 'read_write' }];

    const log = createLog();
    const { unmount } = render(
      <PreviewFormProvider
        preview={previewSource(ASSIGNED_SCHEMA)}
        initialValues={{ f_scores: ['1.5', '2'] }}
        access={ASSIGNED_ACCESS}
        idFactory={seededIdFactory('scores')}
        idPrefix="draft"
      >
        <SessionReaders log={log} fieldIds={['f_scores']} gates={false} />
      </PreviewFormProvider>,
    );
    const initialManifest = handleOf(log).getRowManifest();
    const minted = initialManifest['f_scores'] ?? [];
    expect(minted).toHaveLength(2);
    expect(new Set(minted).size).toBe(2);
    expect(handleOf(log).getField('f_scores').addressableRows).toEqual(minted);
    const initialIdentity = handleOf(log).getRowIdentity();
    expect(initialIdentity).toEqual({
      f_scores: { mode: 'assigned', keys: minted },
    });

    act(() => {
      fieldOf(log, 'f_scores').setValue(['1.5', '2', '3.25']);
    });
    expect(handleOf(log).getRowManifest()['f_scores']).toHaveLength(3);
    expect(handleOf(log).getField('f_scores').addressableRows).toEqual(
      handleOf(log).getRowManifest()['f_scores'],
    );
    // The export-aligned map and the persistence manifest name the same assigned rows.
    expect(handleOf(log).getRowIdentity()).toEqual({
      f_scores: {
        mode: 'assigned',
        keys: handleOf(log).getRowManifest()['f_scores'] ?? [],
      },
    });
    unmount();

    // A resumed draft replays the ids it was written with, so it addresses the same rows.
    const resumed = createLog();
    render(
      <PreviewFormProvider
        preview={previewSource(ASSIGNED_SCHEMA)}
        initialValues={{ f_scores: ['1.5', '2'] }}
        access={ASSIGNED_ACCESS}
        idFactory={seededIdFactory('other')}
        rowManifest={initialManifest}
        idPrefix="draft"
      >
        <SessionReaders log={resumed} fieldIds={['f_scores']} gates={false} />
      </PreviewFormProvider>,
    );
    expect(handleOf(resumed).getRowManifest()).toEqual(initialManifest);
    expect(handleOf(resumed).getField('f_scores').addressableRows).toEqual(minted);
    expect(handleOf(resumed).getRowIdentity()).toEqual(initialIdentity);
  });

  it('refuses both access sources at once', () => {
    // The runtime guard exists for the JavaScript caller the props union cannot reach, so the
    // pair is supplied as a value rather than spelled as JSX.
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [],
    };
    const bothSources: PreviewFormProviderProps = {
      preview: previewSource(ADVANCED_SCHEMA),
      initialValues: ADVANCED_VALUES,
      access: ADVANCED_ACCESS,
    };
    Reflect.set(bothSources, 'overlay', overlay);

    expect(() => render(createElement(PreviewFormProvider, bothSources))).toThrow(
      AccessSourceError,
    );
  });
});
