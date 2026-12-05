// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OptionItem, OptionPage, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  useAsyncOptions,
  useField,
  useForm,
  useFormState,
} from '@azx-pbc/axiom-react';
import type { AsyncOptionList, FormHandle, OptionRequest, QueryDefer } from '@azx-pbc/axiom-react';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';

/**
 * The search text is request metadata, never a record answer.
 *
 * `packages/react/src/store/option-pages.ts` states the invariant on `OptionRequest.query`:
 * "It is request metadata rather than a record answer: it never enters `values`, no rule reads it,
 * and it appears in no report, submission or candidate delta." This test asserts one search and
 * compares the record, submission, and verdict against the snapshot taken before it.
 */

const CATALOG: readonly OptionItem[] = [
  { value: 'anvil', labelKey: 'option.a' },
  { value: 'bolt', labelKey: 'option.b' },
  { value: 'boiler', labelKey: 'option.c' },
  { value: 'cable', labelKey: 'option.d' },
];

interface OptionRecorder {
  readonly requests: OptionRequest[];
  readonly lists: AsyncOptionList[];
  readonly handles: FormHandle[];
  readonly verdicts: string[];
}

function matching(request: OptionRequest): readonly OptionItem[] {
  return CATALOG.filter((item) =>
    String(item.value).toLowerCase().includes(request.query.toLowerCase()),
  );
}

function Host({ recorder }: { readonly recorder: OptionRecorder }): ReactElement {
  const list = useAsyncOptions('f_choice');
  const field = useField('f_choice');
  const summary = useFormState();
  const form = useForm();
  recorder.lists.push(list);
  recorder.handles.push(form);
  recorder.verdicts.push(`${summary.verdict}:${JSON.stringify(field.errors.length)}`);
  return <span data-testid="painted">{String(list.items.length)}</span>;
}

/** The host timer the bindings take as a port; the test clock advances it. */
const deferWithTheTestClock: QueryDefer = (callback, delayMs) => {
  const handle = setTimeout(callback, delayMs);
  return (): void => {
    clearTimeout(handle);
  };
};

async function settle(): Promise<void> {
  await act(async () => {
    for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
  });
}

function createRecorder(requests: OptionRequest[]): OptionRecorder {
  return { requests, lists: [], handles: [], verdicts: [] };
}

function handleOf(recorder: OptionRecorder): FormHandle {
  const handle = recorder.handles.at(-1);
  if (handle === undefined) throw new Error('the host never rendered');
  return handle;
}

function listOf(recorder: OptionRecorder): AsyncOptionList {
  const list = recorder.lists.at(-1);
  if (list === undefined) throw new Error('the host never rendered');
  return list;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers();
});

describe('the option search text', () => {
  it('leaves the record, the submitted body and the verdict exactly as the search found them', async () => {
    const requests: OptionRequest[] = [];
    const recorder = createRecorder(requests);
    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
        optionSources={{
          s_choice: (request) => {
            requests.push(request);
            return Promise.resolve<OptionPage>({
              items: matching(request),
              nextCursor: null,
            });
          },
        }}
        defer={deferWithTheTestClock}
      >
        <Host recorder={recorder} />
      </FormProvider>,
    );
    await settle();

    // A held value the source offers, so the search has something eligibility could move.
    act(() => {
      handleOf(recorder).setValue('f_choice', 'anvil');
    });
    await settle();

    const values = JSON.stringify(handleOf(recorder).getValues());
    const submitted = JSON.stringify(handleOf(recorder).exportSubmission({ writableOnly: true }));
    const verdict = recorder.verdicts.at(-1);

    await act(async () => {
      listOf(recorder).search('bo');
    });
    await act(async () => {
      vi.advanceTimersByTime(250);
      for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
    });
    await settle();

    // The search really happened: the loader was asked for the text the reader typed.
    expect(requests.map((request) => request.query)).toEqual(['', 'bo']);
    expect(listOf(recorder).items.map((item) => item.value)).toEqual(['bolt', 'boiler']);

    // ... and the four surfaces the docstring names are byte-identical to before it.
    expect(JSON.stringify(handleOf(recorder).getValues())).toBe(values);
    expect(JSON.stringify(handleOf(recorder).exportSubmission({ writableOnly: true }))).toBe(
      submitted,
    );
    expect(recorder.verdicts.at(-1)).toBe(verdict);
  });

  it('names the query nowhere in the exported submission of a record that holds every scalar', async () => {
    const requests: OptionRequest[] = [];
    const recorder = createRecorder(requests);
    render(
      <FormProvider
        compiled={ADVANCED_SCHEMA}
        initialValues={ADVANCED_VALUES}
        access={ADVANCED_ACCESS}
        optionSources={{
          s_choice: (request) => {
            requests.push(request);
            return Promise.resolve<OptionPage>({ items: matching(request), nextCursor: null });
          },
        }}
        defer={deferWithTheTestClock}
      >
        <Host recorder={recorder} />
      </FormProvider>,
    );
    await settle();

    const marker = 'query-marker-zz';
    await act(async () => {
      listOf(recorder).search(marker);
    });
    await act(async () => {
      vi.advanceTimersByTime(250);
      for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
    });
    await settle();

    expect(requests.at(-1)?.query).toBe(marker);
    const exported: Readonly<Record<string, WireValue>> = handleOf(recorder).getValues();
    expect(JSON.stringify(exported)).not.toContain(marker);
    expect(
      JSON.stringify(handleOf(recorder).exportSubmission({ writableOnly: true })),
    ).not.toContain(marker);
  });
});
