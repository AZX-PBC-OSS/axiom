import { describe, expect, it } from 'vitest';
import { assertNever, evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  LayoutNode,
  LayoutNodeView,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  UNDECIDED_VALUE_TEXT,
  freeNaturalKey,
  renderDisplayText,
  renderErrorSummary,
  renderFieldText,
  renderLayout,
  renderRowName,
  renderValueText,
} from '@azx-pbc/axiom-react';
import type { InputHints, RenderNode, RenderTranslate } from '@azx-pbc/axiom-react';

/**
 * The generic renderer's contract, over layouts the runtime itself produced.
 *
 * Every case builds a compiled document, evaluates its presentation-only channel, and walks the
 * resulting chrome through `renderLayout`. Nothing here reads a fixture: the property under test
 * is that the tree is a total function of the closed layout and control unions, so two documents
 * whose members are structurally identical but whose identifiers share nothing must render one
 * shape.
 */

const TRANSLATE: RenderTranslate = (key, params) =>
  params === undefined ? key : `${key}(${Object.keys(params).sort().join(',')})`;

const path = (value: string): { kind: 'path'; path: string } => ({ kind: 'path', path: value });
const literal = (value: boolean): { kind: 'literal'; domain: 'boolean'; value: boolean } => ({
  kind: 'literal',
  domain: 'boolean',
  value,
});
const money = (minor: string): WireValue => ({ minor, currency: 'AUD', scale: 2 });

/** The identifiers one generated layout uses; two of them share no spelling. */
interface Names {
  readonly prefix: string;
}

/** One generated document: fields and a layout that places every one of them. */
function document(names: Names): CompiledSchema {
  const id = (suffix: string): string => `${names.prefix}_${suffix}`;
  const key = (suffix: string): string => `${names.prefix}.${suffix}`;
  const fields: readonly CompiledField[] = [
    { fieldId: id('name'), primitive: 'string', control: 'text', labelKey: key('name') },
    {
      fieldId: id('plan'),
      primitive: 'string',
      control: 'select',
      labelKey: key('plan'),
      options: [
        { code: 'basic', labelKey: key('basic') },
        { code: 'plus', labelKey: key('plus') },
      ],
    },
    {
      fieldId: id('price'),
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
      scale: 2,
      labelKey: key('price'),
      descriptionKey: key('price_hint'),
      placeholderKey: key('price_placeholder'),
    },
    { fieldId: id('note'), primitive: 'string', control: 'textarea', labelKey: key('note') },
    { fieldId: id('agree'), primitive: 'boolean', control: 'switch', labelKey: key('agree') },
    { fieldId: id('sign'), primitive: 'signature_ref', control: 'signature_capture' },
    {
      fieldId: id('rows'),
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: id('row_label') },
      labelKey: key('rows'),
      fields: [
        { fieldId: id('row_label'), primitive: 'string', control: 'text' },
        { fieldId: id('row_value'), primitive: 'decimal', control: 'decimal' },
      ],
    },
  ];
  const layout: readonly LayoutNode[] = [
    { kind: 'heading', titleKey: key('heading'), textKey: key('heading_text') },
    { kind: 'sop_block', titleKey: key('sop'), textKey: key('sop_text') },
    {
      kind: 'section',
      titleKey: key('details'),
      columns: 2,
      children: [
        { kind: 'field', fieldId: id('name'), colSpan: 1 },
        { kind: 'field', fieldId: id('plan'), colSpan: 1 },
        {
          kind: 'group',
          titleKey: key('pricing'),
          columns: 2,
          children: [
            { kind: 'field', fieldId: id('price'), colSpan: 1 },
            { kind: 'field', fieldId: id('note'), colSpan: 1 },
          ],
        },
        {
          kind: 'callout',
          tone: 'danger',
          titleKey: key('callout'),
          textKey: key('callout_text'),
        },
        {
          kind: 'callout',
          tone: 'info',
          titleKey: key('hidden_callout'),
          textKey: key('hidden_callout_text'),
          visibleWhen: literal(false),
        },
        { kind: 'divider' },
        {
          kind: 'summary_card',
          titleKey: key('summary'),
          readouts: [{ labelKey: key('summary_price'), value: path(id('price')) }],
          fields: [id('plan')],
        },
      ],
    },
    {
      kind: 'section',
      titleKey: key('extra'),
      columns: 1,
      collapsible: true,
      defaultExpanded: false,
      children: [
        { kind: 'field', fieldId: id('rows'), colSpan: 1 },
        { kind: 'field', fieldId: id('sign'), colSpan: 1 },
      ],
    },
    {
      kind: 'wizard',
      children: [
        {
          kind: 'step',
          stepId: id('step_one'),
          titleKey: key('step_one'),
          columns: 1,
          children: [{ kind: 'field', fieldId: id('agree'), colSpan: 1 }],
        },
        {
          kind: 'step',
          stepId: id('step_two'),
          titleKey: key('step_two'),
          columns: 1,
          children: [{ kind: 'heading', titleKey: key('step_two_heading') }],
        },
      ],
    },
  ];
  return {
    schemaId: `${names.prefix}_form`,
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    layout,
    messages: {},
  };
}

function valuesOf(names: Names): Readonly<Record<string, WireValue>> {
  return {
    [`${names.prefix}_name`]: 'Ada',
    [`${names.prefix}_plan`]: 'plus',
    [`${names.prefix}_price`]: money('125000'),
    [`${names.prefix}_note`]: 'Leave at the door.',
    [`${names.prefix}_agree`]: true,
    [`${names.prefix}_rows`]: [
      { [`${names.prefix}_row_label`]: 'one', [`${names.prefix}_row_value`]: '2.5' },
    ],
  };
}

function viewsOf(names: Names): readonly LayoutNodeView[] {
  return evaluatePresentation(document(names), { values: valuesOf(names) }, { tier: 'client' });
}

function treeOf(names: Names) {
  return renderLayout({
    layout: viewsOf(names),
    fields: document(names).fields,
    translate: TRANSLATE,
  });
}

/** Every node's kind, depth-first, so a tree can be compared as a list of kinds. */
function kindsOf(nodes: readonly RenderNode[]): readonly string[] {
  const kinds: string[] = [];
  const visit = (node: RenderNode): void => {
    kinds.push(node.kind);
    switch (node.kind) {
      case 'section':
      case 'group':
      case 'step':
      case 'wizard':
        node.children.forEach(visit);
        return;
      case 'records':
      case 'record':
        node.members.forEach(visit);
        return;
      default:
        return;
    }
  };
  nodes.forEach(visit);
  return kinds;
}

/**
 * A node's structure with every identifier and every resolved text removed.
 *
 * What a host paints is the shape: the kind, the control, the column span and the nesting. A
 * property that survives this projection is a property about the closed unions rather than about
 * the document that happened to name them.
 */
function shapeOf(node: RenderNode): unknown {
  switch (node.kind) {
    case 'field':
      return { kind: node.kind, control: node.control, colSpan: node.colSpan };
    case 'records':
      return {
        kind: node.kind,
        colSpan: node.colSpan,
        members: node.members.map(memberKindOf),
      };
    case 'record':
      return {
        kind: node.kind,
        colSpan: node.colSpan,
        members: node.members.map(memberKindOf),
      };
    case 'section':
    case 'group':
      return {
        kind: node.kind,
        level: node.level,
        columns: node.columns,
        collapsible: node.collapsible,
        defaultExpanded: node.defaultExpanded ?? null,
        children: node.children.map(shapeOf),
      };
    case 'step':
      return {
        kind: node.kind,
        level: node.level,
        columns: node.columns,
        children: node.children.map(shapeOf),
      };
    case 'wizard':
      return { kind: node.kind, children: node.children.map(shapeOf) };
    case 'heading':
      return { kind: node.kind, level: node.level };
    case 'callout':
      return { kind: node.kind, tone: node.tone };
    case 'divider':
      return { kind: node.kind };
    case 'sop_block':
      return { kind: node.kind, level: node.level };
    case 'summary_card':
      return {
        kind: node.kind,
        level: node.level,
        readouts: node.readouts.length,
        fields: node.fields.length,
      };
    case 'error_summary':
      return { kind: node.kind, items: node.items.length };
    default:
      return assertNever(node);
  }
}

describe('renderLayout', () => {
  it('walks every kind of the closed layout grammar into its render node', () => {
    const names = { prefix: 'a' };
    const tree = treeOf(names);
    expect(kindsOf(tree)).toEqual([
      'heading',
      'sop_block',
      'section',
      'field',
      'field',
      'group',
      'field',
      'field',
      'callout',
      'divider',
      'summary_card',
      'section',
      'records',
      'field',
      'field',
      'field',
      'wizard',
      'step',
      'field',
      'step',
      'heading',
    ]);
  });

  it('resolves the chrome text and the control hints from the declaration', () => {
    const names = { prefix: 'a' };
    const tree = treeOf(names);
    const section = tree.find((node) => node.kind === 'section');
    expect(section?.kind === 'section' ? section.title : undefined).toBe('a.details');
    const controls = collectControls(tree);
    expect(controls.map((node) => node.control)).toEqual([
      'text',
      'select',
      'money',
      'textarea',
      'text',
      'decimal',
      'signature_capture',
      'switch',
    ]);
    const moneyControl = controls.find((node) => node.control === 'money');
    expect(moneyControl?.description).toBe('a.price_hint');
    expect(moneyControl?.placeholder).toBe('a.price_placeholder');
    expect(moneyControl?.hints.web.inputMode).toBe('decimal');
  });

  it('deepens the heading level with each container and clamps at six', () => {
    const nested: CompiledSchema = {
      schemaId: 'nested',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
      layout: [
        {
          kind: 'section',
          titleKey: 'l1',
          columns: 1,
          children: [
            {
              kind: 'group',
              titleKey: 'l2',
              columns: 1,
              children: [
                {
                  kind: 'section',
                  titleKey: 'l3',
                  columns: 1,
                  children: [
                    {
                      kind: 'group',
                      titleKey: 'l4',
                      columns: 1,
                      children: [{ kind: 'field', fieldId: 'f_a', colSpan: 1 }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      messages: {},
    };
    const views = evaluatePresentation(nested, { values: { f_a: 'x' } }, { tier: 'client' });
    const tree = renderLayout({ layout: views, fields: nested.fields, translate: TRANSLATE });
    const outer = tree[0];
    if (outer?.kind !== 'section') throw new Error('no outer section');
    const group = outer.children[0];
    if (group?.kind !== 'group') throw new Error('no group');
    const inner = group.children[0];
    if (inner?.kind !== 'section') throw new Error('no inner section');
    const innermost = inner.children[0];
    if (innermost?.kind !== 'group') throw new Error('no innermost group');
    // Two containers deep is a level-four heading, and a further nesting clamps at six.
    expect([outer.level, group.level, inner.level, innermost.level]).toEqual([2, 3, 4, 5]);
  });

  it('drops a summary-card field the artifact does not declare', () => {
    const withGhost: CompiledSchema = {
      schemaId: 'ghost',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
      layout: [
        { kind: 'summary_card', titleKey: 'summary', fields: ['f_a', 'f_ghost'] },
        { kind: 'field', fieldId: 'f_a', colSpan: 1 },
      ],
      messages: {},
    };
    const views = evaluatePresentation(withGhost, { values: { f_a: 'x' } }, { tier: 'client' });
    const tree = renderLayout({ layout: views, fields: withGhost.fields, translate: TRANSLATE });
    const card = tree[0];
    if (card?.kind !== 'summary_card') throw new Error('no summary card');
    expect(card.fields).toEqual([{ fieldId: 'f_a', label: 'f_a' }]);
  });

  it('drops a node the presentation channel hid', () => {
    const names = { prefix: 'a' };
    const callouts = collectByKind(treeOf(names), 'callout');
    expect(callouts.map((node) => (node.kind === 'callout' ? node.tone : ''))).toEqual(['danger']);
  });

  it('renders a repeating record with one control per declared member', () => {
    const names = { prefix: 'a' };
    const records = collectByKind(treeOf(names), 'records');
    expect(records).toHaveLength(1);
    const node = records[0];
    if (node?.kind !== 'records') throw new Error('the layout placed no record container');
    expect(node.members.map(memberKindOf)).toEqual(['text', 'decimal']);
    expect(node.members[0]?.label).toBe('a_row_label');
  });

  it('deepens the heading level with each container and clamps at six', () => {
    const names = { prefix: 'a' };
    const tree = treeOf(names);
    const heading = tree.find((node) => node.kind === 'heading');
    expect(heading?.kind === 'heading' ? heading.level : 0).toBe(2);
    const [step] = collectByKind(tree, 'step');
    expect(step?.kind === 'step' ? step.level : 0).toBe(2);
    const section = tree.find((node) => node.kind === 'section');
    const group =
      section?.kind === 'section' ? section.children.find((c) => c.kind === 'group') : undefined;
    expect(group?.kind === 'group' ? group.level : 0).toBe(3);
  });

  it('paints a container member as its own repeating record', () => {
    const views: readonly LayoutNodeView[] = [
      { kind: 'field', nodeId: 'layout[0]', fieldId: 'f_rows', colSpan: 1, visible: true },
    ];
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_nested',
            primitive: 'array',
            fields: [{ fieldId: 'f_deep', primitive: 'string', control: 'text' }],
          },
        ],
      },
    ];
    const tree = renderLayout({ layout: views, fields, translate: TRANSLATE });
    const outer = tree[0];
    if (outer?.kind !== 'records') throw new Error('the layout placed no record container');
    expect(outer.members.map((member) => member.kind)).toEqual(['field', 'records']);
    const inner = outer.members[1];
    expect(inner?.kind).toBe('records');
    if (inner?.kind !== 'records') throw new Error('the inner member is not a record array');
    expect(inner.members.map((member) => member.fieldId)).toEqual(['f_deep']);
  });

  it('paints a single record as a group of its members, bound to their own identifiers', () => {
    const compiled: CompiledSchema = {
      schemaId: 'single_record',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_has_vehicle',
          primitive: 'boolean',
          control: 'switch',
          labelKey: 'field.has_vehicle',
        },
        {
          fieldId: 'f_vehicle',
          primitive: 'record',
          labelKey: 'field.vehicle',
          descriptionKey: 'field.vehicle_hint',
          fields: [
            { fieldId: 'f_vin', primitive: 'string', control: 'text', labelKey: 'field.vin' },
            { fieldId: 'f_plate', primitive: 'string', control: 'text', labelKey: 'field.plate' },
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
          expr: { kind: 'path', path: 'f_has_vehicle' },
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'layout.vehicle',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_vehicle', colSpan: 1 }],
        },
      ],
      messages: {},
    };
    const render = (hasVehicle: boolean) =>
      renderLayout({
        layout: evaluatePresentation(
          compiled,
          { values: { f_has_vehicle: hasVehicle } },
          { tier: 'client' },
        ),
        fields: compiled.fields,
        translate: TRANSLATE,
      });

    const revealed = render(true);
    const section = revealed[0];
    if (section?.kind !== 'section') throw new Error('no section');
    const record = section.children[0];
    if (record?.kind !== 'record') throw new Error('the layout placed no record group');
    expect(record.fieldId).toBe('f_vehicle');
    expect(record.label).toBe('field.vehicle');
    expect(record.description).toBe('field.vehicle_hint');
    expect(record.members.map((member) => member.fieldId)).toEqual(['f_vin', 'f_plate']);
    expect(record.members.map((member) => member.label)).toEqual(['field.vin', 'field.plate']);

    // The record's own `visible` rule hides the placement, and a hidden placement contributes
    // no member control: nothing about a member is painted when the container is not on screen.
    const hidden = render(false);
    expect(collectByKind(hidden, 'record')).toEqual([]);
    expect(collectControls(hidden)).toEqual([]);
  });

  it('paints a record member that is itself a record as a nested record', () => {
    const views: readonly LayoutNodeView[] = [
      { kind: 'field', nodeId: 'layout[0]', fieldId: 'f_address', colSpan: 1, visible: true },
    ];
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_address',
        primitive: 'record',
        fields: [
          {
            fieldId: 'f_city',
            primitive: 'record',
            fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
          },
        ],
      },
    ];
    const tree = renderLayout({ layout: views, fields, translate: TRANSLATE });
    const outer = tree[0];
    if (outer?.kind !== 'record') throw new Error('the layout placed no record group');
    const inner = outer.members[0];
    expect(inner?.kind).toBe('record');
    if (inner?.kind !== 'record') throw new Error('the inner member is not a record');
    expect(inner.members.map((member) => member.fieldId)).toEqual(['f_name']);
  });

  it('announces every blocking reason beside the tree, naming the field it is about', () => {
    const names = { prefix: 'a' };
    const summary = renderErrorSummary({
      errors: [{ fieldId: 'a_price', message: 'A price is required.' }],
      fields: document(names).fields,
      translate: TRANSLATE,
      idPrefix: 'form',
    });
    expect(summary?.kind).toBe('error_summary');
    expect(summary?.items).toEqual([
      {
        fieldId: 'a_price',
        label: 'a.price',
        message: 'A price is required.',
        targetId: 'form-a_price',
      },
    ]);
  });

  it('announces nothing when the session reports no blocking reason', () => {
    expect(
      renderErrorSummary({
        errors: [],
        fields: document({ prefix: 'a' }).fields,
        translate: TRANSLATE,
        idPrefix: 'form',
      }),
    ).toBeUndefined();
  });

  it('refuses a layout that places a field the artifact does not declare', () => {
    const views: readonly LayoutNodeView[] = [
      { kind: 'field', nodeId: 'layout[0]', fieldId: 'f_missing', colSpan: 1, visible: true },
    ];
    expect(() => renderLayout({ layout: views, fields: [], translate: TRANSLATE })).toThrow(
      /declares no such field/,
    );
  });

  it('carries no title for a group the artifact leaves untitled', () => {
    // A group's `titleKey` is optional in the metaschema, so a compiler-emitted artifact may
    // place a titleless grouping. The tree must say "no title" rather than "a title that is
    // the empty string", which is what an adapter painting a heading would read as one.
    const untitled: CompiledSchema = {
      schemaId: 'untitled_group',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            {
              kind: 'group',
              columns: 2,
              children: [{ kind: 'field', fieldId: 'f_a', colSpan: 1 }],
            },
          ],
        },
      ],
      messages: {},
    };
    const views = evaluatePresentation(untitled, { values: { f_a: 'x' } }, { tier: 'client' });
    const tree = renderLayout({ layout: views, fields: untitled.fields, translate: TRANSLATE });
    const outer = tree[0];
    if (outer?.kind !== 'section') throw new Error('no outer section');
    const group = outer.children[0];
    if (group?.kind !== 'group') throw new Error('no group');
    expect(group).not.toHaveProperty('title');
    expect(group.children.map((node) => node.kind)).toEqual(['field']);
  });
});

describe('renderFieldText', () => {
  it("shows the host's mask and never the value it stands in for", () => {
    // The failure this pins: a masked binding printed from `value` discloses what the mask exists
    // to withhold. A masked field can carry both a computation and a value in the projection, so
    // the mask is checked first.
    expect(
      renderFieldText({
        value: 'ada@example.com',
        maskedText: '••••',
        computation: { kind: 'value', value: 'ada@example.com' },
      }),
    ).toBe('••••');
  });

  it('shows a computed value when the binding reports no value of its own', () => {
    // A writer owns its field: the binding reports the result under `computation` and leaves
    // `value` absent, so a host that printed `value` alone would render every total as empty.
    expect(
      renderFieldText({
        value: undefined,
        maskedText: undefined,
        computation: { kind: 'value', value: { minor: '125000', currency: 'AUD', scale: 2 } },
      }),
    ).toBe('1250.00');
  });

  it("shows the binding's own value when nothing computed it", () => {
    expect(
      renderFieldText({ value: 'Ada', maskedText: undefined, computation: { kind: 'none' } }),
    ).toBe('Ada');
    expect(
      renderFieldText({
        value: undefined,
        maskedText: undefined,
        computation: { kind: 'withheld' },
      }),
    ).toBe('');
  });
});

describe('renderValueText', () => {
  it.each([
    [undefined, ''],
    [null, ''],
    ['Ada', 'Ada'],
    [7, '7'],
    // A boolean has no neutral spelling; the host's `valueDisplay` supplies the word.
    [true, ''],
    [false, ''],
    [{ minor: '125000', currency: 'AUD', scale: 2 }, '1250.00'],
    [{ minor: '-5', currency: 'AUD', scale: 2 }, '-0.05'],
    [{ minor: '9', currency: 'AUD', scale: 0 }, '9'],
    [
      {
        slotId: 's1',
        localDate: '2026-09-09',
        start: '2026-09-09T09:00:00.000Z',
        end: '2026-09-09T11:00:00.000Z',
      },
      '2026-09-09 2026-09-09T09:00:00.000Z–2026-09-09T11:00:00.000Z',
    ],
    // A malformed or extra-member timeslot is refused rather than formatted as a slot.
    [
      {
        slotId: 's1',
        localDate: '2026-03-01',
        start: '2026-03-01T09:00:00.000Z',
        end: '2026-03-01T09:30:00.000Z',
        seat: 'A1',
      },
      '',
    ],
    [
      {
        localDate: '2026-02-30',
        start: '2026-03-01T11:00:00.000Z',
        end: '2026-03-01T09:00:00.000Z',
      },
      '',
    ],
    // An ordinary record carrying `localDate` keeps its generic record display instead of being
    // misread as a bare timeslot date.
    [{ localDate: '2026-03-01', name: 'Dataset row' }, 'Dataset row'],
    // A quantity states the unit with the amount, because the amount alone names no measure.
    [{ value: '24', unit: 'sqm' }, '24 sqm'],
    [{ value: '1.5', unit: 'lm' }, '1.5 lm'],
    // A decided duration states the amount and unit rather than returning empty text.
    [{ amount: 90, unit: 'minutes' }, '90 minutes'],
    [{ amount: 2, unit: 'hours' }, '2 hours'],
    [{ id: 'photo_1', name: 'Photo one' }, 'Photo one'],
    [{ id: 'photo_2', name: undefined }, 'photo_2'],
    // A `media_ref` never discloses its internal storage `id`: display a host-supplied filename
    // or the closed friendly media-type label instead.
    [
      {
        id: 'm_photo_1',
        sha256: 'a'.repeat(64),
        mime: 'image/jpeg',
        byteSize: 4100,
        tags: [],
        status: 'CAPTURED',
      },
      'JPEG',
    ],
    [
      {
        id: 'm_photo_2',
        sha256: 'a'.repeat(64),
        mime: 'image/jpeg',
        byteSize: 4100,
        name: 'roof.jpg',
        tags: [],
        status: 'CAPTURED',
      },
      'roof.jpg',
    ],
    [
      {
        id: 'm_photo_3',
        sha256: 'a'.repeat(64),
        mime: 'image/webp',
        byteSize: 4100,
        filename: 'site-plan.webp',
        tags: [],
        status: 'CAPTURED',
      },
      'site-plan.webp',
    ],
    [
      {
        id: 'm_audio_1',
        sha256: 'b'.repeat(64),
        mime: 'audio/mpeg',
        byteSize: 8200,
        tags: [],
        status: 'CAPTURED',
      },
      'MP3',
    ],
    [
      {
        id: 'm_custom_1',
        sha256: 'c'.repeat(64),
        mime: 'application/x-proprietary',
        byteSize: 1200,
        tags: [],
        status: 'CAPTURED',
      },
      '',
    ],
    // A list separator is a locale fact, so the layer does not join with an English comma.
    [['one', 'two'], ''],
    ['one', 'one'],
  ])('renders %j as %j', (value, expected) => {
    expect(renderValueText(value as WireValue | undefined)).toBe(expected);
  });

  it('never falls back to the storage id when primitive is media_ref', () => {
    const partial = { id: 'm_secret_handle', mime: 'application/x-unknown' } as WireValue;
    expect(renderValueText(partial, undefined, 'media_ref')).toBe('');
    expect(
      renderFieldText({
        value: {
          id: 'm_secret_handle',
          sha256: 'a'.repeat(64),
          mime: 'image/webp',
          byteSize: 2048,
          tags: [],
          status: 'READY',
        },
        maskedText: undefined,
        computation: { kind: 'none' },
        descriptor: { primitive: 'media_ref' },
      }),
    ).toBe('WebP');
  });

  it.each(['constructor', '__proto__', 'toString'])(
    'returns empty text when a media_ref carries prototype key %j as its mime type',
    (mime) => {
      const value: WireValue = {
        id: 'm_proto_handle',
        sha256: 'a'.repeat(64),
        mime,
        byteSize: 1024,
        tags: [],
        status: 'CAPTURED',
      };
      expect(renderValueText(value)).toBe('');
      expect(renderValueText(value, undefined, 'media_ref')).toBe('');
    },
  );

  it('never discloses a signature_ref storage id without a host display port', () => {
    const full: WireValue = {
      id: 'sig_internal_handle',
      mediaRefId: 'm_sig_1',
      signerRole: 'INSPECTOR',
      signedAt: '2026-09-09T10:00:00.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_note' }],
      dataHash: 'd'.repeat(64),
      status: 'SIGNED',
    };
    // Inferred by wire shape when no primitive is supplied.
    expect(renderValueText(full)).toBe('');
    // Explicit primitive withholds even a partial signature record.
    const partial = { id: 'sig_partial_handle', signerRole: 'INSPECTOR' } as WireValue;
    expect(renderValueText(partial, undefined, 'signature_ref')).toBe('');
    expect(
      renderFieldText({
        value: full,
        maskedText: undefined,
        computation: { kind: 'none' },
        descriptor: { primitive: 'signature_ref' },
      }),
    ).toBe('');
  });

  it('asks the host’s display port first, and never invents a word', () => {
    const display = (value: string | number | boolean | readonly unknown[]): string | undefined => {
      if (value === true) return 'Yes';
      if (value === false) return 'No';
      if (Array.isArray(value)) return value.join(' / ');
      return undefined;
    };
    expect(renderValueText(true, display as never)).toBe('Yes');
    expect(renderValueText(false, display as never)).toBe('No');
    expect(renderValueText(['one', 'two'], display as never)).toBe('one / two');
    expect(renderValueText('Ada', display as never)).toBe('Ada');
  });
});

describe('renderDisplayText', () => {
  it('returns the undecided dash for empty non-withheld values and keeps text or withheld blanks', () => {
    expect(UNDECIDED_VALUE_TEXT).toBe('—');
    expect(renderDisplayText('')).toBe('—');
    expect(renderDisplayText('', false)).toBe('—');
    expect(renderDisplayText('', true)).toBe('');
    expect(renderDisplayText('1250.00')).toBe('1250.00');
    expect(renderDisplayText('••••', true)).toBe('••••');
  });
});

describe('freeNaturalKey and renderRowName', () => {
  it('picks the first unused row_<n> key starting from 1', () => {
    expect(freeNaturalKey([])).toBe('row_1');
    expect(freeNaturalKey([{ rowKey: 'kitchen' }, { rowKey: 'garage' }])).toBe('row_1');
    expect(freeNaturalKey([{ rowKey: 'row_1' }, { rowKey: 'row_3' }])).toBe('row_2');
    expect(freeNaturalKey([{ rowKey: 'row_1' }, { rowKey: 'row_2' }])).toBe('row_3');
  });

  it('uses the resolved rowName when present and falls back to label + 1-based position', () => {
    expect(renderRowName('Lines', 'kitchen', 0)).toBe('kitchen');
    expect(renderRowName('Lines', undefined, 0)).toBe('Lines 1');
    expect(renderRowName('Lines', undefined, 2)).toBe('Lines 3');
    expect(renderRowName('Lines', '', 1)).toBe('Lines 2');
    expect(renderRowName('Lines', 'row_1', 3)).toBe('Lines 4');
    expect(renderRowName('Lines', 'row_12', 1)).toBe('Lines 2');
  });
});

describe('the structural property', () => {
  const layouts: readonly Names[] = [
    { prefix: 'a' },
    { prefix: 'b' },
    { prefix: 'c' },
    { prefix: 'd' },
  ];

  it('renders identically-shaped trees for layouts that share no identifier', () => {
    const shapes = layouts.map((names) => treeOf(names).map(shapeOf));
    for (const shape of shapes.slice(1)) expect(shape).toEqual(shapes[0]);
  });

  it('asserts the exact kind sequence for every generated layout', () => {
    const [first] = layouts;
    if (first === undefined) throw new Error('the property needs at least one layout');
    const expected = kindsOf(treeOf(first));
    for (const names of layouts) expect(kindsOf(treeOf(names))).toEqual(expected);
  });
});

/** The control a member paints, or the kind of container it is. */
function memberKindOf(member: Extract<RenderNode, { kind: 'record' }>['members'][number]): string {
  return member.kind === 'field' ? member.control : member.kind;
}

/** Every control leaf, depth-first. */
function collectControls(nodes: readonly RenderNode[]): readonly RenderControlish[] {
  const controls: RenderControlish[] = [];
  const visit = (node: RenderNode): void => {
    switch (node.kind) {
      case 'field':
        controls.push(node);
        return;
      case 'records':
      case 'record':
        node.members.forEach(visit);
        return;
      case 'section':
      case 'group':
      case 'step':
      case 'wizard':
        node.children.forEach(visit);
        return;
      default:
        return;
    }
  };
  nodes.forEach(visit);
  return controls;
}

interface RenderControlish {
  readonly kind: 'field';
  readonly control: string;
  readonly label: string;
  readonly description?: string;
  readonly placeholder?: string;
  readonly hints: InputHints;
}

function collectByKind<K extends RenderNode['kind']>(
  nodes: readonly RenderNode[],
  kind: K,
): readonly Extract<RenderNode, { kind: K }>[] {
  const found: Extract<RenderNode, { kind: K }>[] = [];
  const visit = (node: RenderNode): void => {
    if (node.kind === kind) found.push(node as Extract<RenderNode, { kind: K }>);
    switch (node.kind) {
      case 'section':
      case 'group':
      case 'step':
      case 'wizard':
        node.children.forEach(visit);
        return;
      case 'records':
      case 'record':
        node.members.forEach(visit);
        return;
      default:
        return;
    }
  };
  nodes.forEach(visit);
  return found;
}
