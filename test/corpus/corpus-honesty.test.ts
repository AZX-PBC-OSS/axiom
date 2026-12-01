import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalizeRestricted, sha256Hex } from '@azx-pbc/axiom-runtime';
import {
  ANSWER_LOCK_PATH,
  answerLockProblems,
  renderAnswerLock,
  sealAnswers,
} from '../../tools/expr-lock.js';

/**
 * The corpus provenance it can defend, and the seal that stops a new answer wearing a move.
 *
 * The two `form.bug-report` vectors once stated a `hand` derivation that was canonically the
 * vector's own `expectedReport` minus `reportHash`: replaying it compared the report with itself.
 * They are now labelled `illustrative`, and this suite pins that label, the suites the reason
 * names, and the lock shape the repaired seal leaves behind.
 *
 * The base lock the additions are checked against is `spec/release/expr-v1-answers.baseline.json`,
 * a committed snapshot of the released seal (`07bea27`, with the later pre-release rebaseline
 * audit trail of `33c7c39`). Reading a committed file rather than a git object is what lets the
 * proof run in a shallow checkout and in the escrow extraction, which has no repository at all;
 * the snapshot records a digest per sealed answer, so a byte that moved fails here exactly as a
 * deep comparison would. Every addition is named, so an answer that arrives without a vector, or
 * a vector that slips in unsealed, fails here instead of moving the arithmetic quietly.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const BASELINE_PATH = 'spec/release/expr-v1-answers.baseline.json';
const BUG_REPORT_IDS = ['form.bug-report', 'form.bug-report.blocker-impact'] as const;
/**
 * The answers the configurator corpus added after the repair this suite pins.
 *
 * They are named here rather than counted so an answer that arrives without a vector, or a
 * vector that slips in unsealed, does not move the arithmetic quietly.
 */
const CONFIGURATOR_IDS = [
  'form.car.masked-note',
  'form.car.wheels-without-sport',
  'form.home-upgrade.high-band',
  'form.home-upgrade.quoted-works',
  'form.laptop.california',
  'form.laptop.hawaii',
  'form.laptop.oregon',
  'form.laptop.texas',
  'form.laptop.unknown-zip',
] as const;
/**
 * The answer the access-handover fixture added.
 *
 * It is named for the reason the others are: an answer that arrives without a vector, or a
 * vector that slips in unsealed, must not move this arithmetic quietly. It is the only answer
 * this addition seals, and the oracle derives it rather than replaying it.
 */
const ACCESS_HANDOVER_IDS = ['workflow.access-handover'] as const;
/**
 * The answer the `civil_date` witness added.
 *
 * `civil_date` joined the built-in set, so the seal needs one answer that names it; it is
 * derived by the oracle from a new vector rather than replaying an existing report. Naming it
 * keeps the addition arithmetic exact.
 */
const CIVIL_DATE_IDS = ['expr.civil_date.utc'] as const;
/**
 * The answer the `barcode` witness added.
 *
 * The semantic barcode hint changes no wire shape, so the oracle derives the report from the new
 * vector rather than replaying one. Naming it keeps the addition arithmetic exact.
 */
const BARCODE_IDS = ['example.barcode-entry'] as const;

vi.setConfig({ testTimeout: 60_000 });

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

interface JsonObject {
  readonly [member: string]: unknown;
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordAt(value: unknown, where: string): JsonObject {
  if (!isRecord(value)) throw new Error(`${where}: expected a JSON object`);
  return value;
}

function readJson(file: string): unknown {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  return parsed;
}

interface ManifestEntry {
  readonly vectorId: string;
  readonly hashSource: string;
  readonly derivation: string | undefined;
  readonly reason: string | undefined;
}

function manifestEntries(): readonly ManifestEntry[] {
  const manifest = recordAt(readJson(path.join(repoRoot, 'spec/corpus/manifest.json')), 'manifest');
  const vectors = manifest['vectors'];
  if (!Array.isArray(vectors)) throw new Error('the manifest states no vectors list');
  return vectors.map((value, index) => {
    const entry = recordAt(value, `manifest vectors[${String(index)}]`);
    const vectorId = entry['vectorId'];
    const hashSource = entry['hashSource'];
    if (typeof vectorId !== 'string' || typeof hashSource !== 'string') {
      throw new Error(`manifest vectors[${String(index)}]: expected vectorId and hashSource`);
    }
    return {
      vectorId,
      hashSource,
      derivation: typeof entry['derivation'] === 'string' ? entry['derivation'] : undefined,
      reason: typeof entry['reason'] === 'string' ? entry['reason'] : undefined,
    };
  });
}

interface RecordedRebaseline {
  readonly vectorId: string;
  readonly oldReportHash: string;
  readonly newReportHash: string;
  readonly reason: string;
}

function rebaselineAt(value: unknown, where: string): RecordedRebaseline {
  const entry = recordAt(value, where);
  const vectorId = entry['vectorId'];
  const oldReportHash = entry['oldReportHash'];
  const newReportHash = entry['newReportHash'];
  const reason = entry['reason'];
  if (
    typeof vectorId !== 'string' ||
    typeof oldReportHash !== 'string' ||
    typeof newReportHash !== 'string' ||
    typeof reason !== 'string'
  ) {
    throw new Error(`${where}: expected vectorId, oldReportHash, newReportHash and reason`);
  }
  return { vectorId, oldReportHash, newReportHash, reason };
}

interface AnswerLockView {
  readonly answers: Readonly<Record<string, unknown>>;
  readonly rebaselines: readonly RecordedRebaseline[];
  readonly removals: unknown;
  readonly sealedAt: unknown;
}

function lockView(source: string, where: string): AnswerLockView {
  const parsed: unknown = JSON.parse(source);
  const lock = recordAt(parsed, where);
  const answers = lock['answers'];
  if (!isRecord(answers)) throw new Error(`${where}: expected an answers object`);
  const recorded = lock['rebaselines'];
  if (recorded !== undefined && !Array.isArray(recorded)) {
    throw new Error(`${where}: expected a rebaselines list`);
  }
  return {
    answers,
    rebaselines: (recorded ?? []).map((value, index) =>
      rebaselineAt(value, `${where} rebaselines[${String(index)}]`),
    ),
    removals: lock['removals'],
    sealedAt: lock['sealedAt'],
  };
}

interface AnswerBaseline {
  readonly answerCount: number;
  readonly digests: Readonly<Record<string, string>>;
  readonly rebaselines: readonly RecordedRebaseline[];
  readonly removals: unknown;
  readonly sealedAt: unknown;
}

/** The released base's own record, read as data so the proof needs no repository. */
function baselineView(source: string): AnswerBaseline {
  const baseline = recordAt(JSON.parse(source), BASELINE_PATH);
  const answers = baseline['answers'];
  const answerCount = baseline['answerCount'];
  if (!isRecord(answers) || typeof answerCount !== 'number') {
    throw new Error(`${BASELINE_PATH}: expected an answerCount and an answers object`);
  }
  const digests: Record<string, string> = {};
  for (const [vectorId, digest] of Object.entries(answers)) {
    if (typeof digest !== 'string') {
      throw new Error(`${BASELINE_PATH}: ${vectorId} states no digest`);
    }
    digests[vectorId] = digest;
  }
  const recorded = baseline['rebaselines'];
  if (recorded !== undefined && !Array.isArray(recorded)) {
    throw new Error(`${BASELINE_PATH}: expected a rebaselines list`);
  }
  return {
    answerCount,
    digests,
    rebaselines: (recorded ?? []).map((value, index) =>
      rebaselineAt(value, `${BASELINE_PATH} rebaselines[${String(index)}]`),
    ),
    removals: baseline['removals'],
    sealedAt: baseline['sealedAt'],
  };
}

/** One answer's identity: its RFC 8785 canonical text, which is what "the same bytes" means. */
function answerDigest(value: unknown): string {
  return sha256Hex(canonicalizeRestricted(value));
}

describe('the bug-report reports are labelled honestly', () => {
  it('states illustrative provenance, no derivation, and the suites that prove the behaviour', () => {
    const entries = manifestEntries().filter((entry) =>
      BUG_REPORT_IDS.some((id) => id === entry.vectorId),
    );
    expect(entries.map((entry) => entry.vectorId).sort()).toEqual([...BUG_REPORT_IDS].sort());
    for (const entry of entries) {
      expect(entry.hashSource, entry.vectorId).toBe('illustrative');
      // The circular derivation is gone: an illustrative entry has nothing to replay.
      expect(entry.derivation, entry.vectorId).toBeUndefined();
      expect(entry.reason, entry.vectorId).toBeDefined();
      const reason = entry.reason ?? '';
      expect(reason, entry.vectorId).toMatch(/no independent derivation exists/i);
      expect(reason, entry.vectorId).toContain(
        'packages/runtime/src/__tests__/rule-suggestions.test.ts',
      );
      expect(reason, entry.vectorId).toContain(
        'packages/runtime/src/__tests__/option-availability.test.ts',
      );
      expect(reason, entry.vectorId).toContain('test/journey/web-form-journey.test.tsx');
    }
  });
});

const ONE = { vectorId: 'expr.one', path: 'expr/expr.one/vector.json' } as const;
const TWO = { vectorId: 'expr.two', path: 'expr/expr.two/vector.json' } as const;
const ONE_REPORT = { status: 'PASS', reportHash: 'a'.repeat(64) } as const;
const TWO_REPORT = { status: 'PASS', reportHash: 'b'.repeat(64) } as const;

async function writeVector(
  root: string,
  entry: { readonly vectorId: string; readonly path: string },
  report: unknown,
): Promise<void> {
  const file = path.join(root, 'spec/corpus', entry.path);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(
    file,
    `${JSON.stringify({ vectorId: entry.vectorId, schema: 'artifact.json', expectedReport: report }, null, 2)}\n`,
    'utf8',
  );
  await writeFile(
    path.join(path.dirname(file), 'artifact.json'),
    `${JSON.stringify({ schemaVersion: 1, rules: [] }, null, 2)}\n`,
    'utf8',
  );
}

async function scratchTree(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-corpus-honesty-'));
  roots.push(root);
  await mkdir(path.join(root, 'spec/corpus'), { recursive: true });
  await mkdir(path.join(root, 'spec/release'), { recursive: true });
  await writeFile(
    path.join(root, 'spec/corpus/manifest.json'),
    `${JSON.stringify({ corpusId: 'test-corpus', vectors: [ONE, TWO] }, null, 2)}\n`,
    'utf8',
  );
  await writeVector(root, ONE, ONE_REPORT);
  await writeVector(root, TWO, TWO_REPORT);
  return root;
}

describe('the expression lock refuses a move of an answer that never existed', () => {
  it('refuses a fabricated rebaseline for a key the previous lock does not name', async () => {
    const root = await scratchTree();
    const lockFile = path.join(root, ANSWER_LOCK_PATH);
    // The previous lock holds exactly one answer. A rebaseline for the other vector claims a move
    // of an answer that lock never sealed, which is how a new key gained a released answer's trail.
    const sealed = renderAnswerLock({
      corpusId: 'test-corpus',
      sealedAt: '0.0.1',
      answers: new Map([[ONE.vectorId, ONE_REPORT]]),
    });
    const recorded = recordAt(JSON.parse(sealed), 'lock');
    await writeFile(
      lockFile,
      `${JSON.stringify(
        {
          ...recorded,
          rebaselines: [
            {
              vectorId: TWO.vectorId,
              oldReportHash: 'c'.repeat(64),
              newReportHash: TWO_REPORT.reportHash,
              reason: 'fabricated: no previous answer states this vector',
            },
          ],
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    const expected = `${TWO.vectorId}: ${ANSWER_LOCK_PATH} records a rebaseline for a vector the lock does not name as an answer; a rebaseline records a move of an answer that already existed, so a new answer is sealed with \`pnpm expr-lock:seal\``;
    expect(await answerLockProblems(root)).toContain(expected);

    const before = await readFile(lockFile, 'utf8');
    const resealed = await sealAnswers(root);
    expect(resealed.problems).toContain(expected);
    // A refused seal writes nothing, so the fabricated record cannot survive by being resealed.
    expect(await readFile(lockFile, 'utf8')).toBe(before);
  });
});

describe('the repaired lock is an addition, not a move', () => {
  it('has the released answers plus the named additions, unchanged bytes, and the released audit trail', () => {
    const current = lockView(
      readFileSync(path.join(repoRoot, ANSWER_LOCK_PATH), 'utf8'),
      'current lock',
    );
    const baseline = baselineView(readFileSync(path.join(repoRoot, BASELINE_PATH), 'utf8'));
    const currentIds = Object.keys(current.answers);
    const baseIds = Object.keys(baseline.digests);
    expect(baseIds).toHaveLength(baseline.answerCount);
    expect(baseline.answerCount).toBe(253);
    expect(currentIds).toHaveLength(
      baseline.answerCount +
        BUG_REPORT_IDS.length +
        CONFIGURATOR_IDS.length +
        ACCESS_HANDOVER_IDS.length +
        CIVIL_DATE_IDS.length +
        BARCODE_IDS.length,
    );
    expect(currentIds.filter((id) => !baseIds.includes(id)).sort()).toEqual(
      [
        ...BUG_REPORT_IDS,
        ...CONFIGURATOR_IDS,
        ...ACCESS_HANDOVER_IDS,
        ...CIVIL_DATE_IDS,
        ...BARCODE_IDS,
      ].sort(),
    );
    expect(baseIds.filter((id) => !currentIds.includes(id))).toEqual([]);
    // An existing answer may not move in the rebuild: the released bytes must still be there.
    for (const id of baseIds)
      expect(answerDigest(current.answers[id]), id).toBe(baseline.digests[id]);

    // Add-only covers the audit trail and release stamp too, not only the answer map. Counting
    // entries would miss an edited reason, hash, removal or `sealedAt`. The baseline's trail is
    // the released one, so a rebuild from the older snapshot cannot erase it.
    expect(current.rebaselines).toEqual(baseline.rebaselines);
    expect(current.removals).toEqual(baseline.removals);
    expect(current.sealedAt).toBe(baseline.sealedAt);
  });
});
