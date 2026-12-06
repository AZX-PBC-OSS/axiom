import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  compilePreview,
  createAuthoringStore,
  createEmptySchema,
  exportMissingTranslations,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';

/**
 * The preview of a draft whose outstanding translation is a plural message.
 *
 * `compile-preview.ts` lets an author preview a multi-locale draft with translation gaps without
 * running the strict release compile. Copying borrowed text blindly into a single-locale document
 * under the requested locale would break ICU plural validation: a plural message's branches are
 * checked against the CLDR categories of the locale it is filed under, so borrowed text would
 * become a compile error naming an entry and a locale the author never wrote. Instead, the
 * preview builds a multi-locale fallback copy in closure scope: borrowed text stays under its
 * authored source locale, unwritten slots hold an internal placeholder inside closure scope, and
 * drafts whose every entry already declares the requested locale take the single-locale fast path.
 *
 * Both directions of the same fact are covered: a language with fewer plural categories than the
 * source (`zh` selects `other` alone, so an English `one` branch would be refused under `zh`) and
 * a language with more (`ar` selects all six, so an Arabic `zero` branch would be refused under
 * `en`). The remaining cases verify a text-only locale outside the CLDR plural registry, honest
 * source-locale errors when a borrowed plural is invalid in its own language, and the control
 * where the text exists in the previewed locale so both preview and strict compile accept it.
 */
function pluralRuleDocument(locales: readonly string[], message: string): AuthoringDocument {
  const store = createAuthoringStore(
    createEmptySchema({
      schemaId: 'preview_plural',
      defaultLocale: locales[0] ?? 'en',
      locales: [...locales],
    }),
  );
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_count', label: 'Count', primitive: 'integer', control: 'integer' },
  });
  store.dispatch({
    kind: 'addRule',
    rule: {
      ruleId: 'r_count',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_count',
      severity: 'block',
      expression: { mode: 'advanced', source: 'f_count > 0' },
      message,
      params: { n: 'f_count' },
    },
  });
  return store.getState().document;
}

/** Every locale the draft is complete in, so the only gap left is the one the case is about. */
function translateExcept(
  locales: readonly string[],
  message: string,
  missing: { readonly messageKey: string; readonly locale: string },
): AuthoringDocument {
  const store = createAuthoringStore({
    ...pluralRuleDocument(locales, message),
    locales: [...locales],
    defaultLocale: locales[0] ?? 'en',
  });
  const gaps = exportMissingTranslations(store.getState().document);
  const outstanding = gaps.filter(
    (gap) => !(gap.messageKey === missing.messageKey && gap.locale === missing.locale),
  );
  store.dispatch({
    kind: 'importTranslations',
    translations: outstanding.map((gap) => ({
      messageKey: gap.messageKey,
      locale: gap.locale,
      text: `${gap.locale}:${gap.sourceText}`,
    })),
  });
  const document = store.getState().document;
  expect(exportMissingTranslations(document).map((gap) => [gap.messageKey, gap.locale])).toEqual([
    [missing.messageKey, missing.locale],
  ]);
  return document;
}

describe('a preview of a draft whose only gap is a plural translation', () => {
  it('shows the form in a language that selects fewer plural categories than the source', () => {
    const document = translateExcept(
      ['en', 'zh'],
      '{n, plural, one {One item} other {Many items}}',
      { messageKey: 'rule.r_count', locale: 'zh' },
    );

    const preview = compilePreview(document, { locale: 'zh' });

    expect(preview.ok ? [] : preview.diagnostics.map((entry) => entry.code)).toEqual([]);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.translationGaps).toEqual([
      { messageKey: 'rule.r_count', locale: 'zh', path: '$.messages["rule.r_count"]' },
    ]);
  });

  it('shows the form in a language that selects more plural categories than the source', () => {
    const document = translateExcept(
      ['ar', 'en'],
      '{n, plural, zero {none} one {one} two {two} few {few} many {many} other {other}}',
      { messageKey: 'rule.r_count', locale: 'en' },
    );

    const preview = compilePreview(document, { locale: 'en' });

    expect(preview.ok ? [] : preview.diagnostics.map((entry) => entry.code)).toEqual([]);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.translationGaps).toEqual([
      { messageKey: 'rule.r_count', locale: 'en', path: '$.messages["rule.r_count"]' },
    ]);
  });

  it('shows the form in a text-only locale outside the CLDR plural registry when the plural is untranslated', () => {
    const document = translateExcept(
      ['en', 'tlh'],
      '{n, plural, one {One item} other {Many items}}',
      { messageKey: 'rule.r_count', locale: 'tlh' },
    );

    const preview = compilePreview(document, { locale: 'tlh' });

    expect(preview.ok ? [] : preview.diagnostics.map((entry) => entry.code)).toEqual([]);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.translationGaps).toEqual([
      { messageKey: 'rule.r_count', locale: 'tlh', path: '$.messages["rule.r_count"]' },
    ]);
  });

  it('still blames the written source locale when a borrowed plural is invalid in its own language', () => {
    const document = translateExcept(
      ['en', 'zh'],
      '{n, plural, zero {None} one {One} other {Many}}',
      { messageKey: 'rule.r_count', locale: 'zh' },
    );

    const preview = compilePreview(document, { locale: 'zh' });

    expect(preview.ok).toBe(false);
    if (preview.ok) return;
    expect(preview.diagnostics.map((entry) => entry.code)).toEqual(['MESSAGE_COMPILE_ERROR']);
    expect(preview.diagnostics[0]?.locale).toBe('en');
    expect(preview.diagnostics[0]?.path).toContain('.en.');
  });

  it('previews and builds once the text exists in the previewed locale', () => {
    const store = createAuthoringStore(
      pluralRuleDocument(['en', 'zh'], '{n, plural, one {One item} other {Many items}}'),
    );
    store.dispatch({
      kind: 'importTranslations',
      translations: exportMissingTranslations(store.getState().document).map((gap) => ({
        messageKey: gap.messageKey,
        locale: gap.locale,
        text:
          gap.messageKey === 'rule.r_count' && gap.locale === 'zh'
            ? '{n, plural, other {多个项目}}'
            : `${gap.locale}:${gap.sourceText}`,
      })),
    });
    const document = store.getState().document;
    expect(exportMissingTranslations(document)).toEqual([]);
    expect(compile(serializeDocument(document)).ok).toBe(true);
    for (const locale of ['en', 'zh']) {
      expect(compilePreview(document, { locale }).ok, locale).toBe(true);
    }
  });
});

/** A two-locale draft whose messages are all written in the default language. */
function englishOnly(): AuthoringDocument {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 'preview_messages', defaultLocale: 'en', locales: ['en', 'es'] }),
  );
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
  });
  store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_other', label: 'Other note', primitive: 'string', control: 'text' },
  });
  return store.getState().document;
}

/** The same draft with one field translated and the second still waiting for its Spanish text. */
function partiallyTranslated(): AuthoringDocument {
  const store = createAuthoringStore(englishOnly());
  const translated = store.dispatch({
    kind: 'importTranslations',
    translations: [{ messageKey: 'field.f_note', locale: 'es', text: 'Nota' }],
  });
  if (!translated.ok) throw new Error(translated.refusal.detail);
  return translated.state.document;
}

describe('a preview renders the messages the draft authored', () => {
  it('renders the requested translation, the authored fallback, and the key itself', () => {
    const document = partiallyTranslated();
    const preview = compilePreview(document, { locale: 'es' });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    expect(preview.translationGaps).toEqual([
      { messageKey: 'field.f_other', locale: 'es', path: '$.messages["field.f_other"]' },
    ]);
    // The translated key renders its own Spanish text; the untranslated one falls back to the
    // authored English text rather than the placeholder that satisfied the compile.
    expect(preview.formatMessage('field.f_note', 'es')).toBe('Nota');
    expect(preview.formatMessage('field.f_other', 'es')).toBe('Other note');
    // A key the draft does not declare is a state to paint, not a crash.
    expect(preview.formatMessage('field.not_a_key', 'es')).toBe('field.not_a_key');
    expect(preview.hasMessage('field.f_note')).toBe(true);
    expect(preview.hasMessage('field.not_a_key')).toBe(false);
    // The preview states the languages it paints: the requested one where the draft has text, the
    // authored fallback for the slots still waiting. A request naming one of them resolves to it,
    // and a request for a language the form holds no text in is answered by the default.
    expect(preview.resolveLocale('es')).toEqual({ ok: true, locale: 'es', match: 'exact' });
    expect(preview.resolveLocale('de')).toEqual({ ok: true, locale: 'es', match: 'default' });
  });

  it('announces the language it paints when the requested locale holds no text', () => {
    const preview = compilePreview(englishOnly(), { locale: 'es' });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    // Every word on the form is the authored English text, so the language the handle states is
    // the language it paints: a reader told the form is Spanish would voice English words with
    // Spanish phonetics and lay them out for a language nobody wrote.
    expect(preview.formatMessage('field.f_note', 'es')).toBe('Note');
    expect(preview.formatMessage('field.f_note')).toBe('Note');
    expect(preview.locales).toEqual(['en']);
    expect(preview.defaultLocale).toBe('en');
    expect(preview.resolveLocale('es')).toEqual({ ok: true, locale: 'en', match: 'single' });
    expect(preview.resolveLocale()).toEqual({ ok: true, locale: 'en', match: 'single' });
  });

  it('refuses an invalid message locale instead of silently selecting the preview locale', () => {
    const preview = compilePreview(partiallyTranslated(), { locale: 'es' });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    expect(preview.resolveLocale('not a locale')).toEqual({ ok: false, reason: 'invalid_tag' });
    expect(() => preview.formatMessage('field.f_note', 'not a locale')).toThrow(/invalid_tag/);
    // An unknown key is still a caller's message request, not a reason to skip locale validation.
    expect(() => preview.formatMessage('field.not_a_key', 'not a locale')).toThrow(/invalid_tag/);
  });

  it('uses the first authored locale when the requested and default locales have no text', () => {
    const document = partiallyTranslated();
    const preview = compilePreview(
      {
        ...document,
        locales: [...(document.locales ?? []), 'fr'],
        messages: { ...document.messages, 'field.f_other': { fr: 'Autre note' } },
      },
      { locale: 'es' },
    );
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    expect(preview.formatMessage('field.f_other', 'es')).toBe('Autre note');
    expect(preview.formatMessage('field.f_other')).toBe('Autre note');
  });

  it('judges a fallback plural by the CLDR rules of the locale it was written in', () => {
    const document = translateExcept(
      ['en', 'ja'],
      '{n, plural, one {One item} other {Many items}}',
      { messageKey: 'rule.r_count', locale: 'ja' },
    );
    const preview = compilePreview(document, { locale: 'ja' });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    // `ja` selects `other` alone, so rendering the borrowed English text under the requested
    // locale would answer `Many items` for one. Filing it under `en` keeps the branch the author
    // wrote beside the grammar it was written for.
    expect(preview.formatMessage('rule.r_count', 'ja', { n: 1 })).toBe('One item');
    expect(preview.formatMessage('rule.r_count', 'ja', { n: 2 })).toBe('Many items');
    expect(preview.formatMessage('rule.r_count', 'en', { n: 1 })).toBe('One item');
  });

  it('renders a declared message with no text in any locale as its own key', () => {
    const document: AuthoringDocument = {
      schemaId: 'preview_empty_message',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' },
      ],
      layout: [{ kind: 'field', fieldId: 'f_note' }],
      locales: ['en'],
      defaultLocale: 'en',
      messages: { 'field.f_note': {} },
    };
    expect(compile(serializeDocument(document)).ok).toBe(false);

    const preview = compilePreview(document);
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');
    expect(preview.hasMessage('field.f_note')).toBe(true);
    expect(preview.formatMessage('field.f_note', 'en')).toBe('field.f_note');
  });

  it('never renders the internal placeholder for any declared locale', () => {
    const document = partiallyTranslated();
    for (const locale of document.locales ?? []) {
      const preview = compilePreview(document, { locale });
      if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');
      for (const key of Object.keys(document.messages)) {
        expect(preview.formatMessage(key, locale), `${key} at ${locale}`).not.toBe('-');
      }
    }
  });

  it('renders the words a slot holds when a caller asks for another painted language', () => {
    // Two slots written in different languages, previewed in a language neither of them is written
    // in: the handle states both languages, and the fallback compiles each slot in exactly one of
    // them. A request naming the other must still render that slot's words rather than the
    // placeholder that satisfied the compile.
    const document: AuthoringDocument = {
      ...englishOnly(),
      locales: ['en', 'fr', 'pt', 'pt-BR'],
      messages: {
        'field.f_note': { pt: 'Nota', 'pt-BR': 'Nota brasileira' },
        'field.f_other': { 'pt-BR': 'Outra nota' },
      },
    };
    const preview = compilePreview(document, { locale: 'fr' });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    expect(preview.locales).toEqual(['pt', 'pt-BR']);
    expect(preview.resolveLocale('pt-BR')).toEqual({ ok: true, locale: 'pt-BR', match: 'exact' });
    expect(preview.formatMessage('field.f_note', 'pt-BR')).toBe('Nota');
    expect(preview.formatMessage('field.f_other', 'pt')).toBe('Outra nota');
    for (const locale of preview.locales ?? []) {
      for (const key of Object.keys(document.messages)) {
        expect(preview.formatMessage(key, locale), `${key} at ${locale}`).not.toBe('-');
      }
    }
  });
});

/**
 * A draft whose text sits outside the language it declares by default, as an imported translation
 * leaves it: nothing is written in Spanish, one slot in `en` and one in `fr`, and the caller states
 * which language the document claims as its default.
 */
function writtenOutsideDefault(defaultLocale: string): AuthoringDocument {
  return {
    ...englishOnly(),
    defaultLocale,
    locales: ['en', 'es', 'fr'],
    messages: { 'field.f_note': { en: 'Note' }, 'field.f_other': { fr: 'Autre note' } },
  };
}

describe('a preview asked for a language the draft holds no text in', () => {
  it('answers with the document’s own text locale', () => {
    const preview = compilePreview(writtenOutsideDefault('en'), { locale: 'es' });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    // Both languages are on screen, and the one the draft is written in answers the request for the
    // one nobody has written.
    expect(preview.locales).toEqual(['en', 'fr']);
    expect(preview.defaultLocale).toBe('en');
    expect(preview.resolveLocale('es')).toEqual({ ok: true, locale: 'en', match: 'default' });
    expect(preview.formatMessage('field.f_note', 'es')).toBe('Note');
    expect(preview.formatMessage('field.f_other', 'es')).toBe('Autre note');
  });

  it('answers with a locale the form paints when its default language holds no text', () => {
    const preview = compilePreview(writtenOutsideDefault('de'), { locale: 'es' });
    if (!preview.ok) throw new Error(preview.diagnostics[0]?.detail ?? 'the preview was refused');

    // A default outside the painted set would leave the catalogue with no default to answer with,
    // so the first painted locale answers and every request still resolves.
    expect(preview.locales).toEqual(['en', 'fr']);
    expect(preview.defaultLocale).toBe('en');
    expect(preview.resolveLocale('es')).toEqual({ ok: true, locale: 'en', match: 'default' });
    expect(preview.formatMessage('field.f_other', 'es')).toBe('Autre note');
  });
});
