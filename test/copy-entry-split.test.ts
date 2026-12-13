import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { COPY_LOCALES } from '@azx-pbc/axiom-react/copy/mechanics';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'tsdown';
import {
  REPOSITORY_ROOT,
  importSpecifiersOf,
  moduleGraphOf,
} from '../tools/verify-package-size.js';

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

/**
 * The React Native copy doors, read the same way.
 *
 * A device host that already knows its language imports `@azx-pbc/axiom-native/copy/<locale>`,
 * and Metro instantiates every module that door reaches. The aggregate exists for a host that
 * resolves its language at runtime; a single-locale door that reached it would carry the other
 * eight languages on the device, which is the cost this door exists to avoid.
 */
const NATIVE_PACKAGE = path.join('packages', 'native');

function nativeDoorEntry(locale: (typeof COPY_LOCALES)[number]): string {
  return `dist/copy/${locale}.js`;
}

function nativeLocaleModule(locale: (typeof COPY_LOCALES)[number]): string {
  return `packages/native/dist/copy/${locale}.js`;
}

const NATIVE_CLOSURES = new Map<string, Promise<readonly string[]>>();

/** The repository-relative modules one built native entry reaches, sorted. */
function nativeClosureOf(entry: string): Promise<readonly string[]> {
  const cached = NATIVE_CLOSURES.get(entry);
  if (cached !== undefined) return cached;
  const pending = moduleGraphOf(REPOSITORY_ROOT, NATIVE_PACKAGE, entry).then((modules) =>
    modules.map((file) => path.relative(REPOSITORY_ROOT, file)),
  );
  NATIVE_CLOSURES.set(entry, pending);
  return pending;
}

/** The native per-locale modules a closure reaches. */
function nativeLocaleModulesIn(modules: readonly string[]): readonly string[] {
  return modules.filter((module) =>
    COPY_LOCALES.some((locale) => module === nativeLocaleModule(locale)),
  );
}

describe('a single-locale native copy door', () => {
  it.each(COPY_LOCALES)('%s reaches its own language and no sibling', async (locale) => {
    const modules = await nativeClosureOf(nativeDoorEntry(locale));

    expect(modules, `${locale} reaches its own door`).toContain(nativeLocaleModule(locale));
    expect(modules, `${locale} shared sentences`).toContain(localeTable(locale));
    expect(nativeLocaleModulesIn(modules), `${locale} reaches another language`).toEqual([
      nativeLocaleModule(locale),
    ]);
    expect(localeModulesIn(modules), `${locale} reaches another language table`).toEqual([
      localeTable(locale),
    ]);
  });

  it.each(COPY_LOCALES)('%s reaches neither aggregate door', async (locale) => {
    const modules = await nativeClosureOf(nativeDoorEntry(locale));
    expect(modules).not.toContain('packages/native/dist/copy.js');
    expect(modules).not.toContain('packages/react/dist/copy.js');
  });

  it('carries the one catalogue engine and the locale-free mechanics', async () => {
    const modules = await nativeClosureOf(nativeDoorEntry('de'));
    expect(modules).toContain('packages/native/dist/copy/core.js');
    expect(modules).toContain('packages/native/dist/copy/display.js');
    expect(modules).toContain('packages/native/dist/copy/media.js');
    expect(modules).toContain('packages/react/dist/copy/mechanics.js');
    // The renderer's own context and catalogue dispatcher are the aggregate's, not a door's.
    expect(modules).not.toContain('packages/native/dist/copy/context.js');
    expect(modules).not.toContain('packages/native/dist/copy/catalogue.js');
  });
});

describe('the aggregate native copy door', () => {
  it('reaches every language exactly once', async () => {
    const modules = await nativeClosureOf('dist/copy.js');

    expect(modules).toContain('packages/native/dist/copy.js');
    expect(nativeLocaleModulesIn(modules).toSorted(), 'every native language module').toEqual(
      COPY_LOCALES.map(nativeLocaleModule).toSorted(),
    );
    expect(localeModulesIn(modules).toSorted(), 'every language table').toEqual(
      COPY_LOCALES.map(localeTable).toSorted(),
    );
  });
});

/**
 * The renderer's root, which the Native documentation describes as a nine-locale bundle.
 *
 * The root's `useHostCopy` auto-localizes an omitted provider from `LocaleContext`, so it reads
 * the dispatcher and reaches every language. That is the documented closure, not a defect: the
 * one-language promise belongs to the per-locale copy door, and a change here is a change to the
 * published statement beside it.
 */
describe('the native renderer root', () => {
  it('reaches the nine-locale aggregate its closure note states', async () => {
    const modules = await nativeClosureOf('dist/index.js');

    expect(modules).toContain('packages/native/dist/copy.js');
    expect(nativeLocaleModulesIn(modules).toSorted(), 'every native language module').toEqual(
      COPY_LOCALES.map(nativeLocaleModule).toSorted(),
    );
  });
});

/**
 * The web renderer's copy closure, read the same way.
 *
 * The renderer used to reach the nine-locale aggregate through every internal module, so a host
 * that imported `RenderedForm` paid for nine catalogues, nine calendars and nine region tables
 * whatever language it rendered. The English-only context is the repair: the renderer's own
 * modules reach `copy/context.js`, which reaches English out of the per-locale file and nothing
 * else, and the aggregate exists only for a page that resolves its language at runtime.
 *
 * `moduleGraphOf` resolves relative and workspace specifiers only; the `date-fns/locale/*`
 * specifiers each door reaches are read directly from every emitted `dist` file in that closure
 * through `importSpecifiersOf`, and the bundler cases below prove named-import tree-shaking.
 */

const WEB_PACKAGE = path.join('packages', 'web');

const WEB_COPY_ENTRY = 'dist/copy.js';
const WEB_CONTEXT_ENTRY = 'dist/copy/context.js';

const EXPECTED_DATE_FNS_LOCALE: Readonly<Record<(typeof COPY_LOCALES)[number], string>> = {
  en: 'date-fns/locale/en-US',
  es: 'date-fns/locale/es',
  pt: 'date-fns/locale/pt',
  fr: 'date-fns/locale/fr',
  ar: 'date-fns/locale/ar',
  de: 'date-fns/locale/de',
  it: 'date-fns/locale/it',
  ru: 'date-fns/locale/ru',
  zh: 'date-fns/locale/zh-CN',
};

function webDoorEntry(locale: (typeof COPY_LOCALES)[number]): string {
  return `dist/copy/${locale}.js`;
}

function webCountryTable(locale: (typeof COPY_LOCALES)[number]): string {
  return `packages/web/dist/format/country-names/${locale}.js`;
}

const WEB_CLOSURES = new Map<string, Promise<readonly string[]>>();

/** The repository-relative modules one built web entry reaches, sorted. */
function webClosureOf(entry: string): Promise<readonly string[]> {
  const cached = WEB_CLOSURES.get(entry);
  if (cached !== undefined) return cached;
  const pending = moduleGraphOf(REPOSITORY_ROOT, WEB_PACKAGE, entry).then((modules) =>
    modules.map((file) => path.relative(REPOSITORY_ROOT, file)),
  );
  WEB_CLOSURES.set(entry, pending);
  return pending;
}

/** The region tables a closure reaches, in locale order. */
function webCountryTablesIn(modules: readonly string[]): readonly string[] {
  return modules.filter((module) =>
    COPY_LOCALES.some((locale) => module === webCountryTable(locale)),
  );
}

describe('a single-locale web copy door', () => {
  it.each(COPY_LOCALES)('%s reaches its own language and no sibling', async (locale) => {
    const modules = await webClosureOf(webDoorEntry(locale));

    expect(modules, `${locale} reaches its own door`).toContain(
      `packages/web/${webDoorEntry(locale)}`,
    );
    expect(webCountryTablesIn(modules), `${locale} region tables`).toEqual([
      webCountryTable(locale),
    ]);
    expect(modules, `${locale} shared sentences`).toContain(localeTable(locale));
    expect(localeModulesIn(modules), `${locale} reaches a sibling language`).toEqual([
      localeTable(locale),
    ]);
  });

  it.each(COPY_LOCALES)(
    '%s reaches only its own date-fns/locale calendar module',
    async (locale) => {
      const modules = await webClosureOf(webDoorEntry(locale));
      const calendarSpecifiers = new Set<string>();
      for (const module of modules) {
        const text = await readFile(path.join(REPOSITORY_ROOT, module), 'utf8');
        for (const specifier of importSpecifiersOf(text)) {
          if (specifier === 'date-fns/locale' || specifier.startsWith('date-fns/locale/')) {
            calendarSpecifiers.add(specifier);
          }
        }
      }
      expect([...calendarSpecifiers].sort(), `${locale} date-fns/locale imports`).toEqual([
        EXPECTED_DATE_FNS_LOCALE[locale],
      ]);
    },
  );

  it.each(COPY_LOCALES)('%s does not reach the nine-locale aggregate', async (locale) => {
    const modules = await webClosureOf(webDoorEntry(locale));
    expect(modules).not.toContain(`packages/web/${WEB_COPY_ENTRY}`);
  });

  it('reaches the schedule mechanics and the calendar-free date core', async () => {
    const modules = await webClosureOf(webDoorEntry('de'));
    expect(modules).toContain('packages/web/dist/schedule/clock-core.js');
    expect(modules).toContain('packages/web/dist/format/date-core.js');
    // The nine-locale calendar table is what `date-core` exists to keep out of a door.
    expect(modules).not.toContain('packages/web/dist/format/calendar-locale.js');
    expect(modules).not.toContain('packages/web/dist/schedule/clock.js');
  });
});

describe('the renderer’s own copy path', () => {
  /** Every internal module a host's rendered tree can reach, and the door each must not take. */
  const RENDERER_ENTRIES = [
    WEB_CONTEXT_ENTRY,
    'dist/controls/control.js',
    'dist/controls/shared.js',
    'dist/controls/numeric-temporal.js',
    'dist/display.js',
    'dist/render/dom.js',
    'dist/schedule/SchedulePicker.js',
    'dist/schedule/timeslot.js',
    'dist/capture/copy.js',
    'dist/address.js',
    'dist/coordinate.js',
    'dist/wizard-checkpoints.js',
  ] as const;

  it.each(RENDERER_ENTRIES)('%s reaches no nine-locale aggregate', async (entry) => {
    const modules = await webClosureOf(entry);
    expect(modules).not.toContain(`packages/web/${WEB_COPY_ENTRY}`);
  });

  it.each(RENDERER_ENTRIES)('%s reaches English and no other language', async (entry) => {
    const modules = await webClosureOf(entry);
    expect(localeModulesIn(modules), `${entry} shared tables`).toEqual(
      modules.includes(localeTable('en')) ? [localeTable('en')] : [],
    );
    expect(webCountryTablesIn(modules), `${entry} region tables`).toEqual(
      modules.includes(webCountryTable('en')) ? [webCountryTable('en')] : [],
    );
  });

  it('reaches English out of the per-locale file rather than through the aggregate', async () => {
    const modules = await webClosureOf(WEB_CONTEXT_ENTRY);
    expect(modules).toContain('packages/web/dist/copy/en.js');
    expect(modules).toContain(webCountryTable('en'));
    expect(modules).toContain(localeTable('en'));
  });
});

describe('the aggregate web copy door', () => {
  it('reaches every language exactly once', async () => {
    const modules = await webClosureOf(WEB_COPY_ENTRY);
    expect(modules).toContain(`packages/web/${WEB_COPY_ENTRY}`);
    expect(webCountryTablesIn(modules).toSorted()).toEqual(
      COPY_LOCALES.map(webCountryTable).toSorted(),
    );
  });
});

/**
 * What a real bundler emits for a real import, which the static walk above cannot answer.
 *
 * The walk resolves relative and workspace specifiers, so it cannot see `date-fns/locale/*` at
 * all; and it cannot tree-shake, so it cannot show that a *named* import drops what the entry
 * re-exports. Both are the consumer's cost, so both are measured with the project's bundler over
 * the published doors. Each entry is one line of consumer code, built with `write: false`, and
 * the assertion is on the modules the bundle actually carries.
 */

const BUNDLE_DIRECTORY = path.join(REPOSITORY_ROOT, 'dist', 'copy-entry-split');

/** Consumer code the bundler builds: one named import or one whole door, as a host writes it. */
const CONSUMER_ENTRIES = {
  renderedForm: "export { RenderedForm } from '@azx-pbc/axiom-web';\n",
  countryFreeGerman: "export { createFormCopy } from '@azx-pbc/axiom-web/copy/de';\n",
  germanDoor: "export * from '@azx-pbc/axiom-web/copy/de';\n",
} as const;

type ConsumerEntry = keyof typeof CONSUMER_ENTRIES;

/** The peer a browser host supplies, so the bundle is about this package and not about React. */
const HOST_EXTERNALS = [
  'react',
  'react-dom',
  'react/jsx-runtime',
  'react-dom/client',
  'react-dom/server',
];

/** The packages the measurement bundles inline, because an external one would be invisible. */
const BUNDLED_DEPENDENCIES = ['@azx-pbc/axiom-web', '@azx-pbc/axiom-react', 'date-fns'];

const bundleModules = new Map<ConsumerEntry, readonly string[]>();

beforeAll(async () => {
  await mkdir(BUNDLE_DIRECTORY, { recursive: true });
  await Promise.all(
    (Object.keys(CONSUMER_ENTRIES) as readonly ConsumerEntry[]).map(async (name) => {
      const entryPath = path.join(BUNDLE_DIRECTORY, `${name}.ts`);
      await writeFile(entryPath, CONSUMER_ENTRIES[name], 'utf8');
      const handle = await build({
        cwd: REPOSITORY_ROOT,
        entry: { [name]: entryPath },
        outDir: path.join('dist', 'copy-entry-split-out'),
        format: 'esm',
        platform: 'browser',
        dts: false,
        write: false,
        external: HOST_EXTERNALS,
        deps: { alwaysBundle: [...BUNDLED_DEPENDENCIES] },
        logLevel: 'error',
      });
      const modules = handle.bundles
        .flatMap((bundle) => bundle.chunks)
        .flatMap((chunk) => (chunk.type === 'chunk' ? Object.keys(chunk.modules) : []))
        .map((module) => path.relative(REPOSITORY_ROOT, module));
      bundleModules.set(name, modules);
    }),
  );
}, 240_000);

afterAll(async () => {
  await rm(BUNDLE_DIRECTORY, { recursive: true, force: true });
});

/** One consumer bundle's modules, read after the build. */
function modulesFor(name: ConsumerEntry): readonly string[] {
  const modules = bundleModules.get(name);
  if (modules === undefined) throw new Error(`the ${name} bundle was not built`);
  return modules;
}

/** The `date-fns` locale tags a bundle instantiates, deduplicated and sorted. */
function dateFnsLocaleTagsIn(modules: readonly string[]): readonly string[] {
  const tags = new Set<string>();
  for (const module of modules) {
    const match = /\/date-fns\/locale\/([^/]+?)(?:\.js|\/)/u.exec(module);
    const tag = match?.[1];
    if (tag !== undefined && tag !== '_lib') tags.add(tag);
  }
  return [...tags].sort();
}

describe('a consumer import through the published doors', () => {
  it('drops the nine-locale aggregate and every non-English catalogue from { RenderedForm }', () => {
    const modules = modulesFor('renderedForm');

    expect(modules).toContain('packages/web/dist/copy/context.js');
    expect(modules).toContain('packages/web/dist/copy/en.js');
    expect(modules, 'the aggregate door').not.toContain('packages/web/dist/copy.js');
    for (const locale of COPY_LOCALES) {
      if (locale === 'en') continue;
      expect(modules, `${locale} door`).not.toContain(`packages/web/dist/copy/${locale}.js`);
      expect(modules, `${locale} region table`).not.toContain(webCountryTable(locale));
      expect(modules, `${locale} shared sentences`).not.toContain(localeTable(locale));
    }
  });

  it('tree-shakes the German region table out of { createFormCopy }', () => {
    const modules = modulesFor('countryFreeGerman');

    expect(modules).toContain('packages/web/dist/copy/de.js');
    expect(modules, 'the German region table').not.toContain(webCountryTable('de'));
    // Every other language stays out too: a country-free German catalogue is not a licence to
    // carry the eight catalogues `formCopy` would have reached.
    expect(modules).not.toContain('packages/web/dist/copy.js');
  });

  it('instantiates one German calendar and no sibling for the German door', () => {
    expect(dateFnsLocaleTagsIn(modulesFor('germanDoor'))).toEqual(['de']);
  });
});
