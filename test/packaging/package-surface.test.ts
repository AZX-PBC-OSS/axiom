import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HANG_GUARD_MS,
  MANIFEST_DOOR,
  PACKAGE_DIRECTORIES,
  REPOSITORY_URL,
  ROOT,
  documentedRuntimeDoors,
  doorProblems,
  entryDoors,
  entryTargets,
  licenceProblems,
  manifestAt,
  manifestMetadataProblems,
  manifestOf,
  npmPackedEntries,
  packageNameOf,
  packedEntries,
  packedManifest,
  readText,
  readmeOf,
  unresolvedTargets,
} from './support.js';
import type { PackageDirectory, PackageManifest } from './support.js';

/**
 * What each package tarball promises, checked against the tarball itself.
 *
 * The manifests are the publish authority: the doors an adopter may import, the files a
 * `pack` archives, the Node range a host must provide, and the side-effect flag a bundler trusts.
 * Every assertion reads the manifest or the `pack` listing, never a copy, so a renamed door, a
 * target outside `dist` or a package that stops shipping a declaration fails here rather than in
 * a consumer's install.
 */

/** The doors this repository publishes, per package. A count is a shape, so it is pinned. */
const EXPECTED_DOORS: Readonly<Record<PackageDirectory, readonly string[]>> = {
  runtime: [
    '.',
    './evaluate',
    './lookup',
    './cache',
    './messages',
    './messages/categories',
    './docs',
    './testing',
  ],
  compiler: ['.', './testing'],
  react: ['.'],
  builder: ['.'],
  // The reference web renderer publishes its module and the two stylesheets a host imports.
  // The sheets are assets: no declaration, no `types` condition, and `ASSET_DOORS` names them.
  // `./format` is the locale-mechanics door: a host that needs the readout's tables without the
  // renderer imports it rather than paying for every control.
  web: ['.', './format', './styles.css', './tokens.css'],
  // The React Native renderer publishes its root module plus platform-free copy and projection
  // doors so Node tests and host tooling can read copy and accessibility props without loading RN.
  native: ['.', './copy', './projection'],
  // The authoring UI publishes the module door and the two stylesheets a host may import:
  // `./styles.css` (tokens plus component rules) and `./rules.css` (component rules only, for
  // hosts that own `--ax-*` tokens). Both are assets with no declaration or `types` condition,
  // which is why `ASSET_DOORS` below names them rather than treating them as code.
  'form-builder': ['.', './rules.css', './styles.css'],
  axiom: ['.'],
};

/**
 * The side-effect claim each manifest publishes.
 *
 * `false` says no module runs anything at import; `['*.css']` says the same about every module and
 * names the stylesheet as the only member a bundler must keep. The second is a narrower claim, not
 * a broader one, and `test/packaging/side-effects.test.ts` proves it against the emitted modules.
 */
const EXPECTED_SIDE_EFFECTS: Readonly<Record<PackageDirectory, boolean | readonly string[]>> = {
  runtime: false,
  compiler: false,
  react: false,
  builder: false,
  web: ['*.css'],
  native: false,
  'form-builder': ['*.css'],
  axiom: false,
};

/**
 * The doors that publish an asset rather than a module.
 *
 * A stylesheet has no declaration file, so the "every code door resolves a declaration beside its
 * runtime module" rule cannot hold for it. The exemption is a named set rather than a pattern, so
 * a code door that loses its declaration is still a failure, and each asset door is held to its
 * own shape in `packages every exported entry …` below.
 */
const ASSET_DOORS: ReadonlySet<string> = new Set(['./rules.css', './styles.css', './tokens.css']);

/** The root manifest's own version, the one every package must match. */
const ROOT_VERSION = manifestAt('package.json').version;

/** A JSON object, as a source map parses, without trusting a cast. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The copyright holder the LICENSE names, which every manifest's `author` must agree with.
 *
 * The registry shows the author beside the package and the tarball carries the same LICENSE, so
 * two spellings of the holder would read as a fork that kept the wrong file. The holder is read
 * from the licence rather than repeated here, because the licence is the document that grants it.
 */
const LICENCE_HOLDER = /Copyright \(c\) \d{4} ([^.\n]+)/u.exec(readText('LICENSE'))?.[1]?.trim();

/** Every Markdown file under `docs`, plus the root and package READMEs. */
function documentationFiles(): readonly string[] {
  const found: string[] = ['README.md'];
  const walk = (relative: string): void => {
    for (const entry of readdirSync(path.join(ROOT, relative), { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const file = path.join(relative, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith('.md')) found.push(file);
    }
  };
  walk('docs');
  for (const directory of PACKAGE_DIRECTORIES) found.push(`packages/${directory}/README.md`);
  return found;
}

/** The metadata npm adds to every tarball: the only members allowed outside `dist/`. */
const ARCHIVE_METADATA: readonly string[] = ['package.json', 'README.md', 'LICENSE'];

/**
 * Every way one packed member list breaks the archive's shape, as `<path>: <rule>`.
 *
 * The shape is what a consumer's `node_modules` receives, so the assertions are structural: a
 * member is shipped code under `dist/`, metadata npm owns, or it is a defect. Nothing here names a
 * size — a byte budget would fail on a legitimate feature and pass on a stray fixture — and the
 * declaration pairing is what makes `dist` a package a TypeScript consumer can resolve rather than
 * a folder of files. `.js.map` and `.d.ts.map` are not members this function judges: they are the
 * shipped maps, and the build states them deliberately.
 */
function archiveShapeProblems(entries: readonly string[]): readonly string[] {
  const problems: string[] = [];
  for (const entry of entries) {
    if (entry.startsWith('src/')) {
      problems.push(`${entry}: a source file is not shipped`);
      continue;
    }
    if (/(?:^|\/)__tests__\//u.test(entry) || /\.(?:test|spec)\./u.test(entry)) {
      problems.push(`${entry}: a test is not shipped`);
      continue;
    }
    if (/(?:^|\/)(?:__fixtures__|fixtures?)\//u.test(entry)) {
      problems.push(`${entry}: a fixture is not shipped`);
      continue;
    }
    if (entry.endsWith('.tsbuildinfo')) {
      problems.push(`${entry}: incremental build state is not shipped`);
      continue;
    }
    if (!entry.startsWith('dist/') && !ARCHIVE_METADATA.includes(entry)) {
      problems.push(`${entry}: outside dist/ and not package.json, README.md or LICENSE`);
    }
  }

  const scripts = new Set(
    entries.filter((entry) => entry.startsWith('dist/') && entry.endsWith('.js')),
  );
  const declarations = new Set(
    entries.filter((entry) => entry.startsWith('dist/') && entry.endsWith('.d.ts')),
  );
  for (const script of scripts) {
    const declaration = script.replace(/\.js$/u, '.d.ts');
    if (!declarations.has(declaration)) problems.push(`${script}: no declaration beside it`);
  }
  for (const declaration of declarations) {
    const script = declaration.replace(/\.d\.ts$/u, '.js');
    if (!scripts.has(script)) problems.push(`${declaration}: no JavaScript beside it`);
  }
  return problems;
}

/**
 * Every Markdown target in one README that names a file rather than a page on the web.
 *
 * Inline links, images and link definitions share the spelling `](target)`, so one pass reads all
 * three. A target with a scheme (`https:`, `mailto:`) is somebody else's page, and a target that
 * is only a fragment names this document; both are excluded, and what remains is a path relative
 * to the README file.
 */
function fileTargetsIn(readme: string): readonly string[] {
  const targets: string[] = [];
  for (const pattern of [/\]\(([^)\s]+)/gu, /^\[[^\]]+\]:\s*(\S+)/gmu]) {
    for (const match of readme.matchAll(pattern)) {
      const target = match[1];
      if (target === undefined) continue;
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/iu.test(target)) continue;
      targets.push(target);
    }
  }
  return [...new Set(targets)];
}

/**
 * The README links that leave the tarball, as `<link>: <reason>`.
 *
 * The registry renders a README with no repository checkout behind it, so `../../spec/semantics/`
 * resolves against the package page and leads nowhere. A link to a file the tarball carries
 * (`./LICENSE`) is fine and so is an absolute URL; everything else is rewritten to the repository
 * URL, because the documentation is a reason someone adopts the package and a dead link is a
 * reason they do not.
 */
function readmeLinkProblems(directory: PackageDirectory): readonly string[] {
  const entries = new Set(packedEntries(directory));
  const problems: string[] = [];
  for (const target of fileTargetsIn(readmeOf(directory))) {
    const file = target.split('#')[0]?.split('?')[0] ?? '';
    // The README sits at `packages/<directory>/README.md`, so a relative target resolves from
    // there; a target that climbs out of the package is exactly the case this test is for.
    const resolved = path.posix.normalize(path.posix.join(directory, file));
    if (!entries.has(resolved)) problems.push(`${target}: not in the tarball`);
  }
  return problems;
}

/** Every package subpath a document imports, as `<package directory> <door>`. */
function documentedSubpathEntries(): readonly string[] {
  // These are prose documents: the claim is that each published import a page spells resolves, so
  // the page's own text is the artifact being checked, not a structure inferred from it.
  const entries: string[] = [];
  for (const file of documentationFiles()) {
    // A package directory may carry a hyphen (`form-builder`), so the segment is a run of
    // lower-case letters and hyphens; without that the new package's documented doors were
    // invisible to this gate.
    for (const match of readText(file).matchAll(
      /@azx-pbc\/axiom-([a-z][a-z-]*)\/([A-Za-z0-9._/-]+)/g,
    )) {
      const [, directory, subpath] = match;
      if (directory === undefined || subpath === undefined) continue;
      entries.push(`${directory}\t./${subpath}`);
    }
  }
  return [...new Set(entries)].sort();
}

describe('the packaged manifests', () => {
  it('publish one lockstep version, unprivileged, under a single licence', () => {
    for (const directory of PACKAGE_DIRECTORIES) {
      const manifest = manifestOf(directory);

      expect(manifest.name).toBe(packageNameOf(directory));
      expect(manifest.version).toBe(ROOT_VERSION);
      expect(manifest.private).not.toBe(true);
      expect(manifest.license).toBe('MIT');
      expect(manifest.author).toBe(LICENCE_HOLDER);
      expect(manifest.type).toBe('module');
      expect(manifest.publishConfig).toEqual({ access: 'public', provenance: true });
      expect(manifest.repository?.directory).toBe(`packages/${directory}`);
    }
  });

  it('ship dist and the licence, and state the side effects the archive actually has', () => {
    for (const directory of PACKAGE_DIRECTORIES) {
      const manifest = manifestOf(directory);

      expect(manifest.sideEffects).toEqual(EXPECTED_SIDE_EFFECTS[directory]);
      expect(manifest.files).toEqual(['dist', 'LICENSE']);
    }
    // Two packages ship stylesheets, so two may name a side effect; the emitted modules behind
    // those claims are proven effect-free in `test/packaging/side-effects.test.ts`.
    expect(EXPECTED_SIDE_EFFECTS['form-builder']).toEqual(['*.css']);
    expect(EXPECTED_SIDE_EFFECTS['web']).toEqual(['*.css']);
    expect(Object.entries(EXPECTED_SIDE_EFFECTS).filter(([, value]) => value !== false)).toEqual([
      ['web', ['*.css']],
      ['form-builder', ['*.css']],
    ]);
  });

  it(
    'ships the root MIT licence byte for byte, and the archive carries it',
    () => {
      const rootLicence = readText('LICENSE');

      for (const directory of PACKAGE_DIRECTORIES) {
        const relative = `packages/${directory}/LICENSE`;
        const licence = existsSync(path.join(ROOT, relative)) ? readText(relative) : undefined;
        const entries = npmPackedEntries(directory);

        expect(licenceProblems(directory, licence, rootLicence, entries)).toEqual([]);
        // npm always adds these three; a tarball without them is not one a host installs legibly.
        expect(entries).toContain('LICENSE');
        expect(entries).toContain('README.md');
        expect(entries).toContain('package.json');
        expect(manifestOf(directory).files).toContain('LICENSE');
      }
    },
    HANG_GUARD_MS,
  );

  it('planted tampered licence: a package whose licence text differs is refused', () => {
    const rootLicence = readText('LICENSE');
    const tampered = rootLicence.replace('MIT License', 'Apache License, Version 2.0');

    expect(licenceProblems('runtime', tampered, rootLicence, ['LICENSE'])).toEqual([
      'packages/runtime/LICENSE differs from the root LICENSE',
    ]);
    expect(licenceProblems('runtime', undefined, rootLicence, ['README.md'])).toEqual([
      'packages/runtime has no LICENSE',
      'the packages/runtime tarball carries no LICENSE',
    ]);
  });

  it('publishes the metadata a registry page and a consumer read', () => {
    for (const directory of PACKAGE_DIRECTORIES) {
      expect(manifestMetadataProblems(manifestOf(directory))).toEqual([]);
      expect(manifestOf(directory).homepage).toBe(REPOSITORY_URL);
    }

    const descriptions = PACKAGE_DIRECTORIES.map(
      (directory) => manifestOf(directory).description ?? '',
    );
    expect(new Set(descriptions).size).toBe(PACKAGE_DIRECTORIES.length);
    for (const directory of PACKAGE_DIRECTORIES) {
      const manifest = manifestOf(directory);
      // A description that is one word, or the package name, tells a reader nothing. The
      // contract is that one, not a character count: no length is a property of a good sentence.
      const description = (manifest.description ?? '').trim();
      expect(description).not.toBe(manifest.name);
      expect(description.split(/\s+/).length).toBeGreaterThan(1);
    }
  });

  it('planted missing description: a manifest without one fails the metadata contract', () => {
    const { description: _omitted, ...withoutDescription } = manifestOf('runtime');

    expect(manifestMetadataProblems(withoutDescription)).toEqual(['missing description']);
  });

  it(
    'rewrites workspace and catalog protocols in the manifest a publish uploads',
    () => {
      for (const directory of PACKAGE_DIRECTORIES) {
        const published = packedManifest(directory);
        const dependencies = Object.entries(published.dependencies ?? {});

        for (const [name, range] of dependencies) {
          // `workspace:` and `catalog:` are pnpm's protocols; a registry has no meaning for either.
          expect(
            range.startsWith('workspace:') || range.startsWith('catalog:'),
            `${directory}: ${name} leaks ${range}`,
          ).toBe(false);
        }
        for (const sibling of PACKAGE_DIRECTORIES) {
          const range = published.dependencies?.[`@azx-pbc/axiom-${sibling}`];
          if (range !== undefined) expect(range).toBe(published.version);
        }
        // A third-party runtime dependency publishes as a range, never a bare version: a host that
        // already resolved a newer patch must be able to share this one, and an upstream fix must
        // reach consumers without republishing every package. Workspace siblings above stay
        // exact because they ship together, and `make-plural` stays exact because its minor
        // releases carry CLDR plural-rule changes directly.
        for (const [name, range] of dependencies) {
          if (name.startsWith('@azx-pbc/')) continue;
          if (name === 'make-plural') {
            expect(range, `${directory}: ${name} must publish an exact version`).toMatch(
              /^[0-9]+\.[0-9]+\.[0-9]+$/u,
            );
            continue;
          }
          expect(range, `${directory}: ${name} publishes the bare version ${range}`).toMatch(
            /^[\^~]|\s/u,
          );
        }
        expect(published.version).toBe(ROOT_VERSION);
        expect(published.files).toContain('LICENSE');
      }
    },
    HANG_GUARD_MS,
  );

  it('declare the Node range a host must provide, and state the same range in the README', () => {
    const rootFloor = Number.parseInt(
      (manifestAt('package.json').engines?.node ?? '').replace(/\D/g, ''),
      10,
    );
    const ranges = new Set<string>();

    for (const directory of PACKAGE_DIRECTORIES) {
      const manifest = manifestOf(directory);
      const node = manifest.engines?.node;
      if (node === undefined || node === '')
        throw new Error(`${directory} declares no engines.node`);
      ranges.add(node);

      // A package that asked for more than the repository builds on would be untestable here.
      expect(Number.parseInt(node.replace(/\D/g, ''), 10)).toBeLessThanOrEqual(rootFloor);
      expect(readmeOf(directory)).toContain(`Node \`${node}\``);
    }
    // All eight packages that publish one version must also publish one runtime floor.
    expect([...ranges]).toEqual(['>=24']);
  });

  it(
    'publishes README links a reader on the registry can follow',
    () => {
      for (const directory of PACKAGE_DIRECTORIES) {
        expect(readmeLinkProblems(directory), directory).toEqual([]);
      }
    },
    HANG_GUARD_MS,
  );

  it('names one repository account, in every shipped link', () => {
    // The account name is public metadata a reader clicks, and it lived in sixteen places at once.
    // One origin, spelled once, is the only version that cannot half-move: a README that names a
    // different account than its manifest is a fork's leftover.
    const origin = new URL(REPOSITORY_URL);
    const prefix = `${origin.origin}${origin.pathname}`;
    const links = /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/gu;

    for (const directory of PACKAGE_DIRECTORIES) {
      for (const text of [readmeOf(directory), JSON.stringify(manifestOf(directory))]) {
        for (const match of text.matchAll(links)) {
          expect(match[0].startsWith(prefix), `${directory}: ${match[0]}`).toBe(true);
        }
      }
    }
  });

  it('publish exactly the documented doors, and only files under dist', () => {
    for (const directory of PACKAGE_DIRECTORIES) {
      const manifest = manifestOf(directory);
      const doors = entryDoors(manifest);
      const targets = entryTargets(manifest);

      expect([...doors].sort()).toEqual([...EXPECTED_DOORS[directory]].sort());
      expect(doorProblems(manifest, EXPECTED_DOORS[directory])).toEqual([]);
      for (const { target } of targets) {
        expect(target).toMatch(/^\.\/dist\//);
      }
      // A TypeScript consumer must resolve a declaration through every *code* door it may import.
      // An asset door publishes a stylesheet, so it resolves one `default` target and no types
      // condition; naming the asset doors above keeps that from excusing a code door.
      const codeDoors = doors.filter((door) => !ASSET_DOORS.has(door));
      const typedDoors = new Set(
        targets
          .filter(({ condition }) => condition === 'types')
          .map(({ door }) => door)
          .filter((door) => !ASSET_DOORS.has(door)),
      );
      expect([...typedDoors].sort()).toEqual([...codeDoors].sort());
      for (const { door, condition, target } of targets) {
        if (!ASSET_DOORS.has(door)) continue;
        expect(condition, `${directory} ${door}`).toBe('default');
        expect(target, `${directory} ${door}`).toMatch(/^\.\/dist\/.+\.css$/);
      }

      // The manifest is published as metadata beside the code doors, and the tarball carries the
      // file the door names, so `@azx-pbc/axiom-<package>/package.json` resolves for tooling.
      expect(manifest.exports?.[MANIFEST_DOOR]).toBe('./package.json');
      expect(packedEntries(directory)).toContain('package.json');
    }
  });

  it('documents the runtime doors it publishes, and no others', () => {
    const runtime = manifestOf('runtime');
    const documented = documentedRuntimeDoors(readmeOf('runtime'));

    expect(documented).toEqual(EXPECTED_DOORS.runtime);
    expect(entryDoors(runtime)).toEqual(documented);
  });

  it('imports only published doors across the documentation', () => {
    const entries = documentedSubpathEntries().map((entry) => {
      const [directory, door] = entry.split('\t');
      if (directory === undefined || door === undefined) throw new Error(`bad entry ${entry}`);
      return { directory, door };
    });
    const unresolved = entries.filter(
      ({ directory, door }) =>
        !PACKAGE_DIRECTORIES.includes(directory as PackageDirectory) ||
        !entryDoors(manifestOf(directory as PackageDirectory)).includes(door),
    );

    // The documented subpaths are the runtime's payload doors; a renamed door would leave each of
    // these imports unresolved and a new one would have to be published and documented.
    expect(unresolved).toEqual([]);
    expect(entries.map(({ directory, door }) => `${directory} ${door}`)).toEqual([
      'compiler ./testing',
      'form-builder ./rules.css',
      'form-builder ./styles.css',
      'native ./copy',
      'native ./projection',
      'runtime ./cache',
      'runtime ./docs',
      'runtime ./evaluate',
      'runtime ./lookup',
      'runtime ./messages',
      'runtime ./messages/categories',
      'runtime ./testing',
      'web ./format',
      'web ./styles.css',
      'web ./tokens.css',
    ]);
  });

  it(
    'packages every exported entry and every declaration the archive needs',
    () => {
      for (const directory of PACKAGE_DIRECTORIES) {
        const manifest = manifestOf(directory);
        const entries = packedEntries(directory);

        expect(unresolvedTargets(manifest, entries)).toEqual([]);
        // npm always adds these three; a package.json without them is not a tarball a host installs.
        expect(entries).toContain('package.json');
        expect(entries).toContain('README.md');
        expect(entries).toContain('LICENSE');
        for (const { target } of entryTargets(manifest)) {
          const file = target.replace(/^\.\//, '');
          expect(entries).toContain(file);
        }
      }
    },
    HANG_GUARD_MS,
  );

  it(
    'archives only dist code and the declarations that pair with it',
    () => {
      for (const directory of PACKAGE_DIRECTORIES) {
        expect(archiveShapeProblems(packedEntries(directory))).toEqual([]);
      }
    },
    HANG_GUARD_MS,
  );

  it(
    'ships a source map beside every module, and the source each map names',
    () => {
      for (const directory of PACKAGE_DIRECTORIES) {
        const entries = new Set(packedEntries(directory));
        const modules = [...entries].filter(
          (entry) => entry.startsWith('dist/') && entry.endsWith('.js'),
        );

        expect(modules.length, directory).toBeGreaterThan(0);
        for (const module of modules) {
          const text = readText(`packages/${directory}/${module}`);
          const declared = /\/\/# sourceMappingURL=(\S+)/u.exec(text)?.[1];
          // The module states where its map is. A tarball without that map is a debugger request
          // for a file the package never shipped, which reads as a broken package.
          expect(declared, `${directory} ${module}`).toBeDefined();
          const mapPath = path.posix.join(path.posix.dirname(module), declared ?? '');
          expect(entries.has(mapPath), `${directory} ${module} names ${mapPath}`).toBe(true);

          const map: unknown = JSON.parse(readText(`packages/${directory}/${mapPath}`));
          const sources = isRecord(map) ? map['sources'] : undefined;
          const contents = isRecord(map) ? map['sourcesContent'] : undefined;
          // A map whose `sourcesContent` is shorter than `sources` resolves some frames to nothing.
          // The tarball ships the source of every module it ships (MIT), so the map is complete.
          expect(Array.isArray(sources), mapPath).toBe(true);
          expect(Array.isArray(contents), mapPath).toBe(true);
          expect((contents as readonly unknown[]).length, mapPath).toBe(
            (sources as readonly unknown[]).length,
          );
          expect(
            (contents as readonly unknown[]).every(
              (content) => typeof content === 'string' && content !== '',
            ),
            mapPath,
          ).toBe(true);
        }
      }
    },
    HANG_GUARD_MS,
  );

  it(
    'publishes the compiler CLI as an executable entry the archive carries',
    () => {
      const compiler = manifestOf('compiler');

      expect(compiler.bin).toEqual({ 'axiom-cli': './dist/cli.js' });
      expect(packedEntries('compiler')).toContain('dist/cli.js');
      expect(readText('packages/compiler/src/cli.ts').startsWith('#!/usr/bin/env node')).toBe(true);
    },
    HANG_GUARD_MS,
  );

  it('wires the authoring store and UI to the packages they compose through the workspace', () => {
    const builder = manifestOf('builder');

    expect(builder.dependencies?.['@azx-pbc/axiom-runtime']).toBe('workspace:*');
    expect(builder.dependencies?.['@azx-pbc/axiom-compiler']).toBe('workspace:*');
    expect(manifestOf('react').dependencies?.['@azx-pbc/axiom-runtime']).toBe('workspace:*');
    expect(manifestOf('compiler').dependencies?.['@azx-pbc/axiom-runtime']).toBe('workspace:*');

    // The authoring UI holds the store and the runtime as workspace siblings, and React as a peer:
    // a UI package that installed its own React would hand a host two reconcilers.
    // The rule editor is the expression authority's client: it parses, prints and compiles the
    // source an author writes through the compiler's own Expr entry, so the compiler is declared
    // beside the store rather than reached through the builder's transitive edge.
    const formBuilder = manifestOf('form-builder');
    expect(formBuilder.dependencies).toEqual({
      '@azx-pbc/axiom-builder': 'workspace:*',
      '@azx-pbc/axiom-compiler': 'workspace:*',
      '@azx-pbc/axiom-runtime': 'workspace:*',
    });
    expect(formBuilder.peerDependencies).toEqual({ react: '^19.0.0' });
    expect(Object.keys(formBuilder.exports ?? {}).sort()).toEqual(
      ['./package.json', './rules.css', './styles.css', '.'].sort(),
    );
  });
});

describe('planted packaging defects', () => {
  it('a renamed door fails the documented-door contract even when the door count is unchanged', () => {
    const runtime = manifestOf('runtime');
    const { './lookup': lookup, ...rest } = runtime.exports ?? {};
    const renamed: PackageManifest = { ...runtime, exports: { ...rest, './lookups': lookup } };

    // The count is the seductive check: a rename keeps it, so only the exact door list can fail.
    expect(entryDoors(renamed)).toHaveLength(EXPECTED_DOORS.runtime.length);
    expect(doorProblems(renamed, documentedRuntimeDoors(readmeOf('runtime')))).toEqual([
      'documented door ./lookup is not in the exports map',
      'published door ./lookups is not documented',
    ]);
  });

  it('a renamed export target fails resolution against the tarball that ships', () => {
    const runtime = manifestOf('runtime');
    const lookup = runtime.exports?.['./lookup'];
    if (typeof lookup !== 'object' || lookup === null) throw new Error('./lookup is not an object');
    const renamed: PackageManifest = {
      ...runtime,
      exports: {
        ...runtime.exports,
        './lookup': { ...lookup, default: './dist/lookup/index.mjs' },
      },
    };

    // The real tarball carries index.js, so the renamed target is the only unresolved entry.
    expect(unresolvedTargets(renamed, packedEntries('runtime'))).toEqual([
      './lookup default -> ./dist/lookup/index.mjs',
    ]);
    expect(unresolvedTargets(runtime, packedEntries('runtime'))).toEqual([]);
  });

  it('planted stray members fail the archive shape, naming the path and the rule', () => {
    const clean = [
      'LICENSE',
      'README.md',
      'package.json',
      'dist/index.d.ts',
      'dist/index.d.ts.map',
      'dist/index.js',
      'dist/index.js.map',
    ];

    // The pairing and the maps are the shape a real archive states, so the clean list passes.
    expect(archiveShapeProblems(clean)).toEqual([]);
    expect(archiveShapeProblems([...clean, 'src/index.ts'])).toEqual([
      'src/index.ts: a source file is not shipped',
    ]);
    expect(archiveShapeProblems([...clean, 'dist/index.test.js', 'dist/index.test.d.ts'])).toEqual([
      'dist/index.test.js: a test is not shipped',
      'dist/index.test.d.ts: a test is not shipped',
    ]);
    expect(archiveShapeProblems([...clean, 'dist/fixtures/report.json'])).toEqual([
      'dist/fixtures/report.json: a fixture is not shipped',
    ]);
    expect(archiveShapeProblems([...clean, 'dist/index.tsbuildinfo'])).toEqual([
      'dist/index.tsbuildinfo: incremental build state is not shipped',
    ]);
    expect(archiveShapeProblems([...clean, 'notes.txt'])).toEqual([
      'notes.txt: outside dist/ and not package.json, README.md or LICENSE',
    ]);
    expect(archiveShapeProblems([...clean, 'dist/orphan.js'])).toEqual([
      'dist/orphan.js: no declaration beside it',
    ]);
    expect(archiveShapeProblems([...clean, 'dist/orphan.d.ts'])).toEqual([
      'dist/orphan.d.ts: no JavaScript beside it',
    ]);
  });
});
