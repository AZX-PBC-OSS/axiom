/**
 * `pnpm dependencies:check`: the dependency set the hash path was verified against.
 *
 * Two failures brought this gate into being, and they have opposite shapes.
 *
 * The first was a *wrong version*: `canonicalize@4` calls `Array.prototype.map` on the value it
 * serialises, and the restricted canonicaliser hands its serialiser a *shielded* tree — records
 * and arrays copied onto prototype-less containers so no inherited `toJSON` can decide a report's
 * bytes. Under v4 every `canonicalizeRestricted`, and with it every `reportHash`, threw
 * `TypeError: object.map is not a function`, while the manifest and the lockfile named 5.1.0.
 * The wrong version lived only in `node_modules`: an absolute symlink into the store beside
 * pnpm's own `lock.yaml` and `.modules.yaml` saying 5.1.0. That is why every case below reads the
 * *installed* manifest by walking the module search path from the package that imports it — the
 * same walk the compiled code performs — rather than the declared range, which was never wrong.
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
 * What this does not cover:
 * - a transitive dependency of a guarded package; only the guarded name is read;
 * - an unused copy left in `node_modules/.pnpm`, which nothing resolves — the stale
 *   `canonicalize@4.0.0` and `@5.1.0` directories that produced the incident are exactly that,
 *   and they are inert once no link the compiler reaches resolves to them;
 * - the bundles under `dist/`, which inline their dependencies at build time;
 * - a declared range *below* the verified pin that was never installed (the lockfile check
 *   catches the ones that reached it, and the install is what decides resolution).
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { isEntryPoint, repoRootFrom } from './cli.js';
import { workspacePackages } from './workspace-packages.js';

/** A pinned dependency: the installed version must be the one the code was verified against. */
export interface VerifiedDependency {
  readonly name: string;
  /** The workspace package the compiled code resolves through. */
  readonly packageDir: string;
  /** The exact version the hash path was verified against. */
  readonly verified: string;
  /** What the dependency decides, quoted in a failure so the reason travels with the number. */
  readonly role: string;
}

/** A dependency that must exist nowhere, in any version. */
export interface ForbiddenDependency {
  readonly name: string;
  /** Why no version is admissible, quoted in every failure. */
  readonly role: string;
}

const DECIMAL: VerifiedDependency = {
  name: 'decimal.js',
  packageDir: 'packages/runtime',
  verified: '10.6.0',
  role: 'exact decimal arithmetic behind every money and decimal value in a report',
};

const NOBLE_HASHES: VerifiedDependency = {
  name: '@noble/hashes',
  packageDir: 'packages/runtime',
  verified: '2.4.0',
  role: 'SHA-256 of the canonical bytes, and therefore the digest itself',
};

const MAKE_PLURAL: VerifiedDependency = {
  name: 'make-plural',
  packageDir: 'packages/runtime',
  verified: '8.2.0',
  role: 'CLDR cardinal plural rules and category lists; minor releases move plural categories',
};

const CFWORKER_JSON_SCHEMA: VerifiedDependency = {
  name: '@cfworker/json-schema',
  packageDir: 'packages/compiler',
  verified: '4.1.8',
  role: 'closed metaschema validation; a validator change decides which schema documents are admissible',
};

const MESSAGEFORMAT_PARSER: VerifiedDependency = {
  name: '@messageformat/parser',
  packageDir: 'packages/compiler',
  verified: '5.2.0',
  role: 'ICU message parsing into the compiled artifact AST; a parse change moves artifact bytes and digests',
};

const YAML: VerifiedDependency = {
  name: 'yaml',
  packageDir: 'packages/compiler',
  verified: '2.9.1',
  role: 'the authoring front door; a parse a different major admits is a different artifact',
};

const SEMVER: VerifiedDependency = {
  name: 'semver',
  // The root manifest declares it and `tools/release-preflight.ts` imports it, so the walk starts
  // at the workspace root — the same resolution the gate itself performs.
  packageDir: '.',
  verified: '7.8.6',
  role:
    'the release tag grammar the preflight refuses a version by, and the npm-CLI floor in publish.yml; ' +
    'a version change decides which tags are releasable',
};

const CANONICALIZE: ForbiddenDependency = {
  name: 'canonicalize',
  role:
    'canonicalize@5 calls String.prototype.isWellFormed (ES2024, above the ES2023/Hermes floor) ' +
    'and @4 calls Array.prototype.map and reads toJSON through the prototype chain, which is the ' +
    'ambient member the shielded copies exist to deny; the runtime carries its own RFC 8785 ' +
    'serialiser instead',
};

export const VERIFIED: readonly VerifiedDependency[] = [
  DECIMAL,
  NOBLE_HASHES,
  MAKE_PLURAL,
  CFWORKER_JSON_SCHEMA,
  MESSAGEFORMAT_PARSER,
  YAML,
  SEMVER,
];

export const FORBIDDEN: readonly ForbiddenDependency[] = [CANONICALIZE];

/** What the tree currently holds for one pinned dependency. */
export interface VerifiedFacts {
  /** The workspace manifest's own declaration; `catalog:` means the catalogue owns the range. */
  readonly declaration: string | undefined;
  /** The version the compiled code resolves, or `undefined` when it is not installed. */
  readonly installed: string | undefined;
}

/** Every way the tree disagrees with the verified pin, in the order a reader needs. */
export function verifiedProblems(
  dependency: VerifiedDependency,
  facts: VerifiedFacts,
): readonly string[] {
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
export interface ForbiddenFacts {
  /** Workspace manifests that declare it, as repo-relative `package.json` paths. */
  readonly declaredIn: readonly string[];
  /** Workspace packages whose module search path resolves it, as repo-relative directories. */
  readonly resolvedIn: readonly string[];
  /** Lockfile lines that name it, numbered. */
  readonly lockLines: readonly string[];
}

/** Every way the tree admits a dependency that must exist nowhere. */
export function forbiddenProblems(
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

/** A JSON value narrowed to a plain record, never an array or `null`. */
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
function installedManifest(root: string, name: string, packageDir: string): string | undefined {
  const searchFrom = createRequire(path.join(root, packageDir, 'package.json'));
  const directories = searchFrom.resolve.paths(name) ?? [];
  for (const directory of directories) {
    const candidate = path.join(directory, name, 'package.json');
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** The installed version of `name` a compiled import from `packageDir` resolves, or `undefined`. */
function installedVersion(root: string, name: string, packageDir: string): string | undefined {
  const manifest = installedManifest(root, name, packageDir);
  if (manifest === undefined) return undefined;
  const version = stringMember(readJson(manifest), 'version', manifest);
  if (version === undefined) throw new Error(`${manifest} states no version`);
  return version;
}

/** What a workspace package's manifest declares for `name`, or `undefined` if it omits it. */
function declaration(root: string, packageDir: string, name: string): string | undefined {
  const manifest = readJson(path.join(root, packageDir, 'package.json'));
  if (!isRecord(manifest)) throw new Error(`${packageDir}/package.json is not a JSON object`);
  for (const section of DECLARATION_SECTIONS) {
    const declared = manifest[section];
    if (!isRecord(declared)) continue;
    const range = stringMember(declared, name, `${packageDir}/package.json ${section}`);
    if (range !== undefined) return range;
  }
  return undefined;
}

/** Lockfile lines that name `name` as a key or a package, numbered from one. */
function lockLinesMentioning(root: string, name: string): readonly string[] {
  return readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8')
    .split('\n')
    .flatMap((line, index) => {
      const key = line.trimStart().replace(/^'/, '');
      const named = key.startsWith(`${name}:`) || key.startsWith(`${name}@`);
      return named ? [`${String(index + 1)}: ${key}`] : [];
    });
}

/** Every way the tree disagrees with the verified dependency set. */
export function dependencyPinProblems(root: string): readonly string[] {
  const problems: string[] = [];
  for (const dependency of VERIFIED) {
    problems.push(
      ...verifiedProblems(dependency, {
        declaration: declaration(root, dependency.packageDir, dependency.name),
        installed: installedVersion(root, dependency.name, dependency.packageDir),
      }),
    );
  }
  // The workspace manifest is the authority for every member, including a future glob outside
  // `packages/` and `examples/`; the root is the one manifest that glob does not name.
  const directories = ['.', ...workspacePackages(root).map((entry) => entry.directory)];
  for (const dependency of FORBIDDEN) {
    problems.push(
      ...forbiddenProblems(dependency, {
        declaredIn: directories
          .filter((directory) => declaration(root, directory, dependency.name) !== undefined)
          .map((directory) => `${directory}/package.json`),
        resolvedIn: directories.filter(
          (directory) => installedManifest(root, dependency.name, directory) !== undefined,
        ),
        lockLines: lockLinesMentioning(root, dependency.name),
      }),
    );
  }
  return problems;
}

if (isEntryPoint(import.meta.url)) {
  const root = repoRootFrom(import.meta.url);
  try {
    const problems = dependencyPinProblems(root);
    if (problems.length === 0) {
      console.log(
        `dependencies:check: ${String(VERIFIED.length)} pinned dependencies resolve as verified and ${String(FORBIDDEN.length)} forbidden ${FORBIDDEN.length === 1 ? 'name' : 'names'} exist${FORBIDDEN.length === 1 ? 's' : ''} nowhere`,
      );
    } else {
      for (const problem of problems) console.error(`dependencies:check: ${problem}`);
      process.exitCode = 1;
    }
  } catch (error) {
    // A gate that cannot read the tree is an operator-facing failure, not a crash: one line and
    // the exit code `--check` promises CI, with no stack trace over the cause.
    console.error(`dependencies:check: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
