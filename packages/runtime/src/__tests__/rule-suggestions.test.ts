import { readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';
import {
  canonicalHash,
  createEngine,
  describeFormState,
  evaluate,
  parseRestrictedJson,
  toEngineOperations,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  CompiledSuggestion,
  EngineOperation,
  EvaluationReport,
  EvaluatedSuggestion,
  ExprNode,
  LookupPort,
} from '@azx-pbc/axiom-runtime';

/**
 * The alternatives a failing `validate` rule offers, `RULES-6.1.3`.
 *
 * A rule states them as data: each operation carries the concrete value it writes, the symbolic
 * `current` row is resolved to the row that failed, and every alternative is filtered by access
 * before it reaches the report. They are evaluated only for a `FAIL` — nothing else has an
 * alternative to offer — and the report states the member only when one survived, so an artifact
 * whose alternatives the access boundary removes leaves the report it would have produced anyway.
 */

const repoRoot = nodePath.resolve(import.meta.dirname, '../../../..');

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const compare = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '==',
  args: [left, right],
});

const RAM: CompiledField = {
  fieldId: 'f_ram',
  primitive: 'string',
  control: 'select',
  options: [
    { code: 'r64', labelKey: 'm.r64' },
    { code: 'r128', labelKey: 'm.r128' },
  ],
};

const CPU: CompiledField = {
  fieldId: 'f_cpu',
  primitive: 'string',
  control: 'select',
  options: [
    { code: 'c24', labelKey: 'm.c24' },
    { code: 'c40', labelKey: 'm.c40' },
  ],
};

const NOTE: CompiledField = { fieldId: 'f_note', primitive: 'string', control: 'text' };
const SECRET: CompiledField = { fieldId: 'f_secret', primitive: 'string', control: 'text' };
const ELIGIBLE: CompiledField = {
  fieldId: 'f_eligible',
  primitive: 'boolean',
  control: 'checkbox',
};

/** The alternative the failing memory rule offers: switch the processor. */
const SWITCH_CPU: CompiledSuggestion = {
  labelKey: 'm.alt.cpu',
  operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: string('c40') }],
};

/** The memory rule fails unless 64 GB is held, and states `suggests` only when given one. */
function ramRule(suggests?: readonly CompiledSuggestion[]): CompiledRule {
  return {
    ruleId: 'r_ram',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_ram',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.ram',
    expr: compare(path('f_ram'), string('r64')),
    ...(suggests === undefined ? {} : { suggests }),
  };
}

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[],
  datasets?: CompiledSchema['datasets'],
): CompiledSchema {
  return {
    schemaId: 'rule_alternatives',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules,
    ...(datasets === undefined ? {} : { datasets }),
  };
}

/** The record every decided case starts from, with the two fields a host may write. */
const HOLDING_128 = {
  values: { f_ram: 'r128', f_cpu: 'c24' },
  access: [
    { fieldId: 'f_ram', access: 'read_write' as const },
    { fieldId: 'f_cpu', access: 'read_write' as const },
  ],
};
const HOLDING_64 = { ...HOLDING_128, values: { f_ram: 'r64', f_cpu: 'c24' } };

/** The alternatives the failing rule offers, as a host reads them off its blocker. */
function suggestionsOf(report: EvaluationReport): readonly EvaluatedSuggestion[] | undefined {
  return report.rules.find((result) => result.ruleId === 'r_ram')?.suggestions;
}

describe('a failing validate rule’s alternatives', () => {
  it('states the evaluated operations on the result and on the rule blocker', () => {
    const compiled = schema([RAM, CPU], [ramRule([SWITCH_CPU])]);
    const report = evaluate(compiled, HOLDING_128, {});
    const result = report.rules.find((entry) => entry.ruleId === 'r_ram');
    expect(result?.status).toBe('FAIL');
    // The operation carries the value it writes, not the expression the author wrote: a host
    // applies data rather than compiling source text it was handed.
    expect(result?.suggestions).toEqual([
      {
        labelKey: 'm.alt.cpu',
        operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: 'c40' }],
      },
    ]);

    const state = describeFormState(compiled, HOLDING_128);
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_ram',
        fieldId: 'f_ram',
        messageKey: 'm.ram',
        suggestions: [
          {
            labelKey: 'm.alt.cpu',
            operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: 'c40' }],
          },
        ],
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('covers the alternatives in the report digest', () => {
    // The label is presentation to the rule's own behaviour hash and payload to the report, so a
    // report that states a differently labelled alternative describes a different decision.
    const relabelled: CompiledSuggestion = { ...SWITCH_CPU, labelKey: 'm.alt.processor' };
    const original = evaluate(schema([RAM, CPU], [ramRule([SWITCH_CPU])]), HOLDING_128, {});
    const renamed = evaluate(schema([RAM, CPU], [ramRule([relabelled])]), HOLDING_128, {});
    expect(renamed.rules[0]?.ruleHash).toBe(original.rules[0]?.ruleHash);
    expect(renamed.reportHash).not.toBe(original.reportHash);
    expect(suggestionsOf(renamed)?.[0]?.labelKey).toBe('m.alt.processor');
  });

  it('evaluates an alternative against the computed value, not the submitted base value', () => {
    const replacement: CompiledField = {
      fieldId: 'f_replacement',
      primitive: 'string',
      control: 'text',
    };
    const computed: CompiledRule = {
      ruleId: 'r_replacement',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_replacement',
      evaluateOn: 'client',
      expr: string('c40'),
    };
    const reading: CompiledSuggestion = {
      labelKey: 'm.alt.cpu',
      operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: path('f_replacement') }],
    };
    const report = evaluate(
      schema([RAM, CPU, replacement], [computed, ramRule([reading])]),
      {
        values: { f_ram: 'r128', f_cpu: 'c24', f_replacement: 'c24' },
        access: [
          { fieldId: 'f_ram', access: 'read_write' },
          { fieldId: 'f_cpu', access: 'read_write' },
        ],
      },
      {},
    );
    expect(suggestionsOf(report)?.[0]?.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_cpu' }, value: 'c40' },
    ]);
  });

  it('evaluates no alternative for a rule that passed, could not decide, or defers', () => {
    // The alternative reads a table, so a host port that counts its reads witnesses whether the
    // alternative was evaluated at all: a rule with nothing to clear must never reach it.
    const set: LookupTableDocument = {
      tableId: 't_ram_ok',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values: ['r64'],
    };
    const counted = countingPort(new MemoryLookupStore([set]));
    const calls = counted.port;
    const reading: CompiledSuggestion = {
      labelKey: 'm.alt.eligible',
      operations: [
        {
          kind: 'value',
          ref: { fieldId: 'f_eligible' },
          value: { kind: 'call', op: 'in_set', args: [path('t_ram_ok'), path('f_ram')] },
        },
      ],
    };
    const declaring = {
      datasets: [{ tableId: 't_ram_ok', tableVersion: 1, sha256: canonicalHash(set) }],
    };
    const fields = [RAM, CPU, ELIGIBLE, SECRET];
    const writable = {
      ...HOLDING_128,
      access: [...HOLDING_128.access, { fieldId: 'f_eligible', access: 'read_write' as const }],
    };

    const cases = [
      // A decided PASS: the condition holds, so nothing could clear it.
      { label: 'PASS', input: HOLDING_64, rule: ramRule([reading]) },
      // An absent read decides neither way, so the rule is undecided rather than failed.
      {
        label: 'UNKNOWN',
        input: HOLDING_128,
        rule: { ...ramRule([reading]), expr: compare(path('f_absent'), string('x')) },
      },
      // A server-tier rule is not the device's to evaluate, so its alternatives are not either.
      {
        label: 'DEFERRED',
        input: HOLDING_128,
        rule: { ...ramRule([reading]), evaluateOn: 'server' as const },
      },
    ];
    for (const entry of cases) {
      const before = counted.reads();
      const report = evaluate(schema(fields, [entry.rule], declaring.datasets), entry.input, {
        lookup: calls,
      });
      const result = report.rules.find((candidate) => candidate.ruleId === 'r_ram');
      expect(result?.status, entry.label).toBe(entry.label);
      expect(Object.hasOwn(result ?? {}, 'suggestions'), entry.label).toBe(false);
      expect(counted.reads() - before, entry.label).toBe(0);
    }

    // The witness itself: the same artifact on the failing side resolves the table once, so a
    // zero above means the alternative was never evaluated rather than the lookup witness being inert.
    const failing = evaluate(schema(fields, [ramRule([reading])], declaring.datasets), writable, {
      lookup: calls,
    });
    expect(counted.reads()).toBe(1);
    // The record holds `r128`, so the set answers false: the alternative states the value its
    // expression decided, which is what proves the expression ran.
    expect(suggestionsOf(failing)?.[0]?.operations).toEqual([
      { kind: 'value', ref: { fieldId: 'f_eligible' }, value: false },
    ]);
  });

  it('resolves `current` to the row that failed, not to the first row', () => {
    const lines: CompiledField = {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_line_key' },
      fields: [
        { fieldId: 'f_line_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' },
      ],
    };
    const perRow: CompiledRule = {
      ruleId: 'r_line',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.line',
      expr: {
        kind: 'compare',
        op: '>',
        args: [path('$it.f_line_qty'), integer(0)],
      },
      suggests: [
        {
          labelKey: 'm.alt.qty',
          operations: [
            { kind: 'value', ref: { fieldId: 'f_line_qty', rowKey: 'current' }, value: integer(1) },
          ],
        },
        {
          labelKey: 'm.alt.drop',
          operations: [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'current' }],
        },
      ],
    };
    const input = {
      values: {
        f_lines: [
          { f_line_key: 'first', f_line_qty: 3 },
          { f_line_key: 'second', f_line_qty: 0 },
        ],
      },
      access: [
        { fieldId: 'f_lines', access: 'read_write' as const },
        { fieldId: 'f_line_qty', access: 'read_write' as const },
      ],
    };
    const report = evaluate(schema([lines], [perRow]), input, {});
    // The first row passed, so it states no alternative at all: a row that passed has nothing to
    // clear. The second failed, and both its operations name the key that row holds.
    expect(report.rules.map((result) => [result.rowKey, result.suggestions])).toEqual([
      ['first', undefined],
      [
        'second',
        [
          {
            labelKey: 'm.alt.qty',
            operations: [
              { kind: 'value', ref: { fieldId: 'f_line_qty', rowKey: 'second' }, value: 1 },
            ],
          },
          {
            labelKey: 'm.alt.drop',
            operations: [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'second' }],
          },
        ],
      ],
    ]);
    const state = describeFormState(schema([lines], [perRow]), input);
    expect(state.blockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_line',
        fieldId: 'f_line_qty',
        rowKey: 'second',
        messageKey: 'm.line',
        suggestions: [
          {
            labelKey: 'm.alt.qty',
            operations: [
              { kind: 'value', ref: { fieldId: 'f_line_qty', rowKey: 'second' }, value: 1 },
            ],
          },
          {
            labelKey: 'm.alt.drop',
            operations: [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'second' }],
          },
        ],
      },
    ]);
  });

  it('states `current` for every failing row on the public evaluation door', () => {
    // The evaluation entry receives the row as an argument; `suggestions-row-key.test.ts` pins
    // that threading directly. This case pins the answer a host sees: one shared artifact read
    // for two verdicts still states each failing row's own operation, never its sibling's.
    const lines: CompiledField = {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_line_key' },
      fields: [
        { fieldId: 'f_line_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' },
      ],
    };
    const perRow: CompiledRule = {
      ruleId: 'r_line',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.line',
      expr: { kind: 'compare', op: '>', args: [path('$it.f_line_qty'), integer(0)] },
      suggests: [
        {
          labelKey: 'm.alt.drop',
          operations: [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'current' }],
        },
      ],
    };
    const input = {
      values: {
        f_lines: [
          { f_line_key: 'first', f_line_qty: 0 },
          { f_line_key: 'second', f_line_qty: 0 },
        ],
      },
      access: [
        { fieldId: 'f_lines', access: 'read_write' as const },
        { fieldId: 'f_line_qty', access: 'read_write' as const },
      ],
    };
    // Each verdict names the row that failed it, so the answer a host reads is the row each
    // operation addresses.
    expect(
      evaluate(schema([lines], [perRow]), input, {}).rules.map((result) => [
        result.rowKey,
        result.suggestions?.[0]?.operations,
      ]),
    ).toEqual([
      ['first', [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'first' }]],
      ['second', [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'second' }]],
    ]);
  });

  it('resolves `current` through the assigned row identity the evaluation received', () => {
    const lines: CompiledField = {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' }],
    };
    const perRow: CompiledRule = {
      ruleId: 'r_line',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.line',
      expr: {
        kind: 'compare',
        op: '>',
        args: [path('$it.f_line_qty'), integer(0)],
      },
      suggests: [
        {
          labelKey: 'm.alt.drop',
          operations: [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'current' }],
        },
      ],
    };
    const input = {
      values: { f_lines: [{ f_line_qty: 3 }, { f_line_qty: 0 }] },
      access: [
        { fieldId: 'f_lines', access: 'read_write' as const },
        { fieldId: 'f_line_qty', access: 'read_write' as const },
      ],
    };
    const options = { identity: new Map([['f_lines', ['assigned-first', 'assigned-second']]]) };
    const report = evaluate(schema([lines], [perRow]), input, {}, options);
    expect(report.rules.map((result) => [result.rowKey, result.suggestions])).toEqual([
      ['assigned-first', undefined],
      [
        'assigned-second',
        [
          {
            labelKey: 'm.alt.drop',
            operations: [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'assigned-second' }],
          },
        ],
      ],
    ]);
  });

  it('evaluates a row-relative value against each failing row', () => {
    const lines: CompiledField = {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_line_key' },
      fields: [
        { fieldId: 'f_line_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' },
      ],
    };
    const perRow: CompiledRule = {
      ruleId: 'r_line',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.line',
      expr: {
        kind: 'compare',
        op: '>',
        args: [path('$it.f_line_qty'), integer(10)],
      },
      suggests: [
        {
          labelKey: 'm.alt.qty',
          operations: [
            {
              kind: 'value',
              ref: { fieldId: 'f_line_qty', rowKey: 'current' },
              value: path('$it.f_line_qty'),
            },
          ],
        },
      ],
    };
    const input = {
      values: {
        f_lines: [
          { f_line_key: 'first', f_line_qty: 4 },
          { f_line_key: 'second', f_line_qty: 9 },
        ],
      },
      access: [
        { fieldId: 'f_lines', access: 'read_write' as const },
        { fieldId: 'f_line_qty', access: 'read_write' as const },
      ],
    };
    const report = evaluate(schema([lines], [perRow]), input, {});
    expect(
      report.rules.map((result) => [result.rowKey, result.suggestions?.[0]?.operations[0]]),
    ).toEqual([
      ['first', { kind: 'value', ref: { fieldId: 'f_line_qty', rowKey: 'first' }, value: 4 }],
      ['second', { kind: 'value', ref: { fieldId: 'f_line_qty', rowKey: 'second' }, value: 9 }],
    ]);
  });
});

describe('the access boundary on a rule’s alternatives', () => {
  const writesSecret = (labelKey: string): CompiledSuggestion => ({
    labelKey,
    operations: [{ kind: 'value', ref: { fieldId: 'f_secret' }, value: string('x') }],
  });

  it('omits an alternative that targets a masked, hidden or redacted binding', () => {
    const fields = [RAM, CPU, SECRET, NOTE];
    const cases = [
      {
        label: 'masked',
        input: {
          ...HOLDING_128,
          access: [...HOLDING_128.access, { fieldId: 'f_secret', access: 'masked' as const }],
        },
      },
      {
        label: 'hidden',
        input: {
          ...HOLDING_128,
          access: [...HOLDING_128.access, { fieldId: 'f_secret', access: 'hidden' as const }],
        },
      },
      { label: 'redacted', input: { ...HOLDING_128, redacted: [{ fieldId: 'f_secret' }] } },
    ];
    for (const entry of cases) {
      const report = evaluate(
        schema(fields, [ramRule([writesSecret('m.alt.secret')])]),
        { ...entry.input, values: { ...entry.input.values, f_secret: 'classified' } },
        {},
      );
      // A disabled stub would still be an answer about a value the reader may not see, so the
      // alternative is absent rather than present and empty.
      expect(Object.hasOwn(report.rules[0] ?? {}, 'suggestions'), entry.label).toBe(false);
      expect(JSON.stringify(report), entry.label).not.toContain('classified');
    }
  });

  it('does not offer an appended row whose member the reader may not see, though the container governs apply', () => {
    const lines: CompiledField = {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_line_key' },
      fields: [
        { fieldId: 'f_line_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' },
      ],
    };
    const appending: CompiledSuggestion = {
      labelKey: 'm.alt.append',
      operations: [
        {
          kind: 'append',
          fieldId: 'f_lines',
          row: { f_line_key: string('new'), f_line_qty: integer(1) },
        },
      ],
    };
    const artifact = schema([RAM, lines], [ramRule([appending])]);
    const input = {
      values: { f_ram: 'r128' },
      access: [
        { fieldId: 'f_lines', access: 'read_write' as const },
        { fieldId: 'f_line_key', access: 'read_write' as const },
        { fieldId: 'f_line_qty', access: 'masked' as const },
      ],
    };
    // The report does not offer an alternative that writes a member the reader may not see,
    // and `user` structural writes also refuse `ACCESS_DENIED` when setting a restricted member
    // while `system` writes still commit through the container.
    const report = evaluate(artifact, input, {});
    expect(Object.hasOwn(report.rules[0] ?? {}, 'suggestions')).toBe(false);
    expect(JSON.stringify(report)).not.toContain('m.alt.append');

    const session = createEngine(artifact, { input, ports: {} });
    expect(session.append('f_lines', { f_line_key: 'new', f_line_qty: 1 }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_lines',
    });
    expect(session.append('f_lines', { f_line_key: 'new', f_line_qty: 1 }, 'system').outcome).toBe(
      'committed',
    );
    expect(session.values()['f_lines']).toEqual([{ f_line_key: 'new', f_line_qty: 1 }]);
  });

  it('omits an alternative whose read-only and write-only declarations meet to hidden', () => {
    const wrapper: CompiledField = {
      fieldId: 'f_wrapper',
      primitive: 'record',
      fields: [SECRET],
    };
    const cases = [
      { container: 'read_only' as const, target: 'write_only' as const },
      { container: 'write_only' as const, target: 'read_only' as const },
    ];
    for (const entry of cases) {
      const input = {
        ...HOLDING_128,
        values: { ...HOLDING_128.values, f_wrapper: { f_secret: 'classified' } },
        access: [
          ...HOLDING_128.access,
          { fieldId: 'f_wrapper', access: entry.container },
          { fieldId: 'f_secret', access: entry.target },
        ],
      };
      const report = evaluate(
        schema([RAM, CPU, wrapper], [ramRule([writesSecret('m.alt.secret')])]),
        input,
        {},
      );
      // The access meet is hidden in either order. A disabled stub would disclose the existence
      // of an alternative for a binding the resolved access does not even leave visible.
      expect(Object.hasOwn(report.rules[0] ?? {}, 'suggestions')).toBe(false);
      expect(JSON.stringify(report)).not.toContain('m.alt.secret');
      expect(
        describeFormState(
          schema([RAM, CPU, wrapper], [ramRule([writesSecret('m.alt.secret')])]),
          input,
        ).blockers,
      ).toStrictEqual([{ kind: 'rule', ruleId: 'r_ram', fieldId: 'f_ram', messageKey: 'm.ram' }]);
    }
  });

  it('omits an alternative whose target the artifact does not declare, and refuses the write', () => {
    const undeclared: CompiledSuggestion = {
      labelKey: 'm.alt.missing',
      operations: [{ kind: 'null', ref: { fieldId: 'f_missing' } }],
    };
    const artifact = schema([RAM, CPU], [ramRule([undeclared])]);
    // No declaration answers for `f_missing`, so its access cannot permit a write: the
    // alternative is withheld rather than offered against a binding no host can address.
    expect(describeFormState(artifact, HOLDING_128).blockers).toEqual([
      { kind: 'rule', ruleId: 'r_ram', fieldId: 'f_ram', messageKey: 'm.ram' },
    ]);
    // The apply door answers the same target as a refusal to branch on, never an engine error.
    const session = createEngine(artifact, { input: HOLDING_128, ports: {} });
    expect(session.setNull({ fieldId: 'f_missing' }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_missing',
    });
  });

  it('omits an alternative whose value expression reads a withheld value', () => {
    const readsSecret: CompiledSuggestion = {
      labelKey: 'm.alt.echo',
      operations: [{ kind: 'value', ref: { fieldId: 'f_note' }, value: path('f_secret') }],
    };
    const compiled = schema([RAM, CPU, SECRET, NOTE], [ramRule([readsSecret])]);
    const input = {
      values: { f_ram: 'r128', f_secret: 'classified' },
      access: [{ fieldId: 'f_secret', access: 'masked' as const }],
    };
    const report = evaluate(compiled, input, {});
    // The alternative could not be stated without quoting a value delivery withholds, so it is
    // omitted whole and neither the report nor its blockers carry the value.
    expect(Object.hasOwn(report.rules[0] ?? {}, 'suggestions')).toBe(false);
    const state = describeFormState(compiled, input);
    expect(state.blockers).toStrictEqual([
      { kind: 'rule', ruleId: 'r_ram', fieldId: 'f_ram', messageKey: 'm.ram' },
    ]);
    expect(JSON.stringify(state)).not.toContain('classified');
  });

  it('omits row-relative record and list values that carry a withheld member', () => {
    const details: CompiledField = {
      fieldId: 'f_details',
      primitive: 'record',
      fields: [
        { fieldId: 'f_public', primitive: 'string', control: 'text' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    };
    const lines: CompiledField = {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_line_key' },
      fields: [
        { fieldId: 'f_line_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' },
        details,
      ],
    };
    const copy: CompiledField = { ...details, fieldId: 'f_copy' };
    const copies: CompiledField = {
      fieldId: 'f_copies',
      primitive: 'array',
      fields: details.fields ?? [],
    };
    const copyValues: CompiledField = {
      fieldId: 'f_copy_values',
      primitive: 'array',
      items: { primitive: 'string' },
      control: 'tags',
    };
    const perRow: CompiledRule = {
      ruleId: 'r_line',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.line',
      expr: {
        kind: 'compare',
        op: '>',
        args: [path('$it.f_line_qty'), integer(0)],
      },
      suggests: [
        {
          labelKey: 'm.alt.copy',
          operations: [{ kind: 'value', ref: { fieldId: 'f_copy' }, value: path('$it.f_details') }],
        },
        {
          labelKey: 'm.alt.copies',
          operations: [
            {
              kind: 'value',
              ref: { fieldId: 'f_copies' },
              value: { kind: 'list', items: [path('$it.f_details')] },
            },
          ],
        },
        {
          labelKey: 'm.alt.values',
          operations: [
            {
              kind: 'value',
              ref: { fieldId: 'f_copy_values' },
              value: { kind: 'call', op: 'values', args: [path('$it.f_details')] },
            },
          ],
        },
      ],
    };
    const input = {
      values: {
        f_lines: [
          {
            f_line_key: 'row',
            f_line_qty: 0,
            f_details: { f_public: 'visible', f_secret: 'classified' },
          },
        ],
      },
      access: [
        { fieldId: 'f_lines', access: 'read_write' as const },
        { fieldId: 'f_line_qty', access: 'read_write' as const },
        { fieldId: 'f_details', access: 'read_write' as const },
        { fieldId: 'f_public', access: 'read_write' as const },
        { fieldId: 'f_secret', access: 'masked' as const },
        { fieldId: 'f_copy', access: 'read_write' as const },
        { fieldId: 'f_copies', access: 'read_write' as const },
        { fieldId: 'f_copy_values', access: 'read_write' as const },
      ],
    };
    const report = evaluate(schema([lines, copy, copies, copyValues], [perRow]), input, {});
    expect(Object.hasOwn(report.rules[0] ?? {}, 'suggestions')).toBe(false);
    expect(JSON.stringify(report)).not.toContain('classified');
    expect(
      describeFormState(schema([lines, copy, copies, copyValues], [perRow]), input).blockers,
    ).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_line',
        fieldId: 'f_line_qty',
        rowKey: 'row',
        messageKey: 'm.line',
      },
    ]);
  });

  it('keeps a visibly read-only target and refuses applying it whole', () => {
    const compiled = schema([RAM, CPU], [ramRule([SWITCH_CPU])]);
    const session = createEngine(compiled, {
      input: {
        values: { f_ram: 'r128', f_cpu: 'c24' },
        access: [{ fieldId: 'f_cpu', access: 'read_only' }],
      },
      ports: {},
    });
    const blocker = session.getFormState().blockers[0];
    expect(blocker).toEqual({
      kind: 'rule',
      ruleId: 'r_ram',
      fieldId: 'f_ram',
      messageKey: 'm.ram',
      suggestions: [
        {
          labelKey: 'm.alt.cpu',
          operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: 'c40' }],
          disabledReason: 'read_only',
        },
      ],
    });
    if (blocker?.kind !== 'rule' || blocker.suggestions === undefined) {
      throw new Error('the failing rule states the alternative the fixture declares');
    }
    const before = session.values();
    const digest = session.report().reportHash;
    // A host applies an alternative through the session's batch, so the write guard — not the
    // report — is the authority, and it refuses the whole batch with nothing written.
    expect(session.batch(engineOperations(blocker.suggestions[0]))).toEqual({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_cpu',
      origin: 'user',
      operationIndex: 0,
    });
    expect(session.values()).toEqual(before);
    expect(session.report().reportHash).toBe(digest);
  });

  it('refuses applying an alternative whose target lost write access after it was reported', () => {
    const compiled = schema([RAM, CPU], [ramRule([SWITCH_CPU])]);
    // The session is opened on an overlay, so the write it later states is a new access answer
    // for the same session rather than a second source beside a flattened projection.
    const session = createEngine(compiled, {
      input: {
        values: { f_ram: 'r128', f_cpu: 'c24' },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      ports: {},
    });
    const blocker = session.getFormState().blockers[0];
    if (blocker?.kind !== 'rule' || blocker.suggestions === undefined) {
      throw new Error('the failing rule states the alternative the fixture declares');
    }
    expect(blocker.suggestions[0]?.disabledReason).toBe(undefined);
    // The alternative was reported while its target was writable; a later access overlay withdraws
    // that, and the guard refuses the apply rather than trusting what the report said earlier.
    expect(
      session.setAccess({
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_cpu', access: 'read_only' }],
      }).outcome,
    ).toBe('committed');
    const before = session.values();
    const digest = session.report().reportHash;
    expect(session.batch(engineOperations(blocker.suggestions[0]))).toEqual({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_cpu',
      origin: 'user',
      operationIndex: 0,
    });
    expect(session.values()).toEqual(before);
    expect(session.report().reportHash).toBe(digest);
  });
});

describe('a rule whose alternatives do not survive', () => {
  it('states no member and leaves the rest of the report where it was', () => {
    const filtered: CompiledSuggestion = {
      labelKey: 'm.alt.secret',
      operations: [{ kind: 'value', ref: { fieldId: 'f_secret' }, value: string('x') }],
    };
    const input = {
      values: { f_ram: 'r128', f_cpu: 'c24', f_secret: 'classified' },
      access: [{ fieldId: 'f_secret', access: 'masked' as const }],
    };
    const declaring = evaluate(schema([RAM, CPU, SECRET], [ramRule([filtered])]), input, {});
    const silent = evaluate(schema([RAM, CPU, SECRET], [ramRule()]), input, {});
    // The member is absent, not empty: an artifact that declares alternatives the access boundary
    // removes states the report it would have stated with none at all.
    expect(Object.hasOwn(declaring.rules[0] ?? {}, 'suggestions')).toBe(false);
    expect(declaring.access).toEqual(silent.access);
    expect(declaring.diagnostics).toEqual(silent.diagnostics);
    expect(declaring.lookups).toEqual(silent.lookups);
    expect(declaring.status).toBe(silent.status);
    // The one member that legitimately differs is the rule's own hash, because the artifact
    // declares behaviour it did not have before. Everything else is byte-identical.
    const declared = declaring.rules.find((result) => result.ruleId === 'r_ram');
    const without = silent.rules.find((result) => result.ruleId === 'r_ram');
    if (declared === undefined || without === undefined)
      throw new Error('the fixture states one rule');
    expect(declared).toStrictEqual({ ...without, ruleHash: declared.ruleHash });
    expect(
      describeFormState(schema([RAM, CPU, SECRET], [ramRule([filtered])]), input).blockers,
    ).toStrictEqual([{ kind: 'rule', ruleId: 'r_ram', fieldId: 'f_ram', messageKey: 'm.ram' }]);
  });
});

describe('alternatives at a declared row scale', () => {
  // A hang guard, not a latency budget: 67 conjuncts over the declared row scale take about 27 s
  // under V8 coverage on an idle host, so a 30 s bound reported a loaded runner as a hang.
  it.each([40, 67])('retains alternatives at %i conjuncts', { timeout: 180_000 }, (conjuncts) => {
    const atLeastZero: ExprNode = {
      kind: 'compare',
      op: '>=',
      args: [path('$it.f_line_qty'), integer(0)],
    };
    const condition: ExprNode = {
      kind: 'and',
      args: Array.from({ length: conjuncts }, () => atLeastZero),
    };
    const lines: CompiledField = {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_line_key' },
      fields: [
        { fieldId: 'f_line_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' },
      ],
    };
    const perRow: CompiledRule = {
      ruleId: 'r_line',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.line',
      expr: {
        kind: 'compare',
        op: '<',
        args: [path('$it.f_line_qty'), integer(0)],
      },
      suggests: [
        {
          labelKey: 'm.alt.first',
          operations: [{ kind: 'value', ref: { fieldId: 'f_eligible' }, value: condition }],
        },
        {
          labelKey: 'm.alt.second',
          operations: [{ kind: 'value', ref: { fieldId: 'f_eligible' }, value: condition }],
        },
      ],
    };
    const report = evaluate(schema([lines, ELIGIBLE], [perRow]), {
      values: {
        f_lines: Array.from({ length: 10_000 }, (_, index) => ({
          f_line_key: `r${String(index)}`,
          f_line_qty: 0,
        })),
      },
      access: [
        { fieldId: 'f_lines', access: 'read_write' },
        { fieldId: 'f_line_qty', access: 'read_write' },
        { fieldId: 'f_eligible', access: 'read_write' },
      ],
    });
    // Each alternative visits 3n+1 nodes per row. Both are compiler-legal expressions; the pass
    // must account for their actual size rather than silently omitting later rows' alternatives.
    // The explicit scale timeout covers millions of real node visits and the resulting report.
    expect(report.rules).toHaveLength(10_000);
    for (const result of report.rules) {
      expect(result.suggestions?.map((suggestion) => suggestion.labelKey)).toEqual([
        'm.alt.first',
        'm.alt.second',
      ]);
    }
  });

  // The same hang guard as the case above: 200 conjuncts over the declared row scale take about
  // 24 s under V8 coverage on an idle host.
  it('reports a budget refusal instead of silently dropping an alternative', {
    timeout: 180_000,
  }, () => {
    const predicate: ExprNode = {
      kind: 'and',
      args: Array.from({ length: 200 }, () => ({
        kind: 'compare',
        op: '>=',
        args: [path('row.f_line_qty'), integer(0)],
      })),
    };
    const expensive: ExprNode = {
      kind: 'call',
      op: 'all',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'row' },
          source: path('f_lines'),
          predicate,
        },
      ],
    };
    const lines: CompiledField = {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_line_key' },
      fields: [
        { fieldId: 'f_line_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' },
      ],
    };
    const perRow: CompiledRule = {
      ruleId: 'r_line',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.line',
      expr: {
        kind: 'compare',
        op: '<',
        args: [path('$it.f_line_qty'), integer(0)],
      },
      suggests: [
        {
          labelKey: 'm.alt.expensive',
          operations: [{ kind: 'value', ref: { fieldId: 'f_eligible' }, value: expensive }],
        },
      ],
    };
    const report = evaluate(schema([lines, ELIGIBLE], [perRow]), {
      values: {
        f_lines: Array.from({ length: 5_000 }, (_, index) => ({
          f_line_key: `r${String(index)}`,
          f_line_qty: 0,
        })),
      },
      access: [
        { fieldId: 'f_lines', access: 'read_write' },
        { fieldId: 'f_line_qty', access: 'read_write' },
        { fieldId: 'f_eligible', access: 'read_write' },
      ],
    });
    // The comprehension multiplies visits beyond the static expression-size estimate. The
    // condition had already decided FAIL for each row, so a cost refusal from the auxiliary
    // alternative cannot un-decide it: every row keeps its decided failure with no alternative,
    // and the budget is reported once rather than per row.
    expect(report.rules).toHaveLength(5_000);
    expect(report.rules.every((result) => result.status === 'FAIL')).toBe(true);
    expect(report.rules.every((result) => result.suggestions === undefined)).toBe(true);
    expect(
      report.diagnostics.filter((diagnostic) => diagnostic.code === 'COST_BUDGET_EXCEEDED'),
    ).toHaveLength(1);
  });
});

describe('the published report contract', () => {
  const reportValidator = new Validator(
    parseRestrictedJson(
      readFileSync(nodePath.join(repoRoot, 'spec/metaschema/report.v1.json'), 'utf8'),
    ) as Schema,
    '2020-12',
    false,
  );

  it('accepts a report whose failing rule carries its alternatives', () => {
    const carrying: CompiledRule = {
      ruleId: 'r_ram',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_ram',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.ram',
      expr: compare(path('f_ram'), string('r64')),
      suggests: [
        SWITCH_CPU,
        { labelKey: 'm.alt.null', operations: [{ kind: 'null', ref: { fieldId: 'f_cpu' } }] },
        { labelKey: 'm.alt.remove', operations: [{ kind: 'remove', ref: { fieldId: 'f_cpu' } }] },
      ],
    };
    const report = evaluate(schema([RAM, CPU], [carrying]), HOLDING_128, {});
    const validated = reportValidator.validate(report);
    expect(validated.errors, JSON.stringify(validated.errors)).toEqual([]);
    expect(validated.valid).toBe(true);
  });
});

/** The session operations that apply one alternative, as a host issues them. */
function engineOperations(suggestion: EvaluatedSuggestion | undefined): readonly EngineOperation[] {
  if (suggestion === undefined) throw new Error('the fixture states one alternative');
  // The host's own projection, not a second mapping here: this suite proves the function a
  // reader's accepted alternative is applied through.
  return toEngineOperations(suggestion.operations, 'user');
}

/** A lookup port that counts the table reads reaching it, delegated to a store it wraps. */
function countingPort(store: MemoryLookupStore): {
  readonly port: LookupPort;
  readonly reads: () => number;
} {
  let reads = 0;
  return {
    port: {
      contains: (tableId, value, recordDate) => {
        reads += 1;
        return store.contains(tableId, value, recordDate);
      },
      resolve: (tableId, keys, asOf) => {
        reads += 1;
        return store.resolve(tableId, keys, asOf);
      },
      decide: (tableId, inputs, asOf) => {
        reads += 1;
        return store.decide(tableId, inputs, asOf);
      },
      decideKeys: (tableId, keys, asOf) => {
        reads += 1;
        return store.decideKeys(tableId, keys, asOf);
      },
    },
    reads: () => reads,
  };
}
