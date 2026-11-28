import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  canonicalizeRestricted,
  createEngine,
  deriveFormState,
  describeFormState,
  evaluateForm,
} from '@azx-pbc/axiom-runtime';
import { deliveryIndexWalks, evaluateAllNaive } from '@azx-pbc/axiom-runtime/testing';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import {
  addressingsBuilt,
  bindingSnapshotBuilds,
  closureRuleScans,
  compiledRulesRead,
  derivedFieldEntries,
  reportRowTokenBuilds,
  rowKeyScans,
  ruleResultsRead,
} from '../../dist/eval/state/measurement.js';
import { indexDerivedRules } from '../../dist/eval/state/field-state.js';
import { bindingDiffExaminations } from '../../dist/eval/engine/measurement.js';
import { closureOf, engineGraph, NO_CHANGES } from '../../dist/eval/engine/deps.js';
import { differingBindings } from '../../dist/eval/engine/snapshot.js';

/**
 * The derivation's algorithmic properties, counted rather than timed.
 *
 * Three passes once did work proportional to the whole form on every commit: an item-rule
 * result lookup scanned the report once per row, every commit re-derived every declaration and
 * row, and `getField` rebuilt and re-froze a container snapshot on every read. A stopwatch
 * cannot state any of those as a property of the code, so each test reads a measurement hook
 * (the same shape as `wireValidations`) and bounds the work by the artifact's own size. The
 * report bytes are compared against the deliberately separate assembler so the counted path is
 * not a cheaper answer.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const decimal = (value: string): ExprNode => ({ kind: 'literal', domain: 'decimal', value });
const compare = (op: '>' | '>=', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});

/** One no-argument message, so a rule that reports carries the catalogue entry it names. */
function message(source: string): {
  source: string;
  nodes: { kind: 'content'; value: string }[];
  locale: 'en';
} {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

function writeAccess(fieldIds: readonly string[]): AccessEntry[] {
  return fieldIds.map((fieldId) => ({ fieldId, access: 'read_write' }));
}

/** A natural-keyed array with one cell rule on `f_qty`. */
function rowArtifact(rows: number): CompiledSchema {
  const fields: readonly CompiledField[] = [
    { fieldId: 'f_header', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_id' },
      fields: [
        { fieldId: 'f_id', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
    },
  ];
  const rules: readonly CompiledRule[] = [
    {
      ruleId: 'r_row_qty',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.qty',
      expr: compare('>=', path('$it.f_qty'), integer(0)),
    },
  ];
  return {
    schemaId: `perf_rows_${String(rows)}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules,
    messages: { 'validate.qty': { en: message('qty must not be negative') } },
  };
}

function rowInput(rows: number): EvaluationInput {
  return {
    values: {
      f_header: 'h',
      f_rows: Array.from({ length: rows }, (_unused, index) => ({
        f_id: `r_${String(index)}`,
        f_qty: (index % 7) + 1,
      })),
    },
    access: writeAccess(['f_header', 'f_rows', 'f_id', 'f_qty']),
  };
}

/** A hundred scalar fields, forty-nine field rules and one item rule over an array. */
function formArtifact(rows: number): {
  readonly compiled: CompiledSchema;
  readonly input: EvaluationInput;
} {
  const scalarIds = Array.from(
    { length: 100 },
    (_unused, index) => `f_${String(index).padStart(3, '0')}`,
  );
  const fields: CompiledField[] = scalarIds.map((fieldId) => ({
    fieldId,
    primitive: 'decimal',
    control: 'decimal',
  }));
  fields.push({
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    ],
  });
  const rules: CompiledRule[] = scalarIds.slice(0, 49).map((fieldId, index) => ({
    ruleId: `r_field_${String(index)}`,
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'validate.positive',
    expr: compare('>', path(fieldId), decimal('0')),
  }));
  rules.push({
    ruleId: 'r_item_amount',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.row_amount',
    expr: compare('>', path('$it.f_amount'), decimal('0')),
  });
  const values: Record<string, unknown> = {};
  for (const fieldId of scalarIds) values[fieldId] = '1';
  values['f_rows'] = Array.from({ length: rows }, (_unused, index) => ({
    f_row_key: `r_${String(index)}`,
    f_qty: (index % 5) + 1,
    f_amount: '1',
  }));
  return {
    compiled: {
      schemaId: 'perf_form',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules,
      messages: {
        'validate.positive': { en: message('positive') },
        'validate.row_amount': { en: message('row positive') },
      },
    },
    input: {
      values,
      access: writeAccess([...scalarIds, 'f_rows', 'f_row_key', 'f_qty', 'f_amount']),
    },
  };
}

describe('item-rule result lookup is indexed, not scanned per row', () => {
  it('builds row tokens in proportion to the rows, not the rows squared', () => {
    const rows = 3000;
    const compiled = rowArtifact(rows);
    const input = rowInput(rows);
    const engine = createEngine(compiled, { input, ports: {} });

    const before = reportRowTokenBuilds();
    engine.setValue({ fieldId: 'f_qty', rowKey: 'r_0' }, 9, 'user');
    const built = reportRowTokenBuilds() - before;

    // One token per row: a row is asked once per lookup and the answer is keyed by its token.
    // The old implementation built one per candidate result, so this pass built roughly nine
    // million. An exact bound, not a slack one: twice the rows or one token per lookup fails.
    expect(built).toBe(rows);

    expect(canonicalizeRestricted(engine.report())).toBe(
      canonicalizeRestricted(
        evaluateAllNaive(compiled, { values: engine.values(), access: input.access ?? [] }, {}),
      ),
    );
  }, 120_000);
});

describe('a commit derives only the entries the change reaches', () => {
  it('carries untouched declarations and rows over instead of re-deriving the form', () => {
    const { compiled, input } = formArtifact(60);
    const engine = createEngine(compiled, { input, ports: {} });
    // The opening pass derives everything; the counts below are the commits that follow it.
    const sessionWrites: { readonly fieldId: string }[] = [{ fieldId: 'f_000' }];
    engine.setValue({ fieldId: 'f_000' }, '2', 'user');

    const beforeUnrelated = derivedFieldEntries();
    engine.setValue({ fieldId: 'f_060' }, '3', 'user');
    // `f_060` has no rule naming it, so its own entry is the only one whose facts moved: one
    // entry is the contract, and a second one means a declaration it does not reach was rebuilt.
    expect(derivedFieldEntries() - beforeUnrelated).toBe(1);
    sessionWrites.push({ fieldId: 'f_060' });

    const beforeRelated = derivedFieldEntries();
    engine.setValue({ fieldId: 'f_001' }, '4', 'user');
    // `r_field_1` names `f_001`; the field's own entry is what the pass derives and the rule's
    // result rides on it, so the count is one and not one per reader of the field.
    expect(derivedFieldEntries() - beforeRelated).toBe(1);
    sessionWrites.push({ fieldId: 'f_001' });

    // Carrying entries over must not carry a stale answer: the bytes agree with the assembler,
    // and the whole derived state agrees with a stateless derivation of the same record.
    const snapshotInput = {
      values: engine.values(),
      access: input.access ?? [],
      sessionWrites,
    };
    expect(canonicalizeRestricted(engine.report())).toBe(
      canonicalizeRestricted(evaluateAllNaive(compiled, snapshotInput, {})),
    );
    expect(engine.getFormState()).toEqual(describeFormState(compiled, snapshotInput));
  }, 120_000);

  /**
   * The reuse predicate is only sound if `affected` names every field an operation can move.
   * Comparing the whole delivered state to a stateless derivation after generated writes is the
   * contract for that: a missed ancestor, sibling, row identity or rule target states a stale
   * entry and fails here even when the report bytes happen to agree.
   */
  const formStepArb = fc.oneof(
    fc.record({
      kind: fc.constant('scalar' as const),
      fieldId: fc.constantFrom('f_000', 'f_001', 'f_060'),
      value: fc.integer({ min: -3, max: 9 }),
    }),
    fc.record({
      kind: fc.constant('member' as const),
      index: fc.integer({ min: 0, max: 5 }),
      qty: fc.integer({ min: -2, max: 6 }),
    }),
    fc.record({
      kind: fc.constant('append' as const),
      qty: fc.integer({ min: -2, max: 6 }),
    }),
    fc.record({
      kind: fc.constant('insert' as const),
      index: fc.integer({ min: 0, max: 5 }),
      qty: fc.integer({ min: -2, max: 6 }),
    }),
    fc.record({ kind: fc.constant('remove' as const), index: fc.integer({ min: 0, max: 5 }) }),
    fc.record({
      kind: fc.constant('move' as const),
      from: fc.integer({ min: 0, max: 5 }),
      to: fc.integer({ min: 0, max: 5 }),
    }),
  );

  it('states the same form state as a stateless derivation after generated writes', () => {
    // What each run actually compared, and which mutation kinds it accepted. A step the engine
    // refuses compares nothing — both sides see the same unchanged state — so without these two
    // tallies a regression that made the array mutators refuse would turn eighty runs of row
    // churn into a vacuous pass over whatever scalars happened to commit.
    let committed = 0;
    const accepted = new Map<string, number>();

    fc.assert(
      fc.property(fc.array(formStepArb, { minLength: 1, maxLength: 8 }), (steps) => {
        const { compiled, input } = formArtifact(6);
        const engine = createEngine(compiled, { input, ports: {} });
        let next = 0;
        for (const step of steps) {
          const keys = engine.getField('f_rows').addressableRows ?? [];
          const outcome =
            step.kind === 'scalar'
              ? engine.setValue({ fieldId: step.fieldId }, String(step.value), 'user')
              : step.kind === 'member'
                ? engine.setValue(
                    { fieldId: 'f_qty', rowKey: keys[step.index] ?? '' },
                    step.qty,
                    'user',
                  )
                : step.kind === 'append'
                  ? engine.append(
                      'f_rows',
                      { f_row_key: `a${String(next)}`, f_qty: step.qty, f_amount: '1' },
                      'user',
                    )
                  : step.kind === 'insert'
                    ? engine.insert(
                        'f_rows',
                        step.index,
                        { f_row_key: `i${String(next)}`, f_qty: step.qty, f_amount: '1' },
                        'user',
                      )
                    : step.kind === 'remove'
                      ? engine.remove('f_rows', keys[step.index] ?? '', 'user')
                      : engine.moveRow('f_rows', keys[step.from] ?? '', step.to, 'user');
          next += 1;
          if (outcome.outcome === 'refused') {
            // A stale index, an out-of-range move and a no-op write are legitimate refusals; a
            // refused array mutation that is not one of those would hide a broken artifact
            // rather than test the derivation.
            expect(outcome.code, `a ${step.kind} step was refused`).not.toBe('ACCESS_DENIED');
            continue;
          }
          committed += 1;
          accepted.set(step.kind, (accepted.get(step.kind) ?? 0) + 1);
          const description = {
            values: engine.values(),
            access: input.access ?? [],
            sessionWrites: engine.sessionWrites(),
          };
          expect(engine.getFormState()).toEqual(describeFormState(compiled, description));
        }
      }),
      { numRuns: 80 },
    );

    // The property compared something, and it compared every kind of write at least once. The
    // fixed scenarios above exercise scalars; these tallies are what keep the generated
    // sequences honest about row churn, insertion, removal and movement.
    expect(committed).toBeGreaterThan(0);
    for (const kind of ['scalar', 'member', 'append', 'insert', 'remove', 'move']) {
      expect(accepted.get(kind) ?? 0, `no ${kind} write was accepted`).toBeGreaterThan(0);
    }
  }, 120_000);
});

describe('the commit diff examines only the entries the change reaches', () => {
  it('compares one binding for a write that moves one declaration', () => {
    const { compiled, input } = formArtifact(60);
    const engine = createEngine(compiled, { input, ports: {} });
    // The first commit settles the form; the count below is the one that follows it.
    engine.setValue({ fieldId: 'f_000' }, '2', 'user');
    const before = engine.getFormState();

    const counted = bindingDiffExaminations();
    engine.setValue({ fieldId: 'f_060' }, '3', 'user');

    // `f_060` is named by no rule, so its entry is the only one whose facts moved: one
    // examination to decide the bindings that changed, one to state the patch.
    expect(bindingDiffExaminations() - counted).toBe(2);

    // The budget is a count of moved declarations, not of declarations: the form holds far
    // more, and comparing every one of them is the work the skip removes.
    const after = engine.getFormState();
    engine.setValue({ fieldId: 'f_000' }, '4', 'user');
    const planted = bindingDiffExaminations();
    for (const [index, field] of after.fields.entries()) {
      const previous = before.fields[index];
      if (previous !== undefined) differingBindings(previous, field);
    }
    expect(bindingDiffExaminations() - planted).toBe(after.fields.length);
    expect(after.fields.length).toBeGreaterThan(2 * 2);
  }, 120_000);

  it('does not compare a container a pass carried over unchanged', () => {
    const { compiled, input } = formArtifact(6);
    const engine = createEngine(compiled, { input, ports: {} });
    engine.setValue({ fieldId: 'f_000' }, '2', 'user');
    const before = engine.getFormState();
    const array = before.fields.find((field) => field.fieldId === 'f_rows');
    expect(array?.rows).toHaveLength(6);

    const counted = bindingDiffExaminations();
    engine.setValue({ fieldId: 'f_061' }, '3', 'user');

    // One scalar entry moved; the six-row container states the object the observed form holds,
    // so neither its row list nor its order is walked.
    expect(bindingDiffExaminations() - counted).toBe(2);
    const after = engine.getFormState();
    expect(after.fields.find((field) => field.fieldId === 'f_rows')).toBe(array);
  }, 120_000);
});

describe('a binding snapshot is built once per entry, not per read', () => {
  it('returns the cached container snapshot while its entry holds, and a new one after a write', () => {
    const rows = 30_000;
    const compiled = rowArtifact(rows);
    const engine = createEngine(compiled, { input: rowInput(rows), ports: {} });

    // The first read builds the container's snapshot; every later read of the same entry is
    // a map hit.
    const first = engine.getField('f_rows');
    const before = bindingSnapshotBuilds();
    const second = engine.getField('f_rows');
    const third = engine.getField('f_rows');
    expect(bindingSnapshotBuilds() - before).toBe(0);
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.rows)).toBe(true);

    // A write to an unrelated field reuses the container's entry, so it is still the same object
    // and still free.
    engine.setValue({ fieldId: 'f_header' }, 'h2', 'user');
    const afterUnrelated = engine.getField('f_rows');
    expect(bindingSnapshotBuilds() - before).toBe(0);
    expect(afterUnrelated).toBe(first);

    // A write to the container states new facts, so the next read builds exactly one snapshot
    // and it is frozen.
    engine.append('f_rows', { f_id: 'r_new', f_qty: 1 }, 'user');
    const afterWrite = engine.getField('f_rows');
    expect(bindingSnapshotBuilds() - before).toBe(1);
    expect(afterWrite).not.toBe(first);
    expect(Object.isFrozen(afterWrite)).toBe(true);
    expect(Object.isFrozen(afterWrite.rows)).toBe(true);
  }, 120_000);
});

/**
 * `rules` decimal declarations, each with one `validate` reading only its own field.
 *
 * The record supplies one value, so the rule work is one comparison: whatever a derivation costs
 * beyond that at this size is per-rule bookkeeping, which is exactly what the counts bound.
 */
function ruleCountArtifact(rules: number): CompiledSchema {
  const fields: CompiledField[] = Array.from({ length: rules }, (_unused, index) => ({
    fieldId: `f_${String(index).padStart(3, '0')}`,
    primitive: 'decimal',
    control: 'decimal',
  }));
  const compiledRules: CompiledRule[] = fields.map((field, index) => ({
    ruleId: `r_${String(index).padStart(3, '0')}`,
    kind: 'validate',
    scope: 'field',
    fieldId: field.fieldId,
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'validate.positive',
    expr: compare('>', path(field.fieldId), decimal('0')),
  }));
  return {
    schemaId: `perf_rules_${String(rules)}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules: compiledRules,
    messages: { 'validate.positive': { en: message('positive') } },
  };
}

describe('a derivation reads each report result once, and each compiled rule twice', () => {
  /**
   * Readiness answered "what did rule X decide" and writer ownership answered "does a writer own
   * this field" by scanning the whole list per rule or per field — the rules squared, and with
   * one result per row the rules times the rows. The counts are the property: one grouping pass
   * reads every report result, and the rule list is read once to derive the writer targets and
   * once to index each rule by the field it decides. Two passes, not one: the counter used to
   * sit at `rules` because the indexing pass was unmeasured, so it could never exceed the list.
   */
  it.each([100, 200, 400, 800])(
    'reads %i rules twice and the report’s results once',
    (rules) => {
      const compiled = ruleCountArtifact(rules);
      const input: EvaluationInput = {
        values: { f_000: '1' },
        access: writeAccess(['f_000']),
      };
      const snapshot = evaluateForm(compiled, input, {});
      expect(snapshot.report.rules).toHaveLength(rules);

      const resultsBefore = ruleResultsRead();
      const rulesBefore = compiledRulesRead();
      const state = deriveFormState(compiled, snapshot);

      expect(state.fields).toHaveLength(rules);
      expect(ruleResultsRead() - resultsBefore).toBe(snapshot.report.rules.length);
      expect(compiledRulesRead() - rulesBefore).toBe(2 * rules);
    },
    60_000,
  );

  it('counts a planted extra pass over the rule list, so the bound can fail', () => {
    const rules = 100;
    const compiled = ruleCountArtifact(rules);
    const input: EvaluationInput = {
      values: { f_000: '1' },
      access: writeAccess(['f_000']),
    };
    const snapshot = evaluateForm(compiled, input, {});

    const before = compiledRulesRead();
    deriveFormState(compiled, snapshot);
    expect(compiledRulesRead() - before).toBe(2 * rules);

    // A duplicated indexing pass is exactly what the finding describes; the same hook sees the
    // third walk, so the equality above is a real bound rather than a ceiling the counter
    // cannot reach.
    indexDerivedRules(compiled, snapshot.report);
    expect(compiledRulesRead() - before).toBe(3 * rules);
  });
});

/**
 * One array of `rows` rows with five member declarations: its key and four cells.
 *
 * Every member asks the array which row it belongs to, so the pass used to build the array's
 * whole addressing six times — once for the container and once per member.
 */
const WIDE_MEMBERS: readonly CompiledField[] = [
  { fieldId: 'f_c1', primitive: 'string', control: 'text' },
  { fieldId: 'f_c2', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_c3', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_c4', primitive: 'boolean', control: 'checkbox' },
];

const WIDE_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_id' },
    fields: [{ fieldId: 'f_id', primitive: 'string', control: 'text' }, ...WIDE_MEMBERS],
  },
];

/** Every array declaration in a field list, nested ones included. */
function declaredArrays(fields: readonly CompiledField[]): number {
  return fields.reduce(
    (total, field) =>
      total +
      (field.primitive === 'array' && field.rowKey !== undefined ? 1 : 0) +
      declaredArrays(field.fields ?? []),
    0,
  );
}

function wideArtifact(rows: number): CompiledSchema {
  return {
    schemaId: `perf_wide_rows_${String(rows)}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields: WIDE_FIELDS,
    rules: [
      {
        ruleId: 'r_wide_c2',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_c2',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'validate.positive',
        expr: compare('>=', path('$it.f_c2'), integer(0)),
      },
    ],
    messages: { 'validate.positive': { en: message('positive') } },
  };
}

function wideInput(rows: number): EvaluationInput {
  return {
    values: {
      f_rows: Array.from({ length: rows }, (_unused, index) => ({
        f_id: `r_${String(index)}`,
        f_c1: `cell-${String(index)}`,
        f_c2: index % 5,
        f_c3: '1',
        f_c4: index % 2 === 0,
      })),
    },
    access: writeAccess(['f_rows', 'f_id', ...WIDE_MEMBERS.map((member) => member.fieldId)]),
  };
}

describe('one array addressing is derived once per pass, not once per member', () => {
  it('builds one addressing for a five-member array and states the same cells', () => {
    const rows = 3000;
    const compiled = wideArtifact(rows);
    const input = wideInput(rows);
    // The declaration count is the bound: one array, so one addressing for the whole pass, where
    // asking per member built `1 + 5` copies of the same 3000 rows and the same token set. Five
    // member declarations and one container is seven builds before the cache.
    expect(declaredArrays(WIDE_FIELDS)).toBe(1);

    const addressingBefore = addressingsBuilt();
    const entriesBefore = derivedFieldEntries();
    const state = describeFormState(compiled, input, {});

    expect(addressingsBuilt() - addressingBefore).toBe(declaredArrays(WIDE_FIELDS));
    // Every declaration was derived exactly once: one array and its five members.
    expect(derivedFieldEntries() - entriesBefore).toBe(6);

    // The values are what they were: the same rows, keys and cells the record holds.
    const array = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(array?.rowAddressing).toBe('natural');
    expect(array?.addressableRows).toHaveLength(rows);
    expect(array?.addressableRows?.[0]).toBe('r_0');
    expect(array?.addressableRows?.at(-1)).toBe(`r_${String(rows - 1)}`);
    expect(array?.rows).toHaveLength(rows);
    expect(array?.rows?.[0]?.rowKey).toBe('r_0');
    expect(array?.rows?.[1]?.value).toEqual({
      kind: 'value',
      value: {
        f_id: 'r_1',
        f_c1: 'cell-1',
        f_c2: 1,
        f_c3: '1',
        f_c4: false,
      },
    });
    const member = state.fields.find((field) => field.fieldId === 'f_c2');
    expect(member?.rows).toHaveLength(rows);
    expect(member?.rows?.slice(0, 3).map((row) => [row.rowKey, row.value])).toEqual([
      ['r_0', { kind: 'value', value: 0 }],
      ['r_1', { kind: 'value', value: 1 }],
      ['r_2', { kind: 'value', value: 2 }],
    ]);
  }, 120_000);

  it('states the same derived facts from a session, with one addressing per pass', () => {
    const rows = 3000;
    const compiled = wideArtifact(rows);
    const input = wideInput(rows);
    const addressingBefore = addressingsBuilt();
    const engine = createEngine(compiled, { input, ports: {} });

    expect(addressingsBuilt() - addressingBefore).toBe(declaredArrays(WIDE_FIELDS));
    // The engine's answer is the stateless derivation of the same record, byte for byte.
    expect(engine.getFormState()).toEqual(
      describeFormState(compiled, { values: engine.values(), access: input.access ?? [] }),
    );
    expect(canonicalizeRestricted(engine.report())).toBe(
      canonicalizeRestricted(
        evaluateAllNaive(compiled, { values: engine.values(), access: input.access ?? [] }, {}),
      ),
    );
  }, 120_000);

  it('answers no array for a pass that derives no array entry, and one for a row write', () => {
    // The cache is lazy: a pass that carries every array entry over asks no array anything, and
    // the array it does touch is answered once however many members the change reaches.
    const { compiled, input } = formArtifact(60);
    const engine = createEngine(compiled, { input, ports: {} });
    const beforeScalar = addressingsBuilt();
    engine.setValue({ fieldId: 'f_000' }, '2', 'user');
    expect(addressingsBuilt() - beforeScalar).toBe(0);

    const beforeRow = addressingsBuilt();
    engine.setValue({ fieldId: 'f_qty', rowKey: 'r_0' }, 2, 'user');
    expect(addressingsBuilt() - beforeRow).toBe(1);
  }, 120_000);
});

const call = (op: 'is_relevant' | 'no_blocking', arg: ExprNode): ExprNode => ({
  kind: 'call',
  op,
  args: [arg],
});
const and = (left: ExprNode, right: ExprNode): ExprNode => ({ kind: 'and', args: [left, right] });
const stringLiteral = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });

/**
 * `ruleCountArtifact` plus the four rules whose edges a closure can only find behind a call.
 *
 * The plain `validate` rules that make up the bulk reach neither of the closure's two index-only
 * edges: they are `warn`, so no block-kind fold reaches them, and none of them asks
 * `is_relevant`. This artifact states both edges over that bulk: one `visible` rule and one rule
 * that consults visibility, and one rule that folds the block kind an `enabled` rule carries.
 * Each extra rule is written as its own declaration so the reached set is four rules whatever
 * the bulk is, which is what lets the same decision be compared at two sizes.
 */
function closureScaleArtifact(rules: number): CompiledSchema {
  const base = ruleCountArtifact(rules);
  return {
    ...base,
    schemaId: `perf_closure_${String(rules)}`,
    fields: [
      ...base.fields,
      { fieldId: 'f_gate', primitive: 'boolean', control: 'switch' },
      { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
      { fieldId: 'f_flag', primitive: 'string', control: 'text' },
    ],
    rules: [
      ...(base.rules ?? []),
      {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'field',
        fieldId: 'f_hidden',
        evaluateOn: 'client',
        expr: path('f_gate'),
      },
      {
        ruleId: 'r_consults',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.relevance',
        expr: call('is_relevant', path('f_hidden')),
      },
      {
        ruleId: 'r_folds',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.fold',
        expr: and(path('f_gate'), call('no_blocking', stringLiteral('enabled'))),
      },
      {
        ruleId: 'r_enabled',
        kind: 'enabled',
        scope: 'field',
        fieldId: 'f_flag',
        severity: 'block',
        evaluateOn: 'client',
        expr: path('f_gate'),
      },
    ],
    messages: {
      ...base.messages,
      'validate.relevance': { en: message('relevance') },
      'validate.fold': { en: message('fold') },
    },
  };
}

/** The rules one write to the gate reaches: the same four at every size. */
const GATE_CLOSURE: readonly string[] = ['r_enabled', 'r_folds', 'r_visible', 'r_consults'];

describe('a closure follows a visible or folded edge through the artifact index, not a scan', () => {
  /**
   * A changed `visible` rule re-enters every rule asking `is_relevant`, and a folded block kind
   * re-enters every block rule of that kind. Both destination lists were found by walking the
   * whole rule list inside the fixpoint, so a session that writes once per rule paid the rules
   * squared: this artifact with 200 rules and 100 writes walked 40 800 rules, and with 400 rules
   * and 200 writes 161 600. The artifact states both lists, one write walks two rules instead,
   * and the closure it reaches is four rules at either size.
   */
  it.each([200, 400])(
    'reaches four rules with a count that grows with the rules, not their square',
    (rules) => {
      const compiled = closureScaleArtifact(rules);
      const declaredRules = compiled.rules ?? [];
      const input: EvaluationInput = {
        values: { f_000: '1', f_gate: false, f_hidden: 'h', f_flag: 'v' },
        access: writeAccess([
          ...new Set([
            ...declaredRules.flatMap((rule) => (rule.fieldId === undefined ? [] : [rule.fieldId])),
            ...compiled.fields.map((field) => field.fieldId),
          ]),
        ]),
      };
      const engine = createEngine(compiled, { input, ports: {} });
      const writes = rules / 2;

      // The reachable set is stated once by the artifact, so it is the four extra rules at both
      // sizes and in the same order: the index preserves the rule list's order.
      const closure = [
        ...closureOf(engineGraph(compiled), { ...NO_CHANGES, fields: new Set(['f_gate']) }),
      ];
      expect(closure).toEqual(GATE_CLOSURE);

      const before = closureRuleScans();
      for (let write = 0; write < writes; write += 1) {
        const outcome = engine.setValue({ fieldId: 'f_gate' }, write % 2 === 0, 'user');
        expect(outcome.outcome).toBe('committed');
      }
      const scans = closureRuleScans() - before;

      // Two edges, two rules: one visibility answer and one fold per write, whatever the bulk is.
      expect(scans).toBe(2 * writes);
      // The report is the stateless assembler's answer for the same record, so the indexed walk
      // decided exactly what the reference derivation decides.
      expect(canonicalizeRestricted(engine.report())).toBe(
        canonicalizeRestricted(
          evaluateAllNaive(compiled, { values: engine.values(), access: input.access ?? [] }, {}),
        ),
      );
    },
    120_000,
  );

  it('states the same reached rules and report bytes at two sizes, and never the rules squared', () => {
    const at = (
      rules: number,
    ): { readonly scans: number; readonly closure: readonly string[]; readonly report: string } => {
      const compiled = closureScaleArtifact(rules);
      const input: EvaluationInput = {
        values: { f_000: '1', f_gate: false, f_hidden: 'h', f_flag: 'v' },
        access: writeAccess(['f_000', 'f_gate', 'f_hidden', 'f_flag']),
      };
      const engine = createEngine(compiled, { input, ports: {} });
      const before = closureRuleScans();
      for (let write = 0; write < rules / 2; write += 1) {
        engine.setValue({ fieldId: 'f_gate' }, write % 2 === 0, 'user');
      }
      return {
        scans: closureRuleScans() - before,
        closure: [
          ...closureOf(engineGraph(compiled), { ...NO_CHANGES, fields: new Set(['f_gate']) }),
        ],
        report: canonicalizeRestricted(
          engine.report().rules.filter((result) => GATE_CLOSURE.includes(result.ruleId)),
        ),
      };
    };

    const small = at(200);
    const large = at(400);
    const sizeRatio = 2;

    // The decision is one decision: the same reached rules, in the same order, deciding the same
    // bytes, at both sizes.
    expect(large.closure).toEqual(small.closure);
    expect(large.report).toBe(small.report);

    // The count follows the writes, not the writes times the rules: the squared ratio (four) is
    // what a per-rule scan produces, and the linear bound (two) is what the index produces.
    const linear = small.scans * sizeRatio;
    const squared = small.scans * sizeRatio * sizeRatio;
    expect(squared).toBeGreaterThan(linear);
    expect(large.scans).toBe(linear);
    expect(large.scans).toBeLessThan(squared);
  }, 120_000);
});

describe('a row write reads the committed addressing instead of rebuilding it', () => {
  /**
   * A session that writes one row at a time used to ask the array's identity from scratch on both
   * sides of every write: which position the written row holds, and whether the write left the
   * array addressable. Each answer walked every row, so a form with R rows and R writes paid R
   * squared — 21 545 key builds at 250 rows and 62 writes, 5 504 500 at 4 000 and 1 000. The
   * record's answer is now stated once by the pass that commits it and read by the writes that
   * follow, so a member write adds nothing however many rows the array holds.
   *
   * The hook counts the rows an operation had to *derive*, not the times it asked, which is why
   * an answer another caller already stated is free and why the count is the work a write caused.
   */
  it.each([
    [250, 62],
    [500, 124],
  ])(
    'writes rows into a %i-row array without re-deriving it',
    (rows, writes) => {
      const compiled = rowArtifact(rows);
      const input = rowInput(rows);
      const opened = rowKeyScans();
      const engine = createEngine(compiled, { input, ports: {} });
      // The opening pass states the array's answer once and is charged for its rows: the hook sees
      // the work, so a count of nought below is a write that re-derived nothing rather than a hook
      // that never fired.
      expect(rowKeyScans() - opened).toBe(rows);

      const before = rowKeyScans();
      for (let write = 0; write < writes; write += 1) {
        const index = write % 62;
        // A value no row already holds, so every write commits a change and the count states
        // sixty-two writes rather than sixty-two attempts with a handful of no-ops.
        const outcome = engine.setValue(
          { fieldId: 'f_qty', rowKey: `r_${String(index)}` },
          100 + write,
          'user',
        );
        expect(outcome.outcome).toBe('committed');
      }
      const scans = rowKeyScans() - before;

      // A member write cannot move a row's key or the row set, so it re-derives nothing at any
      // size. A per-write walk would make this the rows times the writes.
      expect(scans).toBe(0);

      // The decision is the stateless derivation's: same report bytes, same form state.
      expect(canonicalizeRestricted(engine.report())).toBe(
        canonicalizeRestricted(
          evaluateAllNaive(compiled, { values: engine.values(), access: input.access ?? [] }, {}),
        ),
      );
      expect(engine.getFormState()).toEqual(
        describeFormState(compiled, { values: engine.values(), access: input.access ?? [] }),
      );

      // The hook still sees the work a write can cause: re-keying a row replaces the element list,
      // and that one replacement is charged its rows exactly once.
      const rekey = rowKeyScans();
      expect(engine.setValue({ fieldId: 'f_id', rowKey: 'r_0' }, 'z_0', 'user').outcome).toBe(
        'committed',
      );
      expect(rowKeyScans() - rekey).toBe(rows);
    },
    120_000,
  );

  it('states the same decision at two sizes, with a count linear in the writes', () => {
    const at = (
      rows: number,
      writes: number,
    ): {
      readonly scans: number;
      readonly perWrite: number;
      readonly decisions: readonly (readonly [string | number | undefined, string])[];
    } => {
      const compiled = rowArtifact(rows);
      const input = rowInput(rows);
      const engine = createEngine(compiled, { input, ports: {} });
      const before = rowKeyScans();
      for (let write = 0; write < writes; write += 1) {
        engine.setValue(
          { fieldId: 'f_qty', rowKey: `r_${String(write % 62)}` },
          100 + write,
          'user',
        );
      }
      const scans = rowKeyScans() - before;
      return {
        scans,
        perWrite: scans / writes,
        // The first sixty-two rows are the ones both sizes write, so their decisions are the
        // same decision stated twice.
        decisions: engine
          .report()
          .rules.filter((result) => result.scope === 'item')
          .slice(0, 62)
          .map((result) => [result.rowKey, result.status] as const),
      };
    };

    const small = at(250, 62);
    const large = at(500, 124);

    expect(large.decisions).toEqual(small.decisions);

    // A write that re-derived the array would walk its rows, so the larger workload's per-write
    // cost would be the smaller's times the rows ratio — the squared term. Reading the committed
    // answer makes both nought, which is the linear answer stated as a bound rather than a
    // multiple.
    expect(large.scans).toBe(0);
    expect(large.perWrite).toBeLessThanOrEqual(small.perWrite);
  }, 120_000);
});

describe('evictRevoked skips full delivery walks when no binding can be revoked', () => {
  it('performs zero delivery-index walks on plain scalar and row-cell edits with active subscribers', () => {
    const { compiled, input } = formArtifact(60);
    const engine = createEngine(compiled, { input, ports: {} });

    // Subscribe to every scalar and every row binding so the mounted-form subscription guard is active.
    let editedNotifications = 0;
    let rowCellNotifications = 0;
    for (const field of compiled.fields) {
      if (field.primitive === 'array') {
        for (let index = 0; index < 60; index += 1) {
          const rowKey = `r_${String(index)}`;
          engine.subscribe('f_rows', rowKey, () => {});
          engine.subscribe('f_qty', rowKey, () => {
            if (rowKey === 'r_0') rowCellNotifications += 1;
          });
        }
      } else {
        engine.subscribe(field.fieldId, undefined, () => {
          if (field.fieldId === 'f_060') editedNotifications += 1;
        });
      }
    }

    const beforeScalar = deliveryIndexWalks();
    const scalarOutcome = engine.setValue({ fieldId: 'f_060' }, '9', 'user');
    expect(scalarOutcome.outcome).toBe('committed');
    expect(deliveryIndexWalks() - beforeScalar).toBe(0);
    expect(editedNotifications).toBe(1);

    const beforeCell = deliveryIndexWalks();
    const cellOutcome = engine.setValue({ fieldId: 'f_qty', rowKey: 'r_0' }, 42, 'user');
    expect(cellOutcome.outcome).toBe('committed');
    expect(deliveryIndexWalks() - beforeCell).toBe(0);
    expect(rowCellNotifications).toBe(1);
  });

  it('walks delivery and immediately evicts subscriptions on structural removal, re-keying, access narrowing, and hydration', () => {
    const { compiled, input } = formArtifact(6);
    // Use an overlay rather than a flat projection so `setAccess` is permitted on the session.
    const engine = createEngine(compiled, {
      input: {
        values: input.values,
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      ports: {},
    });

    engine.subscribe('f_060', undefined, () => {});
    engine.subscribe('f_rows', 'r_0', () => {});
    engine.subscribe('f_qty', 'r_0', () => {});
    engine.subscribe('f_rows', 'r_1', () => {});
    engine.subscribe('f_qty', 'r_1', () => {});
    engine.subscribe('f_rows', 'r_2', () => {});

    // 1. Structural row removal evicts the removed row and keeps surviving rows subscribed.
    const beforeRemove = deliveryIndexWalks();
    expect(engine.remove('f_rows', 'r_0', 'user').outcome).toBe('committed');
    expect(deliveryIndexWalks() - beforeRemove).toBe(2);
    expect(engine.subscriptionCount('f_rows', 'r_0')).toBe(0);
    expect(engine.subscriptionCount('f_qty', 'r_0')).toBe(0);
    expect(engine.subscriptionCount('f_rows', 'r_1')).toBe(1);

    // 2. Natural-key re-keying evicts the old row key's subscriptions.
    const beforeRekey = deliveryIndexWalks();
    expect(
      engine.setValue({ fieldId: 'f_row_key', rowKey: 'r_1' }, 'r_renamed', 'user').outcome,
    ).toBe('committed');
    expect(deliveryIndexWalks() - beforeRekey).toBe(2);
    expect(engine.subscriptionCount('f_rows', 'r_1')).toBe(0);
    expect(engine.subscriptionCount('f_qty', 'r_1')).toBe(0);

    // 3. Access narrowing walks the new delivery set once and evicts the hidden field immediately.
    const beforeAccess = deliveryIndexWalks();
    expect(
      engine.setAccess({
        accessVersion: 2,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_060', access: 'hidden' }],
      }).outcome,
    ).toBe('committed');
    expect(deliveryIndexWalks() - beforeAccess).toBe(1);
    expect(engine.subscriptionCount('f_060')).toBe(0);
    expect(engine.subscriptionCount('f_rows', 'r_2')).toBe(1);

    // 4. Hydration walks delivery and evicts subscriptions for rows no longer present.
    const beforeHydrate = deliveryIndexWalks();
    expect(
      engine.hydrate({
        ...engine.values(),
        f_rows: [{ f_row_key: 'r_only', f_qty: 1, f_amount: '1' }],
      }).outcome,
    ).toBe('committed');
    expect(deliveryIndexWalks() - beforeHydrate).toBe(2);
    expect(engine.subscriptionCount('f_rows', 'r_2')).toBe(0);
  });
});
