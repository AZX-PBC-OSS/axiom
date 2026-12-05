// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuthoringRefusal } from '@azx-pbc/axiom-builder';
import { AUTHORING_REFUSAL_CODES } from '@azx-pbc/axiom-builder';
import { SCHEMA_DIAGNOSTIC_CODES } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { App } from '../App.js';
import { StudioCopyContext, studioCopy } from '../copy.js';
import { DiagnosticList, ProblemList, RefusalNotice } from '../refusal-view.js';
import type { SourceProblem } from '../studio/source.js';
import { StudioNavigationContext } from '../studio/navigation.js';
import type { StudioNavigation } from '../studio/navigation.js';

/**
 * Plain-language gate for the studio's main screens.
 *
 * The studio is for a nontechnical administrator, so its visible words must not fall back to the
 * engine's vocabulary. The advanced tabs are for a developer: this studio ships Source, and a host
 * that adds the Schema, Report or Access surfaces beside it marks them the same way. Each carries
 * `data-developer-surface`, which is why the walker here skips those subtrees: the engine's own
 * words are allowed where the reader has asked for the raw material, and nowhere else. A closed
 * `<details>` is skipped too, because it is the "Advanced" disclosure an id may live behind: the
 * person cannot see it until they ask for it.
 *
 * The banned list is deliberately literal rather than a reading of intent: a rule that says
 * "do not sound technical" cannot be checked, while a word list can. The blocked words are the
 * engine's names for things the interface already has a person's word for (form, check, condition,
 * language, permission, version, proof).
 */

afterEach(cleanup);

// The studio autosaves to the real localStorage; a case's edits must not reopen in the next.
beforeEach(() => {
  globalThis.localStorage.clear();
});

const BANNED_WORDS = [
  'artifact',
  'compiler',
  'binding',
  'condition',
  'descriptor',
  'operand',
  'schema',
  'locale',
  'principal',
  'capability',
  'revision',
  'readiness',
  'diagnostic',
  'predicate',
  'behaviorHash',
  'messageKey',
  'producerVersion',
  'document',
  'draft',
  'eligible',
  'utilise',
  'leverage',
  'ensure',
  'robust',
  'seamless',
  'comprehensive',
] as const;

/** A declared field or section id, which the interface shows only behind Advanced. */
const BARE_ID = /\b[fs]_[A-Za-z0-9_]+/u;

/** A document path, which is the compiler's address rather than an author's words. */
const BARE_PATH = /(?:^|\s)[$#]\./u;

/** An engine diagnostic code, which is all capitals joined by underscores. */
const BARE_CODE = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/u;

/** Whether an ancestor makes this text invisible to the gate. */
function hiddenBy(ancestors: readonly Element[], openClosed: boolean): boolean {
  for (const element of ancestors) {
    if (element.hasAttribute('data-developer-surface')) return true;
    if (element.hasAttribute('hidden')) return true;
    if (!openClosed && element instanceof HTMLDetailsElement && !element.open) return true;
  }
  return false;
}

/** Every visible text node under one element, joined, with developer text out. */
function visibleText(root: Element, openClosed = false): string {
  const parts: string[] = [];
  const walk = (node: Node, ancestors: readonly Element[]): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      if (text.trim() !== '' && !hiddenBy(ancestors, openClosed)) parts.push(text);
      return;
    }
    if (!(node instanceof Element)) return;
    if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE') return;
    const next = [...ancestors, node];
    for (const child of node.childNodes) walk(child, next);
  };
  walk(root, []);
  return parts.join(' ').replace(/\s+/gu, ' ').trim();
}

/** The first word in `text` that the gate refuses, or an id, code or path it must not show. */
function offence(text: string): string | undefined {
  const lowered = text.toLowerCase();
  for (const word of BANNED_WORDS) {
    if (lowered.includes(word.toLowerCase())) return word;
  }
  return wireOffence(text);
}

/** The first wire spelling in `text`: a declared id, an engine code, or a document path. */
function wireOffence(text: string): string | undefined {
  return BARE_ID.exec(text)?.[0] ?? BARE_CODE.exec(text)?.[0] ?? BARE_PATH.exec(text)?.[0];
}

/** Asserts that one named surface carries no engine words outside its developer regions. */
function expectPlain(label: string, root: Element | null): void {
  expect(root, `${label} did not render`).not.toBeNull();
  const text = visibleText(root as Element);
  expect(offence(text), `${label} says: ${text}`).toBeUndefined();
}

/** Asserts the same surface opens every disclosure without showing a wire spelling. */
function expectPlainOpen(label: string, root: Element | null): void {
  expect(root, `${label} did not render`).not.toBeNull();
  const text = visibleText(root as Element, true);
  expect(wireOffence(text), `${label} says: ${text}`).toBeUndefined();
}

/** Activates one page tab. Radix listens for the press, not the click alone. */
function openTab(name: string): void {
  const tab = [...document.querySelectorAll('.studio-tabs .ui-tab')].find(
    (entry) => entry.textContent?.trim() === name,
  );
  expect(tab, `the page has no ${name} tab`).toBeDefined();
  fireEvent.mouseDown(tab as Element);
}

/** The navigation a component needs to paint its jump control under test. */
const navigation: StudioNavigation = {
  target: { kind: 'section', section: 'fields' },
  jump: () => undefined,
  resolvePath: () => ({ kind: 'section', section: 'fields' }),
};

const REFUSAL: AuthoringRefusal = {
  code: 'UNKNOWN_FIELD',
  path: '$.fields[0].labelKey',
  detail: 'the question is not one this form declares',
  repair: 'choose a question this form declares',
};

const PROBLEM: SourceProblem = {
  code: 'SCHEMA_INVALID',
  path: '#.field.label',
  detail: 'the label is missing',
  repair: 'write a label for the question',
  line: 4,
};

const DIAGNOSTIC: SchemaDiagnostic = {
  code: 'EXPR_PARSE_ERROR',
  path: '$.rules[0].expr',
  detail: 'the condition stops mid-comparison',
};

describe('the studio speaks to an administrator', () => {
  it('keeps the gallery and every main screen free of engine words', () => {
    const { container } = render(<App />);

    expectPlain('the gallery', container);

    const card = container.querySelector('[data-template]');
    expect(card).not.toBeNull();
    fireEvent.click(card as Element);

    for (const [id, name] of [
      ['fields', 'Questions'],
      ['rules', 'Checks'],
      ['translations', 'Translations'],
      ['publish', 'Publish'],
    ] as const) {
      expectPlain(name, container.querySelector(`#studio-section-${id}`));
    }
  });

  it('keeps a question’s details free of engine words', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('[data-fixture="multi_locale_feedback"]') as Element);
    fireEvent.click(
      container.querySelector('[data-question-row="f_score"] .studio-row__label') as Element,
    );

    const rail = container.querySelector('[data-region="rail"]');
    expect(rail).not.toBeNull();
    expectPlain('the question details', rail);

    // Open the new disclosures too: closed details are outside the visible-copy walk by design.
    const availability = rail?.querySelector('[data-availability="5"]') as HTMLElement;
    expect(availability).not.toBeNull();
    fireEvent.click(availability.querySelector('summary') as Element);
    expect((availability as HTMLDetailsElement).open).toBe(true);
    const condition = within(availability).getByLabelText('Picked only when');
    fireEvent.change(condition, { target: { value: 'f_ease >= 4' } });
    fireEvent.blur(condition);
    fireEvent.click(within(availability).getByRole('button', { name: 'Add an alternative' }));
    expectPlain('the choice availability and alternatives', rail);
  });

  it('keeps every wire code and document path behind a developer disclosure', () => {
    const { container } = render(
      <StudioNavigationContext.Provider value={navigation}>
        <RefusalNotice name="test" refusal={REFUSAL} />
        <ProblemList problems={[PROBLEM]} />
        <DiagnosticList diagnostics={[DIAGNOSTIC]} label="Problems" />
      </StudioNavigationContext.Provider>,
    );

    // Opening every disclosure is the point: a closed one is outside the walker, so leaving it
    // closed would let the leak this test exists for sit behind the summary.
    for (const details of container.querySelectorAll('details')) details.open = true;
    expectPlainOpen('the refusal surfaces', container);

    // The jump control is rendered by the provider above rather than skipped by its absence. Its
    // name is the action, and no code or path reaches it.
    const jumps = within(container).getAllByRole('button', {
      name: 'Go to the part that needs fixing',
    });
    expect(jumps).toHaveLength(3);
    for (const jump of jumps) {
      expect(jump.getAttribute('aria-label')).toBeNull();
    }
  });

  it('marks the comparison as developer material and keeps the always-offered hint outside it', () => {
    const { container } = render(<App />);
    fireEvent.click(container.querySelector('[data-fixture="multi_locale_feedback"]') as Element);
    fireEvent.click(
      container.querySelector('[data-question-row="f_score"] .studio-row__label') as Element,
    );

    const rail = container.querySelector('[data-region="rail"]');
    expect(rail).not.toBeNull();
    const availability = rail?.querySelector('[data-availability="5"]') as HTMLElement | null;
    expect(availability).not.toBeNull();
    fireEvent.click(availability?.querySelector('summary') as Element);

    const comparison = availability?.querySelector('.ax-advanced') as HTMLElement | null;
    expect(comparison).not.toBeNull();
    fireEvent.click(comparison?.querySelector('summary') as Element);

    const source = within(comparison as HTMLElement).getByLabelText('Picked only when');
    expect(source.closest('[data-developer-surface]')).toBe(comparison);

    const availabilityField = availability?.closest('.studio-availability') as HTMLElement | null;
    expect(availabilityField).not.toBeNull();
    const hint = availabilityField?.querySelector('.studio-rail__hint') as HTMLElement | null;
    expect(hint).not.toBeNull();
    expect(hint?.textContent).toContain('always offered');
    expect(hint?.closest('[data-developer-surface]')).toBeNull();
  });
});

/**
 * The sentence an administrator reads when the engine refuses, in the page's own language.
 *
 * The store and the compiler state their reasons in English because those sentences travel to
 * logs and issue trackers unchanged. A person reading a Spanish page is owed the action in
 * Spanish, keyed by the closed code the engine states, with the engine's own words kept for the
 * developer who opens Advanced. These cases drive the real refusal the Studio can reach — a
 * language typed as a name — and the compiler's own code behind a publish refusal.
 */
describe('the guidance a non-developer surface states', () => {
  it('answers a mistyped language in the page’s language, not the store’s English', () => {
    const { container } = render(<App />);
    // A fixture that declares Spanish, so the page itself can be switched to it.
    fireEvent.click(screen.getByRole('button', { name: 'Regional rate lookup' }));
    openTab('Preview');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText('es'));

    openTab('Traducciones');
    fireEvent.change(screen.getByLabelText('Añadir un idioma'), { target: { value: 'Spanish' } });
    fireEvent.click(screen.getByRole('button', { name: 'Añadir' }));

    const notice = container.querySelector('[data-refusal="draft"]');
    expect(notice).not.toBeNull();
    // A refusal is a value, not a crash: the page is still the page.
    expect(container.querySelector('[data-studio-recovery]')).toBeNull();
    const text = visibleText(notice as Element);
    expect(text).toContain('Escribe el idioma como una etiqueta corta');
    // The store's repair is a developer's sentence: it is not what the page says out loud.
    expect(text).not.toContain('canonical locale tag');
    expectPlain('the refusal in Spanish', notice);

    // The code and the path the engine named are still there for whoever opens Advanced.
    const technical = notice?.querySelector('[data-developer-surface]')?.textContent ?? '';
    expect(technical).toContain('INVALID_LOCALE');
    expect(technical).toContain('canonical locale tag');
  });

  it('answers a build problem in the page’s language, with the engine’s detail behind Advanced', () => {
    const { container } = render(
      <StudioCopyContext.Provider value={studioCopy('es')}>
        <StudioNavigationContext.Provider value={navigation}>
          <DiagnosticList diagnostics={[DIAGNOSTIC]} label="Problemas" />
        </StudioNavigationContext.Provider>
      </StudioCopyContext.Provider>,
    );

    const text = visibleText(container);
    expect(text).toContain('Corrige la comprobación en la posición indicada.');
    expect(text).not.toContain(DIAGNOSTIC.detail);
    expectPlain('the diagnostic in Spanish', container);

    const technical = container.querySelector('[data-developer-surface]')?.textContent ?? '';
    expect(technical).toContain('EXPR_PARSE_ERROR');
    expect(technical).toContain(DIAGNOSTIC.detail);
  });
});

/**
 * The guidance every code carries, in every language the chrome speaks.
 *
 * A row that was left in English is the failure this catalogue exists to remove, and it is
 * invisible to every other gate: the record is total by type, so a missing row cannot compile, and
 * nothing else reads the sentence. The English table is the reference, so a row that still reads
 * it is reported by name rather than passing as a translation.
 */
describe('the guidance in every chrome language', () => {
  it('states each code’s action in that language rather than repeating the English', () => {
    const english = studioCopy('en');
    const rows = [
      ...AUTHORING_REFUSAL_CODES.map(
        (code) =>
          [
            `refusal:${code}`,
            english.refusal.guidance[code],
            (copy: ReturnType<typeof studioCopy>) => copy.refusal.guidance[code],
          ] as const,
      ),
      ...SCHEMA_DIAGNOSTIC_CODES.map(
        (code) =>
          [
            `problem:${code}`,
            english.diagnostics.guidance[code],
            (copy: ReturnType<typeof studioCopy>) => copy.diagnostics.guidance[code],
          ] as const,
      ),
    ];

    for (const locale of ['es', 'pt', 'fr'] as const) {
      const copy = studioCopy(locale);
      const repeated = rows
        .filter(([, expected, read]) => read(copy) === expected)
        .map(([name]) => name);
      expect(repeated, `${locale} states these actions in English`).toEqual([]);
    }
  });
});
