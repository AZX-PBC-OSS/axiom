// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDocument, readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringLayoutNode } from '@azx-pbc/axiom-builder';
import { App } from '../App.js';
import { DRAFT_STORAGE_PREFIX } from '../studio/draft-storage.js';

/**
 * The Page block, pressed in the host that mounts it.
 *
 * A page is a wizard step. The layout grammar admits one wizard per document and addresses each
 * step by a `stepId` unique across the whole tree, so "add a page" is a *document* composition:
 * the first page opens the wizard, every later page joins the one already there. The case asserts
 * the two facts an author can check — the draft gained a step, and the whole draft still compiles
 * with the page's title resolved — through the editor, the store and the draft the source panel
 * shows, not through a mock of any of them.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

/** The draft as the source editor holds it, which is the document the store applied. */
function draft(): AuthoringDocument {
  const source = document.querySelector<HTMLTextAreaElement>('#source-text');
  if (source === null) throw new Error('the source panel is not mounted');
  const parsed: unknown = JSON.parse(source.value);
  const read = readDocument(parsed);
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
