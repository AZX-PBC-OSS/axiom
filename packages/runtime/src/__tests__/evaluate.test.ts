import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it, vi } from 'vitest';
import {
  artifactBehaviour,
  canonicalizeRestricted,
  evaluate,
  exportSubmission,
  gateItemsOf,
  inspectDeps,
  parseRestrictedJson,
  sha256Hex,
} from '@azx-pbc/axiom-runtime';
import { restrictedCanonicalizations } from '@azx-pbc/axiom-runtime/testing';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationReport,
  ExprNode,
  LookupPort,
} from '@azx-pbc/axiom-runtime';

/**
 * A hang guard for the Python oracle child, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 60_000 });

const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const corpus = path.join(repoRoot, 'spec/corpus/walking-skeleton');

interface Vector {
  readonly vectorId: string;
  readonly input: Parameters<typeof evaluate>[1];
  readonly env: Parameters<typeof evaluate>[2];
  readonly expectedReport: EvaluationReport;
}

function readJson(target: string): unknown {
  return parseRestrictedJson(readFileSync(target, 'utf8'));
}

function fixture(rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 'test_schema',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_absent_flag', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
    rules,
  };
}

function validateRule(expr: ExprNode, fieldId = 'f_amount'): CompiledRule {
  return {
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.check',
    expr,
  };
}

/** A report body without `reportHash`, which the hash is computed over. */
function reportBody(report: EvaluationReport): Record<string, unknown> {
  const body: Record<string, unknown> = { ...report };
  delete body['reportHash'];
  return body;
}

/** The clauses the manifest registers for one vector; the manifest is the authority. */
function registeredClauses(vectorId: string): readonly string[] {
  const manifest = readJson(path.join(repoRoot, 'spec/corpus/manifest.json'));
  if (typeof manifest !== 'object' || manifest === null || !('vectors' in manifest)) {
    throw new Error('the corpus manifest is not an object with `vectors`');
  }
  const entries = (manifest as { readonly vectors: readonly unknown[] }).vectors;
  const entry = entries.find(
    (candidate): candidate is { readonly vectorId: string; readonly clauses: readonly string[] } =>
      typeof candidate === 'object' &&
      candidate !== null &&
      (candidate as { readonly vectorId?: unknown }).vectorId === vectorId,
  );
  if (entry === undefined) throw new Error(`the manifest registers no ${vectorId}`);
  return entry.clauses;
}

describe('walking-skeleton golden corpus', () => {
  const schema = readJson(path.join(corpus, 'basic.schema.json')) as CompiledSchema;
  const vector = readJson(path.join(corpus, 'basic.vector.json')) as Vector;

  it('reproduces the golden report byte for byte', () => {
    const report = evaluate(schema, vector.input, vector.env);
    expect(canonicalizeRestricted(report)).toBe(canonicalizeRestricted(vector.expectedReport));
    expect(report.reportHash).toBe(vector.expectedReport.reportHash);
  });

  it('computes reportHash over the report with reportHash absent', () => {
    const report = evaluate(schema, vector.input, vector.env);
    expect(sha256Hex(canonicalizeRestricted(reportBody(report)))).toBe(report.reportHash);
  });

  it('is reproduced by the independent Python oracle', () => {
    const oracle = path.join(repoRoot, 'spec/corpus/tools/compute_golden_hash.py');
    const run = spawnSync('python3', [oracle], { encoding: 'utf8' });
    expect(run.error).toBeUndefined();
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain(vector.expectedReport.reportHash);
  });

  it('cites clauses that the normative specification defines', () => {
    const semantics = path.join(repoRoot, 'spec/semantics');
    const defined = new Set<string>();
    for (const name of readdirSync(semantics)) {
      if (!name.endsWith('.md')) continue;
      for (const match of readFileSync(path.join(semantics, name), 'utf8').matchAll(
        /^\[([A-Z]+-\d+\.\d+\.\d+)\]/gm,
      )) {
        defined.add(match[1] ?? '');
      }
    }
    const clauses = registeredClauses(vector.vectorId);
    expect(clauses.length).toBeGreaterThan(0);
    for (const clause of clauses) {
      expect(defined.has(clause), `${clause} is not a clause of spec/semantics`).toBe(true);
    }
  });

  it('honours the closed report contract it shares with the metaschema', () => {
    const validator = new Validator(
      readJson(path.join(repoRoot, 'spec/metaschema/report.v1.json')) as Schema,
      '2020-12',
      false,
    );
    const result = validator.validate(evaluate(schema, vector.input, vector.env));
    expect(result.valid, JSON.stringify(result.errors)).toBe(true);
  });

  it('declares a schema document the closed schema metaschema accepts', () => {
    const validator = new Validator(
      readJson(path.join(repoRoot, 'spec/metaschema/schema.v1.json')) as Schema,
      '2020-12',
      false,
    );
    const result = validator.validate(schema);
    expect(result.valid, JSON.stringify(result.errors)).toBe(true);
  });

  it('is deterministic and never mutates its input', () => {
    const before = JSON.stringify(vector.input);
    const first = evaluate(schema, vector.input, vector.env);
    const second = evaluate(schema, vector.input, vector.env);
    expect(canonicalizeRestricted(first)).toBe(canonicalizeRestricted(second));
    expect(JSON.stringify(vector.input)).toBe(before);
  });

  it('reports every field it read, with the access it resolved', () => {
    const report = evaluate(schema, vector.input, vector.env);
    const projected = new Map(report.access.map((entry) => [entry.fieldId, entry.access]));
    expect(projected.get('f_secret')).toBe('write_only');
    expect(projected.get('f_total')).toBe('read_only');
    expect(projected.get('f_measure_c')).toBe('read_only');
    expect(report.access.map((entry) => entry.fieldId)).toEqual(
      report.access.map((entry) => entry.fieldId).toSorted(),
    );
  });
});

describe('artifactBehaviour', () => {
  const accepts: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

  it('reports the hashes an evaluation binds into its report', () => {
    // A report and a diff must agree about what a schema does; deriving both from this one
    // function is what keeps a changed rule from going unreported.
    const schema = fixture([validateRule(accepts)]);
    const report = evaluate(schema, { values: { f_amount: '1' } }, {});
    const behaviour = artifactBehaviour(schema);
    expect(behaviour.behaviorHash).toBe(report.behaviorHash);
    expect(behaviour.rules).toEqual([{ ruleId: 'r_check', ruleHash: report.rules[0]?.ruleHash }]);
  });

  it('ignores embedded vectors but not a rule that means something else', () => {
    // the hash covers identity and meaning, so a vector — which is not
    // behaviour — must not move the hash a gate override was approved against.
    const withVector: CompiledRule = {
      ...validateRule(accepts),
      testCases: [{ caseId: 'c_any', values: {}, expected: 'PASS' }],
    };
    const rejected = validateRule({ kind: 'literal', domain: 'boolean', value: false });
    expect(artifactBehaviour(fixture([withVector])).behaviorHash).toBe(
      artifactBehaviour(fixture([validateRule(accepts)])).behaviorHash,
    );
    expect(artifactBehaviour(fixture([rejected])).behaviorHash).not.toBe(
      artifactBehaviour(fixture([validateRule(accepts)])).behaviorHash,
    );
  });

  it('covers a money field’s declared currency and scale, in fieldId order', () => {
    const money = (fieldId: string, currency: string, scale: number): CompiledField => ({
      fieldId,
      primitive: 'money',
      control: 'money',
      currency,
      scale,
    });
    const moneySchema = (fields: readonly CompiledField[]): CompiledSchema => ({
      schemaId: 'test_money_behaviour',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [validateRule(accepts, 'f_amount')],
    });
    const usd = money('f_amount', 'USD', 2);
    const eur = money('f_amount', 'EUR', 2);
    const other = money('f_other', 'USD', 2);

    // A different declared domain is a different behaviour, even with identical rules.
    expect(artifactBehaviour(moneySchema([usd])).behaviorHash).not.toBe(
      artifactBehaviour(moneySchema([eur])).behaviorHash,
    );
    // Declaration order is not behaviour: the entries are sorted by `fieldId`.
    expect(artifactBehaviour(moneySchema([usd, other])).behaviorHash).toBe(
      artifactBehaviour(moneySchema([other, usd])).behaviorHash,
    );
    // A money array item's domain travels with the array's `fieldId`.
    const arrayItem = (currency: string): CompiledField => ({
      fieldId: 'f_amounts',
      primitive: 'array',
      items: { primitive: 'money', currency, scale: 2 },
    });
    expect(artifactBehaviour(moneySchema([arrayItem('USD')])).behaviorHash).not.toBe(
      artifactBehaviour(moneySchema([arrayItem('EUR')])).behaviorHash,
    );
  });

  it('keeps its pin when only presentation changes', () => {
    // Every presentation member is named once, so a relabelled form keeps the hash an
    // approval was taken against rather than reporting a behaviour change it did not make.
    const schema = fixture([validateRule(accepts)]);
    const relabelled: CompiledSchema = {
      ...schema,
      locales: ['en', 'fr'],
      defaultLocale: 'en',
      titleKey: 'title.form',
      layout: [{ kind: 'divider' }],
      messages: {
        'm.check': { en: { source: 'Check.', nodes: [{ kind: 'content', value: 'Check.' }] } },
      },
      fields: schema.fields.map((field) => ({ ...field, labelKey: 'label.form' })),
      rules: (schema.rules ?? []).map((rule) => ({
        ...rule,
        testCases: [{ caseId: 'c_one', values: {}, expected: 'PASS' }],
      })),
    };
    expect(artifactBehaviour(relabelled).behaviorHash).toBe(artifactBehaviour(schema).behaviorHash);
  });
});

describe('evaluate outcome handling', () => {
  it('marks a server-tier rule DEFERRED on the client and reports why', () => {
    const schema = fixture([
      {
        ruleId: 'r_server',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'server',
        messageKey: 'validate.server',
        expr: { kind: 'literal', domain: 'boolean', value: true },
      },
    ]);
    const client = evaluate(schema, { values: {} }, { tier: 'client' });
    expect(client.rules[0]?.status).toBe('DEFERRED');
    expect(client.diagnostics).toEqual([
      {
        code: 'DEFERRED_SERVER_CHECK',
        severity: 'info',
        messageKey: 'runtime.deferred_server_check',
        ruleId: 'r_server',
      },
    ]);
    const server = evaluate(schema, { values: {} }, { tier: 'server' });
    expect(server.rules[0]?.status).toBe('PASS');
    expect(server.status).toBe('PASS');
  });

  it('reports a validate rule that cannot read its input as UNKNOWN, not as a violation', () => {
    const schema = fixture([
      validateRule({
        kind: 'compare',
        op: '>',
        args: [
          { kind: 'path', path: 'f_amount' },
          { kind: 'literal', domain: 'decimal', value: '0' },
        ],
      }),
    ]);
    const report = evaluate(schema, { values: {} }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.status).toBe('UNKNOWN');
    expect(report.diagnostics).toEqual([]);
  });

  it('writes null and undetermined for a compute rule it could not decide', () => {
    const schema = fixture([
      {
        ruleId: 'r_compute',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_amount',
        evaluateOn: 'client',
        expr: {
          kind: 'compare',
          op: '>',
          args: [
            { kind: 'path', path: 'f_amount' },
            { kind: 'literal', domain: 'decimal', value: '0' },
          ],
        },
      },
    ]);
    const report = evaluate(schema, { values: {} }, {});
    expect(report.rules[0]).toMatchObject({ status: 'UNKNOWN', value: null });
  });

  it('applies a computed default only while no override record is active', () => {
    const schema: CompiledSchema = {
      schemaId: 'test_default',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_source', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_default', primitive: 'decimal', control: 'decimal' },
        {
          fieldId: 'f_override',
          primitive: 'record',
          fields: [{ fieldId: 'f_override_reason', primitive: 'string', control: 'text' }],
        },
      ],
      rules: [
        {
          ruleId: 'r_default',
          kind: 'defaultCompute',
          scope: 'field',
          fieldId: 'f_default',
          overrideFieldId: 'f_override',
          evaluateOn: 'client',
          expr: { kind: 'path', path: 'f_source' },
        },
      ],
    };

    const computed = evaluate(schema, { values: { f_source: '5' } }, {});
    expect(computed.rules[0]).toMatchObject({ status: 'PASS', value: '5' });
    expect(computed.access.map((entry) => entry.fieldId)).toEqual([
      'f_default',
      'f_override',
      'f_source',
    ]);

    const overridden = evaluate(
      schema,
      {
        values: {
          f_source: '5',
          f_default: '9',
          f_override: { f_override_reason: 'measured by hand' },
        },
      },
      {},
    );
    expect(overridden.rules[0]).toMatchObject({ status: 'PASS', value: '9' });

    // An override record the runtime may not read means it cannot tell whether the
    // default applies, so the rule fails closed instead of applying it.
    const unreadable = evaluate(
      schema,
      {
        values: { f_source: '5', f_override: { f_override_reason: 'measured by hand' } },
        access: [{ fieldId: 'f_override', access: 'write_only' }],
      },
      {},
    );
    expect(unreadable.rules[0]).toMatchObject({
      status: 'UNKNOWN',
      value: null,
    });
    expect(unreadable.diagnostics.map((entry) => entry.code)).toEqual(['ACCESS_DENIED']);
  });

  it.each([
    {
      label: 'false',
      companion: { fieldId: 'f_override', primitive: 'boolean', control: 'switch' },
      value: false,
    },
    {
      label: 'zero',
      companion: { fieldId: 'f_override', primitive: 'integer', control: 'integer' },
      value: 0,
    },
    {
      label: 'an empty string',
      companion: { fieldId: 'f_override', primitive: 'string', control: 'text' },
      value: '',
    },
  ] as const)(
    'treats $label as an active override, not as an absent one',
    ({ companion, value }) => {
      const schema: CompiledSchema = {
        schemaId: 'test_default_falsy_override',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_default', primitive: 'string', control: 'text' }, companion],
        rules: [
          {
            ruleId: 'r_default',
            kind: 'defaultCompute',
            scope: 'field',
            fieldId: 'f_default',
            overrideFieldId: 'f_override',
            evaluateOn: 'client',
            expr: { kind: 'literal', domain: 'string', value: 'computed' },
          },
        ],
      };

      const report = evaluate(schema, { values: { f_default: 'kept', f_override: value } }, {});
      expect(report.rules[0]).toMatchObject({ status: 'PASS', value: 'kept' });
    },
  );

  it('blocks a gate whose item is undetermined and reports every declared item', () => {
    const schema = fixture([
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: 'gate.close',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        gate: {
          hard: true,
          items: [
            { itemId: 'i_ok', expr: { kind: 'path', path: 'f_flag' }, messageKey: 'gate.flag' },
            {
              itemId: 'i_missing',
              expr: { kind: 'path', path: 'f_absent_flag' },
              messageKey: 'gate.absent',
            },
          ],
        },
      },
    ]);
    const report = evaluate(schema, { values: { f_flag: true } }, {});
    expect(gateItemsOf(report.gates?.['r_gate'])).toEqual([
      { itemId: 'i_ok', status: 'PASS', messageKey: 'gate.flag', fields: [{ fieldId: 'f_flag' }] },
      {
        itemId: 'i_missing',
        status: 'UNKNOWN',
        messageKey: 'gate.absent',
        fields: [{ fieldId: 'f_absent_flag' }],
      },
    ]);
    expect(report.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['UNDETERMINED']);
  });

  it('reports a screen failure ahead of a referral, and never masks an undetermined screen', () => {
    const refer = {
      ruleId: 'r_screen',
      kind: 'screen',
      scope: 'record',
      evaluateOn: 'client',
      messageKey: 'screen.check',
      expr: { kind: 'path', path: 'f_absent_flag' },
      referWhen: { kind: 'literal', domain: 'boolean', value: true },
    } satisfies CompiledRule;
    expect(evaluate(fixture([refer]), { values: {} }, {}).screens?.['r_screen']).toEqual({
      outcome: 'UNKNOWN',
      reasons: [],
    });
    const clear = {
      ...refer,
      expr: { kind: 'literal', domain: 'boolean', value: false },
    } satisfies CompiledRule;
    // A decided failure outranks a referral, so a record that fails the screen and also needs
    // review is a failure, not a referral.
    expect(evaluate(fixture([clear]), { values: {} }, {}).screens?.['r_screen']).toEqual({
      outcome: 'SCREEN_FAIL',
      reasons: [],
    });
  });

  it('counts a read made by a message parameter or a screen refer condition', () => {
    const screen = {
      ruleId: 'r_screen',
      kind: 'screen',
      scope: 'record',
      evaluateOn: 'client',
      messageKey: 'screen.check',
      expr: { kind: 'path', path: 'f_flag' },
      referWhen: { kind: 'path', path: 'f_absent_flag' },
    } satisfies CompiledRule;
    const report = evaluate(fixture([screen]), { values: { f_flag: true } }, {});
    expect(report.screens?.['r_screen']?.outcome).toBe('UNKNOWN');
    expect(report.rules[0]?.fields).toEqual([{ fieldId: 'f_absent_flag' }, { fieldId: 'f_flag' }]);
    expect(report.access.map((entry) => entry.fieldId)).toEqual(['f_absent_flag', 'f_flag']);

    const withParam = {
      ...validateRule({ kind: 'literal', domain: 'boolean', value: true }),
      params: { threshold: { kind: 'path', path: 'f_amount' } },
    } satisfies CompiledRule;
    const paramReport = evaluate(fixture([withParam]), { values: { f_amount: '1' } }, {});
    expect(paramReport.rules[0]?.params).toEqual({ threshold: '1' });
    expect(paramReport.access.map((entry) => entry.fieldId)).toContain('f_amount');
  });

  it('reports a rule reference the artifact no longer declares as ENGINE_ERROR', () => {
    const schema = fixture([
      validateRule({
        kind: 'call',
        op: 'rule_ok',
        args: [{ kind: 'literal', domain: 'string', value: 'r_other' }],
      }),
    ]);
    const report = evaluate(schema, { values: { f_amount: '1.5' } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toEqual([
      {
        code: 'ENGINE_ERROR',
        severity: 'block',
        messageKey: 'runtime.engine_error',
        ruleId: 'r_check',
        params: {
          path: 'r_other',
          detail: 'no rule is named r_other',
          operation: 'validate',
        },
      },
    ]);
  });

  it('refuses a stored value that is not canonical', () => {
    const schema = fixture([
      validateRule({
        kind: 'compare',
        op: '>',
        args: [
          { kind: 'path', path: 'f_amount' },
          { kind: 'literal', domain: 'decimal', value: '0' },
        ],
      }),
    ]);
    for (const values of [{ f_amount: 1.5 }, { f_amount: '1.50' }, { f_amount: '-0' }]) {
      const report = evaluate(schema, { values }, {});
      expect(report.rules[0]?.status, JSON.stringify(values)).toBe('UNKNOWN');
      expect(report.diagnostics[0]?.code).toBe('ENGINE_ERROR');
    }
  });
});

describe('access and redaction', () => {
  const readsAmount = validateRule(
    {
      kind: 'compare',
      op: '>',
      args: [
        { kind: 'path', path: 'f_amount' },
        { kind: 'literal', domain: 'decimal', value: '0' },
      ],
    },
    'f_amount',
  );

  it('denies a stored write_only value and records ACCESS_DENIED once', () => {
    const schema = fixture([readsAmount, { ...readsAmount, ruleId: 'r_again' }]);
    const report = evaluate(
      schema,
      { values: { f_amount: '10' }, access: [{ fieldId: 'f_amount', access: 'write_only' }] },
      {},
    );
    expect(report.rules.map((rule) => rule.status)).toEqual(['UNKNOWN', 'UNKNOWN']);
    expect(report.diagnostics.filter((entry) => entry.code === 'ACCESS_DENIED')).toHaveLength(1);
    expect(report.access).toEqual([{ fieldId: 'f_amount', access: 'write_only' }]);
  });

  it('reads a write_only value the current session wrote', () => {
    const report = evaluate(
      fixture([readsAmount]),
      {
        values: { f_amount: '10' },
        access: [{ fieldId: 'f_amount', access: 'write_only' }],
        sessionWrites: [{ fieldId: 'f_amount' }],
      },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });

  it('treats a masked field as unreadable', () => {
    const report = evaluate(
      fixture([readsAmount]),
      { values: { f_amount: '10' }, access: [{ fieldId: 'f_amount', access: 'masked' }] },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
  });

  it('defers a redacted reading instead of treating it as missing', () => {
    const report = evaluate(
      fixture([readsAmount]),
      { values: { f_amount: '10' }, redacted: [{ fieldId: 'f_amount' }] },
      {},
    );
    expect(report.rules[0]?.status).toBe('DEFERRED');
    expect(report.diagnostics).toEqual([]);
  });
});

describe('exportSubmission', () => {
  const compiled: CompiledSchema = {
    schemaId: 'test_export',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_name', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_address',
        primitive: 'record',
        fields: [
          { fieldId: 'f_street', primitive: 'string', control: 'text' },
          { fieldId: 'f_pin', primitive: 'string', control: 'text' },
        ],
      },
    ],
  };
  const values = {
    f_name: 'Ada',
    f_secret: 'stored-secret',
    f_address: { f_street: 'Main', f_pin: '1234' },
  };

  it('omits a hydrated write_only value a stateless caller did not write', () => {
    expect(
      exportSubmission(compiled, {
        values,
        access: [
          { fieldId: 'f_secret', access: 'write_only' },
          { fieldId: 'f_pin', access: 'write_only' },
        ],
      }),
    ).toEqual({ f_name: 'Ada', f_address: { f_street: 'Main' } });
  });

  it('includes a write_only value listed in sessionWrites', () => {
    expect(
      exportSubmission(compiled, {
        values,
        access: [{ fieldId: 'f_secret', access: 'write_only' }],
        sessionWrites: [{ fieldId: 'f_secret' }],
      }),
    ).toEqual(values);
  });

  it('omits masked and hidden fields', () => {
    expect(
      exportSubmission(compiled, {
        values,
        access: [
          { fieldId: 'f_name', access: 'masked' },
          { fieldId: 'f_secret', access: 'hidden' },
        ],
      }),
    ).toEqual({ f_address: { f_street: 'Main', f_pin: '1234' } });
  });

  it('projects only declared fields', () => {
    expect(exportSubmission(compiled, { values: { ...values, f_extra: 'dropped' } })).toEqual(
      values,
    );
  });

  it('omits a write_only member of every array row', () => {
    const withRows: CompiledSchema = {
      ...compiled,
      fields: [
        ...compiled.fields,
        {
          fieldId: 'f_lines',
          primitive: 'array',
          fields: [
            { fieldId: 'f_line_label', primitive: 'string', control: 'text' },
            { fieldId: 'f_line_token', primitive: 'string', control: 'text' },
          ],
        },
      ],
    };
    expect(
      exportSubmission(withRows, {
        values: {
          f_name: 'Ada',
          f_lines: [
            { f_line_label: 'one', f_line_token: 'secret-one' },
            { f_line_label: 'two', f_line_token: 'secret-two' },
          ],
        },
        access: [{ fieldId: 'f_line_token', access: 'write_only' }],
      }),
    ).toEqual({ f_name: 'Ada', f_lines: [{ f_line_label: 'one' }, { f_line_label: 'two' }] });
  });
});

describe('the context channel', () => {
  const contextFixture = (
    roots: readonly { path: string; primitive: string; nullability?: 'required' | 'optional' }[],
    rules: readonly CompiledRule[],
  ): CompiledSchema => ({
    schemaId: 'context_schema',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
    context: { roots: roots as never },
    rules,
  });

  const readsToday = (kind: 'validate' | 'compute'): CompiledRule =>
    ({
      ruleId: 'r_today',
      kind,
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'context.today' },
          { kind: 'literal', domain: 'date', value: '2026-01-31' },
        ],
      },
      ...(kind === 'validate' ? { messageKey: 'validate.today' } : {}),
    }) as CompiledRule;

  it('reads a declared root it was given', () => {
    const report = evaluate(
      contextFixture([{ path: 'today', primitive: 'date' }], [readsToday('validate')]),
      { values: {}, context: { today: '2026-01-31' } },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });

  it('reads a missing required root as UNKNOWN, never as absent', () => {
    const report = evaluate(
      contextFixture([{ path: 'today', primitive: 'date' }], [readsToday('validate')]),
      { values: {} },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.rules[0]?.fields).toBeUndefined();
  });

  it('reads a missing optional root as absent', () => {
    const report = evaluate(
      contextFixture(
        [{ path: 'today', primitive: 'date', nullability: 'optional' }],
        [readsToday('compute')],
      ),
      { values: {} },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    // the computed value is undetermined, which the report states as
    // `null` under the kind and status rather than as a second flag.
    expect(report.rules[0]?.value).toBeNull();
  });

  it('refuses a root whose value is not the declared primitive', () => {
    const report = evaluate(
      contextFixture([{ path: 'today', primitive: 'date' }], [readsToday('validate')]),
      { values: {}, context: { today: 42 } },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      'LATE_BOUND_TYPE_MISMATCH',
    );
  });

  // a context value the engine reads is a wire value of the declared root's
  // primitive, or it is refused. `present` answers from presence, and presence is answered
  // through the same validated read a value path gets — so it fails exactly where a read does,
  // without claiming the root has any one target field's type.
  const readsRoot: CompiledRule = {
    ruleId: 'r_root',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_amount',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.root',
    expr: { kind: 'call', op: 'present', args: [{ kind: 'path', path: 'context.value' }] },
  } as CompiledRule;

  it.each([
    { primitive: 'string', valid: 'x', invalid: 42, code: 'LATE_BOUND_TYPE_MISMATCH' },
    { primitive: 'boolean', valid: true, invalid: 'true', code: 'LATE_BOUND_TYPE_MISMATCH' },
    { primitive: 'integer', valid: 7, invalid: '7', code: 'LATE_BOUND_TYPE_MISMATCH' },
    { primitive: 'decimal', valid: '1.5', invalid: '1.50', code: 'ENGINE_ERROR' },
    { primitive: 'decimal', valid: '1.5', invalid: 1.5, code: 'ENGINE_ERROR' },
    { primitive: 'date', valid: '2026-02-28', invalid: '2026-02-30', code: 'ENGINE_ERROR' },
    {
      primitive: 'instant',
      valid: '2026-01-31T00:00:00.000Z',
      invalid: '2026-01-31T00:00:00Z',
      code: 'ENGINE_ERROR',
    },
    {
      primitive: 'money',
      valid: { minor: '1050', currency: 'AUD', scale: 2 },
      invalid: { minor: '10.50', currency: 'AUD', scale: 2 },
      code: 'ENGINE_ERROR',
    },
    { primitive: 'array', valid: [1, 2], invalid: { 0: 1 }, code: 'LATE_BOUND_TYPE_MISMATCH' },
  ])(
    'reads a $primitive root as its wire value and refuses the rest',
    ({ primitive, valid, invalid, code }) => {
      const accepted = evaluate(
        contextFixture([{ path: 'value', primitive }], [readsRoot]),
        { values: {}, context: { value: valid } },
        {},
      );
      expect(accepted.rules[0]?.status).toBe('PASS');
      expect(accepted.diagnostics).toEqual([]);

      const refused = evaluate(
        contextFixture([{ path: 'value', primitive }], [readsRoot]),
        { values: {}, context: { value: invalid } },
        {},
      );
      expect(refused.rules[0]?.status).toBe('UNKNOWN');
      expect(refused.diagnostics.map((diagnostic) => diagnostic.code)).toContain(code);
    },
  );

  it('refuses a read of an undeclared root', () => {
    // The rule names a root the artifact never declares; the reader refuses the read and the
    // rule reports the engine error. The record itself carries no key: a context record with an
    // undeclared key is refused at the boundary now, before a rule can read it, which is a
    // different (and earlier) check.
    const report = evaluate(contextFixture([], [readsToday('validate')]), { values: {} }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toContain('ENGINE_ERROR');
  });
});

describe('comparison and report basics', () => {
  const money = (minor: string, currency = 'AUD') => ({
    kind: 'literal' as const,
    domain: 'money' as const,
    value: { minor, currency, scale: 2 },
  });

  it('orders strings by code point, not by UTF-16 code unit', () => {
    const report = evaluate(
      fixture([
        validateRule({
          kind: 'compare',
          op: '<',
          args: [
            { kind: 'literal', domain: 'string', value: '\uFFFF' },
            { kind: 'literal', domain: 'string', value: '\u{1F600}' },
          ],
        }),
      ]),
      { values: {} },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
  });

  it('compares money in minor units and refuses a currency mismatch', () => {
    const inOrder = evaluate(
      fixture([validateRule({ kind: 'compare', op: '<', args: [money('100'), money('250')] })]),
      { values: {} },
      {},
    );
    expect(inOrder.rules[0]?.status).toBe('PASS');

    const mismatched = evaluate(
      fixture([
        validateRule({ kind: 'compare', op: '<', args: [money('100'), money('100', 'NZD')] }),
      ]),
      { values: {} },
      {},
    );
    expect(mismatched.rules[0]?.status).toBe('UNKNOWN');
    expect(mismatched.diagnostics.map((diagnostic) => diagnostic.code)).toContain('ENGINE_ERROR');
  });

  it('reports a valid envelope for a schema with no rules', () => {
    const report = evaluate(
      { schemaId: 's_empty', schemaVersion: 1, exprVersion: 1, fields: [] },
      { values: {} },
      {},
    );
    expect(report.status).toBe('PASS');
    expect(report.rules).toEqual([]);
    expect(report.access).toEqual([]);
    expect(report.accessVersion).toBe(0);
    expect(report.reportHash).toBe(sha256Hex(canonicalizeRestricted(reportBody(report))));
  });
});

describe('an item rule with no row to name', () => {
  /** One item-scoped `validate` over `f_rows`, reading the row's quantity. */
  const rule: CompiledRule = {
    ruleId: 'r_qty',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_qty',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.qty',
    expr: {
      kind: 'compare',
      op: '>',
      args: [
        { kind: 'path', path: '$it.f_qty' },
        { kind: 'literal', domain: 'integer', value: 0 },
      ],
    },
  };

  const schema: CompiledSchema = {
    schemaId: 'item_no_row',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules: [rule],
  };

  it('states no result for a present empty array, because no row ran', () => {
    const report = evaluate(schema, { values: { f_rows: [] } }, {});
    expect(report.rules).toEqual([]);
    expect(report.status).toBe('PASS');
  });

  it('states one undetermined result against its array, with no rowKey', () => {
    // `RULES-1.1.10`: the `(targetFieldId ?? fieldId, result.rowKey)` target is the row case.
    // No row exists to carry this answer, so the result states no `rowKey` and its target is
    // the array the rule addresses — never a row member addressed by no row.
    const report = evaluate(schema, { values: {} }, {});
    expect(report.rules).toHaveLength(1);
    const [result] = report.rules;
    expect(result).toMatchObject({ ruleId: 'r_qty', status: 'UNKNOWN', scope: 'item' });
    expect(result?.rowKey).toBeUndefined();
    expect(report.status).toBe('UNKNOWN');
  });
});

describe('screen outcome precedence', () => {
  function screenRule(expr: ExprNode, referWhen: ExprNode): CompiledRule {
    return {
      ruleId: 'r_screen',
      kind: 'screen',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'screen.check',
      expr,
      referWhen,
    };
  }

  const path = (name: string): ExprNode => ({ kind: 'path', path: name });
  const literal = (value: boolean): ExprNode => ({ kind: 'literal', domain: 'boolean', value });

  it.each<{
    readonly name: string;
    readonly expr: ExprNode;
    readonly referWhen: ExprNode;
    readonly outcome: string;
  }>([
    {
      name: 'UNKNOWN refer outranks a DEFERRED base',
      expr: path('f_amount'),
      referWhen: path('f_absent_flag'),
      outcome: 'UNKNOWN',
    },
    {
      name: 'UNKNOWN base outranks a DEFERRED refer',
      expr: path('f_absent_flag'),
      referWhen: path('f_amount'),
      outcome: 'UNKNOWN',
    },
    {
      name: 'DEFERRED base outranks a referral',
      expr: path('f_amount'),
      referWhen: literal(true),
      outcome: 'DEFERRED',
    },
    {
      name: 'an undecided refer never promotes a pass',
      expr: literal(true),
      referWhen: path('f_absent_flag'),
      outcome: 'UNKNOWN',
    },
  ])('keeps $outcome when $name', ({ expr, referWhen, outcome }) => {
    const report = evaluate(
      fixture([screenRule(expr, referWhen)]),
      { values: {}, redacted: [{ fieldId: 'f_amount' }] },
      {},
    );
    expect(report.screens?.['r_screen']?.outcome).toBe(outcome);
  });
});

describe('computed values', () => {
  const path = (name: string): ExprNode => ({ kind: 'path', path: name });
  const decimal = (value: string): ExprNode => ({ kind: 'literal', domain: 'decimal', value });
  const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
  const add = (left: ExprNode, right: ExprNode): ExprNode => ({
    kind: 'call',
    op: '+',
    args: [left, right],
  });
  const multiply = (left: ExprNode, right: ExprNode): ExprNode => ({
    kind: 'call',
    op: '*',
    args: [left, right],
  });
  const equal = (left: ExprNode, right: ExprNode): ExprNode => ({
    kind: 'compare',
    op: '==',
    args: [left, right],
  });
  const decimalField = (fieldId: string) =>
    ({ fieldId, primitive: 'decimal', control: 'decimal' }) as const;
  const compute = (ruleId: string, fieldId: string, expr: ExprNode): CompiledRule => ({
    ruleId,
    kind: 'compute',
    scope: 'field',
    fieldId,
    evaluateOn: 'client',
    expr,
  });
  const check = (ruleId: string, expr: ExprNode): CompiledRule => ({
    ruleId,
    kind: 'validate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: `validate.${ruleId}`,
    expr,
  });

  it('resolves a chain declared in reverse dependency order', () => {
    const schema: CompiledSchema = {
      schemaId: 'computed_chain',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        decimalField('f_seed'),
        decimalField('f_a'),
        decimalField('f_b'),
        decimalField('f_c'),
      ],
      // The ordinary rule is declared first and the writers in exactly reverse order, so the
      // values can only be right if production is topological rather than declaration order.
      rules: [
        check('r_check', equal(path('f_c'), integer(13))),
        compute('r_c', 'f_c', add(path('f_b'), integer(1))),
        compute('r_b', 'f_b', add(path('f_a'), integer(1))),
        compute('r_a', 'f_a', add(path('f_seed'), integer(1))),
      ],
    };

    const report = evaluate(schema, { values: { f_seed: '10' } }, {});
    const byRule = new Map(report.rules.map((result) => [result.ruleId, result]));
    expect(byRule.get('r_a')).toMatchObject({ status: 'PASS', value: '11' });
    expect(byRule.get('r_b')).toMatchObject({ status: 'PASS', value: '12' });
    expect(byRule.get('r_c')).toMatchObject({ status: 'PASS', value: '13' });
    expect(byRule.get('r_check')?.status).toBe('PASS');
    // The report is keyed by rule id, so a reader never depends on where an author wrote a rule:
    // only production order is topological, and the emitted order is canonical.
    expect(report.rules.map((result) => result.ruleId)).toEqual(['r_a', 'r_b', 'r_c', 'r_check']);
  });

  it.each([
    { label: 'UNKNOWN', values: {}, redacted: [] as const, outcome: 'UNKNOWN' as const },
    {
      label: 'DEFERRED',
      values: { f_secret: 'held elsewhere' },
      redacted: [{ fieldId: 'f_secret' }] as const,
      outcome: 'DEFERRED' as const,
    },
  ])(
    'never leaks a tampered submitted value through a $label compute',
    ({ values, redacted, outcome }) => {
      const schema: CompiledSchema = {
        schemaId: 'computed_tamper',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [decimalField('f_target'), decimalField('f_missing'), decimalField('f_secret')],
        rules: [
          // The tampered submission says 999. If any read fell back to it, this comparison
          // would decide PASS or FAIL instead of propagating the undetermined write.
          check('r_check', equal(path('f_target'), integer(999))),
          compute(
            'r_target',
            'f_target',
            outcome === 'UNKNOWN' ? path('f_missing') : path('f_secret'),
          ),
        ],
      };

      const report = evaluate(schema, { values: { f_target: '999', ...values }, redacted }, {});
      const byRule = new Map(report.rules.map((result) => [result.ruleId, result]));
      expect(byRule.get('r_target')).toMatchObject({ status: outcome, value: null });
      expect(byRule.get('r_check')?.status).toBe(outcome);
    },
  );

  it('refuses to read a masked computed target and withholds it from the report', () => {
    const schema: CompiledSchema = {
      schemaId: 'computed_masked',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [decimalField('f_base'), decimalField('f_target')],
      rules: [
        compute('r_target', 'f_target', path('f_base')),
        check('r_check', equal(path('f_target'), decimal('5'))),
      ],
    };

    const report = evaluate(
      schema,
      { values: { f_base: '5' }, access: [{ fieldId: 'f_target', access: 'masked' }] },
      {},
    );
    const byRule = new Map(report.rules.map((result) => [result.ruleId, result]));
    // `[ACCESS-7.1.6]`: the writer still decided the target (`PASS`), but delivery withholds a
    // masked value, and the report is delivery. The status stays; the value is not stated.
    expect(byRule.get('r_target')).toMatchObject({ status: 'PASS' });
    expect(byRule.get('r_target')?.value).toBeUndefined();
    expect(byRule.get('r_check')?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ACCESS_DENIED', fieldId: 'f_target' }),
    );
  });

  it('renders an integer branch written to a decimal target as canonical text', () => {
    const schema: CompiledSchema = {
      schemaId: 'computed_widening',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
        decimalField('f_value'),
      ],
      rules: [
        check('r_check', equal(path('f_value'), decimal('7'))),
        compute('r_value', 'f_value', {
          kind: 'if',
          args: [path('f_flag'), integer(7), decimal('8.5')],
        }),
      ],
    };

    const report = evaluate(schema, { values: { f_flag: true } }, {});
    const byRule = new Map(report.rules.map((result) => [result.ruleId, result]));
    // Integer 7 in a decimal domain is the text `"7"`, never the JSON number 7.
    expect(byRule.get('r_value')).toMatchObject({ status: 'PASS', value: '7' });
    expect(byRule.get('r_check')?.status).toBe('PASS');
  });

  it('resolves a nested member through the overlay, including a read of its container', () => {
    const schema: CompiledSchema = {
      schemaId: 'computed_nested',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        decimalField('f_base'),
        {
          fieldId: 'f_summary',
          primitive: 'record',
          fields: [
            { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [
        check('r_container', { kind: 'call', op: 'present', args: [path('f_summary')] }),
        check('r_member', equal(path('f_summary.f_total'), integer(12))),
        compute('r_total', 'f_total', add(path('f_base'), integer(1))),
      ],
    };

    // The record container is not submitted at all: its computed member is what exists.
    const report = evaluate(schema, { values: { f_base: '11' } }, {});
    const byRule = new Map(report.rules.map((result) => [result.ruleId, result]));
    expect(byRule.get('r_total')).toMatchObject({ status: 'PASS', value: '12' });
    expect(byRule.get('r_member')?.status).toBe('PASS');
    expect(byRule.get('r_container')?.status).toBe('PASS');
  });

  it('answers presence from a whole-record computed member, not the replaced submission', () => {
    const schema: CompiledSchema = {
      schemaId: 'computed_record_presence',
      schemaVersion: 1,
      exprVersion: 1,
      context: { roots: [{ path: 'source', primitive: 'record' }] },
      fields: [
        {
          fieldId: 'f_record',
          primitive: 'record',
          fields: [
            { fieldId: 'f_absent', primitive: 'string', control: 'text' },
            { fieldId: 'f_present', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [
        compute('r_record', 'f_record', path('context.source')),
        check('r_absent', {
          kind: 'call',
          op: 'present',
          args: [path('f_record.f_absent')],
        }),
        check('r_present', {
          kind: 'call',
          op: 'present',
          args: [path('f_record.f_present')],
        }),
      ],
    };
    const report = evaluate(
      schema,
      {
        // The writer replaces the submitted null with a present child. The masked read asks
        // presence metadata, which must see the computed member rather than the replaced value.
        values: { f_record: { f_absent: null, f_present: null } },
        context: { source: { f_present: 'computed' } },
        access: [
          { fieldId: 'f_absent', access: 'masked' },
          { fieldId: 'f_present', access: 'masked' },
        ],
      },
      {},
    );
    expect(report.rules.map((result) => [result.ruleId, result.status])).toEqual([
      ['r_absent', 'FAIL'],
      ['r_present', 'PASS'],
      ['r_record', 'PASS'],
    ]);
  });

  it('answers a refused container a writer composes as present, never as absent', () => {
    // The masked variant of the composed-container test above. Access refuses the value, and
    // presence is metadata (`EXPR-9.1.4`, `EXPR-9.1.5`): the record holds `f_summary` because
    // the writer owns one of its members, so `absent(f_summary)` cannot confirm a gap the
    // record does not have.
    const schema: CompiledSchema = {
      schemaId: 'computed_container_presence',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        decimalField('f_base'),
        {
          fieldId: 'f_summary',
          primitive: 'record',
          fields: [
            { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [
        compute('r_total', 'f_total', add(path('f_base'), integer(1))),
        check('r_present', { kind: 'call', op: 'present', args: [path('f_summary')] }),
        check('r_absent', { kind: 'call', op: 'absent', args: [path('f_summary')] }),
      ],
    };
    const input = {
      values: { f_base: '11' },
      access: [{ fieldId: 'f_summary', access: 'masked' as const }],
    };
    const report = evaluate(schema, input, {});
    const byRule = new Map(report.rules.map((result) => [result.ruleId, result]));
    expect(byRule.get('r_present')?.status).toBe('PASS');
    expect(byRule.get('r_absent')?.status).toBe('FAIL');
    // The refusal is still reported: presence is metadata, not permission to read the value.
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ACCESS_DENIED', fieldId: 'f_summary' }),
    );
  });

  it('answers a refused container whose computed member is undetermined as undetermined', () => {
    // The other arm of the composed container: the writer could not produce its member, so
    // the container the overlay composes is undetermined. Neither `present` nor `absent`
    // confirms anything about it, exactly as `EXPR-9.1.5` requires of a path whose presence
    // this device cannot establish.
    const schema: CompiledSchema = {
      schemaId: 'computed_container_undetermined',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        decimalField('f_base'),
        {
          fieldId: 'f_summary',
          primitive: 'record',
          fields: [{ fieldId: 'f_total', primitive: 'decimal', control: 'decimal' }],
        },
      ],
      rules: [
        // `f_base` is absent, so the writer's arithmetic lifts to `UNKNOWN` (`EXPR-5.1.12`).
        compute('r_total', 'f_total', add(path('f_base'), integer(1))),
        check('r_present', { kind: 'call', op: 'present', args: [path('f_summary')] }),
        check('r_absent', { kind: 'call', op: 'absent', args: [path('f_summary')] }),
      ],
    };
    const input = {
      values: {},
      access: [{ fieldId: 'f_summary', access: 'masked' as const }],
    };
    const report = evaluate(schema, input, {});
    const byRule = new Map(report.rules.map((result) => [result.ruleId, result]));
    expect(byRule.get('r_present')?.status).toBe('FAIL');
    expect(byRule.get('r_absent')?.status).toBe('FAIL');
  });

  it('answers a refused nested container a writer composes, not only the top level', () => {
    // The composed container can sit below another container: `f_box` is submitted, `f_inner`
    // is not, and the writer owns `f_inner.f_total`. The one walk that refuses the read is the
    // mask on `f_box`, and presence is answered for the container the writer composes rather
    // than for the member the submission omits.
    const schema: CompiledSchema = {
      schemaId: 'computed_nested_container_presence',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        decimalField('f_base'),
        {
          fieldId: 'f_box',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_inner',
              primitive: 'record',
              fields: [{ fieldId: 'f_total', primitive: 'decimal', control: 'decimal' }],
            },
          ],
        },
      ],
      rules: [
        compute('r_total', 'f_total', add(path('f_base'), integer(1))),
        check('r_present', { kind: 'call', op: 'present', args: [path('f_box.f_inner')] }),
        check('r_absent', { kind: 'call', op: 'absent', args: [path('f_box.f_inner')] }),
      ],
    };
    const input = {
      values: { f_base: '11', f_box: {} },
      access: [{ fieldId: 'f_box', access: 'masked' as const }],
    };
    const report = evaluate(schema, input, {});
    const byRule = new Map(report.rules.map((result) => [result.ruleId, result]));
    expect(byRule.get('r_present')?.status).toBe('PASS');
    expect(byRule.get('r_absent')?.status).toBe('FAIL');
  });

  it('resolves a row member computed for the whole declaration through a read of the row', () => {
    // A writer at `field` scope owns the member declaration, so its value answers for that
    // member in every row, exactly as it does for a record member. A read that saw the
    // submitted member would be the fallback the overlay forbids, and the export already
    // carries the computed value.
    const schema: CompiledSchema = {
      schemaId: 'computed_row_member',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
            {
              fieldId: 'f_rec',
              primitive: 'record',
              fields: [
                {
                  fieldId: 'f_inner',
                  primitive: 'record',
                  fields: [{ fieldId: 'f_inner_amount', primitive: 'integer', control: 'integer' }],
                },
              ],
            },
          ],
        },
      ],
      rules: [
        compute('r_total', 'f_total', integer(12)),
        compute('r_amount', 'f_inner_amount', integer(7)),
        {
          ruleId: 'r_row_total',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_total',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.row',
          expr: equal(path('$it.f_total'), integer(12)),
        },
        {
          ruleId: 'r_row_amount',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_inner_amount',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.row',
          expr: equal(path('$it.f_rec.f_inner.f_inner_amount'), integer(7)),
        },
        {
          ruleId: 'r_sum',
          kind: 'validate',
          scope: 'array',
          fieldId: 'f_rows',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.sum',
          expr: equal(
            {
              kind: 'call',
              op: 'sum',
              args: [
                {
                  kind: 'comprehension',
                  binder: { name: 'row' },
                  source: path('f_rows'),
                  valueExpr: path('$it.f_total'),
                },
              ],
            },
            integer(24),
          ),
        },
      ],
    };
    const input = {
      values: {
        f_rows: [
          { f_row_key: 'a', f_total: 999, f_rec: { f_inner: { f_inner_amount: 3 } } },
          { f_row_key: 'b', f_total: 888, f_rec: { f_inner: { f_inner_amount: 4 } } },
        ],
      },
    };

    const report = evaluate(schema, input, {});
    const statuses = (ruleId: string): readonly (string | number | undefined)[] =>
      report.rules
        .filter((result) => result.ruleId === ruleId)
        .flatMap((result) => [result.rowKey, result.status]);
    // Both rows read the computed member, not the value they submitted, at any depth.
    expect(statuses('r_row_total')).toEqual(['a', 'PASS', 'b', 'PASS']);
    expect(statuses('r_row_amount')).toEqual(['a', 'PASS', 'b', 'PASS']);
    // An aggregate over the rows folds the same values, and the export agrees with both.
    expect(report.rules.find((result) => result.ruleId === 'r_sum')?.status).toBe('PASS');
    expect(exportSubmission(schema, input, {})['f_rows']).toEqual([
      { f_row_key: 'a', f_total: 12, f_rec: { f_inner: { f_inner_amount: 7 } } },
      { f_row_key: 'b', f_total: 12, f_rec: { f_inner: { f_inner_amount: 7 } } },
    ]);
  });

  it('makes every row undetermined when a declaration-wide writer produced nothing', () => {
    // The writer could not produce its value, so no row may read the member it submitted.
    const schema: CompiledSchema = {
      schemaId: 'computed_row_member_unknown',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      rules: [
        compute('r_total', 'f_total', path('context.undetermined')),
        {
          ruleId: 'r_row_total',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_total',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.row',
          expr: equal(path('$it.f_total'), integer(999)),
        },
      ],
    };
    const input = { values: { f_rows: [{ f_row_key: 'a', f_total: 999 }] } };

    const report = evaluate(schema, input, {});
    expect(
      report.rules
        .filter((result) => result.ruleId === 'r_row_total')
        .map((result) => result.status),
    ).toEqual(['UNKNOWN']);
    expect(exportSubmission(schema, input, {})['f_rows']).toEqual([{ f_row_key: 'a' }]);
  });

  it('merges a declaration-wide row writer through record and array containers', () => {
    const schema: CompiledSchema = {
      schemaId: 'computed_nested_row_member',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_block',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_rows',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              fields: [{ fieldId: 'f_total', primitive: 'integer', control: 'integer' }],
            },
          ],
        },
      ],
      rules: [
        compute('r_total', 'f_total', integer(7)),
        {
          ruleId: 'r_container',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.container',
          expr: equal(path('f_block'), {
            kind: 'literal',
            domain: 'record',
            value: { f_rows: [{ f_total: 7 }] },
          }),
        },
      ],
    };
    // Assigned rows have no natural key a stateless read needs for a declaration-wide value:
    // the writer owns the member in every row, not one `(member, rowKey)` entry.
    const input = { values: { f_block: { f_rows: [{ f_total: 999 }] } } };
    const report = evaluate(schema, input, {});
    expect(report.rules.find((result) => result.ruleId === 'r_container')?.status).toBe('PASS');
    expect(exportSubmission(schema, input, {})).toEqual({
      f_block: { f_rows: [{ f_total: 7 }] },
    });
  });

  it('writes an item-scoped compute to its row target and exports it', () => {
    const schema: CompiledSchema = {
      schemaId: 'computed_item',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_row_total',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_total',
          evaluateOn: 'client',
          expr: multiply(path('$it.f_qty'), integer(2)),
        },
      ],
    };
    const input = {
      values: {
        f_rows: [
          { f_row_key: 'a', f_qty: 2 },
          { f_row_key: 'b', f_qty: 3 },
        ],
      },
    };

    // The rule reports one value per row and records it at `(f_total, rowKey)`.
    const report = evaluate(schema, input, {});
    expect(report.rules.map(({ rowKey, status, value }) => ({ rowKey, status, value }))).toEqual([
      { rowKey: 'a', status: 'PASS', value: 4 },
      { rowKey: 'b', status: 'PASS', value: 6 },
    ]);
    const exported = exportSubmission(schema, input, {});
    expect(exported['f_rows']).toEqual([
      { f_row_key: 'a', f_qty: 2, f_total: 4 },
      { f_row_key: 'b', f_qty: 3, f_total: 6 },
    ]);
  });

  it('fails closed when a hand-built artifact writes a container and one of its members', () => {
    // The compiler refuses this pair, so an artifact carrying it was assembled by hand. The
    // container's value carries the member, so no order lets one writer own it: both report
    // undetermined rather than one silently winning.
    const schema: CompiledSchema = {
      schemaId: 'computed_overlap',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_container',
          kind: 'compute',
          scope: 'array',
          fieldId: 'f_rows',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'null', value: null },
        },
        {
          ruleId: 'r_row_total',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_total',
          evaluateOn: 'client',
          expr: multiply(path('$it.f_qty'), integer(2)),
        },
      ],
    };

    const report = evaluate(schema, { values: { f_rows: [{ f_row_key: 'a', f_qty: 2 }] } }, {});
    expect(report.rules.map((result) => [result.ruleId, result.status])).toEqual([
      ['r_container', 'UNKNOWN'],
      ['r_row_total', 'UNKNOWN'],
    ]);
    // The cause is recorded once, against the writer that owns the container: the item writer's
    // UNKNOWN follows from an array value that is itself undetermined, exactly as it does when
    // access withholds the list.
    expect(
      report.diagnostics
        .filter((diagnostic) => diagnostic.code === 'ENGINE_ERROR')
        .map((diagnostic) => diagnostic.ruleId),
    ).toEqual(['r_container']);
  });
});

describe('artifact immutability and the caches keyed by it', () => {
  it('freezes the compiled artifact before the first evaluation keys anything by it', () => {
    const schema = fixture([validateRule({ kind: 'literal', domain: 'boolean', value: true })]);
    const report = evaluate(schema, { values: { f_amount: '1' } }, {});
    expect(Object.isFrozen(schema)).toBe(true);
    expect(Object.isFrozen(schema.rules)).toBe(true);
    expect(Object.isFrozen(schema.rules?.[0])).toBe(true);

    // The behavior hash is cached by artifact identity. A write that reached the rule set
    // would leave the hash describing a rule the caller had already changed, so the write
    // fails instead of going unobserved.
    expect(() => {
      (schema.rules as CompiledRule[]).push(
        validateRule({ kind: 'literal', domain: 'boolean', value: false }),
      );
    }).toThrow(TypeError);
    expect(artifactBehaviour(schema).behaviorHash).toBe(report.behaviorHash);
    expect(schema.rules).toHaveLength(1);
  });

  it('inspects one artifact once and keeps the explanation stable', () => {
    const schema = fixture([validateRule({ kind: 'literal', domain: 'boolean', value: true })]);
    const first = inspectDeps(schema);
    const second = inspectDeps(schema);
    // The derivation is input-independent, so a second call is the cached report rather than
    // a second walk over every rule's expressions.
    expect(second).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    // The self-read reading is a different question and gets its own cached answer.
    expect(inspectDeps(schema, { selfReads: 'base-value' })).not.toBe(first);
  });
});

describe('lookup pass caching', () => {
  const ELEMENT_RULE: CompiledRule = {
    ruleId: 'r_code',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.code',
    expr: {
      kind: 'call',
      op: 'in_set',
      args: [
        { kind: 'path', path: 't_codes' },
        { kind: 'path', path: '$it.f_code' },
      ],
    },
  };

  function rowsSchema(): CompiledSchema {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
        ],
      },
    ];
    return {
      schemaId: 'lookup_scale',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [ELEMENT_RULE],
    };
  }

  it('resolves one identical query once per pass and canonicalises a constant number of times', () => {
    let calls = 0;
    const port: LookupPort = {
      contains(tableId, value) {
        calls += 1;
        return {
          outcome: 'MEMBER',
          table: { tableId, tableVersion: 1, tableSha256: 'a'.repeat(64) },
          key: [value],
        };
      },
      resolve() {
        throw new Error('this artifact resolves no keyed table');
      },
      decide() {
        throw new Error('this artifact resolves no decision table');
      },
      decideKeys() {
        throw new Error('this artifact resolves no decision table');
      },
    };
    const schema = rowsSchema();
    const rowValues = (count: number) => ({
      f_rows: Array.from({ length: count }, (_, index) => ({
        f_row_key: `r_${String(index)}`,
        f_code: 'alpha',
      })),
    });
    const input = { values: rowValues(200) };
    // The first evaluation derives the artifact's hashes; the second is the pass under test.
    evaluate(schema, input, { lookup: port });
    calls = 0;
    const before = restrictedCanonicalizations();
    const report = evaluate(schema, input, { lookup: port });
    const canonicalisations = restrictedCanonicalizations() - before;

    expect(report.rules).toHaveLength(200);
    expect(report.diagnostics).toEqual([]);
    // Two hundred rows ask the same set the same question: the store sees one call, and the
    // call token and provenance are canonicalised a constant number of times.
    expect(calls).toBe(1);
    expect(report.lookups).toHaveLength(1);

    // The count is a property of the query, not of the row count: twice the rows ask the same
    // set the same question and pay the same canonical work. A token derived per row would
    // double it.
    const wideBefore = restrictedCanonicalizations();
    evaluate(schema, { values: rowValues(400) }, { lookup: port });
    expect(restrictedCanonicalizations() - wideBefore).toBe(canonicalisations);
  });
});
