import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { MessageLocaleReason, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import {
  AUTHORING_REFUSAL_REPAIRS,
  compilePreview,
  createAuthoringStore,
  createEmptySchema,
  exportMissingTranslations,
  importTranslations,
  isTranslationGapDiagnostic,
  partitionDiagnostics,
  serializeDocument,
  translationGaps,
} from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, DiagnosticPartition } from '@azx-pbc/axiom-builder';
import { FOUR_LOCALES, commitTranslations, emptyFourLocale } from './fixtures.js';

/**
 * Locale safety, red then green.
 *
 * A document declares the locales it is complete in. Adding a field writes the label in the
 * default locale and nothing else, so the other locales are genuinely absent — not an English
 * copy filed under `es`. The strict compile refuses that state, the gap list names it, and the
 * preview renders anyway from a single-locale copy. Once the translations are committed the
 * compile passes with no flag, and no other step had to change.
 */

function measureStoreWithGaps() {
  const store = createAuthoringStore(emptyFourLocale());
  const outcome = store.dispatch({
    kind: 'addField',
    field: { fieldId: 'f_measure', label: 'Measure', primitive: 'decimal', control: 'decimal' },
  });
  if (!outcome.ok) throw new Error(outcome.refusal.detail);
  return store;
}

/** One catalogue entry's locale keys, read from the serialized document. */
function serializedTruth(store: { getState(): { document: AuthoringDocument } }): string {
  return serializeDocument(store.getState().document);
}

describe('a field added to a four-locale document', () => {
  it('writes the default locale only, and the others are absent from the JSON', () => {
    const store = measureStoreWithGaps();

    expect(store.getState().document.messages['field.f_measure']).toEqual({ en: 'Measure' });
    const parsed: unknown = JSON.parse(serializedTruth(store));
    expect(parsed).toMatchObject({
      messages: { 'field.f_measure': { en: 'Measure' } },
      locales: [...FOUR_LOCALES],
      defaultLocale: 'en',
    });
    expect(
      Object.keys((store.getState().document.messages['field.f_measure'] ?? {}) as object),
    ).toEqual(['en']);
  });

  it('lists every missing locale as a gap, with the source text to translate', () => {
    const store = measureStoreWithGaps();

    expect(translationGaps(store.getState().document)).toEqual([
      { messageKey: 'field.f_measure', locale: 'es', path: '$.messages["field.f_measure"]' },
      { messageKey: 'field.f_measure', locale: 'pt', path: '$.messages["field.f_measure"]' },
      { messageKey: 'field.f_measure', locale: 'fr', path: '$.messages["field.f_measure"]' },
    ]);
    expect(exportMissingTranslations(store.getState().document)).toEqual([
      { messageKey: 'field.f_measure', locale: 'es', sourceText: 'Measure', sourceLocale: 'en' },
      { messageKey: 'field.f_measure', locale: 'pt', sourceText: 'Measure', sourceLocale: 'en' },
      { messageKey: 'field.f_measure', locale: 'fr', sourceText: 'Measure', sourceLocale: 'en' },
    ]);
  });

  it('refuses the strict compile, naming the locale and the key', () => {
    const store = measureStoreWithGaps();

    const result = compile(serializeDocument(store.getState().document));

    expect(result.ok).toBe(false);
    const diagnostics = result.ok ? [] : result.diagnostics;
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['MESSAGE_LOCALE']);
    expect(diagnostics[0]?.messageKey).toBe('field.f_measure');
    expect(diagnostics[0]?.detail).toContain('`es`');
  });

  it('previews the draft with nothing translated, and still names the three gaps', () => {
    const store = measureStoreWithGaps();

    const preview = compilePreview(store.getState().document);

    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.translationGaps.map((gap) => gap.locale)).toEqual(['es', 'pt', 'fr']);
    expect(preview.state.fields.map((field) => field.fieldId)).toEqual(['f_measure']);
  });

  it('compiles with no flag once the translations are committed', () => {
    const store = measureStoreWithGaps();

    commitTranslations(store);

    expect(store.getState().diagnostics).toEqual([]);
    const result = compile(serializeDocument(store.getState().document));
    expect(result.ok).toBe(true);
    expect(store.getState().document.messages['field.f_measure']).toMatchObject({
      en: 'Measure',
      es: 'es:Measure',
      pt: 'pt:Measure',
      fr: 'fr:Measure',
    });
  });

  it('commits a batch of translations as one undo step', () => {
    const store = measureStoreWithGaps();
    const before = store.getState();

    const imported = importTranslations(store.getState().document, [
      { messageKey: 'field.f_measure', locale: 'es', text: 'Medida' },
      { messageKey: 'field.f_measure', locale: 'pt', text: 'Medida' },
      { messageKey: 'field.f_measure', locale: 'fr', text: 'Mesure' },
    ]);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    store.dispatch({
      kind: 'importTranslations',
      translations: [
        { messageKey: 'field.f_measure', locale: 'es', text: 'Medida' },
        { messageKey: 'field.f_measure', locale: 'pt', text: 'Medida' },
        { messageKey: 'field.f_measure', locale: 'fr', text: 'Mesure' },
      ],
    });

    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.getState().document).toBe(before.document);
    expect(store.getState().diagnostics).toBe(before.diagnostics);
  });
});

describe('the locale a text may be written in', () => {
  it.each([
    ['a language the document does not declare', 'de'],
    ['a regional tag of one it does declare', 'en-US'],
  ])('refuses %s on both write doors, and commits nothing', (_label, locale) => {
    const store = measureStoreWithGaps();
    const before = store.getState();

    const edited = store.dispatch({
      kind: 'setMessageText',
      messageKey: 'field.f_measure',
      locale,
      text: 'Measure',
    });
    const imported = store.dispatch({
      kind: 'importTranslations',
      translations: [{ messageKey: 'field.f_measure', locale, text: 'Measure' }],
    });

    // One rule, one repair: the single edit and the translator's batch refuse the same tag.
    expect(edited.ok ? undefined : edited.refusal).toMatchObject({
      code: 'UNDECLARED_LOCALE',
      path: '$.locales',
      detail: expect.stringContaining(`\`${locale}\``),
    });
    expect(imported.ok ? undefined : imported.refusal).toMatchObject({
      code: 'UNDECLARED_LOCALE',
      path: `$.messages["field.f_measure"][${JSON.stringify(locale)}]`,
    });
    expect(store.getState()).toBe(before);
    // No entry no locale owns reached the catalogue, so the draft did not gain a `MESSAGE_LOCALE`
    // defect the author never typed: the state, and its verdict, are the objects they were.
    expect(store.getState().document.messages['field.f_measure']).toEqual({ en: 'Measure' });
    expect(store.getState().diagnostics).toBe(before.diagnostics);
  });

  it('writes the locale a document with no declared set already states, and no other', () => {
    // A single-locale draft states its one locale entry by entry: the union of the catalogue's
    // locale keys is the set, so `en` is owned and a second language is not.
    const document: AuthoringDocument = {
      schemaId: 'single_locale',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' },
      ],
      layout: [{ kind: 'field', fieldId: 'f_note' }],
      messages: { 'field.f_note': { en: 'Note' } },
    };
    const store = createAuthoringStore(document);

    expect(
      store.dispatch({
        kind: 'setMessageText',
        messageKey: 'field.f_note',
        locale: 'en',
        text: 'A note',
      }),
    ).toMatchObject({ ok: true });
    expect(
      store.dispatch({
        kind: 'setMessageText',
        messageKey: 'field.f_note',
        locale: 'fr',
        text: 'Une note',
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'UNDECLARED_LOCALE' } });
  });
});

describe('a locale tag the author mistyped', () => {
  // A language name, or a tag the catalogue would never match, earns a parse refusal that states
  // the spelling the author has to write, never one that says to retry or reload the page.
  it.each(['Spanish', 'Español', 'ES'])('refuses %s with an actionable repair', (mistyped) => {
    const store = createAuthoringStore(emptyFourLocale());
    const before = store.getState();

    const outcome = store.dispatch({
      kind: 'setLocales',
      locales: ['en', mistyped],
      defaultLocale: 'en',
    });

    expect(outcome.ok ? undefined : outcome.refusal).toMatchObject({
      code: 'INVALID_LOCALE',
      path: '#.locales[1]',
    });
    if (outcome.ok) return;
    expect(outcome.refusal.detail).toContain(mistyped);
    expect(outcome.refusal.repair).toBe(AUTHORING_REFUSAL_REPAIRS.INVALID_LOCALE);
    expect(outcome.refusal.repair).toContain('locale tag');
    expect(store.getState()).toBe(before);
  });
});

describe('the locale a preview shows', () => {
  /**
   * A bilingual document whose English text cannot compile and whose Arabic text can.
   *
   * `zero` is a CLDR plural category for Arabic and not for English, so the compiler refuses it
   * in an `en` entry. The preview builds its single-locale copy from the locale it selected, so
   * the two requests are observably different: `ar` compiles, `en` does not. That is the proof
   * that `pt-PT` against a catalogue carrying `pt` renders the `pt` entry — the text chosen is the
   * selected catalogue key's, not the default's.
   */
  function bilingualCountDocument(): AuthoringDocument {
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'count_form', defaultLocale: 'en', locales: ['en', 'ar'] }),
    );
    store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_count', label: 'Count', primitive: 'integer', control: 'integer' },
    });
    store.dispatch({
      kind: 'addRule',
      rule: {
        ruleId: 'r_min',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_count',
        expression: { mode: 'advanced', source: 'f_count >= 0' },
        severity: 'block',
        message: '{count, plural, zero {none} one {#} other {#}}',
        params: { count: 'f_count' },
      },
    });
    store.dispatch({
      kind: 'importTranslations',
      translations: [
        { messageKey: 'field.f_count', locale: 'ar', text: 'العدد' },
        {
          messageKey: 'rule.r_min',
          locale: 'ar',
          text: '{count, plural, zero {لا شيء} one {واحد} other {#}}',
        },
      ],
    });
    return store.getState().document;
  }

  it('renders the selected locale, not the default one', () => {
    const document = bilingualCountDocument();

    const arabic = compilePreview(document, { locale: 'ar-EG' });
    const english = compilePreview(document, { locale: 'en-GB' });

    expect(arabic.ok).toBe(true);
    expect(english.ok).toBe(false);
    expect(english.ok ? [] : english.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'MESSAGE_COMPILE_ERROR',
    ]);
  });

  it('refuses a tag the document does not carry when the request is strict', () => {
    const document = bilingualCountDocument();

    const refused = compilePreview(document, { locale: 'de-DE', strict: true });

    expect(refused.ok).toBe(false);
    expect(refused.ok ? [] : refused.diagnostics).toEqual([
      {
        code: 'MESSAGE_LOCALE',
        path: '$.locales',
        locale: 'de-DE',
        detail:
          "the document declares no catalogue entry for `de-DE`, and a strict preview refuses to show another language's text",
      },
    ]);
  });

  it('uses the default for an omitted request even when strict', () => {
    const preview = compilePreview(measureStoreWithGaps().getState().document, { strict: true });

    expect(preview.ok).toBe(true);
  });

  it('falls back to the declared default when the request is not strict', () => {
    const document = bilingualCountDocument();

    const preview = compilePreview(document, { locale: 'de-DE' });

    // The default is `en`, whose plural is refused by the compile: the fallback happened and the
    // document's own defect is what the author is told about.
    expect(preview.ok).toBe(false);
    expect(preview.ok ? [] : preview.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'MESSAGE_COMPILE_ERROR',
    ]);
  });
});

describe('structural diagnostic partitioning via localeReason', () => {
  const ALL_LOCALE_REASONS: readonly (readonly [MessageLocaleReason, boolean])[] = [
    ['missing_translation', true],
    ['undeclared_locale', false],
    ['undeclared_multi_locale', false],
    ['default_not_declared', false],
    ['invalid_tag', false],
    ['non_canonical_tag', false],
    ['carried_locale_mismatch', false],
  ];

  it.each(ALL_LOCALE_REASONS)(
    'isTranslationGapDiagnostic classifies MESSAGE_LOCALE with localeReason %j as %s regardless of prose',
    (localeReason, expected) => {
      // Adversarial detail text: non-missing reasons mimic missing-translation prose and vice versa
      // so any English-string heuristic would fail.
      const diagnostic: SchemaDiagnostic = {
        code: 'MESSAGE_LOCALE',
        localeReason,
        path: '$.messages["field.f_a"]',
        messageKey: 'field.f_a',
        detail:
          localeReason === 'missing_translation'
            ? 'arbitrary non-English or opaque diagnostic text'
            : 'message `field.f_a` has no `es` entry',
      };
      expect(isTranslationGapDiagnostic(diagnostic)).toBe(expected);
    },
  );

  it('treats MESSAGE_LOCALE without localeReason and non-MESSAGE_LOCALE codes as structural', () => {
    const noReason: SchemaDiagnostic = {
      code: 'MESSAGE_LOCALE',
      path: '$.locales',
      detail: 'message `field.f_a` has no `es` entry',
    };
    const otherCode: SchemaDiagnostic = {
      code: 'UNRESOLVED_MESSAGE_KEY',
      path: '$.fields[0].labelKey',
      detail: 'message key `missing` is not declared',
    };
    expect(isTranslationGapDiagnostic(noReason)).toBe(false);
    expect(isTranslationGapDiagnostic(otherCode)).toBe(false);
  });

  it('partitions diagnostics in a single O(D) pass preserving order and matching live compiler diagnostics', () => {
    const store = measureStoreWithGaps();
    const draft = store.getState().document;
    // Introduce a structural locale defect (undeclared `ja`) alongside genuine missing translations
    // (`es`, `pt`, `fr`) and an unresolved title key.
    const mixed: AuthoringDocument = {
      ...draft,
      titleKey: 'form.missing_title',
      messages: {
        ...draft.messages,
        'field.f_measure': { ...draft.messages['field.f_measure'], ja: '測定' },
      },
    };
    const compiled = compile(serializeDocument(mixed));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;

    const partition: DiagnosticPartition = partitionDiagnostics(compiled.diagnostics);
    expect(partition.translationGaps.length).toBeGreaterThan(0);
    expect(
      partition.translationGaps.every(
        (entry) => entry.code === 'MESSAGE_LOCALE' && entry.localeReason === 'missing_translation',
      ),
    ).toBe(true);
    expect(partition.structural).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'MESSAGE_LOCALE',
          localeReason: 'undeclared_locale',
          locale: 'ja',
        }),
        expect.objectContaining({
          code: 'UNRESOLVED_MESSAGE_KEY',
          path: '$.titleKey',
        }),
      ]),
    );
    expect(partition.structural.length + partition.translationGaps.length).toBe(
      compiled.diagnostics.length,
    );
  });
});
