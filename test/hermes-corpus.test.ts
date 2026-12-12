import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';
import { canonicalizeRestricted, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import {
  buildHermesCorpus,
  BUNDLE_PATH,
  forbiddenReferences,
  UTF8_VECTORS,
} from '../tools/build-hermes-corpus.js';
import type { HermesBuild } from '../tools/build-hermes-corpus.js';
import type { Expectation } from '../tools/doc-examples.js';
import { runHermesCorpus } from '../tools/hermes-corpus.js';
import type { HermesCorpusReport } from '../tools/hermes-corpus.js';

const repoRoot = path.resolve(import.meta.dirname, '..');
const run = promisify(execFile);

let build: HermesBuild;
let bundle: string;

/**
 * The Hermes bundle is built and executed on the engine this host has, twice: once as Node
 * ships and once with `Intl` removed from the global scope. Hermes
 * itself is a CI-only engine (`tools/hermes-ci.sh`); what is verifiable here is that the
 * artifact is self-contained, that it carries nothing the target cannot serve, that its
 * bytes do not depend on the locale database, and that they reproduce the golden report
 * computed outside the engine.
 */
beforeAll(async () => {
  build = await buildHermesCorpus(repoRoot);
  bundle = await readFile(build.bundlePath, 'utf8');
}, 120_000);

/**
 * Runs the bundle with `node`, optionally with a preload that changes the host environment.
 * `--import` with a `data:` module is the one way to affect the globals a bundle sees before it
 * runs without writing a file into the repository.
 */
async function execute(preload?: string): Promise<string> {
  const args = preload === undefined ? [BUNDLE_PATH] : ['--import', preload, BUNDLE_PATH];
  const { stdout } = await run(process.execPath, args, { cwd: repoRoot });
  return stdout;
}

/** The committed vector's `input`, `env` and golden report, read independently here. */
async function goldenVector(): Promise<{
  expectedReport: string;
  expectedReportHash: string;
}> {
  const text = await readFile(
    path.join(repoRoot, 'spec/corpus/walking-skeleton/basic.vector.json'),
    'utf8',
  );
  const vector = parseRestrictedJson(text);
  if (typeof vector !== 'object' || vector === null || Array.isArray(vector)) {
    throw new Error('the vector must be a JSON object');
  }
  const expectedReport = (vector as Readonly<Record<string, unknown>>)['expectedReport'];
  if (typeof expectedReport !== 'object' || expectedReport === null) {
    throw new Error('$.expectedReport must be a JSON object');
  }
  const hash = (expectedReport as Readonly<Record<string, unknown>>)['reportHash'];
  if (typeof hash !== 'string') throw new Error('$.expectedReport.reportHash must be a string');
  return { expectedReport: canonicalizeRestricted(expectedReport), expectedReportHash: hash };
}

describe('the Hermes corpus bundle', () => {
  it('is a strict self-contained IIFE', () => {
    expect(bundle.startsWith('"use strict";')).toBe(true);
    expect(bundle.trimEnd().endsWith('})();')).toBe(true);
    // Nothing left for a module loader: the target has none.
    expect(bundle).not.toMatch(/^\s*(?:import|export)\s/m);
  });

  it('carries no reference the target cannot serve', () => {
    expect(forbiddenReferences(bundle)).toEqual([]);
  });

  it('carries only the runtime, its declared dependencies and the corpus entry', () => {
    // tsdown labels each inlined module with its path, so the labels are the bundle's graph.
    const modules = [...bundle.matchAll(/^\/\/ (\S+)$/gm)].map((match) => match[1] ?? '');
    const allowed = [
      'packages/runtime/dist/',
      'node_modules/.pnpm/decimal.js@',
      'node_modules/.pnpm/make-plural@',
      'node_modules/.pnpm/@noble+hashes@',
      // The bundler's own inline helpers: a namespace import (`import * as`) is built with
      // `__exportAll`, which is code the bundle carries, not a module it loads.
      '\\0rolldown/runtime.js',
      'tools/doc-examples.ts',
      'tools/hermes-corpus.ts',
      'tools/schema-expectation.ts',
      'dist/hermes-corpus-entry.ts',
    ];
    const unexpected = modules.filter(
      (module) => !allowed.some((prefix) => module.startsWith(prefix)),
    );

    expect(unexpected).toEqual([]);
    expect(modules.some((module) => module.startsWith('packages/runtime/dist/'))).toBe(true);
  });

  it('prints the golden report and the result of every corpus vector', async () => {
    const golden = await goldenVector();
    const report = JSON.parse(await execute()) as HermesCorpusReport;

    expect(report.corpusId).toBe('hermes-v1');
    expect(report.walkingSkeleton.reportHash).toBe(golden.expectedReportHash);
    expect(report.walkingSkeleton.reportJson).toBe(golden.expectedReport);
    expect(report.utf8).toEqual(UTF8_VECTORS);
    // The device converts the carried nested context through the helper a host calls. The flat
    // record is stated here rather than derived from the bundle, so a conversion that drifted on
    // either engine fails instead of agreeing with itself.
    expect(report.contextRoots).toEqual({
      'policy.exposure_cap': 5_000_000,
      'subject.region': 'US',
      applicant: { name: 'Aroha', tags: ['vip'] },
    });
    // Portuguese puts 0 in `one`; a locale-blind engine cannot produce this. The same case
    // states the European rule beside it, which a language-only lookup would get wrong.
    expect(report.plural).toContainEqual({ locale: 'pt', count: '0', category: 'one' });
    expect(report.plural).toContainEqual({ locale: 'pt-PT', count: '0', category: 'other' });
    expect(report.plural).toContainEqual({ locale: 'ar', count: '3', category: 'few' });
    expect(report.plural).toContainEqual({ locale: 'ar', count: '11', category: 'many' });
    expect(report.plural).toContainEqual({ locale: 'pl', count: '2', category: 'few' });
    expect(report.plural).toContainEqual({ locale: 'ru', count: '5', category: 'many' });
    expect(report.plural).toContainEqual({ locale: 'fr', count: '1000000', category: 'many' });
    // A negative count is selected by its magnitude, so it must reach the same branch the
    // positive count does — on the host rule and on the registry the device carries alike.
    expect(report.plural).toContainEqual({ locale: 'en', count: '-1', category: 'one' });
    expect(report.plural).toContainEqual({ locale: 'pl', count: '-1', category: 'one' });
    expect(report.messages).toContainEqual({ locale: 'en', count: -1, text: '-1 item' });
    expect(report.messages).toContainEqual({ locale: 'pt', count: 0, text: '0 item' });
    expect(report.docExamples).toHaveLength(build.corpus.docExamples.vectors.length);
    expect(report.docExamples.filter((example) => !example.satisfied)).toEqual([]);
    // Hermes is the floor, so its regular-expression support is the risk the `matches`
    // operator carries. The bundle executes the documentation example that uses the `u` flag
    // and a `\p{…}` escape, so a device without Unicode property escapes fails here rather
    // than in an adopter's form.
    expect(
      build.corpus.docExamples.vectors.some((vector) => vector.expr.includes('\\p{Script=Han}')),
    ).toBe(true);
    // The documented whole-document patterns are claims no expression example can state —
    // gates, screens, hiding, datasets — so the device evaluates them too, against the same
    // judgement the documentation gate applies.
    expect(report.schemaVectors).toHaveLength(build.corpus.schemaVectors.length);
    expect(report.schemaVectors.filter((vector) => !vector.satisfied)).toEqual([]);
    expect(report.schemaVectors.map((vector) => vector.id)).toEqual(
      build.corpus.schemaVectors.map((vector) => vector.id),
    );
    // The device engine ran every manifest vector this bundle can carry: one whose report
    // resolved a host table is excluded, because the bundle carries no store, and
    // `pnpm corpus:manifest:check` requires that set to be `hand` derivations. For every vector it
    // does carry, the report the oracle derived is the report the bundle printed.
    expect(report.vectors).toHaveLength(build.corpus.vectors.length);
    for (const vector of build.corpus.vectors) {
      expect(report.vectors).toContainEqual({
        vectorId: vector.vectorId,
        reportHash: vector.expectedReportHash,
      });
    }
  });

  it('refuses a documented schema pattern that no longer satisfies its claim', () => {
    const [first, ...rest] = build.corpus.schemaVectors;
    if (first === undefined) throw new Error('the bundle carries no schema vector');
    const drifted = {
      ...build.corpus,
      schemaVectors: [
        {
          ...first,
          // A diagnostic code no report can carry, so the runner must report the claim rather
          // than pass it: the vector leg cannot be silently disconnected.
          expect: { diagnostics: ['NO_SUCH_DIAGNOSTIC_CODE'] },
        },
        ...rest,
      ],
    };
    expect(() => runHermesCorpus(drifted)).toThrow(/schema vector .* drifted/);
  });

  it('refuses a run whose golden corpus vector no longer reports its hash', () => {
    const [first, ...rest] = build.corpus.vectors;
    if (first === undefined) throw new Error('the bundle carries no golden vector');
    const drifted = {
      ...build.corpus,
      vectors: [{ ...first, expectedReportHash: 'deadbeef'.repeat(8) }, ...rest],
    };
    expect(() => runHermesCorpus(drifted)).toThrow(/is not the golden/);
  });

  it('prints byte-identical output with Intl removed from the global scope', async () => {
    const [withIntl, withoutIntl] = await Promise.all([
      execute(),
      execute('data:text/javascript,globalThis.Intl=undefined'),
    ]);
    expect(withoutIntl).toBe(withIntl);
  });

  it('prints byte-identical output on the Intl surface a device actually has', async () => {
    // The device is not a host without `Intl`: React Native builds Hermes with Intl enabled,
    // and that Intl has no `Intl.PluralRules` (its ECMA-402 surface is Collator,
    // DateTimeFormat, NumberFormat, Locale and getCanonicalLocales). Removing PluralRules here
    // reproduces that surface on Node; the preload throws if the removal did not take, so the
    // comparison cannot pass vacuously.
    const [node, deviceShaped] = await Promise.all([
      execute(),
      execute(
        'data:text/javascript,delete Intl.PluralRules;if(Intl.PluralRules!==undefined)throw 1',
      ),
    ]);
    expect(deviceShaped).toBe(node);
  });

  it('refuses a run whose golden report hash does not match', () => {
    const drifted = {
      ...build.corpus,
      walkingSkeleton: {
        ...build.corpus.walkingSkeleton,
        expectedReportHash: 'deadbeef'.repeat(8),
      },
    };
    expect(() => runHermesCorpus(drifted)).toThrow(/is not the golden/);
  });

  it('refuses a documentation example that no longer produces its declared result', () => {
    const [first, ...rest] = build.corpus.docExamples.vectors;
    if (first === undefined) throw new Error('the corpus must carry a vector');
    const drifted = {
      ...build.corpus,
      docExamples: {
        ...build.corpus.docExamples,
        vectors: [
          {
            ...first,
            expected: {
              kind: 'value',
              value: 'not-what-it-produces',
            } satisfies Expectation,
          },
          ...rest,
        ],
      },
    };
    expect(() => runHermesCorpus(drifted)).toThrow(/documentation examples drifted/);
  });

  it('is built where tools/hermes-ci.sh compiles it from', () => {
    expect(BUNDLE_PATH).toBe('dist/hermes-corpus.js');
    expect(build.bundlePath).toBe(path.join(repoRoot, BUNDLE_PATH));
    expect(build.bytes).toBe(Buffer.byteLength(bundle, 'utf8'));
  });
});

describe('the forbidden-reference scan', () => {
  it.each([
    ['dynamic evaluation', 'const f = eval("1 + 1");'],
    ['dynamic function construction', 'const f = Function("return 1");'],
    ['the locale database', 'new Intl.NumberFormat("en").format(1);'],
    ['the compiler', "import { compile } from '@azx-pbc/axiom-compiler';"],
    ['the compiler', '// packages/compiler/dist/compile.js'],
    ['schema validation', "import { Validator } from '@cfworker/json-schema';"],
    ['a Node built-in', "import fs from 'node:fs';"],
    ['a CommonJS loader', "const fs = require('fs');"],
    ['a Node global', 'process.exitCode = 1;'],
    ['a Node global', 'const b = Buffer.from("x");'],
    ['a module directory', 'const here = __dirname;'],
    ['a clock', 'const now = Date.now();'],
    ['a clock', 'const then = new Date("2026-01-01");'],
    ['a clock', 'const t = performance.now();'],
    ['the locale database', 'const { DateTimeFormat } = Intl;'],
    ['a random source', 'const id = crypto.randomUUID();'],
    ['a random source', 'const { getRandomValues } = crypto;'],
  ])('catches %s', (_case, source) => {
    expect(forbiddenReferences(source)).toHaveLength(1);
  });

  it('refuses every Intl member, including PluralRules', () => {
    // There is no guarded platform path: the runtime carries its own CLDR data, so reaching any
    // `Intl` member from an artifact is the defect the scan exists to catch.
    expect(forbiddenReferences('const rules = new Intl.PluralRules("en");')).not.toEqual([]);
  });

  it('accepts prose that names a forbidden thing without reaching it', () => {
    expect(
      forbiddenReferences(
        '// The runtime reads no Intl member at all, and eval/evaluate.js is a module path.',
      ),
    ).toEqual([]);
  });
});
