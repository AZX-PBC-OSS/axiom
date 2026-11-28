import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './support.js';

/**
 * The layer ladder, enforced where the manifest is.
 *
 * `docs/architecture/layers.md` states which level a consumer may pick and what each level may
 * depend on. The linter already refuses most *imports* that would break it (`no-restricted-imports`
 * in `.oxlintrc.json`), and `tools/verify-client-bundle.ts` proves the build-time packages stay
 * out of a shipped bundle. Neither reads a package manifest: a dependency declared but never
 * imported still reaches a consumer's `node_modules`, still has to be published in order, and still
 * makes the lower level require the higher one to install. This gate is the manifest-level answer,
 * and it covers the two levels that do not exist yet (`@azx-pbc/axiom-web` and
 * `@azx-pbc/axiom-native`) from the day their first manifest lands.
 *
 * A dependency here is `dependencies`, `peerDependencies` or `optionalDependencies` — every member
 * that makes a host install or resolve another workspace package. `devDependencies` are excluded on
 * purpose: a package's own suite may import the compiler to prove what it emits, and that edge never
 * ships. The distinction is the same one `.oxlintrc.json` makes when it excludes `__tests__`.
 *
 * The rule is stated as an allow-list, not a rank comparison: a lower level can still be forbidden
 * (the web renderer may not import the compiler, which is lower but build-time only). The rank is
 * used for the failure's *direction*, so a reviewer reads "upward" and "sideways" rather than a
 * bare "not allowed".
 */

interface LayerRule {
  /** Position in the ladder, used only to name the direction of a refused edge. */
  readonly level: number;
  /** What this level is, in the words the failure uses. */
  readonly label: string;
  /** The workspace directories this level may depend on, by their short name. */
  readonly allows: readonly string[];
}

/**
 * The published ladder.
 *
 * `react` and `builder` share a rank because neither may use the other: the bindings are
 * framework-only and the authoring store is framework-free. The rank is not a total order of
 * importance; it is only deep enough to say which way a refused edge points.
 */
const PACKAGE_RULES = {
  runtime: {
    level: 0,
    label: 'value types, wire readers and evaluation',
    allows: [],
  },
  compiler: {
    level: 1,
    label: 'the schema compiler',
    allows: ['runtime'],
  },
  react: {
    level: 2,
    label: 'the headless React bindings',
    allows: ['runtime'],
  },
  builder: {
    level: 2,
    label: 'the headless authoring store',
    allows: ['runtime', 'compiler'],
  },
  web: {
    level: 3,
    label: 'the rendered web form',
    allows: ['runtime', 'react'],
  },
  native: {
    level: 3,
    label: 'the rendered React Native form',
    allows: ['runtime', 'react'],
  },
  'form-builder': {
    level: 4,
    label: 'the rendered authoring UI',
    allows: ['runtime', 'compiler', 'builder', 'react', 'web'],
  },
  // The adoption ladder's top rung composes the bindings and the runtime, and the default
  // components once they land. It may never reach the compiler, the authoring store or the
  // authoring UI: a browser that imports it cannot ship build-time code, and the UI is optional
  // only for the authoring UI, not for this package.
  axiom: {
    level: 5,
    label: 'the batteries-included composition',
    allows: ['runtime', 'react', 'web'],
  },
} as const satisfies Readonly<Record<string, LayerRule>>;

/**
 * The example workspaces.
 *
 * `shared` now owns only the committed fixtures and re-exports the published renderer, so it may
 * depend on `web`; the demos may use a level they render
 * (a demo of the builder uses the builder) but a client demo still may not use the build-time
 * packages; the linter states that half and this table states the other.
 */
const EXAMPLE_RULES = {
  shared: {
    level: 3,
    label: 'the fixtures and the published renderer re-export',
    allows: ['runtime', 'react', 'web'],
  },
  web: {
    level: 4,
    label: 'the web demo',
    allows: ['runtime', 'react', 'web', 'shared'],
  },
  'mobile-rn-expo': {
    level: 4,
    label: 'the native demo',
    allows: ['runtime', 'react', 'native'],
  },
  preview: {
    level: 4,
    label: 'the preview demo',
    allows: ['runtime', 'react', 'compiler', 'web', 'shared'],
  },
  // A host that renders the bindings with its own UI kit and no Axiom renderer. It is the
  // "pick your level" proof at level 3: runtime + bindings, nothing above.
  mantine: {
    level: 4,
    label: 'the Mantine host demo',
    allows: ['runtime', 'react'],
  },
  studio: {
    level: 5,
    label: 'the authoring studio demo',
    allows: ['runtime', 'react', 'compiler', 'builder', 'form-builder', 'web'],
  },
  'engine-node': {
    level: 4,
    label: 'the Node engine demo',
    allows: ['runtime', 'compiler'],
  },
  // The component review surface. It consumes the published renderer and authoring surfaces and
  // the demos' fixtures, exactly as a host would, and ships nothing.
  storybook: {
    level: 5,
    label: 'the component review app',
    allows: ['runtime', 'react', 'web', 'builder', 'form-builder', 'shared'],
  },
} as const satisfies Readonly<Record<string, LayerRule>>;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every dependency member that makes another workspace package install or resolve. */
const DEPENDENCY_MEMBERS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;

/** The workspace specifiers one manifest declares, across every installing member. */
function dependencyNames(relative: string): readonly string[] {
  const parsed: unknown = JSON.parse(readFileSync(path.join(ROOT, relative), 'utf8'));
  if (!isRecord(parsed)) throw new Error(`${relative} is not a JSON object`);

  const names: string[] = [];
  for (const member of DEPENDENCY_MEMBERS) {
    const declared = parsed[member];
    if (declared === undefined) continue;
    if (!isRecord(declared)) throw new Error(`${relative}: ${member} is not an object`);
    names.push(...Object.keys(declared));
  }
  return names;
}

interface ResolvedLevel {
  /** The short name a rule's `allows` list uses. */
  readonly key: string;
  /** The workspace directory, as a reviewer reads it. */
  readonly directory: string;
  readonly rule: LayerRule;
}

const AXIOM_PACKAGE = /^@azx-pbc\/axiom-(.+)$/u;
const EXAMPLE_PACKAGE = /^@azx-pbc\/example-(.+)$/u;

function isPackageLevel(value: string): value is keyof typeof PACKAGE_RULES {
  return Object.hasOwn(PACKAGE_RULES, value);
}

function isExampleLevel(value: string): value is keyof typeof EXAMPLE_RULES {
  return Object.hasOwn(EXAMPLE_RULES, value);
}

/** The level a declared specifier names, or `undefined` when it is not a workspace package. */
function resolveLevel(dependency: string): ResolvedLevel | undefined {
  const axiom = AXIOM_PACKAGE.exec(dependency);
  if (axiom !== null) {
    const key = axiom[1];
    if (key === undefined || !isPackageLevel(key)) return undefined;
    return { key, directory: `packages/${key}`, rule: PACKAGE_RULES[key] };
  }
  const example = EXAMPLE_PACKAGE.exec(dependency);
  if (example !== null) {
    const key = example[1];
    if (key === undefined || !isExampleLevel(key)) return undefined;
    return { key, directory: `examples/${key}`, rule: EXAMPLE_RULES[key] };
  }
  return undefined;
}

/** The direction a refused edge points, in the words the failure prints. */
function relationOf(from: LayerRule, to: LayerRule): string {
  if (to.level > from.level) return 'an upward';
  if (to.level === from.level) return 'a sideways';
  return 'a lower-layer this level may not use';
}

/** Every refused workspace dependency in one list of specifiers. */
function edgeProblems(
  relative: string,
  rule: LayerRule,
  dependencies: readonly string[],
): readonly string[] {
  const problems: string[] = [];
  for (const dependency of dependencies) {
    // A host package (`react`, `decimal.js`) is not part of this ladder: the level consumes it,
    // and whether it may is the package's own decision, reviewed in its manifest.
    if (!dependency.startsWith('@azx-pbc/')) continue;

    const resolved = resolveLevel(dependency);
    if (resolved === undefined) {
      problems.push(
        `${relative}: depends on ${dependency}, a workspace package with no layer rule; add it to test/packaging/layers.test.ts`,
      );
      continue;
    }
    if (rule.allows.includes(resolved.key)) continue;
    problems.push(
      `${relative}: depends on ${resolved.directory} (${resolved.rule.label}), ${relationOf(rule, resolved.rule)} dependency; ${rule.label} allows ${rule.allows.length === 0 ? 'no workspace package' : rule.allows.join(', ')}`,
    );
  }
  return problems;
}

/** One directory's manifest checked against the rule the ladder gave it. */
function manifestProblems(relative: string, rule: LayerRule): readonly string[] {
  return edgeProblems(relative, rule, dependencyNames(relative));
}

function packageRule(directory: string): LayerRule {
  if (!isPackageLevel(directory)) {
    throw new Error(`packages/${directory} has no layer rule; add one to PACKAGE_RULES`);
  }
  return PACKAGE_RULES[directory];
}

function exampleRule(directory: string): LayerRule {
  if (!isExampleLevel(directory)) {
    throw new Error(`examples/${directory} has no example rule; add one to EXAMPLE_RULES`);
  }
  return EXAMPLE_RULES[directory];
}

/** Every directory under one root that carries a manifest. */
function manifestDirectories(under: string): readonly string[] {
  return readdirSync(path.join(ROOT, under), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((directory) => existsSync(path.join(ROOT, under, directory, 'package.json')))
    .sort();
}

const PACKAGES = manifestDirectories('packages');
const EXAMPLES = manifestDirectories('examples');

describe('the published layer ladder', () => {
  it('gives every package under packages/* a level', () => {
    expect(PACKAGES.filter((directory) => !isPackageLevel(directory))).toEqual([]);
  });

  it('declares no upward or sideways edge between the published packages', () => {
    const problems = PACKAGES.flatMap((directory) =>
      manifestProblems(`packages/${directory}/package.json`, packageRule(directory)),
    );
    expect(problems).toEqual([]);
  });

  it('keeps the runtime at the floor: no workspace dependency at all', () => {
    expect(manifestProblems('packages/runtime/package.json', PACKAGE_RULES.runtime)).toEqual([]);
    expect(
      dependencyNames('packages/runtime/package.json').filter((name) =>
        name.startsWith('@azx-pbc/'),
      ),
    ).toEqual([]);
  });

  it('holds the bindings below both renderers and the authoring store', () => {
    // The failure a widened `react` manifest would produce, stated as the rule's own answer so a
    // reader can see the boundary without waiting for a bad commit.
    expect(
      edgeProblems('packages/react', PACKAGE_RULES.react, [
        '@azx-pbc/axiom-web',
        '@azx-pbc/axiom-native',
        '@azx-pbc/axiom-builder',
      ]),
    ).toEqual([
      'packages/react: depends on packages/web (the rendered web form), an upward dependency; the headless React bindings allows runtime',
      'packages/react: depends on packages/native (the rendered React Native form), an upward dependency; the headless React bindings allows runtime',
      'packages/react: depends on packages/builder (the headless authoring store), a sideways dependency; the headless React bindings allows runtime',
    ]);
  });

  it('accepts the two renderers depending on the bindings and the runtime', () => {
    expect(
      edgeProblems('packages/web', PACKAGE_RULES.web, [
        '@azx-pbc/axiom-runtime',
        '@azx-pbc/axiom-react',
      ]),
    ).toEqual([]);
    expect(
      edgeProblems('packages/native', PACKAGE_RULES.native, [
        '@azx-pbc/axiom-runtime',
        '@azx-pbc/axiom-react',
      ]),
    ).toEqual([]);
  });

  it('refuses a renderer that reaches for the authoring store or the compiler', () => {
    expect(edgeProblems('packages/web', PACKAGE_RULES.web, ['@azx-pbc/axiom-builder'])).toEqual([
      'packages/web: depends on packages/builder (the headless authoring store), a lower-layer this level may not use dependency; the rendered web form allows runtime, react',
    ]);
    expect(
      edgeProblems('packages/native', PACKAGE_RULES.native, ['@azx-pbc/axiom-compiler']),
    ).toEqual([
      'packages/native: depends on packages/compiler (the schema compiler), a lower-layer this level may not use dependency; the rendered React Native form allows runtime, react',
    ]);
  });

  it('refuses one renderer importing the other', () => {
    expect(edgeProblems('packages/web', PACKAGE_RULES.web, ['@azx-pbc/axiom-native'])).toEqual([
      'packages/web: depends on packages/native (the rendered React Native form), a sideways dependency; the rendered web form allows runtime, react',
    ]);
  });

  it('lets the authoring store compose the compiler but never React', () => {
    expect(
      edgeProblems('packages/builder', PACKAGE_RULES.builder, [
        '@azx-pbc/axiom-runtime',
        '@azx-pbc/axiom-compiler',
      ]),
    ).toEqual([]);
    expect(
      edgeProblems('packages/builder', PACKAGE_RULES.builder, ['@azx-pbc/axiom-react']),
    ).toEqual([
      'packages/builder: depends on packages/react (the headless React bindings), a sideways dependency; the headless authoring store allows runtime, compiler',
    ]);
  });

  it('lets the rendered authoring UI use everything below it, and nothing above', () => {
    expect(
      edgeProblems('packages/form-builder', PACKAGE_RULES['form-builder'], [
        '@azx-pbc/axiom-runtime',
        '@azx-pbc/axiom-compiler',
        '@azx-pbc/axiom-builder',
        '@azx-pbc/axiom-react',
        '@azx-pbc/axiom-web',
      ]),
    ).toEqual([]);
    expect(
      edgeProblems('packages/form-builder', PACKAGE_RULES['form-builder'], [
        '@azx-pbc/axiom-native',
      ]),
    ).toEqual([
      'packages/form-builder: depends on packages/native (the rendered React Native form), a lower-layer this level may not use dependency; the rendered authoring UI allows runtime, compiler, builder, react, web',
    ]);
  });

  it('ignores host packages, so a new third-party dependency is not a layering finding', () => {
    expect(
      edgeProblems('packages/runtime', PACKAGE_RULES.runtime, [
        '@noble/hashes',
        'decimal.js',
        'make-plural',
        'react',
      ]),
    ).toEqual([]);
  });
});

describe('the example workspaces', () => {
  it('gives every example package a rule', () => {
    expect(EXAMPLES.filter((directory) => !isExampleLevel(directory))).toEqual([]);
  });

  it('declares no edge that a demo level may not use', () => {
    const problems = EXAMPLES.flatMap((directory) =>
      manifestProblems(`examples/${directory}/package.json`, exampleRule(directory)),
    );
    expect(problems).toEqual([]);
  });

  it('lets the fixture package re-export the published renderer, and nothing above it', () => {
    expect(manifestProblems('examples/shared/package.json', EXAMPLE_RULES.shared)).toEqual([]);
    expect(
      edgeProblems('examples/shared', EXAMPLE_RULES.shared, ['@azx-pbc/axiom-builder']),
    ).toHaveLength(1);
  });

  it('refuses a client demo that ships the compiler or the authoring store', () => {
    // The linter refuses the import too; this states the dependency a bundler would install even
    // when the import is deleted, which is the half the linter cannot see.
    expect(
      edgeProblems('examples/web', EXAMPLE_RULES.web, [
        '@azx-pbc/axiom-compiler',
        '@azx-pbc/axiom-builder',
      ]),
    ).toHaveLength(2);
    expect(
      edgeProblems('examples/mobile-rn-expo', EXAMPLE_RULES['mobile-rn-expo'], [
        '@azx-pbc/axiom-form-builder',
      ]),
    ).toHaveLength(1);
  });
});
