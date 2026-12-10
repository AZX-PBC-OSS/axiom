/**
 * The release preflight: the tag names the version every package publishes, that version is
 * recorded in the changelog, the tree publishes exactly what is committed, and the publish order
 * respects the dependency graph.
 *
 * A publish is one-way — the registry refuses the same version twice — so the checks that must
 * hold before the first upload run here rather than inside the publish loop. What this refuses:
 *
 *   * a tag that is not a semver release version — `01.2.3` and `0.0.1-01` have the shape and are
 *     not semver, and `1.2.3+meta` names a version npm strips at upload, so the tag and the
 *     registry would disagree about what was released;
 *   * a tag that does not match a package's version (packages at three versions cannot be
 *     released as one), or a package set that is not the published one;
 *   * a package published before a workspace sibling it imports (the tarball would install a
 *     dependency the registry does not have yet);
 *   * a version no `CHANGELOG.md` heading records (a release nobody can read afterwards), or one
 *     recorded twice (two entries for one version: the reader cannot tell which describes the
 *     upload, and the second is the shape a rewritten release or an unremoved curated entry takes);
 *   * a runtime whose `version.ts` reports a version other than the one the packages publish (the
 *     constant ships inside the tarball, so the published runtime would contradict its own package);
 *   * a sealed Expr v1 answer the corpus no longer reproduces (a released answer may not move);
 *   * an uncommitted file (the tag would name bytes other than the ones that publish).
 *
 * The manifest checks are pure functions of the tag and the manifests, so a test can plant a
 * defect in a list without a repository; the changelog, runtime-version and tree checks read the
 * checkout and are composed by the command the release lane runs.
 *
 * Usage: tsx tools/release-preflight.ts <tag>   (the tag the workflow is running, e.g. v0.0.1)
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';
import type { Expression } from '@babel/parser';
import * as semver from 'semver';
import { isEntryPoint, repoRootFrom } from './cli.js';
import { answerLockProblems } from './expr-lock.js';

/** The packages a release publishes, in the order their dependency graph allows. */
export const RELEASE_DIRECTORIES = [
  'runtime',
  'compiler',
  'react',
  'builder',
  'web',
  'native',
  'form-builder',
  'axiom',
] as const;

/** One package read from its own manifest, as the preflight sees it. */
export interface ReleasePackage {
  readonly directory: string;
  readonly version: string;
  /** The workspace siblings this package imports, by directory name. */
  readonly workspaceDependencies: readonly string[];
}

/**
 * The version a tag releases: `v0.0.1` releases `0.0.1`, anything else is refused.
 *
 * `semver` owns the grammar. A hand-decoded `x.y.z` split is what AGENTS.md's dependency table says
 * this library replaced, and it disagrees in exactly the cases that matter: `01.2.3` and
 * `0.0.1-01` are not semver, so npm refuses either at upload.
 *
 * The comparison is against `semver.valid`'s canonical text, not against null, because the library
 * answers "valid" for inputs whose canonical form differs: `1.2.3+meta` is valid semver (build
 * metadata takes no part in precedence) and `valid` returns `1.2.3`, while npm strips the metadata
 * at upload — so a tag spelling it would name a version the registry never holds. Comparing the tag's
 * text with the canonical version refuses that spelling, and any other non-canonical one, without a
 * second rule.
 */
export function versionOfTag(tag: string): string | undefined {
  const match = /^v(.+)$/.exec(tag);
  const version = match?.[1];
  if (version === undefined) return undefined;
  return semver.valid(version) === version ? version : undefined;
}

/**
 * Whether a level-two heading names `version` exactly.
 *
 * `## 0.0.1`, `## [0.0.1]`, `## 0.0.1 — 2026-11-24` and `## 0.0.1 (2026-11-24)` all name it, and
 * the character after the version decides: `## 0.0.10` and `## 0.0.1-alpha.1` are not a record of
 * `0.0.1`, so neither a longer version nor a prerelease can borrow the release's entry.
 */
function headingNamesVersion(line: string, version: string): boolean {
  if (!line.startsWith('## ')) return false;
  const heading = line.slice(2).trim();
  const bare = heading.startsWith('[') ? heading.slice(1) : heading;
  if (!bare.startsWith(version)) return false;
  const next = bare.charAt(version.length);
  return next === '' || next === ']' || /[\s—–:]/.test(next);
}

/**
 * The 1-based numbers of the lines whose level-two heading names `version`.
 *
 * A number rather than a boolean because the refusal has to name where the entries are: an
 * operator repairing a duplicate needs the line to delete, not the fact that one exists.
 */
export function changelogHeadingLines(text: string, version: string): readonly number[] {
  const lines: number[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    if (headingNamesVersion(line, version)) lines.push(index + 1);
  }
  return lines;
}

/** Line numbers as an operator reads them: `6 and 41`, `6, 41 and 58`. */
function linesAsProse(lines: readonly number[]): string {
  const words = lines.map((line) => String(line));
  const last = words.at(-1);
  if (last === undefined) return '';
  if (words.length === 1) return last;
  return `${words.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * Every reason the changelog does not record the release exactly once, in a stable order.
 *
 * A tag that names no version is already refused by `releaseProblems`, so this stays silent on it
 * rather than repeating the same refusal in different words. One entry is the contract: a second
 * heading for one version cannot both describe the upload, and the duplicate is exactly what an
 * unremoved curated entry beside release-please's generated one produces — `## 0.0.1 — 2026-11-24`
 * and `## [0.0.1](…) (2026-11-24)` are two records of one release, and neither reader nor tool can
 * choose between them.
 */
export function changelogProblems(root: string, tag: string): readonly string[] {
  const version = versionOfTag(tag);
  if (version === undefined) return [];
  let text: string;
  try {
    text = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return [`CHANGELOG.md cannot be read, so the release has no record: ${cause}`];
  }
  const headings = changelogHeadingLines(text, version);
  if (headings.length === 0) {
    return [
      `CHANGELOG.md has no "## ${version}" heading, so the release would ship without a record of what changed`,
    ];
  }
  if (headings.length === 1) return [];
  return [
    `CHANGELOG.md records ${version} on lines ${linesAsProse(headings)}; one version has one entry, so more than one record of the upload is refused`,
  ];
}

/** The source that carries the version the published runtime reports. */
const REPORTED_VERSION_SOURCE = 'packages/runtime/src/version.ts';

/** The string a source expression spells, unwrapping the type-only wrappers a declaration may carry. */
function literalString(expression: Expression | null | undefined): string | undefined {
  if (expression === null || expression === undefined) return undefined;
  switch (expression.type) {
    case 'StringLiteral':
      return expression.value;
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSTypeAssertion':
      return literalString(expression.expression);
    default:
      return undefined;
  }
}

/**
 * The text `const <name> = '…'` binds in one module, read from the declaration rather than a comment.
 *
 * A text search for `NAME = '…'` also matches the same words in a comment or a string, so the source
 * is parsed with `@babel/parser`; a parse failure is the caller's refusal, because a file that does
 * not parse cannot state a version.
 */
function declaredStringConstant(text: string, name: string): string | undefined {
  const file = parse(text, { sourceType: 'module', plugins: ['typescript'] });
  let value: string | undefined;
  for (const statement of file.program.body) {
    const declaration =
      statement.type === 'VariableDeclaration'
        ? statement
        : statement.type === 'ExportNamedDeclaration'
          ? statement.declaration
          : undefined;
    if (declaration?.type !== 'VariableDeclaration') continue;
    for (const declarator of declaration.declarations) {
      if (declarator.id.type !== 'Identifier' || declarator.id.name !== name) continue;
      const literal = literalString(declarator.init);
      if (literal !== undefined) value = literal;
    }
  }
  return value;
}

/**
 * Every reason the runtime does not report the version this tag publishes.
 *
 * `AXIOM_VERSION` is compiled into `dist/version.js` and ships inside the runtime tarball, so a
 * build reporting `0.0.1` while the manifests publish `0.0.2` is a published runtime that
 * contradicts its own package and every artifact stamp it admits. This reads the source, so the
 * gate answers before anything is packed and names the file an operator has to edit. The constant
 * comes from the parsed declaration, not a text search: a comment naming a version is not a binding.
 */
export function reportedVersionProblems(root: string, tag: string): readonly string[] {
  const version = versionOfTag(tag);
  if (version === undefined) return [];
  let text: string;
  try {
    text = readFileSync(path.join(root, REPORTED_VERSION_SOURCE), 'utf8');
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return [
      `${REPORTED_VERSION_SOURCE} cannot be read, so the version the runtime reports cannot be checked: ${cause}`,
    ];
  }
  let reported: string | undefined;
  try {
    reported = declaredStringConstant(text, 'AXIOM_VERSION');
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return [
      `${REPORTED_VERSION_SOURCE} cannot be parsed, so the version the runtime reports cannot be read: ${cause}`,
    ];
  }
  if (reported === undefined) {
    return [
      `${REPORTED_VERSION_SOURCE} declares no AXIOM_VERSION, so the version the runtime reports cannot be read`,
    ];
  }
  if (reported !== version) {
    return [
      `${REPORTED_VERSION_SOURCE} reports ${reported} but the tag releases ${version}; the published runtime would name a version its own package does not carry`,
    ];
  }
  return [];
}

/** Every refusal that reads the checkout rather than the manifests: changelog and runtime. */
export function checkoutProblems(root: string, tag: string): readonly string[] {
  return [...changelogProblems(root, tag), ...reportedVersionProblems(root, tag)];
}

/** The marker release-please rewrites the runtime's version constant through. */
const RELEASE_PLEASE_MARKER = 'x-release-please-version';

/** The release-please file that lists the manifests one bump must move together. */
const RELEASE_PLEASE_CONFIG = 'release-please-config.json';

/**
 * The facts one release states once: one licence, one Node floor, and every manifest on the bump
 * list.
 *
 * These are properties of the package set, not of a tag, so they are read from the checkout the
 * release lane runs rather than from the tag. A manifest that left the bump list would publish an
 * older version than its siblings (the next tag then disagrees with it, `releaseProblems` names
 * it), and a `version.ts` without release-please's marker is a constant the next bump cannot move.
 *
 * @param root the repository root the release lane runs in
 * @returns every way the package set disagrees with itself, empty when it is one release
 */
export function lockstepProblems(root: string): readonly string[] {
  const read = (relative: string): string => readFileSync(path.join(root, relative), 'utf8');
  try {
    const rootLicence = read('LICENSE');
    const problems: string[] = [];
    const versions = new Set<string>();
    for (const directory of RELEASE_DIRECTORIES) {
      const relative = `packages/${directory}/package.json`;
      const manifest: unknown = JSON.parse(read(relative));
      if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
        problems.push(`${relative} is not an object`);
        continue;
      }
      const record = manifest as Readonly<Record<string, unknown>>;
      if (typeof record['version'] === 'string') versions.add(record['version']);
      if (record['license'] !== 'MIT') {
        problems.push(
          `${relative} declares license ${JSON.stringify(record['license'] ?? null)}, not MIT`,
        );
      }
      const engines = record['engines'];
      const node =
        typeof engines === 'object' && engines !== null
          ? (engines as Readonly<Record<string, unknown>>)['node']
          : undefined;
      if (node !== '>=24') {
        problems.push(
          `${relative} declares engines.node ${JSON.stringify(node ?? null)}, not ">=24"`,
        );
      }
      if (read(`packages/${directory}/LICENSE`) !== rootLicence) {
        problems.push(`packages/${directory}/LICENSE is not the root licence text`);
      }
    }

    const readObject = (relative: string): Readonly<Record<string, unknown>> | undefined => {
      const parsed: unknown = JSON.parse(read(relative));
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Readonly<Record<string, unknown>>)
        : undefined;
    };
    const rootManifest = readObject('package.json');
    if (rootManifest === undefined) {
      problems.push('package.json is not an object');
    } else if (rootManifest['license'] !== 'MIT') {
      problems.push(
        `package.json declares license ${JSON.stringify(rootManifest['license'] ?? null)}, not MIT`,
      );
    }
    const releaseManifest = readObject('.release-please-manifest.json');
    if (releaseManifest === undefined) {
      problems.push('.release-please-manifest.json is not an object');
    }
    const expectedVersion = versions.size === 1 ? [...versions][0] : undefined;
    if (expectedVersion !== undefined) {
      if (rootManifest !== undefined && rootManifest['version'] !== expectedVersion) {
        problems.push(
          `the root package version ${String(rootManifest['version'])} does not match ${expectedVersion}`,
        );
      }
      if (releaseManifest !== undefined && releaseManifest['.'] !== expectedVersion) {
        problems.push(
          `the release-please manifest version ${String(releaseManifest['.'])} does not match ${expectedVersion}`,
        );
      }
    }

    const config: unknown = JSON.parse(read(RELEASE_PLEASE_CONFIG));
    const packages =
      typeof config === 'object' && config !== null && !Array.isArray(config)
        ? (config as Readonly<Record<string, unknown>>)['packages']
        : undefined;
    const rootPackage =
      typeof packages === 'object' && packages !== null && !Array.isArray(packages)
        ? (packages as Readonly<Record<string, unknown>>)['.']
        : undefined;
    const extraFiles =
      typeof rootPackage === 'object' && rootPackage !== null && !Array.isArray(rootPackage)
        ? (rootPackage as Readonly<Record<string, unknown>>)['extra-files']
        : undefined;
    if (!Array.isArray(extraFiles)) {
      problems.push(`${RELEASE_PLEASE_CONFIG} states no extra-files for the root package`);
    } else {
      const listed = new Set(
        extraFiles.flatMap((entry) => {
          if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
          const record = entry as Readonly<Record<string, unknown>>;
          return record['type'] === 'json' && typeof record['path'] === 'string'
            ? [`${record['path']}#${String(record['jsonpath'])}`]
            : [];
        }),
      );
      for (const directory of RELEASE_DIRECTORIES) {
        const expected = `packages/${directory}/package.json#$.version`;
        if (!listed.has(expected)) {
          problems.push(`${RELEASE_PLEASE_CONFIG} does not bump ${expected}`);
        }
      }
      const movesVersionSource = extraFiles.some((entry) => {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return false;
        const record = entry as Readonly<Record<string, unknown>>;
        return record['type'] === 'generic' && record['path'] === REPORTED_VERSION_SOURCE;
      });
      if (!movesVersionSource) {
        problems.push(`${RELEASE_PLEASE_CONFIG} does not bump ${REPORTED_VERSION_SOURCE}`);
      }
    }
    if (!read(REPORTED_VERSION_SOURCE).includes(RELEASE_PLEASE_MARKER)) {
      problems.push(
        `${REPORTED_VERSION_SOURCE} carries no ${RELEASE_PLEASE_MARKER} marker, so the next bump cannot rewrite its constant`,
      );
    }
    return problems;
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return [`the release's shared facts cannot be read: ${cause}`];
  }
}

/**
 * Every uncommitted change in the checkout, one problem per path.
 *
 * The tag names a commit; the lane builds the working tree. A modified tracked file means the
 * tarball about to be uploaded is not the bytes the tag records, and `pnpm publish
 * --no-git-checks` would not stop it. An untracked file counts for the same reason: `tsc -b`
 * compiles every source under each package's src directory, so a new file nobody committed lands
 * in `dist` and ships inside `files: ["dist"]`. Ignored build output (`dist`, `node_modules`,
 * `.tsbuildinfo`) is not a change, so the check does not fire on the artifacts the build writes.
 */
export function workingTreeProblems(root: string): readonly string[] {
  let status: string;
  try {
    status = execFileSync('git', ['status', '--porcelain'], {
      cwd: root,
      encoding: 'utf8',
    });
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return [`git status failed, so a clean tree cannot be proven: ${cause}`];
  }
  return status
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => `the working tree is dirty: ${line}`);
}

/**
 * Every reason the tag and the package set cannot be released, in a stable order.
 *
 * An empty list is the only state that permits a publish. Each message names the file or the tag
 * that would have to change, so the operator repairs the input rather than the tool.
 */
export function releaseProblems(
  tag: string,
  packages: readonly ReleasePackage[],
): readonly string[] {
  const problems: string[] = [];
  const expected = versionOfTag(tag);

  if (expected === undefined) problems.push(`release tag "${tag}" is not v<semver>`);
  if (packages.length !== RELEASE_DIRECTORIES.length) {
    problems.push(
      `expected ${RELEASE_DIRECTORIES.length} publishable packages, read ${packages.length}`,
    );
  }

  const versions = [...new Set(packages.map(({ version }) => version))].sort();
  if (versions.length > 1) {
    problems.push(`the packages disagree on the version: ${versions.join(', ')}`);
  }
  if (expected !== undefined) {
    for (const { directory, version } of packages) {
      if (version !== expected) {
        problems.push(`packages/${directory} is ${version} but the tag is ${tag}`);
      }
    }
  }

  const position = new Map(packages.map(({ directory }, index) => [directory, index]));
  for (const [index, { directory, workspaceDependencies }] of packages.entries()) {
    for (const dependency of workspaceDependencies) {
      const dependencyIndex = position.get(dependency);
      if (dependencyIndex !== undefined && dependencyIndex > index) {
        problems.push(
          `packages/${directory} depends on packages/${dependency}, which would publish after it`,
        );
      }
    }
  }
  return problems;
}

/** Read every package manifest's version and workspace dependencies from one repository root. */
export function readReleasePackages(root: string): readonly ReleasePackage[] {
  return RELEASE_DIRECTORIES.map((directory) => {
    const manifest: unknown = JSON.parse(
      readFileSync(path.join(root, 'packages', directory, 'package.json'), 'utf8'),
    );
    if (typeof manifest !== 'object' || manifest === null) {
      throw new Error(`packages/${directory}/package.json is not an object`);
    }
    const record = manifest as Readonly<Record<string, unknown>>;
    const version = record['version'];
    if (typeof version !== 'string') {
      throw new Error(`packages/${directory}/package.json declares no version`);
    }
    const dependencies = record['dependencies'];
    const workspaceDependencies =
      typeof dependencies === 'object' && dependencies !== null
        ? Object.entries(dependencies)
            .filter(([, range]) => typeof range === 'string' && range.startsWith('workspace:'))
            .map(([name]) =>
              name === '@azx-pbc/axiom' ? 'axiom' : name.replace(/^@azx-pbc\/axiom-/, ''),
            )
        : [];
    return { directory, version, workspaceDependencies };
  });
}

/** Runs the preflight against one repository root and tag; the runner owns printing and exit. */
export function preflight(
  root: string,
  tag: string,
): Readonly<{ message: string; problems: readonly string[] }> {
  const packages = readReleasePackages(root);
  const problems = releaseProblems(tag, packages);
  return {
    message: `release: ${tag} is the version all ${packages.length} packages publish, in dependency order`,
    problems,
  };
}

if (isEntryPoint(import.meta.url)) {
  const tag = process.argv[2];
  if (tag === undefined || tag === '--help' || tag === '-h') {
    // `--help` is a question about the gate, refused tags are a failure of one: they exit apart so
    // a script can tell "asked for usage" from "this tag cannot be released".
    const usage = [
      'usage: tsx tools/release-preflight.ts <tag>',
      '',
      'Refuses a release the repository cannot honour, before the first upload:',
      '  the tag is v<semver>;',
      '  every published package states that one version, one licence and one Node floor;',
      '  the packages publish in dependency order;',
      '  release-please bumps every manifest and the runtime version constant;',
      '  CHANGELOG.md carries exactly one heading naming that version;',
      '  packages/runtime/src/version.ts reports that version;',
      '  every sealed Expr v1 answer still matches the corpus;',
      '  no file in the checkout is uncommitted, so the tag names the bytes that publish.',
      '',
      'exit: 0 releasable, 1 refused, 2 usage',
    ].join('\n');
    if (tag === undefined) console.error(usage);
    else console.log(usage);
    process.exitCode = tag === undefined ? 2 : 0;
  } else {
    const root = repoRootFrom(import.meta.url);
    const result = preflight(root, tag);
    const problems = [
      ...result.problems,
      ...checkoutProblems(root, tag),
      ...lockstepProblems(root),
      ...(await answerLockProblems(root)),
      ...workingTreeProblems(root),
    ];
    if (problems.length === 0) {
      console.log(result.message);
      console.log(
        'release: CHANGELOG.md records the version once, the runtime reports it, and the checkout is committed',
      );
    } else {
      // One problem per line, as the other gates print them; the operator repairs all at once.
      for (const problem of problems) console.error(`release-preflight: ${problem}`);
      process.exitCode = 1;
    }
  }
}
