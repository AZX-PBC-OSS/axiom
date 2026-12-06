// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import type { AuthoringDocument, AuthoringRefusal } from '@azx-pbc/axiom-builder';
import { useSessionRefusal } from '../App.js';
import { studioCopy } from '../copy.js';
import { RefusalNotice } from '../refusal-view.js';
import { openDraft } from '../studio/authoring.js';
import type { DraftSession } from '../studio/session.js';

/**
 * The banner reads the session refusal.
 *
 * The banner holds no state of its own: it subscribes to the session, shows the refusal a
 * refused dispatch or replacement recorded, and goes away on the next success or cursor move.
 * The `data-*` hooks below are the same ones the panels expose, so this proves the wiring
 * rather than the notice, which `studio-render.test.tsx` already mounts.
 */

afterEach(cleanup);

/** A small complete draft the session opens. */
function openNoteDraft(): AuthoringDocument {
  return {
    schemaId: 'banner_demo',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_note',
        primitive: 'string',
        control: 'text',
        labelKey: 'field.f_note',
      },
    ],
    layout: [{ kind: 'field', fieldId: 'f_note' }],
    messages: { 'field.f_note': { en: 'Note' } },
  };
}

/** The banner as the pages mount it: the session refusal beside the draft it names. */
function Banner(props: { readonly session: DraftSession }): ReactElement {
  const refusal = useSessionRefusal(props.session);
  return <RefusalNotice name="draft" refusal={refusal} />;
}

/** Every text node a person can read, with developer surfaces and closed disclosures left out. */
function visibleTextOutsideDeveloper(root: Element): string {
  const parts: string[] = [];
  const hidden = (ancestors: readonly Element[]): boolean =>
    ancestors.some(
      (element) =>
        element.hasAttribute('data-developer-surface') ||
        (element instanceof HTMLDetailsElement && !element.open),
    );
  const walk = (node: Node, ancestors: readonly Element[]): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      if (text.trim() !== '' && !hidden(ancestors)) parts.push(text);
      return;
    }
    if (!(node instanceof Element)) return;
    const next = [...ancestors, node];
    for (const child of node.childNodes) walk(child, next);
  };
  walk(root, []);
  return parts.join(' ').replace(/\s+/gu, ' ').trim();
}

const ENGINE_REFUSAL: AuthoringRefusal = {
  code: 'UNKNOWN_FIELD',
  path: '$.fields',
  detail: 'No question has the name this command used.',
  repair: 'Add the question, then choose it here.',
};

describe('the refusal a person reads', () => {
  it('leads with the code’s guidance and keeps the engine’s words in the developer disclosure', () => {
    const { container } = render(<RefusalNotice name="draft" refusal={ENGINE_REFUSAL} />);
    const banner = container.querySelector('[data-refusal="draft"]');
    expect(banner).not.toBeNull();
    if (banner === null) throw new Error('the refusal did not render');

    // The sentence a person reads is the host's, keyed by the code the store stated: the store's
    // own English prose is the developer's material, not the page's words.
    const visible = visibleTextOutsideDeveloper(banner);
    expect(visible).toContain(studioCopy('en').refusal.guidance.UNKNOWN_FIELD);
    expect(visible).not.toContain(ENGINE_REFUSAL.repair);
    expect(visible).not.toContain(ENGINE_REFUSAL.detail);
    expect(visible).not.toContain('UNKNOWN_FIELD');
    expect(visible).not.toContain('$.fields');

    const technical = banner.querySelector('[data-developer-surface]');
    expect(technical).not.toBeNull();
    expect(technical?.textContent).toContain('UNKNOWN_FIELD');
    expect(technical?.textContent).toContain('$.fields');
    expect(technical?.textContent).toContain(ENGINE_REFUSAL.repair);
    expect(technical?.textContent).toContain(ENGINE_REFUSAL.detail);
  });
});

describe('the session banner', () => {
  it('shows the refusal a refused dispatch records, with its code and path', () => {
    const session = openDraft(openNoteDraft());
    const { container } = render(<Banner session={session} />);
    expect(container.querySelector('[data-refusal]')).toBeNull();
    act(() => {
      session.dispatch({ kind: 'addOption', fieldId: 'f_absent', code: 'a', label: 'A' });
    });
    const banner = container.querySelector('[data-refusal="draft"]');
    expect(banner).not.toBeNull();
    expect(banner?.getAttribute('data-refusal-code')).toBe('UNKNOWN_FIELD');
    expect(banner?.getAttribute('data-refusal-path')).toBe('$.fields');
    expect(banner?.textContent ?? '').toContain('f_absent');
  });

  it('clears the banner on a successful dispatch', () => {
    const session = openDraft(openNoteDraft());
    const { container } = render(<Banner session={session} />);
    act(() => {
      session.dispatch({ kind: 'addOption', fieldId: 'f_absent', code: 'a', label: 'A' });
    });
    expect(container.querySelector('[data-refusal]')).not.toBeNull();
    act(() => {
      session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });
    });
    expect(container.querySelector('[data-refusal]')).toBeNull();
  });

  it('clears the banner on an undo that moves the cursor', () => {
    const session = openDraft(openNoteDraft());
    const { container } = render(<Banner session={session} />);
    act(() => {
      session.dispatch({ kind: 'setSchemaVersion', schemaVersion: 2 });
    });
    act(() => {
      session.dispatch({ kind: 'addOption', fieldId: 'f_absent', code: 'a', label: 'A' });
    });
    expect(container.querySelector('[data-refusal]')).not.toBeNull();
    act(() => {
      session.undo();
    });
    expect(container.querySelector('[data-refusal]')).toBeNull();
    expect(session.getState().document.schemaVersion).toBe(1);
  });
});
