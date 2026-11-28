// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App.js';

/**
 * The Studio's source door and the capability control, through the page that mounts them.
 *
 * A field moved into a wizard step must survive `Apply changes`; the store's promise is that a
 * source write either lands exactly or is refused at a path. Once the step holds a field, the
 * capability control must write the `has_cap` rule, not announce a Jump's "nothing to open".
 */

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

/** Adds a page and names it in the container rail. */
function addPage(title: string): void {
  fireEvent.click(screen.getByRole('button', { name: /^Page/u }));
  const rail = screen.getByRole('complementary', { name: 'Selected container' });
  const name = within(rail).getByRole('textbox', { name: 'Name' });
  fireEvent.change(name, { target: { value: title } });
  fireEvent.blur(name);
}

/** Adds a short-text question and names it in the question rail. */
function addShortText(label: string): void {
  fireEvent.click(screen.getByRole('button', { name: /^Short text/u }));
  const rail = screen.getByRole('complementary', { name: 'Selected question' });
  const name = within(rail).getByRole('textbox', { name: /^Question/u });
  fireEvent.change(name, { target: { value: label } });
  fireEvent.blur(name);
}

function openWithPage(): void {
  render(<App />);
  fireEvent.click(document.querySelector('[data-fixture="time_window_booking"]') as Element);
  addPage('Supervisor review');
  addShortText('Supervisor comment');
}

function moveFieldIntoStep(): void {
  fireEvent.click(screen.getByRole('tab', { name: /^(Source|Code)$/u }));
  const area = document.querySelector('#source-text') as HTMLTextAreaElement;
  const doc = JSON.parse(area.value) as {
    layout: { kind: string; fieldId?: string; children?: unknown[] }[];
  };
  const findStep = (
    nodes: { kind: string; children?: unknown[] }[],
  ): { children?: unknown[] } | undefined => {
    for (const node of nodes) {
      if (node.kind === 'step') return node;
      const nested = findStep((node.children ?? []) as { kind: string; children?: unknown[] }[]);
      if (nested !== undefined) return nested;
    }
    return undefined;
  };
  doc.layout = doc.layout.filter(
    (node) => !(node.kind === 'field' && node.fieldId === 'f_short_text'),
  );
  const step = findStep(doc.layout);
  if (step === undefined) throw new Error('the page did not emit a wizard step');
  // The editor selects the page it just added, so a question added afterwards already sits inside
  // the step. The fixture only needs the field placed there once — moving a duplicate in would test
  // a layout the store refuses rather than the survival this case is about.
  const placed = (step.children ?? []) as { kind: string; fieldId?: string }[];
  if (!placed.some((child) => child.kind === 'field' && child.fieldId === 'f_short_text')) {
    step.children = [...placed, { kind: 'field', fieldId: 'f_short_text' }];
  }
  fireEvent.change(area, { target: { value: JSON.stringify(doc) } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply changes' }));
}

describe('the source door and a page', () => {
  it('keeps the field a step places when the source is applied', () => {
    openWithPage();
    moveFieldIntoStep();

    const source = (document.querySelector('#source-text') as HTMLTextAreaElement).value;
    const written = JSON.parse(source) as { layout: { kind: string; children?: unknown[] }[] };
    const wizard = written.layout.find((node) => node.kind === 'wizard');
    const step = wizard?.children?.[0] as { children?: { fieldId?: string }[] } | undefined;
    expect(step?.children?.map((child) => child.fieldId)).toEqual(['f_short_text']);
  });

  it('writes a has_cap rule for a page whose step holds a field', () => {
    openWithPage();
    moveFieldIntoStep();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Questions' }));

    const section = document.querySelector('#capability-section') as HTMLSelectElement | null;
    const option = [...(section?.options ?? [])].find(
      (entry) => entry.textContent === 'Supervisor review',
    );
    if (section === null || option === undefined) throw new Error('the page is not offered');
    fireEvent.change(section, { target: { value: option.value } });
    fireEvent.change(document.querySelector('#capability-id') as Element, {
      target: { value: 'supervisor' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /^(Restrict the page|Apply the permission)$/u }),
    );

    expect(document.querySelector('[data-rule-list]')?.textContent).toContain('has_cap');
  });
});
