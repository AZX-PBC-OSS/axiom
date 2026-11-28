import { describe, expect, it } from 'vitest';
import { createEngine } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CandidateDelta,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EngineOperation,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

/**
 * The delta a proposed change set carries, `[ENGINE-8.2.2]`.
 *
 * Each member answers one question a host asks before applying: which failures appeared and
 * disappeared, which computed values moved, which checks it left undecided, which user values it
 * replaces, which rows it added or removed, and which host option pages it makes stale. Every
 * case below is a concrete record, never a shape assertion.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const string = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const boolean = (value: boolean): ExprNode => ({ kind: 'literal', domain: 'boolean', value });
const equal = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '==',
  args: [left, right],
});
const atLeast = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '>=',
  args: [left, right],
});
const ifThen = (condition: ExprNode, whenTrue: ExprNode, whenFalse: ExprNode): ExprNode => ({
  kind: 'if',
  args: [condition, whenTrue, whenFalse],
});

const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

function schema(
  schemaId: string,
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[] = [],
): CompiledSchema {
  return { schemaId, schemaVersion: 1, exprVersion: 1, fields, rules };
}

function open(compiled: CompiledSchema, values: Readonly<Record<string, unknown>>) {
  return createEngine(compiled, { input: { values, overlay: OPEN }, ports: {} });
}

/** The delta one change set states, failing the case when the engine refuses to propose it. */
function deltaOf(
  session: ReturnType<typeof open>,
  operations: readonly EngineOperation[],
): CandidateDelta {
  const proposed = session.propose(operations);
  if (proposed.outcome !== 'proposed') {
    throw new Error(`the proposal was refused with ${proposed.code}`);
  }
  return proposed.delta;
}

const write = (fieldId: string, value: string | number | boolean | null): EngineOperation => ({
  kind: 'value',
  ref: { fieldId },
  value,
  origin: 'user',
});

describe('the blockers a change set adds and clears', () => {
  const COMPILED = schema(
    'delta_rule_blockers',
    [
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
    [
      {
        ruleId: 'r_qty',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.qty',
        expr: atLeast(path('f_qty'), integer(0)),
      },
    ],
  );

  it('states the failing rule the change set adds, and the one it clears', () => {
    const session = open(COMPILED, { f_qty: 1, f_note: 'ok' });
    const added = deltaOf(session, [write('f_qty', -1)]);
    expect(added.addedBlockers).toEqual([
      { kind: 'rule', ruleId: 'r_qty', fieldId: 'f_qty', messageKey: 'm.qty' },
    ]);
    expect(added.clearedBlockers).toEqual([]);
    // The two digests are the two reports, so a host reads the same facts the engine sealed.
    expect(added.baseReportHash).toBe(session.report().reportHash);
    const proposal = session.propose([write('f_qty', -1)]);
    if (proposal.outcome !== 'proposed') throw new Error('the proposal was refused');
    expect(added.candidateReportHash).toBe(proposal.candidate.report.reportHash);
    expect(added.baseReportHash).not.toBe(added.candidateReportHash);

    session.batch([write('f_qty', -1)]);
    const cleared = deltaOf(session, [write('f_qty', 5)]);
    expect(cleared.clearedBlockers).toEqual([
      { kind: 'rule', ruleId: 'r_qty', fieldId: 'f_qty', messageKey: 'm.qty' },
    ]);
    expect(cleared.addedBlockers).toEqual([]);
  });

  it('matches a per-row failure by the row it belongs to', () => {
    const rows = schema(
      'delta_row_blockers',
      [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      [
        {
          ruleId: 'r_amount',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_amount',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.amount',
          expr: atLeast(path('$it.f_amount'), integer(0)),
        },
      ],
    );
    const session = open(rows, {
      f_rows: [
        { f_key: 'a', f_amount: 1 },
        { f_key: 'b', f_amount: -1 },
      ],
    });

    const cleared = deltaOf(session, [
      { kind: 'value', ref: { fieldId: 'f_amount', rowKey: 'b' }, value: 5, origin: 'user' },
    ]);
    // Only the row the write repaired stops failing; the sibling was never a blocker.
    expect(cleared.clearedBlockers).toEqual([
      {
        kind: 'rule',
        ruleId: 'r_amount',
        fieldId: 'f_amount',
        rowKey: 'b',
        messageKey: 'm.amount',
      },
    ]);
    expect(cleared.addedBlockers).toEqual([]);
  });

  it('keeps one screen blocker when its outcome changes from failure to referral', () => {
    const session = open(
      schema(
        'delta_screen_outcome',
        [
          { fieldId: 'f_base', primitive: 'boolean', control: 'checkbox' },
          { fieldId: 'f_refer', primitive: 'boolean', control: 'checkbox' },
        ],
        [
          {
            ruleId: 'r_screen',
            kind: 'screen',
            scope: 'record',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.screen',
            expr: path('f_base'),
            referWhen: path('f_refer'),
          },
        ],
      ),
      { f_base: false, f_refer: true },
    );
    expect(session.getFormState().blockers).toEqual([
      {
        kind: 'screen',
        screenId: 'r_screen',
        outcome: 'SCREEN_FAIL',
        messageKey: 'm.screen',
        reasons: [],
      },
    ]);

    const delta = deltaOf(session, [write('f_base', true)]);
    expect(delta.addedBlockers).toEqual([]);
    expect(delta.clearedBlockers).toEqual([]);
  });

  it('names no blocker when the change set leaves every failure standing', () => {
    const session = open(COMPILED, { f_qty: -1, f_note: 'ok' });
    const delta = deltaOf(session, [write('f_note', 'still failing')]);
    expect(delta.addedBlockers).toEqual([]);
    expect(delta.clearedBlockers).toEqual([]);
  });
});

describe('a change set and the option codes it holds', () => {
  /**
   * `gold` needs eight cores and `silver` four, and both state the same reason key: the only
   * thing that tells their blockers apart is the code the record holds.
   */
  const COMPILED = schema('delta_unavailable_option', [
    { fieldId: 'f_cores', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_plan',
      primitive: 'string',
      control: 'select',
      options: [
        {
          code: 'gold',
          labelKey: 'm.gold',
          availableWhen: atLeast(path('f_cores'), integer(8)),
          unavailableMessageKey: 'm.reason',
          unavailableParams: { cores: path('f_cores') },
          // The alternative the blocker carries for the held code: a host stages the write that
          // made this code unavailable precisely because the added blocker states one.
          suggests: [
            {
              labelKey: 'm.alt.plan',
              operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: string('bronze') }],
            },
          ],
        },
        {
          code: 'silver',
          labelKey: 'm.silver',
          availableWhen: atLeast(path('f_cores'), integer(4)),
          unavailableMessageKey: 'm.reason',
        },
        { code: 'bronze', labelKey: 'm.bronze' },
      ],
    },
  ]);

  it('reports a held code the record may no longer choose as an added blocker', () => {
    const session = open(COMPILED, { f_cores: 4, f_plan: 'bronze' });
    const delta = deltaOf(session, [write('f_plan', 'gold')]);
    // The added blocker carries the evaluated alternative, so the host can offer what applying
    // would clear it with without asking the engine a second question.
    expect(delta.addedBlockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        messageKey: 'm.reason',
        params: { cores: 4 },
        suggestions: [
          {
            labelKey: 'm.alt.plan',
            operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: 'bronze' }],
          },
        ],
      },
    ]);
    expect(delta.clearedBlockers).toEqual([]);
    // The value the user chose is retained: the engine states the refusal, it never clears it.
    expect(session.values()['f_plan']).toBe('bronze');
  });

  it('treats unavailable code A and code B on one binding as one cleared and one added blocker', () => {
    const session = open(COMPILED, { f_cores: 0, f_plan: 'gold' });
    const delta = deltaOf(session, [write('f_plan', 'silver')]);
    // Same field, same reason key, different code: two blockers, never one unchanged failure.
    expect(delta.clearedBlockers).toEqual([
      {
        kind: 'unavailableOption',
        fieldId: 'f_plan',
        code: 'gold',
        messageKey: 'm.reason',
        params: { cores: 0 },
        suggestions: [
          {
            labelKey: 'm.alt.plan',
            operations: [{ kind: 'value', ref: { fieldId: 'f_plan' }, value: 'bronze' }],
          },
        ],
      },
    ]);
    expect(delta.addedBlockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'silver', messageKey: 'm.reason' },
    ]);
  });

  it('distinguishes unavailable codes when neither blocker has a message key', () => {
    const withoutMessages = schema('delta_unavailable_without_message', [
      { fieldId: 'f_cores', primitive: 'integer', control: 'integer' },
      {
        fieldId: 'f_plan',
        primitive: 'string',
        control: 'select',
        options: [
          {
            code: 'gold',
            labelKey: 'm.gold',
            availableWhen: atLeast(path('f_cores'), integer(8)),
          },
          {
            code: 'silver',
            labelKey: 'm.silver',
            availableWhen: atLeast(path('f_cores'), integer(4)),
          },
        ],
      },
    ]);
    const session = open(withoutMessages, { f_cores: 0, f_plan: 'gold' });

    const delta = deltaOf(session, [write('f_plan', 'silver')]);
    expect(delta.clearedBlockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'gold' },
    ]);
    expect(delta.addedBlockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_plan', code: 'silver' },
    ]);
  });

  it('keeps one blocker when the same code stays unavailable with a different reason payload', () => {
    const session = open(COMPILED, { f_cores: 0, f_plan: 'gold' });
    const delta = deltaOf(session, [write('f_cores', 1)]);
    // The sentence's arguments moved from 0 to 1 and the code did not: the failure is the same.
    expect(delta.addedBlockers).toEqual([]);
    expect(delta.clearedBlockers).toEqual([]);
  });
});

describe('the computed values a change set moves', () => {
  const COMPILED = schema(
    'delta_computations',
    [
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_price', primitive: 'integer', control: 'integer' },
    ],
    [
      {
        ruleId: 'r_price',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_price',
        evaluateOn: 'client',
        expr: { kind: 'call', op: '*', args: [path('f_qty'), integer(2)] },
      },
    ],
  );

  it('states a computed value before and after, and nothing when it did not move', () => {
    const session = open(COMPILED, { f_qty: 1, f_note: 'ok' });
    expect(deltaOf(session, [write('f_qty', 5)]).changedComputations).toEqual([
      { fieldId: 'f_price', before: 2, after: 10 },
    ]);
    // A write no writer reads leaves every computation alone, so the list is empty rather than
    // stating an unchanged value.
    expect(deltaOf(session, [write('f_note', 'unread')]).changedComputations).toEqual([]);
  });

  it('states withheld instead of a value when the access answer hides either side', () => {
    const session = open(COMPILED, { f_qty: 1111, f_note: 'ok' });
    const delta = deltaOf(session, [
      write('f_qty', 5555),
      {
        kind: 'access',
        overlay: {
          accessVersion: 2,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_price', access: 'masked' }],
        },
      },
    ]);
    expect(delta.changedComputations).toEqual([{ fieldId: 'f_price', withheld: true }]);
    // The price it computed before the change (2222) and after it (11110) are both absent: a
    // delta is a view, and neither side is one this reader may be shown.
    const changed = JSON.stringify(delta.changedComputations);
    expect(changed).not.toContain('2222');
    expect(changed).not.toContain('11110');
  });

  it('states a changed computation without values when both sides stay withheld', () => {
    const session = createEngine(COMPILED, {
      input: {
        values: { f_qty: 1111, f_note: 'ok' },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_price', access: 'masked' }],
        },
      },
      ports: {},
    });

    const delta = deltaOf(session, [write('f_qty', 5555)]);
    expect(delta.changedComputations).toEqual([{ fieldId: 'f_price', withheld: true }]);
    const changed = JSON.stringify(delta.changedComputations);
    expect(changed).not.toContain('2222');
    expect(changed).not.toContain('11110');
    // Withheld is not itself a change: an unchanged semantic value states no entry.
    expect(deltaOf(session, [write('f_qty', 1111)]).changedComputations).toEqual([]);
  });

  it('states a changed overridden default without values when both sides stay withheld', () => {
    const session = createEngine(
      schema(
        'delta_withheld_default_override',
        [
          { fieldId: 'f_default', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
        ],
        [
          {
            ruleId: 'r_default',
            kind: 'defaultCompute',
            scope: 'field',
            fieldId: 'f_default',
            overrideFieldId: 'f_override',
            evaluateOn: 'client',
            expr: integer(7),
          },
        ],
      ),
      {
        input: {
          values: { f_default: 3, f_override: true },
          overlay: {
            accessVersion: 1,
            defaultAccess: 'read_write',
            allowMaskedRead: ['f_default'],
            rules: [{ kind: 'exact', match: 'f_default', access: 'masked' }],
          },
        },
        ports: {},
      },
    );

    const proposed = session.propose([
      { kind: 'value', ref: { fieldId: 'f_default' }, value: 4, origin: 'system' },
    ]);
    if (proposed.outcome !== 'proposed') throw new Error('the proposal was refused');
    expect(
      proposed.candidate.form.fields.find((field) => field.fieldId === 'f_default'),
    ).toMatchObject({
      systemComputed: true,
      computation: { kind: 'withheld' },
    });
    expect(proposed.delta.changedComputations).toEqual([{ fieldId: 'f_default', withheld: true }]);
    expect(JSON.stringify(proposed.delta.changedComputations)).not.toMatch(/3|4|7/u);
    expect(session.commit(proposed.candidate).outcome).toBe('committed');
    expect(session.values()['f_default']).toBe(4);
  });

  it('states the value of a computed array, not only its row member computations', () => {
    const rowFields: readonly CompiledField[] = [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ];
    const session = open(
      schema(
        'delta_computed_array',
        [
          {
            fieldId: 'f_source',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_key' },
            fields: rowFields,
          },
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_key' },
            fields: rowFields,
          },
        ],
        [
          {
            ruleId: 'r_copy',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_rows',
            evaluateOn: 'client',
            expr: path('f_source'),
          },
        ],
      ),
      { f_source: [{ f_key: 'a', f_qty: 1 }] },
    );

    const delta = deltaOf(session, [
      {
        kind: 'value',
        ref: { fieldId: 'f_source' },
        value: [{ f_key: 'b', f_qty: 2 }],
        origin: 'user',
      },
    ]);
    expect(delta.changedComputations).toEqual([
      {
        fieldId: 'f_rows',
        before: [{ f_key: 'a', f_qty: 1 }],
        after: [{ f_key: 'b', f_qty: 2 }],
      },
    ]);
  });

  it('states one entry per row for a row-scoped computation', () => {
    const rows = schema(
      'delta_row_computations',
      [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      [
        {
          ruleId: 'r_line',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_line',
          evaluateOn: 'client',
          expr: { kind: 'call', op: '*', args: [path('$it.f_amount'), integer(2)] },
        },
      ],
    );
    const session = open(rows, {
      f_rows: [
        { f_key: 'a', f_amount: 1 },
        { f_key: 'b', f_amount: 2 },
      ],
    });

    const delta = deltaOf(session, [
      { kind: 'value', ref: { fieldId: 'f_amount', rowKey: 'b' }, value: 5, origin: 'user' },
    ]);
    expect(delta.changedComputations).toEqual([
      { fieldId: 'f_line', rowKey: 'b', before: 4, after: 10 },
    ]);

    const masked = createEngine(rows, {
      input: {
        values: {
          f_rows: [
            { f_key: 'a', f_amount: 1 },
            { f_key: 'b', f_amount: 2 },
          ],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_line', access: 'masked' }],
        },
      },
      ports: {},
    });
    expect(
      deltaOf(masked, [
        {
          kind: 'value',
          ref: { fieldId: 'f_amount', rowKey: 'b' },
          value: 5,
          origin: 'user',
        },
      ]).changedComputations,
    ).toEqual([{ fieldId: 'f_line', rowKey: 'b', withheld: true }]);
  });

  it('withholds a row computation whose writer an access answer undetermined', () => {
    const rows = schema(
      'delta_masked_row_computation',
      [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      [
        {
          ruleId: 'r_line',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_line',
          evaluateOn: 'client',
          expr: { kind: 'call', op: '*', args: [path('$it.f_amount'), integer(2)] },
        },
      ],
    );
    const session = open(rows, {
      f_rows: [
        { f_key: 'a', f_amount: 1 },
        { f_key: 'b', f_amount: 2 },
      ],
    });

    // A row-exact restriction withholds that row and not the list, so the row stays addressed
    // while its writer loses the read it needs: the delivered value is withheld and the
    // computation answers `undetermined`. The delivery is the side that decides what the delta
    // may carry, so the committed value the mask just took away is not restated beside it.
    const delta = deltaOf(session, [
      {
        kind: 'access',
        overlay: {
          accessVersion: 2,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_rows@string:b', access: 'masked' }],
        },
      },
    ]);
    expect(delta.changedComputations).toEqual([{ fieldId: 'f_line', rowKey: 'b', withheld: true }]);
    expect(JSON.stringify(delta.changedComputations)).not.toMatch(/[24]/u);
  });

  it('states the computed value a removed row no longer produces', () => {
    const rows = schema(
      'delta_removed_row_computation',
      [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      [
        {
          ruleId: 'r_line',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_line',
          evaluateOn: 'client',
          expr: { kind: 'call', op: '*', args: [path('$it.f_amount'), integer(2)] },
        },
      ],
    );
    const session = open(rows, {
      f_rows: [
        { f_key: 'a', f_amount: 1 },
        { f_key: 'b', f_amount: 2 },
      ],
    });

    const delta = deltaOf(session, [
      { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'b', origin: 'user' },
    ]);
    expect(delta.changedComputations).toEqual([{ fieldId: 'f_line', rowKey: 'b', before: 4 }]);
    expect(delta.structuralChanges).toEqual([
      { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'b' },
    ]);
  });

  it('withholds a row computation when access makes the row unaddressable', () => {
    const rows = schema(
      'delta_unaddressable_row_computation',
      [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      [
        {
          ruleId: 'r_line',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_line',
          evaluateOn: 'client',
          expr: { kind: 'call', op: '*', args: [path('$it.f_amount'), integer(2)] },
        },
      ],
    );
    const session = open(rows, {
      f_rows: [
        { f_key: 'a', f_amount: 1 },
        { f_key: 'b', f_amount: 2 },
      ],
    });

    const delta = deltaOf(session, [
      {
        kind: 'access',
        overlay: {
          accessVersion: 2,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_key', access: 'masked' }],
        },
      },
    ]);
    expect(delta.changedComputations).toEqual([
      { fieldId: 'f_line', rowKey: 'a', withheld: true },
      { fieldId: 'f_line', rowKey: 'b', withheld: true },
    ]);
    expect(JSON.stringify(delta.changedComputations)).not.toMatch(/[24]/u);
  });
});

describe('the checks a change set leaves undecided', () => {
  const COMPILED = schema(
    'delta_pending_checks',
    [
      { fieldId: 'f_missing', primitive: 'integer', control: 'integer' },
      {
        fieldId: 'f_flag',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'go', labelKey: 'm.go' },
          { code: 'stop', labelKey: 'm.stop' },
        ],
      },
      { fieldId: 'f_sec', primitive: 'integer', control: 'integer' },
    ],
    [
      {
        ruleId: 'r_sec',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_sec',
        evaluateOn: 'server',
        expr: integer(1),
      },
      {
        ruleId: 'r_check',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_missing',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.check',
        expr: atLeast(path('f_missing'), integer(0)),
      },
      {
        ruleId: 'r_gate_check',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_flag',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.gate',
        expr: ifThen(
          equal(path('f_flag'), string('stop')),
          boolean(true),
          atLeast(path('f_sec'), integer(0)),
        ),
      },
    ],
  );

  it('states the unknown and deferred checks a change set creates', () => {
    const session = open(COMPILED, { f_missing: 5, f_flag: 'stop' });
    const delta = deltaOf(session, [
      { kind: 'remove', ref: { fieldId: 'f_missing' }, origin: 'user' },
      write('f_flag', 'go'),
    ]);
    // The server owns `f_sec`, so a rule that reads it is deferred rather than answered; a rule
    // that reads a value the change set removed is unknown. Both became undecided here.
    expect(delta.pendingChecks).toEqual([
      { ruleId: 'r_check', status: 'UNKNOWN' },
      { ruleId: 'r_gate_check', status: 'DEFERRED' },
    ]);
  });

  it('names no check when the change set leaves every check decided', () => {
    const session = open(COMPILED, { f_missing: 5, f_flag: 'stop' });
    expect(deltaOf(session, [write('f_missing', 6)]).pendingChecks).toEqual([]);
  });
});

describe('the user values a change set replaces', () => {
  const COMPILED = schema('delta_overwrites', [
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    { fieldId: 'f_extra', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_blank', primitive: 'string', control: 'text' },
  ]);

  it('lists every target whose committed value the change set replaces', () => {
    const session = open(COMPILED, { f_qty: 1, f_note: 'kept', f_extra: 7 });
    const delta = deltaOf(session, [
      write('f_note', 'suggested'),
      // The same value the record holds replaces nothing.
      write('f_qty', 1),
      // A blank binding holds no value of the user's to replace.
      write('f_blank', 'filled'),
      { kind: 'null', ref: { fieldId: 'f_qty' }, origin: 'user' },
      { kind: 'remove', ref: { fieldId: 'f_extra' }, origin: 'user' },
      write('f_note', 'again'),
    ]);
    expect(delta.overwrittenValues).toEqual([
      { fieldId: 'f_note' },
      { fieldId: 'f_qty' },
      { fieldId: 'f_extra' },
    ]);
  });

  it('omits a target whose committed value delivery withholds, whatever is proposed', () => {
    const secret = schema('delta_masked_overwrite', [
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    ]);
    const session = createEngine(secret, {
      input: {
        values: { f_secret: 'classified' },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
        },
      },
      ports: {},
    });
    // A system write is permitted on the masked target, so a delta that compared the values
    // would answer whether the secret equals the proposal without applying anything.
    const equal = deltaOf(session, [
      { kind: 'value', ref: { fieldId: 'f_secret' }, value: 'classified', origin: 'system' },
    ]);
    const guess = deltaOf(session, [
      { kind: 'value', ref: { fieldId: 'f_secret' }, value: 'guess', origin: 'system' },
    ]);
    expect(equal.overwrittenValues).toEqual([]);
    expect(guess.overwrittenValues).toEqual([]);
    expect(JSON.stringify({ equal, guess })).not.toContain('classified');
  });

  it('omits a row member whose committed value delivery withholds', () => {
    const rows = schema('delta_masked_row_overwrite', [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
        ],
      },
    ]);
    const session = createEngine(rows, {
      input: {
        values: { f_rows: [{ f_key: 'a', f_amount: 7 }] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_amount', access: 'masked' }],
        },
      },
      ports: {},
    });
    // The row-addressed half of the withheld answer: a system write is permitted, so a listed
    // reference would answer whether the row's stored value equals the proposal.
    const equal = deltaOf(session, [
      { kind: 'value', ref: { fieldId: 'f_amount', rowKey: 'a' }, value: 7, origin: 'system' },
    ]);
    const guess = deltaOf(session, [
      { kind: 'value', ref: { fieldId: 'f_amount', rowKey: 'a' }, value: 8, origin: 'system' },
    ]);
    expect(equal.overwrittenValues).toEqual([]);
    expect(guess.overwrittenValues).toEqual([]);
  });

  it('lists a write-only value the session unlocked', () => {
    const compiled = schema('delta_write_only_overwrite', [
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    ]);
    const session = createEngine(compiled, {
      input: {
        values: { f_secret: 'stored' },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
        },
      },
      ports: {},
    });
    // Before any session write the stored value is withheld, so a delta names no overwrite.
    expect(deltaOf(session, [write('f_secret', 'guess')]).overwrittenValues).toEqual([]);
    // The session's own write is the unlock: the value it stored becomes delivered, and a later
    // write replaces a value this reader was actually given.
    expect(session.setValue({ fieldId: 'f_secret' }, 'first', 'user').outcome).toBe('committed');
    expect(deltaOf(session, [write('f_secret', 'second')]).overwrittenValues).toEqual([
      { fieldId: 'f_secret' },
    ]);
  });

  it('names a row binding a change set overwrites by its row key', () => {
    const rows = schema('delta_overwrite_rows', [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
        ],
      },
    ]);
    const session = open(rows, {
      f_rows: [
        { f_key: 'a', f_amount: 1 },
        { f_key: 'b', f_amount: 2 },
      ],
    });
    const delta = deltaOf(session, [
      { kind: 'value', ref: { fieldId: 'f_amount', rowKey: 'b' }, value: 5, origin: 'user' },
    ]);
    expect(delta.overwrittenValues).toEqual([{ fieldId: 'f_amount', rowKey: 'b' }]);
  });
});

describe('the rows a change set gives an array or takes away', () => {
  const ROWS = schema('delta_rows', [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
    },
  ]);

  it('names each append and removal with the row key the array resolves', () => {
    const session = open(ROWS, { f_rows: [{ f_key: 'a' }, { f_key: 'b' }] });
    const delta = deltaOf(session, [
      { kind: 'append', fieldId: 'f_rows', value: { f_key: 'c' }, origin: 'user' },
      { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'a', origin: 'user' },
    ]);
    expect(delta.structuralChanges).toEqual([
      { kind: 'append', fieldId: 'f_rows', rowKey: 'c' },
      { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'a' },
    ]);
    // The row the append named is the row the array will address, and nothing committed yet.
    expect(session.values()).toEqual({ f_rows: [{ f_key: 'a' }, { f_key: 'b' }] });
    // A reorder adds and removes no row, so it states no structural change: the two members it
    // could name are the ones an array gains or loses a row with.
    expect(
      deltaOf(session, [
        { kind: 'move', fieldId: 'f_rows', rowKey: 'b', toIndex: 0, origin: 'user' },
      ]).structuralChanges,
    ).toEqual([]);
  });
});

describe('the host domains a change set makes stale', () => {
  const COMPILED = schema('delta_stale_domains', [
    { fieldId: 'f_country', primitive: 'string', control: 'text' },
    { fieldId: 'f_zone', primitive: 'string', control: 'text' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_state',
      primitive: 'string',
      control: 'select',
      optionSource: { kind: 'host', sourceId: 't_states', dependsOn: ['f_country'] },
    },
    {
      fieldId: 'f_city',
      primitive: 'string',
      control: 'select',
      optionSource: { kind: 'host', sourceId: 't_cities', dependsOn: ['f_country', 'f_zone'] },
    },
  ]);

  it('lists each host source whose dependency the change set writes', () => {
    const session = open(COMPILED, {});
    expect(deltaOf(session, [write('f_country', 'US')]).staleDomains).toEqual([
      't_states',
      't_cities',
    ]);
    expect(deltaOf(session, [write('f_zone', 'CA')]).staleDomains).toEqual(['t_cities']);
    // A write no domain depends on leaves every page the host holds answering this record.
    expect(deltaOf(session, [write('f_note', 'unrelated')]).staleDomains).toEqual([]);
  });

  it('stales a source by a declared dependency beside an undeclared one', () => {
    const compiled = schema('delta_stale_undeclared_dep', [
      { fieldId: 'f_country', primitive: 'string', control: 'text' },
      { fieldId: 'f_zip', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_state',
        primitive: 'string',
        control: 'select',
        // The list names a member the artifact does not declare. The declared sibling still
        // carries the dependency, so writing it stales the page rather than the undeclared
        // name swallowing the whole list.
        optionSource: {
          kind: 'host',
          sourceId: 't_states',
          dependsOn: ['f_missing', 'f_country'],
        },
      },
    ]);
    const session = open(compiled, {});
    expect(deltaOf(session, [write('f_country', 'US')]).staleDomains).toEqual(['t_states']);
    expect(deltaOf(session, [write('f_zip', '2000')]).staleDomains).toEqual([]);
  });
});

describe('the host domains a change set makes stale through a container', () => {
  const ADDRESS: CompiledField = {
    fieldId: 'f_address',
    primitive: 'record',
    fields: [{ fieldId: 'f_addr_country', primitive: 'string', control: 'text' }],
  };
  const byContainer = schema('delta_stale_container', [
    ADDRESS,
    {
      fieldId: 'f_by_container',
      primitive: 'string',
      control: 'select',
      optionSource: { kind: 'host', sourceId: 't_container', dependsOn: ['f_address'] },
    },
  ]);
  const byMember = schema('delta_stale_member', [
    ADDRESS,
    {
      fieldId: 'f_by_member',
      primitive: 'string',
      control: 'select',
      optionSource: { kind: 'host', sourceId: 't_member', dependsOn: ['f_addr_country'] },
    },
  ]);

  it('stales a source on the container when a member is written', () => {
    const session = open(byContainer, {});
    // The member lives inside the record, so the record's value moved with it: a page loaded
    // for `f_address` answers a record this write has changed.
    expect(deltaOf(session, [write('f_addr_country', 'US')]).staleDomains).toEqual(['t_container']);
  });

  it('stales a source on the member when the container is written', () => {
    const session = open(byMember, {});
    // Replacing the record replaces every member below it, so a page loaded for the member
    // answers a value this write has replaced.
    expect(
      deltaOf(session, [
        {
          kind: 'value',
          ref: { fieldId: 'f_address' },
          value: { f_addr_country: 'US' },
          origin: 'user',
        },
      ]).staleDomains,
    ).toEqual(['t_member']);
  });
});

describe('a change set that states nothing', () => {
  it('reports the committed report twice and moves no member', () => {
    const session = open(
      schema('delta_noop', [{ fieldId: 'f_note', primitive: 'string', control: 'text' }]),
      {
        f_note: 'ok',
      },
    );
    const delta = deltaOf(session, []);
    expect(delta).toEqual({
      baseReportHash: session.report().reportHash,
      candidateReportHash: session.report().reportHash,
      addedBlockers: [],
      clearedBlockers: [],
      changedComputations: [],
      pendingChecks: [],
      overwrittenValues: [],
      structuralChanges: [],
      staleDomains: [],
    });
    // The delta is one immutable answer, as the candidate beside it is: a host that keeps it
    // cannot restate what applying the change set would move.
    expect(Object.isFrozen(delta)).toBe(true);
    expect(Object.isFrozen(delta.addedBlockers)).toBe(true);
  });
});
