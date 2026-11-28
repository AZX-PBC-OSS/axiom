import { describe, expect, it } from 'vitest';
import { serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import { ALL_STUDIO_FIXTURES } from '../index.js';
import { STUDIO_TABLES } from '../tables.js';

/**
 * The fixtures are the studio's first document, so they must be true before anything else runs.
 *
 * A locale a fixture declares is a promise that a strict build will find text for every key in
 * it. The defects below are the ways that promise is broken: a declared locale with no entry, an
 * entry with a blank value, and the placeholder a translator-shaped stub leaves behind
 * (`${locale}: ` + the source text), which is not a translation and hides a missing one.
 */

type DefectReason = 'missing' | 'empty' | 'placeholder' | 'undeclared';

interface Defect {
  readonly fixture: string;
  readonly messageKey: string;
  readonly locale: string;
  readonly reason: DefectReason;
}

/** The locales a document declares, or the ones its catalogue already states when it declares none. */
function declaredLocales(document: AuthoringDocument): readonly string[] {
  if (document.locales !== undefined && document.locales.length > 0) return document.locales;
  const union = new Set<string>();
  for (const entry of Object.values(document.messages)) {
    for (const locale of Object.keys(entry)) union.add(locale);
  }
  return [...union];
}

/** The placeholder a fabricated translator writes: a tag followed by the English source. */
const PLACEHOLDER = /^[a-z]{2}: /u;

/** Every way one document's catalogue breaks the locale promise it declares. */
function localeDefects(fixture: string, document: AuthoringDocument): readonly Defect[] {
  const declared = declaredLocales(document);
  const declaredSet = new Set(declared);
  const defects: Defect[] = [];
  for (const [messageKey, entry] of Object.entries(document.messages)) {
    for (const locale of declared) {
      if (!Object.hasOwn(entry, locale)) {
        defects.push({ fixture, messageKey, locale, reason: 'missing' });
        continue;
      }
      const value = entry[locale] ?? '';
      if (value.trim() === '') {
        defects.push({ fixture, messageKey, locale, reason: 'empty' });
        continue;
      }
      if (PLACEHOLDER.test(value)) {
        defects.push({ fixture, messageKey, locale, reason: 'placeholder' });
      }
    }
    for (const locale of Object.keys(entry)) {
      if (!declaredSet.has(locale)) {
        defects.push({ fixture, messageKey, locale, reason: 'undeclared' });
      }
    }
  }
  return defects;
}

/** The compiled declarations of the tables one fixture pins, the way a build supplies them. */
function declarationsFor(document: AuthoringDocument): readonly CompiledDatasetDeclaration[] {
  const pinned = new Set((document.datasets ?? []).map((reference) => reference.tableId));
  return STUDIO_TABLES.filter((store) => pinned.has(store.getState().document.tableId)).map(
    (store) => {
      const table = store.getState().document;
      const compiled = compileDataset({ format: 'json', text: serializeDocument(table) });
      if (!compiled.ok) {
        throw new Error(
          `table \`${table.tableId}\` did not compile: ${JSON.stringify(compiled.diagnostics)}`,
        );
      }
      return compiled.dataset.declaration;
    },
  );
}

describe('the studio fixtures', () => {
  it.each(ALL_STUDIO_FIXTURES)(
    '$id declares every locale it carries, with real text',
    (fixture) => {
      expect(localeDefects(fixture.id, fixture.document)).toEqual([]);
    },
  );

  it('reports a missing entry, a blank value and a prefixed placeholder', () => {
    const planted: AuthoringDocument = {
      schemaId: 'planted',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en', 'es', 'pt'],
      defaultLocale: 'en',
      fields: [],
      layout: [],
      messages: {
        'field.missing': { en: 'English' },
        'field.blank': { en: 'English', es: '   ', pt: 'Português' },
        'field.fake': { en: 'English', es: 'es: English', pt: 'Português' },
      },
    };

    expect(localeDefects('planted', planted)).toEqual([
      { fixture: 'planted', messageKey: 'field.missing', locale: 'es', reason: 'missing' },
      { fixture: 'planted', messageKey: 'field.missing', locale: 'pt', reason: 'missing' },
      { fixture: 'planted', messageKey: 'field.blank', locale: 'es', reason: 'empty' },
      { fixture: 'planted', messageKey: 'field.fake', locale: 'es', reason: 'placeholder' },
    ]);
  });

  it.each(ALL_STUDIO_FIXTURES)(
    '$id compiles strictly through compile() with its tables and no translator',
    (fixture) => {
      const declarations = declarationsFor(fixture.document);
      const result = compile(
        serializeDocument(fixture.document),
        declarations.length === 0 ? {} : { datasets: declarations },
      );
      expect(
        result.ok
          ? []
          : result.diagnostics.map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`),
      ).toEqual([]);
    },
  );
});
