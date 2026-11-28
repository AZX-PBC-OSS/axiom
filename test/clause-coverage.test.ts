import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { clauseCoverageProblems } from '../tools/clause-coverage.js';
import { MANIFEST_PATH } from '../tools/corpus-manifest.js';
import {
  implementedClauses,
  loadClauseAttribution,
  requiredClauses,
} from '../tools/extract-doc-examples.js';

/**
 * A citation is not evidence. Each required clause is covered only when a vector declares in
 * `witnessClauses` that its witness is evidence for that clause, and that witness's change
 * moves the report's outcome — so these cases plant a witness that changes nothing, drop a
 * declaration, and confirm that a reasoned `uncovered` entry naming the clause (and the test
 * that owns it) is what makes an unwitnessed clause legitimate.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');

/**
 * A hang guard for the corpus copy and coverage walk, never a latency budget.
 *
 * Every case below calls `clauseCoverageProblems`, which copies and walks the whole `spec/`
 * corpus: that is O(corpus), not O(case), and it is exactly the work that slows down when the
 * pool is loaded. The value is far above any observed run so a loaded machine fails on a real
 * hang, not on load. Stated per file because every case does the same walk; the cases that
 * assert elapsed time do not exist.
 */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS });

let scratch: string;
let pristine: string;

beforeAll(async () => {
  scratch = await mkdtemp(path.join(tmpdir(), 'axiom-clause-coverage-'));
  await cp(path.join(repoRoot, 'spec'), path.join(scratch, 'spec'), { recursive: true });
  pristine = await readFile(path.join(scratch, MANIFEST_PATH), 'utf8');
  // The uncovered entries name the suites that own the behaviour; the scratch tree carries
  // `spec/` only, so the paths those entries point at are created empty for the existence check.
  const manifest = JSON.parse(pristine) as { uncovered: { test: string }[] };
  for (const entry of manifest.uncovered) {
    const stub = path.join(scratch, entry.test);
    await mkdir(path.dirname(stub), { recursive: true });
    await writeFile(stub, '', 'utf8');
  }
}, HANG_GUARD_MS);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

interface ManifestShape {
  vectors: {
    vectorId: string;
    path: string;
    hashSource: string;
    clauses: string[];
    witnessClauses: string[];
    witness: Record<string, unknown>;
  }[];
  uncovered: {
    item: string;
    reason: string;
    test: string;
    clauses: string[];
    diagnostics: string[];
  }[];
}

async function withManifest(change: (value: ManifestShape) => void): Promise<readonly string[]> {
  const value = JSON.parse(pristine) as ManifestShape;
  change(value);
  await writeFile(path.join(scratch, MANIFEST_PATH), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  try {
    return await clauseCoverageProblems(scratch);
  } finally {
    await writeFile(path.join(scratch, MANIFEST_PATH), pristine, 'utf8');
  }
}

describe('the corpus clause claim', () => {
  it(
    'covers every required clause with a discriminating witness',
    async () => {
      const attribution = await loadClauseAttribution(repoRoot);
      const implemented = implementedClauses(attribution);
      // Every built-in and connective the document declares cites at least one well-formed
      // clause; an empty or malformed attribution would otherwise shrink `required` silently.
      for (const [name, clauses] of implemented) {
        expect(clauses, name).not.toEqual([]);
        for (const clause of clauses) expect(clause, name).toMatch(/^[A-Z]+-\d+\.\d+\.\d+$/u);
      }
      const required = requiredClauses(implemented, attribution.sentinels);
      expect(required.has('EXPR-7.2.2')).toBe(true);
      expect(await clauseCoverageProblems(repoRoot)).toEqual([]);
    },
    HANG_GUARD_MS,
  );

  it('refuses an accessVersion witness, however far it moves the echoed value', async () => {
    // `accessVersion` is an echo of the request, not a decision: a witness that only moves it
    // changes no rule, so neither the value the record already carried nor a new one counts.
    for (const value of [0, 1]) {
      const problems = await withManifest((manifest) => {
        const entry = manifest.vectors[0];
        if (entry === undefined) throw new Error('the manifest lists no vector');
        entry.witness = { kind: 'env', member: 'accessVersion', value };
      });
      expect(problems.join('\n')).toMatch(
        /does not change the report's outcome, so it witnesses nothing/,
      );
    }
  });

  it('refuses a witness that makes the expression fail instead of flipping it', async () => {
    const problems = await withManifest((value) => {
      const entry = value.vectors.find((vector) => vector.vectorId === 'expr.money_plus');
      if (entry === undefined) throw new Error('the money vector is missing');
      // A money field declares one currency, so a value outside it is refused by the reader:
      // the change produces a diagnostic rather than flipping the decision it cites.
      entry.witness = {
        kind: 'value',
        fieldId: 'f_b',
        value: { minor: '750', currency: 'NZD', scale: 2 },
      };
    });
    expect(problems.join('\n')).toMatch(/makes the expression fail with ENGINE_ERROR/);
  });

  it('refuses a propagation claim a decided operand cannot exercise', async () => {
    // The witness changes a decided value only: nothing in the record or the change is null,
    // absent, redacted or unreadable, so `EXPR-7.2.1` is not evidence this vector can carry.
    const problems = await withManifest((value) => {
      const entry = value.vectors.find((vector) => vector.vectorId === 'expr.trim');
      if (entry === undefined) throw new Error('the trim vector is missing');
      entry.witnessClauses = ['EXPR-7.2.1'];
    });
    expect(problems.join('\n')).toMatch(
      /expr\.trim: its witness cannot exercise EXPR-7\.2\.1 because neither the record nor the change states a null, absent, redacted or unreadable operand/,
    );
  });

  it('refuses a witness clause the vector does not cite', async () => {
    const problems = await withManifest((value) => {
      const entry = value.vectors.find((vector) => vector.vectorId === 'expr.is_email');
      if (entry === undefined) throw new Error('the email vector is missing');
      entry.witnessClauses = ['EXPR-7.2.2'];
    });
    expect(problems.join('\n')).toMatch(
      /its witness is declared for EXPR-7\.2\.2, which `clauses` omits/,
    );
  });

  it('refuses a required clause no witness reaches, and accepts a reasoned exclusion', async () => {
    // The required clause exactly one vector declares as its evidence: dropping that
    // declaration leaves the clause unwitnessed, which the reasoning below is allowed to excuse.
    const value = JSON.parse(pristine) as ManifestShape;
    // Selecting the clause by the corpus's own declaration keeps the case about coverage if
    // the vectors move: only a clause one vector witnesses can be made unwitnessed this way.
    const counts = new Map<string, number>();
    for (const entry of value.vectors) {
      for (const clause of entry.witnessClauses) {
        counts.set(clause, (counts.get(clause) ?? 0) + 1);
      }
    }
    const citation = value.vectors
      .flatMap((entry) => entry.witnessClauses.map((clause) => ({ entry, clause })))
      .find((candidate) => counts.get(candidate.clause) === 1);
    if (citation === undefined) throw new Error('every required clause is witnessed twice');
    const clause = citation.clause;

    const dropped = await withManifest((manifest) => {
      const entry = manifest.vectors.find(
        (candidate) => candidate.vectorId === citation.entry.vectorId,
      );
      if (entry === undefined) throw new Error('the citing vector is missing');
      entry.witnessClauses = entry.witnessClauses.filter((candidate) => candidate !== clause);
    });
    expect(dropped.join('\n')).toContain(
      `${clause}: no vector witnesses it and no uncovered entry excuses it`,
    );

    const excused = await withManifest((manifest) => {
      const entry = manifest.vectors.find(
        (candidate) => candidate.vectorId === citation.entry.vectorId,
      );
      if (entry === undefined) throw new Error('the citing vector is missing');
      entry.witnessClauses = entry.witnessClauses.filter((candidate) => candidate !== clause);
      manifest.uncovered.push({
        item: 'a narrative name for the matrix',
        reason: 'a reasoned exclusion names the test that owns the behaviour instead',
        test: 'packages/runtime/src/__tests__/builtins.test.ts',
        clauses: [clause],
        diagnostics: [],
      });
    });
    expect(excused.join('\n')).not.toContain(`${clause}: no vector witnesses it`);
  });
});
