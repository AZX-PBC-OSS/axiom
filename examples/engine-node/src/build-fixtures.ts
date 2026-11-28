/**
 * Regenerating the four fixtures' compiled files, and failing when they are stale.
 *
 * The example reads only what the `axiom-cli` command line emitted, so this module runs that command
 * line — `compile` for each authored schema and `compile-dataset` for each dataset installation —
 * and byte-compares the result with the committed files. It is not a second compiler: it imports
 * no compiler symbol, and every document it produces came from the same binary an operator runs.
 *
 * The default run rewrites nothing: it points the command line at a scratch directory, compares
 * the bytes with the committed copy, and reports a difference with the file and both digests. The
 * one YAML mirror in the corpus is compiled in the same run and compared with its JSON source's
 * output, so the authoring spelling cannot change the artifact.
 * `--write` is the authoring path: it keeps exactly those command-line outputs, replaces the
 * committed `artifact.json` / successor artifact / `dataset.json`, and re-pins the digests
 * `fixture.json` commits to. The vectors are answered in a second step (`build-vectors --write`),
 * because they load the artifact this step publishes.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { canonicalizeRestricted, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { isEntryPoint } from './entry-point.js';
import { FIXTURE_NAMES, REPOSITORY_ROOT, fixtureDirectory } from './fixtures.js';
import type { FixtureDirectoryResolver, FixtureName } from './fixtures.js';
import { loadPin } from './pins.js';
import type { FixturePin } from './pins.js';

/** One command the regenerator runs: where, what, and the file it must reproduce. */
export interface AxiomInvocation {
  readonly fixture: FixtureName;
  readonly cwd: string;
  /** The arguments after the `axiom-cli` executable: the command, its inputs and the output file. */
  readonly argv: readonly string[];
  /** The committed file these bytes must equal, relative to the fixture directory. */
  readonly committed: string;
}

/** One document's two spellings, which must compile to the same artifact bytes. */
interface SpellingPair {
  readonly fixture: FixtureName;
  readonly json: string;
  readonly yaml: string;
}

/**
 * The fixtures that also carry a hand-written YAML spelling of their schema.
 *
 * The mirror is a check of the authoring front door, not a second source of truth: `--write`
 * never publishes from it, and a run that stops compiling the YAML spelling to the JSON one
 * fails rather than leaving the mirror to drift.
 */
const YAML_MIRRORS: readonly SpellingPair[] = [
  { fixture: 'request-info', json: 'schema.json', yaml: 'schema.yaml' },
];

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The `axiom-cli` executable's path, read from the compiler package's own `bin` statement. */
export async function axiomExecutable(): Promise<string> {
  const manifest = parseRestrictedJson(
    await readFile(path.join(REPOSITORY_ROOT, 'packages/compiler/package.json'), 'utf8'),
  );
  if (!isRecord(manifest)) {
    throw new Error('the compiler package manifest is not a JSON object');
  }
  const bin = manifest['bin'];
  if (!isRecord(bin)) {
    throw new Error('the compiler package declares no `bin`, so the command line cannot be run');
  }
  const executable = bin['axiom-cli'];
  if (typeof executable !== 'string') {
    throw new Error(
      'the compiler package declares no `axiom-cli` bin, so the command line cannot be run',
    );
  }
  return path.join(REPOSITORY_ROOT, 'packages/compiler', executable);
}

/** The dataset arguments one schema compile and one dataset compile share. */
function datasetArguments(
  datasets: readonly { readonly file: string; readonly declaration?: string }[],
): readonly string[] {
  return [
    ...datasets.flatMap((entry) => ['--dataset', entry.file]),
    ...datasets.flatMap((entry) =>
      entry.declaration === undefined ? [] : ['--declaration', entry.declaration],
    ),
  ];
}

/**
 * Every command the fixtures require, in order.
 *
 * A fixture with datasets gets both a `compile` (which the dataset declarations type-check) and a
 * `compile-dataset` (which produces the installation the store installs), so a run that lost
 * either spawn fails the byte comparison rather than skipping a fixture. Each argv ends with
 * `--out <committed file>`, which is the contract the comparison relies on.
 */
export async function axiomInvocations(
  directoryOf: FixtureDirectoryResolver = fixtureDirectory,
): Promise<readonly AxiomInvocation[]> {
  const invocations: AxiomInvocation[] = [];
  for (const name of FIXTURE_NAMES) {
    const pin = await loadPin(name, directoryOf);
    const cwd = directoryOf(name);
    const shared = datasetArguments(pin.datasets);
    const sources = pin.datasets.map((entry) => entry.file);
    invocations.push({
      fixture: name,
      cwd,
      // Fixture bytes measure behaviour, not release identity: the opt-out keeps them comparable
      // across every release that changes no rule.
      argv: [
        'compile',
        'schema.json',
        ...shared,
        '--producer-version',
        'none',
        '--out',
        'artifact.json',
      ],
      committed: 'artifact.json',
    });
    if (pin.successor !== undefined) {
      invocations.push({
        fixture: name,
        cwd,
        argv: [
          'compile',
          pin.successor.source,
          ...shared,
          '--producer-version',
          'none',
          '--out',
          pin.successor.artifact,
        ],
        committed: pin.successor.artifact,
      });
    }
    if (sources.length > 0) {
      invocations.push({
        fixture: name,
        cwd,
        argv: [
          'compile-dataset',
          ...sources,
          ...pin.datasets.flatMap((entry) =>
            entry.declaration === undefined ? [] : ['--declaration', entry.declaration],
          ),
          '--out',
          'dataset.json',
        ],
        committed: 'dataset.json',
      });
    }
  }
  return invocations;
}

/** The lower-case hex SHA-256 of one byte sequence. */
function digestOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** One command's verdict: equal, or a description of how it differs. */
function compare(
  invocation: AxiomInvocation,
  executable: string,
  scratch: string,
): string | undefined {
  const output = path.join(scratch, `${invocation.fixture}-${invocation.committed}`);
  // Every invocation ends with `--out <committed file>`; only that argument is redirected, so a
  // source file that happened to share the output's name is still read from where it lives.
  const argv = [...invocation.argv.slice(0, -1), output];
  const run = spawnSync(process.execPath, [executable, ...argv], {
    cwd: invocation.cwd,
    encoding: 'utf8',
  });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) {
    return `${invocation.fixture}: \`axiom-cli ${argv.join(' ')}\` exited ${String(run.status)}\n${run.stderr}`;
  }
  const committedPath = path.join(invocation.cwd, invocation.committed);
  const committed = readFileSync(committedPath);
  const produced = readFileSync(output);
  if (Buffer.compare(committed, produced) === 0) return undefined;
  return `${invocation.fixture}/${invocation.committed}: committed ${digestOf(committed)}, the command line now emits ${digestOf(produced)}`;
}

/** One spelling pair's verdict: equal, or a description of how the two outputs differ. */
function compareSpellings(
  pair: SpellingPair,
  executable: string,
  scratch: string,
  cwd: string,
  pin: FixturePin,
): string | undefined {
  const shared = datasetArguments(pin.datasets);
  const jsonOutput = path.join(scratch, `${pair.fixture}-json-${pair.json}`);
  const yamlOutput = path.join(scratch, `${pair.fixture}-yaml-${pair.yaml}`);
  const outputs: readonly (readonly [string, string])[] = [
    [pair.json, jsonOutput],
    [pair.yaml, yamlOutput],
  ];
  for (const [source, output] of outputs) {
    const run = spawnSync(
      process.execPath,
      [executable, 'compile', source, ...shared, '--producer-version', 'none', '--out', output],
      {
        cwd,
        encoding: 'utf8',
      },
    );
    if (run.error !== undefined) throw run.error;
    if (run.status !== 0) {
      return `${pair.fixture}/${source}: \`axiom-cli compile ${source}\` exited ${String(run.status)}\n${run.stderr}`;
    }
  }
  const jsonBytes = readFileSync(jsonOutput);
  const yamlBytes = readFileSync(yamlOutput);
  if (Buffer.compare(jsonBytes, yamlBytes) === 0) return undefined;
  return `${pair.fixture}/${pair.yaml}: the YAML spelling compiles to ${digestOf(yamlBytes)}, but ${pair.json} compiles to ${digestOf(jsonBytes)}`;
}

/**
 * Recompiles every fixture through the command line and reports each file that differs.
 *
 * An empty list is the only passing result: it says the committed artifacts are exactly what the
 * published binary produces from the authored sources.
 */
export async function checkFixtures(
  directoryOf: FixtureDirectoryResolver = fixtureDirectory,
): Promise<readonly string[]> {
  const executable = await axiomExecutable();
  const scratch = mkdtempSync(path.join(tmpdir(), 'axiom-fixtures-'));
  try {
    const problems: string[] = [];
    for (const invocation of await axiomInvocations(directoryOf)) {
      const problem = compare(invocation, executable, scratch);
      if (problem !== undefined) problems.push(problem);
    }
    // A YAML mirror is compared with the JSON spelling it mirrors rather than with the
    // committed artifact: the artifact's own byte gate stays the JSON source's, and this gate
    // answers the narrower question — does the format change the bytes?
    for (const pair of YAML_MIRRORS) {
      const pin = await loadPin(pair.fixture, directoryOf);
      const problem = compareSpellings(pair, executable, scratch, directoryOf(pair.fixture), pin);
      if (problem !== undefined) problems.push(problem);
    }
    return problems;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** What one write run replaced: the compiled files, and the pin digests that moved. */
export interface FixtureWriteResult {
  readonly written: readonly string[];
  readonly repinned: readonly string[];
}

/** Runs one invocation, refusing rather than continuing when the command line exits non-zero. */
function runInvocation(invocation: AxiomInvocation, executable: string, output: string): void {
  const argv = [...invocation.argv.slice(0, -1), output];
  const run = spawnSync(process.execPath, [executable, ...argv], {
    cwd: invocation.cwd,
    encoding: 'utf8',
  });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) {
    throw new Error(
      `${invocation.fixture}: \`axiom-cli ${argv.join(' ')}\` exited ${String(run.status)}\n${run.stderr}`,
    );
  }
}

/** The SHA-256 of an artifact's canonical restricted JSON, which an offline client admits. */
function canonicalDigestOf(bytes: Uint8Array): string {
  const document = parseRestrictedJson(new TextDecoder().decode(bytes));
  return digestOf(new TextEncoder().encode(canonicalizeRestricted(document)));
}

/**
 * Rewrites the three digest commitments `fixture.json` carries, by replacing only the digest
 * strings that moved. The file's own formatting and member order are the author's and stay put.
 */
function repin(directory: string, pin: FixturePin): readonly string[] {
  const primaryBytes = new Uint8Array(readFileSync(path.join(directory, 'artifact.json')));
  const updates: { readonly previous: string; readonly next: string }[] = [
    { previous: pin.artifactSha256, next: digestOf(primaryBytes) },
    { previous: pin.artifactCanonicalSha256, next: canonicalDigestOf(primaryBytes) },
  ];
  if (pin.successor !== undefined) {
    updates.push({
      previous: pin.successor.artifactSha256,
      next: digestOf(new Uint8Array(readFileSync(path.join(directory, pin.successor.artifact)))),
    });
  }

  const pinPath = path.join(directory, 'fixture.json');
  let text = readFileSync(pinPath, 'utf8');
  const moved: string[] = [];
  for (const update of updates) {
    if (update.previous === update.next) continue;
    if (!text.includes(update.previous)) {
      throw new Error(
        `${pin.name}/fixture.json does not carry ${update.previous}; refusing to guess which digest moved`,
      );
    }
    text = text.replaceAll(update.previous, update.next);
    moved.push(`${pin.name}: ${update.previous} -> ${update.next}`);
  }
  if (moved.length > 0) writeFileSync(pinPath, text, 'utf8');
  return moved;
}

/**
 * Regenerates every fixture in place: every command line output replaces its committed file, and
 * `fixture.json` is re-pinned to the bytes just written. The commands all run into a scratch
 * directory first, so a compile that fails leaves the committed corpus untouched.
 *
 * The vectors are not rewritten here: they are answered from the artifact this step publishes,
 * so the author runs `build-vectors --write` after this, and reviews both diffs together.
 */
export async function writeFixtures(
  directoryOf: FixtureDirectoryResolver = fixtureDirectory,
): Promise<FixtureWriteResult> {
  const executable = await axiomExecutable();
  const scratch = mkdtempSync(path.join(tmpdir(), 'axiom-fixtures-write-'));
  try {
    const outputs: { readonly invocation: AxiomInvocation; readonly output: string }[] = [];
    for (const invocation of await axiomInvocations(directoryOf)) {
      const output = path.join(scratch, `${invocation.fixture}-${invocation.committed}`);
      runInvocation(invocation, executable, output);
      outputs.push({ invocation, output });
    }
    const written: string[] = [];
    for (const { invocation, output } of outputs) {
      copyFileSync(output, path.join(invocation.cwd, invocation.committed));
      written.push(`${invocation.fixture}/${invocation.committed}`);
    }
    const repinned: string[] = [];
    for (const name of FIXTURE_NAMES) {
      repinned.push(...repin(directoryOf(name), await loadPin(name, directoryOf)));
    }
    return { written, repinned };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The regenerator's entry point: print every difference and exit non-zero when one exists. */
async function main(): Promise<void> {
  if (process.argv.includes('--write')) {
    const result = await writeFixtures();
    process.stdout.write(
      `fixtures: wrote ${String(result.written.length)} compiled files, re-pinned ${String(result.repinned.length)} digests; run \`pnpm --dir examples/engine-node run vectors -- --write\` next\n`,
    );
    return;
  }
  const problems = await checkFixtures();
  if (problems.length === 0) {
    process.stdout.write(
      `fixtures: ${String((await axiomInvocations()).length)} command-line runs reproduce every committed file\n`,
    );
    return;
  }
  process.stderr.write(`${problems.map((problem) => `${problem}\n`).join('')}`);
  process.exitCode = 1;
}

if (isEntryPoint(import.meta.url)) {
  await main();
}
