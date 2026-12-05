// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';
import { STUDIO_TEMPLATES, STUDIO_TEMPLATE_ISSUES, corpusOutcome } from '../templates.js';
import { sourceEditorText } from './support/source-editor.js';

/**
 * The gallery is the first open, and each card opens a real document.
 *
 * Every template is one this repository already proves — three studio fixtures and three authored
 * corpus documents read through the builder's own front door — so the proof is not "six buttons
 * exist": it is that choosing one opens that document and lists the rules the document declares.
 */

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

describe('the template gallery', () => {
  it('is the first open, and offers exactly the shipped templates', () => {
    const { container } = render(<App />);
    const gallery = container.querySelector('[data-gallery]');
    expect(gallery).not.toBeNull();
    expect(gallery?.querySelector('h2')?.textContent).not.toBe('');
    expect(container.querySelector('article')).toBeNull();
    const cards = container.querySelectorAll('[data-template]');
    expect(cards).toHaveLength(6);
    expect([...cards].map((card) => card.getAttribute('data-template'))).toEqual(
      STUDIO_TEMPLATES.map((template) => template.id),
    );
  });

  it.each(STUDIO_TEMPLATES.map((template) => [template.id, template] as const))(
    '%s opens in the editor with its rules listed',
    (id, template) => {
      const { container } = render(<App />);
      const card = container.querySelector(`[data-template="${id}"]`);
      expect(card).not.toBeNull();
      fireEvent.click(card as Element);

      expect(container.querySelector(`article[aria-label]`)).not.toBeNull();
      expect(sourceEditorText()).toContain(template.document.schemaId);
      const rendered = [...container.querySelectorAll('[data-rule]')].map((rule) =>
        rule.getAttribute('data-rule'),
      );
      const declared = (template.document.rules ?? []).map((rule) => rule.ruleId);
      expect(rendered).toEqual(declared);
      for (const ruleId of declared) expect(rendered).toContain(ruleId);
    },
  );

  it('partitions every template slot into a document or a named issue, never a throw', () => {
    // The gallery reads a fixed order of six: what loaded plus what refused is the whole set,
    // so a missing corpus file shrinks the grid instead of throwing to a white screen.
    expect(STUDIO_TEMPLATES.length + STUDIO_TEMPLATE_ISSUES.length).toBe(6);
    expect(corpusOutcome('no-such-fixture')).toEqual({
      kind: 'refused',
      issue: { fixture: 'no-such-fixture', code: 'TEMPLATE_MISSING', path: '$/no-such-fixture' },
    });
  });

  it('keeps the blank start usable and states unloadable rows beside the grid', () => {
    const { container } = render(<App />);
    expect(screen.getByRole('button', { name: 'Start blank' })).not.toBeNull();
    for (const issue of STUDIO_TEMPLATE_ISSUES) {
      const row = container.querySelector(`[data-gallery-issue="${issue.fixture}"]`);
      expect(row).not.toBeNull();
      expect(row?.textContent).toContain(issue.fixture);
      expect(row?.textContent).toContain(issue.code);
      expect(row?.textContent).toContain(issue.path);
    }
  });
});
