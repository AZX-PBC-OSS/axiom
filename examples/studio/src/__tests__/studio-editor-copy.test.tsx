// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { App } from '../App.js';
import { StudioCopyContext, documentNames, studioCopy } from '../copy.js';
import { Canvas } from '../editor/Canvas.js';
import { Tray } from '../editor/Tray.js';
import { TRAY_ITEMS } from '../editor/tray-items.js';
import { multiLocaleFeedback } from '../fixtures/multi-locale-feedback.js';
import { replaceSourceEditorText, sourceEditorText } from './support/source-editor.js';

/**
 * The canvas, the tray and the compact add menu, in the host that mounts them.
 *
 * Two languages meet on this page. The chrome around a question follows the language the page is
 * speaking, and the words the store mints into the document follow the document's own default
 * language. Every case below states one of those two facts through the rendered page, because a
 * catalogue nobody renders is a translation nobody reads.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

const EMPTY_DOC: AuthoringDocument = {
  schemaId: 's_empty_copy',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'es', 'pt', 'fr'],
  defaultLocale: 'en',
  fields: [],
  rules: [],
  layout: [],
  messages: {},
};

/** The canvas over the four-language fixture, with no selection and nothing collapsed. */
function canvas(locale: string): HTMLElement {
  return render(
    <StudioCopyContext.Provider value={studioCopy(locale)}>
      <Canvas
        document={multiLocaleFeedback}
        locale={locale}
        selection={undefined}
        collapsed={new Set()}
        note={undefined}
        onToggleCollapse={() => undefined}
        onSelect={() => undefined}
        onCommand={() => ({ accepted: true })}
        onAddField={() => undefined}
      />
    </StudioCopyContext.Provider>,
  ).container;
}

describe('Studio Canvas and Tray localized chrome', () => {
  it.each(['en', 'es', 'pt', 'fr'] as const)(
    'renders empty canvas and tray heading from studioCopy(%s)',
    (locale) => {
      const copy = studioCopy(locale);
      const { container } = render(
        <StudioCopyContext.Provider value={copy}>
          <Tray
            onAddField={() => undefined}
            onAddTable={() => undefined}
            inside={undefined}
            generated={documentNames(EMPTY_DOC)}
          />
          <Canvas
            document={EMPTY_DOC}
            locale={locale}
            selection={undefined}
            collapsed={new Set()}
            note={undefined}
            onToggleCollapse={() => undefined}
            onSelect={() => undefined}
            onCommand={() => ({ accepted: true })}
            onAddField={() => undefined}
          />
        </StudioCopyContext.Provider>,
      );

      expect(container.querySelector('.studio-tray__title')?.textContent).toBe(
        copy.editor.trayTitle,
      );
      const empty = container.querySelector('.studio-canvas__empty');
      expect(empty?.textContent).toContain(copy.editor.emptyCanvasTitle);
      expect(empty?.textContent).toContain(copy.editor.emptyCanvasDescription);
    },
  );

  it.each(['en', 'es', 'pt', 'fr'] as const)(
    'names every tray tile in studioCopy(%s)',
    (locale) => {
      const copy = studioCopy(locale);
      render(
        <StudioCopyContext.Provider value={copy}>
          <Tray
            onAddField={() => undefined}
            onAddTable={() => undefined}
            inside={undefined}
            generated={documentNames(EMPTY_DOC)}
          />
        </StudioCopyContext.Provider>,
      );

      for (const [id, words] of Object.entries(copy.tray.items)) {
        const tile = document.querySelector(`[data-tray-item="${id}"]`);
        expect(tile?.textContent, `${locale} tile ${id}`).toBe(words.label);
      }
      expect(document.querySelector('.studio-tray__summary')?.textContent).toContain(
        copy.tray.groups.text,
      );
    },
  );
});

describe('the canvas in each language', () => {
  it.each(['en', 'es', 'pt', 'fr'] as const)(
    'states the row chips, counts and controls from studioCopy(%s)',
    (locale) => {
      const copy = studioCopy(locale);
      const container = canvas(locale);
      const words = copy.editor.canvas;
      const score = container.querySelector('[data-question-row="f_recommend"]');
      expect(score).not.toBeNull();
      const scoreLabel = multiLocaleFeedback.messages['field.f_recommend']?.[locale] ?? '';
      const sectionTitle = multiLocaleFeedback.messages['layout.section.score']?.[locale] ?? '';
      expect(within(score as HTMLElement).getByText(words.fieldTypes.rating)).not.toBeNull();
      expect(
        within(score as HTMLElement).getByRole('button', {
          name: words.actionsFor(scoreLabel),
        }),
      ).not.toBeNull();

      const section = container.querySelector<HTMLElement>('[data-container-row="section"]');
      expect(section).not.toBeNull();
      const mounted = section as HTMLElement;
      expect(within(mounted).getByText(words.blocks.section)).not.toBeNull();
      expect(mounted.querySelector('.studio-row__count .ax-sr-only')?.textContent).toBe(
        words.childCount(2),
      );
      const collapse = mounted.querySelector('.studio-row__caret');
      expect(collapse?.getAttribute('aria-label')).toBe(words.collapse(sectionTitle));

      const group = container.querySelector('[data-container-row="group"]');
      expect(group).not.toBeNull();
      expect(group?.textContent).toContain(words.group(2));
      expect(
        container.querySelector(`[data-region="canvas"] ul[aria-label="${words.structure}"]`),
      ).not.toBeNull();
    },
  );

  it.each(['en', 'es', 'pt', 'fr'] as const)(
    'offers the row menu and its move destinations from studioCopy(%s)',
    (locale) => {
      const copy = studioCopy(locale);
      const words = copy.editor.canvas;
      const container = canvas(locale);
      const score = container.querySelector('[data-question-row="f_recommend"]');
      const scoreLabel = multiLocaleFeedback.messages['field.f_recommend']?.[locale] ?? '';
      fireEvent.pointerDown(
        within(score as HTMLElement).getByRole('button', { name: words.actionsFor(scoreLabel) }),
        { pointerType: 'mouse', button: 0 },
      );

      const labels = within(screen.getByRole('menu'))
        .getAllByRole('menuitem')
        .map((item) => item.textContent?.trim() ?? '');
      expect(labels).toContain(copy.fields.moveUp);
      expect(labels).toContain(copy.fields.moveDown);
      expect(labels).toContain(words.duplicate);
      expect(labels).toContain(words.remove);
      // A destination is the container row's own name, read in the same language.
      expect(labels).toContain(words.group(2));
    },
  );
});

/** Opens the feedback template and moves the page to one language. */
function openIn(locale: 'es' | 'fr'): HTMLElement {
  const view = render(<App />);
  fireEvent.click(document.querySelector('[data-template="feedback_survey"]') as Element);
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preview' }), { button: 0 });
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Language' })).getByText(locale));
  fireEvent.mouseDown(
    screen.getByRole('tab', { name: locale === 'es' ? 'Preguntas' : 'Questions' }),
    {
      button: 0,
    },
  );
  return view.container;
}

/** The draft as the source editor holds it. */
function draft(): AuthoringDocument {
  const read = readDocument(JSON.parse(sourceEditorText()));
  if (!read.ok) throw new Error(`the draft is not readable: ${read.refusal.code}`);
  return read.document;
}

describe('the real page in Spanish', () => {
  it('states Spanish chrome and names new questions and starter choices in the document’s English', () => {
    const container = openIn('es');
    const copy = studioCopy('es');
    const words = copy.editor.canvas;

    // Chrome: the tray heading, the tile's words and the type chips around the author's own text.
    expect(container.querySelector('.studio-tray__title')?.textContent).toBe(copy.editor.trayTitle);
    const tile = container.querySelector('[data-tray-item="short_text"]');
    expect(tile?.textContent).toBe(copy.tray.items.short_text.label);
    const score = container.querySelector('[data-question-row="f_recommend"]');
    expect(within(score as HTMLElement).getByText(words.fieldTypes.rating)).not.toBeNull();

    // Content: the document's default language is English, so a question added from a Spanish
    // page is labelled in English. The store files a minted label under that language, which is
    // why the tile's words and the question's words are read from two different catalogues.
    const before = draft().fields.length;
    fireEvent.click(tile as Element);
    const written = draft();
    expect(written.fields).toHaveLength(before + 1);
    const labelKey = written.fields.at(-1)?.labelKey ?? '';
    expect(written.messages[labelKey]).toEqual({ en: 'Short text' });
    expect(documentNames(written).question('short_text')).toBe('Short text');

    fireEvent.click(container.querySelector('[data-tray-item="single_choice"]') as Element);
    const withChoice = draft();
    const choice = withChoice.fields.at(-1);
    expect(withChoice.messages[choice?.labelKey ?? '']).toEqual({ en: 'Single choice' });
    expect(choice?.options).toHaveLength(2);
    for (const [index, option] of (choice?.options ?? []).entries()) {
      expect(withChoice.messages[option.labelKey ?? '']).toEqual({
        en: documentNames(withChoice).option(index + 1),
      });
    }
  });
});

describe('a document whose catalogue carries one locale', () => {
  it('uses that locale for preview and question edits when locale members are omitted', async () => {
    openIn('es');
    fireEvent.mouseDown(screen.getByRole('tab', { name: studioCopy('es').section.source }), {
      button: 0,
    });
    const parsed = JSON.parse(sourceEditorText()) as {
      defaultLocale?: string;
      locales?: string[];
      messages: Record<string, Record<string, string>>;
    };
    delete parsed.defaultLocale;
    delete parsed.locales;
    for (const entry of Object.values(parsed.messages)) {
      for (const locale of Object.keys(entry)) {
        if (locale !== 'es') delete entry[locale];
      }
    }
    await replaceSourceEditorText(JSON.stringify(parsed));
    fireEvent.click(screen.getByRole('button', { name: studioCopy('es').source.apply }));
    expect(document.querySelector('[data-source-status="applied"]')).not.toBeNull();
    expect(document.querySelector('[data-studio-preview]')?.getAttribute('lang')).toBe('es');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Preguntas' }), { button: 0 });
    fireEvent.click(
      document.querySelector('[data-question-row="f_recommend"] .studio-row__label') as Element,
    );

    const rail = document.querySelector('[data-region="rail"]');
    if (rail === null) throw new Error('the selected question has no rail');
    const question = within(rail as HTMLElement).getByLabelText(studioCopy('es').rail.question);
    expect(question).toHaveProperty('value', '¿Qué probabilidad hay de que nos recomiende?');
    fireEvent.change(question, { target: { value: 'Una pregunta nueva' } });
    fireEvent.blur(question);

    expect(draft().messages['field.f_recommend']).toEqual({ es: 'Una pregunta nueva' });
  });
});

describe('the compact add menu in Spanish', () => {
  it('offers every tray shape in Spanish and adds an English-labelled question', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }));
    try {
      const container = openIn('es');
      const copy = studioCopy('es');
      fireEvent.pointerDown(screen.getByRole('button', { name: copy.fields.addField }), {
        pointerType: 'mouse',
        button: 0,
      });
      const labels = within(screen.getByRole('menu'))
        .getAllByRole('menuitem')
        .map((item) => item.textContent?.trim() ?? '');
      for (const tile of TRAY_ITEMS) {
        if (tile.kind !== 'field') continue;
        expect(labels).toContain(copy.tray.items[tile.id].label);
      }
      expect(container.querySelector('[data-region="tray"]')).toBeNull();

      fireEvent.click(screen.getByRole('menuitem', { name: copy.tray.items.short_text.label }));
      const written = draft();
      expect(written.messages[written.fields.at(-1)?.labelKey ?? '']).toEqual({
        en: documentNames(written).question('short_text'),
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
