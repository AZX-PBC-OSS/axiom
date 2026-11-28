import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ANSWER_LOCK_PATH,
  answerLockProblems,
  rebaselineAnswer,
  renderAnswerLock,
  sealAnswers,
} from '../tools/expr-lock.js';

/**
 * The seal that stops a semantic change being laundered as a corpus regeneration.
 *
 * The cases plant exactly the moves a maintainer might make — change a report, add a vector,
 * remove a vector — and assert the lock accepts the additive one and refuses the others. Two more
 * plant a report no artifact in the tree can produce, with bytes the vector also carries, so the
 * provenance guard is proved where byte equality is silent. Every case runs against a scratch
 * tree, so the real corpus is never the fixture.
 */

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

interface Fixture {
  readonly root: string;
  readonly writeManifest: (vectors: readonly { vectorId: string; path: string }[]) => Promise<void>;
  readonly writeVector: (
    relative: string,
    report: unknown,
    declaredRuleIds?: readonly string[],
  ) => Promise<void>;
}

async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-expr-lock-'));
  roots.push(root);
  await mkdir(path.join(root, 'spec/corpus'), { recursive: true });
  await mkdir(path.join(root, 'spec/release'), { recursive: true });
  return {
    root,
    writeManifest: async (vectors) => {
      await writeFile(
        path.join(root, 'spec/corpus/manifest.json'),
        `${JSON.stringify({ corpusId: 'test-corpus', vectors }, null, 2)}\n`,
        'utf8',
      );
    },
    writeVector: async (relative, report, declaredRuleIds = []) => {
      const file = path.join(root, 'spec/corpus', relative);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(
        file,
        `${JSON.stringify(
          {
            vectorId: path.basename(path.dirname(relative)),
            schema: 'artifact.json',
            expectedReport: report,
          },
          null,
          2,
        )}\n`,
        'utf8',
      );
      // The artifact beside the vector is what the vector's `schema` names; a report may only
      // state rules it declares.
      await writeFile(
        path.join(path.dirname(file), 'artifact.json'),
        `${JSON.stringify(
          {
            schemaVersion: 1,
            rules: declaredRuleIds.map((ruleId) => ({ ruleId, kind: 'validate' })),
          },
          null,
          2,
        )}\n`,
        'utf8',
      );
    },
  };
}

const ONE = { vectorId: 'expr.one', path: 'expr/expr.one/vector.json' };
const TWO = { vectorId: 'expr.two', path: 'expr/expr.two/vector.json' };

describe('the sealed Expr v1 answers', () => {
  it('seals every current answer and accepts the sealed tree', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    await tree.writeVector(ONE.path, { status: 'PASS', reportHash: 'a'.repeat(64) });
    const sealed = await sealAnswers(tree.root);
    expect(sealed.problems).toEqual([]);
    expect(sealed.message).toContain('1 v1 answers sealed');
    expect(await answerLockProblems(tree.root)).toEqual([]);
  });

  it('refuses a changed answer, naming the vector rather than the corpus', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    await tree.writeVector(ONE.path, { status: 'PASS', reportHash: 'a'.repeat(64) });
    expect((await sealAnswers(tree.root)).problems).toEqual([]);
    await tree.writeVector(ONE.path, { status: 'FAIL', reportHash: 'b'.repeat(64) });
    const problems = await answerLockProblems(tree.root);
    expect(problems).toEqual([
      'expr.one: the v1 answer differs from the sealed report in spec/release/expr-v1-answers.json; a released v1 answer may not change — publish exprVersion 2 instead',
    ]);
  });

  it('refuses a shipped vector the lock does not name, then accepts it once sealed', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    await tree.writeVector(ONE.path, { status: 'PASS' });
    expect((await sealAnswers(tree.root)).problems).toEqual([]);
    await tree.writeManifest([ONE, TWO]);
    await tree.writeVector(TWO.path, { status: 'FAIL' });
    // An addition is still a vector the seal must cover: an unsealed answer is one a later
    // edit can move without the gate noticing, which is exactly how five vectors escaped.
    expect(await answerLockProblems(tree.root)).toEqual([
      'expr.two: ships in spec/corpus/manifest.json but has no entry in spec/release/expr-v1-answers.json; run `pnpm expr-lock:seal` before the release',
    ]);
    const resealed = await sealAnswers(tree.root);
    expect(resealed.problems).toEqual([]);
    expect(resealed.message).toContain('2 v1 answers sealed (1 added)');
    expect(await answerLockProblems(tree.root)).toEqual([]);
  });

  it('refuses a removed vector: the lock is also the record of what evidence exists', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE, TWO]);
    await tree.writeVector(ONE.path, { status: 'PASS' });
    await tree.writeVector(TWO.path, { status: 'PASS' });
    expect((await sealAnswers(tree.root)).problems).toEqual([]);
    await tree.writeManifest([ONE]);
    expect(await answerLockProblems(tree.root)).toEqual([
      'expr.two: sealed in spec/release/expr-v1-answers.json but absent from the corpus; a sealed v1 answer may not be removed',
    ]);
  });

  it('refuses to reseal a changed answer and leaves the lock byte-identical', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    await tree.writeVector(ONE.path, { status: 'PASS' });
    expect((await sealAnswers(tree.root)).problems).toEqual([]);
    const before = await readFile(path.join(tree.root, ANSWER_LOCK_PATH), 'utf8');
    await tree.writeVector(ONE.path, { status: 'FAIL' });
    const resealed = await sealAnswers(tree.root);
    expect(resealed.problems).toEqual([
      'expr.one: refusing to reseal a changed v1 answer; publish exprVersion 2 instead',
    ]);
    expect(await readFile(path.join(tree.root, ANSWER_LOCK_PATH), 'utf8')).toBe(before);
  });

  it('refuses a sealed answer whose rule set its artifact never declares, though the bytes agree', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    // The draft answer and the vector carry the same bytes; only the artifact disagrees, because
    // it declares the `f_`-prefixed rule the compiler names.
    const draft = {
      status: 'FAIL',
      rules: [{ ruleId: 'r_landlord_name_required', status: 'FAIL' }],
    };
    await tree.writeVector(ONE.path, draft, ['r_f_landlord_name_required']);
    await writeFile(
      path.join(tree.root, ANSWER_LOCK_PATH),
      renderAnswerLock({
        corpusId: 'test-corpus',
        sealedAt: '0.0.1',
        answers: new Map([[ONE.vectorId, draft]]),
      }),
      'utf8',
    );
    expect(await answerLockProblems(tree.root)).toEqual([
      "expr.one: the sealed answer names `r_landlord_name_required`, which the artifact its vector names does not declare; a v1 answer may only come from that artifact's rule set",
    ]);
  });

  it('accepts a sealed answer whose every named rule its artifact declares', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    const answer = {
      status: 'PASS',
      rules: [
        { ruleId: 'r_name_required', status: 'PASS' },
        { ruleId: 'r_gate', status: 'PASS' },
      ],
    };
    await tree.writeVector(ONE.path, answer, ['r_gate', 'r_name_required', 'r_unused']);
    expect((await sealAnswers(tree.root)).problems).toEqual([]);
    expect(await answerLockProblems(tree.root)).toEqual([]);
  });

  it('renders answers in vectorId order, so a lock diff is reviewable', () => {
    const text = renderAnswerLock({
      corpusId: 'test-corpus',
      sealedAt: '0.0.1',
      answers: new Map([
        ['expr.b', { status: 'PASS' }],
        ['expr.a', { status: 'PASS' }],
      ]),
    });
    expect(text.indexOf('"expr.a"')).toBeLessThan(text.indexOf('"expr.b"'));
  });

  it('omits the rebaseline record until an answer is deliberately moved', () => {
    const text = renderAnswerLock({
      corpusId: 'test-corpus',
      sealedAt: '0.0.1',
      answers: new Map([['expr.a', { status: 'PASS' }]]),
      rebaselines: [],
    });
    expect(text).not.toContain('"rebaselines"');
  });

  it('moves one sealed answer, prints both hashes and records why', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    await tree.writeVector(ONE.path, { status: 'PASS', reportHash: 'a'.repeat(64) }, ['r_gate']);
    expect((await sealAnswers(tree.root)).problems).toEqual([]);
    await tree.writeVector(ONE.path, { status: 'FAIL', reportHash: 'b'.repeat(64) }, ['r_gate']);

    const moved = await rebaselineAnswer(
      tree.root,
      ONE.vectorId,
      'guarded bounds: an optional field no longer fails on absence',
    );
    expect(moved.problems).toEqual([]);
    expect(moved.message).toContain(`old reportHash: ${'a'.repeat(64)}`);
    expect(moved.message).toContain(`new reportHash: ${'b'.repeat(64)}`);
    expect(moved.message).toContain('guarded bounds');
    expect(await answerLockProblems(tree.root)).toEqual([]);

    const recorded = JSON.parse(await readFile(path.join(tree.root, ANSWER_LOCK_PATH), 'utf8')) as {
      rebaselines?: readonly unknown[];
    };
    expect(recorded.rebaselines).toEqual([
      {
        vectorId: ONE.vectorId,
        oldReportHash: 'a'.repeat(64),
        newReportHash: 'b'.repeat(64),
        reason: 'guarded bounds: an optional field no longer fails on absence',
      },
    ]);
  });

  it('keeps the rebaseline record when a later seal adds a vector', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    await tree.writeVector(ONE.path, { status: 'PASS', reportHash: 'a'.repeat(64) });
    expect((await sealAnswers(tree.root)).problems).toEqual([]);
    await tree.writeVector(ONE.path, { status: 'FAIL', reportHash: 'b'.repeat(64) });
    expect((await rebaselineAnswer(tree.root, ONE.vectorId, 'deliberate move')).problems).toEqual(
      [],
    );

    await tree.writeManifest([ONE, TWO]);
    await tree.writeVector(TWO.path, { status: 'PASS', reportHash: 'c'.repeat(64) });
    expect((await sealAnswers(tree.root)).problems).toEqual([]);

    const recorded = JSON.parse(await readFile(path.join(tree.root, ANSWER_LOCK_PATH), 'utf8')) as {
      rebaselines?: readonly unknown[];
    };
    expect(recorded.rebaselines).toHaveLength(1);
    expect(recorded.rebaselines).toContainEqual(
      expect.objectContaining({ vectorId: ONE.vectorId, reason: 'deliberate move' }),
    );
    expect(await answerLockProblems(tree.root)).toEqual([]);
  });

  it('refuses a rebaseline that has nothing to move', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    await tree.writeVector(ONE.path, { status: 'PASS', reportHash: 'a'.repeat(64) });
    expect((await sealAnswers(tree.root)).problems).toEqual([]);
    const refused = await rebaselineAnswer(tree.root, ONE.vectorId, 'no drift');
    expect(refused.problems).toEqual([
      'expr.one: the corpus answer still matches the seal; there is nothing to move',
    ]);
  });

  it('refuses a rebaseline with no reason, an unsealed vector, or an unknown vector', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    await tree.writeVector(ONE.path, { status: 'PASS', reportHash: 'a'.repeat(64) });
    expect((await sealAnswers(tree.root)).problems).toEqual([]);
    await tree.writeVector(ONE.path, { status: 'FAIL', reportHash: 'b'.repeat(64) });

    expect((await rebaselineAnswer(tree.root, ONE.vectorId, '   ')).problems).toContain(
      'a rebaseline needs a non-empty --reason: the record exists for the next reader',
    );
    expect((await rebaselineAnswer(tree.root, TWO.vectorId, 'why')).problems).toEqual([
      'expr.two: spec/corpus/manifest.json does not register this vector; seal a new answer with `pnpm expr-lock:seal`',
    ]);
  });

  it('refuses to rebaseline an answer no artifact could have produced', async () => {
    const tree = await fixture();
    await tree.writeManifest([ONE]);
    await tree.writeVector(ONE.path, { status: 'PASS', reportHash: 'a'.repeat(64) }, ['r_gate']);
    expect((await sealAnswers(tree.root)).problems).toEqual([]);
    await tree.writeVector(
      ONE.path,
      { status: 'FAIL', reportHash: 'b'.repeat(64), rules: [{ ruleId: 'r_missing' }] },
      ['r_gate'],
    );
    const refused = await rebaselineAnswer(tree.root, ONE.vectorId, 'why');
    expect(refused.problems[0]).toContain('`r_missing`');
  });
});
