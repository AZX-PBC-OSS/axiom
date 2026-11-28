import { describe, expect, it } from 'vitest';
import {
  createEngine,
  deriveFormState,
  describeFormState,
  evaluateForm,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import {
  derivedFieldEntries,
  reportRowTokenBuilds,
  ruleResultsRead,
} from '../../dist/eval/state/measurement.js';
import { indexDerivedRules } from '../../dist/eval/state/field-state.js';
import { deriveReadiness } from '../../dist/eval/state/readiness.js';
import { NO_FORM_STATE_OPTIONS } from '../../dist/eval/state/options.js';
import type { FormSnapshot } from '../../dist/eval/state/snapshot.js';

/**
 * The readiness fold and a row's rule answers are read from the one index a pass builds.
 *
 * Both used to re-walk what the index already grouped: readiness asked every rule whether it
 * left an `UNKNOWN` result by scanning that rule's results, and a row asked its rules four
 * separate questions, building the row's lookup token once per (rule, row) pair. With one item
 * rule over one array the counts were the same; with R rules over N rows they were R×N, which is
 * the work these bounds state as a property of the artifact's own size.
 */

function writeAccess(fieldIds: readonly string[]): AccessEntry[] {
  return fieldIds.map((fieldId) => ({ fieldId, access: 'read_write' }));
}

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const compare = (op: '>=' | '==' | '!=', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});

function message(source: string): {
  source: string;
  nodes: { kind: 'content'; value: string }[];
  locale: 'en';
} {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

/** One natural-keyed array with `rules` item rules naming the same member. */
function wideRuleForm(
  rules: number,
  rows: number,
): { readonly compiled: CompiledSchema; readonly input: EvaluationInput } {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_head', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
    },
  ];
  const compiledRules: CompiledRule[] = Array.from({ length: rules }, (_unused, index) => ({
    ruleId: `r_${String(index).padStart(3, '0')}`,
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_qty',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'validate.qty',
    expr: compare('>=', path('$it.f_qty'), integer(0)),
  }));
  return {
    compiled: {
      schemaId: `scale_rules_${String(rules)}_${String(rows)}`,
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: compiledRules,
      messages: { 'validate.qty': { en: message('qty') } },
    },
    input: {
      values: {
        f_head: 'h',
        f_rows: Array.from({ length: rows }, (_unused, index) => ({
          f_key: `r_${String(index)}`,
          f_qty: index,
        })),
      },
      access: writeAccess(['f_head', 'f_rows', 'f_key', 'f_qty']),
    },
  };
}

/** Whether one property key is an array index, so a read through it is a result examination. */
function isIndex(key: string): boolean {
  return key !== '' && String(Number(key)) === key;
}

describe('readiness reads the pass index, never the report again', () => {
  it('examines no report result when the index already states the answer', () => {
    const { compiled, input } = wideRuleForm(200, 70);
    const snapshot = evaluateForm(compiled, input, {});
    const state = deriveFormState(compiled, snapshot);
    const index = indexDerivedRules(compiled, snapshot.report);

    let examined = 0;
    const counted = new Proxy(snapshot.report.rules, {
      get(target, key, receiver) {
        if (typeof key === 'string' && isIndex(key)) examined += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    const countedSnapshot: FormSnapshot = {
      ...snapshot,
      report: { ...snapshot.report, rules: counted },
    };
    const readiness = deriveReadiness(
      compiled,
      countedSnapshot,
      state.fields,
      index,
      NO_FORM_STATE_OPTIONS,
    );

    // `hasDeferredChecks` and `undecidedBlockers` each used to walk the report per rule, which
    // is rules × rows of result reads on every commit. The index states both in the one pass
    // that already reads every result, so readiness indexes nothing.
    expect(examined).toBe(0);
    expect(readiness).toEqual(
      deriveReadiness(compiled, snapshot, state.fields, index, NO_FORM_STATE_OPTIONS),
    );
    expect(readiness.hasDeferredChecks).toBe(false);
  });

  it('reads each report result once per derivation', () => {
    const { compiled, input } = wideRuleForm(12, 30);
    const snapshot = evaluateForm(compiled, input, {});
    const before = ruleResultsRead();
    deriveFormState(compiled, snapshot);
    expect(ruleResultsRead() - before).toBe(snapshot.report.rules.length);
  });
});

describe("a row's rules share one lookup token", () => {
  it('builds one token per addressed row, not one per rule-row pair', () => {
    const rules = 200;
    const rows = 70;
    const { compiled, input } = wideRuleForm(rules, rows);
    const engine = createEngine(compiled, { input, ports: {} });

    const tokensBefore = reportRowTokenBuilds();
    const entriesBefore = derivedFieldEntries();
    // A real row write: the member's value changes, so its rows are re-derived.
    engine.setValue({ fieldId: 'f_qty', rowKey: 'r_0' }, 1, 'user');

    // One token serves every rule that asks about the row, so the count is the rows the pass
    // derived — where building it inside each lookup built rules × rows, 14 000 at this size.
    expect(reportRowTokenBuilds() - tokensBefore).toBe(rows);
    // The derivation still re-states exactly the entries the change reaches.
    expect(derivedFieldEntries() - entriesBefore).toBeLessThan(4);

    // The counted path is the same answer as a stateless derivation of the committed record.
    const description = {
      values: engine.values(),
      access: input.access ?? [],
      sessionWrites: engine.sessionWrites(),
    };
    expect(engine.getFormState()).toEqual(describeFormState(compiled, description));
  }, 120_000);

  it('states the same row facts when one member carries every rule kind', () => {
    // The consolidation reads the member's rules once. Each kind must still decide its own
    // fact: the requirement folds, the enablement contradicts, the message attaches and the
    // writer owns the cell.
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      },
    ];
    const rules: readonly CompiledRule[] = [
      {
        ruleId: 'r_required',
        kind: 'required',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        expr: compare('!=', path('$it.f_key'), { kind: 'literal', domain: 'string', value: '' }),
      },
      {
        ruleId: 'r_enabled',
        kind: 'enabled',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        expr: compare('!=', path('$it.f_key'), { kind: 'literal', domain: 'string', value: 'b' }),
      },
      {
        ruleId: 'r_validate',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.qty',
        expr: compare('!=', path('$it.f_key'), { kind: 'literal', domain: 'string', value: 'b' }),
      },
      {
        ruleId: 'r_write',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        evaluateOn: 'client',
        expr: integer(7),
      },
    ];
    const compiled: CompiledSchema = {
      schemaId: 'row_facts_one_loop',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules,
      messages: { 'validate.qty': { en: message('qty') } },
    };
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_key: 'a', f_qty: 1 },
          { f_key: 'b', f_qty: 2 },
        ],
      },
      access: writeAccess(['f_rows', 'f_key', 'f_qty']),
    });
    const row = state.fields.find((field) => field.fieldId === 'f_qty')?.rows?.[0];
    expect(row).toMatchObject({
      rowKey: 'a',
      required: true,
      enabled: true,
      computation: { kind: 'value', value: 7 },
      missingRequired: 'satisfied',
    });
    expect(row?.messages).toEqual([]);
    // The second row fails the enablement and the check, and its writer still owns the cell.
    const second = state.fields.find((field) => field.fieldId === 'f_qty')?.rows?.[1];
    expect(second?.enabled).toBe(false);
    expect(second?.messages).toEqual([
      {
        ruleId: 'r_validate',
        severity: 'block',
        status: 'FAIL',
        messageKey: 'validate.qty',
      },
    ]);
    expect(second?.computation).toEqual({ kind: 'value', value: 7 });
  });
});

describe('an undecided row still raises the blocker that names it', () => {
  it('states the first undecided result the index recorded', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      },
    ];
    const broken: CompiledRule = {
      ruleId: 'r_broken',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.broken',
      // An operation no runtime implements: the engine records a block diagnostic and leaves
      // the row undecided rather than guessing.
      // Deliberately outside `CallOperator`: the case asserts the engine refuses to guess.
      expr: { kind: 'call', op: 'not_a_builtin' as never, args: [] },
    };
    const state = describeFormState(
      {
        schemaId: 'undecided_row_blocker',
        schemaVersion: 1,
        exprVersion: 1,
        fields,
        rules: [broken],
        messages: { 'validate.broken': { en: message('broken') } },
      },
      {
        values: { f_rows: [{ f_key: 'a', f_qty: 1 }] },
        access: writeAccess(['f_rows', 'f_key', 'f_qty']),
      },
    );
    expect(state.ready).toBe(false);
    expect(state.blockers).toContainEqual({
      kind: 'rule',
      ruleId: 'r_broken',
      fieldId: 'f_qty',
      rowKey: 'a',
      messageKey: 'validate.broken',
    });
  });
});
