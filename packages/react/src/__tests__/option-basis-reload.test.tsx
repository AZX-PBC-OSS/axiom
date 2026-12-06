// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AccessOverlay,
  EvaluationEnv,
  OptionItem,
  OptionPage,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, useAsyncOptions, useField, useForm } from '@azx-pbc/axiom-react';
import type { AsyncOptionList, OptionRequest } from '@azx-pbc/axiom-react';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';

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
