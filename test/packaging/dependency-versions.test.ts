import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The dependency set the hash path was verified against, asserted rather than assumed.
 *
 * Two failures brought this gate into being, and they have opposite shapes.
 *
 * The first was a *wrong version*: `canonicalize@4` calls `Array.prototype.map` on the value it
 * serialises, and the restricted canonicaliser hands its serialiser a *shielded* tree — records
 * and arrays copied onto prototype-less containers so no inherited `toJSON` can decide a report's
 * bytes. Under v4 every `canonicalizeRestricted`, and with it every `reportHash`, threw
 * `TypeError: object.map is not a function`, while the manifest and the lockfile named 5.1.0. The
 * wrong version lived only in `node_modules`: an absolute symlink into the store beside pnpm's own
 * `lock.yaml` and `.modules.yaml` saying 5.1.0. That is why every case below reads the *installed*
 * manifest by walking the module search path from the package that imports it — the same walk the
 * compiled code performs — rather than the declared range, which was never wrong.
 *
 * The second was that *no version could work*. `canonicalize@5` calls
 * `String.prototype.isWellFormed`, which is ES2024 and above this repository's ES2023/Hermes
 * floor, and `@4` both calls `map` and reads `toJSON` through the prototype chain — the exact
 * ambient-member reach the shield exists to deny. The runtime therefore carries its own RFC 8785
 * serialiser and takes no canonicalisation dependency at all. So the row for `canonicalize` is
 * the opposite of a pin: it must be declared nowhere and resolved nowhere, and the failure has to
 * explain *why* a later `pnpm add canonicalize` is wrong, because the available versions are two
 * different kinds of unusable.
 *
 * Pinning versions alone would have passed the 4.0.0 that actually broke the hash path: nothing
 * declared it. A forbidden row is what catches an artefact no manifest records.
 *
 * The third failure was a *declared dependency nothing imported*. `semver` sat in the root manifest
 * as `"catalog:"`, catalogued and locked, and no TypeScript lane resolved it: the only consumer was
 * an inline script inside `publish.yml`, which no type-aware gate reads, and `knip.json` carried an
 * `ignoreDependencies` entry that hid the fact. The release preflight then grew a hand-decoded
 * `x.y.z` grammar beside the dependency AGENTS.md names as the thing that replaced exactly that. A
 * version change under `semver` silently changes which tags are releasable, so it is pinned here
 * with the rest: the row below turns a resolution change into a red gate rather than a different
 * answer at the registry, which is the same service the `canonicalize` row performs.
 *
 * What this does not cover:
 * - a transitive dependency of a guarded package; only the guarded name is read;
 * - an unused copy left in `node_modules/.pnpm`, which nothing resolves — the stale
 *   `canonicalize@4.0.0` and `@5.1.0` directories that produced the incident are exactly that,
 *   and they are inert once no link the compiler reaches resolves to them;
 * - the bundles under `dist/`, which inline their dependencies at build time;
 * - a declared range *below* the verified pin that was never installed (the lockfile check
 *   catches the ones that reached it, and the install is what decides resolution).
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const LOCKFILE = path.join(ROOT, 'pnpm-lock.yaml');

interface VerifiedDependency {
  /** A pinned dependency: the installed version must be the one the code was verified against. */
  readonly kind: 'verified';
  readonly name: string;
  /** The workspace package the compiled code resolves through. */
  readonly packageDir: string;
  /** The exact version the hash path was verified against. */
  readonly verified: string;
  /** What the dependency decides, quoted in a failure so the reason travels with the number. */
  readonly role: string;
}

interface ForbiddenDependency {
  /** A dependency that must exist nowhere, in any version. */
  readonly kind: 'forbidden';
  readonly name: string;
  /** Why no version is admissible, quoted in every failure. */
  readonly role: string;
}

const CANONICALIZE: ForbiddenDependency = {
  kind: 'forbidden',
  name: 'canonicalize',
  role:
    'canonicalize@5 calls String.prototype.isWellFormed (ES2024, above the ES2023/Hermes floor) ' +
    'and @4 calls Array.prototype.map and reads toJSON through the prototype chain, which is the ' +
    'ambient member the shielded copies exist to deny; the runtime carries its own RFC 8785 ' +
    'serialiser instead',
};

const DECIMAL: VerifiedDependency = {
  kind: 'verified',
  name: 'decimal.js',
  packageDir: 'packages/runtime',
  verified: '10.6.0',
  role: 'exact decimal arithmetic behind every money and decimal value in a report',
};

const NOBLE_HASHES: VerifiedDependency = {
  kind: 'verified',
  name: '@noble/hashes',
  packageDir: 'packages/runtime',
  verified: '2.4.0',
  role: 'SHA-256 of the canonical bytes, and therefore the digest itself',
};

const MAKE_PLURAL: VerifiedDependency = {
  kind: 'verified',
  name: 'make-plural',
  packageDir: 'packages/runtime',
  verified: '8.2.0',
  role: 'CLDR cardinal plural rules and category lists; minor releases move plural categories',
};

const CFWORKER_JSON_SCHEMA: VerifiedDependency = {
  kind: 'verified',
  name: '@cfworker/json-schema',
  packageDir: 'packages/compiler',
  verified: '4.1.7',
  role: 'closed metaschema validation; a validator change decides which schema documents are admissible',
};

const MESSAGEFORMAT_PARSER: VerifiedDependency = {
  kind: 'verified',
  name: '@messageformat/parser',
  packageDir: 'packages/compiler',
  verified: '5.2.0',
  role: 'ICU message parsing into the compiled artifact AST; a parse change moves artifact bytes and digests',
};

const YAML: VerifiedDependency = {
  kind: 'verified',
  name: 'yaml',
  packageDir: 'packages/compiler',
  verified: '2.9.1',
  role: 'the authoring front door; a parse a different major admits is a different artifact',
};

const SEMVER: VerifiedDependency = {
  kind: 'verified',
  name: 'semver',
  // The root manifest declares it and `tools/release-preflight.ts` imports it, so the walk starts
  // at the workspace root — the same resolution the gate itself performs.
  packageDir: '.',
  verified: '7.8.6',
  role:
    'the release tag grammar the preflight refuses a version by, and the npm-CLI floor in publish.yml; ' +
    'a version change decides which tags are releasable',
};

const VERIFIED: readonly VerifiedDependency[] = [
  DECIMAL,
  NOBLE_HASHES,
  MAKE_PLURAL,
  CFWORKER_JSON_SCHEMA,
  MESSAGEFORMAT_PARSER,
  YAML,
  SEMVER,
];
const FORBIDDEN: readonly ForbiddenDependency[] = [CANONICALIZE];

/** What the tree currently holds for one pinned dependency. */
interface VerifiedFacts {
  /** The workspace manifest's own declaration; `catalog:` means the catalogue owns the range. */
  readonly declaration: string | undefined;
  /** The version the compiled code resolves, or `undefined` when it is not installed. */
  readonly installed: string | undefined;
}

/** Every way the tree disagrees with the verified pin, in the order a reader needs. */
function verifiedProblems(dependency: VerifiedDependency, facts: VerifiedFacts): readonly string[] {
  const problems: string[] = [];
  if (facts.declaration !== 'catalog:') {
    problems.push(
      `${dependency.name} is declared as ${JSON.stringify(facts.declaration ?? null)} in ` +
        `${dependency.packageDir}/package.json; it must be "catalog:" so one catalogue owns the range`,
    );
  }
  if (facts.installed !== dependency.verified) {
    problems.push(
      `${dependency.name}: expected ${dependency.verified} (${dependency.role}), ` +
        `observed ${facts.installed ?? 'not installed'} for ${dependency.packageDir}`,
    );
  }
  return problems;
}

/** What the tree currently holds for one forbidden dependency. */
interface ForbiddenFacts {
  /** Workspace manifests that declare it, as repo-relative `package.json` paths. */
  readonly declaredIn: readonly string[];
  /** Workspace packages whose module search path resolves it, as repo-relative directories. */
  readonly resolvedIn: readonly string[];
  /** Lockfile lines that name it, numbered. */
  readonly lockLines: readonly string[];
}

/** Every way the tree admits a dependency that must exist nowhere. */
function forbiddenProblems(
  dependency: ForbiddenDependency,
  facts: ForbiddenFacts,
): readonly string[] {
  const reason = `${dependency.name} is forbidden: ${dependency.role}`;
  const problems: string[] = [];
  if (facts.declaredIn.length > 0) {
    problems.push(
      `${reason}. expected nowhere, observed declared in ${facts.declaredIn.join(', ')}`,
    );
  }
  if (facts.resolvedIn.length > 0) {
    problems.push(
      `${reason}. expected nowhere, observed resolved for ${facts.resolvedIn.join(', ')}`,
    );
  }
  if (facts.lockLines.length > 0) {
    problems.push(
      `${reason}. expected nowhere, observed in pnpm-lock.yaml at ${facts.lockLines.join('; ')}`,
    );
  }
  return problems;
}

/** A JSON or YAML-shaped value narrowed to a plain record, never an array or `null`. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (cause) {
    throw new Error(`cannot read ${file}: ${String(cause)}`);
  }
}

function stringMember(value: unknown, key: string, where: string): string | undefined {
  if (!isRecord(value)) throw new Error(`${where} is not a JSON object`);
  const member = value[key];
  return typeof member === 'string' ? member : undefined;
}

/** The manifest sections a workspace member can declare a dependency in. */
const DECLARATION_SECTIONS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

/**
 * The installed manifest Node would use for `name` from `packageDir`, or `undefined`.
 *
 * Read through the module search paths rather than `require.resolve`, so the answer is the
 * installed manifest whether or not the package exports `./package.json`: the v4 artefact
 * declares no `exports` map at all, and a guard that could not read a v4 manifest would miss
 * exactly the downgrade it exists to catch.
 */
function installedManifest(name: string, packageDir: string): string | undefined {
  const searchFrom = createRequire(path.join(ROOT, packageDir, 'package.json'));
  const directories = searchFrom.resolve.paths(name) ?? [];
  for (const directory of directories) {
    const candidate = path.join(directory, name, 'package.json');
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** The installed version of `name` a compiled import from `packageDir` resolves, or `undefined`. */
function installedVersion(name: string, packageDir: string): string | undefined {
  const manifest = installedManifest(name, packageDir);
  if (manifest === undefined) return undefined;
  const version = stringMember(readJson(manifest), 'version', manifest);
  if (version === undefined) throw new Error(`${manifest} states no version`);
  return version;
}

/** What a workspace package's manifest declares for `name`, or `undefined` if it omits it. */
function declaration(packageDir: string, name: string): string | undefined {
  const manifest = readJson(path.join(ROOT, packageDir, 'package.json'));
  if (!isRecord(manifest)) throw new Error(`${packageDir}/package.json is not a JSON object`);
  for (const section of DECLARATION_SECTIONS) {
    const declared = manifest[section];
    if (!isRecord(declared)) continue;
    const range = stringMember(declared, name, `${packageDir}/package.json ${section}`);
    if (range !== undefined) return range;
  }
  return undefined;
}

/**
 * Every workspace member's directory, relative to the root, in a stable order.
 *
 * The workspace globs are `packages/*` and `examples/*` plus the root (`pnpm-workspace.yaml`), so
 * this walk covers every manifest pnpm installs from without parsing YAML to rediscover them.
 */
function workspacePackageDirs(): readonly string[] {
  const directories = ['.'];
  for (const parent of ['packages', 'examples']) {
    const absolute = path.join(ROOT, parent);
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(path.join(absolute, entry.name, 'package.json'))) {
        directories.push(`${parent}/${entry.name}`);
      }
    }
  }
  return directories;
}

/** Lockfile lines that name `name` as a key or a package, numbered from one. */
function lockLinesMentioning(name: string): readonly string[] {
  return readFileSync(LOCKFILE, 'utf8')
    .split('\n')
    .flatMap((line, index) => {
      const key = line.trimStart().replace(/^'/, '');
      const named = key.startsWith(`${name}:`) || key.startsWith(`${name}@`);
      return named ? [`${String(index + 1)}: ${key}`] : [];
    });
}

function verifiedFactsFor(dependency: VerifiedDependency): VerifiedFacts {
  return {
    declaration: declaration(dependency.packageDir, dependency.name),
    installed: installedVersion(dependency.name, dependency.packageDir),
  };
}

function forbiddenFactsFor(dependency: ForbiddenDependency): ForbiddenFacts {
  const directories = workspacePackageDirs();
  return {
    declaredIn: directories
      .filter((directory) => declaration(directory, dependency.name) !== undefined)
      .map((directory) => `${directory}/package.json`),
    resolvedIn: directories.filter(
      (directory) => installedManifest(dependency.name, directory) !== undefined,
    ),
    lockLines: lockLinesMentioning(dependency.name),
  };
}

describe('the dependency set the hash path was verified against', () => {
  for (const dependency of VERIFIED) {
    it(`${dependency.name} is the verified ${dependency.verified}, resolved the way the code resolves it`, () => {
      expect(verifiedProblems(dependency, verifiedFactsFor(dependency))).toEqual([]);
    });
  }

  for (const dependency of FORBIDDEN) {
    it(`${dependency.name} is declared nowhere and resolved nowhere`, () => {
      expect(forbiddenProblems(dependency, forbiddenFactsFor(dependency))).toEqual([]);
    });
  }

  it('plants a downgraded canonicalize and reports both versions', () => {
    const problems = verifiedProblems(
      { ...DECIMAL, name: 'canonicalize', verified: '5.1.0', role: 'the version that broke' },
      { declaration: 'catalog:', installed: '4.0.0' },
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('expected 5.1.0');
    expect(problems[0]).toContain('observed 4.0.0');
  });

  it('plants a manifest that pins its own range instead of the catalogue', () => {
    const problems = verifiedProblems(DECIMAL, {
      declaration: '^9.0.0',
      installed: '10.6.0',
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('"^9.0.0"');
    expect(problems[0]).toContain('must be "catalog:"');
  });

  it('plants a pinned dependency that is not installed at all', () => {
    const problems = verifiedProblems(DECIMAL, { declaration: 'catalog:', installed: undefined });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('observed not installed');
  });

  it('plants a forbidden canonicalize that a manifest declares', () => {
    const problems = forbiddenProblems(CANONICALIZE, {
      declaredIn: ['packages/runtime/package.json'],
      resolvedIn: [],
      lockLines: [],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('expected nowhere');
    expect(problems[0]).toContain('observed declared in packages/runtime/package.json');
    expect(problems[0]).toContain('isWellFormed');
    expect(problems[0]).toContain('shielded');
  });

  it('plants a forbidden canonicalize that an out-of-band link resolves', () => {
    const problems = forbiddenProblems(CANONICALIZE, {
      declaredIn: [],
      resolvedIn: ['packages/runtime', '.'],
      lockLines: [],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('observed resolved for packages/runtime, .');
  });

  it('plants a forbidden canonicalize that only the lockfile records', () => {
    const problems = forbiddenProblems(CANONICALIZE, {
      declaredIn: [],
      resolvedIn: [],
      lockLines: ['3417: canonicalize@5.1.0:'],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('observed in pnpm-lock.yaml at 3417: canonicalize@5.1.0:');
  });
});
