// @vitest-environment jsdom
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { build } from 'vite';
import {
  compile,
  exportScenarioCsv,
  parseScenarioCsv,
  runScenarioSuite,
  verifyPublishReadiness,
} from '@azx-pbc/axiom-compiler';
import { artifactBehaviour, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { TABLES, compiledScenarioSchema, scenarioSuite, suiteOf } from './scenario-fixture.js';

const packageRoot = path.resolve(import.meta.dirname, '..', '..');
const repoRoot = path.resolve(packageRoot, '..', '..');
const scratchDirs: string[] = [];

afterEach(async () => {
  for (const directory of scratchDirs.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

/** Every Node built-in, in both spellings a module may use. */
const NODE_BUILTINS: ReadonlySet<string> = new Set(
  builtinModules.flatMap((name) => [name, `node:${name}`]),
);

/**
 * Bundles the built entries with Vite for a browser target, as a consumer's application does.
 *
 * Vite is the bundler this repository's own application builds with, so the check runs the real
 * resolution rules — `exports`, the `browser` field, the dev optimiser — rather than a second
 * implementation of them. The one rule this build adds is the gate: a Node built-in is never
 * allowed to become `external`, so reaching one fails the build. That is stricter than Vite's
 * default, which externalises an unresolvable built-in to an empty module, and it catches the
 * quiet case as well as the loud one — a default import from the stub would otherwise compile
 * and fail at run time.
 */
async function browserBundleProblems(entries: readonly string[]): Promise<readonly string[]> {
  try {
    await build({
      configFile: false,
      logLevel: 'silent',
      build: {
        write: false,
        minify: false,
        lib: {
          entry: Object.fromEntries(
            entries.map((entry, index) => [`entry${String(index)}`, entry]),
          ),
          formats: ['es'],
        },
        rollupOptions: {
          external(id: string) {
            if (NODE_BUILTINS.has(id)) {
              throw new Error(`a browser bundle must not reach the Node built-in ${id}`);
            }
            return false;
          },
        },
      },
    });
    return [];
  } catch (cause) {
    // The gate fires either as our own message or as the bundler refusing to resolve a built-in;
    // both are the finding, so the message is reported rather than swallowed.
    return [cause instanceof Error ? cause.message.trim() : String(cause)];
  }
}

describe('browser-shaped compiler bundle', () => {
  it('imports the built entry in a browser environment and compiles cleanly', async () => {
    // The shape the claim runs in: a window and a document, no Node host.
    expect(typeof window).toBe('object');
    expect(typeof document).toBe('object');

    // Resolves through the package `exports` to the built `dist/index.js` that
    // `pretest` refreshes — the entry point a browser consumer loads.

    const schemaText = await readFile(
      path.join(repoRoot, 'spec/corpus/walking-skeleton/basic.schema.json'),
      'utf8',
    );
    const result = compile(schemaText);
    if (!result.ok) {
      throw new Error(
        `compile failed in the browser environment:\n${JSON.stringify(result.diagnostics)}`,
      );
    }
    expect(result.schema.schemaId).toBe('demo_walking_skeleton');
  });

  it('compiles an authored schema with expressions and ICU MF1 messages in the browser environment', async () => {
    // The walking-skeleton document above is already in the compiled state, so it never
    // runs the two browser-safety risks this change added: the Expr parser and
    // `@messageformat/parser`. An authored document exercises both in the browser shape.
    const authored = JSON.stringify({
      schemaId: 'demo_browser_authored',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_count', primitive: 'integer', control: 'integer' }],
      locales: ['en', 'pt'],
      defaultLocale: 'en',
      messages: {
        'validate.count': {
          en: '{count, plural, =0 {no items} one {# item} other {# items}}.',
          pt: '{count, plural, one {# item} other {# itens}}.',
        },
      },
      rules: [
        {
          ruleId: 'r_count',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_count',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.count',
          params: { count: 'f_count' },
          expr: 'f_count >= 0',
        },
      ],
    });
    const result = compile(authored);
    if (!result.ok) {
      throw new Error(
        `authored compile failed in the browser environment:\n${JSON.stringify(result.diagnostics)}`,
      );
    }
    const rule = result.schema.rules?.[0];
    // The expression text is parsed into the compiled node tree, never carried as source.
    expect(rule?.expr).toMatchObject({ kind: 'compare', op: '>=' });
    const message = result.schema.messages?.['validate.count']?.['en'];
    expect(message).toMatchObject({
      nodes: [
        {
          kind: 'plural',
          name: 'count',
          cases: { other: [{ kind: 'pound' }, { kind: 'content' }] },
        },
        { kind: 'content', value: '.' },
      ],
    });
  });

  it('parses and runs a scenario suite in the browser environment', () => {
    // The suite modules are reachable from the same built entry, so a browser preview runs the
    // same document a CI build runs: nothing in the read or run path reaches a clock, a locale
    // database or a Node built-in.
    const document = scenarioSuite([
      {
        scenarioId: 's_browser',
        given: { values: { f_age: 30, f_name: 'Ada', f_items: [] } },
        // The data-bound rule is undecided without its table exposed, so this case asserts the
        // rule the record does decide; readiness is the runtime suite's concern.
        expect: { rules: [{ ruleId: 'r_age', outcome: 'PASS' }] },
      },
    ]);
    const report = runScenarioSuite(
      compiledScenarioSchema(),
      suiteOf(JSON.parse(canonicalizeRestricted(document)) as Record<string, unknown>),
    );
    expect(report.status).toBe('passed');
  });

  it('reads and writes a scenario matrix in the browser environment', () => {
    // The matrix adapter is on the same entry, so a browser preview can read a spreadsheet
    // upload and hand the same suite to the runner without a Node host or a second parser.
    const compiled = compiledScenarioSchema();
    const text = [
      ['caseId', 'value.f_age', 'value.f_name', 'expect.rule.r_age'],
      ['s_browser', '30', '"""Ada"""', 'outcome:PASS'],
    ]
      .map((row) => `${row.join(',')}\r\n`)
      .join('');
    const parsed = parseScenarioCsv(text, compiled);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
    expect(parsed.suite.scenarios).toHaveLength(1);
    expect(parsed.suite.scenarios[0]?.input.values).toEqual({ f_age: 30, f_name: 'Ada' });
    const exported = exportScenarioCsv(parsed.suite, compiled);
    if (!exported.ok) throw new Error(JSON.stringify(exported.diagnostics));
    expect(exported.text).toBe(
      'caseId,value.f_age,value.f_name,expect.rule.r_age\r\ns_browser,30,"""Ada""",outcome:PASS\r\n',
    );
  });

  it('derives publish evidence in the browser environment', () => {
    // The gate a preview offers a publisher runs from the same built entry: the vectors, the
    // suites and the table pins are all reachable without a file, a clock or a Node host.
    const compiled = compiledScenarioSchema();
    const document = scenarioSuite([
      {
        scenarioId: 's_browser',
        given: { values: { f_age: 30, f_name: 'Ada', f_items: [] } },
        expect: { rules: [{ ruleId: 'r_age', outcome: 'PASS' }] },
      },
    ]);
    const verification = verifyPublishReadiness(compiled, {
      datasets: TABLES,
      suites: [suiteOf(JSON.parse(canonicalizeRestricted(document)) as Record<string, unknown>)],
    });
    expect(verification.behaviorHash).toBe(artifactBehaviour(compiled).behaviorHash);
    expect(verification.datasetHashes).toEqual([
      {
        tableId: 't_region',
        tableVersion: 1,
        tableSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);
    // The fixture's rules carry vectors, and its gate, screen and writers do not: the run states
    // a verdict about every one of them rather than only about the rules a suite touched.
    expect(verification.coverage.map((entry) => entry.ruleId)).toEqual(
      (compiled.rules ?? []).map((rule) => rule.ruleId),
    );
    expect(verification.ready).toBe(false);
  });

  it('bundles for a browser with no Node built-in and nothing externalised', async () => {
    // `compile()` and the scenario runner are the browser entry, the runtime they evaluate with
    // is in the same client bundle, and the builder composes the compiler, so all three built
    // entries are what a browser app resolves.
    expect(
      await browserBundleProblems([
        path.join(packageRoot, 'dist/index.js'),
        path.join(repoRoot, 'packages/runtime/dist/index.js'),
        path.join(repoRoot, 'packages/builder/dist/index.js'),
      ]),
    ).toEqual([]);
  });

  it('fails the same check for a module that reaches a built-in', async () => {
    // The gate is the bundler, so the oracle is the bundler: a module whose graph reaches
    // `node:fs` must fail the same build the entries above pass.
    const directory = await mkdtemp(path.join(tmpdir(), 'axiom-browser-pack-'));
    scratchDirs.push(directory);
    await writeFile(
      path.join(directory, 'named.js'),
      "import { readFileSync } from 'node:fs';\nexport const read = (path) => readFileSync(path);\n",
    );
    await writeFile(
      path.join(directory, 'default.js'),
      "import fs from 'node:fs';\nexport const read = (path) => fs.readFileSync(path);\n",
    );
    for (const entry of ['named.js', 'default.js']) {
      expect(
        (await browserBundleProblems([path.join(directory, entry)])).join('\n'),
        entry,
      ).toMatch(/must not reach the Node built-in (node:)?fs/u);
    }
  });
});
