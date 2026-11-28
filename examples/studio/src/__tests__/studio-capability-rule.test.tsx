// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { IDENTIFIER_PATTERN } from '@azx-pbc/axiom-runtime';
import { App } from '../App.js';
import { capabilityRuleId } from '../studio/rule-context.js';

/**
 * "Show a page only to a permission", pressed in the host that mounts it.
 *
 * The control writes one record-scoped `visible` rule whose expression is the runtime's own
 * `has_cap(...)`, over every field the selected page holds. A page is a wizard step, and the
 * builder's own step ids are dotted (`layout.section.score`), so the rule id the host mints from
 * one must still be the identifier grammar the store accepts. A control that answers with
 * `MALFORMED_COMMAND` instead writes nothing at all, which is what a page restriction silently
 * being absent looks like from the outside.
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

/** Opens one fixture and the Checks page, where the permission control lives. */
function openChecks(fixture: string): HTMLElement {
  const view = render(<App />);
  fireEvent.click(document.querySelector(`[data-fixture="${fixture}"]`) as Element);
  fireEvent.click(screen.getByRole('tab', { name: 'Checks' }));
  return view.container;
}

/** Opens one gallery template and the Checks page. */
function openTemplateChecks(template: string): HTMLElement {
  const view = render(<App />);
  fireEvent.click(document.querySelector(`[data-template="${template}"]`) as Element);
  fireEvent.click(screen.getByRole('tab', { name: 'Checks' }));
  return view.container;
}

/** Presses the page's capability control for one permission. */
function restrictTo(permission: string): void {
  fireEvent.change(document.querySelector('#capability-id') as Element, {
    target: { value: permission },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Apply the permission' }));
}

/** Every rule the draft states whose expression is a capability test. */
function restrictions(): readonly { readonly kind?: string }[] {
  return (draft().rules ?? []).filter((rule) => JSON.stringify(rule).includes('has_cap'));
}

describe('restricting a page to a permission', () => {
  it('writes one rule over the page the document ships, whatever its step id spells', () => {
    const container = openChecks('multi_locale_feedback');

    restrictTo('supervisor');

    expect(container.querySelector('[data-refusal-code]')).toBeNull();
    expect(restrictions()).toHaveLength(1);
    expect(JSON.stringify(restrictions()[0])).toContain("has_cap('supervisor')");
  });

  it('changes the permission the page already states instead of refusing a second rule', () => {
    const container = openTemplateChecks('branching_questionnaire');

    restrictTo('supervisor');
    expect(JSON.stringify(restrictions()[0])).toContain("has_cap('supervisor')");

    restrictTo('manager');

    expect(container.querySelector('[data-refusal-code]')).toBeNull();
    expect(restrictions()).toHaveLength(1);
    expect(JSON.stringify(restrictions()[0])).toContain("has_cap('manager')");
  });

  it('updates a dotted page permission in place without creating a second rule', () => {
    const container = openChecks('multi_locale_feedback');

    restrictTo('supervisor');
    expect(container.querySelector('[data-refusal-code]')).toBeNull();
    expect(restrictions()).toHaveLength(1);
    expect(JSON.stringify(restrictions()[0])).toContain("has_cap('supervisor')");

    restrictTo('manager');
    expect(container.querySelector('[data-refusal-code]')).toBeNull();
    expect(restrictions()).toHaveLength(1);
    expect(JSON.stringify(restrictions()[0])).toContain("has_cap('manager')");
  });

  it('sanitizes dotted, mixed-case, and overlong step ids into distinct valid 64-char identifiers', () => {
    const plain = capabilityRuleId('layout_section_window');
    const dotted = capabilityRuleId('layout.section.window');
    const mixedCase = capabilityRuleId('Layout_Section_Window');
    expect(plain).toBe('r_cap_layout_section_window');
    expect(dotted).toMatch(/^r_cap_layout_section_window_[0-9a-f]{8}$/u);
    expect(mixedCase).toMatch(/^r_cap_layout_section_window_[0-9a-f]{8}$/u);
    expect(dotted).not.toBe(plain);
    expect(mixedCase).not.toBe(plain);
    expect(dotted).not.toBe(mixedCase);
    expect(dotted).toBe(capabilityRuleId('layout.section.window'));
    expect(IDENTIFIER_PATTERN.test(dotted)).toBe(true);
    expect(IDENTIFIER_PATTERN.test(mixedCase)).toBe(true);

    const longA = capabilityRuleId(`layout.section.${'a'.repeat(70)}.first`);
    const longB = capabilityRuleId(`layout.section.${'a'.repeat(70)}.second`);
    expect(IDENTIFIER_PATTERN.test(longA)).toBe(true);
    expect(IDENTIFIER_PATTERN.test(longB)).toBe(true);
    expect(longA.length).toBeLessThanOrEqual(64);
    expect(longB.length).toBeLessThanOrEqual(64);
    expect(longA).not.toBe(longB);

    const punctuationOnly = capabilityRuleId('...');
    expect(IDENTIFIER_PATTERN.test(punctuationOnly)).toBe(true);
    expect(punctuationOnly).not.toBe(capabilityRuleId('page'));
  });
});
