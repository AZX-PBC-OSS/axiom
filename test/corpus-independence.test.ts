import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { canonicalizeRestricted, evaluate, toEvaluationInput } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The oracle's independence is what makes an agreement evidence.
 *
 * If the script imported anything from `packages/` it would be checking the engine against
 * itself; if it needed `node_modules` it would share the engine's dependencies. Both are
 * asserted directly, and then the script is run from a copy of `spec/` alone — a tree with no
 * packages, no dependencies and no build output — and required to reproduce every hash.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');
const oraclePath = path.join(repoRoot, 'spec/corpus/tools/compute_golden_hash.py');
const SKELETON = 'spec/corpus/walking-skeleton';

/**
 * A hang guard for the corpus copy and the Python oracle, never a latency budget.
 *
 * Each case copies the whole `spec/` tree and then starts `python3` over it: O(corpus) per case,
 * which is the work that slows down with pool load. `spawnSync` blocks the worker's event loop,
 * so the child carries the same guard as the case; a test timeout alone cannot interrupt it.
 */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS });

/**
 * The scratch artifacts measure behaviour, so the release stamp is omitted exactly as the fixture
 * builder omits it; the independent oracle then hashes the same version-independent bytes.
 */
const VERSION_INDEPENDENT = { producerVersion: null } as const;

/** One oracle run, from a copy of `spec/` the caller is free to edit. */
interface OracleOutcome {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

async function runOracleInCopy(prepare: (tree: string) => Promise<void>): Promise<OracleOutcome> {
  const scratch = await mkdtemp(path.join(tmpdir(), 'axiom-corpus-boundary-'));
  try {
    await cp(path.join(repoRoot, 'spec'), path.join(scratch, 'spec'), { recursive: true });
    await prepare(scratch);
    const run = spawnSync(
      'python3',
      [path.join(scratch, 'spec/corpus/tools/compute_golden_hash.py')],
      { encoding: 'utf8', cwd: scratch, timeout: HANG_GUARD_MS },
    );
    if (run.error !== undefined) throw run.error;
    return { status: run.status, stdout: run.stdout, stderr: run.stderr };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function readJson(file: string): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new Error(`${file} is not a JSON object`);
  return parsed as Record<string, unknown>;
}

interface ManifestFile {
  vectors: Record<string, unknown>[];
}

/** How many registered vectors the oracle does not derive, and so does not count as golden. */
function nonPythonVectors(vectors: readonly Record<string, unknown>[]): number {
  return vectors.filter((entry) => entry['hashSource'] !== 'python').length;
}

/** The whole Python standard library the script may reach. */
const STANDARD_LIBRARY = new Set([
  '__future__',
  'decimal',
  'fractions',
  'hashlib',
  'json',
  'pathlib',
  're',
  'sys',
]);

describe('the independent oracle', () => {
  it('imports the Python standard library and nothing else', async () => {
    const source = await readFile(oraclePath, 'utf8');
    const imported = new Set<string>();
    for (const match of source.matchAll(/^(?:from|import)\s+([A-Za-z_][\w.]*)/gm)) {
      imported.add(match[1] ?? '');
    }
    expect([...imported].sort()).toEqual(
      [...imported].filter((name) => STANDARD_LIBRARY.has(name)).sort(),
    );
    expect(imported.size).toBeGreaterThan(0);
  });

  it('reaches no TypeScript source, generated module or compiled artifact', async () => {
    const source = await readFile(oraclePath, 'utf8');
    expect(source).not.toContain('packages/');
    expect(source).not.toContain('node_modules');
    // Prose may name the engine the oracle refuses to run; an import may not reach it.
    expect(source).not.toMatch(/^(?:from|import)\s+@/m);
  });

  it('replays a hand derivation and keeps it out of the golden claim', async () => {
    // A `hand` hash is admissible only when its derivation is executable text the standard
    // library can replay; the vector is still excluded from the count, because a hash nobody
    // independently derived is not evidence about the engine.
    const scratch = await mkdtemp(path.join(tmpdir(), 'axiom-corpus-provenance-'));
    try {
      await cp(path.join(repoRoot, 'spec'), path.join(scratch, 'spec'), { recursive: true });
      const manifestPath = path.join(scratch, 'spec/corpus/manifest.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
        vectors: { vectorId: string; path: string; hashSource: string; derivation?: string }[];
      };
      const entry = manifest.vectors[0];
      if (entry === undefined) throw new Error('the manifest lists no vector');
      const vectorPath = path.join(scratch, 'spec/corpus', entry.path);
      const vector = JSON.parse(await readFile(vectorPath, 'utf8')) as {
        expectedReport: Record<string, unknown>;
      };
      const body: Record<string, unknown> = { ...vector.expectedReport };
      delete body['reportHash'];
      entry.hashSource = 'hand';
      entry.derivation = canonicalizeRestricted(body);
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

      const run = spawnSync(
        'python3',
        [path.join(scratch, 'spec/corpus/tools/compute_golden_hash.py')],
        { encoding: 'utf8', cwd: scratch, timeout: HANG_GUARD_MS },
      );
      if (run.error !== undefined) throw run.error;
      expect(run.stderr).toBe('');
      expect(run.status, run.stderr).toBe(0);
      // The count the oracle prints is the corpus's own: the planted derivation is one more
      // vector it replays rather than derives, beside every one the manifest already records.
      expect(run.stdout).toContain(
        `${String(nonPythonVectors(manifest.vectors))} recorded with another provenance and excluded`,
      );

      // A derivation that is not the committed body is refused rather than trusted.
      const dropped: Record<string, unknown> = { ...body };
      delete dropped['lookups'];
      entry.derivation = canonicalizeRestricted(dropped);
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
      const refused = spawnSync(
        'python3',
        [path.join(scratch, 'spec/corpus/tools/compute_golden_hash.py')],
        { encoding: 'utf8', cwd: scratch, timeout: HANG_GUARD_MS },
      );
      if (refused.error !== undefined) throw refused.error;
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toMatch(/the hand derivation is not the committed report body/);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }, 60_000);

  it('refuses a manifest entry whose path leaves the corpus', async () => {
    // The oracle's declared inputs are the documents under `spec/`. A manifest entry that
    // climbs out of the corpus would let it certify a report captured anywhere on disk —
    // including a compiled artifact under `packages/` — while printing "verified
    // independently".
    const outcome = await runOracleInCopy(async (tree) => {
      const captured = await readJson(path.join(tree, SKELETON, 'basic.vector.json'));
      await mkdir(path.join(tree, 'captured'), { recursive: true });
      await cp(
        path.join(tree, SKELETON, 'basic.schema.json'),
        path.join(tree, 'captured/schema.json'),
      );
      await writeFile(
        path.join(tree, 'captured/vector.json'),
        JSON.stringify({ ...captured, vectorId: 'captured.basic', schema: 'schema.json' }),
        'utf8',
      );
      const manifestPath = path.join(tree, 'spec/corpus/manifest.json');
      const manifest = (await readJson(manifestPath)) as unknown as ManifestFile;
      manifest.vectors.push({
        vectorId: 'captured.basic',
        path: '../../captured/vector.json',
        hashSource: 'python',
        clauses: ['EXPR-5.1.7'],
        witness: { kind: 'value', fieldId: 'f_measure_b', value: '5' },
      });
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    });
    expect(outcome.status, outcome.stdout).not.toBe(0);
    expect(outcome.stderr).toMatch(/outside the corpus/);
  }, 60_000);

  it('refuses a vector whose artifact resolves outside the corpus', async () => {
    // The other half of the same boundary: the entry is inside the corpus, but the vector
    // names its artifact through `..`, so the oracle would read and hash a module the
    // engine produced under `packages/`.
    const outcome = await runOracleInCopy(async (tree) => {
      await mkdir(path.join(tree, 'packages/runtime/dist'), { recursive: true });
      await cp(
        path.join(tree, SKELETON, 'basic.schema.json'),
        path.join(tree, 'packages/runtime/dist/artifact.json'),
      );
      const captured = await readJson(path.join(tree, SKELETON, 'basic.vector.json'));
      await writeFile(
        path.join(tree, SKELETON, 'leaked.vector.json'),
        JSON.stringify({
          ...captured,
          vectorId: 'leaked.basic',
          schema: '../../../packages/runtime/dist/artifact.json',
        }),
        'utf8',
      );
      const manifestPath = path.join(tree, 'spec/corpus/manifest.json');
      const manifest = (await readJson(manifestPath)) as unknown as ManifestFile;
      manifest.vectors.push({
        vectorId: 'leaked.basic',
        path: 'walking-skeleton/leaked.vector.json',
        hashSource: 'python',
        clauses: ['EXPR-5.1.7'],
        witness: { kind: 'value', fieldId: 'f_measure_b', value: '5' },
      });
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    });
    expect(outcome.status, outcome.stdout).not.toBe(0);
    expect(outcome.stderr).toMatch(/outside the corpus/);
  }, 60_000);

  it('names a vector the manifest registers but the tree no longer holds', async () => {
    // Deleting a fixture has to fail loudly and name it, or the claim would silently
    // shrink to the vectors that survived.
    const outcome = await runOracleInCopy(async (tree) => {
      await rm(path.join(tree, 'spec/corpus/expr/expr.trim'), { recursive: true, force: true });
    });
    expect(outcome.status, outcome.stdout).not.toBe(0);
    expect(outcome.stderr).toContain(
      'expr/expr.trim/vector.json is listed in manifest.json but is not in the tree',
    );
  }, 60_000);

  it('names a corpus vector the manifest does not register', async () => {
    const outcome = await runOracleInCopy(async (tree) => {
      await cp(
        path.join(tree, SKELETON, 'basic.vector.json'),
        path.join(tree, SKELETON, 'extra.vector.json'),
      );
    });
    expect(outcome.status, outcome.stdout).not.toBe(0);
    expect(outcome.stderr).toContain(
      'walking-skeleton/extra.vector.json is a corpus vector that manifest.json does not list',
    );
  }, 60_000);

  it('keeps an illustrative hash out of the golden claim', async () => {
    // `hashSource` is the single authority for what counts as golden: a report the oracle does
    // not derive is admissible as a labelled fixture, but the count the claim rests on must
    // not grow because of it.
    const outcome = await runOracleInCopy(async (tree) => {
      const manifestPath = path.join(tree, 'spec/corpus/manifest.json');
      const manifest = (await readJson(manifestPath)) as unknown as ManifestFile;
      const entry = manifest.vectors[0];
      if (entry === undefined) throw new Error('the manifest lists no vector');
      entry['hashSource'] = 'illustrative';
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    });
    const manifest = (await readJson(
      path.join(repoRoot, 'spec/corpus/manifest.json'),
    )) as unknown as ManifestFile;
    const total = manifest.vectors.length;
    const recorded = nonPythonVectors(manifest.vectors) + 1;
    expect(outcome.status, outcome.stderr).toBe(0);
    expect(outcome.stdout).toContain(
      `${String(total - recorded)} of ${String(total)} manifest vectors verified independently; ${String(recorded)} recorded with another provenance`,
    );
  }, 60_000);

  it('refuses a manifest that registers one vector twice', async () => {
    // The verified count is the claim: the same path listed twice would report one vector's
    // evidence as two, which is how a corpus of 99 could read as 100.
    const outcome = await runOracleInCopy(async (tree) => {
      const manifestPath = path.join(tree, 'spec/corpus/manifest.json');
      const manifest = (await readJson(manifestPath)) as unknown as ManifestFile;
      const first = manifest.vectors[0];
      if (first === undefined) throw new Error('the manifest lists no vector');
      manifest.vectors.push({ ...first });
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    });
    expect(outcome.status, outcome.stdout).not.toBe(0);
    expect(outcome.stderr).toMatch(/is registered in manifest\.json twice/);
  }, 60_000);

  it('refuses a committed report whose members leave the declared order', async () => {
    const outcome = await runOracleInCopy(async (tree) => {
      const vectorPath = path.join(tree, SKELETON, 'basic.vector.json');
      const vector = await readJson(vectorPath);
      const report = vector['expectedReport'];
      if (typeof report !== 'object' || report === null || Array.isArray(report)) {
        throw new Error('the vector carries no report object');
      }
      const entries = Object.entries(report);
      const diagnostic = entries.find(([member]) => member === 'diagnostics');
      if (diagnostic === undefined) throw new Error('the report carries no diagnostics member');
      // Canonical comparison ignores member order by design. The shape assertion is therefore
      // the only thing that notices a committed report no longer stating the contract's order.
      vector['expectedReport'] = Object.fromEntries([
        diagnostic,
        ...entries.filter(([member]) => member !== 'diagnostics'),
      ]);
      await writeFile(vectorPath, JSON.stringify(vector), 'utf8');
    });
    expect(outcome.status, outcome.stdout).not.toBe(0);
    expect(outcome.stderr).toMatch(/are not the declared shape/);
  }, 60_000);

  it('keeps UNKNOWN ahead of DEFERRED and lifts a null membership operand', async () => {
    const outcome = await runOracleInCopy(async (tree) => {
      const directory = path.join(tree, 'spec/corpus/expr/expr.in.list');
      const rules = [
        ['r_arithmetic', 'f_other + f_absent > 5'],
        ['r_compare', 'f_other == f_absent'],
        ['r_deferred_membership', 'f_other in [f_absent]'],
        ['r_null_membership', 'f_null in [1, 2]'],
        ['r_short_circuit_membership', '1 in [1, f_late]'],
        ['r_unknown_membership', 'f_denied in [1, 2]'],
      ] as const;
      const source = {
        schemaId: 'expr_oracle_operand_precedence',
        schemaVersion: 1,
        exprVersion: 1,
        fields: ['f_absent', 'f_other', 'f_null', 'f_denied', 'f_late'].map((fieldId) => ({
          fieldId,
          primitive: 'integer',
          control: 'integer',
        })),
        rules: rules.map(([ruleId, expr]) => ({
          ruleId,
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr,
        })),
        messages: { 'm.check': { en: 'Check.' } },
      };
      const compiled = compile(JSON.stringify(source), VERSION_INDEPENDENT);
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      const input = {
        values: { f_other: 1, f_null: null, f_denied: 1, f_late: 1 },
        redacted: [{ fieldId: 'f_other' }],
        access: [
          { fieldId: 'f_denied', access: 'masked' },
          { fieldId: 'f_late', access: 'masked' },
        ],
      };
      // This sandbox expectation is a differential check, not a committed golden: the four
      // outcomes are the normative UNKNOWN answers, and the oracle must derive them independently.
      const expectedReport = evaluate(compiled.schema, toEvaluationInput(input), {});
      expect(expectedReport.rules.map((rule) => [rule.ruleId, rule.status])).toEqual([
        ['r_arithmetic', 'UNKNOWN'],
        ['r_compare', 'UNKNOWN'],
        ['r_deferred_membership', 'UNKNOWN'],
        ['r_null_membership', 'UNKNOWN'],
        ['r_short_circuit_membership', 'PASS'],
        ['r_unknown_membership', 'UNKNOWN'],
      ]);
      expect(expectedReport.diagnostics.map((diagnostic) => diagnostic.fieldId)).toEqual([
        'f_denied',
      ]);
      expect(expectedReport.access.map((entry) => entry.fieldId)).not.toContain('f_late');
      await writeFile(
        path.join(directory, 'artifact.json'),
        `${JSON.stringify(compiled.schema, null, 2)}\n`,
        'utf8',
      );
      await writeFile(
        path.join(directory, 'vector.json'),
        JSON.stringify({
          vectorId: 'expr.in.list',
          schema: 'artifact.json',
          input,
          env: {},
          expectedReport,
        }),
        'utf8',
      );
    });
    expect(outcome.status, outcome.stderr).toBe(0);
  }, 60_000);

  it('reads presence metadata without turning an access refusal into absence', async () => {
    const outcome = await runOracleInCopy(async (tree) => {
      const directory = path.join(tree, 'spec/corpus/expr/expr.in.list');
      const cases = [
        ['r_masked', 'f_masked'],
        ['r_hidden', 'f_hidden'],
        ['r_write_only', 'f_write_only'],
        ['r_redacted', 'f_redacted'],
        ['r_absent', 'f_absent'],
        ['r_null', 'f_null'],
      ] as const;
      const source = {
        schemaId: 'expr_oracle_presence_metadata',
        schemaVersion: 1,
        exprVersion: 1,
        fields: cases.map(([, fieldId]) => ({
          fieldId,
          primitive: 'string',
          control: 'text',
        })),
        rules: cases.map(([ruleId, fieldId]) => ({
          ruleId,
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr: `present(${fieldId})`,
        })),
        messages: { 'm.check': { en: 'Check.' } },
      };
      const compiled = compile(JSON.stringify(source), VERSION_INDEPENDENT);
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      const input = {
        values: {
          f_masked: 'masked',
          f_hidden: 'hidden',
          f_write_only: 'write-only',
          f_redacted: 'redacted',
          f_null: null,
        },
        access: [
          { fieldId: 'f_masked', access: 'masked' },
          { fieldId: 'f_hidden', access: 'hidden' },
          { fieldId: 'f_write_only', access: 'write_only' },
        ],
        redacted: [{ fieldId: 'f_redacted' }],
      };
      // ACCESS-3.1.1: access denies the value, not the fact that the record holds one.
      // Redaction, genuine absence and null confirm no present value (EXPR-9.1.4).
      const expectedReport = evaluate(compiled.schema, toEvaluationInput(input), {});
      expect(expectedReport.rules.map((rule) => [rule.ruleId, rule.status])).toEqual([
        ['r_absent', 'FAIL'],
        ['r_hidden', 'PASS'],
        ['r_masked', 'PASS'],
        ['r_null', 'FAIL'],
        ['r_redacted', 'FAIL'],
        ['r_write_only', 'PASS'],
      ]);
      await writeFile(
        path.join(directory, 'artifact.json'),
        `${JSON.stringify(compiled.schema, null, 2)}\n`,
        'utf8',
      );
      await writeFile(
        path.join(directory, 'vector.json'),
        JSON.stringify({
          vectorId: 'expr.in.list',
          schema: 'artifact.json',
          input,
          env: {},
          expectedReport,
        }),
        'utf8',
      );
    });
    expect(outcome.status, outcome.stderr).toBe(0);
  }, 60_000);

  it('reads presence through a computed record’s addressed member', async () => {
    const outcome = await runOracleInCopy(async (tree) => {
      const directory = path.join(tree, 'spec/corpus/expr/expr.in.list');
      const artifact = {
        schemaId: 'expr_oracle_computed_presence',
        schemaVersion: 1,
        exprVersion: 1,
        context: {
          roots: [
            { path: 'source', primitive: 'record' },
            { path: 'member', primitive: 'string' },
          ],
        },
        fields: [
          {
            fieldId: 'f_record',
            primitive: 'record',
            fields: [
              { fieldId: 'f_absent', primitive: 'string', control: 'text' },
              { fieldId: 'f_present', primitive: 'string', control: 'text' },
            ],
          },
          {
            fieldId: 'f_summary',
            primitive: 'record',
            fields: [{ fieldId: 'f_total', primitive: 'string', control: 'text' }],
          },
        ],
        rules: [
          {
            ruleId: 'r_compute',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_record',
            evaluateOn: 'client',
            expr: { kind: 'path', path: 'context.source' },
          },
          {
            ruleId: 'r_member',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_total',
            evaluateOn: 'client',
            expr: { kind: 'path', path: 'context.member' },
          },
          {
            ruleId: 'r_member_present',
            kind: 'validate',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.check',
            expr: {
              kind: 'call',
              op: 'present',
              args: [{ kind: 'path', path: 'f_summary.f_total' }],
            },
          },
          {
            ruleId: 'r_absent',
            kind: 'validate',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.check',
            expr: {
              kind: 'call',
              op: 'present',
              args: [{ kind: 'path', path: 'f_record.f_absent' }],
            },
          },
          {
            ruleId: 'r_present',
            kind: 'validate',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.check',
            expr: {
              kind: 'call',
              op: 'present',
              args: [{ kind: 'path', path: 'f_record.f_present' }],
            },
          },
        ],
      } satisfies CompiledSchema;
      const input = {
        // The computed record replaces the submitted one and omits the child. Presence must
        // follow that computed member, not the container's presence or the replaced child.
        values: {
          f_record: { f_absent: null, f_present: null },
          f_summary: { f_total: null },
        },
        context: { source: { f_present: 'computed' }, member: 'computed' },
        access: [
          { fieldId: 'f_absent', access: 'masked' },
          { fieldId: 'f_present', access: 'masked' },
          { fieldId: 'f_total', access: 'masked' },
        ],
      };
      const expectedReport = evaluate(artifact, toEvaluationInput(input), {});
      expect(expectedReport.rules.map((rule) => [rule.ruleId, rule.status])).toEqual([
        ['r_absent', 'FAIL'],
        ['r_compute', 'PASS'],
        ['r_member', 'PASS'],
        ['r_member_present', 'PASS'],
        ['r_present', 'PASS'],
      ]);
      // Presence is metadata, but the writer's value is report payload: the masked target
      // states its status without spelling the value it produced.
      expect(
        expectedReport.rules.find((rule) => rule.ruleId === 'r_member')?.value,
      ).toBeUndefined();
      await writeFile(
        path.join(directory, 'artifact.json'),
        `${JSON.stringify(artifact, null, 2)}\n`,
        'utf8',
      );
      await writeFile(
        path.join(directory, 'vector.json'),
        JSON.stringify({
          vectorId: 'expr.in.list',
          schema: 'artifact.json',
          input,
          env: {},
          expectedReport,
        }),
        'utf8',
      );
    });
    expect(outcome.status, outcome.stderr).toBe(0);
  }, 60_000);

  it('folds every branch kind out of the independent report status', async () => {
    const outcome = await runOracleInCopy(async (tree) => {
      const directory = path.join(tree, 'spec/corpus/expr/expr.in.list');
      const source = {
        schemaId: 'expr_oracle_branch_fold',
        schemaVersion: 1,
        exprVersion: 1,
        fields: ['f_visible', 'f_required', 'f_enabled'].map((fieldId) => ({
          fieldId,
          primitive: 'string',
          control: 'text',
        })),
        rules: [
          ...(['visible', 'required', 'enabled'] as const).map((kind) => ({
            ruleId: `r_${kind}`,
            kind,
            scope: 'field',
            fieldId: `f_${kind}`,
            severity: 'block',
            evaluateOn: 'client',
            expr: 'false',
          })),
          {
            ruleId: 'r_warn',
            kind: 'validate',
            scope: 'record',
            severity: 'warn',
            evaluateOn: 'client',
            messageKey: 'm.check',
            expr: 'false',
          },
          {
            ruleId: 'r_server',
            kind: 'validate',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'server',
            messageKey: 'm.check',
            expr: 'true',
          },
        ],
        messages: { 'm.check': { en: 'Check.' } },
      };
      const compiled = compile(JSON.stringify(source), VERSION_INDEPENDENT);
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      const input = { values: {} };
      const expectedReport = evaluate(compiled.schema, toEvaluationInput(input), {});
      // The three decided branches and the warn failure contribute nothing; only the server
      // handoff remains. Removing any branch kind from the Python fold changes this to FAIL.
      expect(expectedReport.status).toBe('DEFERRED');
      expect(expectedReport.rules.map((rule) => [rule.ruleId, rule.status])).toEqual([
        ['r_enabled', 'FAIL'],
        ['r_required', 'FAIL'],
        ['r_server', 'DEFERRED'],
        ['r_visible', 'FAIL'],
        ['r_warn', 'FAIL'],
      ]);
      await writeFile(
        path.join(directory, 'artifact.json'),
        `${JSON.stringify(compiled.schema, null, 2)}\n`,
        'utf8',
      );
      await writeFile(
        path.join(directory, 'vector.json'),
        JSON.stringify({
          vectorId: 'expr.in.list',
          schema: 'artifact.json',
          input,
          env: {},
          expectedReport,
        }),
        'utf8',
      );
    });
    expect(outcome.status, outcome.stderr).toBe(0);
  }, 60_000);

  it('defers server rules on an unrecognised tier without reading their inputs', async () => {
    const outcome = await runOracleInCopy(async (tree) => {
      const directory = path.join(tree, 'spec/corpus/expr/expr.in.list');
      const source = {
        schemaId: 'expr_oracle_unknown_tier',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text' }],
        primaryGateId: 'r_gate',
        rules: [
          {
            ruleId: 'r_gate',
            kind: 'gate',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.check',
            expr: 'true',
            gate: {
              hard: true,
              items: [
                {
                  itemId: 'i_server',
                  expr: 'rule_ok("r_server")',
                  messageKey: 'm.check',
                },
              ],
            },
          },
          {
            ruleId: 'r_server',
            kind: 'validate',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'server',
            messageKey: 'm.check',
            expr: 'f_secret == "x"',
          },
        ],
        messages: { 'm.check': { en: 'Check.' } },
      };
      const compiled = compile(JSON.stringify(source), VERSION_INDEPENDENT);
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      const input = {
        values: { f_secret: 'x' },
        access: [{ fieldId: 'f_secret', access: 'masked' }],
      };
      // Direct evaluation treats a tier this version does not know as a device. The server
      // expression must not run through either the gate's rule_ok or the ordinary rule pass.
      const env = { tier: 'device' as 'client' };
      const expectedReport = evaluate(compiled.schema, toEvaluationInput(input), env);
      expect(expectedReport.status).toBe('DEFERRED');
      expect(expectedReport.rules.map((rule) => [rule.ruleId, rule.status])).toEqual([
        ['r_gate', 'DEFERRED'],
        ['r_server', 'DEFERRED'],
      ]);
      expect(expectedReport.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
        'DEFERRED_SERVER_CHECK',
      ]);
      await writeFile(
        path.join(directory, 'artifact.json'),
        `${JSON.stringify(compiled.schema, null, 2)}\n`,
        'utf8',
      );
      await writeFile(
        path.join(directory, 'vector.json'),
        JSON.stringify({
          vectorId: 'expr.in.list',
          schema: 'artifact.json',
          input,
          env,
          expectedReport,
        }),
        'utf8',
      );
    });
    expect(outcome.status, outcome.stderr).toBe(0);
  }, 60_000);

  it('reproduces gate read-only policy and a screen refusal already read by another rule', async () => {
    const outcome = await runOracleInCopy(async (tree) => {
      const directory = path.join(tree, 'spec/corpus/expr/expr.in.list');
      const source = {
        schemaId: 'expr_oracle_read_denial',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text' }],
        primaryGateId: 'r_gate',
        primaryScreenId: 'r_screen',
        rules: [
          {
            ruleId: 'r_early',
            kind: 'validate',
            scope: 'record',
            severity: 'warn',
            evaluateOn: 'client',
            messageKey: 'm.check',
            expr: 'f_secret == "x"',
          },
          {
            ruleId: 'r_gate',
            kind: 'gate',
            scope: 'record',
            severity: 'warn',
            evaluateOn: 'client',
            messageKey: 'm.check',
            expr: 'true',
            gate: {
              hard: false,
              onReadOnlyError: 'warn',
              items: [
                {
                  itemId: 'i_secret',
                  expr: 'f_secret == "x"',
                  messageKey: 'm.check',
                },
              ],
            },
          },
          {
            ruleId: 'r_screen',
            kind: 'screen',
            scope: 'record',
            severity: 'warn',
            evaluateOn: 'client',
            messageKey: 'm.check',
            expr: 'f_secret == "x"',
          },
        ],
        messages: { 'm.check': { en: 'Check.' } },
      };
      const compiled = compile(JSON.stringify(source), VERSION_INDEPENDENT);
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      const input = {
        values: { f_secret: 'x' },
        access: [{ fieldId: 'f_secret', access: 'masked' }],
      };
      const expectedReport = evaluate(compiled.schema, toEvaluationInput(input), {});
      expect(expectedReport.rules.map((rule) => [rule.ruleId, rule.status])).toEqual([
        ['r_early', 'UNKNOWN'],
        ['r_gate', 'PASS'],
        ['r_screen', 'UNKNOWN'],
      ]);
      expect(expectedReport.screens?.['r_screen']?.reasons).toEqual([
        { code: 'ACCESS_DENIED', messageKey: 'runtime.access_denied' },
      ]);
      await writeFile(
        path.join(directory, 'artifact.json'),
        `${JSON.stringify(compiled.schema, null, 2)}\n`,
        'utf8',
      );
      await writeFile(
        path.join(directory, 'vector.json'),
        JSON.stringify({
          vectorId: 'expr.in.list',
          schema: 'artifact.json',
          input,
          env: {},
          expectedReport,
        }),
        'utf8',
      );
    });
    expect(outcome.status, outcome.stderr).toBe(0);
  }, 60_000);

  it('keeps integer and decimal domains across collection equality', async () => {
    const outcome = await runOracleInCopy(async (tree) => {
      const directory = path.join(tree, 'spec/corpus/expr/expr.in.list');
      const expressions = [
        ['r_contains', '1 in [decimal "1"]'],
        ['r_decimal_unique', 'is_unique([to_decimal(1), 1])'],
        ['r_membership', '1 in if(f_flag, [decimal "1"], [])'],
        ['r_record_unique', 'is_unique(f_rows, f_code)'],
        ['r_string_unique', 'is_unique([to_string(1), "1"])'],
        ['r_unique', 'is_unique([1, decimal "1"])'],
      ] as const;
      const source = {
        schemaId: 'expr_oracle_collection_numeric_domains',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_flag', primitive: 'boolean', control: 'switch' },
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_row' },
            fields: [
              { fieldId: 'f_row', primitive: 'string', control: 'text' },
              { fieldId: 'f_code', primitive: 'string', control: 'text' },
            ],
          },
        ],
        rules: expressions.map(([ruleId, expr]) => ({
          ruleId,
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.check',
          expr,
        })),
        messages: { 'm.check': { en: 'Check.' } },
      };
      const compiled = compile(JSON.stringify(source), VERSION_INDEPENDENT);
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      const input = {
        values: {
          f_flag: true,
          f_rows: [
            { f_row: 'r1', f_code: 'A' },
            { f_row: 'r2', f_code: 'A' },
          ],
        },
      };
      const expectedReport = evaluate(compiled.schema, toEvaluationInput(input), {});
      expect(expectedReport.rules.map((rule) => [rule.ruleId, rule.status])).toEqual([
        ['r_contains', 'PASS'],
        ['r_decimal_unique', 'FAIL'],
        ['r_membership', 'PASS'],
        ['r_record_unique', 'FAIL'],
        ['r_string_unique', 'FAIL'],
        ['r_unique', 'FAIL'],
      ]);
      await writeFile(
        path.join(directory, 'artifact.json'),
        `${JSON.stringify(compiled.schema, null, 2)}\n`,
        'utf8',
      );
      await writeFile(
        path.join(directory, 'vector.json'),
        JSON.stringify({
          vectorId: 'expr.in.list',
          schema: 'artifact.json',
          input,
          env: {},
          expectedReport,
        }),
        'utf8',
      );
    });
    expect(outcome.status, outcome.stderr).toBe(0);
  }, 60_000);

  it('fails a vector whose operation the oracle does not implement', async () => {
    // An `EngineError` is a refusal the specification requires; an unimplemented operation is
    // the oracle's own gap. The two must not fold together, or a mutation that deletes a
    // built-in would make the refusal vector that commits `ENGINE_ERROR` certify it.
    const outcome = await runOracleInCopy(async (tree) => {
      const script = path.join(tree, 'spec/corpus/tools/compute_golden_hash.py');
      const source = await readFile(script, 'utf8');
      const branch = '    if op in ("%", "//"):\n';
      if (!source.includes(branch)) throw new Error('the oracle has no floor-division branch');
      await writeFile(
        script,
        source.replace(
          branch,
          '    if op == "%":\n        raise NotImplemented("floor remainder is not implemented")\n' +
            branch,
        ),
        'utf8',
      );
    });
    expect(outcome.status, outcome.stdout).not.toBe(0);
    expect(outcome.stderr).toMatch(/the oracle cannot derive this vector/);
    expect(outcome.stderr).toContain('expr.floor-remainder.zero-divisor/vector.json');
    expect(outcome.stdout).not.toContain('expr.floor-remainder.zero-divisor reportHash');
  }, 60_000);

  it('reproduces every hash from a copy of the specification tree alone', async () => {
    const scratch = await mkdtemp(path.join(tmpdir(), 'axiom-corpus-independence-'));
    try {
      await cp(path.join(repoRoot, 'spec'), path.join(scratch, 'spec'), { recursive: true });
      const run = spawnSync(
        'python3',
        [path.join(scratch, 'spec/corpus/tools/compute_golden_hash.py')],
        { encoding: 'utf8', cwd: scratch, timeout: HANG_GUARD_MS },
      );
      if (run.error !== undefined) throw run.error;
      expect(run.stderr).toBe('');
      expect(run.status).toBe(0);
      // The count the oracle prints is the manifest's own `python` count: the claim and the
      // evidence cannot drift apart.
      const manifest = JSON.parse(
        await readFile(path.join(repoRoot, 'spec/corpus/manifest.json'), 'utf8'),
      ) as { vectors: { hashSource: string }[] };
      const total = manifest.vectors.length;
      const python = manifest.vectors.filter((entry) => entry.hashSource === 'python').length;
      expect(run.stdout).toContain(
        `${String(python)} of ${String(total)} manifest vectors verified independently`,
      );
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }, 60_000);
});
