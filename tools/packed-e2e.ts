import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from './cli.js';
import { checkDistFreshness, formatStaleBuilds } from './dist-freshness.js';

/**
 * `pnpm e2e:packed`: all eight published packages, installed and run as a host installs them.
 *
 * The monorepo's other proofs stop short of this one. `test/packed-consumer.test.ts` proves the
 * tarballs' declarations typecheck; `publint` and `attw` prove the published surface; the escrow
 * proves the source tree reproduces. None of them executes a form from the published artifacts,
 * and a `resolveSchema` that only the workspace's symlinks satisfy would pass all three.
 *
 * What this lane does, in order:
 *
 *   1. Packs the published packages once and asserts one lockstep version across their manifests.
 *   2. Installs the runtime tarball alone in a second consumer and proves artifact admission, a
 *      version refusal, the pinned corpus `reportHash`, and an undeclared-member refusal with no
 *      workspace sibling resolvable.
 *   3. Builds a consumer outside the workspace — `pnpm-workspace.yaml` with `packages: []`, the
 *      tarballs as `file:` dependencies, React from the registry — and installs it, so no
 *      workspace link can satisfy an import.
 *   4. Typechecks a consumer that imports every public entry door under the repository's strict
 *      flags, then runs the application's own admission gate and evaluator over every committed
 *      fixture, comparing the report bytes with the vectors, and executes one authoring-store
 *      command so the builder is used rather than merely imported.
 *   5. Builds the served application from the packed packages and drives the served journey in
 *      Chromium: compile, evaluate, render, fill, validate, branch, add a row, submit, report.
 *   6. Plants one defect — a published runtime file removed — and asserts the build fails, then
 *      restores it and asserts the lane is green again. One negative, not a package x mutation
 *      matrix.
 *
 * The temp consumer and tarballs are removed whatever the outcome, and the run prints its
 * measured wall time.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/**
 * Every package this repository publishes, in dependency order.
 *
 * The list is the publish set, not a sample: a package added to the release and left out of this
 * lane would be the one whose tarball nobody installed, and `test/packaging/package-surface.test.ts`
 * pins the published package set and its export doors.
 */
const PACKAGES = [
  'runtime',
  'compiler',
  'react',
  'builder',
  'web',
  'native',
  'form-builder',
  'axiom',
] as const;
const WEB_APP = path.join(ROOT, 'examples', 'web');
/**
 * The renderer and fixture loader the web application consumes as source.
 *
 * It is a private example package, not a published one: the packed lane installs the eight
 * tarballs, and this host is copied alongside the application and linked by name so the app's
 * own specifiers resolve without a workspace. Its imports then walk up to the consumer's
 * `node_modules`, which is where the packed packages are.
 */
const SHARED_EXAMPLE = path.join(ROOT, 'examples', 'shared');
const CORPUS = path.join(ROOT, 'spec', 'corpus', 'business-process');
const PORT = '4183';

/**
 * The workspace package that declares each scaffolding tool the consumer needs.
 *
 * A tool is resolved from the install that owns it rather than from the root: the application
 * declares the bundler and React, the root declares TypeScript, and resolving from the wrong
 * directory would rely on pnpm's hoisting rather than on a declared dependency.
 */
const TOOL_OWNERS: Readonly<Record<string, string>> = {
  react: 'examples/web',
  'react-dom': 'examples/web',
  '@rolldown/plugin-babel': 'examples/web',
  '@types/node': 'examples/web',
  '@types/react': 'examples/web',
  '@types/react-dom': 'examples/web',
  '@vitejs/plugin-react': 'examples/web',
  'babel-plugin-react-compiler': 'examples/web',
  'fake-indexeddb': '.',
  tsx: 'examples/web',
  vite: 'examples/web',
  typescript: '.',
};

/**
 * The version the workspace installed for one scaffolding tool the consumer needs.
 *
 * Read from the installed manifest, so the consumer installs the versions the lockfile pins
 * rather than a second list that can drift. A package whose `exports` map hides `./package.json`
 * is reached through its resolved entry and walked up to the manifest that names it.
 */
function installedVersion(name: string): string {
  const require = createRequire(path.join(ROOT, TOOL_OWNERS[name] ?? '.', 'package.json'));
  let directory: string;
  try {
    directory = path.dirname(require.resolve(`${name}/package.json`));
  } catch {
    let candidate = path.dirname(require.resolve(name));
    for (;;) {
      const manifest = path.join(candidate, 'package.json');
      if (existsSync(manifest)) {
        const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as {
          readonly name?: unknown;
          readonly version?: unknown;
        };
        if (parsed.name === name && typeof parsed.version === 'string') return parsed.version;
      }
      const parent = path.dirname(candidate);
      if (parent === candidate) throw new Error(`${name} has no installed manifest`);
      candidate = parent;
    }
  }
  const manifest = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')) as {
    readonly version?: unknown;
  };
  if (typeof manifest.version !== 'string') throw new Error(`${name} states no installed version`);
  return manifest.version;
}

/** One command's captured output, or the failure it reported. */
function run(
  command: string,
  args: readonly string[],
  cwd: string,
  options: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly quiet?: boolean;
    readonly stream?: boolean;
  } = {},
): string {
  try {
    return execFileSync(command, [...args], {
      cwd,
      encoding: 'utf8',
      stdio:
        options.stream === true
          ? 'inherit'
          : options.quiet === true
            ? 'pipe'
            : ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...options.env },
    });
  } catch (error) {
    const failure = error as { readonly stdout?: string; readonly stderr?: string };
    throw new Error(
      `${command} ${args.join(' ')} failed in ${cwd}:\n${failure.stdout ?? ''}${failure.stderr ?? ''}`,
    );
  }
}

/** Whether one command fails, for the planted negative. */
function fails(command: string, args: readonly string[], cwd: string): boolean {
  try {
    execFileSync(command, [...args], { cwd, stdio: 'pipe', env: process.env });
    return false;
  } catch {
    return true;
  }
}

/**
 * The name one workspace package publishes under, read from its manifest.
 *
 * The archive `pnpm pack` writes is named from this, and it is not always
 * `@azx-pbc/axiom-<directory>`: the meta package publishes as `@azx-pbc/axiom`.
 */
function publishedNameOf(directory: string): string {
  const parsed: unknown = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));
  const name =
    typeof parsed === 'object' && parsed !== null && 'name' in parsed ? parsed.name : undefined;
  if (typeof name !== 'string' || name === '') {
    throw new Error(`${directory}/package.json states no name`);
  }
  return name;
}

/**
 * The tarball one package packed, by the name `pnpm pack` wrote.
 *
 * The archive is named from the manifest's `name`, not from the workspace directory: the meta
 * package lives in `packages/axiom` and publishes as `@azx-pbc/axiom`, so its archive is
 * `azx-pbc-axiom-<version>.tgz` and a directory-derived prefix would look for
 * `azx-pbc-axiom-axiom-...`. Anchoring the suffix to a semver `<major>.<minor>.<patch>` pattern
 * prevents `azx-pbc-axiom-` from matching a sibling such as `azx-pbc-axiom-runtime-0.0.1.tgz` or
 * `azx-pbc-axiom-2fa-0.0.1.tgz` on filesystems whose directory listing is unsorted.
 */
export function tarballOf(directory: string, packageName: string): string {
  const escaped = packageName
    .replace(/^@/u, '')
    .replace('/', '-')
    .replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = new RegExp(
    `^${escaped}-(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?\\.tgz$`,
    'u',
  );
  const file = readdirSync(directory).find((entry) => pattern.test(entry));
  if (file === undefined) throw new Error(`pnpm pack produced no tarball for ${packageName}`);
  return path.join(directory, file);
}

/** The version the manifest inside one tarball states. */
function packedVersion(tarball: string): string {
  const manifest = JSON.parse(
    execFileSync('tar', ['-xzOf', tarball, 'package/package.json'], { encoding: 'utf8' }),
  ) as { readonly version?: unknown };
  if (typeof manifest.version !== 'string') throw new Error(`${tarball} states no version`);
  return manifest.version;
}

/**
 * The consumer's own manifest: every published tarball as a `file:` dependency, plus React.
 *
 * The key is the name the manifest states, not `@azx-pbc/axiom-<directory>`: the meta package
 * lives in `packages/axiom` and publishes as `@azx-pbc/axiom`, and a directory-derived key would
 * install a package nobody publishes while the one the consumer imports stayed missing.
 */
function consumerManifest(
  tarballs: Readonly<Record<string, string>>,
  app: string,
  publishedNames: Readonly<Record<string, string>>,
): string {
  const published = Object.fromEntries(
    PACKAGES.map((directory) => [
      publishedNames[directory] ?? '',
      `file:${path.relative(app, tarballs[directory] ?? '')}`,
    ]),
  );
  return JSON.stringify(
    {
      name: 'axiom-packed-consumer',
      version: '0.0.0',
      private: true,
      type: 'module',
      scripts: { build: 'vite build', serve: 'tsx server.ts' },
      dependencies: {
        ...published,
        react: installedVersion('react'),
        'react-dom': installedVersion('react-dom'),
      },
      devDependencies: {
        '@rolldown/plugin-babel': installedVersion('@rolldown/plugin-babel'),
        '@types/node': installedVersion('@types/node'),
        '@types/react': installedVersion('@types/react'),
        '@types/react-dom': installedVersion('@types/react-dom'),
        '@vitejs/plugin-react': installedVersion('@vitejs/plugin-react'),
        'babel-plugin-react-compiler': installedVersion('babel-plugin-react-compiler'),
        'fake-indexeddb': installedVersion('fake-indexeddb'),
        tsx: installedVersion('tsx'),
        typescript: installedVersion('typescript'),
        vite: installedVersion('vite'),
      },
    },
    null,
    2,
  );
}

/**
 * The strict consumer: one import per published module door, plus the types a host holds across
 * the boundary. It is compiled, never executed. The stylesheet doors are assets rather than
 * modules and are asserted in the archive by `test/packaging/package-surface.test.ts`.
 */
const CONSUMER = `
import { canonicalizeRestricted, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationEnv, EvaluationInput, WireValue } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import type { ClosableOfflineStore } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { createSqliteOfflineStore, fromExpoSqlite, fromSyncSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
import type { ExpoSqliteDatabaseLike, SyncSqliteDatabaseLike } from '@azx-pbc/axiom-runtime/offline-sqlite';
import { formatMessage } from '@azx-pbc/axiom-runtime/messages';
import { cardinalCategories } from '@azx-pbc/axiom-runtime/messages/categories';
import { WALKING_SKELETON_BUILTINS } from '@azx-pbc/axiom-runtime/docs';
import { compile, parseScenarioCsv, parseScenarioSuite, runScenarioSuite, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import type { CompileResult, ScenarioSuiteDocument } from '@azx-pbc/axiom-compiler';
import { FormProvider, getInputHints, useField } from '@azx-pbc/axiom-react';
import {
  COPY_LOCALES as sharedCopyLocales,
  resolveCopyLocale as resolveSharedCopyLocale,
} from '@azx-pbc/axiom-react/copy/mechanics';
import type { CopyLocale } from '@azx-pbc/axiom-react/copy/mechanics';
import type { SharedFormCopy } from '@azx-pbc/axiom-react/copy/en';
import * as reactCopyAr from '@azx-pbc/axiom-react/copy/ar';
import * as reactCopyDe from '@azx-pbc/axiom-react/copy/de';
import * as reactCopyEn from '@azx-pbc/axiom-react/copy/en';
import * as reactCopyEs from '@azx-pbc/axiom-react/copy/es';
import * as reactCopyFr from '@azx-pbc/axiom-react/copy/fr';
import * as reactCopyIt from '@azx-pbc/axiom-react/copy/it';
import * as reactCopyPt from '@azx-pbc/axiom-react/copy/pt';
import * as reactCopyRu from '@azx-pbc/axiom-react/copy/ru';
import * as reactCopyZh from '@azx-pbc/axiom-react/copy/zh';
import { compilePreview, createAuthoringStore, createEmptySchema, translationGaps } from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringDocument, PreviewCompileResult } from '@azx-pbc/axiom-builder';
import { RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import {
  FORM_COPY_LOCALES,
  FormCopyContext,
  useFormCopy,
  useHostCopy,
} from '@azx-pbc/axiom-web/copy';
import type { FormCopy, FormCopyLocale } from '@azx-pbc/axiom-web/copy';
import * as webCopyAr from '@azx-pbc/axiom-web/copy/ar';
import * as webCopyDe from '@azx-pbc/axiom-web/copy/de';
import * as webCopyEn from '@azx-pbc/axiom-web/copy/en';
import * as webCopyEs from '@azx-pbc/axiom-web/copy/es';
import * as webCopyFr from '@azx-pbc/axiom-web/copy/fr';
import * as webCopyIt from '@azx-pbc/axiom-web/copy/it';
import * as webCopyPt from '@azx-pbc/axiom-web/copy/pt';
import * as webCopyRu from '@azx-pbc/axiom-web/copy/ru';
import * as webCopyZh from '@azx-pbc/axiom-web/copy/zh';
import { openIndexedDbOfflineStore } from '@azx-pbc/axiom-web/offline';
import { RenderedForm as NativeRenderedForm, theme as nativeTheme } from '@azx-pbc/axiom-native';
import { hostCopy as nativeHostCopy } from '@azx-pbc/axiom-native/copy';
import type { HostCopy, HostCopyLocale } from '@azx-pbc/axiom-native/copy';
import * as nativeCopyAr from '@azx-pbc/axiom-native/copy/ar';
import * as nativeCopyDe from '@azx-pbc/axiom-native/copy/de';
import * as nativeCopyEn from '@azx-pbc/axiom-native/copy/en';
import * as nativeCopyEs from '@azx-pbc/axiom-native/copy/es';
import * as nativeCopyFr from '@azx-pbc/axiom-native/copy/fr';
import * as nativeCopyIt from '@azx-pbc/axiom-native/copy/it';
import * as nativeCopyPt from '@azx-pbc/axiom-native/copy/pt';
import * as nativeCopyRu from '@azx-pbc/axiom-native/copy/ru';
import * as nativeCopyZh from '@azx-pbc/axiom-native/copy/zh';
import { toNativeProps } from '@azx-pbc/axiom-native/projection';
import { RULE_TEMPLATES, RuleBuilder } from '@azx-pbc/axiom-form-builder';
import { evaluate as composedEvaluate } from '@azx-pbc/axiom';

export function consume(
  artifact: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv,
  suite: ScenarioSuiteDocument,
): {
  readonly compiled: CompileResult;
  readonly preview: PreviewCompileResult;
  readonly report: string;
  readonly command: AuthoringCommand;
  readonly value: WireValue;
} {
  const document: AuthoringDocument = createEmptySchema({ schemaId: 'packed_consumer', defaultLocale: 'en' });
  const store = createAuthoringStore(document);
  const command: AuthoringCommand = {
    kind: 'addField',
    field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
  };
  store.dispatch(command);
  const value: WireValue = null;
  const report = evaluate(artifact, input, env);
  runScenarioSuite(artifact, suite);
  verifyPublishReadiness(artifact, { suites: [suite] });
  return {
    compiled: compile(JSON.stringify(document)),
    preview: compilePreview(document),
    report: canonicalizeRestricted(report),
    command,
    value,
  };
}

/**
 * Every per-locale copy door, bound the way its package's README states it.
 *
 * One entry per published door, keyed by locale, so a tarball whose manifest names a door the
 * declarations cannot resolve fails this compile rather than a host's first build. The composed
 * web catalogue and its region table exercise the two remaining members of the web doors.
 */
const perLocaleCopyDoors: {
  readonly react: Readonly<Record<CopyLocale, SharedFormCopy>>;
  readonly web: Readonly<Record<FormCopyLocale, FormCopy>>;
  readonly webComposed: Readonly<Record<FormCopyLocale, FormCopy>>;
  readonly webCountryNames: Readonly<
    Record<FormCopyLocale, Readonly<Record<string, string>>>
  >;
  readonly native: Readonly<Record<HostCopyLocale, HostCopy>>;
} = {
  react: {
    ar: reactCopyAr.sharedFormCopy(),
    de: reactCopyDe.sharedFormCopy(),
    en: reactCopyEn.sharedFormCopy(),
    es: reactCopyEs.sharedFormCopy(),
    fr: reactCopyFr.sharedFormCopy(),
    it: reactCopyIt.sharedFormCopy(),
    pt: reactCopyPt.sharedFormCopy(),
    ru: reactCopyRu.sharedFormCopy(),
    zh: reactCopyZh.sharedFormCopy(),
  },
  web: {
    ar: webCopyAr.formCopy(),
    de: webCopyDe.formCopy(),
    en: webCopyEn.formCopy(),
    es: webCopyEs.formCopy(),
    fr: webCopyFr.formCopy(),
    it: webCopyIt.formCopy(),
    pt: webCopyPt.formCopy(),
    ru: webCopyRu.formCopy(),
    zh: webCopyZh.formCopy(),
  },
  webComposed: {
    ar: webCopyAr.createFormCopy(),
    de: webCopyDe.createFormCopy(),
    en: webCopyEn.createFormCopy(),
    es: webCopyEs.createFormCopy(),
    fr: webCopyFr.createFormCopy(),
    it: webCopyIt.createFormCopy(),
    pt: webCopyPt.createFormCopy(),
    ru: webCopyRu.createFormCopy(),
    zh: webCopyZh.createFormCopy(),
  },
  webCountryNames: {
    ar: webCopyAr.countryNames,
    de: webCopyDe.countryNames,
    en: webCopyEn.countryNames,
    es: webCopyEs.countryNames,
    fr: webCopyFr.countryNames,
    it: webCopyIt.countryNames,
    pt: webCopyPt.countryNames,
    ru: webCopyRu.countryNames,
    zh: webCopyZh.countryNames,
  },
  native: {
    ar: nativeCopyAr.hostCopy(),
    de: nativeCopyDe.hostCopy(),
    en: nativeCopyEn.hostCopy(),
    es: nativeCopyEs.hostCopy(),
    fr: nativeCopyFr.hostCopy(),
    it: nativeCopyIt.hostCopy(),
    pt: nativeCopyPt.hostCopy(),
    ru: nativeCopyRu.hostCopy(),
    zh: nativeCopyZh.hostCopy(),
  },
};

void [
  admitOfflineArtifact, MemoryLookupStore, formatMessage, cardinalCategories('en'),
  WALKING_SKELETON_BUILTINS, parseScenarioSuite, parseScenarioCsv, FormProvider, getInputHints,
  useField, translationGaps, RenderedForm, formCopy, NativeRenderedForm, nativeTheme,
  nativeHostCopy, toNativeProps, RULE_TEMPLATES, RuleBuilder, composedEvaluate,
  perLocaleCopyDoors, sharedCopyLocales, resolveSharedCopyLocale('pt-BR'), FORM_COPY_LOCALES,
  FormCopyContext, useFormCopy, useHostCopy,
];

export function openOfflineStore(database: SyncSqliteDatabaseLike): Promise<ClosableOfflineStore> {
  return createSqliteOfflineStore(fromSyncSqlite(database));
}

export function openDeviceStore(database: ExpoSqliteDatabaseLike): Promise<ClosableOfflineStore> {
  return createSqliteOfflineStore(fromExpoSqlite(database));
}

export function openBrowserStore(factory: IDBFactory): Promise<ClosableOfflineStore> {
  return openIndexedDbOfflineStore({ factory });
}
`;

/**
 * The setup step: the packed compiler reproduces every committed artifact, the packed runtime
 * reproduces every committed report, and one authoring-store command commits.
 */
const PROOF = `
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { DatasetDeclaration } from '@azx-pbc/axiom-compiler';
import { createAuthoringStore, createEmptySchema, serializeDocument } from '@azx-pbc/axiom-builder';
import { canonicalHash, canonicalizeRestricted, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { openIndexedDbOfflineStore } from '@azx-pbc/axiom-web/offline';
import { admitFixture, evaluateAdmitted, FIXTURES, readVector } from '@azx-pbc/example-shared/fixtures';

const corpus = path.resolve(import.meta.dirname, '../../spec/corpus/business-process');

/** The first admitted fixture's artifact, published through the packed browser store below. */
let browserArtifact: CompiledSchema | undefined;

/** Every table a fixture ships, as the declaration a strict build reads them against. */
function declarationsOf(name: string): readonly DatasetDeclaration[] {
  const file = path.join(corpus, name, 'dataset.json');
  if (!existsSync(file)) return [];
  const parsed = parseRestrictedJson(readFileSync(file, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { tables?: unknown }).tables)) {
    throw new Error(name + '/dataset.json carries no tables');
  }
  const tables = (parsed as { tables: readonly unknown[] }).tables;
  return tables.map((table) => {
    const compiled = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!compiled.ok) throw new Error(name + '/dataset.json did not compile: ' + JSON.stringify(compiled.diagnostics.slice(0, 2)));
    return compiled.dataset.declaration;
  });
}

for (const source of FIXTURES) {
  const schemaText = readFileSync(path.join(corpus, source.name, 'schema.json'), 'utf8');
  const built = compile(schemaText, {
    datasets: declarationsOf(source.name),
    // The committed fixtures are version-independent bytes: they measure behaviour, not the
    // release that built them, so the same opt-out the fixture builder uses applies here.
    producerVersion: null,
  });
  if (!built.ok) throw new Error(source.name + ' did not compile: ' + JSON.stringify(built.diagnostics.slice(0, 3)));
  const committed = canonicalizeRestricted(source.artifact);
  const compiled = canonicalizeRestricted(built.schema);
  if (compiled !== committed) throw new Error(source.name + ': the packed compiler produced a different artifact');

  const admission = admitFixture(source);
  if (admission.kind === 'refused') throw new Error(source.name + ': refused: ' + admission.refusal.reason);
  browserArtifact ??= admission.artifact;
  const report = evaluateAdmitted(admission, admission.vector.input.values);
  const expected = canonicalizeRestricted(readVector(source.vector, source.name).expectedReport);
  if (report !== expected) throw new Error(source.name + ': the packed runtime produced a different report');
  console.log(source.name + ': artifact and report reproduced');
}

const store = createAuthoringStore(createEmptySchema({ schemaId: 'packed_proof', defaultLocale: 'en' }));
const dispatched = store.dispatch({
  kind: 'addField',
  field: { fieldId: 'f_note', label: 'Note', primitive: 'string', control: 'text' },
});
if (!dispatched.ok) throw new Error('the packed authoring store refused an add: ' + dispatched.refusal.code);
const authored = serializeDocument(store.getState().document);
if (!authored.includes('f_note')) throw new Error('the authored document does not carry the added field');
console.log('authoring store: one command committed');

const browserStore = await openIndexedDbOfflineStore({ factory: new IDBFactory(), databaseName: 'packed_offline' });
try {
  if (browserArtifact === undefined) throw new Error('no fixture was admitted for the browser store proof');
  const browserPin = {
    artifactId: browserArtifact.schemaId,
    artifactVersion: browserArtifact.schemaVersion,
    sha256: canonicalHash(browserArtifact),
  };
  const browserPublished = await browserStore.publish({ artifact: browserArtifact, expectedSha256: browserPin.sha256 });
  if (browserPublished.kind !== 'published') {
    throw new Error('the packed IndexedDB adapter refused ' + browserPin.artifactId + ': ' + browserPublished.reason);
  }
  const browserReread = await browserStore.readArtifact(browserPin);
  if (browserReread === undefined) throw new Error('the packed IndexedDB adapter did not read back what it published');
  console.log('web offline door: published and reread ' + browserPin.artifactId + ' over IndexedDB');
} finally {
  await browserStore.close();
}
`;

/** Copies the served application and the fixture corpus into the consumer, minus build output. */
function copyApp(consumerRoot: string): void {
  const app = path.join(consumerRoot, 'examples', 'web');
  cpSync(WEB_APP, app, {
    recursive: true,
    filter: (source) => {
      const name = path.basename(source);
      return (
        !['node_modules', 'dist', 'test-results', 'e2e', 'playwright.config.ts'].includes(name) &&
        !name.startsWith('.')
      );
    },
  });
  // The renderer and fixture loader live beside the application, as they do in the workspace;
  // the shared loader imports the committed corpus by a path measured from that position, so
  // the consumer mirrors the layout rather than relocating the package.
  cpSync(SHARED_EXAMPLE, path.join(consumerRoot, 'examples', 'shared'), {
    recursive: true,
    filter: (source) => {
      const name = path.basename(source);
      return !['node_modules', 'test-results'].includes(name) && !name.startsWith('.');
    },
  });
  cpSync(CORPUS, path.join(consumerRoot, 'spec', 'corpus', 'business-process'), {
    recursive: true,
  });
  // The application's tsconfig extends the repository's base at the same relative depth; the
  // compiler options are the build's, not a published package's.
  cpSync(path.join(ROOT, 'tsconfig.base.json'), path.join(consumerRoot, 'tsconfig.base.json'));
}

/**
 * The runtime-only proof: what a host that installs the engine alone can do.
 *
 * It is written as plain JavaScript executed by the consumer's own Node, because the point of the
 * stage is the install rather than a TypeScript project: nothing but the runtime tarball and the
 * committed fixture is present. `@azx-pbc/axiom-compiler` is imported and must fail to resolve,
 * which is the runtime spelling of "zero workspace siblings".
 */
const RUNTIME_ONLY_PROOF = `
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { canonicalHash, evaluate, parseRestrictedJson, readArtifact, toEvaluationEnv, toEvaluationInput } from '@azx-pbc/axiom-runtime';
import { createSqliteOfflineStore, fromSyncSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';

const directory = import.meta.dirname;
const fixture = path.join(directory, 'signup');
const json = (file) => parseRestrictedJson(readFileSync(path.join(fixture, file), 'utf8'));

const installed = readdirSync(path.join(directory, 'node_modules', '@azx-pbc')).sort();
if (installed.length !== 1 || installed[0] !== 'axiom-runtime') {
  throw new Error('the runtime-only install carries ' + JSON.stringify(installed) + '; it must carry axiom-runtime alone');
}
const siblingResolved = await import('@azx-pbc/axiom-compiler').then(() => true, () => false);
if (siblingResolved) throw new Error('a workspace sibling resolved in the runtime-only install');

const document = json('artifact.json');
const admission = readArtifact(document);
if (!admission.ok) throw new Error('the committed artifact was refused at ' + admission.refusal.path);
if (admission.artifact.schemaId !== 's_signup' || admission.artifact.exprVersion !== 1) {
  throw new Error('the admitted artifact states ' + admission.artifact.schemaId + ' at expression version ' + String(admission.artifact.exprVersion));
}

const refused = readArtifact({ ...document, exprVersion: 2 });
if (refused.ok) throw new Error('an artifact at expression version 2 was admitted');
if (refused.refusal.code !== 'ENGINE_ERROR' || refused.refusal.path !== '$.exprVersion') {
  throw new Error('a version-2 artifact was refused as ' + refused.refusal.code + ' at ' + refused.refusal.path);
}

const vector = json('vector.json');
const report = evaluate(admission.artifact, toEvaluationInput(vector.input), toEvaluationEnv(vector.env));
if (report.reportHash !== vector.expectedReport.reportHash) {
  throw new Error('the evaluated reportHash ' + report.reportHash + ' is not the corpus pin ' + vector.expectedReport.reportHash);
}

let refusedUnknownMember = false;
try {
  toEvaluationInput({ ...vector.input, authority: { values: {} } });
} catch (error) {
  refusedUnknownMember = /undeclared member "authority"/u.test(String(error));
}
if (!refusedUnknownMember) throw new Error('a record naming an undeclared authority member was accepted');

const offline = await createSqliteOfflineStore(fromSyncSqlite(new DatabaseSync(':memory:')));
const artifactSha256 = canonicalHash(admission.artifact);
const published = await offline.publish({ artifact: admission.artifact, expectedSha256: artifactSha256 });
if (published.kind !== 'published') {
  throw new Error('the packed offline adapter refused the committed artifact: ' + published.reason);
}
const reread = await offline.readArtifact({
  artifactId: admission.artifact.schemaId,
  artifactVersion: admission.artifact.schemaVersion,
  sha256: artifactSha256,
});
if (reread === undefined) throw new Error('the packed offline adapter did not read back what it published');
await offline.close();

console.log('runtime-only consumer: axiom-runtime alone admitted s_signup, refused expression version 2, reproduced reportHash ' + report.reportHash.slice(0, 12) + ', refused an undeclared member, and published and reread the artifact through the offline-sqlite door');
`;

/**
 * The lowest level alone: one tarball, zero siblings.
 *
 * The main consumer installs all eight packages, so it cannot prove that a host taking the
 * runtime alone pays for the runtime alone. This stage builds a second consumer whose only
 * dependency is the runtime tarball, copies one committed business-process fixture beside it, and
 * runs the proof above with the consumer's own Node.
 */
function runRuntimeOnlyConsumer(
  work: string,
  tarballs: Readonly<Record<string, string>>,
  publishedNames: Readonly<Record<string, string>>,
): void {
  const directory = path.join(work, 'runtime-only');
  mkdirSync(directory);
  cpSync(path.join(CORPUS, 'signup'), path.join(directory, 'signup'), { recursive: true });
  writeFileSync(path.join(directory, 'pnpm-workspace.yaml'), 'packages: []\n');
  writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify(
      {
        name: 'axiom-runtime-only-consumer',
        version: '0.0.0',
        private: true,
        type: 'module',
        dependencies: {
          [publishedNames['runtime'] ?? '']:
            `file:${path.relative(directory, tarballs['runtime'] ?? '')}`,
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(path.join(directory, 'proof.mjs'), RUNTIME_ONLY_PROOF);
  run('pnpm', ['install', '--no-frozen-lockfile'], directory, { quiet: true });
  console.log(run(process.execPath, ['proof.mjs'], directory).trim());
}

/** The whole lane. Throws with the step that failed; the caller cleans up. */
function main(): string {
  const started = Date.now();
  // This lane packs `dist` and installs the tarballs, so a stale build would be judged as if it
  // were the source. `pree2e:packed` builds first; a direct run has no such step, and the gate is
  // the same one Vitest applies, naming the package and file rather than packing old bytes.
  const stale = checkDistFreshness(ROOT);
  if (stale.length > 0) throw new Error(formatStaleBuilds(stale));
  if (!existsSync(path.join(ROOT, 'node_modules', '.bin', 'playwright'))) {
    throw new Error('@playwright/test is not installed; run `pnpm install` at the repository root');
  }
  const work = mkdtempSync(path.join(os.tmpdir(), 'axiom-packed-'));
  const app = path.join(work, 'examples', 'web');
  try {
    const tarballsDir = path.join(work, 'tarballs');
    mkdirSync(tarballsDir);
    const tarballs: Record<string, string> = {};
    const publishedNames: Record<string, string> = {};
    for (const name of PACKAGES) {
      const directory = path.join(ROOT, 'packages', name);
      publishedNames[name] = publishedNameOf(directory);
      run('pnpm', ['pack', '--pack-destination', tarballsDir], directory, { quiet: true });
      tarballs[name] = tarballOf(tarballsDir, publishedNames[name]);
    }
    const versions = [...new Set(PACKAGES.map((name) => packedVersion(tarballs[name] ?? '')))];
    if (versions.length !== 1) {
      throw new Error(
        `the packed tarballs state ${versions.length} versions: ${versions.join(', ')}`,
      );
    }
    console.log(`packed ${PACKAGES.join(', ')} at ${versions[0] ?? ''}`);

    console.log('installing the runtime tarball alone, with no workspace sibling');
    runRuntimeOnlyConsumer(work, tarballs, publishedNames);

    copyApp(work);
    // The tarballs name their siblings by the lockstep version, as a published package must; a
    // consumer resolves those names to the other tarballs exactly as the registry would. pnpm 12
    // reads settings — overrides among them — from the workspace file, not from the manifest.
    const settings = [
      'packages: []',
      'allowBuilds:',
      '  esbuild: true',
      'overrides:',
      ...PACKAGES.map(
        (name) => `  '${publishedNames[name] ?? ''}': 'file:${tarballs[name] ?? ''}'`,
      ),
      '',
    ].join('\n');
    writeFileSync(path.join(work, 'pnpm-workspace.yaml'), settings);
    // The consumer is not a member of any workspace (`packages: []`), so its own directory is
    // the project whose settings pnpm reads; the copy above keeps the temp root isolated.
    writeFileSync(path.join(app, 'pnpm-workspace.yaml'), settings);
    writeFileSync(path.join(app, 'package.json'), consumerManifest(tarballs, app, publishedNames));
    // The application's own tsconfig references the workspace packages, which a consumer does
    // not have: the build reads this one, and the packages it imports are the installed ones.
    writeFileSync(
      path.join(app, 'tsconfig.json'),
      JSON.stringify(
        {
          extends: '../../tsconfig.base.json',
          compilerOptions: {
            noEmit: true,
            isolatedDeclarations: false,
            module: 'preserve',
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            resolveJsonModule: true,
            lib: ['es2024', 'dom', 'dom.iterable'],
            types: [],
          },
          include: [
            'src/**/*.ts',
            'src/**/*.tsx',
            '../shared/src/**/*.ts',
            '../shared/src/**/*.tsx',
            'vite.config.ts',
          ],
        },
        null,
        2,
      ),
    );
    writeFileSync(path.join(app, 'packed-proof.ts'), PROOF);
    writeFileSync(path.join(app, 'consumer.ts'), CONSUMER);
    writeFileSync(
      path.join(app, 'tsconfig.consumer.json'),
      JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            noUncheckedIndexedAccess: true,
            exactOptionalPropertyTypes: true,
            noImplicitOverride: true,
            noPropertyAccessFromIndexSignature: true,
            verbatimModuleSyntax: true,
            module: 'nodenext',
            moduleResolution: 'nodenext',
            target: 'es2023',
            lib: ['es2023', 'dom'],
            jsx: 'react-jsx',
            types: ['node'],
            noEmit: true,
            skipLibCheck: false,
          },
          include: ['consumer.ts'],
        },
        null,
        2,
      ),
    );

    console.log('installing the consumer with no workspace link');
    run('pnpm', ['install', '--no-frozen-lockfile'], app, { quiet: true });

    // The shared example is a private host, not one of the eight published packages, so it is
    // linked after the install rather than installed: `pnpm install` would otherwise treat it as
    // extraneous and prune it. Its own imports (`@azx-pbc/axiom-*`, React) must resolve to the
    // consumer's install, so it borrows the application's `node_modules` as its own.
    const shared = path.join(work, 'examples', 'shared');
    const linked = path.join(app, 'node_modules', '@azx-pbc');
    mkdirSync(linked, { recursive: true });
    symlinkSync(path.relative(linked, shared), path.join(linked, 'example-shared'), 'dir');
    symlinkSync(path.join('..', 'web', 'node_modules'), path.join(shared, 'node_modules'), 'dir');
    // The workspace manifest names the packages as project references, which a consumer does
    // not have. The compiler options are the shared package's own; only the references go.
    writeFileSync(
      path.join(shared, 'tsconfig.json'),
      JSON.stringify(
        {
          extends: '../../tsconfig.base.json',
          compilerOptions: {
            noEmit: true,
            isolatedDeclarations: false,
            module: 'preserve',
            moduleResolution: 'bundler',
            jsx: 'react-jsx',
            resolveJsonModule: true,
            lib: ['es2024', 'dom', 'dom.iterable'],
            types: [],
          },
          include: ['src/**/*.ts', 'src/**/*.tsx'],
        },
        null,
        2,
      ),
    );

    console.log('typechecking every public entry door');
    run(path.join(ROOT, 'node_modules', '.bin', 'tsc'), ['-p', 'tsconfig.consumer.json'], app);

    console.log('compiling every fixture and evaluating every vector from the packed packages');
    run('pnpm', ['exec', 'tsx', 'packed-proof.ts'], app);

    console.log('building the served application from the packed packages');
    run('pnpm', ['run', 'build'], app, { quiet: true });

    console.log('planting one defect: a published runtime file removed');
    const removed = path.join(app, 'node_modules', '@azx-pbc', 'axiom-runtime', 'dist', 'index.js');
    const hidden = `${removed}.planted`;
    renameSync(removed, hidden);
    if (!fails('pnpm', ['run', 'build'], app)) {
      throw new Error('the lane did not fail when a published runtime file was removed');
    }
    renameSync(hidden, removed);
    run('pnpm', ['run', 'build'], app, { quiet: true });
    console.log('the planted defect failed the lane, and the restored tree builds again');

    console.log('driving the served journey in Chromium');
    run(
      path.join(ROOT, 'node_modules', '.bin', 'playwright'),
      ['test', '-c', path.join('test', 'packed-e2e', 'playwright.config.ts')],
      ROOT,
      { env: { PACKED_APP: app, PACKED_PORT: PORT }, stream: true },
    );

    return `packed lane passed in ${((Date.now() - started) / 1000).toFixed(1)}s`;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (isEntryPoint(import.meta.url)) {
  try {
    console.log(main());
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
