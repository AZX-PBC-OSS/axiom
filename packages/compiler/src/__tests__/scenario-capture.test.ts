import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { EvaluationEnv, EvaluationInput, LookupPort } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import {
  captureScenario,
  compile,
  parseScenarioSuite,
  runScenarioSuite,
} from '@azx-pbc/axiom-compiler';
import type { CaptureResult, ScenarioSuiteReport } from '@azx-pbc/axiom-compiler';
import { compiledScenarioSchema, TABLES_V2 } from './scenario-fixture.js';

/**
 * Capturing a record as a suite that replays.
 *
 * The capture is the seam between one evaluated record and the evidence a publisher reads, so
 * these tests pin the two facts that make it evidence at all: the report is derived from the
 * same triple the suite replays, and the targets are the caller's rather than everything the
 * evaluation observed.
 */

const OVERLAY = {
  accessVersion: 1,
  defaultAccess: 'read_write' as const,
  rules: [],
};

const ENV: EvaluationEnv = { tier: 'server' };

/** The record the captures read: an adult, named, with one measured row. */
const INPUT: EvaluationInput = {
  values: {
    f_age: 30,
    f_name: 'Ada',
    f_items: [{ f_code: 'a', f_qty: 3, f_ok: true }],
  },
  overlay: OVERLAY,
};

/** The capture, failing loudly with its refusals when it refused. */
function captured(result: CaptureResult): Extract<CaptureResult, { ok: true }> {
  if (!result.ok) throw new Error(`the capture was refused: ${JSON.stringify(result.diagnostics)}`);
  return result;
}

/** The report a suite replays to. */
function replay(result: CaptureResult): ScenarioSuiteReport {
  const capture = captured(result);
  return runScenarioSuite(compiledScenarioSchema(), capture.suite);
}

describe('capturing a record as a suite', () => {
  it('writes a closed suite the parser reads and the runner replays', () => {
    const result = captured(
      captureScenario(compiledScenarioSchema(), INPUT, ENV, {
        scenarioId: 's_captured',
        description: 'an adult with one measured row',
        targets: [
          { kind: 'rule', ruleId: 'r_age' },
          { kind: 'rule', ruleId: 'r_qty', rowKey: 'a' },
          { kind: 'gateItem', ruleId: 'r_gate', itemId: 'g_age' },
          { kind: 'computed', fieldId: 'f_total' },
        ],
      }),
    );
    const report = runScenarioSuite(compiledScenarioSchema(), result.suite);
    expect(report.status).toBe('passed');
    if (report.status === 'invalid') return;
    const scenario = report.scenarios[0];
    expect(scenario?.status).toBe('passed');
    expect(scenario?.assertions.every((assertion) => assertion.passed)).toBe(true);
    // Every captured assertion is evidence: a capture of credited observations mints publish
    // evidence, and says nothing is uncredited.
    expect(
      scenario?.assertions.map((assertion) =>
        assertion.passed ? assertion.credit.coverageEligible : false,
      ),
    ).toEqual([true, true, true, true]);
    expect(result.observedOnly).toEqual([]);
  });

  it('records a capture whose observations earn credit with no refusal', () => {
    // The control for the uncredited cases below: a capture of an observation that decides a
    // branch states no refusal at all.
    const result = captured(
      captureScenario(compiledScenarioSchema(), INPUT, ENV, {
        scenarioId: 's_credited',
        targets: [{ kind: 'rule', ruleId: 'r_age' }],
      }),
    );
    expect(result.observedOnly).toEqual([]);
    const report = replay(result);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    const assertion = report.scenarios[0]?.assertions[0];
    expect(assertion?.passed && assertion.credit.coverageEligible).toBe(true);
  });

  it('serialises to canonical text that re-reads byte for byte', () => {
    const result = captured(
      captureScenario(compiledScenarioSchema(), INPUT, ENV, {
        scenarioId: 's_text',
        targets: [{ kind: 'rule', ruleId: 'r_age' }],
      }),
    );
    expect(canonicalizeRestricted(JSON.parse(result.text))).toBe(result.text);
    const parsed = parseScenarioSuite(result.text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(canonicalizeRestricted(parsed.suite.scenarios.at(0)?.input.values)).toBe(
      canonicalizeRestricted(INPUT.values),
    );
  });

  it('keeps a hostile record value as data in the canonical capture text', () => {
    const value = "=cmd|' /C calc'!A0 <script>alert(1)</script> \u202E";
    const result = captured(
      captureScenario(
        compiledScenarioSchema(),
        { ...INPUT, values: { ...INPUT.values, f_name: value } },
        ENV,
        { scenarioId: 's_hostile', targets: [{ kind: 'rule', ruleId: 'r_age' }] },
      ),
    );
    expect(result.suite.scenarios[0]?.input.values?.['f_name']).toBe(value);
    // The text is canonical JSON, not HTML or a spreadsheet cell: the value's characters are
    // JSON-escaped where JSON needs it and left literal where it does not, so it re-reads as the
    // same string. A host that renders the text escapes it for the sink it renders.
    expect(result.text).toContain(JSON.stringify(value));
    const parsed = parseScenarioSuite(result.text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.suite.scenarios[0]?.input.values?.['f_name']).toBe(value);
  });

  it('derives the report hash the runner records for the same artifact, input and environment', () => {
    const result = captured(
      captureScenario(compiledScenarioSchema(), INPUT, ENV, {
        scenarioId: 's_hash',
        targets: [{ kind: 'rule', ruleId: 'r_age' }],
      }),
    );
    const report = replay(result);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(result.reportHash).toBe(report.scenarios[0]?.reportHash);
    // The capture takes no report argument: the signature is the compiled artifact, the
    // record, its environment and the capture options.
    expect(captureScenario.length).toBe(4);
  });

  it('captures a hidden field as the visible rule that refused it', () => {
    const result = captured(
      captureScenario(
        compiledScenarioSchema(),
        { values: { f_age: null, f_name: 'Ada', f_items: [] }, overlay: OVERLAY },
        ENV,
        { scenarioId: 's_hidden', targets: [{ kind: 'hiddenField', fieldId: 'f_note' }] },
      ),
    );
    const report = replay(result);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    const scenario = report.scenarios[0];
    expect(scenario?.status).toBe('passed');
    expect(scenario?.assertions[0]?.passed && scenario.assertions[0].credit).toEqual({
      coverageEligible: true,
      subject: { kind: 'rule', ruleId: 'r_note_visible' },
      fired: false,
    });
  });

  it('refuses a record whose values the artifact does not declare', () => {
    // The captured document is checked against the artifact before it is returned: a suite
    // naming an undeclared field would replay as an invalid suite, not as evidence.
    const result = captureScenario(
      compiledScenarioSchema(),
      { values: { f_age: 30, f_other: 'x' }, overlay: OVERLAY },
      ENV,
      { scenarioId: 's_foreign', targets: [{ kind: 'rule', ruleId: 'r_age' }] },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.scenarios[0].given.values.f_other',
      }),
    ]);
  });

  it('records a target whose observation proves nothing, and says why', () => {
    // A capture is a recording: the deferred observation is written down and reported as
    // uncredited rather than refused, so the replay states the same evidence the run saw.
    const result = captured(
      captureScenario(
        compiledScenarioSchema(),
        INPUT,
        { tier: 'client' },
        { scenarioId: 's_deferred', targets: [{ kind: 'rule', ruleId: 'r_server' }] },
      ),
    );
    expect(result.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'r_server' }, refusal: 'deferred' },
    ]);
    const report = replay(result);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.scenarios[0]?.reportHash).toBe(result.reportHash);
    const assertion = report.scenarios[0]?.assertions[0];
    // The recorded assertion holds — the run did report `DEFERRED` — and proves no branch.
    expect(assertion?.passed && assertion.credit).toEqual({
      coverageEligible: false,
      refusal: 'deferred',
    });
  });

  it('refuses a record whose access is a resolved projection the suite cannot carry', () => {
    // The suite states access as an overlay. A record evaluated under a flattened projection
    // would replay under no access at all, and the capture's hash would then bind an
    // evaluation the suite contradicts instead of one it replays.
    const result = captureScenario(
      compiledScenarioSchema(),
      {
        values: { f_age: 30, f_name: 'Ada', f_items: [] },
        access: [{ fieldId: 'f_age', access: 'hidden' }],
      },
      ENV,
      { scenarioId: 's_access', targets: [{ kind: 'rule', ruleId: 'r_age' }] },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.scenarios[0].given',
        detail: expect.stringContaining('resolved access projection'),
      }),
    ]);
  });

  it('refuses an access version without an overlay the suite could carry it in', () => {
    const result = captureScenario(
      compiledScenarioSchema(),
      { values: INPUT.values },
      { tier: 'server', accessVersion: 7 },
      { scenarioId: 's_version', targets: [{ kind: 'rule', ruleId: 'r_age' }] },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.scenarios[0].given',
        detail: expect.stringContaining('accessVersion'),
      }),
    ]);
  });

  it('replays an explicit zero access version, which is already the suite default', () => {
    const result = captured(
      captureScenario(
        compiledScenarioSchema(),
        { values: INPUT.values },
        { tier: 'server', accessVersion: 0 },
        { scenarioId: 's_zero_version', targets: [{ kind: 'rule', ruleId: 'r_age' }] },
      ),
    );
    const report = replay(result);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.scenarios[0]?.reportHash).toBe(result.reportHash);
  });

  it('replays an access overlay the record stated, to the hash it bound', () => {
    // The positive control for the refusal above: the overlay is a member a suite carries, and
    // the replay reaches the same digest because the same access answered both evaluations. The
    // hidden field is one no rule reads, so the submission still carries every supplied value.
    const result = captured(
      captureScenario(
        compiledScenarioSchema(),
        {
          values: { f_age: 30, f_name: 'Ada', f_items: [] },
          overlay: {
            accessVersion: 2,
            defaultAccess: 'read_write',
            rules: [{ kind: 'exact', match: 'f_note', access: 'hidden' }],
          },
        },
        ENV,
        { scenarioId: 's_overlay', targets: [{ kind: 'rule', ruleId: 'r_age' }] },
      ),
    );
    const report = replay(result);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.scenarios[0]?.reportHash).toBe(result.reportHash);
  });

  it('refuses a record whose decision reads a value the submission withholds', () => {
    // `f_name` is hidden by the overlay, so the submission does not carry it — but `d_label`
    // reads it. Writing the exported record would decide `unnamed` where the caller's record
    // decided `named`, so the suite could not replay the hash a capture would return. The
    // capture refuses rather than committing either the hidden value or a different decision.
    const result = captureScenario(
      compiledScenarioSchema(),
      {
        values: { f_age: 30, f_name: 'Ada', f_items: [] },
        overlay: {
          accessVersion: 2,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_name', access: 'hidden' }],
        },
      },
      ENV,
      { scenarioId: 's_withheld', targets: [{ kind: 'rule', ruleId: 'r_age' }] },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.scenarios[0].given.values',
        detail: expect.stringContaining('withholds a value this record decides on'),
      }),
    ]);
  });

  it('omits a withheld value no rule reads instead of committing it', () => {
    // The overlay hides `f_note`, which nothing reads, so the projected record is stable: the
    // capture records it, the hidden value never reaches the committed text, and the replay
    // reaches the same digest.
    const result = captured(
      captureScenario(
        compiledScenarioSchema(),
        {
          values: { f_age: 30, f_name: 'Ada', f_note: 'do not commit me', f_items: [] },
          overlay: {
            accessVersion: 2,
            defaultAccess: 'read_write',
            rules: [{ kind: 'exact', match: 'f_note', access: 'hidden' }],
          },
        },
        ENV,
        { scenarioId: 's_omitted', targets: [{ kind: 'rule', ruleId: 'r_age' }] },
      ),
    );
    expect(result.text).not.toContain('do not commit me');
    const document = JSON.parse(result.text) as {
      scenarios: { given: { values: Record<string, unknown> } }[];
    };
    expect(document.scenarios[0]?.given.values).not.toHaveProperty('f_note');
    const report = replay(result);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.scenarios[0]?.reportHash).toBe(result.reportHash);
  });

  it('omits a redacted value no rule reads instead of committing it', () => {
    // `redacted` is the host stating which targets the server withheld. The projection drops the
    // value, so the committed text cannot carry it; nothing reads it, so the replay is unchanged.
    const result = captured(
      captureScenario(
        compiledScenarioSchema(),
        {
          values: { f_age: 30, f_name: 'Ada', f_note: 'redacted secret', f_items: [] },
          overlay: OVERLAY,
          redacted: [{ fieldId: 'f_note' }],
        },
        ENV,
        { scenarioId: 's_redacted', targets: [{ kind: 'rule', ruleId: 'r_age' }] },
      ),
    );
    expect(result.text).not.toContain('redacted secret');
    const document = JSON.parse(result.text) as {
      scenarios: { given: { values: Record<string, unknown> } }[];
    };
    expect(document.scenarios[0]?.given.values).not.toHaveProperty('f_note');
    const report = replay(result);
    if (report.status === 'invalid') throw new Error(JSON.stringify(report.diagnostics));
    expect(report.scenarios[0]?.reportHash).toBe(result.reportHash);
  });

  it('refuses a target whose computed value the submission withholds', () => {
    // The writer's result is still computed, but the redaction keeps `f_label` out of the
    // submission, so a `computed` expectation would put the withheld value in the file.
    const result = captureScenario(
      compiledScenarioSchema(),
      {
        values: { f_age: 30, f_name: 'Ada', f_items: [] },
        overlay: OVERLAY,
        redacted: [{ fieldId: 'f_label' }],
      },
      ENV,
      { scenarioId: 's_withheld_target', targets: [{ kind: 'computed', fieldId: 'f_label' }] },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.targets[0]',
        detail: expect.stringContaining('withholds `f_label`'),
      }),
    ]);
  });

  it('refuses an item writer’s value when the submission withholds the row member', () => {
    // The writer computes one value per row, and an access rule hides that member under an
    // `exclude` policy, so the submission carries the rows without it. A capture cannot prove the
    // value it would write is one the record exports.
    const custom = compile(
      JSON.stringify({
        schemaId: 'demo_withheld_row_value',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_items',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_code' },
            fields: [
              { fieldId: 'f_code', primitive: 'string', control: 'text' },
              { fieldId: 'f_secret', primitive: 'string', control: 'text', onHide: 'exclude' },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'c_secret',
            kind: 'compute',
            scope: 'item',
            fieldId: 'f_items',
            targetFieldId: 'f_secret',
            evaluateOn: 'client',
            expr: '$it.f_code',
          },
        ],
      }),
    );
    if (!custom.ok) throw new Error(JSON.stringify(custom.diagnostics));
    const result = captureScenario(
      custom.schema,
      {
        values: { f_items: [{ f_code: 'a' }] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_secret', access: 'hidden' }],
        },
      },
      ENV,
      { scenarioId: 's_row_secret', targets: [{ kind: 'rule', ruleId: 'c_secret', rowKey: 'a' }] },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.targets[0]',
        detail: expect.stringContaining('withholds `f_items.f_secret`'),
      }),
    ]);
  });

  it('refuses a target the artifact does not declare', () => {
    const result = captureScenario(compiledScenarioSchema(), INPUT, ENV, {
      scenarioId: 's_unknown',
      targets: [{ kind: 'rule', ruleId: 'r_missing' }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCENARIOS_INVALID',
        path: '$.targets[0]',
        detail: expect.stringContaining('no rule `r_missing`'),
      }),
    ]);
  });

  it('refuses a visible field named as a hidden one', () => {
    const result = captureScenario(compiledScenarioSchema(), INPUT, ENV, {
      scenarioId: 's_visible',
      targets: [{ kind: 'hiddenField', fieldId: 'f_age' }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ detail: expect.stringContaining('is visible') }),
    ]);
  });

  it('refuses to write a suite that asserts nothing', () => {
    const result = captureScenario(compiledScenarioSchema(), INPUT, ENV, {
      scenarioId: 's_empty',
      targets: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // The captured document is read back by the parser, so an empty expectation is refused
    // here in the parser's own words rather than shipped as a suite that cannot pass.
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'SCENARIOS_INVALID', path: '$.scenarios[0].expect' }),
    ]);
  });

  it('replays a version-mismatched table to the same stale evidence and hash', () => {
    // The rule read the pinned table through a store serving another version, so it decided
    // `UNKNOWN`: the capture records the observation, names the case uncredited, and the replay
    // reproduces both the report hash and the refusal. Nothing counts as a branch.
    const result = captured(
      captureScenario(
        compiledScenarioSchema(),
        {
          values: { f_age: 30, f_name: 'Ada', f_region: 'AU', f_items: [] },
          overlay: OVERLAY,
        },
        { tier: 'server', lookup: new MemoryLookupStore(TABLES_V2) },
        { scenarioId: 's_stale_table', targets: [{ kind: 'rule', ruleId: 'r_region' }] },
      ),
    );
    expect(result.observedOnly).toEqual([
      { target: { kind: 'rule', ruleId: 'r_region' }, refusal: 'undecided' },
    ]);
    const report = runScenarioSuite(compiledScenarioSchema(), result.suite, {
      datasets: TABLES_V2,
    });
    expect(report.status).toBe('passed');
    if (report.status === 'invalid') return;
    expect(report.scenarios[0]?.reportHash).toBe(result.reportHash);
    // The replay's own assertion states the undecided observation and earns no branch.
    const assertion = report.scenarios[0]?.assertions[0];
    expect(assertion?.passed && assertion.credit).toEqual({
      coverageEligible: false,
      refusal: 'undecided',
    });
    // The suite also states the table it read, so the replay is judged under the same data.
    const document = JSON.parse(result.text) as {
      scenarios: { given: { datasets?: readonly string[] } }[];
    };
    expect(document.scenarios[0]?.given.datasets).toEqual(['t_region']);
  });

  it('states the tables the record depended on', () => {
    const result = captured(
      captureScenario(
        compiledScenarioSchema(),
        {
          values: { f_age: 30, f_name: 'Ada', f_region: 'AU', f_items: [] },
          overlay: OVERLAY,
        },
        {
          tier: 'server',
          lookup: tableStore(),
        },
        { scenarioId: 's_table', targets: [{ kind: 'rule', ruleId: 'r_region' }] },
      ),
    );
    const document = JSON.parse(result.text) as {
      scenarios: { given: { datasets?: readonly string[] } }[];
    };
    expect(document.scenarios[0]?.given.datasets).toEqual(['t_region']);
  });
});

/** The fixture's set table, as the host store the capture evaluated with. */
function tableStore(): LookupPort {
  return new MemoryLookupStore([
    {
      tableId: 't_region',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['AU', 'NZ'],
    },
  ]);
}
