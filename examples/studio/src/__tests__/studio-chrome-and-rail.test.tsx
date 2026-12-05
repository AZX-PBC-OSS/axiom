// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmptySchema } from '@azx-pbc/axiom-builder';
import { App } from '../App.js';
import { StudioCopyContext, studioCopy } from '../copy.js';
import { QuestionsPage } from '../editor/QuestionsPage.js';
import { PublishPanel } from '../publish-panel.js';
import { Dialog } from '../ui/Dialog.js';
import { Button } from '../ui/Button.js';

/**
 * Rail column bounds and non-English Studio chrome.
 *
 * The metaschema and authoring store cap a layout group at 4 columns; the rail control must offer
 * 1..4 rather than 1..12 so every offered value commits cleanly. And when the author switches
 * Studio chrome into a non-English locale, every panel, rail, dialog, and accessible name must
 * speak that locale instead of falling back to English literals.
 */

afterEach(cleanup);

beforeEach(() => {
  globalThis.localStorage.clear();
});

describe('the group column bound in the rail', () => {
  it('caps Columns at 4 matching the store and commits 1 through 4 cleanly', () => {
    const { container } = render(<App />);
    const card = container.querySelector('[data-template="time_window_booking"]');
    expect(card).not.toBeNull();
    if (card === null) return;
    fireEvent.click(card);

    const groupRow = container.querySelector('[data-container-row="group"] .studio-row__label');
    expect(groupRow).not.toBeNull();
    if (groupRow === null) return;
    fireEvent.click(groupRow);

    const rail = screen.getByRole('complementary', { name: 'Selected container' });
    const columnsInput = within(rail).getByLabelText('Columns');
    expect(columnsInput instanceof HTMLInputElement).toBe(true);
    if (!(columnsInput instanceof HTMLInputElement)) return;
    expect(columnsInput.min).toBe('1');
    expect(columnsInput.max).toBe('4');

    for (const count of [4, 3, 1, 2]) {
      fireEvent.change(columnsInput, { target: { value: String(count) } });
      fireEvent.blur(columnsInput);
      expect(container.querySelector('[data-refusal]')).toBeNull();
      expect(columnsInput.value).toBe(String(count));
    }
  });
});

describe('localized Studio chrome', () => {
  it.each(['es', 'pt', 'fr'] as const)(
    'renders App, Rail, and Dialog chrome in %s when switched from the language bar',
    (locale) => {
      const copy = studioCopy(locale);
      const { container } = render(<App />);
      fireEvent.click(screen.getByRole('button', { name: 'Feedback survey (4 languages)' }));

      const languages = screen.getByRole('navigation', { name: 'Language' });
      fireEvent.click(within(languages).getByRole('button', { name: locale }));

      // Question rail: landmark name, close control, tabs, field rows, and choice order.
      const scoreRow = container.querySelector('[data-question-row="f_score"] .studio-row__label');
      expect(scoreRow).not.toBeNull();
      if (scoreRow === null) return;
      fireEvent.click(scoreRow);

      const rail = screen.getByRole('complementary', { name: copy.rail.selectedQuestion });
      expect(within(rail).getByRole('button', { name: copy.rail.closeDetails })).not.toBeNull();
      expect(within(rail).getByRole('tablist', { name: copy.rail.questionDetails })).not.toBeNull();
      expect(within(rail).getByRole('tab', { name: copy.rail.tabField })).not.toBeNull();
      expect(within(rail).getByRole('tab', { name: copy.section.translations })).not.toBeNull();
      expect(within(rail).getByRole('tab', { name: copy.section.rules })).not.toBeNull();
      expect(within(rail).getByLabelText(copy.rail.question)).not.toBeNull();
      expect(within(rail).getByLabelText(copy.rail.required)).not.toBeNull();
      expect(within(rail).getByRole('list', { name: copy.rail.choiceOrder })).not.toBeNull();

      // Container rail and its removal Dialog defaults.
      const sectionRow = container.querySelector(
        '[data-container-row="section"] .studio-row__label',
      );
      expect(sectionRow).not.toBeNull();
      if (sectionRow === null) return;
      fireEvent.click(sectionRow);

      const containerRail = screen.getByRole('complementary', {
        name: copy.rail.selectedContainer,
      });
      expect(within(containerRail).getByLabelText(copy.rail.name)).not.toBeNull();
      const removeTrigger = within(containerRail).getByRole('button', {
        name: new RegExp(`^${copy.rail.removeConfirm}\\b`, 'u'),
      });
      fireEvent.click(removeTrigger);
      expect(screen.getByRole('button', { name: copy.dialog.cancel })).not.toBeNull();
      expect(screen.getByRole('button', { name: copy.dialog.close })).not.toBeNull();
      fireEvent.click(screen.getByRole('button', { name: copy.dialog.cancel }));

      // Checks tab capability restriction chrome.
      fireEvent.mouseDown(screen.getByRole('tab', { name: copy.section.rules }), { button: 0 });
      expect(screen.getByRole('heading', { name: copy.rules.restrictPageHeading })).not.toBeNull();
      expect(screen.getByLabelText(copy.rules.restrictPage)).not.toBeNull();
      expect(screen.getByLabelText(copy.rules.restrictPermission)).not.toBeNull();
      expect(screen.getByRole('button', { name: copy.rules.applyPermission })).not.toBeNull();
    },
  );

  it('localizes Dialog default labels, QuestionsPage empty-container note, and PublishPanel evidence region', () => {
    const es = studioCopy('es');
    const empty = createEmptySchema({
      schemaId: 'localized_probe',
      defaultLocale: 'es',
      locales: ['es'],
    });
    let noted: string | undefined;

    render(
      <StudioCopyContext.Provider value={es}>
        <Dialog
          trigger={<Button>Abrir</Button>}
          title="Título"
          description="Descripción"
          onConfirm={() => undefined}
        />
        <QuestionsPage
          document={empty}
          locale="es"
          selection={undefined}
          note={undefined}
          onSelect={() => undefined}
          onCommand={() => ({ accepted: true })}
          onInspectorChange={() => undefined}
          onOpenChecks={() => undefined}
          onNote={(next) => {
            noted = next;
          }}
        />
        <PublishPanel
          attempt={{ kind: 'not_ready', verification: { ready: false, gaps: [] } }}
          diff={undefined}
          evidenceRepairs={[
            {
              ruleId: 'r_demo',
              kind: 'validate',
              gap: { kind: 'no_evidence', path: '$.rules[0]', detail: 'missing' },
              assertions: [],
              repair: 'Add a case.',
              testCases: [],
            },
          ]}
        />
      </StudioCopyContext.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    expect(screen.getByRole('button', { name: es.dialog.confirm })).not.toBeNull();
    expect(screen.getByRole('button', { name: es.dialog.cancel })).not.toBeNull();
    expect(screen.getByRole('button', { name: es.dialog.close })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: es.dialog.close }));

    fireEvent.click(screen.getByRole('button', { name: es.tray.items.section.label }));
    expect(noted).toBe(es.editor.addQuestionBeforeContainer);

    expect(screen.getByRole('region', { name: es.publish.evidenceRepairs })).not.toBeNull();
  });
});
