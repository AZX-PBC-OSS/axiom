import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  createEngine,
  describeFormState,
  evaluate,
  evaluatePresentation,
  explain,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * A withheld container states no row identity or count, `[ACCESS-1.3.4]`, `[ACCESS-7.1.6]`.
 *
 * Row identity is a record value in two of three identity modes, and the rows a masked, hidden
 * or stored-`write_only` container holds are facts about values this device may not read. So is
 * their number: `count()` over the container, the rows an item rule would key, and the readout a
 * layout card renders are all derived from the same withheld list. This file walks every
 * access-filtered surface the engine emits (report, diagnostics, explanation, presentation,
 * submission projection, and derived state, excluding unfiltered host persistence doors) with one
 * sentinel per position, so a surface that spells one fails here.
 *
 * A container whose only withheld value is its natural key is not a withheld container: every
 * rule about a row still decides, and only the identity that row would be named by is
 * unstateable (`ACCESS-1.3.4`). The key-member cases state exactly that: no key travels and no
 * result names a row, while the rule answers the row it was given.
 */

const KEY = 'MARKER-row-key-4c1a';
const SECOND_KEY = 'MARKER-row-key-9b2e';
const CELL = 'MARKER-cell-7d3f';
const INNER_KEY = 'MARKER-inner-key-1a5c';
const NOTE = 'MARKER-note-6e8b';

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const itPath = (value: string): ExprNode => ({ kind: 'path', path: `$it.${value}` });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const compare = (op: '>' | '!=', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});
const count = (fieldId: string): ExprNode => ({
  kind: 'call',
  op: 'len',
  args: [path(fieldId)],
});
const present = (node: ExprNode): ExprNode => ({ kind: 'call', op: 'present', args: [node] });

function message(source: string): {
  source: string;
  nodes: { kind: 'content'; value: string }[];
  locale: 'en';
} {
  return { source, nodes: [{ kind: 'content', value: source }], locale: 'en' };
}

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_cell', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_box',
        primitive: 'record',
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      },
      {
        fieldId: 'f_inner',
        primitive: 'array',
        items: { primitive: 'string' },
        control: 'text',
      },
    ],
  },
  { fieldId: 'f_echo', primitive: 'string', control: 'text' },
];

const RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_cell_required',
    kind: 'required',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_cell',
    severity: 'block',
    evaluateOn: 'client',
    expr: present(itPath('f_cell')),
  },
  {
    ruleId: 'r_cell_validate',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_cell',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.cell',
    expr: present(itPath('f_cell')),
    params: { cell: itPath('f_cell') },
  },
  {
    ruleId: 'r_row_wide',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.row',
    expr: present(itPath('f_cell')),
    params: { cell: itPath('f_cell'), key: itPath('f_key') },
  },
  {
    ruleId: 'r_container',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_rows',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.container',
    expr: compare('>', count('f_rows'), integer(0)),
    params: { rows: count('f_rows') },
  },
  {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    messageKey: 'gate.rows',
    expr: compare('>', count('f_rows'), integer(5)),
    gate: {
      hard: true,
      items: [
        {
          itemId: 'g_rows',
          messageKey: 'gate.rows_missing',
          expr: compare('>', count('f_rows'), integer(1)),
          params: { rows: count('f_rows') },
        },
      ],
    },
  },
  {
    ruleId: 'r_screen',
    kind: 'screen',
    scope: 'record',
    evaluateOn: 'client',
    messageKey: 'screen.rows',
    expr: compare('>', count('f_rows'), integer(0)),
    reasons: [
      {
        code: 'rows_missing',
        messageKey: 'screen.rows_missing',
        when: compare('>', count('f_rows'), integer(1)),
        params: { rows: count('f_rows') },
      },
    ],
  },
];

const LAYOUT = [
  {
    kind: 'callout' as const,
    tone: 'warning' as const,
    textKey: 'layout.rows',
    visibleWhen: compare('>', count('f_rows'), integer(0)),
  },
  {
    kind: 'summary_card' as const,
    titleKey: 'layout.summary',
    readouts: [
      { labelKey: 'layout.rows', value: count('f_rows') },
      { labelKey: 'layout.inner', value: count('f_inner') },
      { labelKey: 'layout.key', value: path('f_rows') },
    ],
  },
];

function schema(): CompiledSchema {
  return {
    schemaId: 'withheld_container_surfaces',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules: RULES,
    layout: LAYOUT,
    messages: {
      'validate.cell': { en: message('cell') },
      'validate.row': { en: message('row') },
      'validate.container': { en: message('container') },
      'gate.rows': { en: message('gate rows') },
      'gate.rows_missing': { en: message('gate rows missing') },
      'screen.rows': { en: message('screen rows') },
      'screen.rows_missing': { en: message('screen rows missing') },
    },
  };
}

const VALUES = {
  f_rows: [
    {
      f_key: KEY,
      f_cell: CELL,
      f_box: { f_note: NOTE },
      f_inner: [INNER_KEY],
    },
    { f_key: SECOND_KEY, f_cell: 'second-cell', f_box: { f_note: 'second' }, f_inner: [] },
  ] satisfies readonly WireValue[],
  f_echo: 'on-screen',
} as const;

function overlaid(access: 'masked' | 'hidden' | 'write_only'): EvaluationInput {
  return {
    values: VALUES,
    overlay: {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_rows', access }],
    },
  };
}

const SENTINELS: readonly (readonly [string, string])[] = [
  ['first key', KEY],
  ['second key', SECOND_KEY],
  ['cell', CELL],
  ['inner key', INNER_KEY],
  ['record note', NOTE],
];

function expectNoSentinel(surface: string, text: string): void {
  for (const [what, sentinel] of SENTINELS) {
    expect(text, `${surface} spells the ${what}`).not.toContain(sentinel);
  }
}

/** Every row identity a derived state states, on the container and on each member. */
function spellingRows(state: ReturnType<typeof describeFormState>): readonly unknown[] {
  const keys: unknown[] = [];
  for (const field of state.fields) {
    if (field.addressableRows !== undefined) keys.push(...field.addressableRows);
    for (const row of field.rows ?? []) keys.push(row.rowKey);
  }
  return keys;
}

describe('no surface spells a withheld container', () => {
  it.each(['masked', 'hidden', 'write_only'] as const)(
    'states no identity and no count for a %s container whose members are readable',
    (access) => {
      const input = overlaid(access);
      const compiled = schema();

      // The evaluation's own surfaces: the canonical report (which carries the diagnostics and
      // every gate and screen section) and the derivation behind it.
      const report = evaluate(compiled, input, {});
      expectNoSentinel('report', canonicalizeRestricted(report));
      expectNoSentinel('diagnostics', JSON.stringify(report.diagnostics ?? []));
      expectNoSentinel('report gates', JSON.stringify(report.gates ?? {}));
      expectNoSentinel('report screens', JSON.stringify(report.screens ?? {}));
      expectNoSentinel('explain', JSON.stringify(explain(compiled, input, {})));

      // Presentation: a callout condition and a card readout over the container's count. The
      // chrome fails visible and the readout states no value it could not decide.
      const view = evaluatePresentation(compiled, input);
      expectNoSentinel('presentation', canonicalizeRestricted(view));
      const card = view[1];
      if (card?.kind !== 'summary_card') throw new Error('the layout has no summary card');
      expect(card.readouts?.map((readout) => readout.value)).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
      expect(view[0]?.visible).toBe(true);

      // The submission projection drops the whole container before it touches the payload.
      expectNoSentinel('submission', canonicalizeRestricted(exportSubmission(compiled, input, {})));

      // The derived state: no addressable row, no row entry, and no folded count.
      const state = describeFormState(compiled, input, {});
      expectNoSentinel('state', canonicalizeRestricted(state));
      const container = state.fields.find((field) => field.fieldId === 'f_rows');
      expect(container?.rowAddressing).toBe('unsupported');
      expect(container?.addressableRows).toEqual([]);
      expect(container?.rows).toEqual([]);
      expect(spellingRows(state)).toEqual([]);

      // The engine's access-filtered and derived surfaces, including bindings and the pass trace.
      // Natural-keyed arrays never populate the host row manifest.
      const engine = createEngine(compiled, { input, ports: {} });
      for (const [surface, bytes] of [
        ['engine form', canonicalizeRestricted(engine.getFormState())],
        ['engine report', canonicalizeRestricted(engine.report())],
        ['engine pass', canonicalizeRestricted(engine.lastPass())],
        ['engine binding', canonicalizeRestricted(engine.getField('f_rows'))],
        ['engine member binding', canonicalizeRestricted(engine.getField('f_cell'))],
        ['engine explanation', canonicalizeRestricted(engine.explainField('f_rows'))],
        ['engine member explanation', canonicalizeRestricted(engine.explainField('f_cell'))],
        ['engine submission', canonicalizeRestricted(engine.exportSubmission())],
      ] as const) {
        expectNoSentinel(surface, bytes);
      }
      expect(engine.rowManifest()).toEqual({});
      expect(engine.getField('f_rows').addressableRows).toEqual([]);
      expect(engine.getField('f_cell').rows).toEqual([]);
      // A caller's guessed key names no row of committed state.
      expect(() => engine.getField('f_rows', KEY)).toThrow(/no row/u);
    },
  );

  it.each(['masked', 'hidden', 'write_only'] as const)(
    'withholds assigned row ids from derived surfaces while retaining host persistence doors for a %s container',
    (access) => {
      const assignedFirst = 'MARKER-assigned-row-3f1c';
      const assignedSecond = 'MARKER-assigned-row-8a4d';
      const assignedSchema: CompiledSchema = {
        ...schema(),
        schemaId: 'withheld_assigned_container_surfaces',
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'assigned' },
            fields: [
              { fieldId: 'f_key', primitive: 'string', control: 'text' },
              { fieldId: 'f_cell', primitive: 'string', control: 'text' },
              {
                fieldId: 'f_box',
                primitive: 'record',
                fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
              },
              {
                fieldId: 'f_inner',
                primitive: 'array',
                items: { primitive: 'string' },
                control: 'text',
              },
            ],
          },
          { fieldId: 'f_echo', primitive: 'string', control: 'text' },
        ],
      };
      const input = overlaid(access);
      const identity = { f_rows: [assignedFirst, assignedSecond] } as const;
      const engine = createEngine(assignedSchema, {
        input,
        identity,
        ports: { idFactory: () => 'unused-id' },
      });

      const expectNoAssignedSentinel = (surface: string, text: string): void => {
        expectNoSentinel(surface, text);
        expect(text, `${surface} spells the first assigned row id`).not.toContain(assignedFirst);
        expect(text, `${surface} spells the second assigned row id`).not.toContain(assignedSecond);
      };

      // Every access-filtered, derived, control, report, presentation, and submission surface
      // must withhold both row values and assigned row ids.
      for (const [surface, bytes] of [
        ['assigned engine form', canonicalizeRestricted(engine.getFormState())],
        ['assigned engine report', canonicalizeRestricted(engine.report())],
        ['assigned engine pass', canonicalizeRestricted(engine.lastPass())],
        ['assigned engine binding', canonicalizeRestricted(engine.getField('f_rows'))],
        ['assigned engine member binding', canonicalizeRestricted(engine.getField('f_cell'))],
        ['assigned engine explanation', canonicalizeRestricted(engine.explainField('f_rows'))],
        [
          'assigned engine member explanation',
          canonicalizeRestricted(engine.explainField('f_cell')),
        ],
        ['assigned engine submission', canonicalizeRestricted(engine.exportSubmission())],
        [
          'assigned presentation',
          canonicalizeRestricted(evaluatePresentation(assignedSchema, input)),
        ],
      ] as const) {
        expectNoAssignedSentinel(surface, bytes);
      }
      expect(engine.getField('f_rows').addressableRows).toEqual([]);
      expect(engine.getField('f_cell').rows).toEqual([]);
      expect(() => engine.getField('f_rows', assignedFirst)).toThrow(/no row/u);

      // Host session persistence doors remain unfiltered so saved drafts replay losslessly.
      expect(engine.values()).toEqual(VALUES);
      expect(engine.rowManifest()).toEqual({ f_rows: [assignedFirst, assignedSecond] });
    },
  );

  it.each(['masked', 'hidden', 'write_only'] as const)(
    'states no identity for a readable container whose key member is %s',
    (access) => {
      const compiled = schema();
      const input: EvaluationInput = {
        values: VALUES,
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_key', access }],
        },
      };
      const state = describeFormState(compiled, input, {});
      const bytes = canonicalizeRestricted(state);
      expect(bytes, 'key-member state spells the first key').not.toContain(KEY);
      expect(bytes, 'key-member state spells the second key').not.toContain(SECOND_KEY);
      const container = state.fields.find((field) => field.fieldId === 'f_rows');
      expect(container?.rowAddressing).toBe('unsupported');
      expect(container?.addressableRows).toEqual([]);
      expect(spellingRows(state)).toEqual([]);
      // The cell is readable, so its own value travels; only the identity is withheld.
      const cell = state.fields.find((field) => field.fieldId === 'f_cell');
      expect(cell?.rows).toEqual([]);
      // The key is a value, not a verdict: the rules answer both rows and name neither.
      const decided = state.report.rules.filter((rule) => rule.ruleId === 'r_cell_validate');
      expect(decided.map((rule) => [rule.rowKey, rule.status])).toEqual([
        [undefined, 'PASS'],
        [undefined, 'PASS'],
      ]);
    },
  );

  it('states no identity or cell for a redacted container', () => {
    const state = describeFormState(
      schema(),
      { values: VALUES, redacted: [{ fieldId: 'f_rows' }] },
      {},
    );
    expectNoSentinel('redacted container', canonicalizeRestricted(state));
    const item = state.report.rules.filter((rule) => rule.ruleId === 'r_cell_validate');
    expect(item.map((rule) => [rule.rowKey, rule.status])).toEqual([[undefined, 'DEFERRED']]);
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.addressableRows).toEqual([]);
    expect(spellingRows(state)).toEqual([]);
  });

  it('states no identity for a redacted key member', () => {
    const state = describeFormState(
      schema(),
      { values: VALUES, redacted: [{ fieldId: 'f_key' }] },
      {},
    );
    const bytes = canonicalizeRestricted(state);
    expect(bytes, 'redacted key state spells the first key').not.toContain(KEY);
    expect(bytes, 'redacted key state spells the second key').not.toContain(SECOND_KEY);
    expect(state.fields.find((field) => field.fieldId === 'f_rows')?.addressableRows).toEqual([]);
    expect(spellingRows(state)).toEqual([]);
    const decided = state.report.rules.filter((rule) => rule.ruleId === 'r_cell_validate');
    expect(decided.map((rule) => [rule.rowKey, rule.status])).toEqual([
      [undefined, 'PASS'],
      [undefined, 'PASS'],
    ]);
  });

  it('states no inner key when the enclosing container withholds its rows', () => {
    const compiled = schema();
    const state = describeFormState(compiled, overlaid('masked'), {});
    expect(canonicalizeRestricted(state)).not.toContain(INNER_KEY);
    for (const field of state.fields) expect(field.rows ?? []).toEqual([]);
  });
});
