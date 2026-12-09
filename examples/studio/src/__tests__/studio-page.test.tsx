// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildDocument,
  createAuthoringStore,
  layoutIndex,
  readDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringLayoutNode,
} from '@azx-pbc/axiom-builder';
import { App } from '../App.js';
import { documentNames, studioCopy } from '../copy.js';
import { QuestionsPage } from '../editor/QuestionsPage.js';
import { resolveCanvasDrop } from '../editor/commands.js';
import { toCommandBatch } from '../studio/authoring.js';
import { DRAFT_STORAGE_PREFIX } from '../studio/draft-storage.js';
import { sourceEditorText } from './support/source-editor.js';

/**
 * Where the canvas puts a new row.
 *
 * A page is a wizard step. The layout grammar admits one wizard per document and addresses each
 * step by a `stepId` unique across the whole tree, so "add a page" is a *document* composition:
 * the first page opens the wizard, every later page joins the one already there. The cases assert
 * the facts an author can check: the draft gained the row it asked for, and the whole draft still
 * compiles, read through the editor, the store and the draft the source panel shows rather than
 * through a mock of any of them. A selected wizard, a selected question and a selected leaf row
 * each state a placement the layout grammar admits, and that is what these cases hold.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** The draft as the source editor holds it, which is the document the store applied. */
function draft(): AuthoringDocument {
  const read = readDocument(JSON.parse(sourceEditorText()));
  if (!read.ok) throw new Error(`the draft is not readable: ${read.refusal.code}`);
  return read.document;
}

/** Every step of every wizard, in layout order, with the id the grammar makes unique. */
function steps(nodes: readonly AuthoringLayoutNode[]): readonly AuthoringLayoutNode[] {
  const found: AuthoringLayoutNode[] = [];
  for (const node of nodes) {
    if (node['kind'] === 'step') found.push(node);
    const children = node['children'];
    if (Array.isArray(children)) {
      found.push(
        ...steps(
          children.filter(
            (child): child is AuthoringLayoutNode =>
              typeof child === 'object' && child !== null && !Array.isArray(child),
          ),
        ),
      );
    }
  }
  return found;
}

/** Presses the tray's Page tile. */
function addPage(): void {
  const tile = document.querySelector('[data-tray-item="page"]');
  if (tile === null) throw new Error('the tray offers no Page tile');
  fireEvent.click(tile);
}

/** The English text the draft holds for a layout title. */
function titleIn(document: AuthoringDocument, key: unknown): string | undefined {
  return typeof key === 'string' ? document.messages[key]?.['en'] : undefined;
}

/** Whether a value is a raw layout node, which the document type states as a plain record. */
function isLayoutNode(value: unknown): value is AuthoringLayoutNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The kinds of the children placed directly inside one raw layout node. */
function childKinds(node: unknown): readonly unknown[] {
  if (!isLayoutNode(node)) return [];
  const children = node['children'];
  return Array.isArray(children)
    ? children.map((child) => (isLayoutNode(child) ? child['kind'] : child))
    : [];
}

/** The document's one wizard, which the layout grammar admits at most one of. */
function wizard(document: AuthoringDocument): AuthoringLayoutNode | undefined {
  return document.layout.find((node) => node['kind'] === 'wizard');
}

/** Selects one canvas row by the element that carries its label. */
function selectRow(selector: string): void {
  const label = document.querySelector(`${selector} .studio-row__label`);
  if (label === null) throw new Error(`the canvas shows no row for ${selector}`);
  fireEvent.click(label);
}

/** Presses one tray tile. */
function addTile(id: string): void {
  const tile = document.querySelector(`[data-tray-item="${id}"]`);
  if (tile === null) throw new Error(`the tray offers no ${id} tile`);
  fireEvent.click(tile);
}

/** The `.studio-add-row` controls a container row renders for the children it holds. */
function ownAddRows(selector: string): readonly Element[] {
  const row = document.querySelector(`[data-canvas-row]${selector}`);
  const container = row?.parentElement;
  return container === null || container === undefined
    ? []
    : [...container.querySelectorAll(':scope > ul > .studio-add-row')];
}

describe('adding a page', () => {
  it('joins the template’s existing wizard and compiles', () => {
    const { container } = render(<App />);
    fireEvent.click(document.querySelector('[data-template="intake_request"]') as Element);

    const before = steps(draft().layout).length;
    addPage();

    expect(container.querySelector('[data-refusal]')).toBeNull();
    const doc = draft();
    const added = steps(doc.layout).slice(before);
    expect(added).toHaveLength(1);
    expect(titleIn(doc, added[0]?.['titleKey'])).toBe('Page 2');
    const built = buildDocument(doc);
    expect(built.ok).toBe(true);
    expect(built.ok ? [] : built.diagnostics).toEqual([]);
  });

  it('adds a second page without colliding with the first page’s id', () => {
    const { container } = render(<App />);
    fireEvent.click(document.querySelector('[data-template="intake_request"]') as Element);

    addPage();
    addPage();

    expect(container.querySelector('[data-refusal]')).toBeNull();
    const doc = draft();
    const ids = steps(doc.layout).map((step) => String(step['stepId']));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(3);
    expect(buildDocument(doc).ok).toBe(true);
  });

  it('opens a wizard on a blank form that already holds one question', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Start blank' }));
    // A form with no questions cannot compile (the metaschema asks for at least one), so the
    // blank start's first real block is a question and the page is the second.
    fireEvent.click(document.querySelector('[data-tray-item="short_text"]') as Element);

    addPage();

    expect(container.querySelector('[data-refusal]')).toBeNull();
    const doc = draft();
    expect(doc.layout.some((node) => node['kind'] === 'wizard')).toBe(true);
    const added = steps(doc.layout);
    expect(added).toHaveLength(1);
    expect(titleIn(doc, added[0]?.['titleKey'])).toBe('Page 1');
    expect(buildDocument(doc).ok).toBe(true);
  });

  it('says what a page needs when the form has no questions at all', () => {
    const { container } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Start blank' }));

    addPage();

    // The store refuses every structural command while `fields` is empty and names `$.fields`
    // rather than the page. The host states the page's own prerequisite instead.
    expect(container.querySelector('[data-refusal]')).toBeNull();
    expect(container.querySelector('[data-inspector-note]')?.textContent).toContain('question');
    expect(steps(draft().layout)).toHaveLength(0);

    // Meeting the prerequisite retires the sentence: it described the draft before the question.
    fireEvent.click(document.querySelector('[data-tray-item="short_text"]') as Element);
    expect(container.querySelector('[data-inspector-note]')).toBeNull();
  });

  it('writes page and section titles in the document’s English under Spanish chrome', () => {
    render(<App />);
    fireEvent.click(document.querySelector('[data-template="feedback_survey"]') as Element);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText('es'));
    fireEvent.mouseDown(screen.getByRole('tab', { name: studioCopy('es').section.fields }), {
      button: 0,
    });
    const sectionsBefore = layoutIndex(draft()).nodes.filter(
      (node) => node.kind === 'section',
    ).length;

    addTile('page');
    addTile('section');

    const written = draft();
    const names = documentNames(written);
    expect(titleIn(written, steps(written.layout).at(-1)?.['titleKey'])).toBe(names.page(1));
    const sections = layoutIndex(written).nodes.filter((node) => node.kind === 'section');
    expect(titleIn(written, sections.at(-1)?.titleKey)).toBe(names.section(sectionsBefore + 1));
  });

  it('survives a reload through the saved draft', async () => {
    const first = render(<App />);
    fireEvent.click(document.querySelector('[data-template="intake_request"]') as Element);
    addPage();

    await waitFor(() => {
      expect(
        Object.keys(globalThis.localStorage).some(
          (key) =>
            key.startsWith(`${DRAFT_STORAGE_PREFIX}.`) &&
            !key.endsWith('last-opened') &&
            !key.includes('quarantine'),
        ),
      ).toBe(true);
    });
    first.unmount();
    cleanup();

    const second = render(<App />);
    expect(second.container.querySelector('[data-restored-draft]')).not.toBeNull();
    const restored = draft();
    expect(steps(restored.layout)).toHaveLength(2);
    expect(buildDocument(restored).ok).toBe(true);
  });
});

describe('adding a question to a wizard', () => {
  it('puts it on the wizard’s last page rather than in the wizard itself', () => {
    const { container } = render(<App />);
    fireEvent.click(document.querySelector('[data-template="intake_request"]') as Element);
    addPage();
    // Selecting the wizard states the wizard as the target; a field placed there is the layout
    // the store has to refuse, so it lands on the page an author is working on instead.
    selectRow('[data-container-row="wizard"]');

    addTile('short_text');

    expect(container.querySelector('[data-refusal]')).toBeNull();
    const doc = draft();
    const pages = wizard(doc)?.['children'];
    expect(childKinds(Array.isArray(pages) ? pages.at(-1) : undefined)).toContain('field');
    expect(buildDocument(doc).ok).toBe(true);
  });

  it('does not offer the wizard itself as a question move destination', () => {
    const { container } = render(<App />);
    fireEvent.click(document.querySelector('[data-template="intake_request"]') as Element);
    addPage();
    selectRow('[data-question-row="f_requester_name"]');
    const actions = container.querySelector(
      '[data-question-row="f_requester_name"] button[aria-haspopup="menu"]',
    );
    if (actions === null) throw new Error('the question row has no actions menu');
    fireEvent.pointerDown(actions, { pointerType: 'mouse', button: 0 });

    expect(screen.queryByRole('menuitem', { name: /^Pages ·/u })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Page 2' })).not.toBeNull();
  });

  it('offers no add control on the wizard row itself, and keeps the one on a page', () => {
    render(<App />);
    fireEvent.click(document.querySelector('[data-template="intake_request"]') as Element);
    addPage();

    expect(ownAddRows('[data-container-row="wizard"]')).toHaveLength(0);
    expect(ownAddRows('[data-container-row="step"]')).toHaveLength(1);
  });

  it('states the page a wizard needs when it holds none', () => {
    const { container } = render(<App />);
    // A form that is not a wizard yet: adding its first page opens one holding that page alone.
    fireEvent.click(document.querySelector('[data-template="time_window_booking"]') as Element);
    addPage();

    // Removing the only page leaves the wizard holding nothing, which no question can join.
    selectRow('[data-container-row="step"]');
    const actions = container.querySelector<HTMLElement>(
      '[data-canvas-row][data-container-row="step"] button[aria-haspopup="menu"]',
    );
    if (actions === null) throw new Error('the page row has no actions menu');
    fireEvent.pointerDown(actions, { pointerType: 'mouse', button: 0 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    expect(container.querySelector('[data-refusal]')).toBeNull();
    expect(steps(draft().layout)).toHaveLength(0);

    selectRow('[data-container-row="wizard"]');
    addTile('short_text');

    expect(container.querySelector('[data-refusal]')).toBeNull();
    expect(container.querySelector('[data-inspector-note]')?.textContent).toContain('page');
    expect(steps(draft().layout)).toHaveLength(0);

    // The page the note asks for is what repairs it, and the page tile still states its own
    // placement rather than asking an empty wizard where a row should go.
    addTile('page');
    expect(container.querySelector('[data-refusal]')).toBeNull();
    expect(steps(draft().layout)).toHaveLength(1);
    expect(buildDocument(draft()).ok).toBe(true);
  });
});

describe('placing a question beside a selected row', () => {
  it.each([
    {
      name: 'heading with body',
      kind: 'heading',
      titleKey: 'layout.notes',
      textKey: 'layout.notes.text',
    },
    { name: 'title-only heading', kind: 'heading', titleKey: 'layout.notes' },
    {
      name: 'SOP block',
      kind: 'sop_block',
      titleKey: 'layout.notes',
      textKey: 'layout.notes.text',
    },
  ] as const)('puts it after a $name rather than inside it', ({ name: _name, ...leaf }) => {
    // Both are layout leaves: the grammar admits no question inside one, so a tray tile aimed at
    // either has to answer with the slot after it and the row offers no child-add control.
    const read = readDocument({
      schemaId: 'leaf_placement',
      schemaVersion: 1,
      exprVersion: 1,
      defaultLocale: 'en',
      locales: ['en'],
      fields: [
        { fieldId: 'f_first', primitive: 'string', control: 'text', labelKey: 'field.f_first' },
      ],
      layout: [leaf, { kind: 'field', fieldId: 'f_first' }],
      messages: {
        'field.f_first': { en: 'First question' },
        'layout.notes': { en: 'Site notes' },
        'layout.notes.text': { en: 'Site notes' },
      },
    });
    if (!read.ok) throw new Error(`the fixture is not readable: ${read.refusal.code}`);

    const dispatched: AuthoringCommand[] = [];
    const view = render(
      <QuestionsPage
        document={read.document}
        locale="en"
        selection={{ kind: 'container', path: [0] }}
        note={undefined}
        onSelect={() => undefined}
        onCommand={(command) => {
          dispatched.push(...toCommandBatch(command));
          return { accepted: true };
        }}
        onInspectorChange={() => undefined}
        onOpenChecks={() => undefined}
        onNote={() => undefined}
      />,
    );

    expect(ownAddRows('[data-path="0"]')).toHaveLength(0);
    fireEvent.click(view.container.querySelector('[data-tray-item="short_text"]') as Element);

    const added = dispatched[0];
    if (added === undefined || added.kind !== 'addField') {
      throw new Error(`the tray dispatched no placement: ${JSON.stringify(dispatched)}`);
    }
    expect(added.field.index).toBe(1);
    expect(added.field).not.toHaveProperty('parent');
    // The tray heading says where the row will land, and the store accepts the placement.
    expect(view.container.querySelector('.studio-tray__context')?.textContent).toContain(
      'Site notes',
    );
    const store = createAuthoringStore(read.document);
    expect(store.dispatch(added)).toMatchObject({ ok: true });
    expect(buildDocument(store.getState().document).ok).toBe(true);
  });
});

describe('canvas drag-and-drop insertion agreement, containment refusal, container nesting menu, and dragEnd cleanup', () => {
  it('agrees on insertion side and index for downward, upward, cross-parent, and illegal wizard drops', () => {
    const read = readDocument({
      schemaId: 'canvas_drop_matrix',
      schemaVersion: 1,
      exprVersion: 1,
      defaultLocale: 'en',
      locales: ['en'],
      fields: [
        { fieldId: 'f_a', primitive: 'string', control: 'text', labelKey: 'field.f_a' },
        { fieldId: 'f_b', primitive: 'string', control: 'text', labelKey: 'field.f_b' },
        { fieldId: 'f_c', primitive: 'string', control: 'text', labelKey: 'field.f_c' },
        { fieldId: 'f_in', primitive: 'string', control: 'text', labelKey: 'field.f_in' },
      ],
      layout: [
        { kind: 'field', fieldId: 'f_a' },
        { kind: 'field', fieldId: 'f_b' },
        { kind: 'field', fieldId: 'f_c' },
        {
          kind: 'section',
          titleKey: 'sec.one',
          children: [{ kind: 'field', fieldId: 'f_in' }],
        },
        {
          kind: 'section',
          titleKey: 'sec.two',
          children: [],
        },
        {
          kind: 'wizard',
          children: [{ kind: 'step', stepId: 'st_1', titleKey: 'step.one', children: [] }],
        },
      ],
      messages: {
        'field.f_a': { en: 'A' },
        'field.f_b': { en: 'B' },
        'field.f_c': { en: 'C' },
        'field.f_in': { en: 'Inside' },
        'sec.one': { en: 'Section 1' },
        'sec.two': { en: 'Section 2' },
        'step.one': { en: 'Step 1' },
      },
    });
    if (!read.ok) throw new Error(`fixture unreadable: ${read.refusal.code}`);
    const idx = layoutIndex(read.document);
    const nodeA = idx.nodeAt([0])!;
    const nodeB = idx.nodeAt([1])!;
    const nodeC = idx.nodeAt([2])!;
    const nodeIn = idx.nodeAt([3, 0])!;
    const sec1 = idx.nodeAt([3])!;
    const sec2 = idx.nodeAt([4])!;
    const wizard = idx.nodeAt([5])!;

    // Same-parent downward: A onto B -> marker after B, index 1 (places A directly after B).
    expect(resolveCanvasDrop(nodeA, nodeB)).toEqual({
      kind: 'sibling',
      placement: 'after',
      parent: undefined,
      index: 1,
    });
    // Same-parent upward: C onto A -> marker before A, index 0 (places C directly before A).
    expect(resolveCanvasDrop(nodeC, nodeA)).toEqual({
      kind: 'sibling',
      placement: 'before',
      parent: undefined,
      index: 0,
    });
    // Cross-parent: f_in from Section 1 onto A -> marker after A, index 1 (places f_in directly after A).
    expect(resolveCanvasDrop(nodeIn, nodeA)).toEqual({
      kind: 'sibling',
      placement: 'after',
      parent: undefined,
      index: 1,
    });
    // Same-kind sibling container: Section 1 onto Section 2 -> sibling reorder (after Section 2).
    expect(resolveCanvasDrop(sec1, sec2)).toEqual({
      kind: 'sibling',
      placement: 'after',
      parent: undefined,
      index: 4,
    });
    // Illegal containment: wizard onto Section 1 -> attempts containment into Section 1, never falls through.
    expect(resolveCanvasDrop(wizard, sec1)).toEqual({
      kind: 'into',
      parent: [3],
    });
    // Verify the store actually refuses placing wizard into Section 1 and commits cross-parent drop after A.
    const store = createAuthoringStore(read.document);
    expect(
      store.dispatch({ kind: 'moveLayoutNode', target: wizard.path, parent: sec1.path }),
    ).toMatchObject({ ok: false });
    const crossPlan = resolveCanvasDrop(nodeIn, nodeA);
    if (crossPlan.kind !== 'sibling') throw new Error('expected sibling plan');
    const crossOutcome = store.dispatch({
      kind: 'moveLayoutNode',
      target: nodeIn.path,
      ...(crossPlan.parent === undefined ? {} : { parent: crossPlan.parent }),
      index: crossPlan.index,
    });
    expect(crossOutcome.ok, crossOutcome.ok ? '' : JSON.stringify(crossOutcome.refusal)).toBe(true);
    expect(
      store
        .getState()
        .document.layout.slice(0, 2)
        .map((n) => n['fieldId']),
    ).toEqual(['f_a', 'f_in']);
  });

  it('paints matching before/after markers, clears indicator on dragEnd outside a row, and offers Move to in container menus', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('[data-blank]') as Element);
    addTile('short_text');
    addTile('short_text');
    addTile('section');
    // Select first question before adding a second sibling section.
    selectRow('[data-question-row="f_short_text"]');
    addTile('section');

    const row0 = container.querySelector('[data-question-row="f_short_text"]') as Element;
    const row1 = container.querySelector('[data-question-row="f_short_text_2"]') as Element;

    // Downward hover paints marker after target; dragEnd outside any row cleans it up.
    fireEvent.dragStart(row0);
    fireEvent.dragOver(row1);
    expect(container.querySelector('[data-insertion="after"]')).not.toBeNull();
    fireEvent.dragEnd(row0);
    expect(container.querySelector('[data-insertion]')).toBeNull();

    // Upward hover paints marker before target.
    fireEvent.dragStart(row1);
    fireEvent.dragOver(row0);
    expect(container.querySelector('[data-insertion="before"]')).not.toBeNull();
    fireEvent.dragEnd(row1);
    expect(container.querySelector('[data-insertion]')).toBeNull();

    // Container menu offers explicit Move to nesting into the sibling section.
    const firstSectionActions = container.querySelector(
      '[data-container-row="section"] button[aria-haspopup="menu"]',
    );
    expect(firstSectionActions).not.toBeNull();
    fireEvent.pointerDown(firstSectionActions as Element, { pointerType: 'mouse', button: 0 });
    expect(screen.getByRole('menuitem', { name: 'Section 2' })).not.toBeNull();
  });
});
