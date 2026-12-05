import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { evaluate } from '@azx-pbc/axiom-runtime';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildHermesCorpus,
  forbiddenReferences,
  readDocumentCases,
} from '../../tools/build-hermes-corpus.js';
import type { HermesBuild } from '../../tools/build-hermes-corpus.js';
import { runHermesCorpus } from '../../tools/hermes-corpus.js';
import type { HermesCorpusReport } from '../../tools/hermes-corpus.js';

/**
 * An adopter's own document, proved on the device's engine.
 *
 * The committed Hermes corpus carries this repository's documentation and its walking skeleton;
 * it says nothing about a document an adopting team wrote. The corpus builder takes `--from`, so
 * a document's embedded `testCases` are compiled with `target: 'client'` at build time, run
 * against that artifact, and carried as the report hash the device must reproduce.
 *
 * This suite is the Node leg of that lane: it builds the bundle for one existing fixture, runs it
 * with no network and no compiler, and states the report it printed. `tools/hermes-ci.sh` runs
 * the same bundle on the Hermes V1 release React Native ships, and compares the bytes.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const run = promisify(execFile);

/** One existing document with embedded cases and no dataset pins: the offline path exactly. */
const RANKING = 'spec/metaschema/fixtures/schema.ranking.json';

/** The bundle is written beside the committed corpus, never over it. */
const ADOPTER_BUNDLE = 'dist/adopter-corpus.js';

let build: HermesBuild;
let bundle: string;

beforeAll(async () => {
  build = await buildHermesCorpus(repoRoot, { from: [RANKING], out: ADOPTER_BUNDLE });
  bundle = await readFile(build.bundlePath, 'utf8');
}, 120_000);

/** Runs the built bundle on Node, the engine Hermes must agree with byte for byte. */
async function execute(preload?: string): Promise<string> {
  const args = preload === undefined ? [ADOPTER_BUNDLE] : ['--import', preload, ADOPTER_BUNDLE];
  const { stdout } = await run(process.execPath, args, { cwd: repoRoot });
  return stdout;
}

/**
 * A scratch directory of documents, so a refusal is proved against files the build reads rather
 * than values it was handed.
 */
async function withScratchFiles<T>(
  files: Readonly<Record<string, string>>,
  check: (directory: string) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(path.join(tmpdir(), 'axiom-adopter-'));
  try {
    for (const [name, text] of Object.entries(files)) {
      await writeFile(path.join(directory, name), text, 'utf8');
    }
    return await check(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** One scratch document whose case list is whatever the check wants to state. */
async function withScratchDocument<T>(
  document: Readonly<Record<string, unknown>>,
  check: (directory: string) => Promise<T>,
): Promise<T> {
  return withScratchFiles({ 'document.json': JSON.stringify(document) }, check);
}

/** The smallest document that declares one client rule with whatever case list is passed. */
function adopterDocument(testCases?: readonly unknown[]): Readonly<Record<string, unknown>> {
  return {
    schemaId: 's_adopter_sample',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer', labelKey: 'field.qty' }],
    rules: [
      {
        ruleId: 'r_qty_bound',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_qty',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'validate.qty',
        expr: 'f_qty <= 10',
        ...(testCases === undefined ? {} : { testCases }),
      },
    ],
    messages: { 'field.qty': { en: 'Quantity' }, 'validate.qty': { en: 'Ten at most.' } },
  };
}

describe('an adopter document compiles to a device artifact and its cases run', () => {
  it('carries the cases the document declares, each with the report hash it must reproduce', () => {
    const adopted = build.corpus.documents;
    expect(adopted.map((entry) => entry.document)).toEqual([RANKING]);
    const cases = adopted[0]?.cases ?? [];
    expect(cases.map((entry) => entry.caseId)).toEqual(['c_ranked', 'c_over_ranked']);
    expect(cases.map((entry) => entry.ruleId)).toEqual([
      'r_ranking_within_favourites',
      'r_ranking_within_favourites',
    ]);
    // The artifact is the document compiled for the device, and each case's environment names
    // the tier it ran at rather than inheriting the evidence default.
    expect(adopted[0]?.schema.target).toBe('client');
    for (const entry of cases) {
      expect(entry.env.tier).toBe('client');
      const schema = adopted[0]?.schema;
      if (schema === undefined) throw new Error('the adopted document carries no artifact');
      expect(evaluate(schema, entry.input, entry.env).reportHash).toBe(entry.expectedReportHash);
    }
  });

  it('prints one line per case, with the report hash the build proved', async () => {
    const report = JSON.parse(await execute()) as HermesCorpusReport;
    expect(report.corpusId).toBe('hermes-v1');
    const expected = build.corpus.documents.flatMap((document) =>
      document.cases.map((entry) => ({
        document: document.document,
        ruleId: entry.ruleId,
        caseId: entry.caseId,
        reportHash: entry.expectedReportHash,
      })),
    );
    expect(report.documents).toEqual(expected);
    // Two records with different answers are two reports: a single hash would mean one case ran.
    const hashes = new Set(report.documents.map((entry) => entry.reportHash));
    expect(hashes.size).toBe(2);
  });

  it('is reproducible: a second run prints the same bytes', async () => {
    const [first, second] = await Promise.all([execute(), execute()]);
    expect(second).toBe(first);
  });

  it('prints the same bytes on a host with no locale database', async () => {
    // The device is not a host without `Intl` either, but a case that reached a locale database
    // would not be deterministic; this removes it before the bundle runs, as the corpus lane does.
    const [node, withoutIntl] = await Promise.all([
      execute(),
      execute('data:text/javascript,globalThis.Intl=undefined'),
    ]);
    expect(withoutIntl).toBe(node);
  });

  it('carries no compiler and no host the target cannot serve', () => {
    // The adopter's document is compiled at build time; the device receives data and the
    // runtime. This is the offline claim the lane rests on.
    expect(forbiddenReferences(bundle)).toEqual([]);
    expect(bundle).not.toMatch(/^\s*(?:import|export)\s/m);
  });

  it('refuses a bundle whose golden hash no longer matches the device report', () => {
    const [first, ...rest] = build.corpus.documents;
    const [firstCase, ...otherCases] = first?.cases ?? [];
    if (first === undefined || firstCase === undefined) {
      throw new Error('the bundle carries no adopted case');
    }
    const drifted = {
      ...build.corpus,
      documents: [
        {
          ...first,
          cases: [{ ...firstCase, expectedReportHash: 'deadbeef'.repeat(8) }, ...otherCases],
        },
        ...rest,
      ],
    };
    expect(() => runHermesCorpus(drifted)).toThrow(/case `c_ranked` .*not the golden/);
  });
});

describe('the --from seam refuses what the device cannot prove', () => {
  it('reads every authoring document directly inside a --from directory, in path order', async () => {
    const document = adopterDocument([{ caseId: 'c_ok', values: { f_qty: 1 }, expected: 'PASS' }]);
    await withScratchFiles(
      { 'b.json': JSON.stringify(document), 'a.json': JSON.stringify(document) },
      async (directory) => {
        const cases = await readDocumentCases(repoRoot, [directory]);
        expect(cases.map((entry) => path.basename(entry.document))).toEqual(['a.json', 'b.json']);
      },
    );
  });

  it('reads a YAML document through the same authoring front door', async () => {
    const yaml = [
      'schemaId: s_adopter_sample',
      'schemaVersion: 1',
      'exprVersion: 1',
      'fields:',
      '  - fieldId: f_qty',
      '    primitive: integer',
      '    control: integer',
      '    labelKey: field.qty',
      'rules:',
      '  - ruleId: r_qty_bound',
      '    kind: validate',
      '    scope: field',
      '    fieldId: f_qty',
      '    evaluateOn: client',
      '    severity: block',
      '    messageKey: validate.qty',
      '    expr: f_qty <= 10',
      '    testCases:',
      '      - caseId: c_ok',
      '        values:',
      '          f_qty: 1',
      '        expected: PASS',
      'messages:',
      '  field.qty:',
      '    en: Quantity',
      '  validate.qty:',
      '    en: Ten at most.',
      '',
    ].join('\n');
    await withScratchFiles({ 'document.yaml': yaml }, async (directory) => {
      const documents = await readDocumentCases(repoRoot, [directory]);
      expect(documents[0]?.cases.map((entry) => entry.caseId)).toEqual(['c_ok']);
    });
  });

  it('names a declared case that does not hold at the client tier', async () => {
    await withScratchDocument(
      adopterDocument([{ caseId: 'c_wrong', values: { f_qty: 1 }, expected: 'FAIL' }]),
      async (directory) => {
        await expect(readDocumentCases(repoRoot, [directory])).rejects.toThrow(
          /declares cases that do not hold at the client tier:[\s\S]*case 1 `c_wrong`: expected FAIL, observed PASS/,
        );
      },
    );
  });

  it('refuses a case the device was never given the authority to decide', async () => {
    await withScratchDocument(
      adopterDocument([
        { caseId: 'c_server', values: { f_qty: 1 }, expected: 'PASS', tier: 'server' },
      ]),
      async (directory) => {
        await expect(readDocumentCases(repoRoot, [directory])).rejects.toThrow(
          /declares tier "server".*client artifact/,
        );
      },
    );
  });

  it('refuses a document that declares no case the device can run', async () => {
    await withScratchDocument(adopterDocument(), async (directory) => {
      await expect(readDocumentCases(repoRoot, [directory])).rejects.toThrow(
        /declares no test case a client artifact carries/,
      );
    });
  });
});
