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

interface Probe {
  readonly requests: OptionRequest[];
  readonly lists: AsyncOptionList[];
  readonly errors: string[];
  readonly envs: Map<string, (env: EvaluationEnv) => void>;
  readonly accesses: Map<string, (overlay: AccessOverlay) => void>;
  readonly writes: Map<string, (fieldId: string, value: WireValue) => void>;
}

function createProbe(): Probe {
  return {
    requests: [],
    lists: [],
    errors: [],
    envs: new Map(),
    accesses: new Map(),
    writes: new Map(),
  };
}

function setEnvOf(probe: Probe): (env: EvaluationEnv) => void {
  const setEnv = probe.envs.get('form');
  if (setEnv === undefined) throw new Error('the driver never rendered');
  return setEnv;
}

function setAccessOf(probe: Probe): (overlay: AccessOverlay) => void {
  const setAccess = probe.accesses.get('form');
  if (setAccess === undefined) throw new Error('the driver never rendered');
  return setAccess;
}

function writeOf(probe: Probe): (fieldId: string, value: WireValue) => void {
  const write = probe.writes.get('form');
  if (write === undefined) throw new Error('the driver never rendered');
  return write;
}

function loaderOf(probe: Probe) {
  return (request: OptionRequest): Promise<OptionPage> => {
    probe.requests.push(request);
    return Promise.resolve({
      items: ITEMS[String(request.dependsOn['f_kind'])] ?? [],
      nextCursor: null,
    });
  };
}

function Picker({ probe }: { readonly probe: Probe }): ReactElement {
  const list = useAsyncOptions('f_choice');
  const field = useField('f_choice');
  probe.lists.push(list);
  const invalid = field.errors.filter((error) => error.kind === 'invalid-value');
  probe.errors.push(
    invalid.map((error) => (error.kind === 'invalid-value' ? error.code : '')).join(','),
  );
  return <span data-testid="picker">{`${String(list.items.length)}|${list.basisSignature}`}</span>;
}

function Driver({ probe }: { readonly probe: Probe }): ReactElement {
  const form = useForm();
  probe.envs.set('form', (env) => {
    form.setEnv(env);
  });
  probe.accesses.set('form', (overlay) => {
    form.setAccess(overlay);
  });
  probe.writes.set('form', (fieldId, value) => {
    form.setValue(fieldId, value);
  });
  return <span />;
}

/**
 * The provider without an `access` prop: the session's own `setAccess` is then the access
 * authority, which is how a host bumps the access version while a picker is mounted.
 */
function Harness({
  probe,
  hostedAccess = true,
}: {
  readonly probe: Probe;
  readonly hostedAccess?: boolean;
}): ReactElement {
  return (
    <FormProvider
      compiled={ADVANCED_SCHEMA}
      initialValues={ADVANCED_VALUES}
      {...(hostedAccess ? { access: ADVANCED_ACCESS } : {})}
      optionSources={{ s_choice: loaderOf(probe) }}
    >
      <Driver probe={probe} />
      <Picker probe={probe} />
    </FormProvider>
  );
}

function latest(probe: Probe): AsyncOptionList {
  const list = probe.lists.at(-1);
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
    const probe = createProbe();
    render(<Harness probe={probe} />);
    await settle();
    expect(probe.requests).toHaveLength(1);
    const before = latest(probe).basisSignature;

    act(() => setEnvOf(probe)({ recordDate: '2026-03-01' }));
    await settle();

    expect(latest(probe).basisSignature).not.toBe(before);
    expect(probe.requests).toHaveLength(2);
  });

  it('starts one load when the access version moves', async () => {
    const probe = createProbe();
    render(<Harness probe={probe} hostedAccess={false} />);
    await settle();
    expect(probe.requests).toHaveLength(1);

    act(() => setAccessOf(probe)({ accessVersion: 1, defaultAccess: 'read_write', rules: [] }));
    await settle();
    expect(probe.requests).toHaveLength(2);
    const before = latest(probe).basisSignature;

    // The same overlay rules at a new version: no binding's props move, so only the access
    // version in the basis states that the loaded pages were keyed by a superseded answer.
    act(() => setAccessOf(probe)({ accessVersion: 2, defaultAccess: 'read_write', rules: [] }));
    await settle();

    expect(latest(probe).basisSignature).not.toBe(before);
    expect(probe.requests).toHaveLength(3);
  });

  it('refuses a selection when the page that loads offers nothing', async () => {
    const probe = createProbe();
    render(<Harness probe={probe} />);
    await settle();
    const write = writeOf(probe);

    act(() => write('f_choice', 'a-first'));
    await settle();
    expect(probe.errors.at(-1)).toBe('');

    // The dependency narrows the domain to an empty page: a loaded domain that offers the
    // selection no longer, which is the case `OPTION_NO_LONGER_ELIGIBLE` names.
    act(() => write('f_kind', 'nothing'));
    await settle();
    expect(probe.requests).toHaveLength(2);
    expect(probe.errors.at(-1)).toBe('OPTION_NO_LONGER_ELIGIBLE');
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
