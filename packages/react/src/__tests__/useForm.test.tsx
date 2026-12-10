// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AxiomError } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { FieldError, FormHandle, FormSummary } from '@azx-pbc/axiom-react';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES, WITHHELD_SIGNATURE } from './hooks-fixture.js';

afterEach(cleanup);

interface Recorder {
  readonly handles: Set<FormHandle>;
  readonly renders: number[];
  readonly writes: Map<string, (value: WireValue) => void>;
}

function createRecorder(): Recorder {
  return { handles: new Set(), renders: [], writes: new Map() };
}

/** A consumer that holds the handle and subscribes to nothing, so only it can re-render. */
function HandleProbe({ recorder }: { readonly recorder: Recorder }): ReactElement {
  const form = useForm();
  recorder.renders.push(1);
  recorder.handles.add(form);
  return <span data-testid="handle" />;
}

function FieldProbe({
  fieldId,
  recorder,
}: {
  readonly fieldId: string;
  readonly recorder: Recorder;
}): ReactElement {
  const field = useField(fieldId);
  recorder.writes.set(fieldId, field.setValue);
  return (
    <span data-testid={fieldId} data-access={field.access}>
      {typeof field.value === 'string' ? field.value : ''}
    </span>
  );
}

interface SummaryLog {
  readonly summaries: Map<string, FormSummary>;
}

function SummaryProbe({ log }: { readonly log: SummaryLog }): ReactElement {
  log.summaries.set('current', useFormState());
  return <span data-testid="summary" />;
}

function summaryOf(log: SummaryLog): FormSummary | undefined {
  return log.summaries.get('current');
}

interface HarnessProps {
  readonly recorder: Recorder;
  readonly log?: SummaryLog;
  readonly access?: readonly (typeof HOOKS_ACCESS)[number][];
  readonly values?: Readonly<Record<string, WireValue>>;
  readonly fields?: readonly string[];
}

function Harness({ recorder, log, access, values, fields }: HarnessProps): ReactElement {
  return (
    <FormProvider
      compiled={HOOKS_SCHEMA}
      initialValues={values ?? HOOKS_VALUES}
      {...(access === undefined ? {} : { access })}
    >
      <HandleProbe recorder={recorder} />
      {log === undefined ? null : <SummaryProbe log={log} />}
      {(fields ?? ['f_note', 'f_secret']).map((fieldId) => (
        <FieldProbe key={fieldId} fieldId={fieldId} recorder={recorder} />
      ))}
    </FormProvider>
  );
}

function handleOf(recorder: Recorder): FormHandle {
  const [handle] = [...recorder.handles];
  if (handle === undefined) throw new Error('the handle never rendered');
  return handle;
}

function write(recorder: Recorder, fieldId: string, value: WireValue): void {
  const setValue = recorder.writes.get(fieldId);
  if (setValue === undefined) throw new Error(`${fieldId} never rendered`);
  setValue(value);
}

describe('the form handle', () => {
  it('renders its consumer once across five edits and keeps one identity', () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);
    const first = handleOf(recorder);
    const baseline = recorder.renders.length;

    for (const value of ['1', '2', '3', '4', '5']) {
      act(() => {
        write(recorder, 'f_note', value);
      });
    }

    expect(recorder.renders.length).toBe(baseline);
    expect(recorder.handles.size).toBe(1);
    expect(handleOf(recorder)).toBe(first);
  });

  it('touches only the binding that blocks a submission and reports it', async () => {
    const recorder = createRecorder();
    const log: SummaryLog = { summaries: new Map() };
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} log={log} />);
    const onValid = vi.fn();
    const onInvalid =
      vi.fn<(errors: readonly FieldError[], blockers: readonly unknown[]) => void>();

    await act(async () => {
      await handleOf(recorder).handleSubmit(onValid, onInvalid);
    });

    expect(onValid).not.toHaveBeenCalled();
    expect(onInvalid).toHaveBeenCalledTimes(1);
    const [errors, blockers] = onInvalid.mock.calls[0] ?? [[], []];
    expect(errors).toContainEqual({
      kind: 'required',
      blocking: true,
      status: 'FAIL',
      missing: 'missing',
      fieldId: 'f_note',
    });
    // The missing note is the only cause of the refused submission, and the blocker names the
    // binding a summary links instead of leaving the verdict unexplained.
    expect(blockers).toEqual([{ kind: 'required', fieldId: 'f_note' }]);
    // Only the required note is revealed; a control the user never visited is not marked.
    expect(summaryOf(log)?.touchedFields).toEqual(['f_note']);
    expect(summaryOf(log)?.isSubmitted).toBe(true);
    expect(summaryOf(log)?.isSubmitting).toBe(false);
  });

  it('exports the writable body on submit, including the value this session wrote', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);
    act(() => {
      write(recorder, 'f_note', 'ready to send');
      write(recorder, 'f_secret', 'TYPED-SECRET');
    });
    const onValid = vi.fn<(values: Readonly<Record<string, unknown>>) => void>();

    await act(async () => {
      await handleOf(recorder).handleSubmit(onValid);
    });

    expect(onValid).toHaveBeenCalledTimes(1);
    const values = onValid.mock.calls[0]?.[0] ?? {};
    // The body is the principal's answers only: a read_only value (`f_total`, `f_signed`) is
    // the server's record, and a masked or hidden value is not this device's either. The
    // signature is system-origin evidence the accept door verifies, so it travels.
    expect(Object.keys(values).sort()).toEqual([
      'f_amount',
      'f_name',
      'f_note',
      'f_rows',
      'f_secret',
      'f_signature',
    ]);
    // The excluded, masked and never-written values do not travel.
    expect(JSON.stringify(values)).not.toContain('EXCLUDED-SENTINEL');
    expect(JSON.stringify(values)).not.toContain('SENTINEL-MASKED');
    expect(values['f_secret']).toBe('TYPED-SECRET');

    // The stored record keeps the read_only values the server holds.
    expect(Object.keys(handleOf(recorder).exportSubmission()).sort()).toEqual([
      'f_amount',
      'f_name',
      'f_note',
      'f_rows',
      'f_secret',
      'f_signature',
      'f_signed',
      'f_total',
    ]);
  });

  it('states the export-aligned row identity of the body a compiled session exports', () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);
    const handle = handleOf(recorder);

    const rows = handle.getRowIdentity()['f_rows'];
    expect(rows?.mode).toBe('natural');
    if (rows?.mode !== 'natural') throw new Error('the fixture declares a natural-key array');
    expect(rows.rows.map((row) => (row.kind === 'key' ? row.rowKey : row.kind))).toEqual(
      Array.from({ length: 20 }, (_, index) => `r${String(index)}`),
    );

    const full = handle.tryExportSubmission();
    if (!full.ok) throw new Error('the fixture record exports');
    expect(full.rowIdentity).toEqual(handle.getRowIdentity());
    const writable = handle.tryExportSubmission({ writableOnly: true });
    if (!writable.ok) throw new Error('the fixture record exports');
    expect(handle.getRowIdentity({ writableOnly: true })).toEqual(writable.rowIdentity);
    // The session's persistence manifest stays assigned-only and untouched.
    expect(handle.getRowManifest()).toEqual({});
  });

  it('coalesces a double submit into one call', async () => {
    const recorder = createRecorder();
    const log: SummaryLog = { summaries: new Map() };
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} log={log} />);
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    let release = (): void => undefined;
    const inFlight = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onValid = vi.fn(async () => {
      await inFlight;
    });

    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    act(() => {
      first = handleOf(recorder).handleSubmit(onValid);
      second = handleOf(recorder).handleSubmit(onValid);
    });
    expect(second).toBe(first);
    expect(onValid).toHaveBeenCalledTimes(1);
    expect(summaryOf(log)?.isSubmitting).toBe(true);

    release();
    await act(async () => {
      await Promise.all([first, second]);
    });
    expect(summaryOf(log)?.isSubmitting).toBe(false);
  });

  it('returns the submission promise directly from handleSubmit', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    const onValid = vi.fn();

    let result: Promise<void> | undefined;
    await act(async () => {
      result = handleOf(recorder).handleSubmit(onValid);
      await result;
    });

    expect(result).toBeInstanceOf(Promise);
    expect(onValid).toHaveBeenCalledTimes(1);
  });

  it('keeps the deprecated submitHandler thunk working', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    const onValid = vi.fn();
    const submit = handleOf(recorder).submitHandler(onValid);

    await act(async () => {
      await submit();
    });

    expect(onValid).toHaveBeenCalledTimes(1);
  });

  it('rejects a signature-covered export and clears isSubmitting', async () => {
    const recorder = createRecorder();
    const log: SummaryLog = { summaries: new Map() };
    render(
      <Harness
        recorder={recorder}
        access={HOOKS_ACCESS}
        log={log}
        values={{ ...HOOKS_VALUES, f_signature: { ...WITHHELD_SIGNATURE } }}
      />,
    );
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    const onValid = vi.fn();
    let refusal: unknown;

    await act(async () => {
      try {
        await handleOf(recorder).handleSubmit(onValid);
      } catch (error) {
        refusal = error;
      }
    });

    expect(refusal).toBeInstanceOf(AxiomError);
    expect((refusal as AxiomError).code).toBe('SIGNATURE_COVER_EXCLUDED');
    expect(onValid).not.toHaveBeenCalled();
    expect(summaryOf(log)?.isSubmitting).toBe(false);
    // The attempt was refused, so the summary states it whether or not a host asked to handle
    // the refusal: the announcement is the record's fact, not the callback's copy of it.
    expect(summaryOf(log)?.verdictStated).toBe(true);
    expect(summaryOf(log)?.verdictSequence).toBe(1);
  });

  it('routes an export refusal to onExportRefused and resolves', async () => {
    const recorder = createRecorder();
    const log: SummaryLog = { summaries: new Map() };
    render(
      <Harness
        recorder={recorder}
        access={HOOKS_ACCESS}
        log={log}
        values={{ ...HOOKS_VALUES, f_signature: { ...WITHHELD_SIGNATURE } }}
      />,
    );
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    const onValid = vi.fn();
    const onExportRefused = vi.fn<(error: AxiomError) => void>();

    await act(async () => {
      await handleOf(recorder).handleSubmit(onValid, undefined, { onExportRefused });
    });

    expect(onValid).not.toHaveBeenCalled();
    expect(onExportRefused).toHaveBeenCalledTimes(1);
    const [refusal] = onExportRefused.mock.calls[0] ?? [];
    expect(refusal).toBeInstanceOf(AxiomError);
    expect(refusal?.code).toBe('SIGNATURE_COVER_EXCLUDED');
    expect(summaryOf(log)).toMatchObject({
      isSubmitting: false,
      isSubmitSuccessful: false,
      verdictStated: true,
      verdictSequence: 1,
    });

    await act(async () => {
      await handleOf(recorder).handleSubmit(onValid, undefined, { onExportRefused });
    });
    expect(onValid).not.toHaveBeenCalled();
    expect(onExportRefused).toHaveBeenCalledTimes(2);
    expect(summaryOf(log)).toMatchObject({
      isSubmitting: false,
      isSubmitSuccessful: false,
      verdictStated: true,
      verdictSequence: 2,
    });
  });

  it('treats an explicitly undefined export-refusal channel as the default', async () => {
    const recorder = createRecorder();
    render(
      <Harness
        recorder={recorder}
        access={HOOKS_ACCESS}
        values={{ ...HOOKS_VALUES, f_signature: { ...WITHHELD_SIGNATURE } }}
      />,
    );
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    const onValid = vi.fn();

    // A host that spreads an optional prop states `onExportRefused: undefined` rather than
    // omitting it; the option is the channel's absence, so the refusal rejects as it does when
    // the option is never stated at all.
    await act(async () => {
      await expect(
        handleOf(recorder).handleSubmit(onValid, undefined, { onExportRefused: undefined }),
      ).rejects.toBeInstanceOf(AxiomError);
    });

    expect(onValid).not.toHaveBeenCalled();
  });

  it('propagates an error thrown by onExportRefused', async () => {
    const recorder = createRecorder();
    const log: SummaryLog = { summaries: new Map() };
    render(
      <Harness
        recorder={recorder}
        access={HOOKS_ACCESS}
        log={log}
        values={{ ...HOOKS_VALUES, f_signature: { ...WITHHELD_SIGNATURE } }}
      />,
    );
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    const failure = new Error('the host could not show the refusal');
    let thrown: unknown;

    await act(async () => {
      try {
        await handleOf(recorder).handleSubmit(vi.fn(), undefined, {
          onExportRefused: () => {
            throw failure;
          },
        });
      } catch (error) {
        thrown = error;
      }
    });

    // The host's own failure is the host's: it is not swallowed, and the session still settles.
    expect(thrown).toBe(failure);
    expect(summaryOf(log)?.isSubmitting).toBe(false);
  });

  it('rejects a throwing onValid without treating it as an export refusal', async () => {
    const recorder = createRecorder();
    const log: SummaryLog = { summaries: new Map() };
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} log={log} />);
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    const failure = new Error('the server rejected the submission');
    const onExportRefused = vi.fn<(error: AxiomError) => void>();
    let thrown: unknown;

    await act(async () => {
      try {
        await handleOf(recorder).handleSubmit(
          () => {
            throw failure;
          },
          undefined,
          { onExportRefused },
        );
      } catch (error) {
        thrown = error;
      }
    });

    expect(thrown).toBe(failure);
    expect(onExportRefused).not.toHaveBeenCalled();
    // The export passed and the handler failed, so nothing was refused: no verdict is stated.
    expect(summaryOf(log)).toMatchObject({ isSubmitting: false, verdictStated: false });
  });

  it('rejects a rejected onValid without treating it as an export refusal', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    const failure = new Error('the server rejected the submission');
    const onExportRefused = vi.fn<(error: AxiomError) => void>();

    await act(async () => {
      await expect(
        handleOf(recorder).handleSubmit(
          async () => {
            throw failure;
          },
          undefined,
          { onExportRefused },
        ),
      ).rejects.toBe(failure);
    });

    expect(onExportRefused).not.toHaveBeenCalled();
  });

  it('rejects a throwing onInvalid without treating it as an export refusal', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);
    const failure = new Error('the host could not paint the failures');
    const onExportRefused = vi.fn<(error: AxiomError) => void>();
    let thrown: unknown;

    await act(async () => {
      try {
        await handleOf(recorder).handleSubmit(
          vi.fn(),
          () => {
            throw failure;
          },
          { onExportRefused },
        );
      } catch (error) {
        thrown = error;
      }
    });

    expect(thrown).toBe(failure);
    expect(onExportRefused).not.toHaveBeenCalled();
  });

  it('rejects a rejected onInvalid without treating it as an export refusal', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);
    const failure = new Error('the host could not paint the failures');
    const onExportRefused = vi.fn<(error: AxiomError) => void>();

    await act(async () => {
      await expect(
        handleOf(recorder).handleSubmit(
          vi.fn(),
          async () => {
            throw failure;
          },
          { onExportRefused },
        ),
      ).rejects.toBe(failure);
    });

    expect(onExportRefused).not.toHaveBeenCalled();
    expect(handleOf(recorder).getState()).toMatchObject({
      isSubmitting: false,
      verdictStated: true,
      verdictSequence: 1,
    });
  });

  it('forwards the export-refusal channel through the deprecated submitHandler', async () => {
    const recorder = createRecorder();
    render(
      <Harness
        recorder={recorder}
        access={HOOKS_ACCESS}
        values={{ ...HOOKS_VALUES, f_signature: { ...WITHHELD_SIGNATURE } }}
      />,
    );
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    const onExportRefused = vi.fn<(error: AxiomError) => void>();
    const submit = handleOf(recorder).submitHandler(vi.fn(), undefined, { onExportRefused });

    await act(async () => {
      await submit();
    });

    expect(onExportRefused).toHaveBeenCalledTimes(1);
    expect(onExportRefused.mock.calls[0]?.[0]).toBeInstanceOf(AxiomError);
  });

  it('states a repeated refusal as a fresh announcement and retires it on an edit', async () => {
    const recorder = createRecorder();
    const log: SummaryLog = { summaries: new Map() };
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} log={log} />);

    await act(async () => {
      await handleOf(recorder).handleSubmit(vi.fn(), vi.fn());
    });
    const first = summaryOf(log);
    expect(first).toMatchObject({ verdictStated: true, verdictSequence: 1 });

    await act(async () => {
      await handleOf(recorder).handleSubmit(vi.fn(), vi.fn());
    });
    const second = summaryOf(log);
    expect(second?.verdictSequence).toBe(2);
    // The same record kept the same verdict, so the sequence moving is what re-rendered the
    // consumer: it is the fact a live region announces the second refusal from.
    expect(second).not.toBe(first);

    act(() => {
      write(recorder, 'f_note', 'answered');
    });
    expect(summaryOf(log)).toMatchObject({ verdictStated: false, verdictSequence: 2 });
  });

  it('clears a typed write_only value on reset', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);
    act(() => {
      write(recorder, 'f_secret', 'SENTINEL-WRITE-ONLY-TYPED');
    });
    expect(document.querySelector('[data-testid="f_secret"]')?.textContent).toBe(
      'SENTINEL-WRITE-ONLY-TYPED',
    );

    act(() => {
      handleOf(recorder).reset();
    });

    expect(document.querySelector('[data-testid="f_secret"]')?.textContent).toBe('');
    const handle = handleOf(recorder);
    expect(JSON.stringify(handle.getState())).not.toContain('SENTINEL-WRITE-ONLY-TYPED');
    expect(JSON.stringify(handle.exportSubmission())).not.toContain('SENTINEL-WRITE-ONLY');
  });

  it('settles a submission that finishes after the provider unmounted', async () => {
    const recorder = createRecorder();
    const log: SummaryLog = { summaries: new Map() };
    const errorSpy = vi.spyOn(console, 'error');
    const view = render(<Harness recorder={recorder} access={HOOKS_ACCESS} log={log} />);
    act(() => {
      write(recorder, 'f_note', 'ready');
    });
    let release = (): void => undefined;
    const inFlight = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onValid = vi.fn(async () => {
      await inFlight;
    });
    let run: Promise<void> = Promise.resolve();
    act(() => {
      run = handleOf(recorder).handleSubmit(onValid);
    });

    view.unmount();
    release();
    await run;

    // A settled submission after unmount publishes nothing, so React never hears about it.
    expect(onValid).toHaveBeenCalledTimes(1);
    expect(summaryOf(log)?.isSubmitting).toBe(true);
    expect(errorSpy.mock.calls).toEqual([]);
  });

  it('re-baselines from the record a reset names', () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);

    act(() => {
      handleOf(recorder).reset({ f_note: 'a fresh start' });
    });

    expect(document.querySelector('[data-testid="f_note"]')?.textContent).toBe('a fresh start');
    expect(handleOf(recorder).getState().isDirty).toBe(false);
    expect(handleOf(recorder).getState().submitCount).toBe(0);
  });
});

describe('imperative setAccess', () => {
  it('sticks when the provider supplies no access source and publishes it to controls', () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} />);
    expect(document.querySelector('[data-testid="f_note"]')?.getAttribute('data-access')).toBe(
      'read_only',
    );

    act(() => {
      handleOf(recorder).setAccess({ accessVersion: 1, defaultAccess: 'read_write', rules: [] });
    });

    expect(handleOf(recorder).getField('f_note').enabled).toBe(true);
    expect(document.querySelector('[data-testid="f_note"]')?.getAttribute('data-access')).toBe(
      'read_write',
    );
  });

  it('yields to the provider’s access prop', () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} access={HOOKS_ACCESS} />);
    const widen: AccessOverlay = { accessVersion: 9, defaultAccess: 'read_write', rules: [] };

    act(() => {
      handleOf(recorder).setAccess(widen);
    });

    // The prop remains the access authority: the masked value stays withheld.
    expect(handleOf(recorder).getField('f_masked').access).toBe('masked');
    expect(handleOf(recorder).getField('f_hidden').access).toBe('hidden');
  });
});
