import { describe, expect, it } from 'vitest';
import { createEngine } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  FieldOption,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import {
  artifactStaticDerivations,
  availabilityConditionsEvaluated,
  availabilityMapCopies,
  blockerIdentityBuilds,
  rowTemplateMemberWalks,
} from '@azx-pbc/axiom-runtime/testing';

/**
 * The runtime hot paths Wave 2 names, counted rather than timed.
 *
 * Four costs were paid per pass although the answer depended on less than the whole form: every
 * conditioned option on the record was evaluated again after an unrelated write, every blocker
 * was canonicalised twice per delta, every row template's members were scanned for every failing
 * row, and the artifact's rule weight was rebuilt for every evaluation. Each case below reads a
 * measurement hook, states the before number the pre-change implementation was measured at, and
 * asserts the count after the change without weakening a semantic answer.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const atLeast = (fieldId: string, value: number): ExprNode => ({
  kind: 'compare',
  op: '>=',
  args: [path(fieldId), integer(value)],
});

const OPEN = {
  accessVersion: 1,
  defaultAccess: 'read_write' as const,
  rules: [],
};

/** The five conditioned options one row member declares, all reading that row's `f_cores`. */
function conditionedOptions(fieldId: string, cores: string): CompiledField {
  return {
    fieldId,
    primitive: 'string',
    control: 'select',
    options: ['a', 'b', 'c', 'd', 'e'].map((code) => ({
      code,
      labelKey: `m.${code}`,
      availableWhen: atLeast(cores, 4),
    })),
  };
}

/** Two arrays of conditioned options, so a write to one proves the other was not re-evaluated. */
function availabilitySchema(): CompiledSchema {
  return {
    schemaId: 'hot_availability',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_cores', primitive: 'integer', control: 'integer' },
          conditionedOptions('f_tier', '$it.f_cores'),
        ],
      },
      {
        fieldId: 'g_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'g_key' },
        fields: [
          { fieldId: 'g_key', primitive: 'string', control: 'text' },
          { fieldId: 'g_cores', primitive: 'integer', control: 'integer' },
          conditionedOptions('g_tier', '$it.g_cores'),
        ],
      },
    ],
  };
}

function availabilityInput(rows: number): EvaluationInput {
  return {
    values: {
      f_note: 'n',
      f_rows: Array.from({ length: rows }, (_unused, index) => ({
        f_key: `f_${String(index)}`,
        f_cores: index % 7,
      })),
      g_rows: Array.from({ length: rows }, (_unused, index) => ({
        g_key: `g_${String(index)}`,
        g_cores: 0,
      })),
    },
    overlay: OPEN,
  };
}

describe('a commit evaluates the availability conditions its change could move', () => {
  const ROWS = 2000;
  const OPTIONS = 5;
  const OPEN_CONDITIONS = ROWS * OPTIONS * 2;

  it('leaves an unrelated write at zero conditions and scopes a related one to its declaration', () => {
    const compiled = availabilitySchema();
    // The counter is process-wide and earlier cases may have moved it, so the opening pass is
    // measured as a delta: a shuffled run must state the same answer as an ordered one.
    const beforeOpen = availabilityConditionsEvaluated();
    const engine = createEngine(compiled, { input: availabilityInput(ROWS) });

    // The opening pass evaluates both arrays: 2,000 rows x 5 options x 2 arrays. The pre-change
    // implementation was measured at 10,000 for one array, so this two-array fixture paid 20,000
    // on every write below as well.
    expect(availabilityConditionsEvaluated() - beforeOpen).toBe(OPEN_CONDITIONS);

    const beforeUnrelated = availabilityConditionsEvaluated();
    const beforeCopies = availabilityMapCopies();
    engine.setValue({ fieldId: 'f_note' }, 'typed', 'user');
    // Before the change this write re-evaluated every conditioned option on both arrays: 20,000.
    expect(availabilityConditionsEvaluated() - beforeUnrelated).toBe(0);
    // No declaration was in the change, so the committed map is stated by identity and no copy
    // of every binding is allocated.
    expect(availabilityMapCopies() - beforeCopies).toBe(0);
    // The write landed, so the zero is about the conditions this change could move, not a lost
    // operation.
    expect(engine.getField('f_note').value).toEqual({ kind: 'value', value: 'typed' });
    // The answer itself did not move: a row holding zero cores still offers none of the five.
    expect(engine.getField('f_tier', 'f_1').unavailableOptions).toHaveLength(OPTIONS);
    expect(engine.getField('g_tier', 'g_1').unavailableOptions).toHaveLength(OPTIONS);

    const beforeRelated = availabilityConditionsEvaluated();
    const beforeRelatedCopies = availabilityMapCopies();
    engine.setValue({ fieldId: 'f_cores', rowKey: 'f_0' }, 9, 'user');
    // Only `f_tier` declares a condition reading the written field, so one array is evaluated:
    // 2,000 rows x 5 options. Before the change this was 20,000 for the same write.
    expect(availabilityConditionsEvaluated() - beforeRelated).toBe(ROWS * OPTIONS);
    // The answer may have moved, so the scoped answer is merged into the committed map once.
    expect(availabilityMapCopies() - beforeRelatedCopies).toBe(1);
    // The moved row decided availability, the untouched rows and the other array did not.
    expect(engine.getField('f_tier', 'f_0').unavailableOptions).toBeUndefined();
    expect(engine.getField('f_tier', 'f_1').unavailableOptions).toHaveLength(OPTIONS);
    expect(engine.getField('g_tier', 'g_1').unavailableOptions).toHaveLength(OPTIONS);
  }, 120_000);

  it('drops a binding whose condition became true and keeps the other declaration', () => {
    const engine = createEngine(availabilitySchema(), { input: availabilityInput(1) });
    expect(engine.getField('f_tier', 'f_0').unavailableOptions).toHaveLength(OPTIONS);

    const before = availabilityMapCopies();
    engine.setValue({ fieldId: 'f_cores', rowKey: 'f_0' }, 9, 'user');

    // Every condition on the row decides true, so the scoped answer states no binding for it. The
    // merge must remove the committed one rather than carry it over because the scoped map is
    // sparse for that field.
    expect(availabilityMapCopies() - before).toBe(1);
    expect(engine.getField('f_tier', 'f_0').unavailableOptions).toBeUndefined();
    // The declaration no condition reached is carried by identity.
    expect(engine.getField('g_tier', 'g_0').unavailableOptions).toHaveLength(OPTIONS);
  }, 120_000);

  it('keeps a full evaluation when the access answer changes', () => {
    const compiled = availabilitySchema();
    const engine = createEngine(compiled, { input: availabilityInput(ROWS) });
    const before = availabilityConditionsEvaluated();

    engine.setAccess({ accessVersion: 2, defaultAccess: 'read_write', rules: [] });

    // An access change invalidates every retained answer, so every declaration is evaluated.
    expect(availabilityConditionsEvaluated() - before).toBe(OPEN_CONDITIONS);
    // The overlay advanced the answer, so the full evaluation is the one this change forced.
    expect(engine.lastPass().accessVersion).toBe(2);
    expect(engine.getField('g_tier', 'g_1').unavailableOptions).toHaveLength(OPTIONS);
  }, 120_000);
});

/** One array of `rows` failing members, so a delta compares a blocker per row. */
function blockerSchema(): CompiledSchema {
  return {
    schemaId: 'hot_blockers',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
        ],
      },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_amount',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.amount',
        expr: atLeast('$it.f_amount', 0),
      },
    ],
  };
}

function blockerInput(rows: number): EvaluationInput {
  return {
    values: {
      f_note: 'n',
      f_rows: Array.from({ length: rows }, (_unused, index) => ({
        f_key: `r_${String(index)}`,
        f_amount: -1,
      })),
    },
    overlay: OPEN,
  };
}

describe('a delta canonicalises each blocker once', () => {
  it('builds one identity per blocker on each side, not one per set', () => {
    const rows = 500;
    const engine = createEngine(blockerSchema(), { input: blockerInput(rows) });
    // The baseline is taken before `propose`, because the identity pass now happens there and
    // the lazy delta reuses it. The number below therefore covers propose plus the delta read,
    // not the delta read alone.
    const before = blockerIdentityBuilds();
    const proposed = engine.propose([
      { kind: 'value', ref: { fieldId: 'f_note' }, value: 'typed', origin: 'user' },
    ]);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');

    const delta = proposed.delta;

    // 500 blocked rows on each side, identified once by `propose` and reused by the delta. Before
    // the shared pass the eager added set canonicalised both sides and the delta did it again, so
    // propose plus the delta read cost 2,000; it now costs 1,000.
    expect(blockerIdentityBuilds() - before).toBe(rows * 2);
    // The answer is unchanged: an unrelated write adds and clears nothing.
    expect(delta.addedBlockers).toEqual([]);
    expect(delta.clearedBlockers).toEqual([]);
    // The eager answer and the delta's are one frozen array, not two equal ones.
    expect(proposed.addedBlockers).toBe(delta.addedBlockers);
    expect(Object.isFrozen(proposed.addedBlockers)).toBe(true);
  }, 120_000);

  it('states the one blocker a repairing write clears, at one identity per blocker', () => {
    const rows = 500;
    const engine = createEngine(blockerSchema(), { input: blockerInput(rows) });
    // Propose plus the delta read are what this number covers, as in the case above.
    const before = blockerIdentityBuilds();
    const proposed = engine.propose([
      { kind: 'value', ref: { fieldId: 'f_amount', rowKey: 'r_7' }, value: 4, origin: 'user' },
    ]);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');

    const delta = proposed.delta;

    // Candidate states 499 blockers; committed state states 500. Before the shared pass the
    // eager added set and the delta each rebuilt one identity per blocker on both sides, so this
    // cost 1,998; it now costs 999.
    expect(blockerIdentityBuilds() - before).toBe(rows + (rows - 1));
    expect(delta.addedBlockers).toEqual([]);
    expect(delta.clearedBlockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_amount',
        fieldId: 'f_amount',
        rowKey: 'r_7',
        messageKey: 'm.amount',
      },
    ]);
    expect(proposed.addedBlockers).toBe(delta.addedBlockers);
  }, 120_000);
});

/** An item rule failing on every row, with one append alternative whose template has four members. */
function templateSchema(): CompiledSchema {
  const members: readonly CompiledField[] = [
    { fieldId: 'f_key', primitive: 'string', control: 'text' },
    { fieldId: 'f_a', primitive: 'string', control: 'text' },
    { fieldId: 'f_b', primitive: 'string', control: 'text' },
    { fieldId: 'f_c', primitive: 'string', control: 'text' },
    { fieldId: 'f_d', primitive: 'string', control: 'text' },
  ];
  return {
    schemaId: 'hot_templates',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: members,
      },
      { fieldId: 'f_other', primitive: 'string', control: 'text' },
    ],
    rules: [
      {
        ruleId: 'r_always_fails',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_a',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.rows',
        expr: { kind: 'literal', domain: 'boolean', value: false },
        suggests: [
          {
            labelKey: 'm.alt',
            operations: [
              {
                kind: 'append',
                fieldId: 'f_rows',
                row: {
                  f_key: string('new'),
                  f_a: string('a'),
                  f_b: string('b'),
                  f_c: string('c'),
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

function templateInput(rows: number): EvaluationInput {
  return {
    values: {
      f_other: 'x',
      f_rows: Array.from({ length: rows }, (_unused, index) => ({
        f_key: `r_${String(index)}`,
        f_a: 'a',
        f_b: 'b',
        f_c: 'c',
        f_d: 'd',
      })),
    },
    overlay: OPEN,
  };
}

describe('a row template indexes its array declaration once', () => {
  const ROWS = 300;
  const DECLARED_MEMBERS = 5;

  it('walks the declared members once and answers the same alternative for every row', () => {
    const compiled = templateSchema();
    const before = rowTemplateMemberWalks();

    const engine = createEngine(compiled, { input: templateInput(ROWS) });

    // Before the change each of the 300 failing rows resolved four template members by scanning
    // five declared members twice (access then value): 12,000. The index is built once: 5.
    expect(rowTemplateMemberWalks() - before).toBe(DECLARED_MEMBERS);
    const results = engine.report().rules;
    // Every failing row offers the alternative, so reading only the first result would miss a
    // per-row regression in the last one.
    expect(results).toHaveLength(ROWS);
    const suggestion = [
      {
        labelKey: 'm.alt',
        operations: [
          {
            kind: 'append',
            fieldId: 'f_rows',
            row: { f_key: 'new', f_a: 'a', f_b: 'b', f_c: 'c' },
          },
        ],
      },
    ];
    expect(results[0]?.suggestions).toEqual(suggestion);
    expect(results[results.length - 1]?.suggestions).toEqual(suggestion);
    expect(results[results.length - 1]?.rowKey).toBe(`r_${String(ROWS - 1)}`);

    // A second session over the same artifact reuses the artifact's index and walks nothing.
    const second = createEngine(compiled, { input: templateInput(ROWS) });
    void second.report();
    expect(rowTemplateMemberWalks() - before).toBe(DECLARED_MEMBERS);
  }, 120_000);
});

/** One artifact whose rule weight walks many alternatives, so the static cost is worth naming. */
function staticSchema(): CompiledSchema {
  const options = Array.from(
    { length: 20 },
    (_unused, index): FieldOption => ({
      code: `c${String(index)}`,
      labelKey: `m.c${String(index)}`,
      availableWhen: atLeast('f_cores', index),
      suggests: [
        {
          labelKey: `m.alt${String(index)}`,
          operations: [
            {
              kind: 'value' as const,
              ref: { fieldId: 'f_note' },
              value: {
                kind: 'if' as const,
                args: [
                  { kind: 'literal' as const, domain: 'boolean' as const, value: true },
                  string(`alt${String(index)}`),
                  string('other'),
                ],
              },
            },
          ],
        },
      ],
    }),
  );
  const rules: readonly CompiledRule[] = [
    {
      ruleId: 'r_note',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'm.note',
      expr: { kind: 'literal', domain: 'boolean', value: true },
      suggests: [
        {
          labelKey: 'm.alt.note',
          operations: [{ kind: 'value', ref: { fieldId: 'f_note' }, value: string('fixed') }],
        },
      ],
    },
  ];
  return {
    schemaId: 'hot_static',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_cores', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_plan', primitive: 'string', control: 'select', options },
    ],
    rules,
  };
}

function staticInput(): EvaluationInput {
  return { values: { f_note: 'n', f_cores: 1, f_plan: 'c0' }, overlay: OPEN };
}

describe('an artifact-static budget fact is computed once per artifact', () => {
  it('counts the rule weight once across the opening pass, three writes and a second session', () => {
    const compiled = staticSchema();
    const before = artifactStaticDerivations();

    const engine = createEngine(compiled, { input: staticInput() });

    // The opening pass opens three evaluations (the report, the availability isolate and their
    // derivation). Before the change each recomputed the rule weight: 3. It is now 1.
    expect(artifactStaticDerivations() - before).toBe(1);

    const beforeWrites = artifactStaticDerivations();
    engine.setValue({ fieldId: 'f_note' }, 'a', 'user');
    engine.setValue({ fieldId: 'f_cores' }, 5, 'user');
    engine.setValue({ fieldId: 'f_plan' }, 'c1', 'user');
    // Before the change three writes recomputed it twice each: 6. The count does not move now.
    expect(artifactStaticDerivations() - beforeWrites).toBe(0);
    expect(engine.getField('f_note').value).toEqual({ kind: 'value', value: 'a' });
    expect(engine.report().rules).toContainEqual(
      expect.objectContaining({ ruleId: 'r_note', status: 'PASS' }),
    );

    // A second session over the same compiled artifact shares the cached weight: no new count.
    const secondBefore = artifactStaticDerivations();
    const second = createEngine(compiled, { input: staticInput() });
    expect(artifactStaticDerivations() - secondBefore).toBe(0);
    // `f_cores` is 1, so the two options whose condition allows it are available and the other
    // eighteen are stated: the memoised rule weight did not weaken the availability answer.
    expect(second.getField('f_plan').unavailableOptions).toHaveLength(18);
  }, 120_000);
});
