import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPOSITORY_ROOT, moduleGraphOf } from '../tools/verify-package-size.js';

/**
 * The module closure of the React copy doors, read from the built `dist`.
 *
 * A host that states one language imports `@azx-pbc/axiom-react/copy/<locale>`; Metro on Hermes
 * instantiates every module that door reaches, so a sibling language arriving in the graph is the
 * other eight languages of dead weight on a device. The aggregate door still reaches all nine
 * because it answers for a tag, and the mechanics door reaches none because it is locale-free.
 * These are device-cost contracts measured on the emitted modules, not source-shape checks.
 */

const REACT_PACKAGE = path.join('packages', 'react');

const COPY_LOCALES = ['en', 'es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const;

/** The package-relative entries `moduleGraphOf` reads from the built package. */
const AGGREGATE_ENTRY = 'dist/copy.js';
const MECHANICS_ENTRY = 'dist/copy/mechanics.js';

function doorEntry(locale: (typeof COPY_LOCALES)[number]): string {
  return `dist/copy/${locale}.js`;
}

function localeTable(locale: (typeof COPY_LOCALES)[number]): string {
  return `packages/react/dist/shared-copy/${locale}.js`;
}

/** Each built entry's closure, walked once per entry across the cases below. */
const CLOSURES = new Map<string, Promise<readonly string[]>>();

/** The repository-relative modules one built entry reaches, sorted. */
function closureOf(entry: string): Promise<readonly string[]> {
  const cached = CLOSURES.get(entry);
  if (cached !== undefined) return cached;
  const pending = moduleGraphOf(REPOSITORY_ROOT, REACT_PACKAGE, entry).then((modules) =>
    modules.map((file) => path.relative(REPOSITORY_ROOT, file)),
  );
  CLOSURES.set(entry, pending);
  return pending;
}

/** The per-locale sentence tables a closure reaches. */
function localeModulesIn(modules: readonly string[]): readonly string[] {
  return modules.filter((module) => COPY_LOCALES.some((locale) => module === localeTable(locale)));
}

describe('a single-locale copy door', () => {
  it.each(COPY_LOCALES)('%s reaches its own language and no sibling', async (locale) => {
    const modules = await closureOf(doorEntry(locale));

    expect(modules, `${locale} reaches its own door`).toContain(
      `packages/react/dist/copy/${locale}.js`,
    );
    expect(modules, `${locale} reaches its own table`).toContain(localeTable(locale));
    expect(localeModulesIn(modules), `${locale} reaches another language`).toEqual([
      localeTable(locale),
    ]);
  });

  it.each(COPY_LOCALES)('%s does not reach the nine-locale aggregate', async (locale) => {
    const modules = await closureOf(doorEntry(locale));
    expect(modules).not.toContain('packages/react/dist/copy.js');
  });

  it('reaches the plural mechanics its own sentences compose', async () => {
    const modules = await closureOf(doorEntry('de'));
    expect(modules).toContain('packages/react/dist/shared-copy/plural.js');
    expect(modules).toContain('packages/react/dist/shared-copy/media-constraint-core.js');
    expect(modules).toContain('packages/react/dist/shared-copy/signature-core.js');
  });
});

describe('the locale mechanics door', () => {
  it('carries the locale-free helpers and no sentence table', async () => {
    const modules = await closureOf(MECHANICS_ENTRY);

    expect(modules).toContain('packages/react/dist/copy/mechanics.js');
    expect(modules).toContain('packages/react/dist/shared-copy/locales.js');
    expect(modules).toContain('packages/react/dist/shared-copy/plural.js');
    expect(localeModulesIn(modules), 'mechanics reaches a language table').toEqual([]);
    // The aggregate door is the union of the nine; reaching it would carry all nine with the
    // helpers a single-locale host imports to avoid exactly that.
    expect(modules).not.toContain('packages/react/dist/copy.js');
  });
});

describe('the aggregate copy door', () => {
  it('reaches every language exactly once', async () => {
    const modules = await closureOf(AGGREGATE_ENTRY);

    expect(modules).toContain('packages/react/dist/copy.js');
    expect(localeModulesIn(modules).toSorted(), 'every language table').toEqual(
      COPY_LOCALES.map(localeTable).toSorted(),
    );
  });
});
