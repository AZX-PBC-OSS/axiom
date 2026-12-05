// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { format } from 'date-fns';
import type { TimeslotValue } from '@azx-pbc/axiom-runtime';
import { CALENDAR_LOCALES, LOCALES, calendarLocale, formatCivilDate } from '../format/index.js';
import { DatePicker, datePickerLocale } from '../pickers/DatePicker.js';
import { pickerLocale } from '../pickers/day-picker-locale.js';
import { schedulePickerLocale } from '../schedule/SchedulePicker.js';
import { civilDate as scheduleCivilDate, scheduleText } from '../schedule/timeslot.js';
import { TIMESLOT_FIXTURE, mountControl } from './control-harness.js';
import { civilDate } from './format-harness.js';

/**
 * One calendar locale per shipped language, shared by the readout and both calendars.
 *
 * The readout and the calendar are two paintings of the same month, so a table that the picker
 * chose separately could drift from the formatter. The identity cases prove there is one object;
 * the render cases prove the card paints that object's month, day labels and not English.
 */

afterEach(cleanup);

const base = {
  controlId: 'd1',
  descriptionId: undefined,
  errorId: 'd1-error',
  label: 'Visit date',
  required: false,
  invalid: false,
  disabled: false,
  readOnly: false,
  minimum: undefined,
  maximum: undefined,
  onBlur: () => undefined,
} as const;

/** The visible day button for a day of the open month. */
function dayButtonLabel(day: string): string | undefined {
  const dialog = screen.getByRole('dialog');
  const button = [...dialog.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === day,
  );
  return button?.getAttribute('aria-label') ?? undefined;
}

/** Run `check` with the host formatters replaced by recording throwers, restored afterwards. */
async function withForbiddenIntl(
  check: (calls: readonly string[]) => void | Promise<void>,
): Promise<void> {
  const dateTimeFormat = Intl.DateTimeFormat;
  const numberFormat = Intl.NumberFormat;
  const calls: string[] = [];
  const forbid = (name: string): (() => never) => {
    // A function expression, not an arrow: `new Intl.DateTimeFormat(...)` must enter the body
    // and record the call even though `react-day-picker` catches the throw and falls back.
    const call = function forbiddenHostFormatter(): never {
      calls.push(name);
      throw new Error(`${name} was called on the picker path`);
    };
    return call;
  };
  try {
    Object.defineProperty(Intl, 'DateTimeFormat', {
      configurable: true,
      value: forbid('Intl.DateTimeFormat'),
    });
    Object.defineProperty(Intl, 'NumberFormat', {
      configurable: true,
      value: forbid('Intl.NumberFormat'),
    });
    await check(calls);
  } finally {
    Object.defineProperty(Intl, 'DateTimeFormat', {
      configurable: true,
      value: dateTimeFormat,
    });
    Object.defineProperty(Intl, 'NumberFormat', { configurable: true, value: numberFormat });
  }
}

/** One committed window, so the calendar opens on its month before any page arrives. */
const HELD_SLOT: TimeslotValue = {
  slotId: 'slot-a',
  localDate: '2026-03-04',
  start: '2026-03-04T09:00:00.000Z',
  end: '2026-03-04T11:00:00.000Z',
};

describe('the shared calendar locale', () => {
  it.each(LOCALES)(
    '%s shares one localize object between the readout and both pickers',
    (locale) => {
      const readout = CALENDAR_LOCALES[locale];
      expect(calendarLocale(locale)).toBe(readout);
      // The picker objects are a second table, but not a second data source: the DayPicker locale
      // spreads the date-fns object, so `localize` and its month function are the same references.
      const picker = pickerLocale(locale);
      expect(picker.localize).toBe(readout.localize);
      expect(picker.localize.month).toBe(readout.localize.month);
      expect(datePickerLocale(locale)).toBe(picker);
      expect(schedulePickerLocale(locale)).toBe(picker);
      expect(datePickerLocale(`${locale}-ZZ`)).toBe(picker);
      expect(schedulePickerLocale(`${locale}_ZZ`)).toBe(picker);
      if (locale === 'zh') {
        // The formatter completes the numeral with the pattern's 月; the picker paints the table's
        // Hans month grid. Both read `zhCN`, and the pattern owns the one place the numeral enters.
        expect(formatCivilDate(civilDate('2026-03-04'), locale)).toBe('2026年3月4日');
      } else {
        const word = readout.localize.month(2, { width: 'wide', context: 'formatting' });
        expect(formatCivilDate(civilDate('2026-03-04'), locale)).toContain(word);
      }
    },
  );

  it.each(LOCALES)('%s paints its own month, never the English one', (locale) => {
    render(<DatePicker {...base} locale={locale} value="2026-03-04" setValue={() => undefined} />);
    const input = screen.getByRole('textbox');
    if (!(input instanceof HTMLInputElement)) throw new Error('the date entry is not an input');
    // The at-rest text is the readout pattern, not date-fns's `PP`: one date has one spelling.
    expect(input.value).toBe(formatCivilDate(civilDate('2026-03-04'), locale));

    const words = scheduleText(locale);
    fireEvent.click(screen.getByRole('button', { name: words.chooseDate }));
    const dialog = screen.getByRole('dialog', { name: words.chooseDate });
    const english = calendarLocale('en').localize.month(2, {
      width: 'wide',
      context: 'standalone',
    });
    const month = calendarLocale(locale).localize.month(2, {
      width: 'wide',
      context: 'standalone',
    });

    if (locale === 'en') {
      expect(dialog.textContent).toContain(english);
    } else {
      expect(dialog.textContent).not.toContain(english);
    }
    // Chinese writes its month as a numeral completed by 年/月, so the caption carries 年 rather
    // than the wide 三月; every other table spells its standalone month word in the caption.
    expect(dialog.textContent).toContain(locale === 'zh' ? '年' : month);
    // The nav labels come from the schedule catalogue and are not the English words.
    expect(screen.getByRole('button', { name: words.previousMonth })).toBeDefined();
    if (locale !== 'en') {
      expect(words.previousMonth).not.toBe(scheduleText('en').previousMonth);
    }
  });

  it.each(LOCALES.filter((locale) => locale !== 'en'))(
    '%s labels its calendar chrome in its own language',
    (locale) => {
      render(
        <DatePicker {...base} locale={locale} value="2026-03-04" setValue={() => undefined} />,
      );
      const words = scheduleText(locale);
      fireEvent.click(screen.getByRole('button', { name: words.chooseDate }));
      const navLabel = screen.getByRole('navigation').getAttribute('aria-label');
      // The merge of `defaultLocale(enUS)` kept this toolbar English while the caption was
      // translated; the extended `react-day-picker/locale` object supplies the nav word too.
      expect(navLabel).toBeDefined();
      expect(navLabel).not.toBe('Navigation bar');

      const label = dayButtonLabel('4');
      const english = format(new Date(2026, 2, 4, 12), 'PPPP', { locale: calendarLocale('en') });
      expect(label).toBeDefined();
      expect(label).not.toBe(english);
      expect(label).not.toContain(english);
      // The selected day's label is composed from the locale's own words, not the English
      // `, selected` suffix the default locale appends.
      expect(label).not.toContain(', selected');
    },
  );
});

describe('the date entry at rest', () => {
  it.each([
    ['en', '4 March 2026'],
    ['es', '4 de marzo de 2026'],
    ['fr', '4 mars 2026'],
    ['de', '4. März 2026'],
    ['ru', '4 марта 2026'],
    ['it', '4 marzo 2026'],
    ['zh', '2026年3月4日'],
    ['ar', '4 مارس 2026'],
    ['pt', '4 de março de 2026'],
  ] as const)('%s shows the readout spelling and parses it back', (locale, atRest) => {
    const setValue = vi.fn();
    render(<DatePicker {...base} locale={locale} value="2026-03-04" setValue={setValue} />);
    const input = screen.getByRole('textbox');
    if (!(input instanceof HTMLInputElement)) throw new Error('the date entry is not an input');
    expect(input.value).toBe(atRest);

    fireEvent.focus(input);
    expect(input.value).toBe(atRest);
    fireEvent.change(input, { target: { value: atRest } });
    fireEvent.blur(input);
    // The parser already accepted `PPP`, `d MMMM yyyy` and each language's own order, so typing
    // what the field shows commits the same day without a second display spelling.
    expect(setValue).toHaveBeenCalledWith('2026-03-04');
  });
});

describe('the calendar and the host formatter', () => {
  it('opens the Chinese picker without calling Intl', async () => {
    await withForbiddenIntl((calls) => {
      render(<DatePicker {...base} locale="zh" value="2026-03-04" setValue={() => undefined} />);
      fireEvent.click(screen.getByRole('button', { name: scheduleText('zh').chooseDate }));
      expect(screen.getByRole('dialog')).toBeDefined();
      expect(calls).toEqual([]);
      expect(screen.getByRole('grid').getAttribute('aria-label')).toBe('2026年3月');
    });
  });

  it('paints the Chinese schedule calendar without calling Intl', async () => {
    await withForbiddenIntl(async (calls) => {
      mountControl('timeslot', TIMESLOT_FIXTURE, {
        locale: 'zh',
        initialValues: { f_value: HELD_SLOT },
      });
      // The schedule calendar is in the page, not behind a dialog: its grid is already open.
      expect(screen.getByRole('grid').getAttribute('aria-label')).toBe('2026年3月');
      // Keep the formatters poisoned through the host page's render too, not just the initial
      // held-value paint. The loaded domain replaces the held window and opens September.
      await screen.findByRole('option', { name: /l\.value/u });
      expect(screen.getByRole('grid').getAttribute('aria-label')).toBe('2026年9月');
      expect(calls).toEqual([]);
    });
  });
});

describe('a civil date that does not exist', () => {
  it('is not normalised into the following month', () => {
    expect(scheduleCivilDate('2026-02-30')).toBeUndefined();
    expect(scheduleCivilDate('2026-13-01')).toBeUndefined();
    expect(scheduleCivilDate('2026-04-31')).toBeUndefined();
  });

  it('leaves an impossible prop value unformatted rather than showing 2 March', () => {
    render(<DatePicker {...base} locale="en" value="2026-02-30" setValue={() => undefined} />);
    const input = screen.getByRole('textbox');
    if (!(input instanceof HTMLInputElement)) throw new Error('the date entry is not an input');
    expect(input.value).toBe('2026-02-30');
  });
});
