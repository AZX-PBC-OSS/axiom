/**
 * The sealed Expr v1 answers.
 *
 * Every `vector.json` under `spec/corpus` carries an `expectedReport` produced by the corpus
 * tooling, so a semantic change could be "repaired" by regenerating the vectors and the
 * conformance evidence would move with the behaviour. This file is the lock against that: at the first release every
 * committed answer is copied into `spec/release/expr-v1-answers.json`, checked in separately from
 * the corpus. The gate compares the two and refuses a changed answer.
 *
 * The shape is a frozen copy keyed by `vectorId`, not an aggregate digest. A digest of all reports
 * fails when a vector is added, which `EXPR-1.1.4` permits, and cannot say which answer moved. A
 * digest per vector is smaller, but the release preflight must run on an unbuilt checkout
 * (`docs/release.md`), so checking it would put a second canonicaliser in the preflight or make
 * the preflight depend on `dist`. Comparing the reports themselves is total, needs no hashing,
 * and shows the reviewer the answer that changed.
 *
 * Additions are allowed: a vector the lock does not name is new evidence, not a changed answer.
 * Removal and change are refused. `--write` only ever adds entries and never rewrites one, which
 * is what makes regenerating an existing answer impossible. A semantic change is `exprVersion: 2`
 * (`EXPR-1.1.4`).
 *
 * There is one deliberate door for a pre-release change to what a construct means:
 * `--rebaseline=<vectorId> --reason="<why>"` moves exactly one already-sealed answer, prints the
 * old and new `reportHash`, and appends the move to `rebaselines` in the lock. `--check` keeps
 * comparing every answer and does not consult that record; the record exists so the next reader
 * can see that this answer moved and why. `--write` never uses it.
 *
 * A rebaseline records a move of an answer that already existed. A `rebaselines` entry naming a
 * vector the lock does not hold is therefore refused: it would let a new answer wear the audit
 * trail of a moved one, which is how a first-sealed answer could be described as released and
 * then changed.
 *
 * `--check` refuses a vector the manifest registers but the lock does not name: a shipped answer
 * outside the seal is evidence a later edit can move without the gate noticing, which is how five
 * first-release vectors escaped. Sealing such a vector is the one permitted addition.
 *
 * The comparison is two-sided: bytes say the lock and the corpus agree, and the rule ids say the
 * answer could have come from the artifact the vector names. A seal copied from a draft that no
 * committed artifact can produce passes the first test and fails the second.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isEntryPoint, repoRootFrom, runTool } from './cli.js';
import { CORPUS_ROOT, MANIFEST_PATH } from './corpus-paths.js';

/** The immutable record of the v1 answers, relative to the repository root. */
export const ANSWER_LOCK_PATH = 'spec/release/expr-v1-answers.json';

/** The format of the lock file, so a later shape is a named migration rather than a guess. */
const LOCK_FORMAT = 1;

/**
 * One sealed answer that was deliberately moved, with the reason a reader can audit.
 *
 * The lock is add-only because a released answer must not move silently. A pre-release change to
 * what a construct means can still require one, so moving an answer is its own command, records
 * both hashes, and leaves this trail in the same file. `--write` never consults it; the record
 * exists so the next reader sees that the answer moved and why, not so a later run can move
 * another one.
 */
export interface Rebaseline {
  readonly vectorId: string;
  readonly oldReportHash: string;
  readonly newReportHash: string;
  readonly reason: string;
}

/**
 * One sealed answer that was removed by a deliberate pre-release change to the vector set.
 *
 * A rename is a removal and an addition: the old `vectorId` no longer exists, so keeping its
 * answer would leave the seal naming evidence the corpus does not hold. The removal records
 * the hash that left and why, which is the same audit trail a rebaseline keeps for a changed
 * answer.
 */
export interface Removal {
  readonly vectorId: string;
  readonly reportHash: string;
  readonly reason: string;
}

/** One vector the manifest registers, as the lock needs it. */
interface CorpusEntry {
  readonly vectorId: string;
  readonly path: string;
}

/** The manifest's corpus id and vectors, or the reasons it could not be read. */
interface ManifestRead {
  readonly corpusId: string | undefined;
  readonly entries: readonly CorpusEntry[];
  readonly problems: readonly string[];
}

/** One parsed lock. */
interface AnswerLock {
  readonly corpusId: string;
  readonly sealedAt: string;
  /** The expected report exactly as committed, keyed by the stable `vectorId`. */
  readonly answers: ReadonlyMap<string, unknown>;
  /** Every answer this file records as deliberately moved, oldest entry first as written. */
  readonly rebaselines?: readonly Rebaseline[];
  /** Every answer this file records as deliberately removed, oldest entry first as written. */
  readonly removals?: readonly Removal[];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** A code-point comparison, so two runs list the same problems in the same order. */
function compareText(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

/**
 * Structural equality of committed JSON, with object members compared by name and arrays by
 * position. The corpus keeps only restricted JSON, so this is the whole equality the lock needs.
 */
function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((item, index) => sameJson(item, right[index]));
  }
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) {
    return false;
  }
  const leftKeys = Object.keys(left).sort(compareText);
  const rightKeys = Object.keys(right).sort(compareText);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const [index, key] of leftKeys.entries()) {
    if (rightKeys[index] !== key) return false;
    if (!sameJson(Reflect.get(left, key), Reflect.get(right, key))) return false;
  }
  return true;
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}

/** The manifest's corpus id and vector entries, narrowed from the committed JSON. */
async function readManifest(root: string): Promise<ManifestRead> {
  const file = path.join(root, MANIFEST_PATH);
  const source = await readText(file);
  if (source === undefined) {
    return { corpusId: undefined, entries: [], problems: [`${MANIFEST_PATH}: missing`] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return {
      corpusId: undefined,
      entries: [],
      problems: [`${MANIFEST_PATH}: not JSON (${cause})`],
    };
  }
  if (!isRecord(parsed)) {
    return {
      corpusId: undefined,
      entries: [],
      problems: [`${MANIFEST_PATH}: expected an object`],
    };
  }
  const vectors = parsed['vectors'];
  if (!Array.isArray(vectors)) {
    return {
      corpusId: undefined,
      entries: [],
      problems: [`${MANIFEST_PATH}: expected a vectors list`],
    };
  }
  const corpusId = text(parsed['corpusId']);
  const problems: string[] = [];
  if (corpusId === undefined) problems.push(`${MANIFEST_PATH}: states no corpusId`);
  const entries: CorpusEntry[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of vectors.entries()) {
    if (!isRecord(entry)) {
      problems.push(`${MANIFEST_PATH} vectors[${String(index)}]: expected an object`);
      continue;
    }
    const vectorId = text(entry['vectorId']);
    const relative = text(entry['path']);
    if (vectorId === undefined || relative === undefined) {
      problems.push(`${MANIFEST_PATH} vectors[${String(index)}]: needs a vectorId and a path`);
      continue;
    }
    if (seen.has(vectorId)) {
      problems.push(`${MANIFEST_PATH}: vectorId \`${vectorId}\` is registered twice`);
      continue;
    }
    seen.add(vectorId);
    entries.push({ vectorId, path: relative });
  }
  return { corpusId, entries, problems };
}

/** One vector's expected report and the rules the artifact it names declares. */
interface VectorAnswer {
  readonly report: unknown;
  readonly declaredRuleIds: ReadonlySet<string>;
}

/** One vector's answer, or the reason the lock cannot read it. */
interface AnswersRead {
  readonly answers: ReadonlyMap<string, VectorAnswer>;
  readonly problems: readonly string[];
}

/** The rule ids an artifact declares, in the order it declares them. */
function declaredRuleIds(artifact: unknown): ReadonlySet<string> {
  if (!isRecord(artifact)) return new Set<string>();
  const rules = artifact['rules'];
  if (!Array.isArray(rules)) return new Set<string>();
  const ids = new Set<string>();
  for (const rule of rules) {
    if (!isRecord(rule)) continue;
    const ruleId = text(rule['ruleId']);
    if (ruleId !== undefined) ids.add(ruleId);
  }
  return ids;
}

/** The rule ids a report states, deduplicated in the order it states them. */
function namedRuleIds(report: unknown): readonly string[] {
  if (!isRecord(report)) return [];
  const rules = report['rules'];
  if (!Array.isArray(rules)) return [];
  const ids: string[] = [];
  for (const rule of rules) {
    if (!isRecord(rule)) continue;
    const ruleId = text(rule['ruleId']);
    if (ruleId !== undefined && !ids.includes(ruleId)) ids.push(ruleId);
  }
  return ids;
}

/**
 * Why a sealed answer could not have come from the artifact its vector names.
 *
 * Equal bytes say the lock and the corpus agree; they cannot say the answer was ever this
 * artifact's. A report naming `r_landlord_name_required` while the artifact declares
 * `r_f_landlord_name_required` came from a different rule set, and comparing reports only calls
 * that "a changed answer". Every named rule must be declared — a report sharing one id with the
 * artifact is not evidence for the others — so the refusal names the vector and each rule the
 * artifact does not declare.
 */
export function answerProvenanceProblems(
  vectorId: string,
  answer: unknown,
  declared: ReadonlySet<string>,
): readonly string[] {
  return namedRuleIds(answer)
    .filter((ruleId) => !declared.has(ruleId))
    .map(
      (ruleId) =>
        `${vectorId}: the sealed answer names \`${ruleId}\`, which the artifact its vector names does not declare; a v1 answer may only come from that artifact's rule set`,
    );
}

/** Every registered vector's `expectedReport` and the rules its artifact declares. */
async function readAnswers(root: string, entries: readonly CorpusEntry[]): Promise<AnswersRead> {
  const corpus = path.join(root, CORPUS_ROOT);
  const answers = new Map<string, VectorAnswer>();
  const problems: string[] = [];
  for (const entry of entries) {
    const file = path.resolve(corpus, entry.path);
    const relative = path.relative(corpus, file);
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
      problems.push(`${entry.vectorId}: its path resolves outside ${CORPUS_ROOT}`);
      continue;
    }
    const source = await readText(file);
    if (source === undefined) {
      problems.push(`${entry.vectorId}: cannot read ${entry.path}`);
      continue;
    }
    let vector: unknown;
    try {
      vector = JSON.parse(source);
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      problems.push(`${entry.vectorId}: ${entry.path} is not JSON (${cause})`);
      continue;
    }
    if (!isRecord(vector) || !isRecord(vector['expectedReport'])) {
      problems.push(`${entry.vectorId}: ${entry.path} carries no expectedReport object`);
      continue;
    }
    const artifactName = text(vector['schema']);
    if (artifactName === undefined) {
      problems.push(`${entry.vectorId}: ${entry.path} names no artifact in \`schema\``);
      continue;
    }
    // `schema` is relative to the vector, not to the corpus: an artifact sits beside its vector.
    const artifactFile = path.resolve(path.dirname(file), artifactName);
    const artifactRelative = path.relative(corpus, artifactFile);
    if (artifactRelative === '' || artifactRelative.startsWith('..')) {
      problems.push(`${entry.vectorId}: its artifact resolves outside ${CORPUS_ROOT}`);
      continue;
    }
    const artifactSource = await readText(artifactFile);
    if (artifactSource === undefined) {
      problems.push(`${entry.vectorId}: cannot read its artifact ${artifactName}`);
      continue;
    }
    let artifact: unknown;
    try {
      artifact = JSON.parse(artifactSource);
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      problems.push(`${entry.vectorId}: ${artifactName} is not JSON (${cause})`);
      continue;
    }
    answers.set(entry.vectorId, {
      report: vector['expectedReport'],
      declaredRuleIds: declaredRuleIds(artifact),
    });
  }
  return { answers, problems };
}

/** The committed lock, or the reasons it cannot be read. */
async function readAnswerLock(root: string): Promise<{
  readonly lock?: AnswerLock;
  readonly problems: readonly string[];
  readonly missing: boolean;
}> {
  const file = path.join(root, ANSWER_LOCK_PATH);
  const source = await readText(file);
  if (source === undefined) {
    return {
      problems: [
        `${ANSWER_LOCK_PATH}: missing; run \`pnpm expr-lock:seal\` before the first release`,
      ],
      missing: true,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return { problems: [`${ANSWER_LOCK_PATH}: not JSON (${cause})`], missing: false };
  }
  if (!isRecord(parsed)) {
    return { problems: [`${ANSWER_LOCK_PATH}: expected an object`], missing: false };
  }
  const problems: string[] = [];
  if (parsed['format'] !== LOCK_FORMAT) {
    problems.push(`${ANSWER_LOCK_PATH}: format must be ${String(LOCK_FORMAT)}`);
  }
  if (parsed['exprVersion'] !== 1) {
    problems.push(`${ANSWER_LOCK_PATH}: exprVersion must be 1`);
  }
  const corpusId = text(parsed['corpusId']);
  const sealedAt = text(parsed['sealedAt']);
  if (corpusId === undefined) problems.push(`${ANSWER_LOCK_PATH}: states no corpusId`);
  if (sealedAt === undefined) problems.push(`${ANSWER_LOCK_PATH}: states no sealedAt`);
  const entries = parsed['answers'];
  if (!isRecord(entries)) {
    problems.push(`${ANSWER_LOCK_PATH}: states no answers object`);
    return { problems, missing: false };
  }
  const answers = new Map<string, unknown>();
  for (const [vectorId, report] of Object.entries(entries)) {
    if (!isRecord(report)) {
      problems.push(`${ANSWER_LOCK_PATH}: answer \`${vectorId}\` is not a report object`);
      continue;
    }
    answers.set(vectorId, report);
  }
  const rebaselines = readRebaselines(parsed['rebaselines'], problems);
  const removals = readRemovals(parsed['removals'], problems);
  if (problems.length > 0 || corpusId === undefined || sealedAt === undefined) {
    return { problems, missing: false };
  }
  return {
    lock: { corpusId, sealedAt, answers, rebaselines, removals },
    problems: [],
    missing: false,
  };
}

/** The recorded rebaselines, or `[]` when the lock states none, narrowed entry by entry. */
function readRebaselines(value: unknown, problems: string[]): readonly Rebaseline[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    problems.push(`${ANSWER_LOCK_PATH}: \`rebaselines\` must be a list`);
    return [];
  }
  const recorded: Rebaseline[] = [];
  for (const [index, entry] of value.entries()) {
    if (!isRecord(entry)) {
      problems.push(`${ANSWER_LOCK_PATH} rebaselines[${String(index)}]: expected an object`);
      continue;
    }
    const vectorId = text(entry['vectorId']);
    const oldReportHash = text(entry['oldReportHash']);
    const newReportHash = text(entry['newReportHash']);
    const reason = text(entry['reason']);
    if (
      vectorId === undefined ||
      oldReportHash === undefined ||
      newReportHash === undefined ||
      reason === undefined
    ) {
      problems.push(
        `${ANSWER_LOCK_PATH} rebaselines[${String(index)}]: needs vectorId, oldReportHash, newReportHash and reason`,
      );
      continue;
    }
    recorded.push({ vectorId, oldReportHash, newReportHash, reason });
  }
  return recorded;
}

/** The recorded removals, or `[]` when the lock states none, narrowed entry by entry. */
function readRemovals(value: unknown, problems: string[]): readonly Removal[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    problems.push(`${ANSWER_LOCK_PATH}: \`removals\` must be a list`);
    return [];
  }
  const recorded: Removal[] = [];
  for (const [index, entry] of value.entries()) {
    if (!isRecord(entry)) {
      problems.push(`${ANSWER_LOCK_PATH} removals[${String(index)}]: expected an object`);
      continue;
    }
    const vectorId = text(entry['vectorId']);
    const reportHash = text(entry['reportHash']);
    const reason = text(entry['reason']);
    if (vectorId === undefined || reportHash === undefined || reason === undefined) {
      problems.push(
        `${ANSWER_LOCK_PATH} removals[${String(index)}]: needs vectorId, reportHash and reason`,
      );
      continue;
    }
    recorded.push({ vectorId, reportHash, reason });
  }
  return recorded;
}

/**
 * Every rebaseline that names a vector the lock does not hold as an answer.
 *
 * A rebaseline exists to record a move of an answer that already existed, so its `vectorId` must
 * be one the previous lock named. The answers are the vector set the lock holds now; a removed
 * vector is still one the lock knew, which is why the removals count as known. A newly added
 * answer is not: it was sealed, not moved, and recording it as a rebaseline would give an
 * addition a released answer's audit trail.
 */
function rebaselineWithoutAnswerProblems(lock: AnswerLock): readonly string[] {
  const known = new Set<string>(lock.answers.keys());
  for (const removal of lock.removals ?? []) known.add(removal.vectorId);
  return (lock.rebaselines ?? [])
    .filter((rebaseline) => !known.has(rebaseline.vectorId))
    .map(
      (rebaseline) =>
        `${rebaseline.vectorId}: ${ANSWER_LOCK_PATH} records a rebaseline for a vector the lock does not name as an answer; a rebaseline records a move of an answer that already existed, so a new answer is sealed with \`pnpm expr-lock:seal\``,
    );
}

/** The package version the first seal records, read without importing a workspace package. */
async function packageVersion(root: string): Promise<string> {
  const source = await readText(path.join(root, 'package.json'));
  if (source === undefined) return '0.0.1';
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return '0.0.1';
  }
  if (!isRecord(parsed)) return '0.0.1';
  return text(parsed['version']) ?? '0.0.1';
}

/** One JSON value with object members in code-point order, so the lock text is stable. */
function sortedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedJson);
  if (typeof value !== 'object' || value === null) return value;
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort(compareText)) {
    ordered[key] = sortedJson(Reflect.get(value, key));
  }
  return ordered;
}

/** The canonical lock text: one answer per vector, in `vectorId` order. */
export function renderAnswerLock(lock: AnswerLock): string {
  const answers: Record<string, unknown> = {};
  for (const vectorId of [...lock.answers.keys()].sort(compareText)) {
    answers[vectorId] = sortedJson(lock.answers.get(vectorId));
  }
  const rebaselines = [...(lock.rebaselines ?? [])].sort(
    (left, right) =>
      compareText(left.vectorId, right.vectorId) ||
      compareText(left.oldReportHash, right.oldReportHash),
  );
  const removals = [...(lock.removals ?? [])].sort((left, right) =>
    compareText(left.vectorId, right.vectorId),
  );
  return `${JSON.stringify(
    {
      format: LOCK_FORMAT,
      corpusId: lock.corpusId,
      exprVersion: 1,
      sealedAt: lock.sealedAt,
      comment:
        'Frozen copy of every expectedReport that ships in Expr v1, keyed by vectorId. Add-only: a new vector may be sealed; a sealed answer may not change or disappear. An answer moved by a deliberate pre-release change is recorded under `rebaselines` with both hashes and the reason, and a vector deliberately renamed or withdrawn is recorded under `removals` with the hash that left and the reason. A semantic change is exprVersion 2.',
      answers,
      // Each key is absent until its door is used, so a tree that has never used one keeps the
      // exact bytes it was sealed with.
      ...(rebaselines.length === 0 ? {} : { rebaselines }),
      ...(removals.length === 0 ? {} : { removals }),
    },
    null,
    2,
  )}\n`;
}

/**
 * Every reason the committed corpus disagrees with the sealed v1 answers.
 *
 * An empty list is the only passing state. A shipped vector the lock does not name is a problem
 * until it is sealed, because the release seal must cover every answer that ships; a sealed vector
 * that disappeared is a problem because the lock is also the record of which evidence exists.
 */
export async function answerLockProblems(root: string): Promise<readonly string[]> {
  const manifest = await readManifest(root);
  if (manifest.problems.length > 0 || manifest.corpusId === undefined) {
    return manifest.problems;
  }
  const current = await readAnswers(root, manifest.entries);
  if (current.problems.length > 0) return current.problems;
  const read = await readAnswerLock(root);
  if (read.lock === undefined) return read.problems;
  const lock = read.lock;
  const problems: string[] = [];
  problems.push(...rebaselineWithoutAnswerProblems(lock));
  if (lock.corpusId !== manifest.corpusId) {
    problems.push(
      `${ANSWER_LOCK_PATH}: seals corpus \`${lock.corpusId}\`, but ${MANIFEST_PATH} names \`${manifest.corpusId}\``,
    );
  }
  for (const entry of manifest.entries) {
    if (lock.answers.has(entry.vectorId)) continue;
    problems.push(
      `${entry.vectorId}: ships in ${MANIFEST_PATH} but has no entry in ${ANSWER_LOCK_PATH}; run \`pnpm expr-lock:seal\` before the release`,
    );
  }
  for (const vectorId of [...lock.answers.keys()].sort(compareText)) {
    const sealed = lock.answers.get(vectorId);
    const answer = current.answers.get(vectorId);
    if (answer === undefined) {
      problems.push(
        `${vectorId}: sealed in ${ANSWER_LOCK_PATH} but absent from the corpus; a sealed v1 answer may not be removed`,
      );
      continue;
    }
    problems.push(...answerProvenanceProblems(vectorId, sealed, answer.declaredRuleIds));
    if (!sameJson(sealed, answer.report)) {
      problems.push(
        `${vectorId}: the v1 answer differs from the sealed report in ${ANSWER_LOCK_PATH}; a released v1 answer may not change — publish exprVersion 2 instead`,
      );
    }
  }
  return problems;
}

/**
 * Records every current answer that is not sealed yet, and refuses to touch one that is.
 *
 * Add-only is the mechanism: a newly added vector is sealed; an existing answer that moved is a
 * refusal naming the vector, never a rewrite. `rebaselineAnswer` is the one command that may move
 * a sealed answer, and it records the old hash, the new hash and the reason. The first seal
 * records `sealedAt` and later seals preserve it.
 */
export async function sealAnswers(
  root: string,
): Promise<{ readonly message: string; readonly problems: readonly string[] }> {
  const manifest = await readManifest(root);
  if (manifest.problems.length > 0 || manifest.corpusId === undefined) {
    return { message: ANSWER_LOCK_PATH, problems: manifest.problems };
  }
  const current = await readAnswers(root, manifest.entries);
  if (current.problems.length > 0) return { message: ANSWER_LOCK_PATH, problems: current.problems };
  const read = await readAnswerLock(root);
  if (!read.missing && read.problems.length > 0) {
    return { message: ANSWER_LOCK_PATH, problems: read.problems };
  }
  const sealed = read.lock;
  if (sealed !== undefined) {
    const problems: string[] = [];
    // The lock as read is the previous lock: a rebaseline it records must name an answer that
    // lock already held, never one this seal is about to add.
    problems.push(...rebaselineWithoutAnswerProblems(sealed));
    if (sealed.corpusId !== manifest.corpusId) {
      problems.push(
        `${ANSWER_LOCK_PATH}: seals corpus \`${sealed.corpusId}\`, but ${MANIFEST_PATH} names \`${manifest.corpusId}\``,
      );
    }
    for (const vectorId of [...sealed.answers.keys()].sort(compareText)) {
      const answer = current.answers.get(vectorId);
      if (answer === undefined) {
        problems.push(
          `${vectorId}: sealed in ${ANSWER_LOCK_PATH} but absent from the corpus; a sealed v1 answer may not be removed`,
        );
        continue;
      }
      if (!sameJson(sealed.answers.get(vectorId), answer.report)) {
        problems.push(
          `${vectorId}: refusing to reseal a changed v1 answer; publish exprVersion 2 instead`,
        );
      }
    }
    if (problems.length > 0) return { message: ANSWER_LOCK_PATH, problems };
  }
  const answers = new Map<string, unknown>(sealed?.answers ?? []);
  let added = 0;
  for (const [vectorId, report] of current.answers) {
    if (answers.has(vectorId)) continue;
    answers.set(vectorId, report.report);
    added += 1;
  }
  const lock: AnswerLock = {
    corpusId: manifest.corpusId,
    sealedAt: sealed?.sealedAt ?? (await packageVersion(root)),
    answers,
    rebaselines: sealed?.rebaselines ?? [],
    removals: sealed?.removals ?? [],
  };
  await writeFile(path.join(root, ANSWER_LOCK_PATH), renderAnswerLock(lock), 'utf8');
  return {
    message: `${ANSWER_LOCK_PATH}: ${String(answers.size)} v1 answers sealed (${String(added)} added)`,
    problems: [],
  };
}

/** A report's own `reportHash`, when it states one a reader can compare. */
function reportHashOf(answer: unknown): string | undefined {
  if (!isRecord(answer)) return undefined;
  return text(answer['reportHash']);
}

/**
 * Moves one sealed answer and records both hashes with the reason.
 *
 * This is the one door in the add-only seal, and it is narrow on purpose: the vector must already
 * be sealed (an unsealed one is `--write`'s job), the current answer must actually differ, the
 * answer must be one the vector's artifact could have produced, and a non-empty reason is
 * required. The record is appended to `rebaselines`, so `--check` still compares every answer and
 * a later reader can see that this one moved and why.
 */
export async function rebaselineAnswer(
  root: string,
  vectorId: string,
  reason: string,
): Promise<{ readonly message: string; readonly problems: readonly string[] }> {
  const trimmed = reason.trim();
  if (trimmed === '') {
    return {
      message: ANSWER_LOCK_PATH,
      problems: ['a rebaseline needs a non-empty --reason: the record exists for the next reader'],
    };
  }
  const manifest = await readManifest(root);
  if (manifest.problems.length > 0 || manifest.corpusId === undefined) {
    return { message: ANSWER_LOCK_PATH, problems: manifest.problems };
  }
  const entry = manifest.entries.find((candidate) => candidate.vectorId === vectorId);
  if (entry === undefined) {
    return {
      message: ANSWER_LOCK_PATH,
      problems: [
        `${vectorId}: ${MANIFEST_PATH} does not register this vector; seal a new answer with \`pnpm expr-lock:seal\``,
      ],
    };
  }
  const current = await readAnswers(root, manifest.entries);
  if (current.problems.length > 0) return { message: ANSWER_LOCK_PATH, problems: current.problems };
  const read = await readAnswerLock(root);
  if (read.lock === undefined) return { message: ANSWER_LOCK_PATH, problems: read.problems };
  const lock = read.lock;
  if (lock.corpusId !== manifest.corpusId) {
    return {
      message: ANSWER_LOCK_PATH,
      problems: [
        `${ANSWER_LOCK_PATH}: seals corpus \`${lock.corpusId}\`, but ${MANIFEST_PATH} names \`${manifest.corpusId}\``,
      ],
    };
  }
  const sealedAnswer = lock.answers.get(vectorId);
  if (sealedAnswer === undefined) {
    return {
      message: ANSWER_LOCK_PATH,
      problems: [
        `${vectorId}: is not sealed in ${ANSWER_LOCK_PATH}; a new answer is sealed with \`pnpm expr-lock:seal\`, not rebaselined`,
      ],
    };
  }
  const answer = current.answers.get(vectorId);
  if (answer === undefined) {
    return {
      message: ANSWER_LOCK_PATH,
      problems: [`${vectorId}: is sealed but absent from the corpus; it cannot be rebaselined`],
    };
  }
  if (sameJson(sealedAnswer, answer.report)) {
    return {
      message: ANSWER_LOCK_PATH,
      problems: [`${vectorId}: the corpus answer still matches the seal; there is nothing to move`],
    };
  }
  const provenance = answerProvenanceProblems(vectorId, answer.report, answer.declaredRuleIds);
  if (provenance.length > 0) return { message: ANSWER_LOCK_PATH, problems: provenance };
  const oldReportHash = reportHashOf(sealedAnswer);
  const newReportHash = reportHashOf(answer.report);
  if (oldReportHash === undefined || newReportHash === undefined) {
    return {
      message: ANSWER_LOCK_PATH,
      problems: [`${vectorId}: both the sealed and the current answer must state a reportHash`],
    };
  }
  const answers = new Map(lock.answers);
  answers.set(vectorId, answer.report);
  const rebaselines = [
    ...(lock.rebaselines ?? []),
    { vectorId, oldReportHash, newReportHash, reason: trimmed },
  ];
  const next: AnswerLock = {
    corpusId: lock.corpusId,
    sealedAt: lock.sealedAt,
    answers,
    rebaselines,
    removals: lock.removals ?? [],
  };
  await writeFile(path.join(root, ANSWER_LOCK_PATH), renderAnswerLock(next), 'utf8');
  return {
    message: `${ANSWER_LOCK_PATH}: rebaselined ${vectorId}\n  old reportHash: ${oldReportHash}\n  new reportHash: ${newReportHash}\n  reason: ${trimmed}`,
    problems: [],
  };
}

/**
 * Withdraws one sealed answer whose vector a deliberate pre-release rename or withdrawal removed.
 *
 * The lock refuses a sealed answer with no vector, because a released answer must not vanish
 * silently. A rename is still a removal and an addition: the old `vectorId` is gone, so this door
 * deletes exactly that entry and records the hash and the reason beside the rebaselines. It
 * refuses a vector the corpus still registers: that vector is rebaselined or resealed, not
 * removed.
 */
export async function removeAnswer(
  root: string,
  vectorId: string,
  reason: string,
): Promise<{ readonly message: string; readonly problems: readonly string[] }> {
  const trimmed = reason.trim();
  if (trimmed === '') {
    return {
      message: ANSWER_LOCK_PATH,
      problems: ['a removal needs a non-empty --reason: the record exists for the next reader'],
    };
  }
  const manifest = await readManifest(root);
  if (manifest.problems.length > 0 || manifest.corpusId === undefined) {
    return { message: ANSWER_LOCK_PATH, problems: manifest.problems };
  }
  if (manifest.entries.some((entry) => entry.vectorId === vectorId)) {
    return {
      message: ANSWER_LOCK_PATH,
      problems: [
        `${vectorId}: is still registered in ${MANIFEST_PATH}; a live vector is rebaselined or resealed, not removed`,
      ],
    };
  }
  const read = await readAnswerLock(root);
  if (read.lock === undefined) return { message: ANSWER_LOCK_PATH, problems: read.problems };
  const lock = read.lock;
  if (lock.corpusId !== manifest.corpusId) {
    return {
      message: ANSWER_LOCK_PATH,
      problems: [
        `${ANSWER_LOCK_PATH}: seals corpus \`${lock.corpusId}\`, but ${MANIFEST_PATH} names \`${manifest.corpusId}\``,
      ],
    };
  }
  const sealed = lock.answers.get(vectorId);
  if (sealed === undefined) {
    return {
      message: ANSWER_LOCK_PATH,
      problems: [`${vectorId}: is not sealed in ${ANSWER_LOCK_PATH}; there is nothing to remove`],
    };
  }
  const reportHash = reportHashOf(sealed);
  if (reportHash === undefined) {
    return {
      message: ANSWER_LOCK_PATH,
      problems: [`${vectorId}: the sealed answer states no reportHash`],
    };
  }
  const answers = new Map(lock.answers);
  answers.delete(vectorId);
  const removals = [...(lock.removals ?? []), { vectorId, reportHash, reason: trimmed }];
  const next: AnswerLock = {
    corpusId: lock.corpusId,
    sealedAt: lock.sealedAt,
    answers,
    rebaselines: lock.rebaselines ?? [],
    removals,
  };
  await writeFile(path.join(root, ANSWER_LOCK_PATH), renderAnswerLock(next), 'utf8');
  return {
    message: `${ANSWER_LOCK_PATH}: removed ${vectorId}\n  reportHash: ${reportHash}\n  reason: ${trimmed}`,
    problems: [],
  };
}

const moduleUrl = import.meta.url;
const repoRoot = repoRootFrom(moduleUrl);

/**
 * The program: the rebaseline door when it is asked for, and the strict `--check`/`--write` gate
 * otherwise. It is a function so the early exits are ordinary returns rather than a top-level
 * control flow a module cannot express.
 */
async function main(): Promise<void> {
  // `--rebaseline` is this tool's own door, parsed here so every other gate keeps the strict
  // `--check`/`--write` surface `runTool` owns.
  const args = process.argv.slice(2);
  if (args.some((arg) => arg === '--remove' || arg.startsWith('--remove='))) {
    let vectorId: string | undefined;
    let reason: string | undefined;
    try {
      const { values } = parseArgs({
        args,
        options: {
          remove: { type: 'string' },
          reason: { type: 'string' },
        },
        allowPositionals: false,
      });
      vectorId = values.remove;
      reason = values.reason;
    } catch (error) {
      console.error(`expr-lock: ${error instanceof Error ? error.message : String(error)}`);
      console.error('usage: expr-lock --remove=<vectorId> --reason="<why>"');
      process.exitCode = 2;
      return;
    }
    if (vectorId === undefined || vectorId.trim() === '') {
      console.error('expr-lock: --remove needs a vectorId');
      console.error('usage: expr-lock --remove=<vectorId> --reason="<why>"');
      process.exitCode = 2;
      return;
    }
    const result = await removeAnswer(repoRoot, vectorId.trim(), reason ?? '');
    if (result.problems.length === 0) {
      console.log(result.message);
    } else {
      for (const problem of result.problems) console.error(problem);
      process.exitCode = 1;
    }
    return;
  }
  if (args.some((arg) => arg === '--rebaseline' || arg.startsWith('--rebaseline='))) {
    let vectorId: string | undefined;
    let reason: string | undefined;
    try {
      const { values } = parseArgs({
        args,
        options: {
          rebaseline: { type: 'string' },
          reason: { type: 'string' },
        },
        allowPositionals: false,
      });
      vectorId = values.rebaseline;
      reason = values.reason;
    } catch (error) {
      console.error(`expr-lock: ${error instanceof Error ? error.message : String(error)}`);
      console.error('usage: expr-lock --rebaseline=<vectorId> --reason="<why>"');
      process.exitCode = 2;
      return;
    }
    if (vectorId === undefined || vectorId.trim() === '') {
      console.error('expr-lock: --rebaseline needs a vectorId');
      console.error('usage: expr-lock --rebaseline=<vectorId> --reason="<why>"');
      process.exitCode = 2;
      return;
    }
    const result = await rebaselineAnswer(repoRoot, vectorId.trim(), reason ?? '');
    if (result.problems.length === 0) {
      console.log(result.message);
    } else {
      for (const problem of result.problems) console.error(problem);
      process.exitCode = 1;
    }
    return;
  }
  await runTool({
    name: 'expr-lock',
    root: repoRoot,
    write: async () => sealAnswers(repoRoot),
    check: async () => ({
      message: `${ANSWER_LOCK_PATH}: every sealed v1 answer is unchanged`,
      problems: await answerLockProblems(repoRoot),
    }),
  });
}

if (isEntryPoint(moduleUrl)) await main();
