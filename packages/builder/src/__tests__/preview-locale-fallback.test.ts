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
