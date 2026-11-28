import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  checkCorpusManifest,
  EXPECTED_PYTHON_VECTOR_COUNT,
  MANIFEST_PATH,
  vectorFiles,
} from '../tools/corpus-manifest.js';

/**
 * The manifest is the registry of what is golden: which vector, whose hash it is, which
 * clauses it witnesses, and the one change that flips it. Each case below plants a defect a
 * reviewer would otherwise have to notice by reading a thousand lines of JSON, and each
 * planted tree is a copy of `spec/`, so the checks see the real vector files.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');

/**
 * A hang guard for the corpus copy and check, never a latency budget.
 *
 * Most cases call `checkCorpusManifest`, which walks the whole `spec/` tree and hashes every
 * vector: O(corpus) per case. The value is far above any observed run so a loaded machine fails
 * on a real hang instead of on build load. Stated per file, where the walk lives, so the global
 * default stays a real finding for an ordinary unit test.
 */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS });

let scratch: string;
let pristine: string;

beforeAll(async () => {
  scratch = await mkdtemp(path.join(tmpdir(), 'axiom-corpus-manifest-'));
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
    derivation?: string;
    reason?: string;
  }[];
  uncovered: {
    item: string;
    reason: string;
    test: string;
    clauses: string[];
    diagnostics: string[];
  }[];
}

async function manifest(): Promise<ManifestShape> {
  return JSON.parse(await readFile(path.join(scratch, MANIFEST_PATH), 'utf8')) as ManifestShape;
}

async function writeManifest(value: ManifestShape): Promise<void> {
  await writeFile(path.join(scratch, MANIFEST_PATH), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function withManifest(change: (value: ManifestShape) => void): Promise<readonly string[]> {
  const value = await manifest();
  change(value);
  await writeManifest(value);
  try {
    return await checkCorpusManifest(scratch);
  } finally {
    await writeFile(path.join(scratch, MANIFEST_PATH), pristine, 'utf8');
  }
}

describe('the golden corpus manifest', () => {
  it(
    'registers every committed vector with the provenance the claim rests on',
    async () => {
      const value = await manifest();
      expect(await checkCorpusManifest(scratch)).toEqual([]);
      expect(value.vectors.length).toBe((await vectorFiles(scratch)).length);
      expect(value.vectors.filter((entry) => entry.hashSource === 'python').length).toBe(
        EXPECTED_PYTHON_VECTOR_COUNT,
      );
      for (const entry of value.vectors) {
        expect(entry.clauses.length, entry.vectorId).toBeGreaterThan(0);
        expect(Array.isArray(entry.witnessClauses), entry.vectorId).toBe(true);
        expect(Object.keys(entry.witness).length, entry.vectorId).toBeGreaterThan(0);
        if (entry.hashSource !== 'python') {
          expect(entry.reason, entry.vectorId).toBeTruthy();
        }
      }
    },
    HANG_GUARD_MS,
  );

  it('registers every vector file in the tree, at any depth', async () => {
    const registered = new Set((await manifest()).vectors.map((entry) => entry.path));
    const files = await vectorFiles(scratch);
    expect(files.length).toBe(registered.size);
    for (const file of files) expect(registered.has(file), file).toBe(true);
  });

  it('refuses a vector with no provenance', async () => {
    const problems = await withManifest((value) => {
      const first = value.vectors[0];
      if (first === undefined) throw new Error('the manifest lists no vector');
      delete (first as { hashSource?: string }).hashSource;
    });
    expect(problems.join('\n')).toMatch(
      /hashSource undefined is not one of python, hand, illustrative/,
    );
  });

  it('refuses a hand entry whose derivation the oracle could not replay', async () => {
    const problems = await withManifest((value) => {
      const entry = value.vectors.find((candidate) => candidate.hashSource === 'hand');
      if (entry === undefined) throw new Error('the manifest lists no hand vector');
      delete entry.derivation;
    });
    expect(problems.join('\n')).toMatch(
      /hashSource is 'hand' but the entry carries no executable derivation/,
    );
  });

  it('refuses a non-python entry with no reason for its provenance', async () => {
    const problems = await withManifest((value) => {
      const entry = value.vectors.find((candidate) => candidate.hashSource === 'hand');
      if (entry === undefined) throw new Error('the manifest lists no hand vector');
      delete entry.reason;
    });
    expect(problems.join('\n')).toMatch(/hashSource is 'hand' but the entry carries no reason/);
  });

  it('refuses a corpus whose pinned python count moved', async () => {
    // Provenance is the claim: one more vector the oracle derives is a claim this corpus did
    // not make, and one fewer is a claim it silently gave up.
    const problems = await withManifest((value) => {
      const entry = value.vectors.find((candidate) => candidate.hashSource === 'hand');
      if (entry === undefined) throw new Error('the manifest lists no hand vector');
      entry.hashSource = 'python';
    });
    expect(problems.join('\n')).toMatch(
      new RegExp(
        `${String(EXPECTED_PYTHON_VECTOR_COUNT + 1)} python vectors, expected ${String(
          EXPECTED_PYTHON_VECTOR_COUNT,
        )}`,
      ),
    );
  });

  it('refuses a clause the specification does not define', async () => {
    const problems = await withManifest((value) => {
      const first = value.vectors[0];
      if (first === undefined) throw new Error('the manifest lists no vector');
      first.clauses = ['EXPR-99.9.9'];
    });
    expect(problems.join('\n')).toMatch(
      /cites EXPR-99\.9\.9, which no document under spec\/semantics defines/,
    );
  });

  it('refuses a witness that names no field the artifact declares', async () => {
    const problems = await withManifest((value) => {
      const entry = value.vectors.find((candidate) => candidate.witness['kind'] === 'value');
      if (entry === undefined) throw new Error('no value witness to perturb');
      entry.witness = { ...entry.witness, fieldId: 'f_not_declared' };
    });
    expect(problems.join('\n')).toMatch(
      /witness names field f_not_declared, which the artifact does not declare/,
    );
  });

  it('refuses a vector the manifest does not register', async () => {
    const problems = await withManifest((value) => {
      value.vectors = value.vectors.filter((entry) => !entry.path.startsWith('walking-skeleton/'));
    });
    expect(problems.join('\n')).toMatch(
      /does not register the corpus vector walking-skeleton\/basic\.vector\.json/,
    );
  });

  it('refuses a vector whose artifact resolves outside the corpus', async () => {
    // A vector is a fixture under `spec/corpus`. One that names its artifact through `..`
    // would have the tools read and hash a module the engine produced, while every vector in
    // the corpus is supposed to be data the oracle can derive on its own.
    const leaked = path.join(scratch, 'spec/corpus/walking-skeleton/leaked.vector.json');
    const artifact = path.join(scratch, 'packages/runtime/dist/artifact.json');
    await mkdir(path.dirname(artifact), { recursive: true });
    await cp(path.join(scratch, 'spec/corpus/walking-skeleton/basic.schema.json'), artifact);
    const vector = JSON.parse(
      await readFile(path.join(scratch, 'spec/corpus/walking-skeleton/basic.vector.json'), 'utf8'),
    ) as Record<string, unknown>;
    await writeFile(
      leaked,
      `${JSON.stringify(
        {
          ...vector,
          vectorId: 'leaked.basic',
          schema: '../../../packages/runtime/dist/artifact.json',
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    try {
      const problems = await withManifest((value) => {
        value.vectors.push({
          vectorId: 'leaked.basic',
          path: 'walking-skeleton/leaked.vector.json',
          hashSource: 'python',
          clauses: ['EXPR-5.1.7'],
          witnessClauses: ['EXPR-5.1.7'],
          witness: { kind: 'value', fieldId: 'f_measure_b', value: '5' },
        });
      });
      expect(problems.join('\n')).toMatch(/resolves outside the corpus/);
    } finally {
      await rm(leaked, { force: true });
      // Only the dist tree this case created. Removing `scratch/packages` would also delete the
      // empty owning-test stubs `beforeAll` wrote, and whichever case the shuffle drew next would
      // then report every one of them missing.
      await rm(path.join(scratch, 'packages/runtime/dist'), { recursive: true, force: true });
    }
  });

  it('refuses an uncovered entry whose owning test is not in the tree', async () => {
    const problems = await withManifest((value) => {
      value.uncovered = [
        {
          item: 'lookups',
          reason: 'the oracle models no host table',
          test: 'test/not-here.test.ts',
          clauses: [],
          diagnostics: [],
        },
      ];
    });
    expect(problems.join('\n')).toMatch(
      /names the owning test test\/not-here\.test\.ts, which is not in the tree/,
    );
  });

  it('refuses an uncovered entry that excuses a clause no implementation requires', async () => {
    // An exclusion may only discharge a clause the corpus is actually required to witness;
    // otherwise it could be used to hide a clause the attribution never asked about.
    const problems = await withManifest((value) => {
      value.uncovered.push({
        item: 'a narrative name',
        reason: 'a clause the built-ins do not implement',
        test: 'packages/runtime/src/__tests__/builtins.test.ts',
        clauses: ['CANON-3.1.6'],
        diagnostics: [],
      });
    });
    expect(problems.join('\n')).toMatch(/excuses CANON-3\.1\.6, which no implementation requires/);
  });

  it('refuses an uncovered entry that names an unknown diagnostic code', async () => {
    const problems = await withManifest((value) => {
      value.uncovered.push({
        item: 'a narrative name',
        reason: 'a code the runtime does not carry',
        test: 'packages/runtime/src/__tests__/builtins.test.ts',
        clauses: [],
        diagnostics: ['NOT_A_DIAGNOSTIC'],
      });
    });
    expect(problems.join('\n')).toMatch(
      /names NOT_A_DIAGNOSTIC, which is not a runtime diagnostic code/,
    );
  });
});
