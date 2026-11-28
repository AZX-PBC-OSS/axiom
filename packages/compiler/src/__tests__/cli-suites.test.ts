import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PublishGapKind } from '@azx-pbc/axiom-compiler';
import {
  cliPath,
  removeScratchDirs,
  runAxiom,
  scratchDir,
  scratchDocument,
  scratchFile,
} from './cli-harness.js';
import { isFailedClaim } from '../cli/test.js';

/**
 * `axiom-cli test --suite`: executing scenario suites as publish evidence.
 *
 * The suites below are the evidence a form has when its rules carry no embedded vectors, so the
 * command's verdict is decided by what it executed: a run is ready when every rule has a passing
 * firing case and a passing non-firing case, `--coverage` decides what a gap does to the exit
 * code, and every failure is a bounded line a CI log can read.
 */

/**
 * A hang guard for the CLI child and scenario execution each case runs, never a latency budget.
 *
 * `axiom-cli test --suite` starts a process and executes every scenario in the suite; the cost is
 * O(suite), not O(fixture), and it crossed the 5 s default under a loaded pool. The assertions
 * read verdicts and bytes, never elapsed time.
 */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS });

afterEach(removeScratchDirs);

/** The verdict members a stored report states, as the tests read them back. */
interface ReportBody {
  readonly ready: boolean;
  readonly gaps?: readonly unknown[];
  readonly coverage: readonly unknown[];
  readonly observedOnly: readonly unknown[];
  readonly behaviorHash: string;
  readonly evidenceHash: string;
}

/** A form whose two checks carry no vector: a suite is the only evidence they can have. */
function suiteOnlyDocument(): Record<string, unknown> {
  return {
    schemaId: 'demo_suite_cli',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
    ],
    messages: {
      'validate.age': { en: 'An adult is required.' },
      'validate.name': { en: 'A name is required.' },
    },
    rules: [
      {
        ruleId: 'r_age',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_age',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.age',
        expr: 'f_age >= 18',
      },
      {
        ruleId: 'r_name',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_name',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.name',
        expr: 'present(f_name)',
      },
    ],
  };
}

/** One scenario asserting one rule outcome on one record. */
function ruleScenario(
  scenarioId: string,
  ruleId: string,
  values: Record<string, unknown>,
  outcome: string,
  datasets?: readonly string[],
): Record<string, unknown> {
  return {
    scenarioId,
    given: { values, ...(datasets === undefined ? {} : { datasets }) },
    expect: { rules: [{ ruleId, outcome }] },
  };
}

/** A suite over one or more records. */
function suiteDocument(scenarios: readonly Record<string, unknown>[]): Record<string, unknown> {
  return { suiteVersion: 1, scenarios };
}

/** The two branches of `r_age`. */
function ageSuite(): Record<string, unknown> {
  return suiteDocument([
    ruleScenario('s_adult', 'r_age', { f_age: 20 }, 'PASS'),
    ruleScenario('s_minor', 'r_age', { f_age: 10 }, 'FAIL'),
  ]);
}

/** The two branches of `r_name`. */
function nameSuite(): Record<string, unknown> {
  return suiteDocument([
    ruleScenario('s_named', 'r_name', { f_name: 'Ada' }, 'PASS'),
    ruleScenario('s_unnamed', 'r_name', {}, 'FAIL'),
  ]);
}

/** The report `--out` wrote, parsed back. */
async function writtenReport(file: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
}

describe('axiom-cli test --suite', () => {
  it('merges two suites into one verdict and writes the evidence', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const age = await scratchDocument('age.suite.json', ageSuite());
    const name = await scratchDocument('name.suite.json', nameSuite());
    const out = path.join(await scratchDir(), 'report.json');
    const run = runAxiom(['test', schema, '--suite', age, '--suite', name, '--out', out]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('0 cases, 0 passed, 0 failed');
    expect(run.stdout).toContain(`${age}: 2 assertions, 2 passed, 0 failed (suite passed)`);
    expect(run.stdout).toContain(`${name}: 2 assertions, 2 passed, 0 failed (suite passed)`);
    const report = await writtenReport(out);
    expect(report['ready']).toBe(true);
    // Both branches of both rules came from the two files: four assertions over two scenarios per
    // rule, which is what "merged, each listed once" means for the verdict.
    expect(report['coverage']).toEqual([
      { ruleId: 'r_age', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
      { ruleId: 'r_name', kind: 'validate', attempts: 2, firing: true, nonFiring: true },
    ]);
  });

  it('runs a CSV matrix through the same gate and writes the same report bytes', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const age = await scratchDocument('age.suite.json', ageSuite());
    const name = await scratchDocument('name.suite.json', nameSuite());
    // The same four scenarios as the two JSON suites: a text value is a JSON string literal, so
    // the cell a spreadsheet would hold as `"Ada"` reaches the file RFC 4180-quoted.
    const csv = await scratchFile(
      'matrix.csv',
      [
        ['caseId', 'value.f_age', 'value.f_name', 'expect.rule.r_age', 'expect.rule.r_name'],
        ['s_adult', '20', '', 'outcome:PASS', ''],
        ['s_minor', '10', '', 'outcome:FAIL', ''],
        ['s_named', '', '"""Ada"""', '', 'outcome:PASS'],
        ['s_unnamed', '', '', '', 'outcome:FAIL'],
      ]
        .map((row) => `${row.join(',')}\r\n`)
        .join(''),
    );
    const directory = await scratchDir();
    const fromJson = path.join(directory, 'json-report.json');
    const fromCsv = path.join(directory, 'csv-report.json');
    const jsonRun = runAxiom(['test', schema, '--suite', age, '--suite', name, '--out', fromJson]);
    expect(jsonRun.status).toBe(0);
    const csvRun = runAxiom(['test', schema, '--suite', csv, '--out', fromCsv]);
    expect(csvRun.status).toBe(0);
    expect(csvRun.stdout).toContain(`${csv}: 4 assertions, 4 passed, 0 failed (suite passed)`);
    // One matrix read through two dialects decides the same verdict over the same claims. The
    // stored reports are not byte-identical: the two JSON suites and the one CSV suite are
    // different evidence sets, and `evidenceHash` names which ran. Everything the verdict states
    // agrees, and both reports carry a digest of the evidence they rest on.
    const jsonReport = JSON.parse(await readFile(fromJson, 'utf8')) as ReportBody;
    const csvReport = JSON.parse(await readFile(fromCsv, 'utf8')) as ReportBody;
    expect(csvReport.ready).toBe(jsonReport.ready);
    expect(csvReport.gaps).toEqual(jsonReport.gaps);
    expect(csvReport.coverage).toEqual(jsonReport.coverage);
    expect(csvReport.observedOnly).toEqual(jsonReport.observedOnly);
    expect(csvReport.behaviorHash).toBe(jsonReport.behaviorHash);
    expect(csvReport.evidenceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(jsonReport.evidenceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(csvReport.evidenceHash).not.toBe(jsonReport.evidenceHash);
  });

  it('refuses a matrix cell the grammar does not admit, naming its row and column', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const csv = await scratchFile(
      'bad-matrix.csv',
      ['caseId,value.f_age,expect.rule.r_age', 's_adult,1.50,outcome:PASS', ''].join('\r\n'),
    );
    const run = runAxiom(['test', schema, '--suite', csv]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`${csv}: $.rows[0]['value.f_age']: SCENARIOS_INVALID:`);
    expect(run.stderr).toContain('canonical base-10');
  });

  it('exits 1 on a coverage gap in the default require mode', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const age = await scratchDocument('age.suite.json', ageSuite());
    const run = runAxiom(['test', schema, '--suite', age]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('not ready to publish');
    expect(run.stderr).toContain('`r_name` has no embedded vector and no scenario assertion');
  });

  it('reports the gap, claims no readiness and exits 0 under --coverage=report', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const age = await scratchDocument('age.suite.json', ageSuite());
    const run = runAxiom(['test', schema, '--suite', age, '--coverage=report']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('coverage: 1 of 2 rules');
    expect(run.stderr).toContain('publish gap (no_evidence)');
    expect(`${run.stdout}${run.stderr}`).not.toContain('not ready to publish');
    expect(`${run.stdout}${run.stderr}`).not.toContain('ready: true');
  });

  it('publishes a constant requirement from the consequence its assertions state', async () => {
    // A literal-true requirement can never fail, so the suite states the branch it takes: the
    // field is required, and the two records cover the value missing and present.
    const schema = await scratchDocument('total-required.json', {
      schemaId: 'demo_total_required_cli',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
      rules: [
        {
          ruleId: 'r_name',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_name',
          evaluateOn: 'client',
          expr: 'true',
        },
      ],
    });
    const suite = await scratchDocument(
      'total-required.suite.json',
      suiteDocument([
        {
          scenarioId: 's_missing',
          given: { values: {} },
          expect: { requiredFields: ['f_name'], missingRequiredFields: ['f_name'] },
        },
        {
          scenarioId: 's_present',
          given: { values: { f_name: 'Ada' } },
          expect: { requiredFields: ['f_name'] },
        },
      ]),
    );
    const out = path.join(await scratchDir(), 'total-required-report.json');
    const run = runAxiom(['test', schema, '--suite', suite, '--out', out]);
    expect(run.status).toBe(0);
    expect(run.stderr).not.toContain('not ready to publish');
    const report = await writtenReport(out);
    expect(report['ready']).toBe(true);
    expect(report['coverage']).toEqual([
      { ruleId: 'r_name', kind: 'required', attempts: 3, firing: true, nonFiring: false },
    ]);
  });

  it('refuses a failed assertion even under --coverage=report', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const wrong = await scratchDocument(
      'wrong.suite.json',
      suiteDocument([ruleScenario('s_wrong', 'r_age', { f_age: 20 }, 'FAIL')]),
    );
    const run = runAxiom(['test', schema, '--suite', wrong, '--coverage=report']);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('expected FAIL, observed PASS');
  });

  it('stays backward-compatible without --suite, and refuses a schema with no evidence', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('0 cases, 0 passed, 0 failed');
    expect(run.stderr).toContain('not ready to publish');
    expect(run.stderr).toContain('r_age');
  });

  it('resolves the pinned table version, and refuses a run that cannot', async () => {
    const table = {
      tableId: 't_region',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['AU', 'NZ'],
    };
    const tableFile = await scratchDocument('region.table.json', table);
    const document = suiteOnlyDocument();
    document['fields'] = [
      { fieldId: 'f_region', primitive: 'string', control: 'text' },
      ...(document['fields'] as readonly unknown[]),
    ];
    document['datasets'] = [{ tableId: 't_region', tableVersion: 1 }];
    document['rules'] = [
      {
        ruleId: 'r_region',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_region',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.age',
        expr: 'in_set(t_region, f_region)',
      },
      ...(document['rules'] as readonly unknown[]),
    ];
    const schema = await scratchDocument('dataset.json', document);
    const suite = await scratchDocument(
      'region.suite.json',
      suiteDocument([
        ruleScenario('s_au', 'r_region', { f_region: 'AU' }, 'PASS', ['t_region']),
        ruleScenario('s_us', 'r_region', { f_region: 'US' }, 'FAIL', ['t_region']),
      ]),
    );
    // The other two rules are uncovered either way, so the mode reports the gap rather than
    // refusing the run: what this case pins is the table binding beneath it.
    const resolved = runAxiom([
      'test',
      schema,
      '--dataset',
      tableFile,
      '--suite',
      suite,
      '--coverage=report',
      '--out',
      '-',
    ]);
    expect(resolved.status).toBe(0);
    const report = JSON.parse(resolved.stdout) as {
      readonly datasetHashes: readonly {
        readonly tableId: string;
        readonly tableSha256?: string;
      }[];
    };
    expect(report.datasetHashes).toEqual([
      {
        tableId: 't_region',
        tableVersion: 1,
        tableSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);

    // The artifact pins table version 1, so a declaration stating version 2 cannot type the rule
    // that reads it. The compile refuses the pin mismatch before a suite runs; a runtime
    // `stale_dataset` gap for a version mismatch is covered by the publish-verification suite,
    // which is the layer that still resolves tables after a lawful compile.
    const stale = await scratchDocument('region.stale.json', { ...table, tableVersion: 2 });
    const unresolved = runAxiom([
      'test',
      schema,
      '--dataset',
      stale,
      '--suite',
      suite,
      '--coverage=report',
    ]);
    expect(unresolved.status).toBe(1);
    expect(unresolved.stderr).toContain('DATASET_DECLARATION_MISSING');
    expect(unresolved.stderr).toContain('pins to version 1');
    expect(unresolved.stdout).toBe('');
  });

  it('spells out control and bidi characters a suite document carries', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const hostile = await scratchFile(
      'hostile.suite.json',
      JSON.stringify({
        suiteVersion: 1,
        scenarios: [
          {
            scenarioId: 's_hostile',
            given: { values: {} },
            expect: { ready: true },
            'sneaky\u001b': 1,
            'reorder\u202e': 2,
          },
        ],
      }),
    );
    const run = runAxiom(['test', schema, '--suite', hostile]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('<1b>');
    expect(run.stderr).toContain('<202e>');
    expect(run.stderr).not.toContain('\u001b');
    expect(run.stderr).not.toContain('\u202e');
  });

  it('spells a bidi control a streamed report carries as its JSON escape', async () => {
    // A gap detail quotes the vector's own `expected` back, so a document that declared a bidi
    // control carries it into the report. A file is data and holds the canonical bytes; stdout is
    // a terminal, so the same report reaches it escaped — a legal spelling of the same string,
    // not a different document.
    const schema = await scratchDocument('hostile-vector.json', {
      schemaId: 'demo_hostile_report',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_out', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'c_out',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_out',
          evaluateOn: 'client',
          expr: '"safe"',
          testCases: [{ caseId: 'c_hostile', values: { f_age: 1 }, expected: '\u202eEVIL' }],
        },
      ],
    });
    const file = path.join(await scratchDir(), 'report.json');
    expect(runAxiom(['test', schema, '--coverage=report', '--out', file]).status).toBe(1);
    const streamed = runAxiom(['test', schema, '--coverage=report', '--out', '-']);
    expect(streamed.status).toBe(1);
    expect(streamed.stdout).not.toContain('\u202e');
    expect(streamed.stdout).toContain('\\u202e');
    const writtenBytes = await readFile(file, 'utf8');
    expect(writtenBytes).toContain('\u202e');
    // Both streams are one report: the escape changes the spelling of a string, not its value.
    expect(JSON.parse(streamed.stdout)).toEqual(JSON.parse(writtenBytes));
    const report = JSON.parse(streamed.stdout) as {
      readonly gaps: readonly { readonly detail: string }[];
    };
    expect(report.gaps[0]?.detail).toContain('\u202e');
  });

  it('refuses a gate covered only by its items, and credits the gate\u2019s own assertion', async () => {
    // An item's PASS does not imply its gate passed: `s_unnamed` decides a FAILED gate (the name
    // item fails) while `s_minor` asserts the age item, so an item assertion cannot stand in for
    // the gate's own branch. The gap names the missing branch, not missing evidence.
    const schema = await scratchDocument('gate-only.json', {
      schemaId: 'demo_gate_cli',
      schemaVersion: 1,
      exprVersion: 1,
      primaryGateId: 'r_gate',
      fields: [
        { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_name', primitive: 'string', control: 'text' },
      ],
      messages: {
        'gate.close': { en: 'Close-out.' },
        'gate.item.age': { en: 'The adult check must pass.' },
        'gate.item.name': { en: 'A name must be chosen.' },
      },
      rules: [
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          messageKey: 'gate.close',
          expr: 'true',
          gate: {
            hard: false,
            items: [
              { itemId: 'g_age', expr: 'f_age >= 18', messageKey: 'gate.item.age' },
              { itemId: 'g_name', expr: 'present(f_name)', messageKey: 'gate.item.name' },
            ],
          },
        },
      ],
    });
    const itemsOnly = await scratchDocument('gate-items.suite.json', {
      suiteVersion: 1,
      scenarios: [
        {
          scenarioId: 's_minor',
          given: { values: { f_age: 10, f_name: 'Ada' } },
          expect: { gateItems: [{ ruleId: 'r_gate', itemId: 'g_age', outcome: 'FAIL' }] },
        },
        {
          scenarioId: 's_unnamed',
          given: { values: { f_age: 20 } },
          expect: { gateItems: [{ ruleId: 'r_gate', itemId: 'g_age', outcome: 'PASS' }] },
        },
      ],
    });
    const refused = runAxiom(['test', schema, '--suite', itemsOnly]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('has no case where a `gate` rule fires');
    expect(refused.stderr).not.toContain('has no embedded vector and no scenario assertion');

    // The gate's own outcome is the evidence that counts, and a suite states it directly.
    const gateSuite = await scratchDocument('gate.suite.json', {
      suiteVersion: 1,
      scenarios: [
        {
          scenarioId: 's_open',
          given: { values: { f_age: 20, f_name: 'Ada' } },
          expect: { rules: [{ ruleId: 'r_gate', outcome: 'PASS' }] },
        },
        {
          scenarioId: 's_closed',
          given: { values: { f_age: 10, f_name: 'Ada' } },
          expect: { rules: [{ ruleId: 'r_gate', outcome: 'FAIL' }] },
        },
      ],
    });
    const credited = runAxiom(['test', schema, '--suite', gateSuite]);
    expect(credited.status).toBe(0);
    expect(credited.stderr).not.toContain('not ready to publish');
    expect(credited.stdout).toContain('2 assertions, 2 passed, 0 failed (suite passed)');
  });

  it('names an observation that earns no credit in a line an operator can read', async () => {
    // Two `visible` rules name one field, so a hidden-field assertion witnesses neither and the
    // run reports it as a hint. A target renders as a clause — "`f_note` is hidden" — so the line
    // names it before the reason rather than making it the subject of one.
    const document = {
      schemaId: 'demo_hint_cli',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_age', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'v_one',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          expr: 'present(f_age)',
        },
        {
          ruleId: 'v_two',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          expr: 'f_age > 5',
        },
      ],
    };
    const schema = await scratchDocument('hint.json', document);
    const suite = await scratchDocument(
      'hint.suite.json',
      suiteDocument([
        { scenarioId: 's_hidden', given: { values: {} }, expect: { hiddenFields: ['f_note'] } },
      ]),
    );
    const run = runAxiom(['test', schema, '--suite', suite, '--coverage=report']);
    expect(run.status).toBe(0);
    expect(run.stderr).toContain(
      'not credited: `f_note` is hidden: observed, but proves nothing (ambiguous)',
    );
  });

  it('bounds a large failure matrix at the diagnostic cap', async () => {
    const failedAssertions = 2000;
    const cap = 5;
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const failing = suiteDocument(
      Array.from({ length: failedAssertions }, (_, index) =>
        ruleScenario(`s_${String(index)}`, 'r_age', { f_age: 20 }, 'FAIL'),
      ),
    );
    const suite = await scratchDocument('bulk.suite.json', failing);
    const out = path.join(await scratchDir(), 'bulk-report.json');
    const capped = runAxiom([
      'test',
      schema,
      '--suite',
      suite,
      '--max-diagnostics=5',
      '--out',
      out,
    ]);
    expect(capped.status).toBe(1);
    const scenarioOf = (line: string): string | undefined =>
      /scenario `(s_[0-9]+)`/u.exec(line)?.[1];
    const shown = capped.stderr
      .split('\n')
      .filter((line) => line.startsWith(`${suite}: scenario`))
      .map(scenarioOf);
    // The cap shows the first five claims, in order, and the withheld count accounts for the rest.
    expect(shown).toEqual(['s_0', 's_1', 's_2', 's_3', 's_4']);
    expect(capped.stderr).toContain(
      `… and ${String(failedAssertions - cap)} more assertion failures withheld`,
    );

    const all = runAxiom(['test', schema, '--suite', suite, '--max-diagnostics=all']);
    expect(all.status).toBe(1);
    const everyLine = all.stderr
      .split('\n')
      .filter((line) => line.startsWith(`${suite}: scenario`));
    expect(everyLine).toHaveLength(failedAssertions);

    // The bound is on the whole diagnostics stream, not on one channel of it: counting only the
    // suite's own lines would let the same matrix out through the gaps or the hint list. No line
    // of the capped run names a claim past the cap, so the withheld ones really are withheld.
    for (let index = cap; index < failedAssertions; index += 1) {
      expect(capped.stderr).not.toContain(`s_${String(index)}\``);
    }

    // The cap bounds the terminal, not the verdict: the same run's report states one gap per
    // channel — the one failed suite, and the three an uncovered rule earns — so the stored
    // report is bounded by the artifact and the suites the run named, not by how much failed.
    const report = JSON.parse(await readFile(out, 'utf8')) as {
      readonly gaps: readonly { readonly kind: string; readonly detail: string }[];
    };
    expect(report.gaps.map((gap) => gap.kind).sort()).toEqual([
      'failed_scenario',
      'no_evidence',
      'no_firing',
      'no_non_firing',
    ]);
    expect(report.gaps[0]?.detail).toContain(`${String(failedAssertions)} assertions did not hold`);
    // Two spawned runs over a 2000-assertion matrix, each paying Node start-up and a full
    // compile: a five-second default measured under a loaded workspace is not a budget. The
    // cap is the thing under test, not the wall clock.
  }, 30_000);

  it('bounds the observations that earned no credit at the same cap', async () => {
    // A hint names a target, and a row-scoped target is one per row of the record the suite
    // carried, so this channel grows with the run's data rather than with the artifact. Forty row
    // facts earn no credit — `fillable` follows visibility, enablement, writability and writers
    // together, so no one rule owns it — beside the rule nobody asserted.
    const rows = Array.from({ length: 40 }, (_, index) => ({
      f_code: `c${String(index)}`,
      f_qty: index + 1,
      f_ok: true,
    }));
    const schema = await scratchDocument('rows.json', {
      schemaId: 'demo_rows_cli',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_ok', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_qty_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_items',
          targetFieldId: 'f_qty',
          evaluateOn: 'client',
          expr: 'true',
        },
      ],
    });
    const suite = await scratchDocument(
      'rows.suite.json',
      suiteDocument([
        {
          scenarioId: 's_rows',
          given: {
            values: { f_items: rows },
            accessOverlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
          },
          expect: {
            rows: {
              f_qty: Object.fromEntries(rows.map((row) => [row.f_code, { fillable: true }])),
            },
          },
        },
      ]),
    );
    const hints = (stderr: string): string[] =>
      stderr.split('\n').filter((line) => line.includes('not credited'));
    // One hint per row fact, plus the one for the rule nobody asserted.
    const hintCount = rows.length + 1;
    const cap = 5;
    const capped = runAxiom([
      'test',
      schema,
      '--suite',
      suite,
      '--coverage=report',
      '--max-diagnostics=5',
    ]);
    expect(capped.status).toBe(0);
    expect(hints(capped.stderr)).toHaveLength(cap);
    expect(capped.stderr).toContain(
      `… and ${String(hintCount - cap)} more uncredited observations withheld`,
    );

    const out = path.join(await scratchDir(), 'report.json');
    const all = runAxiom([
      'test',
      schema,
      '--suite',
      suite,
      '--coverage=report',
      '--max-diagnostics=all',
      '--out',
      out,
    ]);
    expect(hints(all.stderr)).toHaveLength(hintCount);
    // The cap bounds the terminal, not the evidence: the report still carries every observation.
    const report = JSON.parse(await readFile(out, 'utf8')) as {
      readonly observedOnly: readonly unknown[];
    };
    expect(report.observedOnly).toHaveLength(hintCount);
  });

  it('does not publish a rule whose only non-firing vector is a deferral', async () => {
    // A client-tier deferral is proof the rule did not run, so it is a hint, never the rule's
    // non-firing branch: the same fact a suite assertion is refused credit for.
    const schema = await scratchDocument('deferred-vector.json', {
      schemaId: 'demo_deferred_vector_cli',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_x', primitive: 'integer', control: 'integer' }],
      messages: { 'validate.x': { en: 'Positive.' } },
      rules: [
        {
          ruleId: 'r_remote',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_x',
          severity: 'block',
          evaluateOn: 'server',
          messageKey: 'validate.x',
          expr: 'f_x > 0',
          testCases: [
            { caseId: 'c_fires', values: { f_x: 0 }, expected: 'FAIL' },
            { caseId: 'c_deferred', values: { f_x: 1 }, tier: 'client', expected: 'DEFERRED' },
          ],
        },
      ],
    });
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('2 cases, 2 passed, 0 failed');
    expect(run.stderr).toContain(
      'not credited: rule `r_remote`: observed, but proves nothing (deferred)',
    );
    expect(run.stderr).toContain('has no case where a `validate` rule does not fire');
    expect(run.stderr).not.toContain('has no embedded vector');
  });

  it('bounds the vector failure channel at the same cap and stores one gap per rule', async () => {
    const document = suiteOnlyDocument();
    const rules = document['rules'] as Record<string, unknown>[];
    const first = rules[0];
    if (first === undefined) throw new Error('the fixture lost its rule');
    first['testCases'] = Array.from({ length: 30 }, (_, index) => ({
      caseId: `c_${String(index)}`,
      values: { f_age: 20 },
      expected: 'FAIL',
    }));
    const schema = await scratchDocument('vector-matrix.json', document);
    const out = path.join(await scratchDir(), 'vector-report.json');
    const run = runAxiom(['test', schema, '--max-diagnostics=3', '--out', out]);
    expect(run.status).toBe(1);
    const shown = run.stderr.split('\n').filter((line) => line.includes('case c_'));
    expect(shown).toHaveLength(3);
    expect(run.stderr).toContain('more failing cases withheld');
    const report = await writtenReport(out);
    const failed = (report['gaps'] as readonly { readonly kind: string }[]).filter(
      (gap) => gap.kind === 'failed_vector',
    );
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ ruleId: 'r_age' });
  });

  it('refuses an unreadable expectation under --coverage=report and names its own gap', async () => {
    const schema = await scratchDocument('unreadable.json', {
      schemaId: 'demo_unreadable_cli',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      rules: [
        {
          ruleId: 'v_note',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          expr: 'true',
          testCases: [
            { caseId: 'c_one', values: {}, expected: 1 },
            { caseId: 'c_two', values: {}, expected: false },
          ],
        },
      ],
    });
    const run = runAxiom(['test', schema, '--coverage=report']);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('publish gap (unreadable_expectation)');
    expect(run.stderr).toContain('a `visible` rule asserts an outcome, not 1');
  });

  it('writes byte-identical --out reports, and the same bytes to stdout for --out -', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const age = await scratchDocument('age.suite.json', ageSuite());
    const name = await scratchDocument('name.suite.json', nameSuite());
    const first = path.join(await scratchDir(), 'first.json');
    const second = path.join(await scratchDir(), 'second.json');
    const args = ['test', schema, '--suite', age, '--suite', name];
    expect(runAxiom([...args, '--out', first]).status).toBe(0);
    expect(runAxiom([...args, '--out', second]).status).toBe(0);
    const firstBytes = await readFile(first, 'utf8');
    expect(firstBytes).toBe(await readFile(second, 'utf8'));
    // The stored report is the verdict and the evidence behind it, in one spelling each; the run
    // transcript a terminal reads is not part of it.
    expect(Object.keys(JSON.parse(firstBytes) as object).sort()).toEqual([
      'behaviorHash',
      'coverage',
      'datasetHashes',
      'environment',
      'environmentHash',
      'evidenceHash',
      'observedOnly',
      'ready',
    ]);
    const streamed = runAxiom([...args, '--out', '-']);
    expect(streamed.status).toBe(0);
    // stdout carries the report and nothing else; the human summary moved to stderr.
    expect(streamed.stdout).toBe(firstBytes);
    expect(streamed.stderr).toContain('2 assertions, 2 passed, 0 failed (suite passed)');
  });

  it('writes the gaps of an unready run, and not its transcript', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const age = await scratchDocument('age.suite.json', ageSuite());
    const out = path.join(await scratchDir(), 'report.json');
    const run = runAxiom(['test', schema, '--suite', age, '--coverage=report', '--out', out]);
    expect(run.status).toBe(0);
    const report = await writtenReport(out);
    expect(report['ready']).toBe(false);
    expect(report['gaps']).toEqual([
      {
        kind: 'no_evidence',
        ruleId: 'r_name',
        path: '$.rules[1].testCases',
        detail:
          '`r_name` has no embedded vector and no scenario assertion; requires one firing and one non-firing case to publish (a validate rule fires FAIL)',
      },
    ]);
    expect(report).not.toHaveProperty('vectors');
    expect(report).not.toHaveProperty('suites');
  });

  it('refuses an --out that names a table the run read', async () => {
    // The report is written beside every document the run judged. Replacing one of them would
    // destroy the table the artifact's own evidence is bound to, so the destination is refused.
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const table = await scratchDocument('region.table.json', {
      tableId: 't_region',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['AU', 'NZ'],
    });
    const before = await readFile(table, 'utf8');
    const run = runAxiom(['test', schema, '--dataset', table, '--out', table]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('would replace an input document');
    expect(await readFile(table, 'utf8')).toBe(before);
  });

  it('refuses a suite file it cannot read as a misuse', async () => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const run = runAxiom(['test', schema, '--suite', path.join(await scratchDir(), 'absent.json')]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('cannot read');
  });

  it.each([
    {
      name: 'an unknown coverage mode',
      args: ['--coverage=sometimes'],
      expected: '--coverage is `require` or `report`, not `sometimes`',
    },
    {
      name: 'a repeated coverage mode',
      args: ['--coverage=require', '--coverage=report'],
      expected: '--coverage takes one value, but was given more than once',
    },
  ])('refuses $name with the flag and its accepted values', async ({ args, expected }) => {
    const schema = await scratchDocument('suite-only.json', suiteOnlyDocument());
    const run = runAxiom(['test', schema, ...args]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain(expected);
  });

  it('names every test option in its usage line', () => {
    const run = runAxiom(['test', '--help']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('axiom-cli test <schema.json|schema.yaml>');
    expect(run.stdout).toContain('[--suite <file>]...');
    expect(run.stdout).toContain('[--coverage=require|report]');
    expect(run.stdout).toContain('[--out <file>]');
  });
});

describe('the compiled artifact the CLI runs', () => {
  it('is the file a packed install ships', async () => {
    // The generated bin path, resolved the way the package manifest declares it.
    const manifest: unknown = JSON.parse(
      await readFile(path.resolve(import.meta.dirname, '..', '..', 'package.json'), 'utf8'),
    );
    expect(manifest).toMatchObject({ bin: { 'axiom-cli': './dist/cli.js' } });
    expect(cliPath.endsWith(path.join('dist', 'cli.js'))).toBe(true);
    expect(runAxiom(['--help']).status).toBe(0);
  });
});

describe('the CLI refuses a gap the run could not execute', () => {
  /**
   * Every publish gap's exit classification, stated as a total record so a new kind is a
   * typecheck failure rather than a default that silently reports a run nobody could perform.
   *
   * A device artifact is a failed claim: `axiom-cli test` cannot verify one (its server rules are
   * deferred stubs and its cases do not travel), so the command exits non-zero and prints the
   * refusal instead of a readiness claim. The same holds for a run whose evidence failed,
   * whose suite was refused, or whose table could not answer.
   */
  const REFUSED: Record<PublishGapKind, boolean> = {
    no_evidence: false,
    no_firing: false,
    no_non_firing: false,
    unreadable_expectation: true,
    failed_vector: true,
    failed_scenario: true,
    invalid_suite: true,
    stale_behavior: true,
    stale_dataset: true,
    client_artifact: true,
    conflicting_environment: true,
  };

  it.each(Object.entries(REFUSED))('classifies %s as refused=%s', (kind, refused) => {
    expect(isFailedClaim({ kind: kind as PublishGapKind, path: '$', detail: 'x' })).toBe(refused);
  });
});
