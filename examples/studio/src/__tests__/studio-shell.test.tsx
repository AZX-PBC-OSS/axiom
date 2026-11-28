// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IndexedLayoutNode } from '@azx-pbc/axiom-builder';
import { App } from '../App.js';
import { collapseKey } from '../editor/commands.js';

/**
 * The editor shell's structure, in the application that mounts it.
 *
 * The browser spec measures the pixels; this suite states the structure those pixels come from:
 * one header, one tab strip, one scroll container per column, no outline drawer, no second
 * surface toggle, and a rail that exists only while a row is selected. It is the fast gate a
 * contributor runs before the browser lane.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** Opens the twenty-question layout specimen. */
function openShell(): HTMLElement {
  const view = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Site audit' }));
  return view.container;
}

/** Selects one question row and returns its rail. */
function selectRow(container: HTMLElement, fieldId: string): HTMLElement {
  const label = container.querySelector(`[data-question-row="${fieldId}"] .studio-row__label`);
  expect(label).not.toBeNull();
  fireEvent.click(label as Element);
  const rail = container.querySelector('[data-region="rail"]');
  expect(rail).not.toBeNull();
  return rail as HTMLElement;
}

/** One scroll container per region, and none inside it. */
function expectOneScrollerPerRegion(container: HTMLElement): void {
  for (const region of ['tray', 'canvas', 'rail'] as const) {
    const element = container.querySelector(`[data-region="${region}"]`);
    if (element === null) continue;
    const scrollers = element.querySelectorAll('[data-scroll-container]');
    expect(scrollers, `${region} has one scroll container`).toHaveLength(1);
    expect(scrollers[0]?.querySelectorAll('[data-scroll-container]')).toHaveLength(0);
  }
}

describe('the editor shell', () => {
  it('has one header, one tab strip and the three Questions columns', () => {
    const container = openShell();

    expect(container.querySelectorAll('[data-studio-header]')).toHaveLength(1);
    expect(container.querySelectorAll('.studio-tabs > .ui-tabs-list')).toHaveLength(1);
    expect(container.querySelector('[data-outline]')).toBeNull();
    expect(container.querySelector('[data-preview-toggle]')).toBeNull();

    const tabs = [...container.querySelectorAll('.studio-tabs > .ui-tabs-list [role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Questions',
      'Checks',
      'Translations',
      'Tests',
      'Preview',
      'Source',
      'Publish',
    ]);

    const questions = container.querySelector('[data-region="questions"]');
    expect(questions).not.toBeNull();
    expect(questions?.getAttribute('data-rail')).toBe('closed');
    expect(container.querySelector('[data-region="tray"]')).not.toBeNull();
    expect(container.querySelector('[data-region="canvas"]')).not.toBeNull();
    expect(container.querySelector('[data-region="rail"]')).toBeNull();
    expectOneScrollerPerRegion(container);
  });

  it('opens the 340px rail only while a row is selected', () => {
    const container = openShell();
    const row = container.querySelector('[data-question-row="f_site_name"] .studio-row__label');
    expect(row).not.toBeNull();
    fireEvent.click(row as Element);

    const questions = container.querySelector('[data-region="questions"]');
    expect(questions?.getAttribute('data-rail')).toBe('open');
    const rail = container.querySelector('[data-region="rail"]');
    expect(rail).not.toBeNull();
    expect(within(rail as HTMLElement).getByRole('heading', { name: 'Site name' })).toBeDefined();
    expectOneScrollerPerRegion(container);

    fireEvent.click(within(rail as HTMLElement).getByRole('button', { name: 'Close the details' }));
    expect(container.querySelector('[data-region="rail"]')).toBeNull();
    expect(questions?.getAttribute('data-rail')).toBe('closed');
  });

  it('draws every canvas row at the 40px contract, for twenty questions', () => {
    const container = openShell();
    const rows = [...container.querySelectorAll('[data-canvas-row]')];
    expect(rows.length).toBeGreaterThanOrEqual(20);
    for (const row of rows) expect(row.getAttribute('data-row-height')).toBe('40');
  });

  it('adds a question from the tray and names it in the rail', () => {
    const container = openShell();
    fireEvent.click(screen.getByRole('button', { name: /^Short text/u }));

    const added = container.querySelector('[data-question-row="f_short_text"]');
    expect(added).not.toBeNull();
    const rail = container.querySelector('[data-region="rail"]') as HTMLElement;
    const label = within(rail).getByRole('textbox', { name: /^Question/u });
    expect(label).toHaveProperty('value', 'Short text');
    fireEvent.change(label, { target: { value: 'Another question' } });
    fireEvent.blur(label);

    expect(added?.textContent).toContain('Another question');
    expectOneScrollerPerRegion(container);
  });

  it('keeps every page on one scroller and puts the navigation in the tab strip', () => {
    const container = openShell();
    for (const section of ['rules', 'translations', 'scenarios', 'preview', 'source', 'publish']) {
      const page = container.querySelector(`#studio-section-${section}`);
      expect(page, `${section} renders`).not.toBeNull();
      expect(page?.hasAttribute('data-scroll-container')).toBe(true);
      expect(page?.querySelector('[data-scroll-container]')).toBeNull();
    }
  });

  it('renders no reference token on the canvas', () => {
    const container = openShell();
    expect(container.textContent ?? '').not.toContain('$F');
  });

  it('states a required question in text, not with a colour-only dot', () => {
    const container = openShell();
    const required = container.querySelector('[data-question-row="f_site_name"]');
    const optional = container.querySelector('[data-question-row="f_scope"]');
    expect(required?.textContent).toContain('Required');
    expect(optional?.textContent).not.toContain('Required');
    expect(container.querySelector('.studio-required-dot')).toBeNull();
  });

  it('labels a text question’s bounds in words and states the empty case', () => {
    const container = openShell();
    const rail = selectRow(container, 'f_site_name');
    const minimum = within(rail).getByLabelText('Minimum length') as HTMLInputElement;
    const maximum = within(rail).getByLabelText('Maximum length') as HTMLInputElement;
    expect(minimum.placeholder).toBe('No minimum');
    expect(maximum.placeholder).toBe('No maximum');
    expect(within(rail).getAllByText('Characters')).toHaveLength(2);
    // The label row itself carries no asterisk: the switch below is the answer's requiredness.
    expect(within(rail).getByRole('textbox', { name: 'Question' })).toBeDefined();
  });

  it('states a number question’s bounds in a sentence', () => {
    const container = openShell();
    const rail = selectRow(container, 'f_site_area');
    expect(within(rail).getByLabelText('Minimum value')).toBeDefined();
    expect(within(rail).getByLabelText('Maximum value')).toBeDefined();
    expect(within(rail).getByText('The answer must be at least this number.')).toBeDefined();
    expect(within(rail).getByText('The answer must be at most this number.')).toBeDefined();
  });

  it('names the text-and-number tray group in the author’s words', () => {
    const container = openShell();
    const groups = [...container.querySelectorAll('.studio-tray__summary')].map(
      (summary) => summary.textContent,
    );
    expect(groups).toContain('Text and numbers');
    expect(groups).not.toContain('Answers');
  });

  it('marks the readiness action with a checklist, not a warning', () => {
    openShell();
    const readiness = screen.getByRole('button', { name: 'Check before publishing' });
    const icon = readiness.querySelector('svg');
    expect(icon?.getAttribute('class')).toContain('lucide-clipboard-check');
    expect(icon?.getAttribute('class')).not.toContain('triangle');
  });

  it('moves focus into the rail heading when a row is selected', () => {
    const container = openShell();
    const row = container.querySelector('[data-question-row="f_site_name"] .studio-row__label');
    expect(row).not.toBeNull();
    fireEvent.click(row as Element);

    const rail = container.querySelector('[data-region="rail"]') as HTMLElement;
    const heading = within(rail).getByRole('heading', { name: 'Site name' });
    expect(document.activeElement).toBe(heading);
  });

  it('names the rail for a container and returns focus to its row on close', () => {
    const container = openShell();
    const label = container.querySelector('[data-container-row] .studio-row__label');
    expect(label, 'the site audit layout holds a container row').not.toBeNull();
    fireEvent.click(label as Element);

    const rail = screen.getByRole('complementary', { name: 'Selected container' });
    expect(within(rail).getByRole('heading').textContent).not.toBe('');
    expect(document.activeElement).toBe(within(rail).getByRole('heading'));

    fireEvent.click(within(rail).getByRole('button', { name: 'Close the details' }));
    expect(container.querySelector('[data-region="rail"]')).toBeNull();
    expect(document.activeElement).toBe(label);
  });

  it('returns focus to the canvas row when the rail closes', () => {
    const container = openShell();
    const row = container.querySelector('[data-question-row="f_site_name"] .studio-row__label');
    expect(row).not.toBeNull();
    fireEvent.click(row as Element);

    const rail = container.querySelector('[data-region="rail"]') as HTMLElement;
    fireEvent.click(within(rail).getByRole('button', { name: 'Close the details' }));
    expect(container.querySelector('[data-region="rail"]')).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('closes the rail for good when the tab strip moves away', () => {
    const container = openShell();
    const row = container.querySelector('[data-question-row="f_site_name"] .studio-row__label');
    expect(row).not.toBeNull();
    fireEvent.click(row as Element);
    expect(container.querySelector('[data-region="rail"]')).not.toBeNull();

    // The workspace target follows the tab: returning to Questions must not reopen a rail the
    // switch already closed, which is the stale target this guards against. The tab queries
    // stay inside the studio tab strip because the open rail mounts a second tab list of its
    // own with its own Translations tab, and Radix activates a tab on mouse down here.
    const tablist = container.querySelector('.studio-tabs > .ui-tabs-list') as HTMLElement;
    fireEvent.mouseDown(within(tablist).getByRole('tab', { name: 'Translations' }));
    expect(container.querySelector('[data-region="rail"]')).toBeNull();
    fireEvent.mouseDown(within(tablist).getByRole('tab', { name: 'Questions' }));
    expect(container.querySelector('[data-region="rail"]')).toBeNull();
    expect(container.querySelector('[data-region="questions"]')?.getAttribute('data-rail')).toBe(
      'closed',
    );
  });
});

/** One outline node with only the members the collapse key reads. */
function outlineNode(node: {
  readonly kind: IndexedLayoutNode['kind'];
  readonly path: readonly number[];
  readonly sectionId?: string | undefined;
  readonly stepId?: string | undefined;
  readonly fieldId?: string | undefined;
}): IndexedLayoutNode {
  return {
    kind: node.kind,
    path: [...node.path],
    parent: undefined,
    index: 0,
    depth: 0,
    columns: 1,
    parentColumns: 1,
    colSpan: 1,
    sectionId: node.sectionId,
    stepId: node.stepId,
    gateId: undefined,
    fieldId: node.fieldId,
    titleKey: undefined,
    descriptionKey: undefined,
    textKey: undefined,
    tone: undefined,
    collapsible: undefined,
    defaultExpanded: undefined,
    hideWhenEmpty: undefined,
    visibleWhen: undefined,
    params: undefined,
    summaryFields: [],
    readouts: [],
    children: [],
  };
}

describe('the outline collapse keys', () => {
  it('keys a section by its sectionId across a move', () => {
    expect(collapseKey(outlineNode({ kind: 'section', path: [1], sectionId: 's_main' }))).toBe(
      'section:s_main',
    );
    expect(collapseKey(outlineNode({ kind: 'section', path: [0], sectionId: 's_main' }))).toBe(
      'section:s_main',
    );
  });

  it('keys a step and a placed field by their own ids', () => {
    expect(collapseKey(outlineNode({ kind: 'step', path: [2], stepId: 's_page_1' }))).toBe(
      'step:s_page_1',
    );
    expect(collapseKey(outlineNode({ kind: 'field', path: [3], fieldId: 'f_name' }))).toBe(
      'field:f_name',
    );
  });

  it('falls back to the index path for an anonymous group', () => {
    expect(collapseKey(outlineNode({ kind: 'group', path: [2] }))).toBe('path:2');
  });
});
