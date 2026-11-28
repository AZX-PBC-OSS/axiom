// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CompiledMessage,
  CompiledSchema,
  OptionPage,
  TimeslotValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * The schedule picker as a second renderer of the timeslot control.
 *
 * `DatePicker`'s dialog is proven to return focus to its input; the inline scheduler is a
 * separate implementation of the same calendar, and the properties below are the ones that
 * separate implementation makes possible to lose: the keyboard surviving the grid's remount when
 * a day is chosen, and the chosen window being the option the listbox names.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> = {
  'l.value': { en: message('Visit') },
};

function slot(hour: number): TimeslotValue {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return {
    slotId: `s_${pad(hour)}00`,
    localDate: '2026-09-01',
    start: `2026-09-01T${pad(hour)}:00:00.000Z`,
    end: `2026-09-01T${pad(hour + 1)}:00:00.000Z`,
  };
}

const PAGE: OptionPage = {
  items: [slot(9), slot(11)].map((value) => ({ labelKey: '', value })),
  nextCursor: null,
};

function timeslotSchema(): CompiledSchema {
  return {
    schemaId: 'review_probe_schedule',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_value',
        primitive: 'timeslot',
        control: 'timeslot',
        labelKey: 'l.value',
        optionSource: { kind: 'host', sourceId: 's_slot' },
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.value',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_value', colSpan: 1 }],
      },
    ],
    messages: MESSAGES,
    locales: ['en'],
    defaultLocale: 'en',
  };
}

async function mountSchedule(): Promise<HTMLElement> {
  const schema = timeslotSchema();
  const { container } = render(
    <FormProvider
      compiled={schema}
      initialValues={{ f_value: null }}
      access={[{ fieldId: 'f_value', access: 'read_write' }]}
      optionSources={{ s_slot: async () => PAGE }}
      showErrors="always"
      idPrefix="sched"
      idFactory={seededIdFactory('sched')}
    >
      <RenderedForm fields={schema.fields} translate={(key) => key} locale="en" />
    </FormProvider>,
  );
  await waitFor(() => {
    if (container.querySelectorAll('[role="option"]').length === 0) {
      throw new Error('the offered windows have not arrived');
    }
  });
  return container;
}

describe('the schedule picker', () => {
  it('keeps the keyboard in the day grid when a day is chosen', async () => {
    const container = await mountSchedule();
    const day = container.querySelector<HTMLButtonElement>(
      '[data-slot-picker] .rdp-day_button:not([disabled])',
    );
    if (day === null) throw new Error('the calendar painted no day');
    day.focus();
    expect(document.activeElement).toBe(day);
    // Choosing a day remounts the grid (`key={selectedDate ?? 'none'}`), so the focused node is
    // replaced: what matters is that the keyboard lands back inside the grid rather than on the
    // document, which is what a removed focused element leaves behind.
    fireEvent.click(day);
    expect(document.activeElement).not.toBe(document.body);
    expect(container.querySelector('[data-slot-picker]')?.contains(document.activeElement)).toBe(
      true,
    );
  });

  it('marks the chosen window as the option the listbox names', async () => {
    const container = await mountSchedule();
    const options = [...container.querySelectorAll<HTMLElement>('[role="option"]')];
    const second = options[1];
    if (second === undefined) throw new Error('only one window was offered');
    fireEvent.mouseDown(second);
    expect(second.getAttribute('aria-selected')).toBe('true');
    expect(options[0]?.getAttribute('aria-selected')).toBe('false');
    expect(container.querySelector('[role="listbox"]')?.getAttribute('aria-activedescendant')).toBe(
      second.id,
    );
  });
});
