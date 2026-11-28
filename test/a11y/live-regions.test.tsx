// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { FormProvider, renderErrorSummary, useAsyncOptions, useField } from '@azx-pbc/axiom-react';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import {
  ACCESS,
  FIELDS,
  SCHEMA,
  VALUES,
  act,
  cleanup,
  e,
  fireEvent,
  render,
  screen,
} from './support.js';
import { AnnouncedSummary, TextField } from './host.js';

afterEach(cleanup);

/**
 * What an announcement region says, and how often.
 *
 * A `role="alert"` region is heard every time its text changes. A validation summary that
 * re-renders per keystroke while saying the same sentence is noise; a failure that unmounts and
 * remounts on a retry is the same sentence heard again. These cases count mutations of the
 * region, which is what the platform turns into an announcement, rather than React renders.
 */

/**
 * Counts the announcements an alert region makes, not the React renders behind them.
 *
 * A MutationObserver delivers on a microtask, so a count read in the same tick as the change is
 * always the pre-delivery zero. `delivered()` is therefore part of the protocol: a case reads its
 * count only after awaiting it.
 */
function observe(element: HTMLElement): {
  readonly announcements: () => number;
  readonly stop: () => void;
} {
  let announcements = 0;
  const observer = new MutationObserver((entries) => {
    for (const entry of entries) {
      const changed = [...entry.addedNodes, ...entry.removedNodes];
      // The line that states a missing requirement is the sentence a reader hears. A node that
      // carries it being added or removed is one announcement, whether the region re-renders
      // around it or not.
      if (changed.some((node) => (node.textContent ?? '').includes('Missing'))) announcements += 1;
    }
  });
  observer.observe(element, { subtree: true, childList: true, characterData: true });
  return { announcements: () => announcements, stop: () => observer.disconnect() };
}

/** Lets one queued mutation record be delivered. */
async function delivered(): Promise<void> {
  await Promise.resolve();
}

/** Every other requirement satisfied, so the note is the only reason a summary states one. */
const NOTE_VALUES: Readonly<Record<string, WireValue>> = {
  ...VALUES,
  f_unicode_rows: [
    { f_unicode_id: 'مطبخ', f_unicode_value: 'arabic' },
    { f_unicode_id: '👩🏽‍🍳', f_unicode_value: 'emoji' },
    { f_unicode_id: 'r1', f_unicode_value: 'plain' },
    { f_unicode_id: 'r1.error', f_unicode_value: 'forged suffix' },
  ],
};

function NoteForm(props: { readonly note: string | null }): ReactElement {
  return e(
    FormProvider,
    {
      compiled: SCHEMA,
      initialValues: { ...NOTE_VALUES, ...(props.note === null ? {} : { f_note: props.note }) },
      access: ACCESS,
      showErrors: 'touched',
      idPrefix: 'p',
    },
    e(
      'div',
      null,
      e(TextField, { fieldId: FIELDS.note }),
      // A control that is not part of the summary, so typing in it changes no announced fact.
      e(TextField, { fieldId: FIELDS.name }),
      e(AnnouncedSummary, null),
    ),
  );
}

describe('the validation summary', () => {
  it('announces a failure being repaired once, not on every keystroke after it', async () => {
    const { container } = render(e(NoteForm, { note: null }));
    const summary = container.querySelector('[data-summary]') as HTMLElement;
    expect(summary.textContent).toContain('Missing: f_note');

    const input = screen.getByLabelText('Note') as HTMLInputElement;
    const watched = observe(summary);
    // The first entry records a value, so the requirement is satisfied exactly once.
    act(() => {
      fireEvent.change(input, { target: { value: 'a' } });
    });
    await delivered();
    expect(summary.textContent).not.toContain('Missing');
    // One announcement: the sentence stating the missing requirement left the region.
    expect(watched.announcements()).toBe(1);

    for (const entry of ['ab', 'abc', 'abcd']) {
      act(() => {
        fireEvent.change(input, { target: { value: entry } });
      });
      await delivered();
    }
    // And nothing after it: a repair already announced is not re-announced per keystroke.
    expect(watched.announcements()).toBe(1);
    watched.stop();
  });

  it('does not restate a standing failure when a different control is typed in', async () => {
    const { container } = render(e(NoteForm, { note: null }));
    const summary = container.querySelector('[data-summary]') as HTMLElement;
    expect(summary.textContent).toContain('Missing: f_note');
    const watched = observe(summary);
    const other = screen.getByLabelText('Name') as HTMLInputElement;
    for (const entry of ['x', 'xy', 'xyz']) {
      act(() => {
        fireEvent.change(other, { target: { value: entry } });
      });
      await delivered();
    }
    expect(watched.announcements()).toBe(0);
    // The silence is an unchanged sentence, not an absent region.
    expect(summary.textContent).toContain('Missing: f_note');
    watched.stop();
  });

  it('links every announced reason to a control that exists', () => {
    const summary = renderErrorSummary({
      errors: [{ fieldId: FIELDS.note, message: 'required' }],
      fields: SCHEMA.fields,
      translate: (key) => key,
      idPrefix: 'p',
    });
    const [item] = summary?.items ?? [];
    // The item exists and names the control by the id the provider mints, so the next lookup
    // is asking about a real relation rather than an absent one.
    expect(item?.targetId).toBe('p-f_note');

    const { container } = render(e(NoteForm, { note: null }));
    const target = document.getElementById(String(item?.targetId));
    expect(target).not.toBeNull();
    // The target is the control the summary names, not a ghost id.
    expect(target?.tagName).toBe('INPUT');
    expect(container.contains(target)).toBe(true);
  });

  it('states the reason it was given, and one reason alone cannot move the summary', () => {
    const fields = SCHEMA.fields;
    const required = renderErrorSummary({
      errors: [{ fieldId: FIELDS.note, message: 'required' }],
      fields,
      translate: (key) => key,
      idPrefix: 'p',
    });
    const other = renderErrorSummary({
      errors: [{ fieldId: FIELDS.note, message: 'too long' }],
      fields,
      translate: (key) => key,
      idPrefix: 'p',
    });
    // The summary is a function of the reasons it was given: a different reason is a different
    // sentence and a different announcement, not the same text under a new object.
    expect(required?.items[0]?.message).toBe('required');
    expect(other?.items[0]?.message).toBe('too long');
    expect(JSON.stringify(other)).not.toBe(JSON.stringify(required));

    // And the same reasons produce the same bytes, so a re-render with no change is silent.
    const again = renderErrorSummary({
      errors: [{ fieldId: FIELDS.note, message: 'required' }],
      fields,
      translate: (key) => key,
      idPrefix: 'p',
    });
    expect(JSON.stringify(again)).toBe(JSON.stringify(required));
  });
});

describe('a deferred server check', () => {
  it('stays neither busy nor invalid, and announces no failure the device has not decided', () => {
    const { container } = render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          showErrors: 'touched',
          idPrefix: 'p',
        },
        e(TextField, { fieldId: FIELDS.deferred }),
      ),
    );
    const input = screen.getByLabelText('Deferred field') as HTMLInputElement;
    // A deferred check at rest is a fact the server has not settled, not a submission in
    // flight, so the control is not busy and the device has no failure to announce.
    expect(input.getAttribute('aria-busy')).toBe('false');
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Async option errors                                                */
/* ------------------------------------------------------------------ */

const OPTION_SCHEMA: CompiledSchema = {
  schemaId: 'a11y_lane_options',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_kind', primitive: 'string', control: 'text', labelKey: 'field.kind' },
    {
      fieldId: 'f_choice',
      primitive: 'string',
      control: 'combobox',
      labelKey: 'field.choice',
      optionSource: { kind: 'host', sourceId: 's_choice', dependsOn: ['f_kind'] },
    },
  ],
};

const OPTION_ACCESS = [
  { fieldId: 'f_kind', access: 'read_write' as const },
  { fieldId: 'f_choice', access: 'read_write' as const },
];

/** The failing picker: the alert is mounted exactly while `list.error` is stated. */
function Picker(): ReactElement {
  const list = useAsyncOptions('f_choice');
  return e(
    'div',
    { 'data-picker': '' },
    e('span', { 'data-loading': '' }, list.loading ? 'loading' : 'idle'),
    list.error === undefined
      ? null
      : e('p', { role: 'alert', 'data-option-error': '' }, list.error.message),
  );
}

function Kind(): ReactElement {
  const field = useField('f_kind');
  return e('input', {
    id: 'kind',
    value: field.text,
    onChange: (event: { readonly target: { readonly value: string } }) => {
      field.setValue(event.target.value);
    },
  });
}

function OptionForm(): ReactElement {
  return e(
    FormProvider,
    {
      compiled: OPTION_SCHEMA,
      initialValues: { f_kind: 'a' },
      access: OPTION_ACCESS,
      optionSources: {
        s_choice: () => Promise.reject(new Error('the option source is unavailable')),
      },
    },
    e('div', null, e(Kind, null), e(Picker, null)),
  );
}

/** Lets the loader's rejection settle. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('an async option failure', () => {
  it('stays mounted while the next page retries, so it is heard once', async () => {
    const { container } = render(e(OptionForm, null));
    await settle();
    expect(container.querySelector('[data-option-error]')?.textContent).toBe(
      'the option source is unavailable',
    );

    const input = container.querySelector('#kind') as HTMLInputElement;
    act(() => {
      fireEvent.change(input, { target: { value: 'ab' } });
    });
    // A retry is in flight. The failure the reader was just told about must not vanish and come
    // back: an unmounted alert is heard again when the same text is re-inserted.
    expect(container.querySelector('[data-option-error]')).not.toBeNull();
    await settle();
  });

  it('does not re-announce the same failure for every keystroke that keys a new request', async () => {
    const { container } = render(e(OptionForm, null));
    await settle();
    const picker = container.querySelector('[data-picker]') as HTMLElement;
    const first = container.querySelector('[data-option-error]');
    expect(first).not.toBeNull();

    // An announcement is a *new* alert element in the live region. A node that is removed and
    // re-inserted with the same words is a second announcement, so count insertions, not React
    // renders.
    let inserted = 0;
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (
            node instanceof Element &&
            (node.matches('[data-option-error]') || node.querySelector('[data-option-error]'))
          ) {
            inserted += 1;
          }
        }
      }
    });
    observer.observe(picker, { childList: true, subtree: true });

    const input = container.querySelector('#kind') as HTMLInputElement;
    for (const entry of ['ab', 'abc', 'abcd']) {
      act(() => {
        fireEvent.change(input, { target: { value: entry } });
      });
      await settle();
    }
    expect(picker.textContent).toBe('idle'.concat('the option source is unavailable'));
    expect(container.querySelector('[data-option-error]')).toBe(first);
    expect(inserted).toBe(0);
    observer.disconnect();
  });
});
