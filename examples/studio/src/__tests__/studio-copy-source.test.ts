import { describe, expect, it } from 'vitest';
import { formCopy } from '@azx-pbc/axiom-web';
import type { ExpressionProblem } from '@azx-pbc/axiom-form-builder';
import { STUDIO_CHROME_LOCALES, studioCopy } from '../copy.js';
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
      expect(copy.preview.opaqueIntro).not.toBe('');
    }
  });

  it('carries the rule builder’s chrome in every locale it speaks', () => {
    // The builder renders these strings itself, so an English default in a translated page is the
    // package's word where the host's should be. Each locale states its own for the parts a
    // person reads while authoring a check.
    const en = studioCopy('en');
    for (const locale of ['es', 'pt', 'fr']) {
      const builder = studioCopy(locale).rules.builder;
      const english = en.rules.builder;
      expect(builder.messageHelp, `${locale} builder.messageHelp`).not.toBe(english.messageHelp);
      expect(builder.commit, `${locale} builder.commit`).not.toBe(english.commit);
      expect(builder.templates.check, `${locale} builder.templates.check`).not.toBe(
        english.templates.check,
      );
      expect(
        builder.descriptions['block-submission'],
        `${locale} builder.descriptions.block-submission`,
      ).not.toBe(english.descriptions['block-submission']);
      expect(builder.guidance.require, `${locale} builder.guidance.require`).not.toBe(
        english.guidance.require,
      );
      expect(
        studioCopy(locale).rules.restrictPermissionRequired,
        `${locale} rules.restrictPermissionRequired`,
      ).not.toBe(en.rules.restrictPermissionRequired);
    }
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
