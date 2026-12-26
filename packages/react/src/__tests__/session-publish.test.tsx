// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { createRef, useEffect } from 'react';
import type { ReactElement, ReactNode, RefObject } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  PreviewFormProvider,
  useAsyncOptions,
  useField,
  useSessionPublish,
} from '@azx-pbc/axiom-react';
import type {
  FormHandle,
  OptionLoader,
  PreviewFormSource,
  PublishTrace,
  SessionPublish,
  WriteProposal,
} from '@azx-pbc/axiom-react';
import { previewSource } from '../../../../test/support/preview-source.js';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';
import { PENDING_ACCESS, PENDING_SCHEMA, PENDING_VALUES } from './pending-proposal-fixture.js';

afterEach(cleanup);

const EMPTY_TRACE: PublishTrace = {
  bindings: [],
  arrays: [],
  ruleEvaluations: {},
  recordChanged: false,
};

interface PublishLog {
  readonly snapshots: SessionPublish[];
  readonly onPublish: PublishTrace[];
  readonly events: string[];
}

function createLog(): PublishLog {
  return { snapshots: [], onPublish: [], events: [] };
}

function PublishObserver({
  capture,
}: {
  readonly capture: (snapshot: SessionPublish) => void;
}): ReactElement {
  const snapshot = useSessionPublish();
  useEffect(() => {
    capture(snapshot);
  }, [capture, snapshot]);
  return (
    <output aria-label="publish snapshot">
      {String(snapshot.sequence)}:{String(snapshot.trace.recordChanged)}
    </output>
  );
}

function BlurCapture({ onBlur }: { readonly onBlur: (listener: () => void) => void }): null {
  const field = useField('f_a');
  useEffect(() => {
    onBlur(field.onBlur);
  }, [field.onBlur, onBlur]);
  return null;
}

function OptionObserver(): null {
  useAsyncOptions('f_pick');
  return null;
}

const OPTION_SCHEMA: CompiledSchema = {
  ...SCHEMA,
  fields: [
    ...SCHEMA.fields,
    {
      fieldId: 'f_pick',
      primitive: 'string',
      control: 'select',
      optionSource: { kind: 'host', sourceId: 's_pick' },
    },
  ],
};

const OPTION_ACCESS: readonly AccessEntry[] = [
  ...ACCESS,
  { fieldId: 'f_pick', access: 'read_write' },
];

type Provider =
  { readonly kind: 'compiled' } | { readonly kind: 'preview'; readonly preview: PreviewFormSource };

const MOUNTS: readonly {
  readonly name: string;
  readonly provider: () => Provider;
}[] = [
  { name: 'FormProvider', provider: () => ({ kind: 'compiled' }) },
  {
    name: 'PreviewFormProvider',
    provider: () => ({ kind: 'preview', preview: previewSource(SCHEMA) }),
  },
];

interface SessionConfig {
  readonly schema?: CompiledSchema;
  readonly values?: Readonly<Record<string, WireValue>>;
  readonly access?: readonly AccessEntry[];
  readonly onWriteProposed?: (proposal: WriteProposal) => void;
  readonly optionSources?: Readonly<Record<string, OptionLoader>>;
  readonly extra?: ReactNode;
}

interface RenderedSession {
  readonly log: PublishLog;
  readonly handleRef: RefObject<FormHandle | null>;
  readonly view: ReturnType<typeof render>;
  readonly rerender: () => void;
}

function handleOf(rendered: RenderedSession): FormHandle {
  const handle = rendered.handleRef.current;
  if (handle === null) throw new Error('the form handle never rendered');
  return handle;
}

function renderSession(provider: Provider, config: SessionConfig = {}): RenderedSession {
  const schema = config.schema ?? SCHEMA;
  const log = createLog();
  const capture = (snapshot: SessionPublish): void => {
    log.snapshots.push(snapshot);
  };
  const handleRef = createRef<FormHandle>();
  const optional = {
    ...(config.onWriteProposed === undefined ? {} : { onWriteProposed: config.onWriteProposed }),
    ...(config.optionSources === undefined ? {} : { optionSources: config.optionSources }),
  };
  const build = (): ReactElement => {
    const common = {
      initialValues: config.values ?? INITIAL_VALUES,
      access: config.access ?? ACCESS,
      handleRef,
      onPublish: (trace: PublishTrace) => {
        log.onPublish.push(trace);
        log.events.push('onPublish');
      },
      ...optional,
      children: (
        <>
          <PublishObserver capture={capture} />
          {config.extra ?? null}
        </>
      ),
    };
    return provider.kind === 'compiled' ? (
      <FormProvider compiled={schema} {...common} />
    ) : (
      <PreviewFormProvider preview={provider.preview} {...common} />
    );
  };
  const view = render(build());
  return { log, handleRef, view, rerender: () => view.rerender(build()) };
}

describe.each(MOUNTS)('a session publish snapshot through $name', ({ provider }) => {
  it('starts at sequence 0 with the empty trace and keeps its identity between publishes', () => {
    const rendered = renderSession(provider());
    const handle = handleOf(rendered);
    const initial = handle.getPublish();

    expect(initial).toEqual({ sequence: 0, trace: EMPTY_TRACE });
    expect(Object.isFrozen(initial)).toBe(true);
    expect(handle.getPublish()).toBe(initial);
    expect(rendered.log.snapshots.at(-1)).toBe(initial);
    expect(rendered.log.onPublish).toEqual([]);

    const snapshotsBefore = rendered.log.snapshots.length;
    rendered.rerender();

    expect(rendered.log.snapshots).toHaveLength(snapshotsBefore);
    expect(rendered.log.snapshots.at(-1)).toBe(initial);
    expect(handle.getPublish()).toBe(initial);
    expect(rendered.log.onPublish).toEqual([]);
  });

  it('notifies onPublish before handle subscribers and advances once per publish', () => {
    const rendered = renderSession(provider());
    const handle = handleOf(rendered);
    const before = handle.getPublish();
    handle.subscribePublish(() => {
      rendered.log.events.push('handle');
    });

    act(() => {
      handle.setValue('f_a', '6');
    });

    const first = handle.getPublish();
    expect(first).not.toBe(before);
    expect(first.sequence).toBe(before.sequence + 1);
    expect(Object.isFrozen(first)).toBe(true);
    expect(rendered.log.onPublish).toHaveLength(1);
    expect(rendered.log.events).toEqual(['onPublish', 'handle']);
    expect(first.trace).toEqual(rendered.log.onPublish[0]);
    expect(first.trace.recordChanged).toBe(true);
    expect(rendered.log.snapshots.at(-1)).toBe(first);
    expect(screen.getByRole('status', { name: 'publish snapshot' }).textContent).toBe('1:true');

    act(() => {
      handle.setValue('f_a', '7');
    });

    const second = handle.getPublish();
    expect(second).not.toBe(first);
    expect(second.sequence).toBe(first.sequence + 1);
    expect(rendered.log.onPublish).toHaveLength(2);
    expect(rendered.log.events).toEqual(['onPublish', 'handle', 'onPublish', 'handle']);
    expect(second.trace).toEqual(rendered.log.onPublish[1]);
    expect(rendered.log.snapshots.at(-1)).toBe(second);
  });
});

describe('publish trace and channel boundaries', () => {
  it('distinguishes record writes from blur, reconfigure, and option-page publishes', async () => {
    let resolvePage:
      | ((page: {
          readonly items: readonly { readonly value: WireValue; readonly labelKey: string }[];
          readonly nextCursor: string | null;
        }) => void)
      | undefined;
    const loader: OptionLoader = () =>
      new Promise((resolve) => {
        resolvePage = resolve;
      });
    const controls: { blur?: () => void } = {};
    const rendered = renderSession(
      { kind: 'compiled' },
      {
        schema: OPTION_SCHEMA,
        values: { ...INITIAL_VALUES, f_pick: 'opt_a' },
        access: OPTION_ACCESS,
        optionSources: { s_pick: loader },
        extra: (
          <>
            <BlurCapture
              onBlur={(listener) => {
                controls.blur = listener;
              }}
            />
            <OptionObserver />
          </>
        ),
      },
    );
    const handle = handleOf(rendered);
    rendered.log.onPublish.length = 0;
    rendered.log.events.length = 0;
    rendered.log.snapshots.length = 0;

    act(() => {
      handle.setValue('f_a', '8');
    });
    const afterWrite = handle.getPublish();
    expect(afterWrite.trace.recordChanged).toBe(true);

    act(() => {
      controls.blur?.();
    });
    const afterBlur = handle.getPublish();
    expect(afterBlur.sequence).toBe(afterWrite.sequence + 1);
    expect(afterBlur.trace.recordChanged).toBe(false);

    act(() => {
      handle.setContext('visit_sequence', 2);
    });
    const afterContext = handle.getPublish();
    expect(afterContext.sequence).toBe(afterBlur.sequence + 1);
    expect(afterContext.trace.recordChanged).toBe(false);

    await act(async () => {
      for (let hop = 0; hop < 4; hop += 1) await Promise.resolve();
    });
    expect(resolvePage).toBeDefined();
    await act(async () => {
      resolvePage?.({
        items: [{ value: 'opt_a', labelKey: 'option.a' }],
        nextCursor: null,
      });
      for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
    });
    const afterLoad = handle.getPublish();
    expect(afterLoad.sequence).toBeGreaterThan(afterContext.sequence);
    expect(afterLoad.trace.recordChanged).toBe(false);
    expect(afterLoad.trace.ruleEvaluations).toEqual({});
    expect(rendered.log.snapshots.at(-1)).toBe(afterLoad);
    expect(rendered.log.onPublish).toHaveLength(afterLoad.sequence);
    expect(rendered.log.events).toEqual(
      Array.from({ length: afterLoad.sequence }, () => 'onPublish'),
    );
  });

  it('does not notify or advance on a publishForm summary-only notification', () => {
    const proposals: WriteProposal[] = [];
    let published = 0;
    const rendered = renderSession(
      { kind: 'compiled' },
      {
        schema: PENDING_SCHEMA,
        values: PENDING_VALUES,
        access: PENDING_ACCESS,
        onWriteProposed: (proposal) => {
          proposals.push(proposal);
        },
      },
    );
    const handle = handleOf(rendered);
    const before = handle.getPublish();
    const onPublishBefore = rendered.log.onPublish.length;
    handle.subscribePublish(() => {
      published += 1;
    });

    act(() => {
      handle.setValue('f_plan', 'gold');
    });

    expect(proposals).toHaveLength(1);
    expect(handle.getState().pendingProposal).toBeDefined();
    expect(published).toBe(0);
    expect(rendered.log.onPublish).toHaveLength(onPublishBefore);
    expect(handle.getPublish()).toBe(before);
  });

  it('supports idempotent release and self-unsubscribe during notification', () => {
    const rendered = renderSession({ kind: 'compiled' });
    const handle = handleOf(rendered);
    const calls: string[] = [];
    let releaseSelf = (): void => undefined;
    releaseSelf = handle.subscribePublish(() => {
      calls.push('self');
      releaseSelf();
      releaseSelf();
    });
    const releasePeer = handle.subscribePublish(() => {
      calls.push('peer');
    });

    act(() => {
      handle.setValue('f_a', '6');
    });
    expect(calls).toEqual(['self', 'peer']);

    act(() => {
      handle.setValue('f_a', '7');
    });
    expect(calls).toEqual(['self', 'peer', 'peer']);

    releasePeer();
    releasePeer();
    act(() => {
      handle.setValue('f_a', '8');
    });
    expect(calls).toEqual(['self', 'peer', 'peer']);
  });

  it('still notifies a peer a listener releases during notification', () => {
    const rendered = renderSession({ kind: 'compiled' });
    const handle = handleOf(rendered);
    const calls: string[] = [];
    let releasePeer = (): void => undefined;
    handle.subscribePublish(() => {
      calls.push('first');
      releasePeer();
    });
    releasePeer = handle.subscribePublish(() => {
      calls.push('peer');
    });

    act(() => {
      handle.setValue('f_a', '6');
    });

    expect(calls).toEqual(['first', 'peer']);
  });

  it('stops notifying the remaining listeners when a listener unmounts the session', () => {
    const rendered = renderSession({ kind: 'compiled' });
    const handle = handleOf(rendered);
    const calls: string[] = [];
    handle.subscribePublish(() => {
      calls.push('first');
      rendered.view.unmount();
    });
    handle.subscribePublish(() => {
      calls.push('second');
    });

    act(() => {
      handle.setValue('f_a', '6');
    });

    expect(calls).toEqual(['first']);
  });

  it('stops firing for a handle captured before unmount', () => {
    const rendered = renderSession({ kind: 'compiled' });
    const handle = handleOf(rendered);
    const listener = vi.fn();
    handle.subscribePublish(listener);

    act(() => {
      handle.setValue('f_a', '6');
    });
    expect(listener).toHaveBeenCalledTimes(1);
    const publishesBeforeUnmount = rendered.log.onPublish.length;

    rendered.view.unmount();
    handle.setValue('f_a', '9');

    expect(listener).toHaveBeenCalledTimes(1);
    expect(rendered.log.onPublish).toHaveLength(publishesBeforeUnmount);
    expect(handle.getField('f_a').value).toEqual({ kind: 'value', value: '9' });
  });

  it('keeps sequence monotonic across a reentrant reset inside a listener', () => {
    const rendered = renderSession({ kind: 'compiled' });
    const handle = handleOf(rendered);
    const seen: number[] = [];
    let reset = true;
    handle.subscribePublish(() => {
      seen.push(handle.getPublish().sequence);
      if (reset) {
        reset = false;
        handle.reset();
      }
    });

    act(() => {
      handle.setValue('f_a', '9');
    });

    expect(seen).toEqual([1, 2]);
    expect(handle.getPublish().sequence).toBe(2);
    expect(rendered.log.onPublish.map((trace) => trace.recordChanged)).toEqual([true, true]);

    act(() => {
      handle.setValue('f_a', '10');
    });
    expect(handle.getPublish().sequence).toBe(3);
  });
});
