/**
 * Builds the single-file Hermes V1 corpus bundle.
 *
 * The compiler, the schema, the corpus files and the documentation tree are read here, in
 * Node, at build time: the schema is compiled once, every documentation example is
 * extracted and compiled to its executable tree, and the result is inlined as data into a
 * strict IIFE (`dist/hermes-corpus.js`) that carries only `@azx-pbc/axiom-runtime` and its
 * runtime dependencies. The bundle is then scanned for a reference the target cannot
 * serve — the compiler, `Intl`, `eval`, a Node built-in — so a leak fails the build rather
 * than the device.
 *
 * `--from <document-or-directory>` adds an adopter's own documents: each is compiled with
 * `target: 'client'`, its embedded `testCases` are executed against that artifact, a case that
 * does not hold refuses the build, and the report hash each held case produced travels in the
 * bundle for the device to reproduce. `--out <bundle.js>` writes their bundle beside the
 * committed one, so an adopting host runs
 *
 *     pnpm exec tsx tools/build-hermes-corpus.ts --from <dir> --out dist/adopter-corpus.js
 *     node dist/adopter-corpus.js
 *     tools/hermes-ci.sh dist/adopter-corpus.js
 *
 * and the two engines' stdout must be the same bytes. A document whose client rules read a
 * pinned table needs the table's compiled declaration, which this seam does not carry: the
 * compile refuses it by name rather than bundling a run that would answer from no data.
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  compile,
  compileDocument,
  documentFormatOf,
  runEmbeddedVectors,
} from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  canonicalizeRestricted,
  compareCodePoints,
  evaluate,
  isRecord,
  parseRestrictedJson,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledMessage,
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type { EmbeddedVector } from '@azx-pbc/axiom-compiler';
import { build } from 'tsdown';
import { isEntryPoint, repoRootFrom } from './cli.js';
import { buildCorpus, buildSchemaVectors } from './extract-doc-examples.js';
import { compileSchemaVector } from './schema-examples.js';
import { readCorpusFixture, readCorpusManifest } from './corpus-manifest.js';
import { CONTEXT_ROOTS_WITNESS } from './hermes-corpus.js';
import type {
  AdoptedCase,
  AdoptedDocument,
  CorpusCase,
  HermesCorpus,
  HermesWalkingSkeleton,
  SchemaCase,
} from './hermes-corpus.js';

/** Where the bundle is written, relative to the repository root. */
export const BUNDLE_PATH = 'dist/hermes-corpus.js';

/**
 * The module that carries the corpus logic; the generated entry is a call into it.
 */
const RUNNER_SPECIFIER = '../tools/hermes-corpus.js';

/** `@azx-pbc/axiom-runtime` and every runtime dependency the bundle must carry inline. */
const BUNDLED_DEPENDENCIES = [
  '@azx-pbc/axiom-runtime',
  'decimal.js',
  '@noble/hashes',
  'make-plural',
] as const;

/** A reference the target cannot serve, and why it is refused. */
interface ForbiddenReference {
  readonly pattern: RegExp;
  readonly why: string;
}

/**
 * The reference patterns are *uses*, not words: the runtime's own documentation comments
 * mention `Intl` when they say it is never consulted, and a module path such as
 * `eval/evaluate.js` is not a call to `eval`. Each pattern below matches code that would
 * reach the forbidden thing.
 *
 * `Math.random` is deliberately absent: decimal.js inlines its own unused `Decimal.random()`
 * with one `Math.random` call, and the runtime never calls it. Determinism is pinned by the
 * golden report instead — a nondeterministic engine cannot reproduce those bytes twice. The
 * same dead path checks `crypto.getRandomValues`/`crypto.randomBytes`, so the crypto ban is
 * written for the use this codebase could actually make — minting an identifier, the same
 * boundary the lint config draws — rather than for the whole object.
 */
const FORBIDDEN_REFERENCES: readonly ForbiddenReference[] = [
  { pattern: /\beval\s*\(/, why: 'dynamic code evaluation is unavailable on Hermes' },
  { pattern: /\bFunction\s*\(/, why: 'dynamic code evaluation is unavailable on Hermes' },
  {
    // The runtime carries its own CLDR data, so no `Intl` member may be reached from an
    // artifact: the device locale database varies by OS version.
    pattern: /\bIntl\b\s*\.\s*[A-Za-z_$]/,
    why: 'the device locale database varies by OS version; the runtime carries its own CLDR data',
  },
  {
    pattern: /\b(?:const|let|var)\s*\{[^}]*\}\s*=\s*Intl\b/,
    why: 'destructuring the locale database would reach the host data the runtime must not use',
  },
  {
    pattern: /\bnew\s+Date\s*\(/,
    why: 'there is no clock on the device; pass instants in as data',
  },
  {
    pattern: /\bperformance\s*\.\s*now\s*\(/,
    why: 'there is no clock on the device; pass instants in as data',
  },
  {
    pattern: /\bcrypto\s*\.\s*randomUUID\s*\(/,
    why: 'identifiers are minted by the caller, not by a random source the device may not have',
  },
  {
    pattern: /\b(?:const|let|var)\s*\{[^}]*\}\s*=\s*crypto\b/,
    why: 'identifiers are minted by the caller, not by a random source the device may not have',
  },
  {
    pattern: /@azx-pbc\/axiom-compiler/,
    why: 'the compiler runs at build time; the device receives the artifact',
  },
  {
    pattern: /packages\/compiler\//,
    why: 'the compiler runs at build time; the device receives the artifact',
  },
  {
    pattern: /@cfworker\/json-schema/,
    why: "schema validation is the compiler's job, not the device's",
  },
  { pattern: /EXPR_SOURCE_NOT_COMPILED/, why: 'only the compiler carries this refusal' },
  { pattern: /["']node:/, why: 'Node built-in modules are unavailable on Hermes' },
  {
    pattern: /\brequire\s*\(/,
    why: 'the bundle is a plain IIFE; no module loader exists on the device',
  },
  { pattern: /\bprocess\s*[.[]/, why: 'Node globals are unavailable on Hermes' },
  { pattern: /\bBuffer\s*[.(]/, why: 'Hermes provides Uint8Array and TextEncoder, not Buffer' },
  {
    pattern: /\b__(?:dirname|filename)\b/,
    why: 'the bundle has no file system and no module directory',
  },
  { pattern: /\bDate\s*\.\s*now\s*\(/, why: 'a clock reading would make the two engines differ' },
];

/**
 * Every forbidden reference the bundle makes, with the reason each is refused. An empty
 * list is the only passing result.
 */
export function forbiddenReferences(text: string): readonly string[] {
  const found: string[] = [];
  for (const { pattern, why } of FORBIDDEN_REFERENCES) {
    const match = pattern.exec(text);
    if (match !== null) found.push(`\`${match[0]}\`: ${why}`);
  }
  return found;
}

/**
 * Non-ASCII UTF-8 vectors whose digests were computed with `sha256sum` and Python's
 * `hashlib` before the runtime ever ran, so a wrong encode on either engine is caught
 * rather than agreed with. The last one is a ZWJ sequence: four astral code points in one
 * grapheme cluster.
 */
export const UTF8_VECTORS = [
  { text: 'café', sha256: '850f7dc43910ff890f8879c0ed26fe697c93a067ad93a7d50f466a7028a9bf4e' },
  {
    text: 'Grüße aus 東京 — naïve ✓',
    sha256: '6217e38c4b656b821cabf684b9903e0a04c6751bc6e169245dc72ff95da61d49',
  },
  {
    text: '\u{1F600} \u{1F469}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}',
    sha256: '6dc5c1f3f98dab454f12dc1bb1025f2209239cf13eaf933ecc6de3b6aed28366',
  },
  {
    text: 'مرحبا بالعالم',
    sha256: '9262a0a791605071a500c1a15bef2d5efcc6c8f198567105e9ab364811377e9f',
  },
] as const;

/**
 * Counts and locales whose categories come from the whole `make-plural` cardinal registry, not
 * from a locale database. Portuguese is the case that a locale-blind engine gets wrong: `pt`
 * puts `0` in `one` while the European `pt-PT` rule does not, so the pair also proves the full
 * tag is resolved before the language. The four- and six-category locales (`pl`, `ru`, `ar`)
 * prove the registry is not the three-locale subset the runtime used to carry.
 */
const PLURAL_CASES = [
  { locale: 'en', count: '0' },
  { locale: 'en', count: '1' },
  { locale: 'en', count: '2' },
  // CLDR defines the operand its rules read as the absolute value of the source number, so a
  // negative count takes the branch its positive counterpart does; a rule handed the sign would
  // print different bytes from the one the runtime ships.
  { locale: 'en', count: '-1' },
  { locale: 'pl', count: '-1' },
  { locale: 'es', count: '1' },
  { locale: 'fr', count: '1000000' },
  { locale: 'pt', count: '0' },
  { locale: 'pt', count: '2' },
  { locale: 'pt-PT', count: '0' },
  { locale: 'pt-PT', count: '1' },
  { locale: 'pl', count: '2' },
  { locale: 'pl', count: '5' },
  { locale: 'ru', count: '5' },
  { locale: 'ar', count: '3' },
  { locale: 'ar', count: '11' },
  { locale: 'kok-Latn', count: '2' },
] as const;

/** One compiled ICU MF1 message, rendered per case below without a formatter. */
const MESSAGE: CompiledMessage = {
  source: '{count, plural, one {# item} other {# items}}',
  nodes: [
    {
      kind: 'plural',
      name: 'count',
      offset: 0,
      cases: {
        one: [{ kind: 'pound' }, { kind: 'content', value: ' item' }],
        other: [{ kind: 'pound' }, { kind: 'content', value: ' items' }],
      },
    },
  ],
};

const MESSAGE_CASES = [
  { locale: 'en', count: 1 },
  { locale: 'en', count: 2 },
  { locale: 'en', count: -1 },
  { locale: 'es', count: 1 },
  { locale: 'pt', count: 0 },
  { locale: 'pt', count: 2 },
  { locale: 'pt-PT', count: 0 },
  { locale: 'pl', count: 2 },
  { locale: 'ar', count: 3 },
] as const;

/** One completed build. */
export interface HermesBuild {
  readonly bundlePath: string;
  /** The bundle's size in bytes. */
  readonly bytes: number;
  readonly corpus: HermesCorpus;
}

/**
 * Every vector the manifest registers that this bundle can carry, read through the same
 * boundary the Node leg uses.
 *
 * The manifest is the registry, so the bundle cannot quietly run a different corpus than the
 * oracle verified: a vector added to it appears here, and one the manifest does not list is
 * rejected before the bundle is built. The one exclusion is a vector whose report resolved a
 * host table, which a bundle carrying no store cannot reproduce; `pnpm corpus:manifest:check`
 * requires every such vector to be a `hand` derivation, so the corpus states why the oracle does
 * not derive it either.
 */
async function readCorpusVectors(root: string): Promise<readonly CorpusCase[]> {
  const manifest = await readCorpusManifest(root);
  const cases: CorpusCase[] = [];
  for (const entry of manifest.vectors) {
    const fixture = await readCorpusFixture(root, entry.path);
    const vector = record(
      parseRestrictedJson(await readFile(path.join(root, 'spec/corpus', entry.path), 'utf8')),
      entry.path,
    );
    const expectedReport = record(vector['expectedReport'], `${entry.path} $.expectedReport`);
    const expectedReportHash = expectedReport['reportHash'];
    if (typeof expectedReportHash !== 'string') {
      throw new Error(`${entry.path} $.expectedReport.reportHash must be a string`);
    }
    // A report that resolved a host table needs the store the host installed, which this
    // bundle does not carry: the device evaluates the record, not the host's data. Those
    // vectors are proved where the store lives — the Node harness and the served targets.
    const lookups = expectedReport['lookups'];
    if (Array.isArray(lookups) && lookups.length > 0) continue;
    cases.push({
      vectorId: fixture.vectorId,
      schema: fixture.artifact,
      input: fixture.input,
      env: fixture.env,
      expectedReportJson: canonicalizeRestricted(expectedReport),
      expectedReportHash,
    });
  }
  return cases;
}

/**
 * Every documented whole-document pattern, compiled here so the bundle needs no compiler.
 *
 * The documentation gate compiles the same blocks with the same call, so a pattern that stops
 * compiling fails both lanes, and a claim the device cannot satisfy is reported by the runner.
 */
async function readSchemaVectors(root: string): Promise<readonly SchemaCase[]> {
  const cases: SchemaCase[] = [];
  for (const vector of await buildSchemaVectors(root)) {
    const compiled = compileSchemaVector(vector);
    if (!compiled.ok) {
      throw new Error(
        `documented schema vector ${vector.id} did not compile:\n  ${compiled.problems.join('\n  ')}`,
      );
    }
    cases.push({ id: vector.id, ...compiled.vector });
  }
  return cases;
}

function record(value: unknown, at: string): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${at} must be a JSON object`);
  }
  return value as Readonly<Record<string, unknown>>;
}

/** What an adopter's own documents ask the build to do beyond the committed corpus. */
export interface HermesBuildOptions {
  /**
   * Authoring documents, or directories of them, whose embedded `testCases` the bundle carries.
   * Each is compiled with `target: 'client'`, because the bundle is the device's engine: a
   * server-tier rule's case does not travel in a client artifact.
   */
  readonly from?: readonly string[];
  /**
   * Where to write the bundle, relative to the repository root. Defaults to `BUNDLE_PATH`.
   *
   * An adopter's own bundle is written beside the committed one rather than over it, so a
   * document's proof and the repository's own corpus never replace each other.
   */
  readonly out?: string;
}

/** The extensions an adopted authoring document may be written in. */
const DOCUMENT_EXTENSIONS = ['.json', '.yaml', '.yml'] as const;

/**
 * The documents a `--from` source names. A file is one document; a directory is every authoring
 * document directly inside it, in code-point order. The walk is not recursive: an adopter's
 * directory may also carry the artifacts and tables it produced, and a nested walk would compile
 * those as documents.
 */
async function documentsUnder(
  root: string,
  sources: readonly string[],
): Promise<readonly string[]> {
  const files = new Set<string>();
  for (const source of sources) {
    const absolute = path.resolve(root, source);
    let info;
    try {
      info = await stat(absolute);
    } catch {
      throw new Error(`--from ${source}: no such document or directory`);
    }
    if (!info.isDirectory()) {
      files.add(absolute);
      continue;
    }
    for (const entry of await readdir(absolute, { withFileTypes: true })) {
      const name = entry.name.toLowerCase();
      if (!entry.isFile()) continue;
      if (DOCUMENT_EXTENSIONS.some((extension) => name.endsWith(extension))) {
        files.add(path.join(absolute, entry.name));
      }
    }
  }
  return [...files].sort(compareCodePoints);
}

/** The label a failure uses for one document: its path as an adopter would name it. */
function documentLabel(root: string, file: string): string {
  const relative = path.relative(root, file);
  return relative === '' ? '.' : relative;
}

/** One case read into the input and environment the device will evaluate. */
interface ReadDocumentCase {
  readonly caseId: string;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
}

/** The key a declared case and its verdict are matched on. */
function caseKey(ruleId: string, caseId: string): string {
  return `${ruleId}\u0000${caseId}`;
}

/**
 * Reads one embedded case through the runtime's own request readers, which the compiler's
 * vector runner also uses, so the record the device evaluates is the record the build judged.
 */
function readDocumentCase(value: unknown, where: string): ReadDocumentCase {
  if (!isRecord(value)) throw new Error(`${where} must be an object`);
  const caseId = value['caseId'];
  if (typeof caseId !== 'string') throw new Error(`${where} declares no caseId`);
  let input: EvaluationInput;
  let env: EvaluationEnv;
  try {
    input = toEvaluationInput({
      values: value['values'],
      ...(value['context'] === undefined ? {} : { context: value['context'] }),
      ...(value['redacted'] === undefined ? {} : { redacted: value['redacted'] }),
      ...(value['sessionWrites'] === undefined ? {} : { sessionWrites: value['sessionWrites'] }),
      ...(value['accessOverlay'] === undefined ? {} : { overlay: value['accessOverlay'] }),
    });
    env = toEvaluationEnv({
      ...(value['capabilities'] === undefined ? {} : { capabilities: value['capabilities'] }),
      ...(value['recordDate'] === undefined ? {} : { recordDate: value['recordDate'] }),
      ...(value['tier'] === undefined ? {} : { tier: value['tier'] }),
    });
  } catch (error) {
    if (error instanceof AxiomError) {
      throw new Error(`${where} is not a readable case: ${error.path ?? '$'}: ${error.message}`);
    }
    throw error;
  }
  if (env.tier === 'server') {
    throw new Error(
      `${where} declares tier "server", but the bundle runs a client artifact on the device; a case the device cannot decide belongs on the server artifact`,
    );
  }
  // An omitted tier is the device's, and the case's own members are otherwise untouched.
  return { caseId, input, env: { ...env, tier: 'client' } };
}

/**
 * Compiles each adopted document for the device and runs the cases it embeds.
 *
 * A case that does not hold is refused here rather than carried to the device: the bundle can
 * only state a report hash, not re-judge an expectation, so a document with a failing case must
 * never become a bundle that prints a pass.
 */
export async function readDocumentCases(
  root: string,
  sources: readonly string[],
): Promise<readonly AdoptedDocument[]> {
  const documents: AdoptedDocument[] = [];
  for (const file of await documentsUnder(root, sources)) {
    const label = documentLabel(root, file);
    const compiled = compileDocument(await readFile(file, 'utf8'), documentFormatOf(file), {
      target: 'client',
    });
    if (!compiled.ok) {
      const findings = compiled.diagnostics
        .map((diagnostic) => `  ${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n');
      throw new Error(`adopted document ${label} did not compile for the device:\n${findings}`);
    }
    const schema = compiled.schema;
    const declared: {
      readonly ruleId: string;
      readonly position: number;
      readonly read: ReadDocumentCase;
    }[] = [];
    for (const rule of schema.rules ?? []) {
      for (const [index, entry] of (rule.testCases ?? []).entries()) {
        declared.push({
          ruleId: rule.ruleId,
          position: index + 1,
          read: readDocumentCase(
            entry,
            `${label} rule \`${rule.ruleId}\` case ${String(index + 1)}`,
          ),
        });
      }
    }
    if (declared.length === 0) {
      throw new Error(
        `adopted document ${label} declares no test case a client artifact carries; a server-tier rule's cases do not travel to the device`,
      );
    }
    let verdicts: readonly EmbeddedVector[];
    try {
      verdicts = runEmbeddedVectors(schema, { tier: 'client' });
    } catch (error) {
      if (error instanceof AxiomError) {
        throw new Error(
          `adopted document ${label} could not run its cases at the client tier: ${error.message}`,
        );
      }
      throw error;
    }
    const byCase = new Map(
      verdicts.flatMap((verdict) =>
        verdict.caseId === undefined
          ? []
          : [[caseKey(verdict.ruleId, verdict.caseId), verdict] as const],
      ),
    );
    const failed: string[] = [];
    const cases: AdoptedCase[] = [];
    for (const { ruleId, position, read } of declared) {
      const verdict = byCase.get(caseKey(ruleId, read.caseId));
      if (verdict === undefined) {
        failed.push(`  case ${String(position)} \`${read.caseId}\`: the run produced no verdict`);
        continue;
      }
      if (!verdict.verdict.ok) {
        failed.push(`  case ${String(position)} \`${read.caseId}\`: ${verdict.verdict.detail}`);
        continue;
      }
      cases.push({
        ruleId,
        caseId: read.caseId,
        input: read.input,
        env: read.env,
        expectedReportHash: evaluate(schema, read.input, read.env).reportHash,
      });
    }
    if (failed.length > 0) {
      throw new Error(
        `adopted document ${label} declares cases that do not hold at the client tier:\n${failed.join('\n')}`,
      );
    }
    documents.push({ document: label, schema, cases });
  }
  return documents;
}

/** The `--from` sources and `--out` bundle the command line names, or a usage error. */
function buildOptions(args: readonly string[]): HermesBuildOptions {
  try {
    const { values } = parseArgs({
      args,
      options: {
        from: { type: 'string', multiple: true },
        out: { type: 'string' },
      },
      allowPositionals: false,
      strict: true,
    });
    return {
      ...(values.from === undefined ? {} : { from: values.from }),
      ...(values.out === undefined ? {} : { out: values.out }),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${message}\nusage: tsx tools/build-hermes-corpus.ts [--from <document-or-directory>]... [--out <bundle.js>]`,
    );
  }
}

function compiledSchema(source: string): CompiledSchema {
  const result = compile(source);
  if (!result.ok) {
    const findings = result.diagnostics
      .map((diagnostic) => `  ${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
      .join('\n');
    throw new Error(`the walking-skeleton schema did not compile:\n${findings}`);
  }
  return result.schema;
}

/**
 * Reads the walking-skeleton corpus: the schema is compiled here, and the record is read
 * through the runtime's own request reader so the bundle carries no shape the evaluator
 * would refuse. The golden report is canonicalised from the vector, not captured from a
 * run of this engine.
 */
async function readWalkingSkeleton(root: string): Promise<HermesWalkingSkeleton> {
  const directory = path.join(root, 'spec/corpus/walking-skeleton');
  const [schemaText, vectorText] = await Promise.all([
    readFile(path.join(directory, 'basic.schema.json'), 'utf8'),
    readFile(path.join(directory, 'basic.vector.json'), 'utf8'),
  ]);
  const vector = record(parseRestrictedJson(vectorText), 'the vector');
  const expectedReport = record(vector['expectedReport'], '$.expectedReport');
  const expectedReportHash = expectedReport['reportHash'];
  if (typeof expectedReportHash !== 'string') {
    throw new Error('$.expectedReport.reportHash must be a string');
  }
  return {
    schema: compiledSchema(schemaText),
    input: toEvaluationInput(vector['input']),
    env: toEvaluationEnv(vector['env']),
    expectedReportJson: canonicalizeRestricted(expectedReport),
    expectedReportHash,
  };
}

/** The generated entry: the corpus as data, and one call into the runner. */
function renderEntry(corpus: HermesCorpus): string {
  return [
    `import { emitReport, runHermesCorpus } from ${JSON.stringify(RUNNER_SPECIFIER)};`,
    '',
    `emitReport(runHermesCorpus(${JSON.stringify(corpus)}));`,
    '',
  ].join('\n');
}

/** Fails loudly when the declarations the bundle imports were never built. */
function requireRuntimeBuild(root: string): void {
  const entry = path.join(root, 'packages/runtime/dist/index.js');
  if (!existsSync(entry)) {
    throw new Error(
      `packages/runtime/dist is missing; run \`pnpm typecheck\` first, because the bundle is assembled from the entry points the packages publish`,
    );
  }
}

/**
 * The bundle, its generated entry and the label a message uses, from an optional `--out`.
 *
 * A bundle outside the repository is refused: the generated entry must sit inside the package
 * that declares the runtime dependency, and a path an operator cannot see in the tree is a
 * build artifact nobody can audit.
 */
function outputPaths(
  root: string,
  out: string | undefined,
): { readonly bundle: string; readonly entry: string; readonly label: string } {
  const bundle = path.resolve(root, out ?? BUNDLE_PATH);
  const label = path.relative(root, bundle);
  if (label === '' || label.startsWith('..') || path.isAbsolute(label)) {
    throw new Error(`--out must name a file inside the repository, not ${JSON.stringify(out)}`);
  }
  if (!label.endsWith('.js')) throw new Error('--out must name a .js file');
  return {
    bundle,
    entry: path.join(path.dirname(bundle), `${path.basename(bundle, '.js')}-entry.ts`),
    label,
  };
}

/** Compiles the schema, inlines the corpus, bundles the IIFE and checks what it carries. */
export async function buildHermesCorpus(
  root: string,
  options: HermesBuildOptions = {},
): Promise<HermesBuild> {
  requireRuntimeBuild(root);
  const corpus: HermesCorpus = {
    corpusId: 'hermes-v1',
    walkingSkeleton: await readWalkingSkeleton(root),
    vectors: await readCorpusVectors(root),
    utf8: UTF8_VECTORS,
    contextRoots: CONTEXT_ROOTS_WITNESS,
    plural: PLURAL_CASES,
    message: MESSAGE,
    messages: MESSAGE_CASES,
    docExamples: await buildCorpus(root),
    schemaVectors: await readSchemaVectors(root),
    documents: await readDocumentCases(root, options.from ?? []),
  };

  const { bundle: bundlePath, entry: entryPath, label } = outputPaths(root, options.out);
  const output = path.relative(root, path.dirname(bundlePath)) || '.';
  await rm(bundlePath, { force: true });
  await mkdir(path.dirname(entryPath), { recursive: true });
  await writeFile(entryPath, renderEntry(corpus), 'utf8');
  try {
    await build({
      cwd: root,
      entry: { [path.basename(bundlePath, '.js')]: entryPath },
      outDir: output,
      format: 'iife',
      platform: 'neutral',
      // Hermes V1 is the engine RN 0.88.1 ships; rolldown spells an engine target
      // `<name><version>`, and refuses the bare name.
      target: 'hermes1.0',
      dts: false,
      // Three lists, three jobs. `alwaysBundle` forces these packages to be inlined;
      // `onlyBundle` is the whitelist that *throws* when any other package from
      // `node_modules` is inlined, so a newly added dependency fails the build instead of
      // arriving silently; `onlyImport: []` refuses an import left in the output. The
      // runtime is a workspace package, not a `node_modules` one, so it is named in both
      // lists: the union is what the bundle may carry.
      deps: {
        alwaysBundle: [...BUNDLED_DEPENDENCIES],
        onlyBundle: [...BUNDLED_DEPENDENCIES],
        onlyImport: [],
      },
      // The entry lives beside the bundle, so only the bundle itself is removed before it is
      // rebuilt.
      clean: false,
      minify: false,
      logLevel: 'error',
      outputOptions: { entryFileNames: path.basename(bundlePath), strict: true },
    });
  } finally {
    await rm(entryPath, { force: true });
  }

  const text = await readFile(bundlePath, 'utf8');
  const forbidden = forbiddenReferences(text);
  if (forbidden.length > 0) {
    throw new Error(`${label} reaches what the target cannot serve:\n  ${forbidden.join('\n  ')}`);
  }
  return { bundlePath, bytes: Buffer.byteLength(text, 'utf8'), corpus };
}

const moduleUrl = import.meta.url;
const repoRoot = repoRootFrom(moduleUrl);

if (isEntryPoint(moduleUrl)) {
  let options: HermesBuildOptions | undefined;
  try {
    options = buildOptions(process.argv.slice(2));
  } catch (error) {
    console.error(`build-hermes-corpus: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
  if (options !== undefined) {
    let result: HermesBuild | undefined;
    try {
      result = await buildHermesCorpus(repoRoot, options);
    } catch (error) {
      // A document that does not compile or a case that does not hold is an operator-facing
      // failure with a repair, not a stack trace over the corpus.
      console.error(
        `build-hermes-corpus: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    }
    if (result !== undefined) {
      const adoptedCases = result.corpus.documents.reduce(
        (total, entry) => total + entry.cases.length,
        0,
      );
      const adopted =
        adoptedCases === 0
          ? ''
          : `, ${String(adoptedCases)} adopted ${adoptedCases === 1 ? 'case' : 'cases'} from ${String(result.corpus.documents.length)} ${result.corpus.documents.length === 1 ? 'document' : 'documents'}`;
      console.log(
        `${path.relative(repoRoot, result.bundlePath)}: ${String(result.bytes)} bytes, ${String(result.corpus.vectors.length)} golden vectors, ${String(result.corpus.docExamples.vectors.length)} expression examples, ${String(result.corpus.schemaVectors.length)} schema examples, ${String(result.corpus.utf8.length)} UTF-8 vectors${adopted}`,
      );
    }
  }
}
