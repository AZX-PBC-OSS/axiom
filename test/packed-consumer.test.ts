import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * The packed surface, proven by a consumer.
 *
 * The package is installed from the tarball `pnpm pack` produces — not from the workspace — so
 * the proof covers what a host actually receives: `files: ["dist"]` shipping every entry the
 * manifest names, the `exports` map resolving, and `tsc --strict` accepting a consumer that
 * imports the whole hook surface and every exported type. Two cases go further and execute:
 * one composed flow across the packages' newest doors, and the umbrella's re-exports of them,
 * both compiled and run with the host's own Node.
 *
 * React and its types are resolved from the example app's real install rather than fetched: the
 * proof is about this package's declarations, and a second copy of React would prove nothing
 * extra. The temp directory lives under the example so Node's resolution finds that install.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CONSUMER_PARENT = join(ROOT, 'examples', 'web');

/** The per-locale copy doors every renderer publishes, one entry per language. */
const COPY_DOOR_LOCALES = ['en', 'es', 'pt', 'fr', 'ar', 'de', 'it', 'ru', 'zh'] as const;

/**
 * A hang guard for the child `pnpm pack`, `npm` and `tsc` processes, never a latency budget.
 *
 * The assertions read the archive and the compiler's diagnostics, never elapsed time; a slow
 * machine must fail on a real hang instead of on build load.
 */
const HANG_GUARD_MS = 120_000;

interface Packed {
  readonly dir: string;
  readonly cleanup: () => void;
}

/**
 * The summary the composed flow consumer prints, narrowed to the members the assertions read.
 * The consumer prints one JSON line, so the test reads exactly what the packed doors produced.
 */
interface FlowSummary {
  readonly schemaId: string;
  readonly roots: readonly { readonly key: string; readonly required: boolean }[];
  readonly keys: readonly string[];
  readonly fieldIds: readonly string[];
  readonly context: Readonly<Record<string, unknown>> | null;
  readonly missingRootsKind: string | null;
  readonly missing: readonly string[];
  readonly pinnedKind: string;
  readonly tamperedReason: string;
  readonly tamperedTable: string | null;
  readonly digestAgrees: unknown;
  readonly digestRefuses: {
    readonly tableId: string;
    readonly tableVersion: number;
    readonly expected: string;
    readonly actual: string;
  } | null;
  readonly warningRuleId: string;
  readonly warningCount: number;
  readonly snapshotCount: number;
}

/**
 * Every package the consumer proof packs, by the workspace directory that builds it and the npm
 * name `pnpm pack` flattens into the tarball's file name.
 */
const PACKAGE_NAMES: Readonly<Record<string, string>> = {
  axiom: 'axiom',
  runtime: 'axiom-runtime',
  compiler: 'axiom-compiler',
  builder: 'axiom-builder',
  web: 'axiom-web',
  react: 'axiom-react',
  'form-builder': 'axiom-form-builder',
};

const packed = packOnce();
afterAll(() => packed.cleanup());

function packOnce(): Packed {
  const dir = mkdtempSync(join(CONSUMER_PARENT, '.packed-consumer-'));
  const tarballs = join(dir, 'tarballs');
  mkdirSync(tarballs);
  for (const name of ['axiom', 'runtime', 'compiler', 'builder', 'web', 'react', 'form-builder']) {
    execFileSync('pnpm', ['pack', '--pack-destination', tarballs], {
      cwd: join(ROOT, 'packages', name),
      stdio: 'pipe',
      timeout: HANG_GUARD_MS,
    });
  }
  return {
    dir,
    cleanup: () => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function tarballOf(directory: string): string {
  const packageName = PACKAGE_NAMES[directory];
  if (packageName === undefined)
    throw new Error(`no packed package maps the directory ${directory}`);
  // `pnpm pack` flattens the scope into the file name (`@azx-pbc/axiom-runtime` packs as
  // `azx-pbc-axiom-runtime-<version>.tgz`), and the version must follow the name so the bare
  // umbrella's tarball cannot answer a search meant for `axiom-runtime`.
  const marker = new RegExp(`^azx-pbc-${packageName}-\\d`);
  const tarballs = join(packed.dir, 'tarballs');
  const file = readdirSync(tarballs).find((entry) => marker.test(entry));
  if (file === undefined) throw new Error(`pnpm pack produced no tarball for ${directory}`);
  return join(tarballs, file);
}

/** Unpacks one tarball as the package a consumer installs into `node_modules`. */
function install(name: string, tarball: string): void {
  const target = join(packed.dir, 'node_modules', '@azx-pbc', name);
  mkdirSync(target, { recursive: true });
  execFileSync('tar', ['-xzf', tarball, '-C', target, '--strip-components=1'], {
    timeout: HANG_GUARD_MS,
  });
}

/** One workspace package's dependency, linked from the workspace install into the consumer. */
function linkDependency(from: string, name: string): void {
  const to = join(packed.dir, 'node_modules', name);
  // An earlier case in this file may already have linked it; the consumer is one install.
  if (existsSync(to)) return;
  // A missing source is a broken owner path, never a skip: a silently absent link once let a
  // `skipLibCheck: true` case pass with unresolved declaration imports. Fail here, by name.
  if (!existsSync(from)) {
    throw new Error(`no install owns ${name} at ${from}; the link source moved or was pruned`);
  }
  mkdirSync(dirname(to), { recursive: true });
  symlinkSync(realpathSync(from), to, 'dir');
}

/** The version the packed manifest inside one tarball states. */
function packedVersionOf(name: string): string {
  const manifest = execFileSync('tar', ['-xzOf', tarballOf(name), 'package/package.json'], {
    encoding: 'utf8',
    timeout: HANG_GUARD_MS,
  });
  const parsed: unknown = JSON.parse(manifest);
  if (typeof parsed !== 'object' || parsed === null || !('version' in parsed)) {
    throw new Error(`the packed manifest of ${name} states no version`);
  }
  return String(parsed.version);
}

/** The version the root workspace manifest declares, which the four packages publish. */
function rootVersion(): string {
  const parsed: unknown = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || !('version' in parsed)) {
    throw new Error('the root manifest states no version');
  }
  return String(parsed.version);
}

/** Installs the tarballs and linked dependencies one composed consumer resolves. */
function installComposedPackages(): void {
  for (const directory of ['axiom', 'runtime', 'compiler', 'builder', 'react']) {
    const packageName = PACKAGE_NAMES[directory];
    if (packageName === undefined) throw new Error(`no package maps the directory ${directory}`);
    install(packageName, tarballOf(directory));
  }
  for (const [from, dependencies] of [
    ['runtime', ['@noble/hashes', 'decimal.js', 'make-plural']],
    ['compiler', ['@cfworker/json-schema', '@messageformat/parser', 'leven', 'papaparse', 'yaml']],
  ] as const) {
    for (const dependency of dependencies) {
      linkDependency(join(ROOT, 'packages', from, 'node_modules', dependency), dependency);
    }
  }
  // The consumer resolves yaml from its own node_modules link, not the workspace root above it.
  const yamlLink = join(packed.dir, 'node_modules', 'yaml');
  expect(existsSync(yamlLink)).toBe(true);
  expect(realpathSync(yamlLink)).toBe(
    realpathSync(join(ROOT, 'packages', 'compiler', 'node_modules', 'yaml')),
  );
  // The react root and the umbrella load React as a peer at runtime; the example app's real
  // install supplies it, as every other case in this file does for the same reason.
  linkDependency(join(ROOT, 'examples', 'web', 'node_modules', 'react'), 'react');
}

/**
 * Compiles one consumer program under the repository's strict flags, emits it, and runs it with
 * the host's own Node, returning the standard output the program printed.
 */
function compileAndRun(label: string, tsconfig: string, entry: string): string {
  const tsc = join(ROOT, 'node_modules', '.bin', 'tsc');
  try {
    execFileSync(tsc, ['-p', join(packed.dir, tsconfig)], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: HANG_GUARD_MS,
    });
  } catch (error) {
    const failure = error as { readonly stdout?: string; readonly stderr?: string };
    throw new Error(`tsc refused the ${label}:\n${failure.stdout ?? ''}${failure.stderr ?? ''}`);
  }
  return execFileSync(process.execPath, [entry], {
    cwd: packed.dir,
    encoding: 'utf8',
    timeout: HANG_GUARD_MS,
  });
}

describe('the packed consumer', () => {
  it('ships dist/index.d.ts and typechecks the whole hook surface under --strict', () => {
    const reactTarball = tarballOf('react');
    const listing = execFileSync('tar', ['-tzf', reactTarball], {
      encoding: 'utf8',
      timeout: HANG_GUARD_MS,
    });
    expect(listing).toContain('package/dist/index.d.ts');
    expect(listing).toContain('package/dist/useFieldArray.js');

    install('axiom-runtime', tarballOf('runtime'));
    install('axiom-react', reactTarball);
    // The runtime's own dependencies resolve from the workspace's install: the consumer proof
    // is about this package's declarations, not about fetching its dependency tree. The cases
    // in this file share one consumer install, so the link goes through the guarded helper.
    for (const dependency of ['@noble/hashes', 'decimal.js', 'make-plural']) {
      linkDependency(join(ROOT, 'packages', 'runtime', 'node_modules', dependency), dependency);
    }

    writeFileSync(join(packed.dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
    writeFileSync(
      join(packed.dir, 'tsconfig.json'),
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
            lib: ['es2023'],
            types: [],
            noEmit: true,
            skipLibCheck: false,
          },
          include: ['consumer.ts'],
        },
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(join(packed.dir, 'consumer.ts'), CONSUMER, 'utf8');

    const tsc = join(ROOT, 'node_modules', '.bin', 'tsc');
    expect(existsSync(tsc)).toBe(true);
    let reported = '';
    try {
      reported = execFileSync(tsc, ['-p', packed.dir], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: HANG_GUARD_MS,
      });
    } catch (error) {
      // The consumer's compile failure is the assertion: surface tsc's own diagnostics.
      const failure = error as { readonly stdout?: string; readonly stderr?: string };
      throw new Error(
        `tsc refused the packed consumer:\n${failure.stdout ?? ''}${failure.stderr ?? ''}`,
      );
    }
    expect(reported).toBe('');
  }, 120_000);

  it('ships the authoring store and typechecks its whole surface under --strict', () => {
    const builderTarball = tarballOf('builder');
    const listing = execFileSync('tar', ['-tzf', builderTarball], {
      encoding: 'utf8',
      timeout: HANG_GUARD_MS,
    });
    expect(listing).toContain('package/dist/index.d.ts');
    expect(listing).not.toContain('.tsbuildinfo');
    expect(listing).not.toContain('package/src/');

    install('axiom-runtime', tarballOf('runtime'));
    install('axiom-compiler', tarballOf('compiler'));
    install('axiom-builder', builderTarball);
    // The packages' own dependencies resolve from the workspace's install: the consumer proof is
    // about these packages' declarations, not about fetching their dependency trees.
    for (const [from, dependencies] of [
      ['runtime', ['@noble/hashes', 'decimal.js', 'make-plural']],
      [
        'compiler',
        ['@cfworker/json-schema', '@messageformat/parser', 'leven', 'papaparse', 'yaml'],
      ],
    ] as const) {
      for (const dependency of dependencies) {
        linkDependency(join(ROOT, 'packages', from, 'node_modules', dependency), dependency);
      }
    }

    writeFileSync(join(packed.dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
    writeFileSync(
      join(packed.dir, 'tsconfig.json'),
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
            lib: ['es2023'],
            types: [],
            noEmit: true,
            skipLibCheck: false,
          },
          include: ['consumer-builder.ts'],
        },
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(join(packed.dir, 'consumer-builder.ts'), BUILDER_CONSUMER, 'utf8');

    const tsc = join(ROOT, 'node_modules', '.bin', 'tsc');
    let reported = '';
    try {
      reported = execFileSync(tsc, ['-p', packed.dir], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: HANG_GUARD_MS,
      });
    } catch (error) {
      const failure = error as { readonly stdout?: string; readonly stderr?: string };
      throw new Error(
        `tsc refused the packed builder consumer:\n${failure.stdout ?? ''}${failure.stderr ?? ''}`,
      );
    }
    expect(reported).toBe('');
  }, 120_000);

  it('ships the authoring surfaces and refuses the deleted composition', () => {
    const formBuilderTarball = tarballOf('form-builder');
    const listing = execFileSync('tar', ['-tzf', formBuilderTarball], {
      encoding: 'utf8',
      timeout: HANG_GUARD_MS,
    });
    expect(listing).toContain('package/dist/index.d.ts');
    expect(listing).toContain('package/dist/styles.css');
    expect(listing).not.toContain('package/src/');
    // Gone from the archive, not merely off the door: an incremental build leaves a deleted
    // module's output in `dist/`, so the shipped tarball is what this asserts.
    for (const removed of ['FormBuilder', 'FormCanvas', 'FieldPalette', 'FieldInspector']) {
      expect(listing, `${removed} left no module in dist`).not.toContain(
        `package/dist/${removed}.js`,
      );
    }
    expect(listing).not.toContain('package/dist/canvas/');
    expect(listing).not.toContain('package/dist/palette/');

    install('axiom-runtime', tarballOf('runtime'));
    install('axiom-compiler', tarballOf('compiler'));
    install('axiom-builder', tarballOf('builder'));
    install('axiom-react', tarballOf('react'));
    install('axiom-form-builder', formBuilderTarball);
    for (const [from, dependencies] of [
      ['runtime', ['@noble/hashes', 'decimal.js', 'make-plural']],
      [
        'compiler',
        ['@cfworker/json-schema', '@messageformat/parser', 'leven', 'papaparse', 'yaml'],
      ],
    ] as const) {
      for (const dependency of dependencies) {
        linkDependency(join(ROOT, 'packages', from, 'node_modules', dependency), dependency);
      }
    }
    linkDependency(join(ROOT, 'examples', 'web', 'node_modules', 'react'), 'react');
    linkDependency(
      join(ROOT, 'examples', 'web', 'node_modules', '@types', 'react'),
      '@types/react',
    );

    writeFileSync(join(packed.dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
    writeFileSync(join(packed.dir, 'consumer-form-builder.tsx'), FORM_BUILDER_CONSUMER, 'utf8');
    writeFileSync(join(packed.dir, 'consumer-removed.tsx'), REMOVED_COMPOSITION_CONSUMER, 'utf8');

    const compilerOptions = {
      strict: true,
      noUncheckedIndexedAccess: true,
      exactOptionalPropertyTypes: true,
      noImplicitOverride: true,
      noPropertyAccessFromIndexSignature: true,
      verbatimModuleSyntax: true,
      module: 'nodenext',
      moduleResolution: 'nodenext',
      target: 'es2023',
      lib: ['es2023', 'dom', 'dom.iterable'],
      jsx: 'react-jsx',
      types: [],
      noEmit: true,
      // The proof is about this package's declarations. React's own `.d.ts` is not this
      // repository's to fix, and the web consumer above skips it for the same reason.
      skipLibCheck: true,
    };
    const tsc = join(ROOT, 'node_modules', '.bin', 'tsc');
    const project = (name: string, include: string): string => {
      const file = join(packed.dir, name);
      writeFileSync(file, JSON.stringify({ compilerOptions, include: [include] }, null, 2), 'utf8');
      return file;
    };

    // The positive half: a host that mounts the surfaces compiles against the tarball under the
    // repository's strict flags, with React's types resolved from the example's real install.
    try {
      const reported = execFileSync(
        tsc,
        ['-p', project('tsconfig.form-builder.json', 'consumer-form-builder.tsx')],
        {
          cwd: ROOT,
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: HANG_GUARD_MS,
        },
      );
      expect(reported).toBe('');
    } catch (error) {
      const failure = error as { readonly stdout?: string; readonly stderr?: string };
      throw new Error(
        `tsc refused the packed authoring-surfaces consumer:\n${failure.stdout ?? ''}${failure.stderr ?? ''}`,
      );
    }

    // The negative half: the composition this package deleted does not compile, by name, so a
    // host that followed an old README learns it from the compiler rather than from prose.
    let refused = '';
    try {
      execFileSync(
        tsc,
        ['-p', project('tsconfig.form-builder-removed.json', 'consumer-removed.tsx')],
        {
          cwd: ROOT,
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: HANG_GUARD_MS,
        },
      );
    } catch (error) {
      const failure = error as { readonly stdout?: string; readonly stderr?: string };
      refused = `${failure.stdout ?? ''}${failure.stderr ?? ''}`;
    }
    for (const removed of ['FormBuilder', 'FormCanvas', 'FieldPalette', 'FieldInspector']) {
      expect(refused).toContain(`has no exported member '${removed}'`);
    }
  }, 120_000);

  it('compiles a complete Record<Control, …> adapter against the packed renderer', () => {
    const webTarball = tarballOf('web');
    const listing = execFileSync('tar', ['-tzf', webTarball], {
      encoding: 'utf8',
      timeout: HANG_GUARD_MS,
    });
    expect(listing).toContain('package/dist/index.d.ts');
    expect(listing).toContain('package/dist/styles.css');
    expect(listing).toContain('package/dist/tokens.css');
    expect(listing).not.toContain('package/src/');

    install('axiom-runtime', tarballOf('runtime'));
    install('axiom-react', tarballOf('react'));
    install('axiom-web', webTarball);
    for (const dependency of ['@noble/hashes', 'decimal.js', 'make-plural']) {
      linkDependency(join(ROOT, 'packages', 'runtime', 'node_modules', dependency), dependency);
    }
    linkDependency(join(ROOT, 'examples', 'web', 'node_modules', 'react'), 'react');
    linkDependency(join(ROOT, 'examples', 'web', 'node_modules', 'react-dom'), 'react-dom');
    linkDependency(
      join(ROOT, 'examples', 'web', 'node_modules', '@types', 'react'),
      '@types/react',
    );
    linkDependency(
      join(ROOT, 'examples', 'web', 'node_modules', '@types', 'react-dom'),
      '@types/react-dom',
    );
    linkDependency(
      join(ROOT, 'packages', 'web', 'node_modules', 'react-day-picker'),
      'react-day-picker',
    );
    // The catalogue's declarations type their calendar member through `date-fns`, which the web
    // package's own install owns; the root has no copy for a link to reach.
    linkDependency(join(ROOT, 'packages', 'web', 'node_modules', 'date-fns'), 'date-fns');

    writeFileSync(join(packed.dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
    writeFileSync(
      join(packed.dir, 'tsconfig.json'),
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
            lib: ['es2023', 'dom', 'dom.iterable'],
            jsx: 'react-jsx',
            types: [],
            noEmit: true,
            skipLibCheck: true,
          },
          include: ['consumer-web.tsx'],
        },
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(join(packed.dir, 'consumer-web.tsx'), WEB_CONSUMER, 'utf8');

    const tsc = join(ROOT, 'node_modules', '.bin', 'tsc');
    let reported = '';
    try {
      reported = execFileSync(tsc, ['-p', packed.dir], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: HANG_GUARD_MS,
      });
    } catch (error) {
      const failure = error as { readonly stdout?: string; readonly stderr?: string };
      throw new Error(
        `tsc refused the packed web consumer:\n${failure.stdout ?? ''}${failure.stderr ?? ''}`,
      );
    }
    expect(reported).toBe('');
  }, 120_000);

  it('ships every per-locale copy door and typechecks it under nodenext and bundler', () => {
    const reactTarball = tarballOf('react');
    const webTarball = tarballOf('web');
    const reactListing = execFileSync('tar', ['-tzf', reactTarball], {
      encoding: 'utf8',
      timeout: HANG_GUARD_MS,
    });
    const webListing = execFileSync('tar', ['-tzf', webTarball], {
      encoding: 'utf8',
      timeout: HANG_GUARD_MS,
    });
    expect(reactListing).toContain('package/dist/copy/mechanics.d.ts');
    expect(webListing).toContain('package/dist/copy.d.ts');
    for (const locale of COPY_DOOR_LOCALES) {
      expect(reactListing, `${locale} declaration in the react tarball`).toContain(
        `package/dist/copy/${locale}.d.ts`,
      );
      expect(webListing, `${locale} declaration in the web tarball`).toContain(
        `package/dist/copy/${locale}.d.ts`,
      );
    }

    install('axiom-runtime', tarballOf('runtime'));
    install('axiom-react', reactTarball);
    install('axiom-web', webTarball);
    for (const dependency of ['@noble/hashes', 'decimal.js', 'make-plural']) {
      linkDependency(join(ROOT, 'packages', 'runtime', 'node_modules', dependency), dependency);
    }
    linkDependency(join(ROOT, 'examples', 'web', 'node_modules', 'react'), 'react');
    linkDependency(
      join(ROOT, 'examples', 'web', 'node_modules', '@types', 'react'),
      '@types/react',
    );
    // The web catalogue's declarations type their calendar member through `date-fns`, which the
    // web package's own install owns: this link is what makes `date-fns/locale` resolvable for a
    // consumer whose tsconfig checks the declaration files it reaches (`skipLibCheck: false`).
    linkDependency(join(ROOT, 'packages', 'web', 'node_modules', 'date-fns'), 'date-fns');

    writeFileSync(join(packed.dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
    writeFileSync(join(packed.dir, 'consumer-copy-doors.ts'), COPY_DOORS_CONSUMER, 'utf8');

    // Two projects over the same consumer file: the doors must resolve through the exports map
    // under the resolution a Node host sees (`nodenext`) and the one a bundler host sees
    // (`preserve` implies bundler resolution for this compiler).
    const project = (name: string, module: string, resolution: string): string => {
      const file = join(packed.dir, name);
      writeFileSync(
        file,
        JSON.stringify(
          {
            compilerOptions: {
              strict: true,
              noUncheckedIndexedAccess: true,
              exactOptionalPropertyTypes: true,
              noImplicitOverride: true,
              noPropertyAccessFromIndexSignature: true,
              verbatimModuleSyntax: true,
              module,
              moduleResolution: resolution,
              target: 'es2023',
              lib: ['es2023'],
              types: [],
              noEmit: true,
              skipLibCheck: false,
            },
            include: ['consumer-copy-doors.ts'],
          },
          null,
          2,
        ),
        'utf8',
      );
      return file;
    };

    const tsc = join(ROOT, 'node_modules', '.bin', 'tsc');
    for (const [name, module, resolution] of [
      ['tsconfig.json', 'nodenext', 'nodenext'],
      ['tsconfig.copy-doors-bundler.json', 'preserve', 'bundler'],
    ] as const) {
      try {
        const reported = execFileSync(tsc, ['-p', project(name, module, resolution)], {
          cwd: ROOT,
          encoding: 'utf8',
          stdio: 'pipe',
          timeout: HANG_GUARD_MS,
        });
        expect(reported, `${resolution} reported diagnostics`).toBe('');
      } catch (error) {
        const failure = error as { readonly stdout?: string; readonly stderr?: string };
        throw new Error(
          `tsc refused the packed copy-door consumer under ${resolution}:\n${failure.stdout ?? ''}${failure.stderr ?? ''}`,
        );
      }
    }
  }, 120_000);

  it('packs one lockstep version and resolves every public entry door', () => {
    const directories = ['runtime', 'compiler', 'react', 'builder', 'web', 'form-builder', 'axiom'];
    const versions = directories.map((name) => packedVersionOf(name));
    // One version across every packed manifest, and the one the workspace declares: a consumer
    // that installs them all is installing one release, not several that happen to work.
    expect([...new Set(versions)]).toEqual([rootVersion()]);

    for (const directory of directories) {
      const packageName = PACKAGE_NAMES[directory];
      if (packageName === undefined) throw new Error(`no package maps the directory ${directory}`);
      install(packageName, tarballOf(directory));
    }
    for (const dependency of ['@noble/hashes', 'decimal.js', 'make-plural']) {
      linkDependency(join(ROOT, 'packages', 'runtime', 'node_modules', dependency), dependency);
    }
    for (const dependency of [
      '@cfworker/json-schema',
      '@messageformat/parser',
      'leven',
      'papaparse',
      'yaml',
    ]) {
      linkDependency(join(ROOT, 'packages', 'compiler', 'node_modules', dependency), dependency);
    }
    linkDependency(join(ROOT, 'examples', 'web', 'node_modules', 'react'), 'react');

    writeFileSync(join(packed.dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
    writeFileSync(
      join(packed.dir, 'tsconfig.json'),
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
            lib: ['es2023'],
            types: [],
            noEmit: true,
            skipLibCheck: false,
          },
          include: ['consumer-entries.ts'],
        },
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(join(packed.dir, 'consumer-entries.ts'), ENTRY_CONSUMER, 'utf8');

    const tsc = join(ROOT, 'node_modules', '.bin', 'tsc');
    let reported = '';
    try {
      reported = execFileSync(tsc, ['-p', packed.dir], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: HANG_GUARD_MS,
      });
    } catch (error) {
      const failure = error as { readonly stdout?: string; readonly stderr?: string };
      throw new Error(
        `tsc refused the packed entry consumer:\n${failure.stdout ?? ''}${failure.stderr ?? ''}`,
      );
    }
    expect(reported).toBe('');
  }, 120_000);

  it('runs one composed consumer flow across the new doors of all four packages', () => {
    // The new doors' declarations must ship, not merely resolve in the workspace.
    const runtimeListing = execFileSync('tar', ['-tzf', tarballOf('runtime')], {
      encoding: 'utf8',
      timeout: HANG_GUARD_MS,
    });
    expect(runtimeListing).toContain('package/dist/lookup/index.d.ts');
    expect(runtimeListing).toContain('package/dist/cache/index.d.ts');
    const builderListing = execFileSync('tar', ['-tzf', tarballOf('builder')], {
      encoding: 'utf8',
      timeout: HANG_GUARD_MS,
    });
    expect(builderListing).toContain('package/dist/source.d.ts');

    installComposedPackages();
    writeFileSync(join(packed.dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
    writeFileSync(
      join(packed.dir, 'tsconfig.flow.json'),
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
            types: [],
            noEmit: false,
            outDir: 'flow',
            rootDir: '.',
          },
          include: ['consumer-flow.ts'],
        },
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(join(packed.dir, 'consumer-flow.ts'), FLOW_CONSUMER, 'utf8');

    const printed = compileAndRun(
      'packed flow consumer',
      'tsconfig.flow.json',
      'flow/consumer-flow.js',
    );
    const summary: FlowSummary = JSON.parse(printed);

    // The whole flow, asserted at once: one draft read from YAML, one artifact compiled from it,
    // the declarations it declares, the strict admissions of context and pins, and the warnings
    // the evaluated state projects.
    expect(summary).toEqual({
      schemaId: 'packed_flow',
      roots: [
        { key: 'region', required: true },
        { key: 'survey.channel', required: false },
      ],
      keys: ['region', 'survey.channel'],
      fieldIds: ['f_service', 'f_note'],
      context: { region: 'north', 'survey.channel': 'web' },
      missingRootsKind: 'required_roots_missing',
      missing: ['region'],
      pinnedKind: 'admitted',
      tamperedReason: 'table_digest_mismatch',
      tamperedTable: 't_price',
      digestAgrees: null,
      digestRefuses: {
        tableId: 't_price',
        tableVersion: 1,
        expected: summary.digestRefuses?.expected,
        actual: summary.digestRefuses?.actual,
      },
      warningRuleId: 'r_service_offer',
      warningCount: 1,
      snapshotCount: 1,
    });
    // The refusal carries both digests as the pinned hex the doors compute, and they differ.
    expect(summary.digestRefuses?.expected).toMatch(/^[0-9a-f]{64}$/);
    expect(summary.digestRefuses?.actual).toMatch(/^[0-9a-f]{64}$/);
    expect(summary.digestRefuses?.expected).not.toBe(summary.digestRefuses?.actual);
  }, 120_000);

  it('re-exports the new doors through the umbrella by reference and type, without collision', () => {
    installComposedPackages();
    writeFileSync(join(packed.dir, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');
    writeFileSync(
      join(packed.dir, 'tsconfig.umbrella.json'),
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
            types: [],
            noEmit: false,
            outDir: 'umbrella',
            rootDir: '.',
          },
          include: ['consumer-umbrella.ts'],
        },
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(join(packed.dir, 'consumer-umbrella.ts'), UMBRELLA_CONSUMER, 'utf8');

    const printed = compileAndRun(
      'packed umbrella consumer',
      'tsconfig.umbrella.json',
      'umbrella/consumer-umbrella.js',
    );
    // Every member true: the umbrella's names are the runtime's and React's own functions and
    // types, so an ambiguous `export *` that silently dropped a name fails here by name.
    expect(JSON.parse(printed)).toEqual({
      declaredContextRootType: true,
      admissionType: true,
      refusalType: true,
      formStateType: true,
      presentationType: true,
      declaredContextRoots: true,
      declaredContextKeys: true,
      declaredFieldIds: true,
      admitContextRoots: true,
      deriveFormWarnings: true,
      ruleTargetFieldMapOf: true,
    });
  }, 120_000);
});

/**
 * A consumer that replaces every control through the published slot map.
 *
 * The compile is the proof: a host types its design system as `Record<Control, ControlComponent>`
 * and assigns it to `ControlComponents`, the two capture hints are separate keys, and a key that
 * is not a `Control` is refused rather than silently dropped.
 */
const WEB_CONSUMER = `
import { FormProvider } from '@azx-pbc/axiom-react';
import {
  ControlComponentsContext,
  FormCopyContext,
  HostActionsContext,
  RenderedForm,
  formCopy,
} from '@azx-pbc/axiom-web';
import type {
  ControlComponent,
  ControlComponentProps,
  ControlComponents,
  FormCopy,
  HostActions,
  LayoutComponents,
} from '@azx-pbc/axiom-web';
import type { Control } from '@azx-pbc/axiom-runtime';

const everyControl = {
  text: (_props: ControlComponentProps) => null,
  textarea: (_props: ControlComponentProps) => null,
  email: (_props: ControlComponentProps) => null,
  phone: (_props: ControlComponentProps) => null,
  url: (_props: ControlComponentProps) => null,
  password: (_props: ControlComponentProps) => null,
  barcode: (_props: ControlComponentProps) => null,
  select: (_props: ControlComponentProps) => null,
  radio: (_props: ControlComponentProps) => null,
  checkbox: (_props: ControlComponentProps) => null,
  combobox: (_props: ControlComponentProps) => null,
  switch: (_props: ControlComponentProps) => null,
  integer: (_props: ControlComponentProps) => null,
  decimal: (_props: ControlComponentProps) => null,
  money: (_props: ControlComponentProps) => null,
  quantity: (_props: ControlComponentProps) => null,
  duration: (_props: ControlComponentProps) => null,
  date: (_props: ControlComponentProps) => null,
  datetime: (_props: ControlComponentProps) => null,
  time: (_props: ControlComponentProps) => null,
  slider: (_props: ControlComponentProps) => null,
  media_capture: (_props: ControlComponentProps) => null,
  signature_capture: (_props: ControlComponentProps) => null,
  multiselect: (_props: ControlComponentProps) => null,
  rank: (_props: ControlComponentProps) => null,
  tags: (_props: ControlComponentProps) => null,
  rating: (_props: ControlComponentProps) => null,
  likert: (_props: ControlComponentProps) => null,
  percentage: (_props: ControlComponentProps) => null,
  timeslot: (_props: ControlComponentProps) => null,
  address: (_props: ControlComponentProps) => null,
  map: (_props: ControlComponentProps) => null,
} satisfies Readonly<Record<Control, ControlComponent>>;

const slots: ControlComponents = everyControl;
const withCaptures: ControlComponents = {
  ...everyControl,
  signature: (_props: ControlComponentProps) => null,
  media: (_props: ControlComponentProps) => null,
};

// A key that is not a Control and not a capture hint is refused.
// @ts-expect-error an unknown control slot is not part of the map
const refused: ControlComponents = { not_a_control: () => null };

const containers: LayoutComponents = {
  section: ({ children }) => <>{children}</>,
  records: ({ children }) => <>{children}</>,
  // @ts-expect-error a field is a control, not a container slot
  field: ({ children }) => <>{children}</>,
};

const copy: FormCopy = formCopy('en');
const actions: HostActions = { nativeMultiSelect: true, nativeTimeslot: true };

export function Page({
  compiled,
  record,
}: Parameters<typeof FormProvider>[0] extends { compiled: infer C; initialValues: infer R }
  ? { readonly compiled: C; readonly record: R }
  : never) {
  return (
    <ControlComponentsContext.Provider value={withCaptures}>
      <HostActionsContext.Provider value={actions}>
        <FormCopyContext.Provider value={copy}>
          <FormProvider compiled={compiled} initialValues={record} valueDisplay={copy.display}>
            <RenderedForm fields={compiled.fields} translate={(key) => key} layout={containers} />
          </FormProvider>
        </FormCopyContext.Provider>
      </HostActionsContext.Provider>
    </ControlComponentsContext.Provider>
  );
}

export const used = { slots, refused };
`;

/**
 * A consumer that imports every public entry door of the four packed packages.
 *
 * One import per door, so a tarball that ships a declaration the manifest names but cannot
 * resolve fails here rather than in a host's first build.
 */
const ENTRY_CONSUMER = `
import { evaluate } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { formatMessage } from '@azx-pbc/axiom-runtime/messages';
import { cardinalCategories } from '@azx-pbc/axiom-runtime/messages/categories';
import { WALKING_SKELETON_BUILTINS } from '@azx-pbc/axiom-runtime/docs';
import { compile } from '@azx-pbc/axiom-compiler';
import { FormProvider } from '@azx-pbc/axiom-react';
import { createAuthoringStore } from '@azx-pbc/axiom-builder';

export function consume(artifact: Parameters<typeof evaluate>[0]) {
  createAuthoringStore({
    schemaId: 'entry_consumer',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [],
    layout: [],
    messages: {},
  });
  const loaded = new MemoryLookupStore([]);
  return {
    compiled: compile(JSON.stringify({ schemaId: 'entry_consumer', schemaVersion: 1, exprVersion: 1, fields: [] })),
    report: evaluate(artifact, { values: {} }, {}),
    admission: admitOfflineArtifact,
    format: formatMessage,
    categories: cardinalCategories('en'),
    builtins: WALKING_SKELETON_BUILTINS.length,
    store: loaded,
    provider: FormProvider,
  };
}
`;

/**
 * A consumer that binds one control of each hook and names every exported type.
 *
 * The hooks are called from a plain function because this file is never rendered: `tsc` is the
 * proof, and a React tree here would add nothing to the declarations it checks.
 */
const CONSUMER = `
import {
  AccessSourceError,
  DEFAULT_OPTION_PAGE_SIZE,
  FormProvider,
  getInputHints,
  seededIdFactory,
  useAsyncOptions,
  useBufferedInput,
  useField,
  useFieldArray,
  useFormatMessage,
  useForm,
  useFormHandle,
  useFormState,
  useGate,
  useLayout,
  useLayoutNode,
  useMessage,
  useSection,
  useStep,
  useWatch,
  useWizard,
} from '@azx-pbc/axiom-react';
import type { OptionValue } from '@azx-pbc/axiom-runtime';
import type {
  AccessFieldError,
  AsyncOptionList,
  BufferedFormat,
  BufferedInput,
  CardinalityFieldError,
  DeclaredMessageValue,
  FieldA11y,
  FieldArray,
  FieldArrayControls,
  FieldArrayMutations,
  FieldArrayView,
  FieldComputation,
  FieldError,
  FieldMessage,
  FieldProps,
  FormHandle,
  FormProviderProps,
  FormSummary,
  FormatContract,
  FormatValue,
  GateFieldError,
  GateView,
  InputHints,
  InvalidValueFieldError,
  LayoutSlice,
  MessageArgument,
  MessageFormatter,
  MessageValueKind,
  NativeAutoCapitalize,
  NativeInputHints,
  NativeKeyboardType,
  NativeTextContentType,
  OptionBasis,
  OptionControls,
  OptionLoader,
  OptionPageState,
  OptionRequest,
  ParseOutcome,
  PublishTrace,
  RequiredFieldError,
  RowRef,
  RuleFieldError,
  ScreenFieldError,
  StepState,
  ShowErrorsPolicy,
  WebInputHints,
  WebInputMode,
  WebInputType,
  Wizard,
} from '@azx-pbc/axiom-react';

export function consume(fieldId: string, rowKey: string): {
  readonly props: FieldProps;
  readonly array: FieldArray;
  readonly buffer: BufferedInput;
  readonly options: AsyncOptionList;
  readonly gate: GateView | undefined;
  readonly layout: readonly import('@azx-pbc/axiom-runtime').LayoutNodeView[];
  readonly node: LayoutSlice;
  readonly section: LayoutSlice;
  readonly wizard: Wizard;
  readonly step: StepState;
  readonly message: string;
  readonly format: MessageFormatter;
  readonly hints: InputHints;
} {
  const form: FormHandle = useForm();
  const handleAlias: FormHandle = useFormHandle();
  const value = useWatch(fieldId);
  const summary: FormSummary = useFormState();
  const props: FieldProps = useField(fieldId, rowKey);
  const array: FieldArray = useFieldArray(fieldId);
  const controls: FieldArrayControls = array;
  const mutations: FieldArrayMutations = array.mutations;
  const rows: readonly RowRef[] = array.rows;
  const view: FieldArrayView = array;
  const format: BufferedFormat = { kind: 'decimal' };
  const buffer: BufferedInput = useBufferedInput(fieldId, format, rowKey);
  const loader: OptionLoader = async (request: OptionRequest) => ({
    items: [{ value: 'a', labelKey: 'label.a' }],
    nextCursor: null,
  });
  const options: AsyncOptionList = useAsyncOptions(fieldId, rowKey, DEFAULT_OPTION_PAGE_SIZE);
  const optionControls: OptionControls = options;
  const pageState: OptionPageState = options;
  const basis: OptionBasis = {
    fieldId,
    sourceId: 's',
    dependsOn: {},
    context: {},
    readable: true,
    signature: 'x',
  };
  const offered: OptionValue = { value: 'a' };
  const gate: GateView | undefined = useGate();
  const layout = useLayout();
  const node: LayoutSlice = useLayoutNode(layout[0]?.nodeId ?? 'layout[0]');
  const section: LayoutSlice = useSection('sec');
  const wizard: Wizard = useWizard();
  const step: StepState = useStep('w_one');
  const message: string = useMessage('message.key', { count: 1 });
  const formatMessage: MessageFormatter = useFormatMessage('en', (name, value, kind) =>
    kind === 'money' ? String(value) : undefined,
  );
  const hints: InputHints = getInputHints('decimal');
  const native: NativeInputHints = hints.native;
  const nativeAutoCapitalize: NativeAutoCapitalize = native.autoCapitalize;
  const nativeKeyboard: NativeKeyboardType = native.keyboardType;
  const nativeTextContent: NativeTextContentType = native.textContentType;
  const web: WebInputHints = hints.web;
  const webInputMode: WebInputMode = 'text';
  const webInputType: WebInputType = web.type;
  const providerProps: FormProviderProps = {
    compiled: { schemaId: 'consumer', schemaVersion: 1, exprVersion: 1, fields: [] },
    initialValues: {},
    idFactory: seededIdFactory('consumer'),
    rowManifest: {},
    optionSources: { s: loader },
  };
  const display: ShowErrorsPolicy = 'touched';
  const errors: readonly FieldError[] = props.errors;
  const kinds: readonly FieldError['kind'][] = errors.map((error) => error.kind);
  const cardinality: CardinalityFieldError = {
    kind: 'cardinality',
    blocking: true,
    status: 'FAIL',
    bound: 'minItems',
    count: 0,
    limit: 1,
  };
  const a11y: FieldA11y = props.a11y;
  const computation: FieldComputation = props.computation;
  const messages: readonly FieldMessage[] = props.messages;
  const trace: PublishTrace = {
    bindings: [],
    arrays: [],
    ruleEvaluations: {},
    recordChanged: false,
  };
  const source: AccessSourceError = new AccessSourceError();
  const declared: DeclaredMessageValue = { value: 'x', descriptor: 'text' };
  const argument: MessageArgument = declared;
  const descriptor: MessageValueKind = declared.descriptor;
  const parsed: ParseOutcome = { kind: 'partial' };
  const contract: FormatContract = { format: { kind: 'money' }, currency: 'USD', scale: 2 };
  const port: FormatValue = (name, value, kind) => (kind === 'date' ? String(value) : undefined);
  void [
    form, handleAlias, value, summary, controls, mutations, rows, view, loader, optionControls,
    pageState, basis, gate, node, section, wizard, step, native, web, display, kinds, a11y,
    computation, messages, trace, source, argument, descriptor, parsed, contract, port, offered,
    nativeAutoCapitalize, nativeKeyboard, nativeTextContent, webInputMode, webInputType,
    providerProps, FormProvider, cardinality,
  ];
  return {
    props, array, buffer, options, gate, layout, node, section, wizard, step, message,
    format: formatMessage, hints,
  };
}
`;

/**
 * A consumer that authors a document and names every exported builder type.
 *
 * It is never rendered or executed: `tsc` is the proof, and every call is written so the declared
 * types are exercised — the command union, the store's outcomes, the refusal vocabulary, the
 * translation work list and the opaque preview handle.
 */
const BUILDER_CONSUMER = `
import {
  AuthoringError,
  FIELD_PALETTE,
  HISTORY_LIMIT,
  compilePreview,
  createAuthoringStore,
  createEmptySchema,
  diagnosticCardField,
  documentTextLocale,
  exportMissingTranslations,
  fieldCards,
  fieldDeclarationMessageKeys,
  fieldMessageKey,
  gateItemMessageKey,
  messageCardFieldIds,
  importTranslations,
  documentIndex,
  emitVisual,
  optionAvailabilityMessageKey,
  optionMessageKey,
  projectRule,
  referencesOf,
  ruleMessageKey,
  screenReasonMessageKey,
  serializeDocument,
  suggestFieldId,
  suggestionMessageKey,
  titleMessageKey,
  toVisual,
  translationGaps,
  unattachedDiagnostics,
} from '@azx-pbc/axiom-builder';
import type {
  AddFieldSpec,
  AddOptionSpec,
  AddRecordArraySpec,
  AddRuleSpec,
  AuthoringAnnotations,
  AuthoringCatalogue,
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringItem,
  AuthoringLayoutNode,
  AuthoringOption,
  AuthoringRefusal,
  AuthoringRefusalCode,
  AuthoringRowKey,
  AuthoringRule,
  AuthoringRuleKind,
  AuthoringState,
  AuthoringStore,
  AuthoringStoreOptions,
  CardContext,
  ClampedField,
  CreateSchemaOptions,
  DispatchEffects,
  DispatchOutcome,
  FieldCard,
  FieldPaletteEntry,
  GateItemSpec,
  HistoryOutcome,
  HistoryRefusal,
  LayoutPath,
  MemberFieldSpec,
  MemberSpec,
  MissingTranslation,
  PreviewCandidate,
  PreviewCompileResult,
  PreviewEngine,
  PreviewFieldExplanation,
  PreviewEngineConfig,
  PreviewFailure,
  PreviewOptions,
  PreviewSuccess,
  PublishedBaseline,
  ScalarPrimitive,
  TranslationEntry,
  TranslationGap,
  TranslationImport,
  VisualExpr,
} from '@azx-pbc/axiom-builder';

export function consume(): readonly string[] {
  const options: CreateSchemaOptions = {
    schemaId: 'measure_form',
    defaultLocale: 'en',
    locales: ['en', 'es'],
  };
  const document: AuthoringDocument = createEmptySchema(options);
  const storeOptions: AuthoringStoreOptions = { published: { schemaVersion: 1, fields: [] } };
  const store: AuthoringStore = createAuthoringStore(document, storeOptions);
  const field: AddFieldSpec = {
    fieldId: suggestFieldId('Measure'),
    label: 'Measure',
    primitive: 'decimal',
    control: 'decimal',
    colSpan: 1,
    parent: [0] as LayoutPath,
    annotations: { pii: false } as AuthoringAnnotations,
  };
  const command: AuthoringCommand = { kind: 'addField', field };
  const outcome: DispatchOutcome = store.dispatch(command);
  const effects: DispatchEffects | undefined = outcome.ok ? outcome.effects : undefined;
  const clamped: readonly ClampedField[] = effects?.clamped ?? [];
  const refusal: AuthoringRefusal | undefined = outcome.ok ? undefined : outcome.refusal;
  const code: AuthoringRefusalCode | undefined = refusal?.code;
  const state: AuthoringState = store.getState();
  const undo: HistoryOutcome = store.undo();
  const reason: HistoryRefusal | undefined = undo.ok ? undefined : undo.reason;

  const option: AddOptionSpec = { code: 'a', label: 'Alpha' };
  const rule: AddRuleSpec = {
    ruleId: 'r_positive',
    kind: 'validate',
    scope: 'field',
    fieldId: field.fieldId,
    expression: { mode: 'advanced', source: 'f_measure > 0' },
    severity: 'block',
    message: 'Must be positive',
  };
  const memberField: MemberFieldSpec = {
    fieldId: 'f_code',
    label: 'Code',
    primitive: 'string',
    control: 'text',
  };
  const member: MemberSpec = { kind: 'field', field: memberField };
  const array: AddRecordArraySpec = {
    fieldId: 'f_grades',
    rowKey: { mode: 'assigned' } as AuthoringRowKey,
    members: [member],
  };
  const kind: AuthoringRuleKind = rule.kind;
  const visual: VisualExpr = {
    kind: 'comparison',
    op: '>',
    left: { kind: 'path', path: 'f_measure' },
    right: { kind: 'literal', domain: 'integer', value: 0 },
  };
  const projected = state.document.rules?.[0];
  const expression = projected === undefined ? undefined : projectRule(projected, documentIndex(state.document));
  const emitted = emitVisual(visual);
  const reparsed = toVisual(emitted, documentIndex(state.document));
  const impact = referencesOf(state.document, 'f_measure');
  store.dispatch({ kind: 'setRuleExpr', ruleId: 'r_positive', expression: { mode: 'visual', visual } });

  const created: AuthoringField = state.document.fields[0] ?? {
    fieldId: 'f_none',
    primitive: 'string' as ScalarPrimitive,
  };
  const declaredOption: AuthoringOption | undefined = created.options?.[0];
  const declaredItem: AuthoringItem | undefined = created.items;
  const declaredRule: AuthoringRule | undefined = state.document.rules?.[0];
  const declaredNode: AuthoringLayoutNode | undefined = state.document.layout[0];
  const catalogue: AuthoringCatalogue = state.document.messages;
  const text: string = serializeDocument(state.document);

  const gaps: readonly TranslationGap[] = translationGaps(state.document);
  const work: readonly MissingTranslation[] = exportMissingTranslations(state.document);
  const batch: readonly TranslationEntry[] = [{ messageKey: 'm', locale: 'es', text: 'M' }];
  const imported: TranslationImport = importTranslations(state.document, batch);

  const context: CardContext = { diagnostics: state.diagnostics };
  const cards: readonly FieldCard[] = fieldCards(state.document, context);
  const messageOwners: ReadonlyMap<string, string> = messageCardFieldIds(state.document);
  const placed: string | undefined = diagnosticCardField(
    state.document,
    { code: 'SCHEMA_INVALID', path: '$.fields[0]', detail: 'invalid field' },
  );
  const unattached = unattachedDiagnostics(state.document, state.diagnostics);

  const previewOptions: PreviewOptions = { locale: 'es', strict: true, input: { values: {} } };
  const preview: PreviewCompileResult = compilePreview(state.document, previewOptions);
  const success: PreviewSuccess | undefined = preview.ok ? preview : undefined;
  const failure: PreviewFailure | undefined = preview.ok ? undefined : preview;
  const engineConfig: PreviewEngineConfig = { input: { values: {} } };
  const engine: PreviewEngine | undefined = success?.createPreviewEngine(engineConfig);
  const proposed = engine?.preview([]);
  const candidate: PreviewCandidate | undefined =
    proposed?.outcome === 'candidate' ? proposed : undefined;
  const explanation: PreviewFieldExplanation | undefined = engine?.explainField('f_measure');

  const palette: readonly FieldPaletteEntry[] = FIELD_PALETTE;
  const published: PublishedBaseline = { schemaVersion: 1, fields: [field.fieldId] };
  const error = new AuthoringError('invalid authoring command');

  // A host that files its own rule message declares the slot with no text, then writes it: the
  // key constructors are this package's, so the host never restates the grammar the store mints.
  const keyedRule: AddRuleSpec = {
    ruleId: 'r_positive_key',
    kind: 'validate',
    scope: 'field',
    fieldId: field.fieldId,
    expression: { mode: 'advanced', source: 'f_measure > 0' },
    messageKey: ruleMessageKey('r_positive_key'),
  };
  const gateItem: GateItemSpec = {
    itemId: 'i_one',
    expression: { mode: 'advanced', source: 'true' },
    messageKey: gateItemMessageKey('r_gate', 'i_one'),
  };
  const messageKeys: readonly string[] = [
    documentTextLocale(state.document) ?? 'en',
    titleMessageKey(),
    fieldMessageKey([field.fieldId]),
    ...fieldDeclarationMessageKeys(created),
    optionMessageKey([field.fieldId], 'a'),
    optionAvailabilityMessageKey([field.fieldId], 'a'),
    suggestionMessageKey(ruleMessageKey('r_positive'), 'Try again'),
    screenReasonMessageKey('r_screen', 's_reason'),
  ];
  void [
    option, memberField, member, array, kind, declaredOption, declaredItem, declaredRule, declaredNode,
    catalogue, text, gaps, work, imported, cards, placed, unattached, failure, engine, palette,
    candidate, explanation, published, error, code, clamped, reason, HISTORY_LIMIT,
    expression, reparsed, impact, keyedRule, gateItem, messageKeys, messageOwners,
  ];
  return [text];
}
`;

/**
 * A consumer of the authoring surfaces: every surviving value named, every surviving type named,
 * and the three mountable surfaces instantiated through their exported prop types.
 *
 * It is never rendered: `tsc` is the proof, and the components are mounted in a function that is
 * never called so the compile checks a host's real usage — a component whose props do not resolve
 * from the tarball fails here even though its name appears on the door.
 */
const FORM_BUILDER_CONSUMER = `
import type { ReactElement } from 'react';
import type { AuthoringCommand, AuthoringDocument } from '@azx-pbc/axiom-builder';
import {
  ConditionEditor,
  DEFAULT_CONDITION_EDITOR_LABELS,
  DEFAULT_REFERENCE_PICKER_LABELS,
  DEFAULT_RULE_BUILDER_LABELS,
  DEFAULT_RULE_LIST_LABELS,
  DEFAULT_RULE_MESSAGE_LABELS,
  DEFAULT_RULE_SENTENCE_LABELS,
  DEFAULT_VALIDATION_EDITOR_LABELS,
  RULE_TEMPLATES,
  ReferencePicker,
  RuleBuilder,
  RuleList,
  RuleMessageEditor,
  ValidationEditor,
  capabilityRuleId,
  commandsForInspectorChange,
  commandsForRule,
  copyMessageFromDefault,
  defaultOperatorFor,
  defaultRuleTemplateDraft,
  defaultValidationDraft,
  freshRuleId,
  insertReferenceAtCaret,
  insertTokenAtCaret,
  messageRows,
  missingMessageLocales,
  readableRulesOf,
  referenceIndex,
  referenceTokenOf,
  renameMessageKey,
  resolveReferenceField,
  resolveReferenceToken,
  resolveTokensInSource,
  ruleContextOf,
  ruleSentence,
  ruleTemplateMessageRequirement,
  ruleTemplateNeedsMessage,
  validationExpression,
  withValidationField,
  withValidationOperator,
} from '@azx-pbc/axiom-form-builder';
import type {
  ConditionDraft,
  ConditionEditorLabels,
  ConditionEditorProps,
  EmittedRule,
  ExpressionProblem,
  FieldReference,
  GeneratedDeclarationMessages,
  InspectorChange,
  InspectorCommandNotes,
  InspectorCommandOptions,
  InspectorOutcome,
  MessageCatalogue,
  MessageKeyRename,
  MessageRow,
  PaletteColumnDraft,
  PaletteColumnType,
  PaletteValidationDraft,
  PaletteValidationOperator,
  ReadableRule,
  ReferableField,
  ReferencePickerLabels,
  ReferencePickerProps,
  RuleBuilderLabels,
  RuleBuilderProps,
  RuleCommandOptions,
  RuleContext,
  RuleContextOptions,
  RuleField,
  RuleListLabels,
  RuleListProps,
  RuleMessageEditorProps,
  RuleMessageLabels,
  RuleMessageRequirement,
  RuleProblem,
  RuleSection,
  RuleSentenceLabels,
  RuleStatus,
  RuleTable,
  RuleTableColumn,
  RuleTemplateDefinition,
  RuleTemplateDraft,
  RuleTemplateId,
  ValidationDraft,
  ValidationEditorLabels,
  ValidationEditorProps,
  ValidationOperator,
} from '@azx-pbc/axiom-form-builder';

/** Every surviving value, named so the compiler proves the door and not a README. */
export const SURFACES = {
  ConditionEditor,
  DEFAULT_CONDITION_EDITOR_LABELS,
  DEFAULT_REFERENCE_PICKER_LABELS,
  DEFAULT_RULE_BUILDER_LABELS,
  DEFAULT_RULE_LIST_LABELS,
  DEFAULT_RULE_MESSAGE_LABELS,
  DEFAULT_RULE_SENTENCE_LABELS,
  DEFAULT_VALIDATION_EDITOR_LABELS,
  RULE_TEMPLATES,
  ReferencePicker,
  RuleBuilder,
  RuleList,
  RuleMessageEditor,
  ValidationEditor,
  capabilityRuleId,
  commandsForInspectorChange,
  commandsForRule,
  copyMessageFromDefault,
  defaultOperatorFor,
  defaultRuleTemplateDraft,
  defaultValidationDraft,
  freshRuleId,
  insertReferenceAtCaret,
  insertTokenAtCaret,
  messageRows,
  missingMessageLocales,
  readableRulesOf,
  referenceIndex,
  referenceTokenOf,
  renameMessageKey,
  resolveReferenceField,
  resolveReferenceToken,
  resolveTokensInSource,
  ruleContextOf,
  ruleSentence,
  ruleTemplateMessageRequirement,
  ruleTemplateNeedsMessage,
  validationExpression,
  withValidationField,
  withValidationOperator,
} as const;

/**
 * The exported default catalogues, extended the way a host localizes one: spread the catalogue and
 * override the keys it translates, so every other key keeps the package's own words.
 */
export const EXTENDED_CATALOGUES: {
  readonly builder: RuleBuilderLabels;
  readonly list: RuleListLabels;
  readonly message: RuleMessageLabels;
  readonly condition: ConditionEditorLabels;
  readonly validation: ValidationEditorLabels;
  readonly picker: ReferencePickerLabels;
} = {
  builder: { ...DEFAULT_RULE_BUILDER_LABELS, template: 'What this check does' },
  list: { ...DEFAULT_RULE_LIST_LABELS, empty: 'Nothing here yet.' },
  message: { ...DEFAULT_RULE_MESSAGE_LABELS, title: 'Rule message' },
  condition: { ...DEFAULT_CONDITION_EDITOR_LABELS, condition: 'When' },
  validation: { ...DEFAULT_VALIDATION_EDITOR_LABELS, value: 'Entry' },
  picker: { ...DEFAULT_REFERENCE_PICKER_LABELS, label: 'Pick a question' },
};

/** Every surviving type, named for the same reason. */
export type SurfaceTypes = readonly [
  ConditionDraft,
  ConditionEditorLabels,
  ConditionEditorProps,
  EmittedRule,
  ExpressionProblem,
  FieldReference,
  GeneratedDeclarationMessages,
  InspectorChange,
  InspectorCommandNotes,
  InspectorCommandOptions,
  InspectorOutcome,
  MessageCatalogue,
  MessageKeyRename,
  MessageRow,
  PaletteColumnDraft,
  PaletteColumnType,
  PaletteValidationDraft,
  PaletteValidationOperator,
  ReadableRule,
  ReferableField,
  ReferencePickerLabels,
  ReferencePickerProps,
  RuleBuilderLabels,
  RuleBuilderProps,
  RuleCommandOptions,
  RuleContext,
  RuleContextOptions,
  RuleField,
  RuleListLabels,
  RuleListProps,
  RuleMessageEditorProps,
  RuleMessageLabels,
  RuleMessageRequirement,
  RuleProblem,
  RuleSection,
  RuleSentenceLabels,
  RuleStatus,
  RuleTable,
  RuleTableColumn,
  RuleTemplateDefinition,
  RuleTemplateDraft,
  RuleTemplateId,
  ValidationDraft,
  ValidationEditorLabels,
  ValidationEditorProps,
  ValidationOperator,
];

/** The three surfaces a host mounts, each through its exported prop type. */
export function RuleSurface(props: RuleBuilderProps): ReactElement {
  return <RuleBuilder {...props} />;
}

export function ValidationSurface(props: ValidationEditorProps): ReactElement {
  return <ValidationEditor {...props} />;
}

export function ReferenceSurface(props: ReferencePickerProps): ReactElement {
  return <ReferencePicker {...props} />;
}

/** The rule list and the condition editor, mounted the same way. */
export function ListSurface(props: RuleListProps): ReactElement {
  return <RuleList {...props} />;
}

/**
 * The bridge, driven the way a host drives it: project the document, commit an emitted rule and an
 * inspector edit, and name the keys the store writes them under.
 */
export function BridgeSurface(
  document: AuthoringDocument,
  rule: EmittedRule,
  change: InspectorChange,
): readonly AuthoringCommand[] {
  const generatedText: GeneratedDeclarationMessages = {
    required: 'Required.',
    minLength: 'Too short.',
    maxLength: 'Too long.',
    minimum: 'Too small.',
    maximum: 'Too large.',
  };
  const notes: InspectorCommandNotes = {
    missingField: 'That question is gone.',
    missingChoice: 'That choice is gone.',
    choiceAtBoundary: 'That choice is already last.',
    choiceRemovalRefused: 'Retire the choice instead.',
    choiceLabelKeyMissing: 'This choice has no label key.',
    choicesUnchanged: 'Nothing changed.',
    unsupportedBound: 'That limit does not apply.',
    columnsReadOnly: 'Add a new table instead.',
    missingValidationMessage: 'Write the message.',
    validationProblem: (problem: ExpressionProblem): string => problem.code,
  };
  const contextOptions: RuleContextOptions = {
    defaultSectionLabel: 'Section',
    defaultStepLabel: 'Page',
  };
  const commandOptions: RuleCommandOptions = {
    defaultLocale: 'en',
    translations: { en: 'Text', fr: 'Texte' },
  };
  const inspectorOptions: InspectorCommandOptions = {
    generatedText,
    notes,
  };
  const context: RuleContext = ruleContextOf(document, 'en', contextOptions);
  const readable: readonly ReadableRule[] = readableRulesOf(document);
  const ruleId: string = freshRuleId(document, 'r_check');
  const capabilityId: string = capabilityRuleId('s_main');
  const inspector: InspectorOutcome = commandsForInspectorChange(
    document,
    change,
    'en',
    inspectorOptions,
  );
  const messages: MessageCatalogue = {
    locales: document.locales ?? ['en'],
    defaultLocale: document.defaultLocale ?? 'en',
    messages: document.messages,
  };
  const rows: readonly MessageRow[] = messageRows(messages, 'rule.r_check');
  const rename: MessageKeyRename = renameMessageKey(messages, 'rule.r_check', 'rule.r_check_2');
  const labels: Partial<RuleBuilderLabels> = { template: 'What it does' };
  const sentenceLabels: RuleSentenceLabels = DEFAULT_RULE_SENTENCE_LABELS;
  const template: RuleTemplateDefinition | undefined = RULE_TEMPLATES[0];
  void [
    context,
    readable,
    ruleId,
    capabilityId,
    inspector,
    rows,
    rename,
    labels,
    sentenceLabels,
    template,
    ruleTemplateMessageRequirement,
    ruleTemplateNeedsMessage,
  ];
  return [...commandsForRule(rule, 'Message', commandOptions), ...inspector.commands];
}
`;

/**
 * The composition this package deleted, imported by name.
 *
 * The compile must refuse it — one diagnostic per removed member — because a host that followed
 * the old door should learn the shell is its own from `tsc`, not from a note in a changelog.
 */
const REMOVED_COMPOSITION_CONSUMER = `
import {
  FieldInspector,
  FieldPalette,
  FormBuilder,
  FormCanvas,
} from '@azx-pbc/axiom-form-builder';

export const REMOVED = [FormBuilder, FormCanvas, FieldPalette, FieldInspector];
`;

/**
 * A consumer of the per-locale copy doors: one import per new door, every value export bound
 * and every exported type named.
 *
 * It is never executed: `tsc` is the proof, under the resolution each tsconfig states. The
 * records are keyed by the doors' own locale unions, so a door a package names in its manifest
 * but cannot resolve, or a record that misses one language, fails the compile rather than a
 * host's first build.
 */
const COPY_DOORS_CONSUMER = `
import * as reactAr from '@azx-pbc/axiom-react/copy/ar';
import * as reactDe from '@azx-pbc/axiom-react/copy/de';
import * as reactEn from '@azx-pbc/axiom-react/copy/en';
import * as reactEs from '@azx-pbc/axiom-react/copy/es';
import * as reactFr from '@azx-pbc/axiom-react/copy/fr';
import * as reactIt from '@azx-pbc/axiom-react/copy/it';
import * as reactPt from '@azx-pbc/axiom-react/copy/pt';
import * as reactRu from '@azx-pbc/axiom-react/copy/ru';
import * as reactZh from '@azx-pbc/axiom-react/copy/zh';
import {
  COPY_LOCALES,
  countForm,
  countedText,
  resolveCopyLocale,
} from '@azx-pbc/axiom-react/copy/mechanics';
import type { CopyLocale, PluralForms } from '@azx-pbc/axiom-react/copy/mechanics';
import type {
  BufferParams,
  MediaConstraint,
  MediaConstraintFormatters,
  RestatedBufferReason,
  SharedFormCopy,
} from '@azx-pbc/axiom-react/copy/en';
import {
  FORM_COPY_LOCALES,
  FormCopyContext,
  formCopy,
  useFormCopy,
  useHostCopy,
} from '@azx-pbc/axiom-web/copy';
import type { FormCopy, FormCopyLocale, HostCopy } from '@azx-pbc/axiom-web/copy';
import * as webAr from '@azx-pbc/axiom-web/copy/ar';
import * as webDe from '@azx-pbc/axiom-web/copy/de';
import * as webEn from '@azx-pbc/axiom-web/copy/en';
import * as webEs from '@azx-pbc/axiom-web/copy/es';
import * as webFr from '@azx-pbc/axiom-web/copy/fr';
import * as webIt from '@azx-pbc/axiom-web/copy/it';
import * as webPt from '@azx-pbc/axiom-web/copy/pt';
import * as webRu from '@azx-pbc/axiom-web/copy/ru';
import * as webZh from '@azx-pbc/axiom-web/copy/zh';

// The React sentence doors: every locale door binds the same three values, so each record is
// keyed by the mechanics door's own locale union and a missing door fails the compile.
const reactShared: Readonly<Record<CopyLocale, SharedFormCopy>> = {
  ar: reactAr.sharedFormCopy(),
  de: reactDe.sharedFormCopy(),
  en: reactEn.sharedFormCopy(),
  es: reactEs.sharedFormCopy(),
  fr: reactFr.sharedFormCopy(),
  it: reactIt.sharedFormCopy(),
  pt: reactPt.sharedFormCopy(),
  ru: reactRu.sharedFormCopy(),
  zh: reactZh.sharedFormCopy(),
};

const reactSigned: Readonly<Record<CopyLocale, string>> = {
  ar: reactAr.signedTimeText('2026-12-12T00:00:00Z'),
  de: reactDe.signedTimeText('2026-12-12T00:00:00Z'),
  en: reactEn.signedTimeText('2026-12-12T00:00:00Z'),
  es: reactEs.signedTimeText('2026-12-12T00:00:00Z'),
  fr: reactFr.signedTimeText('2026-12-12T00:00:00Z'),
  it: reactIt.signedTimeText('2026-12-12T00:00:00Z'),
  pt: reactPt.signedTimeText('2026-12-12T00:00:00Z'),
  ru: reactRu.signedTimeText('2026-12-12T00:00:00Z'),
  zh: reactZh.signedTimeText('2026-12-12T00:00:00Z'),
};

const formatters: MediaConstraintFormatters = {
  formatBytes: (bytes) => String(bytes) + ' B',
  mediaTypeName: (_locale, mediaType) => mediaType,
  mediaTypePlural: (_locale, mediaType) => mediaType,
  mediaTypeSeparator: () => ' or ',
};
const reactMedia: Readonly<Record<CopyLocale, MediaConstraint>> = {
  ar: reactAr.createMediaConstraint(formatters),
  de: reactDe.createMediaConstraint(formatters),
  en: reactEn.createMediaConstraint(formatters),
  es: reactEs.createMediaConstraint(formatters),
  fr: reactFr.createMediaConstraint(formatters),
  it: reactIt.createMediaConstraint(formatters),
  pt: reactPt.createMediaConstraint(formatters),
  ru: reactRu.createMediaConstraint(formatters),
  zh: reactZh.createMediaConstraint(formatters),
};

// The web catalogue doors: the shipped singleton, a fresh composed catalogue and the region
// table each door carries, bound under the aggregate door's own locale union.
const webShipped: Readonly<Record<FormCopyLocale, FormCopy>> = {
  ar: webAr.formCopy(),
  de: webDe.formCopy(),
  en: webEn.formCopy(),
  es: webEs.formCopy(),
  fr: webFr.formCopy(),
  it: webIt.formCopy(),
  pt: webPt.formCopy(),
  ru: webRu.formCopy(),
  zh: webZh.formCopy(),
};

const webComposed: Readonly<Record<FormCopyLocale, FormCopy>> = {
  ar: webAr.createFormCopy(),
  de: webDe.createFormCopy(),
  en: webEn.createFormCopy(),
  es: webEs.createFormCopy(),
  fr: webFr.createFormCopy(),
  it: webIt.createFormCopy(),
  pt: webPt.createFormCopy(),
  ru: webRu.createFormCopy(),
  zh: webZh.createFormCopy(),
};

const webRegions: Readonly<Record<FormCopyLocale, Readonly<Record<string, string>>>> = {
  ar: webAr.countryNames,
  de: webDe.countryNames,
  en: webEn.countryNames,
  es: webEs.countryNames,
  fr: webFr.countryNames,
  it: webIt.countryNames,
  pt: webPt.countryNames,
  ru: webRu.countryNames,
  zh: webZh.countryNames,
};

// The aggregate web door and the mechanics door: the same bindings a single-locale host reads,
// plus the hooks the context door serves.
const webAggregate: FormCopy = formCopy();
const aggregateLocales: readonly FormCopyLocale[] = FORM_COPY_LOCALES;
const copyContext: typeof FormCopyContext = FormCopyContext;
const mechanicsLocales: readonly CopyLocale[] = COPY_LOCALES;
const resolved: CopyLocale | undefined = resolveCopyLocale('pt-BR');
const counted: string = countForm('en', 2, { one: '1 item', other: '2 items' });
const countedNoun: string = countedText('en', 2, { one: 'page', other: 'pages' });
const doorTypes: readonly [BufferParams, RestatedBufferReason, PluralForms] = [
  { scale_exceeded: 2 },
  'buffer.quantity.scale_exceeded',
  { one: 'item', other: 'items' },
];

export function consumeCopyHooks(): { readonly form: FormCopy; readonly host: HostCopy } {
  return { form: useFormCopy(), host: useHostCopy() };
}

void [
  reactShared, reactSigned, reactMedia, webShipped, webComposed, webRegions, webAggregate,
  aggregateLocales, copyContext, mechanicsLocales, resolved, counted, countedNoun, doorTypes,
];
`;

/**
 * One composed consumer flow across the four new doors, written the way a host writes it.
 *
 * It is compiled under the repository's strict flags, emitted, and executed: the packed builder
 * reads an authored YAML draft, the packed compiler builds the artifact from its canonical text,
 * the packed runtime introspects the artifact's declarations and admits context and dataset pins,
 * and the packed react root projects the warnings the evaluated state produces. Every stage
 * throws on an answer it cannot proceed from, so the JSON line the program prints is the whole
 * flow's verdict.
 */
const FLOW_CONSUMER = `
import { serializeDocument } from '@azx-pbc/axiom-builder';
import { readSourceDocument } from '@azx-pbc/axiom-builder/source';
import { compile, compileDatasetInstallation } from '@azx-pbc/axiom-compiler';
import {
  admitContextRoots,
  canonicalHash,
  declaredContextKeys,
  declaredContextRoots,
  declaredFieldIds,
  describeFormState,
} from '@azx-pbc/axiom-runtime';
import type { ContextRootsRefusal } from '@azx-pbc/axiom-runtime';
import { admitPinnedDatasets } from '@azx-pbc/axiom-runtime/cache';
import type { PinnedDatasetPin } from '@azx-pbc/axiom-runtime/cache';
import { datasetDigestMismatch, MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';
import { deriveFormWarnings, ruleTargetFieldMapOf } from '@azx-pbc/axiom-react';
import type { FormHandle, WarningFormState } from '@azx-pbc/axiom-react';

/** The authored draft a host holds, spelled in YAML exactly as a source panel pastes it. */
const SOURCE = \`schemaId: packed_flow
schemaVersion: 1
exprVersion: 1
locales:
  - en
defaultLocale: en
datasets:
  - tableId: t_price
    tableVersion: 1
  - tableId: t_server_only
    tableVersion: 1
context:
  roots:
    - path: region
      primitive: string
      nullability: required
    - path: survey.channel
      primitive: string
      nullability: optional
fields:
  - fieldId: f_service
    primitive: string
    control: text
    labelKey: field.service
    required: true
    requiredMessageKey: validate.service_required
  - fieldId: f_note
    primitive: string
    control: text
    labelKey: field.note
layout:
  - kind: field
    fieldId: f_service
  - kind: field
    fieldId: f_note
rules:
  - ruleId: r_service_offer
    kind: validate
    scope: field
    fieldId: f_service
    severity: warn
    evaluateOn: client
    messageKey: validate.service_offer
    expr: "in_set(t_price, f_service)"
  - ruleId: r_service_approved
    kind: validate
    scope: field
    fieldId: f_service
    severity: block
    evaluateOn: server
    messageKey: validate.service_approved
    expr: "in_set(t_server_only, f_service)"
messages:
  field.service:
    en: Service
  field.note:
    en: Note
  validate.service_required:
    en: A service is required.
  validate.service_offer:
    en: That service is not in the published price list.
  validate.service_approved:
    en: That service is not approved for this account.
\`;

const PRICE_TABLE: LookupTableDocument = {
  tableId: 't_price',
  tableVersion: 1,
  binding: 'data',
  kind: 'set',
  values: ['basic'],
  effectiveFrom: '2026-01-01',
  effectiveTo: '2027-01-01',
};

/** A pin only a signed all-pin contract holds: no client rule reaches it. */
const SERVER_ONLY_TABLE: LookupTableDocument = {
  tableId: 't_server_only',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['internal'],
};

// The dataset documents a release ships beside the schema, compiled the way a build compiles
// them: the declarations carry the digests the artifact pins.
const installation = compileDatasetInstallation([
  { format: 'json', text: JSON.stringify(PRICE_TABLE) },
  { format: 'json', text: JSON.stringify(SERVER_ONLY_TABLE) },
]);
if (!installation.ok) throw new Error('the packed compiler refused its own dataset documents');

// The builder door: authored YAML text, read once into an authored draft.
const read = readSourceDocument(SOURCE, 'yaml');
if (!read.ok) throw new Error('the packed builder refused its own YAML draft');

// The draft's canonical text and the compiled dataset declarations are what the build compiles,
// exactly as a build step runs it.
const artifact = compile(serializeDocument(read.document), {
  datasets: installation.datasets.map((dataset) => dataset.declaration),
});
if (!artifact.ok) throw new Error('the packed compiler refused the draft');
const compiled = artifact.schema;

// The runtime root doors: introspect what the artifact declares, then admit context strictly.
const roots = declaredContextRoots(compiled);
const keys = declaredContextKeys(compiled);
const fieldIds = declaredFieldIds(compiled);
const hydrated = admitContextRoots(compiled, { region: 'north', survey: { channel: 'web' } });
const unhydrated = admitContextRoots(compiled, {});

// The narrow doors: the artifact's own complete pin set, including one no client rule reads,
// against the held bytes, and the one digest comparison a re-verified held copy takes.
const pins: readonly PinnedDatasetPin[] = compiled.datasets ?? [];
const pricePin = {
  tableId: 't_price',
  tableVersion: 1,
  sha256: canonicalHash(PRICE_TABLE),
} satisfies PinnedDatasetPin;
const pinned = admitPinnedDatasets({
  // The artifact's own complete pin set: the client rule's table and the server-only one.
  pins,
  tables: [PRICE_TABLE, SERVER_ONLY_TABLE],
  recordDate: '2026-09-01',
});
const tampered = admitPinnedDatasets({
  pins,
  tables: [{ ...PRICE_TABLE, values: ['basic', 'deluxe'] }, SERVER_ONLY_TABLE],
  recordDate: '2026-09-01',
});
const tamperedMismatch =
  tampered.kind === 'refused' && tampered.reason === 'table_digest_mismatch'
    ? tampered.tables[0]
    : undefined;

// The store states the digest of the copy it holds, so the host never re-canonicalises a table
// it already installed.
const store = new MemoryLookupStore([PRICE_TABLE]);
const heldDigest = store.tableDigest('t_price', 1) ?? '';
const digestAgrees = datasetDigestMismatch(pricePin, heldDigest) ?? null;
const digestRefuses =
  datasetDigestMismatch(pricePin, canonicalHash({ ...PRICE_TABLE, values: ['basic', 'deluxe'] })) ??
  null;

// Admission first, then the evaluation the admitted context and pinned tables feed: the warn
// rule resolves the pinned table through the store and fails the held service.
if (!hydrated.ok) throw new Error('the packed runtime refused the hydrated context');
const form = describeFormState(
  compiled,
  { values: { f_service: 'deluxe', f_note: 'n' }, context: hydrated.context },
  { lookup: store, recordDate: '2026-09-01' },
);

// The react doors: a runtime FormState satisfies the structural input, so a headless host
// projects the same warnings a session does, and aliasing the derived list as the handle's
// getWarnings return proves type-level compatibility only; no FormHandle is constructed here.
const headless: WarningFormState = form;
const warnings = deriveFormWarnings(headless, { ruleTargets: ruleTargetFieldMapOf(compiled) });
const snapshot: ReturnType<FormHandle['getWarnings']> = warnings;

const refusal: ContextRootsRefusal | undefined = unhydrated.ok ? undefined : unhydrated.refusal;
const missing: readonly string[] =
  refusal?.kind === 'required_roots_missing' ? refusal.roots : [];

// The one warning the held service produces, narrowed so the host reads the validate members.
const first = warnings[0];
if (first === undefined || first.kind !== 'validate') {
  throw new Error('the evaluated state produced no visible validate warning');
}
const warningRuleId: string = first.ruleId;

console.log(JSON.stringify({
  schemaId: compiled.schemaId,
  roots: roots.map((root) => ({ key: root.key, required: root.required })),
  keys,
  fieldIds,
  context: hydrated.context ?? null,
  missingRootsKind: refusal?.kind ?? null,
  missing,
  pinnedKind: pinned.kind,
  tamperedReason: tampered.kind === 'admitted' ? 'admitted' : tampered.reason,
  tamperedTable: tamperedMismatch?.tableId ?? null,
  digestAgrees,
  digestRefuses,
  warningRuleId,
  warningCount: warnings.length,
  snapshotCount: snapshot.length,
}));
`;

/**
 * The umbrella's re-exports of the new runtime-root and react-root doors, checked by reference
 * and by type.
 *
 * A name that collides under `export *` is silently dropped, so the compile refuses the import
 * and the run finds it absent; both halves of that proof print one JSON line whose every member
 * must be true. The type checks are exact-identity, so a re-export that drifted from the
 * package's own declaration fails too.
 */
const UMBRELLA_CONSUMER = `
import {
  admitContextRoots as umbrellaAdmitContextRoots,
  declaredContextKeys as umbrellaDeclaredContextKeys,
  declaredContextRoots as umbrellaDeclaredContextRoots,
  declaredFieldIds as umbrellaDeclaredFieldIds,
  deriveFormWarnings as umbrellaDeriveFormWarnings,
  ruleTargetFieldMapOf as umbrellaRuleTargetFieldMapOf,
} from '@azx-pbc/axiom';
import type {
  ContextRootsAdmission as UmbrellaContextRootsAdmission,
  ContextRootsRefusal as UmbrellaContextRootsRefusal,
  DeclaredContextRoot as UmbrellaDeclaredContextRoot,
  WarningFormState as UmbrellaWarningFormState,
  WarningPresentation as UmbrellaWarningPresentation,
} from '@azx-pbc/axiom';
import {
  admitContextRoots,
  declaredContextKeys,
  declaredContextRoots,
  declaredFieldIds,
} from '@azx-pbc/axiom-runtime';
import type {
  ContextRootsAdmission,
  ContextRootsRefusal,
  DeclaredContextRoot,
} from '@azx-pbc/axiom-runtime';
import { deriveFormWarnings, ruleTargetFieldMapOf } from '@azx-pbc/axiom-react';
import type { WarningFormState, WarningPresentation } from '@azx-pbc/axiom-react';

/** Exact type identity: a re-export that drifted from the package's own declaration refuses. */
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

const declaredContextRootType: Same<DeclaredContextRoot, UmbrellaDeclaredContextRoot> = true;
const admissionType: Same<ContextRootsAdmission, UmbrellaContextRootsAdmission> = true;
const refusalType: Same<ContextRootsRefusal, UmbrellaContextRootsRefusal> = true;
const formStateType: Same<WarningFormState, UmbrellaWarningFormState> = true;
const presentationType: Same<WarningPresentation, UmbrellaWarningPresentation> = true;

console.log(JSON.stringify({
  declaredContextRootType,
  admissionType,
  refusalType,
  formStateType,
  presentationType,
  declaredContextRoots: umbrellaDeclaredContextRoots === declaredContextRoots,
  declaredContextKeys: umbrellaDeclaredContextKeys === declaredContextKeys,
  declaredFieldIds: umbrellaDeclaredFieldIds === declaredFieldIds,
  admitContextRoots: umbrellaAdmitContextRoots === admitContextRoots,
  deriveFormWarnings: umbrellaDeriveFormWarnings === deriveFormWarnings,
  ruleTargetFieldMapOf: umbrellaRuleTargetFieldMapOf === ruleTargetFieldMapOf,
}));
`;
