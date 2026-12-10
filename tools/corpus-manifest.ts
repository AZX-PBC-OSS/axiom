/**
 * The golden corpus manifest, and the report shape both languages assemble to.
 *
 * `spec/corpus/manifest.json` is the registry of every golden vector: which report file it
 * is, what its hash's provenance is, which normative clauses its witness is evidence for, and
 * the single input or expression change that flips it. Nothing else decides what is golden — a
 * vector file on disk that the manifest does not list is a failure, and a listed vector that is
 * not on disk is a failure, so the claim cannot grow or shrink silently. The number of vectors
 * the oracle derives itself is pinned, and every entry the oracle does not derive states why,
 * so provenance cannot absorb a report the claim did not earn.
 *
 * `spec/corpus/report-shape.json` is a projection of `spec/metaschema/report.v1.json`: its
 * top-level member order and required set. Both languages assert the shape, so a member
 * added, renamed or reordered in the metaschema fails here rather than quietly invalidating
 * every committed `expectedReport`.
 *
 * The registry's own claims are only half of what this tool checks: `corpusProblems` composes them
 * with the closed-vocabulary witnesses (`corpus-vocabulary.ts`) and the fixture directories'
 * structural completeness (`corpus-fixtures.ts`), so the corpus is one gate rather than three
 * passes a reader has to remember to run.
 */
import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  parseRestrictedJson,
  RUNTIME_DIAGNOSTIC_CODES,
  toEvaluationEnv,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  FieldAccess,
} from '@azx-pbc/axiom-runtime';
import { isEntryPoint, repoRootFrom, runTool } from './cli.js';
import { CORPUS_ROOT, MANIFEST_PATH } from './corpus-paths.js';
import { fixtureStructureProblems } from './corpus-fixtures.js';
import { corpusVocabularyProblems } from './corpus-vocabulary.js';
import {
  definedClausesIn,
  implementedClauses,
  readClauseAttribution,
  requiredClauses,
} from './extract-doc-examples.js';

export { CORPUS_ROOT, MANIFEST_PATH } from './corpus-paths.js';

/** The committed projection of the report contract's members, beside the vectors. */
export const REPORT_SHAPE_PATH = 'spec/corpus/report-shape.json';

/** The report contract the shape is projected from. */
export const REPORT_METASCHEMA_PATH = 'spec/metaschema/report.v1.json';

/**
 * How many vectors the stdlib-only oracle derives itself.
 *
 * The golden claim rests on this number, so it is pinned rather than floored: a vector that
 * moves from `python` to any other provenance is a deliberate change to the claim, and the
 * count must be updated in the same commit that says why. The access-handover vector is one
 * addition: the oracle models the access answer and a redacted value, so the handover report is
 * derived independently rather than replayed. The bound-bearing, intrinsic-member, quantity,
 * time and blank-text fixtures are derived once `behaviorHash` projects by declaration site and
 * the oracle models the shapes their clauses define. The barcode witness is derived because a
 * semantic control hint changes no wire shape, so the oracle states the same string document the
 * engine does.
 */
export const EXPECTED_PYTHON_VECTOR_COUNT = 196;

/** The specification tree the manifest's clause citations are checked against. */
export const SEMANTICS_DIR = 'spec/semantics';

/**
 * Where a golden hash came from.
 *
 * Only `python` counts toward the golden claim: the stdlib-only oracle derives that report
 * itself from the artifact and the declared input. `hand` records a derivation the oracle
 * replays — the report body's canonical text, whose SHA-256 is the committed hash — and
 * `illustrative` records a report the oracle does not derive at all. Both are excluded from
 * the claim, because a hash captured from the engine under test would make the gate
 * unfalsifiable.
 */
export type HashSource = 'python' | 'hand' | 'illustrative';

/** An input, context or environment change that flips a vector's outcome or diagnostics. */
export type Witness =
  | { readonly kind: 'value'; readonly fieldId: string; readonly value: unknown }
  | { readonly kind: 'removeValue'; readonly fieldId: string }
  | { readonly kind: 'context'; readonly path: string; readonly value: unknown }
  | { readonly kind: 'removeContext'; readonly path: string }
  | {
      readonly kind: 'env';
      readonly member: 'recordDate' | 'tier' | 'accessVersion';
      readonly value: unknown;
    }
  | { readonly kind: 'removeEnv'; readonly member: 'recordDate' | 'tier' | 'accessVersion' }
  | { readonly kind: 'expression'; readonly ruleId: string; readonly value: string }
  | { readonly kind: 'access'; readonly fieldId: string; readonly access: FieldAccess }
  | { readonly kind: 'redact'; readonly fieldId: string }
  | { readonly kind: 'unredact'; readonly fieldId: string };

/** One registered vector. */
export interface ManifestVector {
  readonly vectorId: string;
  /** The vector file, relative to `spec/corpus`. */
  readonly path: string;
  readonly hashSource: HashSource;
  readonly clauses: readonly string[];
  /**
   * The clauses this vector's witness change is evidence for. A citation is not evidence, so
   * only these are credited by the clause-coverage gate; each must be one of `clauses`.
   */
  readonly witnessClauses: readonly string[];
  readonly witness: Witness;
  /** Required for `hand`: the report body's canonical text, replayed as the derivation. */
  readonly derivation?: string;
  /** Required for every non-`python` entry: why the oracle does not derive this report. */
  readonly reason?: string;
}

/**
 * A matrix the corpus deliberately does not reproduce, with the test that owns it instead.
 *
 * `item` is narrative; `clauses` names the required clauses this entry excuses from the
 * corpus claim (and nothing else), and `diagnostics` names runtime diagnostic codes a report
 * vector cannot carry.
 */
export interface UncoveredEntry {
  readonly item: string;
  readonly reason: string;
  readonly test: string;
  readonly clauses: readonly string[];
  readonly diagnostics: readonly string[];
}

/** The whole registry. */
export interface CorpusManifest {
  readonly corpusId: string;
  readonly vectors: readonly ManifestVector[];
  readonly uncovered: readonly UncoveredEntry[];
}

/** The report contract's top-level members, in the order a report states them. */
export interface ReportShape {
  readonly comment: string;
  readonly members: readonly string[];
  readonly required: readonly string[];
}

const HASH_SOURCES: readonly HashSource[] = ['python', 'hand', 'illustrative'];
const ENVIRONMENT_MEMBERS = ['recordDate', 'tier', 'accessVersion'] as const;
const ACCESS_STATES = ['read_write', 'read_only', 'write_only', 'masked', 'hidden'] as const;
const WITNESS_KINDS = [
  'value',
  'removeValue',
  'context',
  'removeContext',
  'env',
  'removeEnv',
  'expression',
  'access',
  'redact',
  'unredact',
] as const;

/** The member the seal is stated in. A digest is computed over the body, so it is stated last. */
const SEAL_MEMBER = 'reportHash';

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** Whether a value is one of the closed set of hash provenances. */
function isHashSource(value: unknown): value is HashSource {
  return typeof value === 'string' && (HASH_SOURCES as readonly string[]).includes(value);
}

/**
 * The report shape a report contract implies: every required member in declared order, then
 * every optional member in declared order, with the seal last.
 *
 * The seal is hoisted because both assemblers compute it from the body they have just built,
 * so a body digest cannot be stated before the body. That is the only difference from the
 * metaschema's own member order, and it is stated here once rather than authored twice.
 */
export function projectReportShape(
  metaschema: unknown,
  source = REPORT_METASCHEMA_PATH,
): ReportShape {
  if (!isRecord(metaschema)) throw new Error(`${source}: expected a JSON object`);
  const required = metaschema['required'];
  const properties = metaschema['properties'];
  if (!isStringList(required) || !isRecord(properties)) {
    throw new Error(`${source}: expected a \`required\` list and a \`properties\` object`);
  }
  const declared = Object.keys(properties);
  // Member order is the contract's own declaration order, with the seal hoisted to the end.
  const sealed = [...declared.filter((member) => member !== SEAL_MEMBER), SEAL_MEMBER];
  const missing = required.filter((member) => !declared.includes(member));
  if (missing.length > 0) {
    throw new Error(
      `${source}: ${missing.length === 1 ? 'a required member is' : 'required members are'} not declared: ${missing.join(', ')}`,
    );
  }
  return {
    comment: `Projection of ${source}: top-level members in the contract's declaration order, and the required set. The seal is stated last because it is computed over the body it seals. Both the TypeScript assembler and the Python oracle assert it; do not edit by hand.`,
    members: sealed,
    required: sealed.filter((member) => required.includes(member)),
  };
}

/** The committed shape file's bytes. */
export function renderReportShape(shape: ReportShape): string {
  return `${JSON.stringify(shape, null, 2)}\n`;
}

/** Every corpus vector file under `spec/corpus`, as manifest-relative paths. */
export async function vectorFiles(root: string): Promise<readonly string[]> {
  const corpus = path.join(root, CORPUS_ROOT);
  const found: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolute);
        continue;
      }
      if (entry.name === 'vector.json' || entry.name.endsWith('.vector.json')) {
        found.push(path.relative(corpus, absolute).split(path.sep).join('/'));
      }
    }
  };
  await visit(corpus);
  return found.sort();
}

function isCompiledSchema(value: unknown): value is CompiledSchema {
  if (!isRecord(value)) return false;
  return (
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields']) &&
    (value['rules'] === undefined || Array.isArray(value['rules']))
  );
}

/**
 * One vector's fixture: the artifact it evaluates, its request, its authored document, and the
 * report it pins.
 */
export interface CorpusVectorFixture {
  readonly vectorId: string;
  readonly artifact: CompiledSchema;
  readonly input: EvaluationInput;
  readonly env: EvaluationEnv;
  /** The authored schema beside the artifact, when the vector keeps one. */
  readonly authored: string | undefined;
  /** Every runtime diagnostic code the pinned report carries. */
  readonly reportDiagnostics: readonly string[];
  /** How many host tables the pinned report resolved. */
  readonly reportLookups: number;
}

/** Whether `child` stays inside `parent` once both are resolved. */
function isWithin(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** Reads one manifest entry's files. Throws when a committed fixture is malformed. */
export async function readCorpusFixture(
  root: string,
  relative: string,
): Promise<CorpusVectorFixture> {
  const file = path.join(root, CORPUS_ROOT, relative);
  const vector = parseRestrictedJson(await readFile(file, 'utf8'));
  if (!isRecord(vector)) throw new Error(`${file}: expected a JSON object`);
  const vectorId = vector['vectorId'];
  const schemaName = vector['schema'];
  if (typeof vectorId !== 'string' || typeof schemaName !== 'string') {
    throw new Error(`${file}: expected \`vectorId\` and \`schema\` strings`);
  }
  // The artifact is part of the corpus, so a vector that names one through `..` would make
  // every consumer of this fixture read a module outside the tree the oracle may see.
  const corpus = path.join(root, CORPUS_ROOT);
  const artifactPath = path.resolve(path.dirname(file), schemaName);
  if (!isWithin(corpus, artifactPath)) {
    throw new Error(`${file}: schema ${schemaName} resolves outside the corpus ${CORPUS_ROOT}`);
  }
  const directory = path.dirname(file);
  const artifact = parseRestrictedJson(await readFile(artifactPath, 'utf8'));
  if (!isCompiledSchema(artifact))
    throw new Error(`${directory}/${schemaName}: not a compiled artifact`);
  const authoredPath = path.join(directory, 'schema.json');
  const authored = existsSync(authoredPath) ? await readFile(authoredPath, 'utf8') : undefined;
  const report = vector['expectedReport'];
  if (!isRecord(report)) throw new Error(`${file}: expected an \`expectedReport\` object`);
  const diagnostics = Array.isArray(report['diagnostics'])
    ? report['diagnostics'].flatMap((entry) =>
        isRecord(entry) && typeof entry['code'] === 'string' ? [entry['code']] : [],
      )
    : [];
  return {
    vectorId,
    artifact,
    input: toEvaluationInput(vector['input']),
    env: toEvaluationEnv(vector['env']),
    authored,
    reportDiagnostics: diagnostics,
    reportLookups: Array.isArray(report['lookups']) ? report['lookups'].length : 0,
  };
}

/** Every field the artifact declares, nested members included. */
function declaredFields(artifact: CompiledSchema): ReadonlySet<string> {
  const fields = new Set<string>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      fields.add(member.fieldId);
      visit(member.fields ?? []);
    }
  };
  visit(artifact.fields);
  return fields;
}

function parseWitness(value: unknown, where: string, problems: string[]): Witness | undefined {
  if (!isRecord(value)) {
    problems.push(`${where}: expected a witness object`);
    return undefined;
  }
  const kind = value['kind'];
  if (typeof kind !== 'string' || !(WITNESS_KINDS as readonly string[]).includes(kind)) {
    problems.push(
      `${where}: witness kind ${String(kind)} is not one of ${WITNESS_KINDS.join(', ')}`,
    );
    return undefined;
  }
  const stringMember = (member: string): string | undefined => {
    const found = value[member];
    if (typeof found !== 'string' || found === '') {
      problems.push(`${where}: witness ${kind} requires a \`${member}\` string`);
      return undefined;
    }
    return found;
  };
  switch (kind) {
    case 'value': {
      const fieldId = stringMember('fieldId');
      return fieldId === undefined ? undefined : { kind, fieldId, value: value['value'] };
    }
    case 'removeValue': {
      const fieldId = stringMember('fieldId');
      return fieldId === undefined ? undefined : { kind, fieldId };
    }
    case 'context': {
      const path = stringMember('path');
      return path === undefined ? undefined : { kind, path, value: value['value'] };
    }
    case 'removeContext': {
      const path = stringMember('path');
      return path === undefined ? undefined : { kind, path };
    }
    case 'expression': {
      const ruleId = stringMember('ruleId');
      const expression = stringMember('value');
      return ruleId === undefined || expression === undefined
        ? undefined
        : { kind, ruleId, value: expression };
    }
    case 'access': {
      const fieldId = stringMember('fieldId');
      const access = ACCESS_STATES.find((candidate) => candidate === value['access']);
      if (access === undefined) {
        problems.push(`${where}: witness access must be one of ${ACCESS_STATES.join(', ')}`);
        return undefined;
      }
      return fieldId === undefined ? undefined : { kind, fieldId, access };
    }
    case 'redact':
    case 'unredact': {
      const fieldId = stringMember('fieldId');
      return fieldId === undefined ? undefined : { kind, fieldId };
    }
    case 'env':
    case 'removeEnv': {
      const member = value['member'];
      const admitted = ENVIRONMENT_MEMBERS.find((candidate) => candidate === member);
      if (admitted === undefined) {
        problems.push(
          `${where}: witness ${kind} member must be one of ${ENVIRONMENT_MEMBERS.join(', ')}`,
        );
        return undefined;
      }
      return kind === 'env'
        ? { kind, member: admitted, value: value['value'] }
        : { kind, member: admitted };
    }
    default:
      throw new Error(`${where}: unhandled witness kind ${String(kind)}`);
  }
}

/** The witness problems that can be decided without evaluating: it must name something real. */
function witnessProblems(witness: Witness, fixture: CorpusVectorFixture, where: string): string[] {
  const problems: string[] = [];
  switch (witness.kind) {
    case 'value':
    case 'removeValue':
      if (!declaredFields(fixture.artifact).has(witness.fieldId)) {
        problems.push(
          `${where}: witness names field ${witness.fieldId}, which the artifact does not declare`,
        );
      }
      return problems;
    case 'context':
    case 'removeContext': {
      const roots = (fixture.artifact.context?.roots ?? []).map((root) => root.path);
      if (!roots.includes(witness.path)) {
        problems.push(
          `${where}: witness names context ${witness.path}, which the artifact does not declare`,
        );
      }
      return problems;
    }
    case 'expression':
      if (!(fixture.artifact.rules ?? []).some((rule) => rule.ruleId === witness.ruleId)) {
        problems.push(
          `${where}: witness names rule ${witness.ruleId}, which the artifact does not declare`,
        );
      }
      if (fixture.authored === undefined) {
        problems.push(
          `${where}: an expression witness needs an authored schema.json beside the artifact`,
        );
      }
      return problems;
    case 'access':
    case 'redact':
    case 'unredact':
      if (!declaredFields(fixture.artifact).has(witness.fieldId)) {
        problems.push(
          `${where}: witness names field ${witness.fieldId}, which the artifact does not declare`,
        );
      }
      return problems;
    case 'env':
    case 'removeEnv':
      return problems;
  }
}

/** One pass over the committed manifest: the parsed registry, and every problem found with it. */
export interface CorpusManifestInspection {
  /** Absent when the document could not be read as a manifest at all. */
  readonly manifest: CorpusManifest | undefined;
  readonly problems: readonly string[];
}

/**
 * Reads, validates and shape-checks the manifest once.
 *
 * The corpus is a thousand files, so one pass is the contract: every caller receives the same
 * parsed registry and the same problems, and no caller can check a different corpus than the
 * one it goes on to use.
 */
export async function inspectCorpusManifest(root: string): Promise<CorpusManifestInspection> {
  const problems: string[] = [];
  const manifestText = await readFile(path.join(root, MANIFEST_PATH), 'utf8').catch(
    () => undefined,
  );
  if (manifestText === undefined)
    return { manifest: undefined, problems: [`${MANIFEST_PATH}: missing`] };
  let parsed: unknown;
  try {
    parsed = parseRestrictedJson(manifestText);
  } catch (error) {
    return {
      manifest: undefined,
      problems: [`${MANIFEST_PATH}: not valid JSON (${String(error)})`],
    };
  }
  if (
    !isRecord(parsed) ||
    typeof parsed['corpusId'] !== 'string' ||
    !Array.isArray(parsed['vectors'])
  ) {
    return {
      manifest: undefined,
      problems: [`${MANIFEST_PATH}: expected a \`corpusId\` and a \`vectors\` list`],
    };
  }
  const declared = new Set(await vectorFiles(root));
  const defined = await definedSemanticsClauses(root);
  const seenIds = new Set<string>();
  const seenPaths = new Set<string>();
  const recordedDiagnostics = new Set<string>();
  const vectors: ManifestVector[] = [];
  for (const [index, entry] of parsed['vectors'].entries()) {
    const where = `${MANIFEST_PATH} vectors[${String(index)}]`;
    if (!isRecord(entry)) {
      problems.push(`${where}: expected an object`);
      continue;
    }
    const vectorId = entry['vectorId'];
    if (typeof vectorId !== 'string' || vectorId === '') {
      problems.push(`${where}: expected a \`vectorId\``);
      continue;
    }
    const id = `${where} (${vectorId})`;
    if (seenIds.has(vectorId)) problems.push(`${id}: the vectorId is registered twice`);
    seenIds.add(vectorId);
    const relative = entry['path'];
    if (typeof relative !== 'string' || !declared.has(relative)) {
      problems.push(`${id}: \`path\` must name a committed corpus vector, got ${String(relative)}`);
      continue;
    }
    if (seenPaths.has(relative)) problems.push(`${id}: the path is registered twice`);
    seenPaths.add(relative);
    const hashSource = entry['hashSource'];
    if (!isHashSource(hashSource)) {
      problems.push(
        `${id}: hashSource ${String(hashSource)} is not one of ${HASH_SOURCES.join(', ')}`,
      );
      continue;
    }
    const clauses = entry['clauses'];
    if (!isStringList(clauses) || clauses.length === 0) {
      problems.push(`${id}: \`clauses\` must be a non-empty list of clause identifiers`);
    } else {
      for (const clause of clauses) {
        if (!defined.has(clause)) {
          problems.push(`${id}: cites ${clause}, which no document under ${SEMANTICS_DIR} defines`);
        }
      }
    }
    const witnessClauses = entry['witnessClauses'];
    if (!isStringList(witnessClauses)) {
      problems.push(
        `${id}: \`witnessClauses\` must be a list naming the clauses its witness is evidence for`,
      );
    } else if (isStringList(clauses)) {
      for (const clause of witnessClauses) {
        if (!clauses.includes(clause)) {
          problems.push(`${id}: its witness is declared for ${clause}, which \`clauses\` omits`);
        }
      }
    }
    if (
      hashSource !== 'python' &&
      (typeof entry['reason'] !== 'string' || entry['reason'] === '')
    ) {
      problems.push(`${id}: hashSource is '${hashSource}' but the entry carries no reason`);
    }
    if (hashSource === 'hand' && typeof entry['derivation'] !== 'string') {
      problems.push(`${id}: hashSource is 'hand' but the entry carries no executable derivation`);
    }
    // A derivation is the body a `hand` entry replays. On any other provenance it is unused, and a
    // replay equal to the report body would compare the report with itself.
    if (hashSource !== 'hand' && Object.hasOwn(entry, 'derivation')) {
      problems.push(
        `${id}: hashSource is '${hashSource}' but the entry carries a \`hand\` derivation`,
      );
    }
    const witness = parseWitness(entry['witness'], id, problems);
    if (witness === undefined) continue;
    try {
      const fixture = await readCorpusFixture(root, relative);
      for (const code of fixture.reportDiagnostics) recordedDiagnostics.add(code);
      problems.push(...witnessProblems(witness, fixture, id));
      // A report that resolved a host table read a store the corpus cannot carry, so the oracle
      // cannot derive it: only a `hand` derivation, which replays the committed body, can be the
      // claim. Without this the vector would silently leave the independent claim.
      if (fixture.reportLookups > 0 && hashSource !== 'hand') {
        problems.push(
          `${id}: its report resolved a host table, so its hashSource must be 'hand', not '${hashSource}'`,
        );
      }
    } catch (error) {
      problems.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    vectors.push({
      vectorId,
      path: relative,
      hashSource,
      clauses: isStringList(clauses) ? clauses : [],
      witnessClauses: isStringList(witnessClauses) ? witnessClauses : [],
      witness,
      ...(typeof entry['derivation'] === 'string' ? { derivation: entry['derivation'] } : {}),
      ...(typeof entry['reason'] === 'string' ? { reason: entry['reason'] } : {}),
    });
  }
  for (const relative of declared) {
    if (!seenPaths.has(relative)) {
      problems.push(`${MANIFEST_PATH}: does not register the corpus vector ${relative}`);
    }
  }
  const pythonVectors = vectors.filter((vector) => vector.hashSource === 'python').length;
  if (pythonVectors !== EXPECTED_PYTHON_VECTOR_COUNT) {
    problems.push(
      `${MANIFEST_PATH}: ${String(pythonVectors)} python vectors, expected ${String(
        EXPECTED_PYTHON_VECTOR_COUNT,
      )}; the count the golden claim rests on is pinned`,
    );
  }
  const attributionRead = await readClauseAttribution(root);
  problems.push(...attributionRead.problems);
  const required = requiredClauses(
    implementedClauses(attributionRead.attribution),
    attributionRead.attribution.sentinels,
  );
  const uncovered: UncoveredEntry[] = [];
  const excusedDiagnostics = new Set<string>();
  const uncoveredEntries = parsed['uncovered'];
  if (!Array.isArray(uncoveredEntries)) {
    problems.push(
      `${MANIFEST_PATH}: expected an \`uncovered\` list, empty when nothing is excluded`,
    );
  } else {
    for (const [index, entry] of uncoveredEntries.entries()) {
      const where = `${MANIFEST_PATH} uncovered[${String(index)}]`;
      if (!isRecord(entry)) {
        problems.push(`${where}: expected an object`);
        continue;
      }
      for (const member of ['item', 'reason', 'test'] as const) {
        if (typeof entry[member] !== 'string' || entry[member] === '') {
          problems.push(`${where}: expected a \`${member}\``);
        }
      }
      const excused = entry['clauses'];
      if (!isStringList(excused)) {
        problems.push(`${where}: expected a \`clauses\` list of required clause identifiers`);
      } else {
        for (const clause of excused) {
          if (!required.has(clause)) {
            problems.push(`${where}: excuses ${clause}, which no implementation requires`);
          }
        }
      }
      const diagnostics = entry['diagnostics'];
      if (!isStringList(diagnostics)) {
        problems.push(`${where}: expected a \`diagnostics\` list of runtime diagnostic codes`);
      } else {
        for (const code of diagnostics) {
          if (!(RUNTIME_DIAGNOSTIC_CODES as readonly string[]).includes(code)) {
            problems.push(`${where}: names ${code}, which is not a runtime diagnostic code`);
          }
          excusedDiagnostics.add(code);
        }
      }
      const test = entry['test'];
      if (typeof test === 'string' && test !== '' && !existsSync(path.join(root, test))) {
        problems.push(`${where}: names the owning test ${test}, which is not in the tree`);
        continue;
      }
      if (
        typeof entry['item'] === 'string' &&
        typeof entry['reason'] === 'string' &&
        typeof test === 'string' &&
        isStringList(excused) &&
        isStringList(diagnostics)
      ) {
        uncovered.push({
          item: entry['item'],
          reason: entry['reason'],
          test,
          clauses: excused,
          diagnostics,
        });
      }
    }
  }
  problems.push(...missingDiagnosticProblems(recordedDiagnostics, excusedDiagnostics));
  problems.push(...(await checkReportShape(root)));
  return {
    manifest: { corpusId: parsed['corpusId'], vectors, uncovered },
    problems,
  };
}

/**
 * The runtime diagnostic codes no vector records and no `uncovered` entry excuses.
 *
 * The runtime's diagnostic vocabulary is part of what a report or a refusal can state, so a code
 * the corpus never carries is a surface the oracle is never held to. An `uncovered` entry's
 * `diagnostics` list names the code the corpus offers instead — the rightful outcome for a code a
 * report never carries, such as the projection error `SIGNATURE_COVER_EXCLUDED`. A mention in a
 * `reason` does not count, so a code cannot be excused by accident.
 */
function missingDiagnosticProblems(
  recorded: ReadonlySet<string>,
  excused: ReadonlySet<string>,
): readonly string[] {
  return RUNTIME_DIAGNOSTIC_CODES.filter((code) => !recorded.has(code) && !excused.has(code)).map(
    (code) =>
      `${MANIFEST_PATH}: runtime diagnostic code ${code} is recorded by no vector and named by no uncovered entry`,
  );
}

/** Every problem with the committed manifest, its vectors and the shape file. */
export async function checkCorpusManifest(root: string): Promise<readonly string[]> {
  return (await inspectCorpusManifest(root)).problems;
}

/**
 * Every problem with the committed corpus: its registry, its closed vocabularies and its
 * fixture directories.
 *
 * The three passes answer different questions about the same tree — what is golden, what the
 * format claims and what a fixture must carry — so they are composed here once instead of by
 * every lane that gates the corpus.
 */
export async function corpusProblems(root: string): Promise<readonly string[]> {
  return [
    ...(await checkCorpusManifest(root)),
    ...(await corpusVocabularyProblems(root)),
    ...(await fixtureStructureProblems(root)),
  ];
}

/** Every clause any document under the specification tree defines. */
async function definedSemanticsClauses(root: string): Promise<ReadonlySet<string>> {
  const clauses = new Set<string>();
  for (const name of await readdir(path.join(root, SEMANTICS_DIR))) {
    if (!name.endsWith('.md')) continue;
    for (const clause of definedClausesIn(
      await readFile(path.join(root, SEMANTICS_DIR, name), 'utf8'),
    )) {
      clauses.add(clause);
    }
  }
  return clauses;
}

/** Whether the committed shape file is exactly the projection of the report contract. */
export async function checkReportShape(root: string): Promise<readonly string[]> {
  const metaschema = parseRestrictedJson(
    await readFile(path.join(root, REPORT_METASCHEMA_PATH), 'utf8'),
  );
  const expected = renderReportShape(projectReportShape(metaschema));
  const committed = await readFile(path.join(root, REPORT_SHAPE_PATH), 'utf8').catch(
    () => undefined,
  );
  if (committed === undefined) return [`${REPORT_SHAPE_PATH}: missing; run \`pnpm corpus:gen\``];
  if (committed !== expected) {
    return [
      `${REPORT_SHAPE_PATH}: differs from the projection of ${REPORT_METASCHEMA_PATH}; run \`pnpm corpus:gen\``,
    ];
  }
  return [];
}

/** Reads the committed report shape. */
export async function readReportShape(root: string): Promise<ReportShape> {
  const parsed = parseRestrictedJson(await readFile(path.join(root, REPORT_SHAPE_PATH), 'utf8'));
  if (!isRecord(parsed) || !isStringList(parsed['members']) || !isStringList(parsed['required'])) {
    throw new Error(`${REPORT_SHAPE_PATH}: expected \`members\` and \`required\` lists`);
  }
  return {
    comment: typeof parsed['comment'] === 'string' ? parsed['comment'] : '',
    members: parsed['members'],
    required: parsed['required'],
  };
}

/** Reads the committed manifest, refusing anything the check mode would reject. */
export async function readCorpusManifest(root: string): Promise<CorpusManifest> {
  const { manifest, problems } = await inspectCorpusManifest(root);
  if (manifest === undefined || problems.length > 0) {
    throw new Error(`${MANIFEST_PATH} is not valid:\n  ${problems.join('\n  ')}`);
  }
  return manifest;
}

const moduleUrl = import.meta.url;
const repoRoot = repoRootFrom(moduleUrl);

if (isEntryPoint(moduleUrl)) {
  await runTool({
    name: 'corpus-manifest',
    root: repoRoot,
    write: async () => {
      const metaschema = parseRestrictedJson(
        await readFile(path.join(repoRoot, REPORT_METASCHEMA_PATH), 'utf8'),
      );
      const shape = projectReportShape(metaschema);
      await writeFile(path.join(repoRoot, REPORT_SHAPE_PATH), renderReportShape(shape), 'utf8');
      return {
        message: `${REPORT_SHAPE_PATH}: wrote ${String(shape.members.length)} members`,
        problems: await corpusProblems(repoRoot),
      };
    },
    check: async () => ({
      message: `${CORPUS_ROOT}: every vector is registered with its provenance and witness, every vocabulary member has a fixture, and every fixture is complete`,
      problems: await corpusProblems(repoRoot),
    }),
  });
}
