import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted, evaluate, evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledMessage,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  LayoutCallout,
  LayoutNode,
  LayoutCalloutView,
  LayoutSummaryCardView,
  LayoutNodeView,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';

/**
 * The presentation-only channel, `spec/semantics/model-v1.md` `MODEL-3.1.11`.
 *
 * A layout predicate decides what chrome a renderer shows. It must fail visible — an
 * undecided or deferred condition never hides the form — and its reads must stay out of the
 * report, because `report.access` is every field the reader considered and a chrome read
 * that entered it would move `reportHash`.
 */

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_secret', primitive: 'string', control: 'text' },
];

const flag: ExprNode = { kind: 'path', path: 'f_flag' };
const amount: ExprNode = { kind: 'path', path: 'f_amount' };
const secret: ExprNode = { kind: 'path', path: 'f_secret' };

/** A message that interpolates two arguments, so a payload missing either one cannot render. */
const TWO_ARGUMENTS: CompiledMessage = {
  source: 'Amount {amount} for {secret}',
  locale: 'en',
  nodes: [
    { kind: 'content', value: 'Amount ' },
    { kind: 'argument', name: 'amount' },
    { kind: 'content', value: ' for ' },
    { kind: 'argument', name: 'secret' },
  ],
};

function schema(layout: readonly LayoutNode[]): CompiledSchema {
  return { schemaId: 'presentation', schemaVersion: 1, exprVersion: 1, fields: FIELDS, layout };
}

function callout(visibleWhen?: ExprNode): LayoutCallout {
  return {
    kind: 'callout',
    tone: 'info',
    textKey: 'layout.hint',
    ...(visibleWhen === undefined ? {} : { visibleWhen }),
  };
}

function firstCallout(view: readonly LayoutNodeView[]): LayoutCalloutView {
  const node = view[0];
  if (node?.kind !== 'callout') throw new Error('the layout has no callout');
  return node;
}

function summary(view: readonly LayoutNodeView[]): LayoutSummaryCardView {
  const node = view.find((entry) => entry.kind === 'summary_card');
  if (node?.kind !== 'summary_card') throw new Error('the layout has no summary card');
  return node;
}

/**
 * The arguments a compiled message can interpolate. A view states `WireValue`s — the same
 * payload a rule result carries — so the renderer narrows them before formatting, exactly as
 * it does for a `RuleResult`.
 */
function messageParams(
  params: Readonly<Record<string, WireValue>> | undefined,
): Readonly<Record<string, string | number | boolean>> {
  const narrowed: Record<string, string | number | boolean> = {};
  for (const [name, value] of Object.entries(params ?? {})) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      narrowed[name] = value;
    }
  }
  return narrowed;
}

function hiddenExcludedSchema(): CompiledSchema {
  return {
    ...schema([
      callout(flag),
      {
        kind: 'summary_card',
        titleKey: 'layout.summary',
        readouts: [{ labelKey: 'layout.readout', value: amount }],
      },
    ]),
    fields: FIELDS.map((field) =>
      field.fieldId === 'f_secret' ? field : { ...field, onHide: 'exclude' as const },
    ),
    rules: [
      {
        ruleId: 'r_hide_payload',
        kind: 'visible',
        scope: 'record',
        fieldIds: ['f_flag', 'f_amount'],
        evaluateOn: 'client',
        expr: { kind: 'literal', domain: 'boolean', value: false },
      },
    ],
  };
}

describe('the presentation channel', () => {
  it('keeps chrome visible on UNKNOWN and DEFERRED and hides only a decided false', () => {
    const compiled = schema([callout(flag)]);
    expect(firstCallout(evaluatePresentation(compiled, { values: {} })).visible).toBe(true);
    expect(
      firstCallout(
        evaluatePresentation(compiled, {
          values: { f_flag: true },
          redacted: [{ fieldId: 'f_flag' }],
        }),
      ).visible,
    ).toBe(true);
    expect(
      firstCallout(evaluatePresentation(compiled, { values: { f_flag: false } })).visible,
    ).toBe(false);
    expect(firstCallout(evaluatePresentation(compiled, { values: { f_flag: true } })).visible).toBe(
      true,
    );
  });

  it('fails visible and omits a readout when chrome evaluation raises an engine error', () => {
    const divisionByZero: ExprNode = {
      kind: 'call',
      op: '//',
      args: [
        { kind: 'literal', domain: 'integer', value: 1 },
        { kind: 'literal', domain: 'integer', value: 0 },
      ],
    };
    const view = evaluatePresentation(
      schema([
        callout(divisionByZero),
        {
          kind: 'summary_card',
          titleKey: 'layout.summary',
          readouts: [{ labelKey: 'layout.readout', value: divisionByZero }],
        },
      ]),
      { values: {} },
    );
    expect(firstCallout(view).visible).toBe(true);
    expect(summary(view).readouts?.[0]?.value).toBeUndefined();
  });

  it('never appends a chrome read to report.access, report.lookups or report.diagnostics', () => {
    const input = { values: { f_flag: true, f_amount: '12.5' } };
    const report = evaluate(schema([]), input, {});
    const before = canonicalizeRestricted(report);

    const compiled = schema([
      callout(flag),
      {
        kind: 'summary_card',
        titleKey: 'layout.summary',
        readouts: [{ labelKey: 'layout.readout', value: { kind: 'path', path: 'f_amount' } }],
      },
    ]);
    expect(firstCallout(evaluatePresentation(compiled, input)).visible).toBe(true);
    expect(summary(evaluatePresentation(compiled, input)).readouts?.[0]?.value).toBe('12.5');

    expect(canonicalizeRestricted(report)).toBe(before);
  });

  it('adds no report entry beside an artifact whose layout has none', () => {
    // A readout reads a field; if the channel shared the caller's reader, `report.access`
    // would gain that ref and `reportHash` would move for a presentation change.
    const input = { values: { f_flag: true, f_amount: '12.5' } };
    const plain = evaluate(schema([]), input, {});
    const decorated = evaluate(
      schema([
        callout(flag),
        {
          kind: 'summary_card',
          titleKey: 'layout.summary',
          readouts: [{ labelKey: 'layout.readout', value: { kind: 'path', path: 'f_amount' } }],
        },
      ]),
      input,
      {},
    );

    expect(decorated.rules).toEqual(plain.rules);
    expect(decorated.access).toEqual(plain.access);
    expect(decorated.lookups).toEqual(plain.lookups);
    expect(decorated.diagnostics).toEqual(plain.diagnostics);
    expect(decorated.reportHash).toBe(plain.reportHash);
  });

  it('states the message arguments it could decide, and never a withheld one', () => {
    // `params` is the argument list a renderer hands the message pipeline, so every argument it
    // states must be one the channel actually decided: a withheld value is never carried, and an
    // argument it could not decide is not stated at all.
    const compiled: CompiledSchema = {
      ...schema([
        {
          kind: 'callout',
          tone: 'warning',
          textKey: 'layout.hint',
          params: { amount: amount, secret: secret },
        },
      ]),
      messages: { 'layout.hint': { en: TWO_ARGUMENTS } },
    };

    const readable = firstCallout(
      evaluatePresentation(compiled, { values: { f_amount: '12.5', f_secret: 'note' } }),
    );
    expect(readable.params).toEqual({ amount: '12.5', secret: 'note' });
    expect(
      formatCatalogueMessage(compiled, 'layout.hint', 'en', messageParams(readable.params)),
    ).toBe('Amount 12.5 for note');

    const withheld = firstCallout(
      evaluatePresentation(compiled, {
        values: { f_amount: '12.5', f_secret: 'S3CRET' },
        access: [{ fieldId: 'f_secret', access: 'masked' }],
      }),
    );
    expect(withheld.params).toEqual({ amount: '12.5' });
    expect(canonicalizeRestricted(withheld)).not.toContain('S3CRET');
  });

  it('fails visible when a chrome predicate reads a hidden, excluded value', () => {
    const view = evaluatePresentation(hiddenExcludedSchema(), {
      values: { f_flag: false, f_amount: '12.5' },
    });
    expect(firstCallout(view).visible).toBe(true);
  });

  it('withholds a hidden, excluded value from a readout', () => {
    const view = evaluatePresentation(hiddenExcludedSchema(), {
      values: { f_flag: false, f_amount: '12.5' },
    });
    expect(summary(view).readouts?.[0]?.value).toBeUndefined();
    expect(canonicalizeRestricted(view)).not.toContain('12.5');
  });

  it('reads a computed field through the overlay, not the submitted value', () => {
    // A readout is chrome over data a rule produced: without the computed overlay it would
    // show the submitted value the writer owns, or nothing at all.
    const compiled: CompiledSchema = {
      schemaId: 'presentation_computed',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_base', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      ],
      rules: [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: {
            kind: 'call',
            op: '+',
            args: [
              { kind: 'path', path: 'f_base' },
              { kind: 'literal', domain: 'integer', value: 1 },
            ],
          },
        },
      ],
      layout: [
        {
          kind: 'summary_card',
          titleKey: 'layout.summary',
          readouts: [{ labelKey: 'layout.total', value: { kind: 'path', path: 'f_total' } }],
        },
      ],
    };

    const view = evaluatePresentation(compiled, { values: { f_base: 4, f_total: 999 } });
    expect(summary(view).readouts).toEqual([{ labelKey: 'layout.total', value: 5 }]);
  });

  it.each(['write_only', 'masked'] as const)(
    'never leaks a plaintext %s value through a readout or a chrome predicate',
    (access) => {
      const compiled = schema([
        callout(secret),
        {
          kind: 'summary_card',
          titleKey: 'layout.summary',
          readouts: [{ labelKey: 'layout.readout', value: secret }],
        },
      ]);
      const view = evaluatePresentation(compiled, {
        values: { f_secret: 'S3CRET' },
        access: [{ fieldId: 'f_secret', access }],
      });

      expect(firstCallout(view).visible).toBe(true);
      expect(summary(view).readouts?.[0]?.value).toBeUndefined();
      expect(canonicalizeRestricted(view)).not.toContain('S3CRET');
    },
  );
});

/**
 * One row read, and the cells it delivered.
 *
 * Reading an array gives the expression every row's readable cells and states, per row, the
 * members it removed. A payload folded from the delivered cells is decided; a removed cell is
 * answered `UNKNOWN` by the binder over the same read, so a payload that touches it stays
 * undecided without the container blanking every read beside it. A mask the expression read was
 * allowed to lift leaves the member in the value, so quoting it is still withheld.
 */
describe('a row read and the cells it delivered', () => {
  const path = (value: string): ExprNode => ({ kind: 'path', path: value });
  const itPath = (name: string): ExprNode => path(`$it.${name}`);
  const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
  const compare = (op: '>' | '==', left: ExprNode, right: ExprNode): ExprNode => ({
    kind: 'compare',
    op,
    args: [left, right],
  });
  const comprehension = (valueExpr: ExprNode, predicate?: ExprNode): ExprNode => ({
    kind: 'comprehension',
    binder: { name: 'x' },
    source: path('f_rows'),
    ...(predicate === undefined ? {} : { predicate }),
    valueExpr,
  });
  const sum = (operand: ExprNode): ExprNode => ({ kind: 'call', op: 'sum', args: [operand] });
  const countWhere = (operand: ExprNode): ExprNode => ({
    kind: 'call',
    op: 'count_where',
    args: [operand],
  });
  const ifCall = (condition: ExprNode, whenTrue: ExprNode, whenFalse: ExprNode): ExprNode => ({
    kind: 'if',
    args: [condition, whenTrue, whenFalse],
  });
  const empty = (operand: ExprNode): ExprNode => ({ kind: 'call', op: 'empty', args: [operand] });

  const ROWED: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row' },
      fields: [
        { fieldId: 'f_row', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_box',
          primitive: 'record',
          fields: [
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
            { fieldId: 'f_boxed', primitive: 'string', control: 'text' },
          ],
        },
      ],
    },
  ];

  const VALUES = {
    f_rows: [
      {
        f_row: 'r_1',
        f_qty: 1,
        f_secret: 'ALPHA-1f4c',
        f_box: { f_note: 'note-1', f_boxed: 'boxed' },
      },
      {
        f_row: 'r_2',
        f_qty: 3,
        f_secret: 'BETA-9a2e',
        f_box: { f_note: 'note-2', f_boxed: 'boxed' },
      },
    ],
  };

  function rowed(readout: ExprNode, fields: readonly CompiledField[] = ROWED): CompiledSchema {
    return {
      schemaId: 'presentation_row_cells',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      layout: [
        {
          kind: 'summary_card',
          titleKey: 'layout.summary',
          readouts: [{ labelKey: 'layout.readout', value: readout }],
        },
      ],
    };
  }

  /** The same rows behind a record, so a withheld record is the container's own answer. */
  function recordRowed(readout: ExprNode): CompiledSchema {
    return rowed(readout, [{ fieldId: 'f_rec', primitive: 'record', fields: ROWED }]);
  }

  function readoutValue(
    compiled: CompiledSchema,
    input: Parameters<typeof evaluatePresentation>[1],
  ) {
    return summary(evaluatePresentation(compiled, input)).readouts?.[0]?.value;
  }

  const MASK_SECRET: NonNullable<EvaluationInput['overlay']> = {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
  };

  it('folds a readable cell while the sibling beside it is withheld', () => {
    const qty = sum(comprehension(itPath('f_qty')));
    expect(readoutValue(rowed(qty), { values: VALUES })).toBe('4');
    expect(readoutValue(rowed(qty), { values: VALUES, overlay: MASK_SECRET })).toBe('4');
    // The withheld cell itself is the binder's question, and it stays undecided.
    const touched = sum(comprehension(ifCall(empty(itPath('f_secret')), integer(0), integer(1))));
    expect(readoutValue(rowed(touched), { values: VALUES, overlay: MASK_SECRET })).toBeUndefined();
    expect(readoutValue(rowed(touched), { values: VALUES })).toBe('2');
    // Neither stored secret reached the view.
    const view = evaluatePresentation(rowed(qty), { values: VALUES, overlay: MASK_SECRET });
    expect(canonicalizeRestricted(view)).not.toContain('ALPHA-1f4c');
  });

  it('delivers the cells the container read carried, and never the removed ones', () => {
    const view = evaluatePresentation(rowed(path('f_rows')), {
      values: VALUES,
      overlay: MASK_SECRET,
    });
    // Quoting the container states the cells the read delivered: the withheld member is gone
    // from the value, not blanked as an absence claim about a readable sibling.
    expect(summary(view).readouts?.[0]?.value).toEqual([
      { f_row: 'r_1', f_qty: 1, f_box: { f_note: 'note-1', f_boxed: 'boxed' } },
      { f_row: 'r_2', f_qty: 3, f_box: { f_note: 'note-2', f_boxed: 'boxed' } },
    ]);
    expect(canonicalizeRestricted(view)).not.toContain('ALPHA-1f4c');
    expect(canonicalizeRestricted(view)).not.toContain('BETA-9a2e');
  });

  it('keeps a mask the expression read lifted out of a readout', () => {
    // `allowMaskedRead` hands the value to the expression; it never widens delivery to a
    // payload, so a readout quoting the container stays undecided.
    const view = evaluatePresentation(rowed(path('f_rows')), {
      values: VALUES,
      overlay: { ...MASK_SECRET, allowMaskedRead: ['f_secret'] },
    });
    expect(summary(view).readouts?.[0]?.value).toBeUndefined();
    expect(canonicalizeRestricted(view)).not.toContain('ALPHA-1f4c');
  });

  it('keeps a readout undecided when the container itself is not delivered', () => {
    const qty = sum(comprehension(itPath('f_qty')));
    const maskedContainer: NonNullable<EvaluationInput['overlay']> = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_rows', access: 'masked' }],
    };
    expect(readoutValue(rowed(qty), { values: VALUES, overlay: maskedContainer })).toBeUndefined();

    // A withheld record above the container is the same answer: the rows hold no value the
    // presentation channel was given.
    const maskedRecord: NonNullable<EvaluationInput['overlay']> = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_rec', access: 'masked' }],
    };
    const nestedQty = sum({
      kind: 'comprehension',
      binder: { name: 'x' },
      source: path('f_rec.f_rows'),
      valueExpr: itPath('f_qty'),
    });
    const recordValues = { f_rec: { f_rows: VALUES.f_rows } };
    expect(readoutValue(recordRowed(nestedQty), { values: recordValues })).toBe('4');
    expect(
      readoutValue(recordRowed(nestedQty), { values: recordValues, overlay: maskedRecord }),
    ).toBeUndefined();
  });

  it('counts a row-readable cell while a nested record member is withheld', () => {
    // A record a row carries is stripped member by member, so the same rule holds one level in.
    const counted = countWhere(
      comprehension(integer(1), compare('>', itPath('f_qty'), integer(0))),
    );
    const maskedBoxed: NonNullable<EvaluationInput['overlay']> = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_boxed', access: 'masked' }],
    };
    expect(readoutValue(rowed(counted), { values: VALUES, overlay: maskedBoxed })).toBe(2);
    const touched = sum(
      comprehension(ifCall(empty(itPath('f_box.f_boxed')), integer(0), integer(1))),
    );
    expect(readoutValue(rowed(touched), { values: VALUES, overlay: maskedBoxed })).toBeUndefined();
  });

  it('keeps a lifted record payload undecided, because the record cannot be split', () => {
    // A top-level record has no per-row sideband: a lifted mask leaves the member in the one
    // payload, so quoting any part of it is quoting the withheld value.
    const BOX: readonly CompiledField[] = [
      {
        fieldId: 'f_box',
        primitive: 'record',
        fields: [
          { fieldId: 'f_note', primitive: 'string', control: 'text' },
          { fieldId: 'f_boxed', primitive: 'string', control: 'text' },
        ],
      },
    ];
    const compiled: CompiledSchema = {
      schemaId: 'presentation_record_payload',
      schemaVersion: 1,
      exprVersion: 1,
      fields: BOX,
      layout: [
        {
          kind: 'summary_card',
          titleKey: 'layout.summary',
          readouts: [{ labelKey: 'layout.readout', value: path('f_box') }],
        },
      ],
    };
    const input = {
      values: { f_box: { f_note: 'note', f_boxed: 'BOXED-7b1e' } },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_boxed', access: 'masked' }],
        allowMaskedRead: ['f_boxed'],
      },
    } satisfies EvaluationInput;
    const view = evaluatePresentation(compiled, input);
    expect(summary(view).readouts?.[0]?.value).toBeUndefined();
    expect(canonicalizeRestricted(view)).not.toContain('BOXED-7b1e');
  });
});
