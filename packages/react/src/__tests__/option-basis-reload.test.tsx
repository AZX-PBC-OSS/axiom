// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createRef, useEffect } from 'react';
import type { ReactElement, Ref } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  AccessOverlay,
  CompiledSchema,
  EvaluationEnv,
  FieldRef,
  OptionItem,
  OptionPage,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, useAsyncOptions, useField, useForm } from '@azx-pbc/axiom-react';
import type {
  AsyncOptionList,
  FormHandle,
  OptionRequest,
  QueryDefer,
  WriteProposal,
} from '@azx-pbc/axiom-react';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES, SLOT } from './advanced-fixture.js';

/**
 * The basis a mounted picker keys its pages by: every member whose change the artifact's
 * contract says starts a load, driven through the real provider and the real hook.
 */

afterEach(cleanup);

const ITEMS: Readonly<Record<string, readonly OptionItem[]>> = {
  a: [
    { value: 'a-first', labelKey: 'option.a' },
    { value: 'a-second', labelKey: 'option.b' },
  ],
  b: [{ value: 'b-first', labelKey: 'option.a' }],
};

interface ReloadRecorder {
  readonly requests: OptionRequest[];
  readonly lists: AsyncOptionList[];
  readonly errors: string[];
  readonly envs: Map<string, (env: EvaluationEnv) => void>;
  readonly accesses: Map<string, (overlay: AccessOverlay) => void>;
  readonly writes: Map<string, (fieldId: string, value: WireValue) => void>;
}

function createRecorder(): ReloadRecorder {
  return {
    requests: [],
    lists: [],
    errors: [],
    envs: new Map(),
    accesses: new Map(),
    writes: new Map(),
  };
}

function setEnvOf(recorder: ReloadRecorder): (env: EvaluationEnv) => void {
  const setEnv = recorder.envs.get('form');
  if (setEnv === undefined) throw new Error('the driver never rendered');
  return setEnv;
}

function setAccessOf(recorder: ReloadRecorder): (overlay: AccessOverlay) => void {
  const setAccess = recorder.accesses.get('form');
  if (setAccess === undefined) throw new Error('the driver never rendered');
  return setAccess;
}

function writeOf(recorder: ReloadRecorder): (fieldId: string, value: WireValue) => void {
  const write = recorder.writes.get('form');
  if (write === undefined) throw new Error('the driver never rendered');
  return write;
}

function loaderOf(recorder: ReloadRecorder) {
  return (request: OptionRequest): Promise<OptionPage> => {
    recorder.requests.push(request);
    return Promise.resolve({
      items: ITEMS[String(request.dependsOn['f_kind'])] ?? [],
      nextCursor: null,
    });
  };
}

function Picker({ recorder }: { readonly recorder: ReloadRecorder }): ReactElement {
  const list = useAsyncOptions('f_choice');
  const field = useField('f_choice');
  recorder.lists.push(list);
  const invalid = field.errors.filter((error) => error.kind === 'invalid-value');
  recorder.errors.push(
    invalid.map((error) => (error.kind === 'invalid-value' ? error.code : '')).join(','),
  );
  return <span data-testid="picker">{`${String(list.items.length)}|${list.basisSignature}`}</span>;
}

function Driver({ recorder }: { readonly recorder: ReloadRecorder }): ReactElement {
  const form = useForm();
  recorder.envs.set('form', (env) => {
    form.setEnv(env);
  });
  recorder.accesses.set('form', (overlay) => {
    form.setAccess(overlay);
  });
  recorder.writes.set('form', (fieldId, value) => {
    form.setValue(fieldId, value);
  });
  return <span />;
}

/**
 * The provider without an `access` prop: the session's own `setAccess` is then the access
 * authority, which is how a host bumps the access version while a picker is mounted.
 */
function Harness({
  recorder,
  hostedAccess = true,
}: {
  readonly recorder: ReloadRecorder;
  readonly hostedAccess?: boolean;
}): ReactElement {
  return (
    <FormProvider
      compiled={ADVANCED_SCHEMA}
      initialValues={ADVANCED_VALUES}
      {...(hostedAccess ? { access: ADVANCED_ACCESS } : {})}
      optionSources={{ s_choice: loaderOf(recorder) }}
    >
      <Driver recorder={recorder} />
      <Picker recorder={recorder} />
    </FormProvider>
  );
}

function latest(recorder: ReloadRecorder): AsyncOptionList {
  const list = recorder.lists.at(-1);
  if (list === undefined) throw new Error('the picker never rendered');
  return list;
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

describe('the basis a mounted picker reloads on', () => {
  it('starts one load when the session record date moves', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} />);
    await settle();
    expect(recorder.requests).toHaveLength(1);
    const before = latest(recorder).basisSignature;

    act(() => setEnvOf(recorder)({ recordDate: '2026-03-01' }));
    await settle();

    expect(latest(recorder).basisSignature).not.toBe(before);
    expect(recorder.requests).toHaveLength(2);
  });

  it('starts one load when the access version moves', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} hostedAccess={false} />);
    await settle();
    expect(recorder.requests).toHaveLength(1);

    act(() => setAccessOf(recorder)({ accessVersion: 1, defaultAccess: 'read_write', rules: [] }));
    await settle();
    expect(recorder.requests).toHaveLength(2);
    const before = latest(recorder).basisSignature;

    // The same overlay rules at a new version: no binding's props move, so only the access
    // version in the basis states that the loaded pages were keyed by a superseded answer.
    act(() => setAccessOf(recorder)({ accessVersion: 2, defaultAccess: 'read_write', rules: [] }));
    await settle();

    expect(latest(recorder).basisSignature).not.toBe(before);
    expect(recorder.requests).toHaveLength(3);
  });

  it('refuses a selection when the page that loads offers nothing', async () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} />);
    await settle();
    const write = writeOf(recorder);

    act(() => write('f_choice', 'a-first'));
    await settle();
    expect(recorder.errors.at(-1)).toBe('');

    // The dependency narrows the domain to an empty page: a loaded domain that offers the
    // selection no longer, which is the case `OPTION_NO_LONGER_ELIGIBLE` names.
    act(() => write('f_kind', 'nothing'));
    await settle();
    expect(recorder.requests).toHaveLength(2);
    expect(recorder.errors.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');
  });

  it('publishes domain completeness and resets it on reload and basis moves', async () => {
    const inFlight: DeferredPage[] = [];
    const requests: OptionRequest[] = [];
    const lists: AsyncOptionList[] = [];
    const handleRef = createRef<FormHandle>();
    function Picker(): ReactElement {
      const list = useAsyncOptions('f_choice');
      lists.push(list);
      return <span />;
    }
    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
        handleRef={handleRef}
        optionSources={{
          s_choice: (request) => {
            requests.push(request);
            const page = deferredPage();
            inFlight.push(page);
            return page.promise;
          },
        }}
      >
        <Picker />
      </FormProvider>,
    );
    await settle();
    expect(inFlight).toHaveLength(1);
    expect(lists.at(-1)?.domainComplete).toBe(false);
    inFlight[0]?.resolve({
      items: [{ value: 'c-a', labelKey: 'option.a' }],
      nextCursor: null,
    });
    await settle();
    expect(lists.at(-1)?.domainComplete).toBe(true);

    act(() => {
      lists.at(-1)?.reload();
    });
    await settle();
    expect(inFlight).toHaveLength(2);
    expect(lists.at(-1)?.domainComplete).toBe(false);
    inFlight[1]?.resolve({
      items: [{ value: 'c-a', labelKey: 'option.a' }],
      nextCursor: null,
    });
    await settle();
    expect(lists.at(-1)?.domainComplete).toBe(true);

    act(() => {
      handleRef.current?.setValue('f_kind', 'b');
    });
    await settle();
    expect(inFlight).toHaveLength(3);
    expect(lists.at(-1)?.domainComplete).toBe(false);
    inFlight[2]?.resolve({
      items: [{ value: 'c-b', labelKey: 'option.a' }],
      nextCursor: null,
    });
    await settle();
    expect(lists.at(-1)?.domainComplete).toBe(true);
    expect(requests.map((request) => String(request.dependsOn['f_kind']))).toEqual(['a', 'a', 'b']);
  });
});

describe('the hook’s refusals and releases', () => {
  it('refuses a field that declares no host source', () => {
    function NoSource(): ReactElement {
      useAsyncOptions('f_other');
      return <span />;
    }
    expect(() =>
      render(
        <FormProvider
          compiled={ADVANCED_SCHEMA}
          initialValues={ADVANCED_VALUES}
          access={ADVANCED_ACCESS}
          optionSources={{ s_choice: () => Promise.resolve({ items: [], nextCursor: null }) }}
        >
          <NoSource />
        </FormProvider>,
      ),
    ).toThrow(/no host option source/);
  });
});

/** Deferred promise helper for deterministic async option-source settlement. */
interface DeferredPage {
  readonly promise: Promise<OptionPage>;
  readonly resolve: (page: OptionPage) => void;
  readonly reject: (reason: unknown) => void;
}

function deferredPage(): DeferredPage {
  let resolve: (page: OptionPage) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<OptionPage>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** One page whose single offered code names the current `f_kind` dependency value. */
function offersForKind(kind: WireValue | undefined): OptionPage {
  return { items: [{ value: `c-${String(kind)}`, labelKey: 'option.a' }], nextCursor: null };
}

/** Synchronous defer port for deterministic search-debounce tests without timers. */
function manualDefer(): { readonly defer: QueryDefer; readonly flush: () => void } {
  let pending: (() => void) | undefined;
  return {
    defer: (callback) => {
      pending = callback;
      return (): void => {
        if (pending === callback) pending = undefined;
      };
    },
    flush: (): void => {
      const run = pending;
      pending = undefined;
      run?.();
    },
  };
}

/** Schema with a suggestion-bearing rule on `f_kind` so `onWriteProposed` stages dependency edits. */
const STAGED_CHOICE_SCHEMA: CompiledSchema = {
  ...ADVANCED_SCHEMA,
  schemaId: 'react_option_domain_staged',
  rules: [
    ...(ADVANCED_SCHEMA.rules ?? []),
    {
      ruleId: 'r_kind_suggest',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_kind',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.line',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_kind' },
          { kind: 'literal', domain: 'string', value: 'a' },
        ],
      },
      suggests: [
        {
          labelKey: 'option.a',
          operations: [
            {
              kind: 'value',
              ref: { fieldId: 'f_kind' },
              value: { kind: 'literal', domain: 'string', value: 'a' },
            },
          ],
        },
      ],
    },
  ],
};

describe('immediate option-domain hygiene across session transitions', () => {
  const VALID_BASE: Readonly<Record<string, WireValue>> = {
    ...ADVANCED_VALUES,
    f_line: '12',
    f_phone: '+12025550100',
    f_date: '2026-03-01',
  };

  it('reset() with a changed dependency does not judge the new record against previous page evidence', async () => {
    const requests: OptionRequest[] = [];
    const handleRef = createRef<FormHandle>();
    function ChoicePicker(): ReactElement {
      const list = useAsyncOptions('f_choice');
      return <span data-items={String(list.items.length)} />;
    }

    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={{ ...VALID_BASE, f_kind: 'a', f_choice: 'c-a' }}
        access={ADVANCED_ACCESS}
        handleRef={handleRef}
        optionSources={{
          s_choice: (request) => {
            requests.push(request);
            return Promise.resolve(offersForKind(request.dependsOn['f_kind']));
          },
          s_slots: () =>
            Promise.resolve({
              items: [{ value: SLOT, labelKey: 'option.a' }],
              nextCursor: null,
            }),
        }}
      >
        <ChoicePicker />
      </FormProvider>,
    );
    await settle();

    const handle = handleRef.current;
    if (handle === null) throw new Error('the provider exposed no handle');
    expect(handle.getState().verdict).toBe('SUBMIT');
    expect(handle.getState().errors.filter((error) => error.kind === 'invalid-value')).toHaveLength(
      0,
    );

    let verdictAfterReset: string | undefined;
    let invalidAfterReset = 0;
    act(() => {
      handle.reset({ ...VALID_BASE, f_kind: 'b', f_choice: 'c-b' });
      const published = handle.getState();
      verdictAfterReset = published.verdict;
      invalidAfterReset = published.errors.filter((error) => error.kind === 'invalid-value').length;
    });

    expect(invalidAfterReset).toBe(0);
    expect(verdictAfterReset).not.toBe('BLOCKED');

    await settle();
    expect(handle.getState().errors.filter((error) => error.kind === 'invalid-value')).toHaveLength(
      0,
    );
    expect(handle.getState().verdict).toBe('SUBMIT');
    expect(requests.map((request) => String(request.dependsOn['f_kind']))).toContain('b');
  });

  it('reset() with the same dependency clears search/evidence and reloads cleanly', async () => {
    const requests: OptionRequest[] = [];
    const handleRef = createRef<FormHandle>();
    const timer = manualDefer();
    const lists: AsyncOptionList[] = [];
    function ChoicePicker(): ReactElement {
      const list = useAsyncOptions('f_choice');
      useEffect(() => {
        lists.push(list);
      });
      return <span data-items={String(list.items.length)} />;
    }

    let loadCount = 0;
    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={{ ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' }}
        access={ADVANCED_ACCESS}
        handleRef={handleRef}
        defer={timer.defer}
        optionSources={{
          s_choice: (request) => {
            requests.push(request);
            loadCount += 1;
            const code = loadCount >= 3 ? 'c-a-fresh' : 'c-a';
            return Promise.resolve({
              items: [{ value: code, labelKey: 'option.a' }],
              nextCursor: null,
            });
          },
        }}
      >
        <ChoicePicker />
      </FormProvider>,
    );
    await settle();
    expect(requests).toHaveLength(1);
    expect(lists.at(-1)?.offered.map((item) => item.value)).toEqual(['c-a']);

    // Issue a search so query state is non-empty and a debounce wait is active.
    act(() => {
      lists.at(-1)?.search('alpha');
    });
    expect(lists.at(-1)?.loading).toBe(true);
    act(() => {
      timer.flush();
    });
    await settle();
    expect(requests).toHaveLength(2);
    expect(requests[1]?.query).toBe('alpha');

    // Reset with the exact same `f_kind: 'a'` dependency; old evidence and search query must clear,
    // and the mounted picker must reload with an empty query.
    let invalidImmediately = -1;
    act(() => {
      handleRef.current?.reset({ ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a-fresh' });
      invalidImmediately =
        handleRef.current?.getState().errors.filter((error) => error.kind === 'invalid-value')
          .length ?? -1;
    });
    expect(invalidImmediately).toBe(0);

    await settle();
    expect(requests).toHaveLength(3);
    expect(requests[2]?.query).toBe('');
    expect(lists.at(-1)?.offered.map((item) => item.value)).toEqual(['c-a-fresh']);
    expect(
      handleRef.current?.getState().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(0);
  });

  it('ignores both stale in-flight resolve and reject after reset()', async () => {
    const inFlight: DeferredPage[] = [];
    const requests: OptionRequest[] = [];
    const handleRef = createRef<FormHandle>();
    const lists: AsyncOptionList[] = [];
    function ChoicePicker(): ReactElement {
      const list = useAsyncOptions('f_choice');
      useEffect(() => {
        lists.push(list);
      });
      return <span data-items={String(list.items.length)} />;
    }

    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={{ ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' }}
        access={ADVANCED_ACCESS}
        handleRef={handleRef}
        optionSources={{
          s_choice: (request) => {
            requests.push(request);
            const deferred = deferredPage();
            inFlight.push(deferred);
            return deferred.promise;
          },
        }}
      >
        <ChoicePicker />
      </FormProvider>,
    );
    await settle();
    expect(inFlight).toHaveLength(1);
    const first = inFlight[0];
    if (first === undefined) throw new Error('expected first request');

    // Reset with the SAME basis while the first request is in flight: signal aborts immediately
    // and a fresh second request begins.
    act(() => {
      handleRef.current?.reset({ ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' });
    });
    await settle();
    expect(requests[0]?.signal.aborted).toBe(true);
    expect(inFlight).toHaveLength(2);
    const second = inFlight[1];
    if (second === undefined) throw new Error('expected second request');

    // Stale resolve from the pre-reset request writes nothing.
    first.resolve({ items: [{ value: 'stale-a', labelKey: 'option.a' }], nextCursor: null });
    await settle();
    expect(lists.at(-1)?.offered).toHaveLength(0);
    expect(lists.at(-1)?.error).toBeUndefined();

    // Reset a second time (same basis) while the second request is in flight, then reject it.
    act(() => {
      handleRef.current?.reset({ ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' });
    });
    await settle();
    expect(requests[1]?.signal.aborted).toBe(true);
    expect(inFlight).toHaveLength(3);
    const third = inFlight[2];
    if (third === undefined) throw new Error('expected third request');

    second.reject(new Error('stale network failure'));
    await settle();
    expect(lists.at(-1)?.error).toBeUndefined();
    expect(lists.at(-1)?.loading).toBe(true);

    // Only the live third request's settlement commits.
    third.resolve({ items: [{ value: 'c-a', labelKey: 'option.a' }], nextCursor: null });
    await settle();
    expect(lists.at(-1)?.error).toBeUndefined();
    expect(lists.at(-1)?.offered.map((item) => item.value)).toEqual(['c-a']);
  });

  it('publishes zero stale invalid-value across prop recordDate, accessVersion, and readability-only access or redaction moves', async () => {
    const requests: OptionRequest[] = [];
    const inFlight: DeferredPage[] = [];
    const handleRef = createRef<FormHandle>();
    const observedInvalidCounts: number[] = [];

    function ChoiceObserver(): ReactElement {
      useAsyncOptions('f_choice');
      const field = useField('f_choice');
      observedInvalidCounts.push(
        field.errors.filter((error) => error.kind === 'invalid-value').length,
      );
      return <span data-invalid={String(field.invalid)} />;
    }

    function Controlled(props: {
      readonly env?: EvaluationEnv | undefined;
      readonly overlay?: AccessOverlay | undefined;
      readonly access?: readonly AccessEntry[] | undefined;
      readonly redacted?: readonly FieldRef[] | undefined;
    }): ReactElement {
      return (
        <FormProvider
          compiled={ADVANCED_SCHEMA}
          initialValues={{ ...VALID_BASE, f_kind: 'a', f_choice: 'v-only-before' }}
          handleRef={handleRef}
          {...(props.env === undefined ? {} : { env: props.env })}
          {...(props.overlay !== undefined
            ? { overlay: props.overlay }
            : { access: props.access ?? ADVANCED_ACCESS })}
          {...(props.redacted === undefined ? {} : { redacted: props.redacted })}
          optionSources={{
            s_choice: (request) => {
              requests.push(request);
              const deferred = deferredPage();
              inFlight.push(deferred);
              return deferred.promise;
            },
          }}
        >
          <ChoiceObserver />
        </FormProvider>
      );
    }

    const resolveLatest = async (): Promise<void> => {
      const latestRequest = inFlight.at(-1);
      if (latestRequest === undefined) throw new Error('expected an in-flight option request');
      latestRequest.resolve({
        items: [{ value: 'v-only-after', labelKey: 'option.a' }],
        nextCursor: null,
      });
      await settle();
    };

    const view = render(
      <Controlled
        env={{ recordDate: '2026-01-01' }}
        overlay={{ accessVersion: 1, defaultAccess: 'read_write', rules: [] }}
      />,
    );
    await settle();
    await resolveLatest();
    // Initial loaded domain (`v-only-after`) rejects `v-only-before`.
    expect(
      handleRef.current?.getState().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(1);

    // 1. Prop `recordDate` move: immediately clears stale domain before reload settles.
    observedInvalidCounts.length = 0;
    view.rerender(
      <Controlled
        env={{ recordDate: '2026-02-01' }}
        overlay={{ accessVersion: 1, defaultAccess: 'read_write', rules: [] }}
      />,
    );
    expect(observedInvalidCounts.every((count) => count === 0)).toBe(true);
    expect(
      handleRef.current?.getState().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(0);
    await settle();
    expect(requests).toHaveLength(2);
    await resolveLatest();
    expect(
      handleRef.current?.getState().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(1);

    // 2. Prop `accessVersion` move: immediately clears stale domain before reload settles.
    observedInvalidCounts.length = 0;
    view.rerender(
      <Controlled
        env={{ recordDate: '2026-02-01' }}
        overlay={{ accessVersion: 2, defaultAccess: 'read_write', rules: [] }}
      />,
    );
    expect(observedInvalidCounts.every((count) => count === 0)).toBe(true);
    expect(
      handleRef.current?.getState().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(0);
    await settle();
    expect(requests).toHaveLength(3);
    await resolveLatest();
    expect(
      handleRef.current?.getState().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(1);

    // 3. Readability-only redaction move (same `accessVersion: 2`, `f_kind` redacted):
    // immediately clears stale domain and starts no request while unreadable.
    observedInvalidCounts.length = 0;
    view.rerender(
      <Controlled
        env={{ recordDate: '2026-02-01' }}
        overlay={{ accessVersion: 2, defaultAccess: 'read_write', rules: [] }}
        redacted={[{ fieldId: 'f_kind' }]}
      />,
    );
    expect(observedInvalidCounts.every((count) => count === 0)).toBe(true);
    expect(
      handleRef.current?.getState().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(0);
    await settle();
    expect(requests).toHaveLength(3);

    // 4. Readability restored (same `accessVersion: 2`, redaction removed): reloads cleanly.
    view.rerender(
      <Controlled
        env={{ recordDate: '2026-02-01' }}
        overlay={{ accessVersion: 2, defaultAccess: 'read_write', rules: [] }}
        redacted={[]}
      />,
    );
    await settle();
    expect(requests).toHaveLength(4);
    await resolveLatest();
    expect(
      handleRef.current?.getState().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(1);

    // 5. Readability-only access rule change (same `accessVersion: 2`, `f_kind` masked):
    // immediately clears stale domain even though `accessVersion` did not move.
    observedInvalidCounts.length = 0;
    view.rerender(
      <Controlled
        env={{ recordDate: '2026-02-01' }}
        overlay={{
          accessVersion: 2,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_kind', access: 'masked' }],
        }}
      />,
    );
    expect(observedInvalidCounts.every((count) => count === 0)).toBe(true);
    expect(
      handleRef.current?.getState().errors.filter((error) => error.kind === 'invalid-value'),
    ).toHaveLength(0);
    await settle();
    expect(requests).toHaveLength(4);
  });

  it('publishes zero transient invalid-value on in-place dependency batch edit and staged propose()', async () => {
    const requests: OptionRequest[] = [];
    const staged: WriteProposal[] = [];
    const handleRef = createRef<FormHandle>();
    const publishedInvalidCounts: number[] = [];

    function ChoicePicker(): ReactElement {
      useAsyncOptions('f_choice');
      return <span />;
    }

    render(
      <FormProvider
        compiled={STAGED_CHOICE_SCHEMA}
        initialValues={{ ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' }}
        access={ADVANCED_ACCESS}
        handleRef={handleRef}
        onWriteProposed={(proposal) => staged.push(proposal)}
        onPublish={(_trace, handle) => {
          publishedInvalidCounts.push(
            handle.getState().errors.filter((error) => error.kind === 'invalid-value').length,
          );
        }}
        optionSources={{
          s_choice: (request) => {
            requests.push(request);
            return Promise.resolve(offersForKind(request.dependsOn['f_kind']));
          },
        }}
      >
        <ChoicePicker />
      </FormProvider>,
    );
    await settle();
    const handle = handleRef.current;
    if (handle === null) throw new Error('the provider exposed no handle');
    expect(handle.getState().errors.filter((error) => error.kind === 'invalid-value')).toHaveLength(
      0,
    );

    // 1. Direct `propose()` moving both `f_kind` and `f_choice` must not emit a bogus
    // `invalidOption` blocker from the pre-edit `f_kind='a'` domain, and must not abort live pages.
    const dryRun = handle.propose([
      { kind: 'value', ref: { fieldId: 'f_kind' }, value: 'b', origin: 'user' },
      { kind: 'value', ref: { fieldId: 'f_choice' }, value: 'c-b', origin: 'user' },
    ]);
    expect(dryRun.outcome).toBe('proposed');
    if (dryRun.outcome === 'proposed') {
      expect(dryRun.addedBlockers.filter((b) => b.kind === 'invalidOption')).toHaveLength(0);
      expect(dryRun.candidate.form.blockers.filter((b) => b.kind === 'invalidOption')).toHaveLength(
        0,
      );
      expect(dryRun.delta.addedBlockers.filter((b) => b.kind === 'invalidOption')).toHaveLength(0);
    }
    // Discarding or not applying leaves the live `f_kind='a'` session untouched.
    expect(requests).toHaveLength(1);

    // 2. Staged `batch()` via `onWriteProposed` carries zero bogus `invalidOption` blocker, and
    // applying the proposal publishes zero transient `invalid-value` while triggering a reload.
    publishedInvalidCounts.length = 0;
    act(() => {
      handle.batch([
        { kind: 'value', ref: { fieldId: 'f_kind' }, value: 'b', origin: 'user' },
        { kind: 'value', ref: { fieldId: 'f_choice' }, value: 'c-b', origin: 'user' },
      ]);
    });
    expect(staged).toHaveLength(1);
    const pending = staged[0];
    if (pending === undefined) throw new Error('expected staged proposal');
    expect(pending.addedBlockers.filter((b) => b.kind === 'invalidOption')).toHaveLength(0);

    let invalidAfterApply = -1;
    act(() => {
      const outcome = handle.applyProposal(pending);
      expect(outcome.outcome).toBe('committed');
      invalidAfterApply = handle
        .getState()
        .errors.filter((error) => error.kind === 'invalid-value').length;
    });
    expect(invalidAfterApply).toBe(0);
    expect(publishedInvalidCounts.every((count) => count === 0)).toBe(true);

    await settle();
    expect(requests.map((request) => String(request.dependsOn['f_kind']))).toEqual(['a', 'b']);
    expect(handle.getState().errors.filter((error) => error.kind === 'invalid-value')).toHaveLength(
      0,
    );
  });

  it('publishes zero transient invalid-value on direct batch() moving dependency and selection together', async () => {
    const requests: OptionRequest[] = [];
    const handleRef = createRef<FormHandle>();
    const publishedInvalidCounts: number[] = [];

    function ChoicePicker(): ReactElement {
      useAsyncOptions('f_choice');
      return <span />;
    }

    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={{ ...ADVANCED_VALUES, f_kind: 'a', f_choice: 'c-a' }}
        access={ADVANCED_ACCESS}
        handleRef={handleRef}
        onPublish={(_trace, handle) => {
          publishedInvalidCounts.push(
            handle.getState().errors.filter((error) => error.kind === 'invalid-value').length,
          );
        }}
        optionSources={{
          s_choice: (request) => {
            requests.push(request);
            return Promise.resolve(offersForKind(request.dependsOn['f_kind']));
          },
        }}
      >
        <ChoicePicker />
      </FormProvider>,
    );
    await settle();
    const handle = handleRef.current;
    if (handle === null) throw new Error('the provider exposed no handle');
    publishedInvalidCounts.length = 0;

    let invalidImmediately = -1;
    act(() => {
      const outcome = handle.batch([
        { kind: 'value', ref: { fieldId: 'f_kind' }, value: 'b', origin: 'user' },
        { kind: 'value', ref: { fieldId: 'f_choice' }, value: 'c-b', origin: 'user' },
      ]);
      expect(outcome.outcome).toBe('committed');
      invalidImmediately = handle
        .getState()
        .errors.filter((error) => error.kind === 'invalid-value').length;
    });

    expect(invalidImmediately).toBe(0);
    expect(publishedInvalidCounts.every((count) => count === 0)).toBe(true);

    await settle();
    expect(requests.map((request) => String(request.dependsOn['f_kind']))).toEqual(['a', 'b']);
    expect(handle.getState().errors.filter((error) => error.kind === 'invalid-value')).toHaveLength(
      0,
    );
  });
});

const CONTEXT_SCHEMA: CompiledSchema = {
  ...ADVANCED_SCHEMA,
  schemaId: 'react_option_context_reload',
  context: {
    roots: [
      { path: 'region', primitive: 'string' },
      { path: 'context.tier', primitive: 'string' },
      { path: 'grants', primitive: 'array', items: { primitive: 'string' } },
    ],
  },
};

function ContextChoicePicker(): ReactElement {
  useAsyncOptions('f_choice');
  return <span />;
}

function ContextRowPicker(): ReactElement {
  useAsyncOptions('f_row_choice', 'r0');
  return <span />;
}

function ContextMetaPicker({ lists }: { readonly lists: AsyncOptionList[] }): ReactElement {
  lists.push(useAsyncOptions('f_choice'));
  return <span />;
}

function ContextHarness({
  requests,
  context,
  handleRef,
}: {
  readonly requests: OptionRequest[];
  readonly context?: Readonly<Record<string, unknown>> | undefined;
  readonly handleRef?: Ref<FormHandle> | undefined;
}): ReactElement {
  return (
    <FormProvider
      compiled={CONTEXT_SCHEMA}
      initialValues={ADVANCED_VALUES}
      access={ADVANCED_ACCESS}
      handleRef={handleRef}
      {...(context === undefined ? {} : { context })}
      optionSources={{
        s_choice: (request) => {
          requests.push(request);
          return Promise.resolve({ items: [], nextCursor: null });
        },
        s_row_choice: (request) => {
          requests.push(request);
          return Promise.resolve({ items: [], nextCursor: null });
        },
      }}
    >
      <ContextChoicePicker />
      <ContextRowPicker />
    </FormProvider>
  );
}

function requestsOfSource(
  requests: readonly OptionRequest[],
  sourceId: string,
): readonly OptionRequest[] {
  return requests.filter((request) => request.sourceId === sourceId);
}

describe('option request context', () => {
  it('carries a frozen canonical copy of the provider context unaffected by external mutation', async () => {
    const requests: OptionRequest[] = [];
    const context = { region: 'north', grants: ['billing'], tier: 'gold' };
    render(<ContextHarness requests={requests} context={context} />);
    await settle();

    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.context).toEqual({ region: 'north', grants: ['billing'], tier: 'gold' });
      expect(Object.keys(request.context)).toEqual(['grants', 'region', 'tier']);
      expect(Object.isFrozen(request.context)).toBe(true);
      expect(Object.isFrozen(request.context['grants'])).toBe(true);
    }

    context.grants.push('shipping');
    context.region = 'south';
    expect(requests[0]?.context).toEqual({
      region: 'north',
      grants: ['billing'],
      tier: 'gold',
    });
    expect(requests[0]?.context['grants']).toEqual(['billing']);
  });

  it('uses one shared frozen empty context when the provider supplies none', async () => {
    const requests: OptionRequest[] = [];
    render(<ContextHarness requests={requests} />);
    await settle();

    expect(requests).toHaveLength(2);
    const [first, second] = requests;
    expect(first?.context).toEqual({});
    expect(first?.context).toBe(second?.context);
    expect(Object.isFrozen(first?.context)).toBe(true);
  });

  it('reloads top-level and row pages on a context change, and not when the context is equal', async () => {
    const requests: OptionRequest[] = [];
    const view = render(<ContextHarness requests={requests} />);
    await settle();
    expect(requests).toHaveLength(2);

    view.rerender(
      <ContextHarness
        requests={requests}
        context={{ region: 'north', grants: ['billing'], tier: 'gold' }}
      />,
    );
    await settle();
    expect(requests).toHaveLength(4);
    expect(requestsOfSource(requests, 's_choice').at(-1)?.context).toEqual({
      region: 'north',
      grants: ['billing'],
      tier: 'gold',
    });
    expect(requestsOfSource(requests, 's_row_choice').at(-1)?.context).toEqual({
      region: 'north',
      grants: ['billing'],
      tier: 'gold',
    });

    view.rerender(
      <ContextHarness
        requests={requests}
        context={{ tier: 'gold', region: 'north', grants: ['billing'] }}
      />,
    );
    await settle();
    expect(requests).toHaveLength(4);

    view.rerender(
      <ContextHarness
        requests={requests}
        context={{ tier: 'silver', region: 'north', grants: ['billing'] }}
      />,
    );
    await settle();
    expect(requests).toHaveLength(6);
    expect(requestsOfSource(requests, 's_choice').at(-1)?.context?.['tier']).toBe('silver');
    expect(requestsOfSource(requests, 's_row_choice').at(-1)?.context?.['tier']).toBe('silver');
  });

  it('reloads on an imperative context move but not an equal context write', async () => {
    const requests: OptionRequest[] = [];
    const handleRef = createRef<FormHandle>();
    render(
      <ContextHarness requests={requests} context={{ region: 'north' }} handleRef={handleRef} />,
    );
    await settle();
    expect(requests).toHaveLength(2);
    const handle = handleRef.current;
    if (handle === null) throw new Error('the provider exposed no handle');

    act(() => {
      expect(handle.setContext('region', 'north').outcome).toBe('committed');
    });
    await settle();
    expect(requests).toHaveLength(2);

    act(() => {
      expect(handle.setContext('region', 'south').outcome).toBe('committed');
    });
    await settle();
    expect(requests).toHaveLength(4);
    expect(requestsOfSource(requests, 's_choice').at(-1)?.context['region']).toBe('south');
    expect(requestsOfSource(requests, 's_row_choice').at(-1)?.context['region']).toBe('south');
  });

  it('clears page metadata when the provider context changes and replaces it for the new basis', async () => {
    const lists: AsyncOptionList[] = [];
    const requests: OptionRequest[] = [];
    const resolvers: ((page: OptionPage) => void)[] = [];
    const renderWith = (region: string): ReactElement => (
      <FormProvider
        compiled={CONTEXT_SCHEMA}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
        context={{ region }}
        optionSources={{
          s_choice: (request) => {
            requests.push(request);
            return new Promise<OptionPage>((resolve) => {
              resolvers.push(resolve);
            });
          },
        }}
      >
        <ContextMetaPicker lists={lists} />
      </FormProvider>
    );
    const view = render(renderWith('north'));
    await settle();
    expect(resolvers).toHaveLength(1);
    resolvers[0]?.({
      items: [{ value: 'c-north', labelKey: 'option.a' }],
      nextCursor: null,
      meta: { region: 'north' },
    });
    await settle();
    expect(lists.at(-1)?.meta).toEqual({ region: 'north' });

    view.rerender(renderWith('south'));
    await settle();
    expect(resolvers).toHaveLength(2);
    expect(requests.map((request) => request.context['region'])).toEqual(['north', 'south']);
    expect(lists.at(-1)?.meta).toBeUndefined();

    resolvers[1]?.({
      items: [{ value: 'c-south', labelKey: 'option.a' }],
      nextCursor: null,
      meta: { region: 'south' },
    });
    await settle();
    expect(lists.at(-1)?.meta).toEqual({ region: 'south' });
  });

  it('filters loaded option evidence when context and selection move together', async () => {
    const handleRef = createRef<FormHandle>();
    const requests: OptionRequest[] = [];
    render(
      <FormProvider
        compiled={CONTEXT_SCHEMA}
        initialValues={{ ...ADVANCED_VALUES, f_choice: 'c-north' }}
        context={{ region: 'north' }}
        access={ADVANCED_ACCESS}
        handleRef={handleRef}
        optionSources={{
          s_choice: (request) => {
            requests.push(request);
            return Promise.resolve({
              items: [{ value: `c-${String(request.context['region'])}`, labelKey: 'option.a' }],
              nextCursor: null,
            });
          },
        }}
      >
        <ContextChoicePicker />
      </FormProvider>,
    );
    await settle();
    const handle = handleRef.current;
    if (handle === null) throw new Error('the provider exposed no handle');
    expect(
      handle.getState().blockers.filter((blocker) => blocker.kind === 'invalidOption'),
    ).toHaveLength(0);

    const proposal = handle.propose([
      { kind: 'context', root: 'region', value: 'south' },
      { kind: 'value', ref: { fieldId: 'f_choice' }, value: 'c-south', origin: 'user' },
    ]);

    expect(proposal.outcome).toBe('proposed');
    if (proposal.outcome === 'proposed') {
      expect(
        proposal.candidate.form.blockers.filter((blocker) => blocker.kind === 'invalidOption'),
      ).toHaveLength(0);
      expect(
        proposal.addedBlockers.filter((blocker) => blocker.kind === 'invalidOption'),
      ).toHaveLength(0);
    }

    act(() => {
      expect(
        handle.batch([
          { kind: 'context', root: 'region', value: 'south' },
          { kind: 'value', ref: { fieldId: 'f_choice' }, value: 'c-south', origin: 'user' },
        ]).outcome,
      ).toBe('committed');
      expect(
        handle.getState().blockers.filter((blocker) => blocker.kind === 'invalidOption'),
      ).toHaveLength(0);
    });
    await settle();
    expect(requests.at(-1)?.context['region']).toBe('south');
    expect(
      handle.getState().blockers.filter((blocker) => blocker.kind === 'invalidOption'),
    ).toHaveLength(0);
  });
});
