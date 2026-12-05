// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LayoutFixture } from '../layout-fixture';
import layoutArtifact from '../fixtures/layout-fixture.artifact.json';

afterEach(cleanup);

/**
 * The fixture's semantic facts, where a relation or an attribute is the proof.
 *
 * Widths belong to Playwright; a jsdom box has none. What jsdom can hold is the part a
 * measurement cannot see: the root takes `dir`, a long label still names its control, the help
 * text is the control's described-by target rather than text beside it, a truncated one-line
 * reference keeps its full value in `title`, and a value is an isolated run inside an RTL line.
 */

function mountFixture(): void {
  render(<LayoutFixture />);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The compiled message text for one key.
 *
 * The JSON module is typed but not trusted: it is a file on disk, and a test that reads it
 * through a cast would keep compiling after the compiler stopped emitting this shape.
 */
function sourceOf(key: string, locale: string): string {
  const messages: unknown = layoutArtifact.messages;
  if (!isRecord(messages)) throw new Error('the artifact has no message catalogue');
  const catalogue: unknown = messages[key];
  if (!isRecord(catalogue)) throw new Error(`the artifact has no ${key} message`);
  const entry: unknown = catalogue[locale];
  if (typeof entry === 'string') return entry;
  if (isRecord(entry) && typeof entry['source'] === 'string') return entry['source'];
  throw new Error(`${key} has no ${locale} entry`);
}

describe('the RTL fixture', () => {
  it('paints the direction on the document root as well as the container', () => {
    mountFixture();
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
    fireEvent.click(screen.getByRole('button', { name: 'ar' }));
    const shell = document.querySelector<HTMLElement>('[data-locale="ar"]');
    expect(shell?.getAttribute('lang')).toBe('ar');
    expect(shell?.getAttribute('dir')).toBe('rtl');
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    // The demo chrome owns the page: an Arabic document is declared Arabic at the root as well
    // as on the form container, and the English application chrome marks itself `lang="en"`.
    expect(document.documentElement.getAttribute('lang')).toBe('ar');
  });

  it('renders the chosen locale, including a plural branch the artifact selected', () => {
    mountFixture();
    fireEvent.click(screen.getByRole('button', { name: 'ar' }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('أداة فحص التخطيط');
    // Three is `few` in Arabic: the registry, not the device's ICU, chose the branch.
    expect(document.querySelector('[data-fixture-plural]')?.textContent).toBe('3 مدخلات');
  });

  it('carries a locale whose text is half again the English length', () => {
    const english = sourceOf('fixture.intro', 'en').length;
    const german = sourceOf('fixture.intro', 'de').length;
    expect(german).toBeGreaterThanOrEqual(english * 1.5);
  });

  it('isolates a number and a money amount inside the RTL summary', () => {
    mountFixture();
    fireEvent.click(screen.getByRole('button', { name: 'ar' }));
    const readouts = [...document.querySelectorAll('[data-summary] dd bdi')];
    expect(readouts).toHaveLength(3);
    // Arabic places the currency mark after the value with a no-break space, the CLDR 48 rule the
    // copy catalogue states; the isolation is what this case adds.
    expect(readouts[0]?.textContent?.trim()).toBe('1,234,567.89\u00A0$');
    expect(readouts[1]?.textContent?.trim()).toBe('1,234,567.89\u00A0$');
    // `<bdi>` isolates the run, and a numeric value states `ltr` inside it: digits do not
    // acquire the paragraph's direction just because the sentence is Arabic.
    expect(readouts[0]?.tagName).toBe('BDI');
    expect(readouts[0]?.getAttribute('dir')).toBe('ltr');
    // A computed value is a read-only output, still an isolated run.
    const total = document.querySelector('[data-readonly="f_total"] bdi');
    expect(total?.textContent?.trim()).toBe('1,234,567.89\u00A0$');
    expect(total?.getAttribute('dir')).toBe('ltr');
  });
});

describe('long and unbounded text', () => {
  it('keeps a 200-character label as the control’s accessible name', () => {
    mountFixture();
    const control = document.querySelector('[data-binding="f_long_label"]');
    const label = control?.querySelector('label');
    const input = control?.querySelector('input');
    expect((label?.textContent ?? '').length).toBeGreaterThanOrEqual(200);
    expect(input?.getAttribute('aria-label')).toBeNull();
    expect(label?.getAttribute('for')).toBe(input?.id);
    expect(screen.getByLabelText((label?.textContent ?? '').slice(0, 40), { exact: false })).toBe(
      input,
    );
  });

  it('makes a 2,000-character help text the control’s described-by target', () => {
    mountFixture();
    const control = document.querySelector('[data-binding="f_long_label"]');
    const describedBy = control?.querySelector('input')?.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const description = document.getElementById(String(describedBy));
    expect((description?.textContent ?? '').length).toBeGreaterThanOrEqual(2000);
    expect(description?.tagName).toBe('P');
  });

  it('announces a one-line truncated reference through its title', () => {
    mountFixture();
    const truncated = document.querySelector<HTMLElement>('[data-fixture-truncated]');
    expect(truncated).not.toBeNull();
    expect(truncated?.className).toContain('axiom-truncate');
    expect(truncated?.getAttribute('title')).toBe(truncated?.textContent);
    expect((truncated?.textContent ?? '').length).toBeGreaterThan(100);
  });

  it('renders a value with no spaces as an isolated run', () => {
    mountFixture();
    // The summary card paints the whole value as text, where a long unbroken run must wrap.
    const value = [...document.querySelectorAll('[data-summary] dd bdi')].find((element) =>
      (element.textContent ?? '').startsWith('urn:axiom:'),
    );
    expect((value?.textContent ?? '').length).toBeGreaterThan(150);
    expect(value?.textContent).not.toContain(' ');
  });

  it('paints every row of the repeating record', () => {
    mountFixture();
    expect(document.querySelectorAll('[data-records="f_rows"] [data-row]')).toHaveLength(2);
    expect(
      document.querySelectorAll('[data-records="f_rows"] [data-row] [data-control]'),
    ).toHaveLength(4);
  });
});
