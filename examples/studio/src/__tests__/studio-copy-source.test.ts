import { describe, expect, it } from 'vitest';
import { formCopy } from '@azx-pbc/axiom-web';
import type { ExpressionProblem } from '@azx-pbc/axiom-form-builder';
import { RULE_TEMPLATES } from '@azx-pbc/axiom-form-builder';
import { STUDIO_CHROME_LOCALES, documentNames, studioCopy } from '../copy.js';
import { TRAY_ITEMS } from '../editor/tray-items.js';
import { ALL_STUDIO_FIXTURES } from '../fixtures/index.js';

/**
 * The studio's rendered-form words are the reference renderer's.
 *
 * The preview paints the published renderer's rows, buffer refusals, collapse toggles and
 * boolean/list spellings, so those sentences belong to one catalogue: `@azx-pbc/axiom-web`'s
 * `formCopy`. The studio used to keep a second table for them, one sentence per locale, and a
 * sentence that drifts between the two is a bug a user reads. This gate compares the *objects*:
 * a reintroduced studio table fails here even if its English happens to match today.
 */
describe('the studio copy', () => {
  it('is the reference renderer catalogue for every locale it carries', () => {
    for (const locale of ['en', 'es', 'pt', 'fr']) {
      expect(studioCopy(locale).form, `${locale} reads its own form catalogue`).toBe(
        formCopy(locale),
      );
    }
    // A locale neither carries falls back to English in the same one place.
    expect(studioCopy('de').form).toBe(formCopy('de'));
  });

  it('states the shared sentences once, from that catalogue', () => {
    for (const locale of ['en', 'es', 'pt', 'fr']) {
      const studio = studioCopy(locale);
      const host = formCopy(locale);
      expect(studio.form.rowsEmpty()).toBe(host.rowsEmpty());
      expect(studio.form.addRow()).toBe(host.addRow());
      expect(studio.form.removeRow('Row 2')).toBe(host.removeRow('Row 2'));
      expect(studio.form.rowRemoved(2)).toBe(host.rowRemoved(2));
      expect(studio.form.rowAddFailed()).toBe(host.rowAddFailed());
      expect(studio.form.sectionToggle('Notes', false)).toBe(host.sectionToggle('Notes', false));
      expect(studio.form.buffer('buffer.integer.digits', undefined)).toBe(
        host.buffer('buffer.integer.digits', undefined),
      );
      expect(studio.form.display(true)).toBe(host.display(true));
    }
  });

  it('keeps its own words for the surfaces only the studio paints', () => {
    // A table announcement and a status line are this host's, not the renderer's.
    expect(studioCopy('en').preview.rowAdded(2, 3)).toContain('in the table');
    expect(studioCopy('en').preview.ready).toBe('Ready to fill in. Nothing is published yet.');
  });

  it('separates filling from publishing in every locale it carries', () => {
    for (const locale of ['en', 'es', 'pt', 'fr']) {
      const copy = studioCopy(locale);
      // The preview promise and the publish verdict share no words: one fills, one makes live.
      expect(copy.preview.ready).not.toBe(copy.publish.ready);
      expect(copy.publish.advanceEdition(3)).toContain('3');
      expect(copy.templates.empty).not.toBe('');
      expect(copy.templates.refusedDetail('quote-lines', 'CODE', '$/quote-lines')).toContain(
        'quote-lines',
      );
      expect(copy.preview.staleNotice).not.toBe('');
      expect(copy.preview.draftIncomplete(1, 1)).not.toBe('');
    }
  });

  it('carries every rule surface’s chrome in every locale it speaks', () => {
    // The package renders these strings itself, so an English default in a translated page is the
    // package's word where the host's should be. Each surface is stated completely, and the words
    // a person reads while authoring a check are the host's own.
    const en = studioCopy('en');
    const template = RULE_TEMPLATES.find((entry) => entry.id === 'check');
    if (template === undefined) throw new Error('the package declares no check template');
    for (const locale of ['es', 'pt', 'fr']) {
      const surfaces = studioCopy(locale).ruleSurfaces;
      const english = en.ruleSurfaces;
      expect(surfaces.builder.messageHelp, `${locale} builder.messageHelp`).not.toBe(
        english.builder.messageHelp,
      );
      expect(surfaces.builder.commit, `${locale} builder.commit`).not.toBe(english.builder.commit);
      expect(surfaces.builder.templateLabel(template), `${locale} builder.templateLabel`).not.toBe(
        english.builder.templateLabel(template),
      );
      expect(
        surfaces.builder.templateDescription(template),
        `${locale} builder.templateDescription`,
      ).not.toBe(english.builder.templateDescription(template));
      expect(surfaces.builder.conditionHelp.require, `${locale} builder.conditionHelp`).not.toBe(
        english.builder.conditionHelp.require,
      );
      expect(surfaces.condition.andMode, `${locale} condition.andMode`).not.toBe(
        english.condition.andMode,
      );
      expect(surfaces.validation.operators.equals, `${locale} validation.operators`).not.toBe(
        english.validation.operators.equals,
      );
      expect(surfaces.validation.addValue, `${locale} validation.addValue`).not.toBe(
        english.validation.addValue,
      );
      expect(surfaces.referencePicker.label, `${locale} referencePicker.label`).not.toBe(
        english.referencePicker.label,
      );
      expect(surfaces.list.empty, `${locale} list.empty`).not.toBe(english.list.empty);
      expect(surfaces.list.status['not-answered'], `${locale} list.status`).not.toBe(
        english.list.status['not-answered'],
      );
      expect(surfaces.list.kind.gate, `${locale} list.kind`).not.toBe(english.list.kind.gate);
      expect(
        surfaces.sentence.visibleWhen('Nombre', 'x'),
        `${locale} sentence.visibleWhen`,
      ).not.toBe(english.sentence.visibleWhen('Nombre', 'x'));
      // The two problem functions are what an author reads when a check is not ready; a fault
      // reaches them through a failed build rather than a fixture, so the catalogue is where a
      // language that never wrote them is caught.
      expect(
        surfaces.builder.problem({ code: 'missing-field', fieldId: 'f_gone' }),
        `${locale} builder.problem`,
      ).not.toBe(english.builder.problem({ code: 'missing-field', fieldId: 'f_gone' }));
      expect(
        surfaces.validation.problem({ code: 'missing-operand' }),
        `${locale} validation.problem`,
      ).not.toBe(english.validation.problem({ code: 'missing-operand' }));
      expect(
        studioCopy(locale).rules.restrictPermissionRequired,
        `${locale} rules.restrictPermissionRequired`,
      ).not.toBe(en.rules.restrictPermissionRequired);
    }
  });

  it('names every tray shape and table column in every locale it speaks', () => {
    const en = studioCopy('en');
    // A cognate is not an untranslated sentence: French says "Date" and Spanish says "Audio".
    // The words checked here are the ones each language spells differently, over the whole
    // vocabulary rather than one shape, so a locale that fell back to English is caught.
    const named = [
      'short_text',
      'long_text',
      'whole_number',
      'yes_no',
      'single_choice',
      'multiple_choice',
      'audio_recording',
      'list_text',
      'money',
      'table',
      'group',
    ] as const;
    for (const locale of ['es', 'pt', 'fr']) {
      const copy = studioCopy(locale);
      for (const item of TRAY_ITEMS) {
        expect(copy.tray.items[item.id].label, `${locale} tile ${item.id}`).not.toBe('');
        // A description is a sentence, so every one of them is spelled differently.
        expect(copy.tray.items[item.id].description, `${locale} tile ${item.id} help`).not.toBe(
          en.tray.items[item.id].description,
        );
      }
      for (const id of named) {
        expect(copy.tray.items[id].label, `${locale} tile ${id}`).not.toBe(en.tray.items[id].label);
      }
      expect(copy.editor.canvas.fieldTypes.shortText, `${locale} fieldTypes`).not.toBe(
        en.editor.canvas.fieldTypes.shortText,
      );
      expect(copy.editor.table.columnTypes.text, `${locale} columnTypes`).not.toBe(
        en.editor.table.columnTypes.text,
      );
      expect(copy.editor.canvas.structure, `${locale} canvas.structure`).not.toBe(
        en.editor.canvas.structure,
      );
    }
  });

  it('states a document’s generated names in the language it writes them in', () => {
    // A minted label has no locale parameter, so the store files it under the document's default
    // language; the words must therefore come from that language, not from the page's copy.
    const spanish = { defaultLocale: 'es' };
    expect(documentNames(spanish).question('short_text')).toBe('Texto corto');
    expect(documentNames(spanish).column(2)).toBe('Columna 2');
    expect(documentNames(spanish).copyOf('Nombre')).toBe('Nombre (copia)');
    expect(documentNames(spanish).alternative(2)).toBe('Alternativa 2');
    expect(documentNames(spanish).option(1)).toBe('Opción 1');
    expect(documentNames(spanish).page(1)).toBe('Página 1');
    expect(documentNames(spanish).section(1)).toBe('Sección 1');
    expect(documentNames({ defaultLocale: 'en' }).question('short_text')).toBe('Short text');
    // A document whose language the chrome does not carry states them in English, the same
    // boundary the chrome catalogue states for a page.
    expect(documentNames({ defaultLocale: 'de' }).column(1)).toBe('Column 1');
    expect(documentNames({}).question('money')).toBe('Money');
  });

  it('uses the sole catalogue locale for generated names when no default is declared', () => {
    // MODEL-1.1.6 permits a single-locale catalogue with neither locales nor defaultLocale.
    const spanish = { messages: { 'field.name': { es: 'Nombre' } } } as const;
    expect(documentNames(spanish).question('short_text')).toBe('Texto corto');
    expect(documentNames(spanish).option(1)).toBe('Opción 1');
    expect(documentNames(spanish).column(1)).toBe('Columna 1');
  });

  it('carries a chrome language for every language a committed fixture declares', () => {
    const declared = new Set<string>();
    for (const fixture of ALL_STUDIO_FIXTURES) {
      const tag = fixture.document.locales ?? [fixture.document.defaultLocale ?? 'en'];
      for (const locale of tag) declared.add(locale.split('-')[0] ?? locale);
    }
    // A fixture in a language the chrome does not speak would render the preview in that
    // language inside an English page. The parity gate states the set; the fixtures and the set
    // have to agree.
    expect([...declared].sort()).toEqual([...STUDIO_CHROME_LOCALES].sort());
  });

  it('localizes dialog, editor, rail, rules and publish chrome across all supported locales', () => {
    const en = studioCopy('en');
    for (const locale of ['es', 'pt', 'fr']) {
      const copy = studioCopy(locale);
      expect(copy.dialog.close, `${locale} dialog.close`).not.toBe(en.dialog.close);
      expect(copy.editor.addStructure, `${locale} editor.addStructure`).not.toBe(
        en.editor.addStructure,
      );
      expect(
        copy.editor.addQuestionBeforeContainer,
        `${locale} editor.addQuestionBeforeContainer`,
      ).not.toBe(en.editor.addQuestionBeforeContainer);
      expect(copy.editor.emptyCanvasTitle, `${locale} editor.emptyCanvasTitle`).not.toBe(
        en.editor.emptyCanvasTitle,
      );
      expect(
        copy.editor.emptyCanvasDescription,
        `${locale} editor.emptyCanvasDescription`,
      ).not.toBe(en.editor.emptyCanvasDescription);
      expect(copy.editor.trayTitle, `${locale} editor.trayTitle`).not.toBe(en.editor.trayTitle);
      expect(copy.rail.selectedQuestion, `${locale} rail.selectedQuestion`).not.toBe(
        en.rail.selectedQuestion,
      );
      expect(copy.rail.closeDetails, `${locale} rail.closeDetails`).not.toBe(en.rail.closeDetails);
      expect(copy.rail.questionDetails, `${locale} rail.questionDetails`).not.toBe(
        en.rail.questionDetails,
      );
      expect(copy.rail.choiceOrder, `${locale} rail.choiceOrder`).not.toBe(en.rail.choiceOrder);
      expect(copy.rules.restrictPageHeading, `${locale} rules.restrictPageHeading`).not.toBe(
        en.rules.restrictPageHeading,
      );
      expect(copy.rules.applyPermission, `${locale} rules.applyPermission`).not.toBe(
        en.rules.applyPermission,
      );
      expect(copy.publish.evidenceRepairs, `${locale} publish.evidenceRepairs`).not.toBe(
        en.publish.evidenceRepairs,
      );
      expect(copy.changes.fallbackQuestion, `${locale} changes.fallbackQuestion`).not.toBe(
        en.changes.fallbackQuestion,
      );
    }
  });

  it('states the sentences it mints into a draft in every language it speaks', () => {
    // A sentence the editor writes into the document is content, not chrome, so an English
    // sentence under a Spanish tag is the copy defect this catalogue exists to prevent.
    const en = studioCopy('en');
    const problems: readonly ExpressionProblem[] = [
      { code: 'missing-field', fieldId: 'f_gone' },
      { code: 'missing-operand' },
      { code: 'empty-list' },
    ];
    for (const locale of ['es', 'pt', 'fr']) {
      const copy = studioCopy(locale);
      for (const member of ['required', 'minLength', 'maxLength', 'minimum', 'maximum'] as const) {
        expect(copy.generatedMessages[member], `${locale} generatedMessages.${member}`).not.toBe(
          en.generatedMessages[member],
        );
      }
      for (const note of ['choiceRemovalRefused', 'unsupportedBound', 'columnsReadOnly'] as const) {
        expect(copy.inspectorNotes[note], `${locale} inspectorNotes.${note}`).not.toBe(
          en.inspectorNotes[note],
        );
      }
      for (const problem of problems) {
        expect(
          copy.inspectorNotes.validationProblem(problem),
          `${locale} validationProblem.${problem.code}`,
        ).not.toBe(en.inspectorNotes.validationProblem(problem));
      }
    }
  });
});
