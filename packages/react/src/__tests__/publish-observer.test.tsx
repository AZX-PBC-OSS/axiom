// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode, useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { WriteRefusedError } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  PreviewFormProvider,
  useAsyncOptions,
  useField,
  useFieldArray,
  useForm,
} from '@azx-pbc/axiom-react';
import type {
  FormHandle,
  PreviewFormSource,
  PublishTrace,
  ShowErrorsPolicy,
  WriteProposal,
} from '@azx-pbc/axiom-react';
import { previewSource } from '../../../../test/support/preview-source.js';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';
import { PENDING_ACCESS, PENDING_SCHEMA, PENDING_VALUES } from './pending-proposal-fixture.js';

afterEach(cleanup);

/**
 * Which publishes reach a host's `onPublish`, and how many it gets.
 *
 * A control may commit a write from its own layout effect, and React runs layout effects
 * child-first: after the provider adopted this render's candidate and before the provider's own
 * layout effect. The observer is installed in the insertion phase so that write is reported to the
 * callback the current render states, and the change the commit adopted is delivered once, not
 * once by the control and again at the commit boundary.
 *
 * A binding subscribes to the store in a passive effect, so a trace a mount-time write delivers
 * names no binding yet; the committed binding is asserted on the update arms, where the
 * subscription already exists.
 */

type Mount = { readonly compiled: CompiledSchema } | { readonly preview: PreviewFormSource };

const COMPILED = { name: 'FormProvider', mount: { compiled: SCHEMA } } as const;
const PREVIEW = { name: 'PreviewFormProvider', mount: { preview: previewSource(SCHEMA) } } as const;
const MOUNTS: readonly { readonly name: string; readonly mount: Mount }[] = [COMPILED, PREVIEW];

/** What the tree saw: the publishes the host was told about, and what each write was answered with. */
interface Log {
  readonly traces: PublishTrace[];
  readonly writes: string[];
  readonly proposals: WriteProposal[];
  readonly handles: Map<string, FormHandle>;
}

function createLog(): Log {
  return { traces: [], writes: [], proposals: [], handles: new Map() };
}

/**
 * A control that commits a write from its own layout effect, once per token.
 *
 * The write lands after the provider adopted this render's candidate, because insertion effects
 * run before layout effects, and before the provider's own layout effect, because layout effects
 * run child-first.
 */
function LayoutWriter({
  fieldId,
  token,
  log,
}: {
  readonly fieldId: string;
  readonly token: string | null;
  readonly log: Log;
}): null {
  const field = useField(fieldId);
  const written = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (token === null || written.current === token) return;
    written.current = token;
    try {
      field.setValue(token);
      log.writes.push('returned');
    } catch (error) {
      // Only a write this session refused is an answer the case can assert; anything else is a
      // defect of the harness or the session and belongs in the failure.
      if (!(error instanceof WriteRefusedError)) throw error;
      log.writes.push(error.code);
    }
  });
  return null;
}

/** The imperative door, so a case can write after the commit under test has settled. */
function HandleReader({ log }: { readonly log: Log }): null {
  log.handles.set('form', useForm());
  return null;
}

function handleOf(log: Log): FormHandle {
  const handle = log.handles.get('form');
  if (handle === undefined) throw new Error('the form handle never rendered');
  return handle;
}

function LayoutFailure({ message }: { readonly message: string }): null {
  useLayoutEffect(() => {
    throw new Error(message);
  }, [message]);
  return null;
}

function PassiveListener({ onRun }: { readonly onRun: () => void }): null {
  useEffect(() => {
    onRun();
  }, [onRun]);
  return null;
}

/** Paints the errors a binding currently reveals under the session's `showErrors` policy. */
function VisibleErrorStatus({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  const label = field.showError
    ? field.visibleErrors
        .map((error) =>
          error.kind === 'validate' ? `${error.kind}:${error.messageKey}` : error.kind,
        )
        .join(',')
    : 'none';
  return <output aria-label={`${fieldId} errors`}>{label}</output>;
}

/** Commits a write from its layout-effect cleanup when `value` changes away from a non-null token. */
function LayoutCleanupWriter({
  fieldId,
  value,
}: {
  readonly fieldId: string;
  readonly value: string | null;
}): null {
  const { setValue } = useField(fieldId);
  useLayoutEffect(() => {
    if (value === null) return;
    return () => {
      setValue(value);
    };
  }, [setValue, value]);
  return null;
}

interface TreeProps {
  readonly provider: Mount;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly access: readonly AccessEntry[];
  readonly fieldId: string;
  readonly token: string | null;
  readonly log: Log;
  readonly showErrors?: ShowErrorsPolicy;
  readonly errorFieldId?: string;
  readonly onPublish?: (trace: PublishTrace) => void;
  readonly onWriteProposed?: (proposal: WriteProposal) => void;
  readonly layoutError?: string;
}

/** The session under test: one layout-writing control and the host's observer. */
function Tree(props: TreeProps): ReactElement {
  const session = {
    initialValues: props.values,
    access: props.access,
    ...(props.showErrors === undefined ? {} : { showErrors: props.showErrors }),
    ...(props.onPublish === undefined ? {} : { onPublish: props.onPublish }),
    ...(props.onWriteProposed === undefined ? {} : { onWriteProposed: props.onWriteProposed }),
    children: (
      <>
        <HandleReader log={props.log} />
        <LayoutWriter fieldId={props.fieldId} token={props.token} log={props.log} />
        {props.errorFieldId === undefined ? null : (
          <VisibleErrorStatus fieldId={props.errorFieldId} />
        )}
        {props.layoutError === undefined ? null : <LayoutFailure message={props.layoutError} />}
      </>
    ),
  };
  return 'preview' in props.provider ? (
    <PreviewFormProvider preview={props.provider.preview} {...session} />
  ) : (
    <FormProvider compiled={props.provider.compiled} {...session} />
  );
}

const RECORD_TREE = {
  values: INITIAL_VALUES,
  access: ACCESS,
  fieldId: 'f_a',
} as const;

describe.each(MOUNTS)('a write from a descendant layout effect under $name', ({ mount }) => {
  it('reaches onPublish on the commit that mounts the session', () => {
    const log = createLog();
    render(
      <Tree
        provider={mount}
        {...RECORD_TREE}
        token="7"
        log={log}
        onPublish={(trace) => log.traces.push(trace)}
      />,
    );

    expect({ writes: log.writes, traces: log.traces }).toEqual({
      writes: ['returned'],
      traces: [
        {
          bindings: [],
          arrays: [],
          // The counts belong to the write's own pass, so this trace is the write's publish
          // rather than a placeholder some later publish left behind.
          ruleEvaluations: {
            r_a_minimum: 1,
            r_total: 1,
            r_flag_visible: 1,
            r_hidden_compute: 1,
          },
          recordChanged: true,
        },
      ],
    });
  });

  it('reaches the callback the render that carries the write states, and names its binding', () => {
    const log = createLog();
    const previous: PublishTrace[] = [];
    const current: PublishTrace[] = [];
    const view = render(
      <Tree
        provider={mount}
        {...RECORD_TREE}
        token={null}
        log={log}
        onPublish={(trace) => previous.push(trace)}
      />,
    );
    previous.length = 0;

    view.rerender(
      <Tree
        provider={mount}
        {...RECORD_TREE}
        token="7"
        log={log}
        onPublish={(trace) => current.push(trace)}
      />,
    );

    // The re-render installs this callback before the control writes, so the write is reported to
    // the host that asked for it rather than to the one it replaced.
    expect({ current: current.map((trace) => trace.bindings), previous }).toEqual({
      current: [['f_a']],
      previous: [],
    });
  });

  it('delivers nothing once the render states no onPublish', () => {
    const log = createLog();
    const traces: PublishTrace[] = [];
    const view = render(
      <Tree
        provider={mount}
        {...RECORD_TREE}
        token={null}
        log={log}
        onPublish={(trace) => traces.push(trace)}
      />,
    );
    traces.length = 0;

    view.rerender(<Tree provider={mount} {...RECORD_TREE} token="7" log={log} />);

    expect({ traces, writes: log.writes, value: handleOf(log).getField('f_a').value }).toEqual({
      traces: [],
      writes: ['returned'],
      value: { kind: 'value', value: '7' },
    });
  });
});

describe('a commit that changes the session', () => {
  it('delivers the commit before a descendant passive effect runs', () => {
    const events: string[] = [];
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={INITIAL_VALUES}
        access={ACCESS}
        showErrors="always"
        onPublish={() => events.push('publish')}
      >
        <PassiveListener onRun={() => events.push('passive')} />
      </FormProvider>,
    );

    expect(events).toEqual(['publish', 'passive']);
  });

  it('delivers one trace, not the write and a second one from the commit boundary', () => {
    const log = createLog();
    const values: Readonly<Record<string, WireValue>> = { ...INITIAL_VALUES, f_a: '0' };
    const view = render(
      <Tree
        provider={COMPILED.mount}
        values={values}
        access={ACCESS}
        fieldId="f_b"
        errorFieldId="f_a"
        token={null}
        log={log}
        onPublish={(trace) => log.traces.push(trace)}
      />,
    );
    expect(screen.getByRole('status', { name: 'f_a errors' }).textContent).toBe('none');
    log.traces.length = 0;

    view.rerender(
      <Tree
        provider={COMPILED.mount}
        values={values}
        access={ACCESS}
        fieldId="f_b"
        errorFieldId="f_a"
        showErrors="always"
        token="7"
        log={log}
        onPublish={(trace) => log.traces.push(trace)}
      />,
    );

    // The write's publish derives every channel from the committed state, so it already carries
    // the display change this render committed. A second publish would only repeat it, and the
    // empty trace it states would tell a host a pass delivered nothing; `publish` notifies each
    // layout subscriber once, so one trace is also one notification to the chrome.
    expect(log.traces).toEqual([
      {
        bindings: ['f_b'],
        arrays: [],
        ruleEvaluations: {
          r_total: 1,
          r_flag_enabled: 1,
        },
        recordChanged: true,
      },
    ]);
    expect(handleOf(log).getField('f_b').value).toEqual({ kind: 'value', value: '7' });
    expect(screen.getByRole('status', { name: 'f_a errors' }).textContent).toBe(
      'validate:validate.a_minimum',
    );
  });

  it('delivers the revocation when the descendant layout write it carries is refused', () => {
    const revoked: readonly AccessEntry[] = ACCESS.map((entry) =>
      entry.fieldId === 'f_a' ? { fieldId: 'f_a', access: 'hidden' } : entry,
    );
    const log = createLog();
    const traces: PublishTrace[] = [];
    const view = render(
      <Tree
        provider={COMPILED.mount}
        {...RECORD_TREE}
        token={null}
        log={log}
        onPublish={(trace) => traces.push(trace)}
      />,
    );
    traces.length = 0;

    view.rerender(
      <Tree
        provider={COMPILED.mount}
        {...RECORD_TREE}
        access={revoked}
        token="9"
        log={log}
        onPublish={(trace) => traces.push(trace)}
      />,
    );

    // The refusal committed nothing, so the publish the commit boundary owes is the only thing
    // that tells a control the host just revoked `f_a`. The tree already re-rendered the withheld
    // value, so this trace names no binding; the count and the withheld value are the claim.
    expect(log.writes).toEqual(['ACCESS_DENIED']);
    expect(traces).toHaveLength(1);
    expect(handleOf(log).getField('f_a').value).toEqual({ kind: 'withheld', reason: 'hidden' });
  });

  it('delivers the commit that only announced a staged write', () => {
    const log = createLog();
    const traces: PublishTrace[] = [];
    const values: Readonly<Record<string, WireValue>> = {
      ...PENDING_VALUES,
      f_secret: 'too-long-value',
    };
    const view = render(
      <Tree
        provider={{ compiled: PENDING_SCHEMA }}
        values={values}
        access={PENDING_ACCESS}
        fieldId="f_plan"
        errorFieldId="f_secret"
        token={null}
        log={log}
        onPublish={(trace) => traces.push(trace)}
        onWriteProposed={(proposal) => log.proposals.push(proposal)}
      />,
    );
    expect(screen.getByRole('status', { name: 'f_secret errors' }).textContent).toBe('none');
    traces.length = 0;

    view.rerender(
      <Tree
        provider={{ compiled: PENDING_SCHEMA }}
        values={values}
        access={PENDING_ACCESS}
        fieldId="f_plan"
        errorFieldId="f_secret"
        showErrors="always"
        token="gold"
        log={log}
        onPublish={(trace) => traces.push(trace)}
        onWriteProposed={(proposal) => log.proposals.push(proposal)}
      />,
    );

    // A staged write notifies the form channel only, so the display change this render committed
    // is still owed to the subscribers the commit boundary publishes to.
    expect({
      writes: log.writes,
      proposals: log.proposals.length,
      traces,
      plan: handleOf(log).getField('f_plan').value,
      visibleError: screen.getByRole('status', { name: 'f_secret errors' }).textContent,
    }).toEqual({
      writes: ['returned'],
      proposals: 1,
      traces: [{ bindings: [], arrays: [], ruleEvaluations: {}, recordChanged: false }],
      plan: { kind: 'value', value: 'bronze' },
      visibleError: 'validate:m.secret',
    });
  });
});

describe('a write from a descendant layout-effect cleanup', () => {
  it('still reaches the previously installed onPublish callback during a re-render', () => {
    const log = createLog();
    const previous: PublishTrace[] = [];
    const current: PublishTrace[] = [];
    const view = render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={INITIAL_VALUES}
        access={ACCESS}
        onPublish={(trace) => previous.push(trace)}
      >
        <HandleReader log={log} />
        <LayoutCleanupWriter fieldId="f_a" value="7" />
      </FormProvider>,
    );
    previous.length = 0;

    view.rerender(
      <FormProvider
        compiled={SCHEMA}
        initialValues={INITIAL_VALUES}
        access={ACCESS}
        onPublish={(trace) => current.push(trace)}
      >
        <HandleReader log={log} />
        <LayoutCleanupWriter fieldId="f_a" value={null} />
      </FormProvider>,
    );

    // React runs child layout-effect cleanups in the mutation phase before the provider's own
    // insertion effect installs the re-render's `onPublish`, so the cleanup write reaches the
    // previously installed callback while subsequent writes reach the new one.
    expect({
      previous,
      current,
      value: handleOf(log).getField('f_a').value,
    }).toEqual({
      previous: [
        {
          bindings: ['f_a'],
          arrays: [],
          ruleEvaluations: {
            r_a_minimum: 1,
            r_total: 1,
            r_flag_visible: 1,
            r_hidden_compute: 1,
          },
          recordChanged: true,
        },
      ],
      current: [],
      value: { kind: 'value', value: '7' },
    });

    act(() => {
      handleOf(log).setValue('f_a', '8');
    });
    expect(previous).toHaveLength(1);
    expect(current.map((trace) => trace.bindings)).toEqual([['f_a']]);
  });
});

describe('a descendant that throws from its layout effect', () => {
  it('still delivers the session change committed beside the failure', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = createLog();
    const view = render(
      <Tree
        provider={COMPILED.mount}
        {...RECORD_TREE}
        token={null}
        log={log}
        onPublish={(trace) => log.traces.push(trace)}
      />,
    );
    log.traces.length = 0;

    view.rerender(
      <Tree
        provider={COMPILED.mount}
        {...RECORD_TREE}
        showErrors="always"
        token={null}
        log={log}
        layoutError="the control could not finish its layout effect"
        onPublish={(trace) => log.traces.push(trace)}
      />,
    );

    expect(screen.getByRole('alert').textContent).toContain(
      'the control could not finish its layout effect',
    );
    expect(log.traces).toHaveLength(1);

    act(() => {
      handleOf(log).setValue('f_a', '8');
    });
    expect(log.traces).toHaveLength(2);
    expect(handleOf(log).getField('f_a').value).toEqual({ kind: 'value', value: '8' });
  });
});

describe('a session under StrictMode', () => {
  it('mounts silently and keeps observing after the double invocation', () => {
    const errorSpy = vi.spyOn(console, 'error');
    const warnSpy = vi.spyOn(console, 'warn');
    const log = createLog();
    render(
      <StrictMode>
        <Tree
          provider={COMPILED.mount}
          {...RECORD_TREE}
          token="7"
          log={log}
          onPublish={(trace) => log.traces.push(trace)}
        />
      </StrictMode>,
    );
    act(() => {
      handleOf(log).setValue('f_a', '8');
    });

    expect({
      traces: log.traces.map((trace) => trace.bindings),
      errors: errorSpy.mock.calls,
      warnings: warnSpy.mock.calls,
    }).toEqual({ traces: [[], ['f_a']], errors: [], warnings: [] });
  });
});

describe('a session that unmounts', () => {
  it('detaches onPublish, so a handle captured before unmount publishes to nobody', () => {
    const log = createLog();
    const view = render(
      <Tree
        provider={COMPILED.mount}
        {...RECORD_TREE}
        token={null}
        log={log}
        onPublish={(trace) => log.traces.push(trace)}
      />,
    );
    act(() => {
      handleOf(log).setValue('f_a', '8');
    });
    expect(log.traces).toHaveLength(1);

    view.unmount();
    handleOf(log).setValue('f_a', '9');

    // The write still commits; there is no observer left to report it to.
    expect({ traces: log.traces.length, value: handleOf(log).getField('f_a').value }).toEqual({
      traces: 1,
      value: { kind: 'value', value: '9' },
    });
  });
});

describe('PublishTrace.recordChanged', () => {
  const ARRAY_AND_OPTIONS_SCHEMA: CompiledSchema = {
    schemaId: 'publish_trace_record_changed',
    schemaVersion: 1,
    exprVersion: 1,
    context: { roots: [{ path: 'context.region', primitive: 'string' }] },
    fields: [
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_pick',
        primitive: 'string',
        control: 'select',
        optionSource: { kind: 'host', sourceId: 's_pick' },
      },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_id' },
        fields: [{ fieldId: 'f_row_id', primitive: 'string', control: 'text' }],
      },
    ],
  };

  const ARRAY_AND_OPTIONS_ACCESS: readonly AccessEntry[] = [
    { fieldId: 'f_name', access: 'read_write' },
    { fieldId: 'f_pick', access: 'read_write' },
    { fieldId: 'f_rows', access: 'read_write' },
    { fieldId: 'f_row_id', access: 'read_write' },
  ];

  it('is true on value writes, structural array ops, and reset, and false on blur, session inputs, submit, and option-page loads', async () => {
    const traces: PublishTrace[] = [];
    const controls: {
      handle?: FormHandle;
      blurName?: () => void;
      appendRow?: (value: WireValue) => void;
    } = {};
    let resolvePage:
      | ((page: {
          readonly items: readonly { readonly value: WireValue; readonly labelKey: string }[];
          readonly nextCursor: string | null;
        }) => void)
      | undefined;

    function Controls(): ReactElement {
      const form = useForm();
      const nameField = useField('f_name');
      const rows = useFieldArray('f_rows');
      useAsyncOptions('f_pick');
      useEffect(() => {
        controls.handle = form;
        controls.blurName = nameField.onBlur;
        controls.appendRow = rows.append;
      }, [form, nameField.onBlur, rows.append]);
      return <div data-testid="mounted" />;
    }

    const view = render(
      <FormProvider
        compiled={ARRAY_AND_OPTIONS_SCHEMA}
        initialValues={{ f_name: 'Alice', f_pick: 'opt_a', f_rows: [{ f_row_id: 'r1' }] }}
        access={ARRAY_AND_OPTIONS_ACCESS}
        optionSources={{
          s_pick: () =>
            new Promise((resolve) => {
              resolvePage = resolve;
            }),
        }}
        onPublish={(trace) => traces.push(trace)}
      >
        <Controls />
      </FormProvider>,
    );
    traces.length = 0;

    // 1. Value write -> recordChanged: true
    act(() => {
      controls.handle?.setValue('f_name', 'Bob');
    });
    expect(traces.at(-1)?.recordChanged).toBe(true);

    // 2. Blur -> recordChanged: false
    traces.length = 0;
    act(() => {
      controls.blurName?.();
    });
    expect(traces).toHaveLength(1);
    expect(traces[0]?.recordChanged).toBe(false);

    // 3. Structural row append -> recordChanged: true
    traces.length = 0;
    act(() => {
      controls.appendRow?.({ f_row_id: 'r2' });
    });
    expect(traces.at(-1)?.recordChanged).toBe(true);

    // 4. Context / env / batch(env) / display reconfigure -> recordChanged: false
    traces.length = 0;
    act(() => {
      controls.handle?.setContext('region', 'us');
      controls.handle?.setEnv({ tier: 'client', recordDate: '2026-03-01' });
      controls.handle?.batch([{ kind: 'env', env: { tier: 'client', recordDate: '2026-03-02' } }]);
    });
    expect(traces.length).toBeGreaterThanOrEqual(3);
    expect(traces.every((trace) => trace.recordChanged === false)).toBe(true);

    // 5. Async option-page load (`optionDomainChanged`) -> recordChanged: false, no fake write pass
    await act(async () => {
      for (let hop = 0; hop < 4; hop += 1) await Promise.resolve();
    });
    traces.length = 0;
    expect(resolvePage).toBeDefined();
    await act(async () => {
      resolvePage?.({
        items: [{ value: 'opt_a', labelKey: 'option.a' }],
        nextCursor: null,
      });
      for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
    });
    expect(traces.length).toBeGreaterThanOrEqual(1);
    expect(traces.every((trace) => trace.recordChanged === false)).toBe(true);
    expect(traces.every((trace) => Object.keys(trace.ruleEvaluations).length === 0)).toBe(true);

    // 6. Submit bookkeeping -> recordChanged: false
    traces.length = 0;
    await act(async () => {
      await controls.handle?.handleSubmit(() => {});
    });
    expect(traces.length).toBeGreaterThanOrEqual(1);
    expect(traces.every((trace) => trace.recordChanged === false)).toBe(true);

    // 7. Reset -> recordChanged: true
    traces.length = 0;
    act(() => {
      controls.handle?.reset();
    });
    expect(traces).toHaveLength(1);
    expect(traces[0]?.recordChanged).toBe(true);

    // 8. Re-render with showErrors change -> recordChanged: false
    traces.length = 0;
    view.rerender(
      <FormProvider
        compiled={ARRAY_AND_OPTIONS_SCHEMA}
        initialValues={{ f_name: 'Alice', f_pick: 'opt_a', f_rows: [{ f_row_id: 'r1' }] }}
        access={ARRAY_AND_OPTIONS_ACCESS}
        showErrors="always"
        optionSources={{
          s_pick: () => Promise.resolve({ items: [], nextCursor: null }),
        }}
        onPublish={(trace) => traces.push(trace)}
      >
        <Controls />
      </FormProvider>,
    );
    expect(traces.every((trace) => trace.recordChanged === false)).toBe(true);
  });

  it('distinguishes applied vs declined staged proposals on recordChanged', () => {
    const traces: PublishTrace[] = [];
    const proposals: WriteProposal[] = [];
    const box: { handle?: FormHandle } = {};

    function Reader(): ReactElement {
      const form = useForm();
      useEffect(() => {
        box.handle = form;
      }, [form]);
      return <div />;
    }

    render(
      <FormProvider
        compiled={PENDING_SCHEMA}
        initialValues={{ ...PENDING_VALUES, f_secret: 'too-long-value' }}
        access={PENDING_ACCESS}
        onWriteProposed={(proposal) => proposals.push(proposal)}
        onPublish={(trace) => traces.push(trace)}
      >
        <Reader />
      </FormProvider>,
    );

    // Staging a write commits nothing; declining it publishes with recordChanged: false.
    traces.length = 0;
    act(() => {
      box.handle?.setValue('f_plan', 'gold');
    });
    expect(proposals).toHaveLength(1);
    const firstProposal = proposals[0];
    if (firstProposal === undefined) throw new Error('expected staged proposal');
    act(() => {
      box.handle?.discardProposal(firstProposal);
    });
    expect(traces.at(-1)?.recordChanged).toBe(false);

    // Applying a staged record write publishes with recordChanged: true.
    traces.length = 0;
    act(() => {
      box.handle?.setValue('f_plan', 'gold');
    });
    const secondProposal = proposals[1];
    if (secondProposal === undefined) throw new Error('expected second staged proposal');
    act(() => {
      box.handle?.applyProposal(secondProposal);
    });
    expect(traces.at(-1)?.recordChanged).toBe(true);
  });
});

describe('FormProvider.onPublish during handleSubmit', () => {
  it('invalidates the active attempt before export and onValid when onPublish resets during the opening submit publish', async () => {
    const log = createLog();
    const onValid = vi.fn();
    let resetTriggered = false;

    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ ...INITIAL_VALUES, f_required: 'ready' }}
        access={ACCESS}
        onPublish={(_trace, handle) => {
          if (handle.getState().isSubmitting && !resetTriggered) {
            resetTriggered = true;
            handle.reset();
          }
        }}
      >
        <HandleReader log={log} />
      </FormProvider>,
    );

    const handle = handleOf(log);
    act(() => {
      handle.setValue('f_a', '9');
    });
    expect(handle.getState().verdict).toBe('SUBMIT');

    await act(async () => {
      await handle.handleSubmit(onValid);
    });

    expect(resetTriggered).toBe(true);
    expect(onValid).not.toHaveBeenCalled();
    expect(handle.getState().isSubmitting).toBe(false);
    expect(handle.getState().isSubmitSuccessful).toBe(false);
    expect(handle.getState().submitCount).toBe(0);

    await act(async () => {
      await handle.handleSubmit(onValid);
    });

    expect(onValid).toHaveBeenCalledTimes(1);
    expect(onValid).toHaveBeenCalledWith(expect.objectContaining({ f_a: '2' }));
    expect(handle.getState().isSubmitting).toBe(false);
    expect(handle.getState().isSubmitSuccessful).toBe(true);
    expect(handle.getState().submitCount).toBe(1);
  });
});
