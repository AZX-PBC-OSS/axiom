import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BUSINESS_PROCESS_DIRECTORY, fixtureStructureProblems } from '../tools/corpus-fixtures.js';
import {
  checkCorpusManifest,
  corpusProblems,
  EXPECTED_PYTHON_VECTOR_COUNT,
  MANIFEST_PATH,
  vectorFiles,
} from '../tools/corpus-manifest.js';
import { corpusVocabularyProblems, METASCHEMA_PATH } from '../tools/corpus-vocabulary.js';

/**
 * The corpus is what this repository claims: which vector is golden and whose hash it is, which
 * clause it witnesses and the one change that flips it, which closed-vocabulary member a fixture
 * proves, and which files a fixture carries at all. Each case below plants a defect a reviewer
 * would otherwise have to notice by reading a thousand lines of JSON.
 *
 * The registry and vocabulary cases run against a copy of the committed `spec/`, so they see the
 * real vectors and documents; the fixture-structure cases write a synthetic tree holding only the
 * directory a case names, so each refusal is decided by that one defect.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');

/**
 * A hang guard for the corpus copy and check, never a latency budget.
 *
 * Most cases call `checkCorpusManifest`, which walks the whole `spec/` tree and reads every
 * vector and its artifact: O(corpus) per case. The value is far above any observed run so a
 * loaded machine fails on a real hang instead of on build load. Stated per file, where the walk
 * lives, so the global default stays a real finding for an ordinary unit test.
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

/**
 * Runs the whole corpus gate over the scratch tree with one `spec/` file changed.
 *
 * The tree is a copy of the committed `spec/`, so a case plants a defect in the document a
 * vocabulary or fixture check reads and every other check still sees the real corpus.
 */
async function withSpecFile(
  relative: string,
  change: (text: string) => string,
): Promise<readonly string[]> {
  const file = path.join(scratch, relative);
  const original = await readFile(file, 'utf8');
  await writeFile(file, change(original), 'utf8');
  try {
    return await corpusProblems(scratch);
  } finally {
    await writeFile(file, original, 'utf8');
  }
}

/** The corpus-relative paths of the vectors whose pinned report resolved a host table. */
async function lookupVectorPaths(): Promise<readonly string[]> {
  const found: string[] = [];
  for (const relative of await vectorFiles(scratch)) {
    const vector = JSON.parse(
      await readFile(path.join(scratch, 'spec/corpus', relative), 'utf8'),
    ) as { expectedReport?: { lookups?: unknown[] } };
    if ((vector.expectedReport?.lookups ?? []).length > 0) found.push(relative);
  }
  return found;
}

/** Every runtime diagnostic code the committed vectors record. */
async function recordedDiagnosticCodes(): Promise<ReadonlySet<string>> {
  const recorded = new Set<string>();
  for (const relative of await vectorFiles(scratch)) {
    const vector = JSON.parse(
      await readFile(path.join(scratch, 'spec/corpus', relative), 'utf8'),
    ) as { expectedReport?: { diagnostics?: { code?: string }[] } };
    for (const diagnostic of vector.expectedReport?.diagnostics ?? []) {
      if (typeof diagnostic.code === 'string') recorded.add(diagnostic.code);
    }
  }
  return recorded;
}

/** A `fixture.json` pin declaring `datasets`. */
function fixturePin(datasets: readonly Readonly<Record<string, string>>[]): string {
  return `${JSON.stringify({ name: 'row-totals', datasets }, null, 2)}\n`;
}

/** The four files a fixture carries, with `overrides` replacing or removing one. */
function fixtureFiles(
  overrides: Readonly<Record<string, string | undefined>> = {},
): Record<string, string> {
  const files: Record<string, string> = {
    'schema.json': '{}\n',
    'artifact.json': '{}\n',
    'fixture.json': fixturePin([]),
    'vector.json': '{}\n',
  };
  for (const [name, text] of Object.entries(overrides)) {
    if (text === undefined) delete files[name];
    else files[name] = text;
  }
  return files;
}

/**
 * Every problem a synthetic business-process tree states.
 *
 * A case writes only the fixture directories it names, so each refusal is decided by the one
 * defect the case plants rather than by whatever the committed corpus happens to contain.
 */
async function fixtureProblems(
  fixtures: Readonly<Record<string, Readonly<Record<string, string>>>>,
): Promise<readonly string[]> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-corpus-fixtures-'));
  try {
    for (const [name, files] of Object.entries(fixtures)) {
      const directory = path.join(root, BUSINESS_PROCESS_DIRECTORY, name);
      await mkdir(directory, { recursive: true });
      for (const [file, text] of Object.entries(files)) {
        await writeFile(path.join(directory, file), text, 'utf8');
      }
    }
    return await fixtureStructureProblems(root);
  } finally {
    await rm(root, { recursive: true, force: true });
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

  it('refuses a report that resolved a host table under a provenance the oracle could derive', async () => {
    // The oracle models no store, so a table-backed report cannot be derived: only a `hand`
    // derivation, which replays the committed body, is a claim about these bytes.
    const lookupPaths = await lookupVectorPaths();
    expect(lookupPaths.length).toBeGreaterThan(0);
    const [relative] = lookupPaths;
    if (relative === undefined) throw new Error('no committed vector resolves a host table');
    const problems = await withManifest((value) => {
      const entry = value.vectors.find((candidate) => candidate.path === relative);
      if (entry === undefined) throw new Error(`${relative} is not registered`);
      entry.hashSource = 'illustrative';
      delete entry.derivation;
    });
    expect(problems.join('\n')).toMatch(
      /its report resolved a host table, so its hashSource must be 'hand'/,
    );
  });

  it.each([null, '{"reportId":"replayed"}'])(
    'refuses a %s derivation on an entry that claims another provenance',
    async (derivation) => {
      const problems = await withManifest((value) => {
        const entry = value.vectors.find((candidate) => candidate.hashSource === 'python');
        if (entry === undefined) throw new Error('the manifest lists no python vector');
        Object.assign(entry, { derivation });
      });
      expect(problems.join('\n')).toMatch(
        /hashSource is 'python' but the entry carries a `hand` derivation/,
      );
    },
  );

  it('refuses a runtime diagnostic code no vector records and no entry excuses', async () => {
    // A code a report never carries is legitimate only when an `uncovered` entry names it as the
    // corpus's stand-in; one that is merely never exercised would leave the oracle unheld.
    const recorded = await recordedDiagnosticCodes();
    const onlyExcused = (await manifest()).uncovered
      .flatMap((entry) => entry.diagnostics)
      .find((code) => !recorded.has(code));
    if (onlyExcused === undefined) {
      throw new Error('every excused diagnostic code is also recorded by a vector');
    }
    const problems = await withManifest((value) => {
      for (const entry of value.uncovered) {
        entry.diagnostics = entry.diagnostics.filter((code) => code !== onlyExcused);
      }
    });
    expect(problems.join('\n')).toMatch(
      new RegExp(
        `runtime diagnostic code ${onlyExcused} is recorded by no vector and named by no uncovered entry`,
      ),
    );
  });
});

describe('the closed vocabularies', () => {
  it('witnesses every member of every vocabulary in the committed corpus', async () => {
    expect(await corpusVocabularyProblems(scratch)).toEqual([]);
  });

  it('refuses an empty declared vocabulary instead of passing vacuously', async () => {
    const problems = await withSpecFile(METASCHEMA_PATH, (text) => {
      const metaschema = JSON.parse(text) as {
        $defs: { field: { properties: { control: { enum: unknown[] } } } };
      };
      metaschema.$defs.field.properties.control.enum = [];
      return `${JSON.stringify(metaschema, null, 2)}\n`;
    });
    expect(problems.join('\n')).toMatch(/control closed vocabulary is empty/);
  });

  it('refuses a control the metaschema names and no committed fixture exercises', async () => {
    // A planted member keeps the case independent of which controls the committed fixtures use.
    // All five families share the refusal this proves, and the case above holds every one of them
    // satisfied over the real corpus.
    const problems = await withSpecFile(METASCHEMA_PATH, (text) => {
      const metaschema = JSON.parse(text) as {
        $defs: { field: { properties: { control: { enum: string[] } } } };
      };
      metaschema.$defs.field.properties.control.enum.push('control_without_witness');
      return `${JSON.stringify(metaschema, null, 2)}\n`;
    });
    expect(problems.join('\n')).toMatch(
      /control `control_without_witness` is in the closed vocabulary and no committed fixture under spec\/corpus witnesses it/,
    );
  });
});

describe('the business-process fixtures', () => {
  it('carries every required file, with a dataset exactly where a pin declares one', async () => {
    expect(await fixtureStructureProblems(repoRoot)).toEqual([]);
  });

  it('refuses a fixture directory missing a required file', async () => {
    const problems = await fixtureProblems({
      'row-totals': fixtureFiles({ 'artifact.json': undefined }),
    });
    expect(problems.join('\n')).toMatch(/business-process\/row-totals: missing artifact\.json/);
  });

  it('refuses a pin that declares datasets and carries no compiled dataset', async () => {
    const problems = await fixtureProblems({
      'row-totals': fixtureFiles({ 'fixture.json': fixturePin([{ file: 'data.csv' }]) }),
    });
    expect(problems.join('\n')).toMatch(
      /declares datasets but the directory carries no dataset\.json/,
    );
  });

  it('refuses a compiled dataset the pin does not declare', async () => {
    const problems = await fixtureProblems({
      'row-totals': fixtureFiles({ 'dataset.json': '{}\n' }),
    });
    expect(problems.join('\n')).toMatch(
      /carries dataset\.json but fixture\.json declares no datasets/,
    );
  });

  it('refuses a pin that states no datasets list', async () => {
    const problems = await fixtureProblems({
      'row-totals': fixtureFiles({ 'fixture.json': '{"name":"row-totals"}\n' }),
    });
    expect(problems.join('\n')).toMatch(/fixture\.json: expected a `datasets` list/);
  });

  it('refuses a directory named for a consumer rather than a shape', async () => {
    const problems = await fixtureProblems({ Acme_Quote: fixtureFiles() });
    expect(problems.join('\n')).toMatch(
      /business-process\/Acme_Quote: the directory name is not a lower-case kebab phrase/,
    );
  });
});
