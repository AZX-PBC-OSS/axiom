import { describe, expect, it } from 'vitest';
import { compile, layoutShapeErrors, readLayout } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, LayoutNode } from '@azx-pbc/axiom-runtime';

/**
 * The closed ten-node layout grammar and structural Compiler Check C11,
 * `spec/semantics/model-v1.md` section 3.
 *
 * The grammar is presentation only, but its structure is a safety property: a conditional
 * chrome predicate must never hide an interactive field or a gate-bearing step. These cases
 * pin the admitted tree, every named structural refusal, C11's negative and positive shapes,
 * and the anchor rule that keeps a layout `sectionId` a presentation anchor rather than a
 * second access authority.
 */

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'field.intake': { en: 'Intake' },
  'field.measure': { en: 'Measure' },
  'field.note': { en: 'Note' },
  'field.ready': { en: 'Ready' },
  'layout.title': { en: 'Section' },
  'layout.text': { en: 'Text' },
  'layout.step': { en: 'Step' },
  'layout.summary': { en: 'Summary' },
  'layout.readout': { en: 'Reading' },
  'layout.amount': { en: 'Amount {amount}' },
  'gate.close': { en: 'Close-out' },
  'gate.item': { en: 'Item passed' },
};

const FIELDS: readonly Record<string, unknown>[] = [
  {
    fieldId: 'f_intake',
    primitive: 'string',
    control: 'text',
    labelKey: 'field.intake',
    annotations: { sectionId: 'sec_intake' },
  },
  {
    fieldId: 'f_measure',
    primitive: 'decimal',
    control: 'decimal',
    labelKey: 'field.measure',
    annotations: { sectionId: 'sec_measure' },
  },
  { fieldId: 'f_note', primitive: 'string', control: 'textarea', labelKey: 'field.note' },
  { fieldId: 'f_ready', primitive: 'boolean', control: 'switch', labelKey: 'field.ready' },
];

const GATE = {
  ruleId: 'g_closeout',
  kind: 'gate',
  scope: 'record',
  evaluateOn: 'client',
  messageKey: 'gate.close',
  expr: 'present(f_intake)',
  gate: {
    hard: true,
    items: [{ itemId: 'i_ready', expr: 'present(f_ready)', messageKey: 'gate.item' }],
  },
};

function document(layout: readonly unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schemaId: 'layout_shape',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    messages: MESSAGES,
    rules: [GATE],
    primaryGateId: 'g_closeout',
    layout,
    ...extra,
  });
}

function compileLayoutOf(layout: readonly unknown[]): CompileResult {
  return compile(document(layout));
}

function schemaOf(result: CompileResult): CompiledSchema {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function structure(
  result: CompileResult,
): readonly { readonly path: string; readonly detail: string }[] {
  if (result.ok) throw new Error('the document compiled when it should have failed');
  return result.diagnostics.filter((entry) => entry.code === 'LAYOUT_STRUCTURE');
}

function kindsOf(nodes: readonly LayoutNode[], into: string[] = []): readonly string[] {
  for (const node of nodes) {
    into.push(node.kind);
    if ('children' in node) kindsOf(node.children, into);
  }
  return into;
}

const SECTION = (children: readonly unknown[], extra: Record<string, unknown> = {}) => ({
  kind: 'section',
  sectionId: 'sec_intake',
  titleKey: 'layout.title',
  columns: 2,
  children,
  ...extra,
});

const STEP = (extra: Record<string, unknown> = {}) => ({
  kind: 'step',
  stepId: 's_one',
  titleKey: 'layout.step',
  children: [],
  ...extra,
});

describe('the closed ten-node layout grammar', () => {
  it('accepts multi-column groups, collapsible sections and a branching wizard', () => {
    const schema = schemaOf(
      compileLayoutOf([
        SECTION(
          [
            {
              kind: 'group',
              titleKey: 'layout.title',
              columns: 2,
              children: [
                { kind: 'field', fieldId: 'f_intake', colSpan: 2 },
                { kind: 'heading', titleKey: 'layout.title', textKey: 'layout.text' },
                { kind: 'divider' },
                {
                  kind: 'callout',
                  tone: 'warning',
                  textKey: 'layout.text',
                  visibleWhen: 'f_ready',
                },
                {
                  kind: 'sop_block',
                  sectionId: 'sec_measure',
                  titleKey: 'layout.title',
                  textKey: 'layout.text',
                },
                {
                  kind: 'summary_card',
                  sectionId: 'sec_measure',
                  titleKey: 'layout.summary',
                  fields: ['f_measure'],
                  readouts: [{ labelKey: 'layout.readout', value: 'f_measure' }],
                },
              ],
            },
          ],
          {
            descriptionKey: 'layout.text',
            collapsible: true,
            defaultExpanded: true,
            hideWhenEmpty: true,
          },
        ),
        {
          kind: 'wizard',
          children: [
            STEP({
              sectionId: 'sec_intake',
              gateId: 'g_closeout',
              columns: 1,
              children: [{ kind: 'field', fieldId: 'f_measure' }],
            }),
            STEP({
              stepId: 's_two',
              visibleWhen: 'f_ready',
            }),
          ],
        },
      ]),
    );

    const layout = schema.layout ?? [];
    expect(new Set(kindsOf(layout)).size).toBe(10);
    expect(kindsOf(layout).length).toBe(12);
    const section = layout[0];
    expect(section).toMatchObject({
      kind: 'section',
      columns: 2,
      collapsible: true,
      defaultExpanded: true,
      hideWhenEmpty: true,
      sectionId: 'sec_intake',
    });
    const wizard = layout[1];
    expect(wizard).toMatchObject({
      kind: 'wizard',
      children: [{}, { visibleWhen: { kind: 'path', path: 'f_ready' } }],
    });
    expect(
      wizard !== undefined && 'children' in wizard ? wizard.children.map((step) => step.kind) : [],
    ).toEqual(['step', 'step']);
    const group = section !== undefined && 'children' in section ? section.children[0] : undefined;
    expect(group).toMatchObject({
      kind: 'group',
      children: expect.arrayContaining([
        expect.objectContaining({
          kind: 'callout',
          tone: 'warning',
          visibleWhen: { kind: 'path', path: 'f_ready' },
        }),
        expect.objectContaining({
          kind: 'summary_card',
          fields: ['f_measure'],
          readouts: [{ labelKey: 'layout.readout', value: { kind: 'path', path: 'f_measure' } }],
        }),
      ]),
    });

    // Recompiling the emitted artifact is a no-op: the chrome expressions, readouts and
    // materialised column and tone defaults narrow through the path they were written
    // through, so a layout AST is not rewritten on every pass.
    const again = compile(canonicalizeRestricted(schema));
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(canonicalizeRestricted(again.schema)).toBe(canonicalizeRestricted(schema));
    }
  });

  it.each([
    ['a step outside a wizard', [STEP()], '$.layout[0]'],
    [
      'a wizard nested in a section',
      [SECTION([{ kind: 'wizard', children: [STEP()] }])],
      '$.layout[0].children[0]',
    ],
    ['a section holding a step', [SECTION([STEP()])], '$.layout[0].children[0]'],
    [
      'a second top-level wizard',
      [
        { kind: 'wizard', children: [STEP()] },
        { kind: 'wizard', children: [STEP({ stepId: 's_two' })] },
      ],
      '$.layout[1]',
    ],
    [
      'a duplicate field leaf',
      [
        SECTION([
          { kind: 'field', fieldId: 'f_intake' },
          { kind: 'field', fieldId: 'f_intake' },
        ]),
      ],
      '$.layout[0].children[1]',
    ],
    [
      'an undeclared field reference',
      [SECTION([{ kind: 'field', fieldId: 'f_ghost' }])],
      '$.layout[0].children[0]',
    ],
    [
      'a colSpan wider than its parent',
      [
        SECTION(
          [
            {
              kind: 'group',
              columns: 2,
              children: [{ kind: 'field', fieldId: 'f_intake', colSpan: 3 }],
            },
          ],
          { columns: 2 },
        ),
      ],
      '$.layout[0].children[0].children[0]',
    ],
    [
      'a wizard holding a non-step',
      [{ kind: 'wizard', children: [{ kind: 'field', fieldId: 'f_intake' }] }],
      '$.layout[0].children[0]',
    ],
    [
      'an unresolved step gate',
      [{ kind: 'wizard', children: [STEP({ gateId: 'g_absent' })] }],
      '$.layout[0].children[0]',
    ],
    [
      'a summary-card field that is not declared',
      [SECTION([{ kind: 'summary_card', titleKey: 'layout.summary', fields: ['f_ghost'] }])],
      '$.layout[0].children[0]',
    ],
    [
      'a member the node kind does not admit',
      [SECTION([{ kind: 'heading', titleKey: 'layout.title', sectionId: 'sec_intake' }])],
      '$.layout[0].children[0]',
    ],
  ])(
    'refuses every illegal containment and duplicate: %s once, at the named path',
    (_label, layout, path) => {
      const diagnostics = structure(compileLayoutOf(layout));
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]?.path).toBe(path);
    },
  );

  it('refuses visibleWhen on group, wizard, a field-bearing step and a gate-bearing step', () => {
    const diagnostics = structure(
      compileLayoutOf([
        SECTION([], { visibleWhen: 'f_ready' }),
        { kind: 'group', titleKey: 'layout.title', visibleWhen: 'f_ready', children: [] },
        {
          kind: 'wizard',
          visibleWhen: 'f_ready',
          children: [
            STEP({ stepId: 's_gate', gateId: 'g_closeout', visibleWhen: 'f_ready' }),
            STEP({
              stepId: 's_field',
              visibleWhen: 'f_ready',
              children: [{ kind: 'field', fieldId: 'f_intake' }],
            }),
          ],
        },
      ]),
    );
    // A section is admitted since a conditional section is the common authoring shape; the
    // group, wizard and data-bearing step refusals remain, because hiding those would hide a
    // gate or an interactive control the respondent is judged on.
    expect(diagnostics.map((entry) => entry.path)).toEqual([
      '$.layout[1].visibleWhen',
      '$.layout[2].visibleWhen',
      '$.layout[2].children[0].visibleWhen',
      '$.layout[2].children[1].visibleWhen',
    ]);
    for (const diagnostic of diagnostics) expect(diagnostic.detail).toContain('`visibleWhen`');
  });

  it('admits visibleWhen on a section, callout, sop_block, summary_card and instruction-only step', () => {
    const result = compileLayoutOf([
      SECTION([{ kind: 'field', fieldId: 'f_intake' }], { visibleWhen: 'f_ready' }),
      SECTION(
        [
          { kind: 'callout', textKey: 'layout.text', visibleWhen: 'f_ready' },
          { kind: 'sop_block', titleKey: 'layout.title', visibleWhen: 'f_ready' },
          { kind: 'summary_card', titleKey: 'layout.summary', visibleWhen: 'f_ready' },
        ],
        { sectionId: 'sec_measure', visibleWhen: 'f_ready' },
      ),
      { kind: 'wizard', children: [STEP({ visibleWhen: 'f_ready' })] },
    ]);
    expect(result.ok).toBe(true);
    expect(result.ok ? [] : structure(result)).toEqual([]);
    if (!result.ok) return;
    const [section] = result.schema.layout ?? [];
    expect(section?.kind).toBe('section');
    expect(section?.kind === 'section' ? section.visibleWhen : undefined).toEqual({
      kind: 'path',
      path: 'f_ready',
    });
  });

  it.each([
    ['a decimal field', 'f_measure', 'produces decimal'],
    ['an integer literal', '1', 'produces integer'],
  ])(
    'refuses a visibleWhen that is %s, because it decides no outcome',
    (_label, visibleWhen, produced) => {
      // Only a decided `false` hides, and a value of another type has no outcome. The channel
      // discards its own diagnostics, so a predicate that can never fire would otherwise
      // compile into chrome that is silently never hidden on every record.
      const result = compileLayoutOf([
        SECTION([{ kind: 'callout', textKey: 'layout.text', visibleWhen }]),
      ]);
      if (result.ok) throw new Error('the document compiled with a non-boolean predicate');
      const refused = result.diagnostics.filter((entry) => entry.code === 'TYPE_MISMATCH');
      expect(refused).toHaveLength(1);
      expect(refused[0]?.path).toBe('$.layout[0].children[0].visibleWhen');
      expect(refused[0]?.detail).toContain(produced);
    },
  );

  it.each([
    [
      'a chrome predicate',
      {
        kind: 'callout',
        textKey: 'layout.text',
        visibleWhen: 'rule_ok("g_closeout")',
      },
      '$.layout[0].children[0].visibleWhen',
    ],
    [
      'a message parameter',
      {
        kind: 'callout',
        textKey: 'layout.text',
        params: { condition: 'rule_ok("g_closeout")' },
      },
      '$.layout[0].children[0].params.condition',
    ],
    [
      'a summary readout',
      {
        kind: 'summary_card',
        titleKey: 'layout.summary',
        readouts: [{ labelKey: 'layout.readout', value: 'rule_ok("g_closeout")' }],
      },
      '$.layout[0].children[0].readouts[0].value',
    ],
  ])('refuses a gate-only rule reference in %s', (_label, node, path) => {
    const result = compileLayoutOf([SECTION([node])]);
    if (result.ok) throw new Error('the document compiled with rule_ok outside a gate item');
    expect(
      result.diagnostics
        .filter((entry) => entry.code === 'RULE_REFERENCE')
        .map((entry) => entry.path),
    ).toEqual([path]);
  });

  it('compiles and binds the message parameters a callout declares', () => {
    const callout = {
      kind: 'callout',
      textKey: 'layout.amount',
      params: { amount: 'f_measure' },
    };
    const result = compileLayoutOf([SECTION([callout])]);
    const compiled = schemaOf(result).layout?.[0];
    const child =
      compiled !== undefined && 'children' in compiled ? compiled.children[0] : undefined;
    expect(child).toMatchObject({
      kind: 'callout',
      params: { amount: { kind: 'path', path: 'f_measure' } },
    });

    const unbound = compileLayoutOf([SECTION([{ kind: 'callout', textKey: 'layout.amount' }])]);
    if (unbound.ok) throw new Error('the document compiled with an unbound layout argument');
    expect(
      unbound.diagnostics
        .filter((entry) => entry.code === 'MESSAGE_BINDING')
        .map((entry) => entry.path),
    ).toEqual(['$.layout[0].children[0].textKey']);
  });

  it('resolves a summary readout label through the message catalogue', () => {
    // The readout label is a message slot of its own; a key missing from the slot table would
    // leave an unresolved label compiling and failing at render time instead.
    const result = compileLayoutOf([
      SECTION([
        {
          kind: 'summary_card',
          titleKey: 'layout.summary',
          readouts: [{ labelKey: 'layout.absent', value: 'f_measure' }],
        },
      ]),
    ]);
    if (result.ok) throw new Error('the document compiled with an unresolved readout label');
    expect(result.diagnostics.map((entry) => `${entry.code} ${entry.path}`)).toContain(
      'UNRESOLVED_MESSAGE_KEY $.layout[0].children[0].readouts[0].labelKey',
    );
  });

  it.each([
    [
      'a callout tone outside the vocabulary',
      { kind: 'callout', tone: 'critical', textKey: 'layout.text' },
    ],
    ['a node kind outside the grammar', { kind: 'tabs', titleKey: 'layout.title' }],
  ])('refuses %s through the closed metaschema', (_label, node) => {
    const result = compileLayoutOf([SECTION([node])]);
    if (result.ok) throw new Error('the document compiled with a shape the metaschema refuses');
    expect(result.diagnostics.map((entry) => entry.code)).toContain('SCHEMA_INVALID');
  });

  it('refuses a layout anchor naming no field annotation section', () => {
    const diagnostics = structure(compileLayoutOf([SECTION([], { sectionId: 'sec_ghost' })]));
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.path).toBe('$.layout[0].sectionId');
    expect(diagnostics[0]?.detail).toContain(
      'sectionId "sec_ghost" names no field annotation section; declare that section on a field or remove the layout anchor.',
    );
  });

  it('refuses a section anchor declared twice and admits a node with none', () => {
    const duplicate = structure(compileLayoutOf([SECTION([]), SECTION([])]));
    expect(duplicate).toHaveLength(1);
    expect(duplicate[0]?.path).toBe('$.layout[1].sectionId');
    expect(compileLayoutOf([SECTION([], { sectionId: undefined })]).ok).toBe(true);
  });

  it('refuses an unknown kind or callout tone when the authoring store asks first', () => {
    // `compile()` refuses both at the metaschema, but the exported predicate must stand on its
    // own: an editor underlines the node before any compile runs.
    const context = {
      fieldIds: new Set<string>(),
      sectionIds: new Set<string>(),
      gateIds: new Set<string>(),
    };
    const unknownKind = layoutShapeErrors(readLayout({ layout: [{ kind: 'tabs' }] }), context);
    expect(unknownKind).toHaveLength(1);
    expect(unknownKind[0]?.path).toBe('$.layout[0]');

    const unknownTone = layoutShapeErrors(
      readLayout({ layout: [{ kind: 'callout', tone: 'critical', textKey: 'layout.text' }] }),
      context,
    );
    expect(unknownTone).toHaveLength(1);
    expect(unknownTone[0]?.detail).toContain('is not a callout tone');
  });

  it('admits a single record as a layout field placement', () => {
    // A record is one declaration with one instance. The placement names the container, not a
    // member: its members share the container's value and are not placed separately.
    const result = compile(
      JSON.stringify({
        schemaId: 'single_record_layout',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_has_vehicle', primitive: 'boolean', control: 'switch' },
          {
            fieldId: 'f_vehicle',
            primitive: 'record',
            fields: [
              { fieldId: 'f_vin', primitive: 'string', control: 'text' },
              { fieldId: 'f_plate', primitive: 'string', control: 'text' },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_vehicle_visible',
            kind: 'visible',
            scope: 'field',
            fieldId: 'f_vehicle',
            evaluateOn: 'client',
            expr: 'f_has_vehicle',
          },
        ],
        layout: [
          {
            kind: 'section',
            titleKey: 'layout.title',
            children: [{ kind: 'field', fieldId: 'f_vehicle' }],
          },
        ],
        messages: MESSAGES,
      }),
    );
    const schema = schemaOf(result);
    const [section] = schema.layout ?? [];
    expect(section?.kind).toBe('section');
    expect(section?.kind === 'section' ? section.children : []).toEqual([
      { kind: 'field', fieldId: 'f_vehicle', colSpan: 1 },
    ]);
  });

  it('walks a 10,000-node layout in one pass', () => {
    const fieldIds = new Set<string>();
    const children: Record<string, unknown>[] = [];
    for (let index = 0; index < 10_000; index += 1) {
      const fieldId = `f_${String(index)}`;
      fieldIds.add(fieldId);
      children.push({ kind: 'field', fieldId });
    }
    const layout = [{ kind: 'section', titleKey: 'layout.title', columns: 4, children }];
    const context = { fieldIds, sectionIds: new Set<string>(), gateIds: new Set<string>() };
    expect(layoutShapeErrors(readLayout({ layout }), context)).toEqual([]);

    const illegal = [
      {
        kind: 'section',
        titleKey: 'layout.title',
        columns: 4,
        children: [...children, { kind: 'field', fieldId: 'f_ghost' }],
      },
    ];
    expect(layoutShapeErrors(readLayout({ layout: illegal }), context)).toHaveLength(1);
  });
});
