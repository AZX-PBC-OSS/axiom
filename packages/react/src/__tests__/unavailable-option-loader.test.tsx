// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CompiledField,
  CompiledSchema,
  EngineFieldState,
  OptionItem,
  OptionPage,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  useAsyncOptions,
  useField,
  useForm,
  useFormState,
} from '@azx-pbc/axiom-react';
import type { AsyncOptionList, FieldProps, FormSummary } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * A host page that marks an item unavailable reaches the derived answer, `RULES-7.1.5`.
 *
 * The page crosses the store's own boundary reader, `optionItemsOf`, which rebuilds each item
 * from the host's object. A member it dropped would make this whole capability invisible: the
 * domain would still offer the code, the record would still hold it, and the form would submit.
 * So this case drives a real `FormProvider` loader and reads the summary the store derives from
 * the domain the page machine hands the engine.
 */

const CHOICE: CompiledField = {
  fieldId: 'f_choice',
  primitive: 'string',
  control: 'select',
  optionSource: { kind: 'host', sourceId: 's_choice' },
};

const schema: CompiledSchema = {
  schemaId: 'unavailable_option_loader',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [CHOICE],
};

interface Log {
  readonly summaries: FormSummary[];
  readonly fields: Map<string, FieldProps>;
  readonly engineFields: Map<string, EngineFieldState>;
  readonly lists: Map<string, AsyncOptionList>;
  readonly writes: Map<string, (value: WireValue) => void>;
}

function logOf(): Log {
  return {
    summaries: [],
    fields: new Map(),
    engineFields: new Map(),
    lists: new Map(),
    writes: new Map(),
  };
}

/** One loader that answers a single page, whatever the request. */
function loaderOf(items: readonly OptionItem[]): {
  readonly requests: OptionRequestCount;
  readonly sources: Readonly<Record<string, () => Promise<OptionPage>>>;
} {
  const requests: OptionRequestCount = { count: 0 };
  return {
    requests,
    sources: {
      s_choice: () => {
        requests.count += 1;
        return Promise.resolve({ items, nextCursor: null });
      },
    },
  };
}

interface OptionRequestCount {
  count: number;
}

function renderForm(
  log: Log,
  sources: Readonly<Record<string, () => Promise<OptionPage>>>,
  initialValues: Readonly<Record<string, WireValue>> = {},
): void {
  function OptionReader(): ReactElement {
    const form = useForm();
    const summary = useFormState();
    const field = useField('f_choice');
    const list = useAsyncOptions('f_choice');
    log.summaries.push(summary);
    log.fields.set('f_choice', field);
    log.engineFields.set('f_choice', form.getField('f_choice'));
    log.lists.set('f_choice', list);
    log.writes.set('f_choice', (value) => {
      form.setValue('f_choice', value);
    });
    return <span />;
  }
  render(
    <FormProvider
      compiled={schema}
      initialValues={initialValues}
      access={[{ fieldId: 'f_choice', access: 'read_write' }]}
      optionSources={sources}
      idPrefix="form"
    >
      <OptionReader />
    </FormProvider>,
  );
}

function latest(log: Log): {
  summary: FormSummary;
  field: FieldProps;
  engineField: EngineFieldState;
  list: AsyncOptionList;
} {
  const summary = log.summaries.at(-1);
  const field = log.fields.get('f_choice');
  const engineField = log.engineFields.get('f_choice');
  const list = log.lists.get('f_choice');
  if (
    summary === undefined ||
    field === undefined ||
    engineField === undefined ||
    list === undefined
  ) {
    throw new Error('the form never rendered');
  }
  return { summary, field, engineField, list };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

describe('a host page item the host marks unavailable', () => {
  it('reaches the domain, the blocker and the reason the page supplied', async () => {
    const log = logOf();
    const loader = loaderOf([
      {
        value: 'a-first',
        labelKey: 'option.a',
        available: false,
        unavailableMessageKey: 'option.unavailable',
        unavailableParams: { kind: 'kind-a' },
      },
      { value: 'a-second', labelKey: 'option.b' },
    ]);
    renderForm(log, loader.sources);
    await settle();
    expect(loader.requests.count).toBe(1);
    // The page machine keeps the host's answer, so a renderer can paint the reason it states.
    const loaded = latest(log).list.items;
    expect(loaded[0]).toEqual({
      value: 'a-first',
      labelKey: 'option.a',
      available: false,
      unavailableMessageKey: 'option.unavailable',
      unavailableParams: { kind: 'kind-a' },
    });

    // Nothing blocks while the record holds no code the page refuses.
    expect(latest(log).summary.blockers).toEqual([]);
    expect(latest(log).summary.verdict).toBe('SUBMIT');

    act(() => log.writes.get('f_choice')?.('a-first'));
    await settle();
    const { summary, field, engineField } = latest(log);
    expect(engineField.unavailableOptions).toEqual([
      {
        code: 'a-first',
        state: 'unavailable',
        messageKey: 'option.unavailable',
        params: { kind: 'kind-a' },
      },
    ]);
    expect(summary.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_choice',
        code: 'a-first',
        messageKey: 'option.unavailable',
        params: { kind: 'kind-a' },
      },
    ]);
    expect(summary.verdict).toBe('BLOCKED');
    // The chosen value is retained, exactly as it is for any other decided refusal.
    expect(field.value).toBe('a-first');
  });

  it('blocks a code the initial record holds when its page arrives', async () => {
    const log = logOf();
    const loader = loaderOf([
      {
        value: 'a-first',
        labelKey: 'option.a',
        available: false,
        unavailableMessageKey: 'option.unavailable',
      },
    ]);
    renderForm(log, loader.sources, { f_choice: 'a-first' });
    await settle();

    // No write follows the response: the page itself is a derivation input, so its arrival must
    // re-derive the held value rather than waiting for the user to touch the field.
    expect(latest(log).summary.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_choice',
        code: 'a-first',
        messageKey: 'option.unavailable',
      },
    ]);
    expect(latest(log).summary.verdict).toBe('BLOCKED');
    expect(latest(log).field.value).toBe('a-first');
  });

  it('states no message key when the page supplies no reason', async () => {
    const log = logOf();
    const loader = loaderOf([
      { value: 'a-first', labelKey: 'option.a', available: false },
      { value: 'a-second', labelKey: 'option.b' },
    ]);
    renderForm(log, loader.sources);
    await settle();
    act(() => log.writes.get('f_choice')?.('a-first'));
    await settle();
    const { summary, engineField } = latest(log);
    expect(engineField.unavailableOptions).toEqual([{ code: 'a-first', state: 'unavailable' }]);
    expect(summary.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_choice', code: 'a-first' },
    ]);
    expect(summary.verdict).toBe('BLOCKED');
  });

  it('publishes new message params when a reload changes nothing else', async () => {
    let attempt = 'first';
    const log = logOf();
    const sources = {
      s_choice: () =>
        Promise.resolve({
          items: [
            {
              value: 'a-first',
              labelKey: 'option.a',
              available: false,
              unavailableMessageKey: 'option.unavailable',
              unavailableParams: { attempt },
            },
          ],
          nextCursor: null,
        }),
    };
    renderForm(log, sources, { f_choice: 'a-first' });
    await settle();
    const initial = latest(log).summary.blockers[0];
    if (initial?.kind !== 'unavailableOption') throw new Error('no unavailable blocker');
    expect(initial.params).toEqual({ attempt: 'first' });

    attempt = 'second';
    act(() => latest(log).list.reload());
    await settle();

    const reloaded = latest(log).summary.blockers[0];
    if (reloaded?.kind !== 'unavailableOption') throw new Error('no reloaded blocker');
    expect(reloaded.params).toEqual({ attempt: 'second' });
  });

  it('preserves an own __proto__ message parameter as data', async () => {
    const unavailableParams: Record<string, WireValue> = {};
    Object.defineProperty(unavailableParams, '__proto__', {
      value: { source: 'host' },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    const log = logOf();
    const loader = loaderOf([
      {
        value: 'a-first',
        labelKey: 'option.a',
        available: false,
        unavailableMessageKey: 'option.unavailable',
        unavailableParams,
      },
    ]);
    renderForm(log, loader.sources);
    await settle();
    act(() => log.writes.get('f_choice')?.('a-first'));
    await settle();

    const blocker = latest(log).summary.blockers[0];
    if (blocker?.kind !== 'unavailableOption') throw new Error('no unavailable blocker');
    expect(Object.hasOwn(blocker.params ?? {}, '__proto__')).toBe(true);
    expect(blocker.params?.['__proto__']).toEqual({ source: 'host' });
    expect(Object.getPrototypeOf(blocker.params ?? {})).toBe(Object.prototype);
  });

  it('blocks an unavailable coded item while its domain is still incomplete', async () => {
    const log = logOf();
    renderForm(
      log,
      {
        s_choice: () =>
          Promise.resolve({
            items: [
              {
                value: 'a-first',
                labelKey: 'option.a',
                available: false,
                unavailableMessageKey: 'option.unavailable',
              },
            ],
            nextCursor: 'next',
          }),
      },
      { f_choice: 'a-first' },
    );
    await settle();

    expect(latest(log).list.domainComplete).toBe(false);
    expect(latest(log).list.hasMore).toBe(true);
    expect(latest(log).summary.verdict).toBe('BLOCKED');
    expect(latest(log).summary.blockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_choice',
        code: 'a-first',
        messageKey: 'option.unavailable',
      },
    ]);
    expect(latest(log).field.value).toBe('a-first');
  });

  it('leaves an item the page does not mark unavailable out of the answer', async () => {
    const log = logOf();
    const loader = loaderOf([
      { value: 'a-first', labelKey: 'option.a' },
      { value: 'a-second', labelKey: 'option.b' },
    ]);
    renderForm(log, loader.sources);
    await settle();
    act(() => log.writes.get('f_choice')?.('a-first'));
    await settle();
    const { summary, field } = latest(log);
    expect(summary.blockers).toEqual([]);
    expect(summary.verdict).toBe('SUBMIT');
    expect(field.value).toBe('a-first');
  });
});
