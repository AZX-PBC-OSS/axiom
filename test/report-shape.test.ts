import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { evaluate, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import {
  checkReportShape,
  projectReportShape,
  readCorpusFixture,
  readReportShape,
  REPORT_METASCHEMA_PATH,
  REPORT_SHAPE_PATH,
  renderReportShape,
} from '../tools/corpus-manifest.js';

/**
 * A hang guard for the report-shape tool child, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 60_000 });

/**
 * One shape, stated once, asserted by both languages.
 *
 * The shape is a projection of the report contract, never a second authored list, so a member
 * added, renamed or reordered in the metaschema fails here instead of silently invalidating
 * every committed `expectedReport`. The TypeScript assembler and the Python oracle are then
 * both held to the same member order, which is the only way a planted reorder can fail loudly
 * on both sides rather than in whichever language the reviewer happened to run.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');
const PRIMED_VECTOR = 'sections/vector.json';
const PLAIN_VECTOR = 'walking-skeleton/basic.vector.json';

let scratch: string;

beforeAll(async () => {
  scratch = await mkdtemp(path.join(tmpdir(), 'axiom-report-shape-'));
  await cp(path.join(repoRoot, 'spec'), path.join(scratch, 'spec'), { recursive: true });
});

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** The members a report actually states, in the order the assembler states them. */
function statedMembers(report: object): readonly string[] {
  return Object.keys(report);
}

describe('the report shape', () => {
  it('is the projection of the report contract, not a second list', async () => {
    const metaschema = parseRestrictedJson(
      await readFile(path.join(repoRoot, REPORT_METASCHEMA_PATH), 'utf8'),
    );
    const committed = await readFile(path.join(repoRoot, REPORT_SHAPE_PATH), 'utf8');
    expect(committed).toBe(renderReportShape(projectReportShape(metaschema)));
    expect(await checkReportShape(repoRoot)).toEqual([]);
  });

  it('names every required member of the contract and no other', async () => {
    const metaschema = parseRestrictedJson(
      await readFile(path.join(repoRoot, REPORT_METASCHEMA_PATH), 'utf8'),
    );
    const shape = await readReportShape(repoRoot);
    if (typeof metaschema !== 'object' || metaschema === null || Array.isArray(metaschema)) {
      throw new Error('the report contract is not an object');
    }
    const required = (metaschema as { readonly required: readonly string[] }).required;
    expect([...shape.required].sort()).toEqual([...required].sort());
    for (const member of shape.required) expect(shape.members).toContain(member);
    expect(shape.members.at(-1)).toBe('reportHash');
  });

  it('is the order the TypeScript assembler states, for a report with keyed sections', async () => {
    const fixture = await readCorpusFixture(repoRoot, PRIMED_VECTOR);
    const report = evaluate(fixture.artifact, fixture.input, fixture.env);
    const shape = await readReportShape(repoRoot);
    expect(statedMembers(report)).toEqual(shape.members.filter((member) => member in report));
    // The keyed sections really are present here, so the order above is not vacuous.
    expect(report.gates === undefined ? [] : Object.keys(report.gates)).toEqual([
      'r_gate_primary',
      'r_gate_secondary',
    ]);
    expect(report.primaryGateId).toBe('r_gate_primary');
  });

  it('is the order the TypeScript assembler states, for a report without keyed sections', async () => {
    const fixture = await readCorpusFixture(repoRoot, PLAIN_VECTOR);
    const report = evaluate(fixture.artifact, fixture.input, fixture.env);
    const shape = await readReportShape(repoRoot);
    expect(statedMembers(report)).toEqual(shape.members.filter((member) => member in report));
    expect(report.gates).toBeUndefined();
    expect(report.screens).toBeUndefined();
  });

  it('fails both languages on a planted reorder', async () => {
    const shape = JSON.parse(await readFile(path.join(scratch, REPORT_SHAPE_PATH), 'utf8')) as {
      members: string[];
    };
    const target = shape.members.indexOf('diagnostics');
    if (target < 1) throw new Error('the shape does not state diagnostics');
    const [moved] = shape.members.splice(target, 1);
    if (moved === undefined) throw new Error('the shape does not state diagnostics');
    shape.members.splice(0, 0, moved);
    await writeFile(
      path.join(scratch, REPORT_SHAPE_PATH),
      `${JSON.stringify(shape, null, 2)}\n`,
      'utf8',
    );

    expect((await checkReportShape(scratch)).join('\n')).toMatch(
      /differs from the projection of spec\/metaschema\/report\.v1\.json/,
    );

    const run = spawnSync(
      'python3',
      [path.join(scratch, 'spec/corpus/tools/compute_golden_hash.py')],
      { encoding: 'utf8' },
    );
    if (run.error !== undefined) throw run.error;
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/are not the declared shape/);
  });
});
