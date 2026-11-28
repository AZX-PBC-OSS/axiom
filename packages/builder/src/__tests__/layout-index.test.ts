import { compile } from '@azx-pbc/axiom-compiler';
import { layoutIndex, serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { describe, expect, it } from 'vitest';

/**
 * The public layout index.
 *
 * An editor needs the layout's structure as types: the kinds, the child-index path each command
 * takes, the wizard and its steps, and the column count that bounds each placement. The projection
 * is one walk of the compiler's own reader, so the document below is a legal one — it compiles —
 * and every path below is the path a layout command accepts.
 */

/** A legal document whose layout nests a group inside a step inside a wizard, plus chrome. */
function nestedDocument(): AuthoringDocument {
  return {
    schemaId: 'layout_index',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' },
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal', labelKey: 'field.f_total' },
      { fieldId: 'f_extra', primitive: 'string', control: 'text', labelKey: 'field.f_extra' },
    ],
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 's_one',
            titleKey: 'step.s_one',
            columns: 2,
            children: [
              {
                kind: 'group',
                columns: 4,
                children: [
                  { kind: 'field', fieldId: 'f_total' },
                  {
                    kind: 'group',
                    columns: 2,
                    children: [{ kind: 'field', fieldId: 'f_note', colSpan: 2 }],
                  },
                ],
              },
              { kind: 'heading', titleKey: 'heading.note' },
            ],
          },
        ],
      },
      {
        kind: 'group',
        columns: 3,
        children: [{ kind: 'field', fieldId: 'f_extra' }],
      },
      { kind: 'callout', textKey: 'callout.note', tone: 'warning' },
    ],
    messages: {
      'field.f_note': { en: 'Note' },
      'field.f_total': { en: 'Total' },
      'field.f_extra': { en: 'Extra' },
      'step.s_one': { en: 'Step one' },
      'heading.note': { en: 'Note' },
      'callout.note': { en: 'Read this' },
    },
    locales: ['en'],
    defaultLocale: 'en',
  };
}

/** One node as `[fieldId or path, …]`, in the order the index reports it. */
function paths(index: ReturnType<typeof layoutIndex>): readonly string[] {
  return index.nodes.map((node) => node.path.join('.'));
}

describe('the layout index', () => {
  it('is a projection of a document the compile admits', () => {
    const document = nestedDocument();
    const compiled = compile(serializeDocument(document));

    expect(compiled.ok ? [] : compiled.diagnostics).toEqual([]);
    expect(layoutIndex(document).nodes.length).toBeGreaterThan(0);
  });

  it('addresses every node by the child-index path a layout command takes', () => {
    const index = layoutIndex(nestedDocument());

    expect(paths(index)).toEqual([
      '0',
      '0.0',
      '0.0.0',
      '0.0.0.0',
      '0.0.0.1',
      '0.0.0.1.0',
      '0.0.1',
      '1',
      '1.0',
      '2',
    ]);
    expect(index.wizard?.path).toEqual([0]);
    expect(index.nodeAt([0, 0, 0, 1])?.kind).toBe('group');
    expect(index.nodeAt([0, 0, 0, 1, 0])?.fieldId).toBe('f_note');
    expect(index.nodeAt([9])).toBeUndefined();
  });

  it('states each node’s depth, parent and the columns that bound its span', () => {
    const index = layoutIndex(nestedDocument());
    const nested = index.nodeAt([0, 0, 0, 1, 0]);
    if (nested === undefined) throw new Error('the fixture places the nested field');

    expect(nested).toMatchObject({
      kind: 'field',
      depth: 4,
      index: 0,
      parent: [0, 0, 0, 1],
      columns: 1,
      parentColumns: 2,
      colSpan: 2,
    });
    // The group that holds it declares two columns; the group above it declares four, and the
    // step two. Each child is bounded by its *direct* container, which is the compiler's rule.
    expect(index.nodeAt([0, 0, 0, 1])?.parentColumns).toBe(4);
    expect(index.nodeAt([0, 0, 0])?.parentColumns).toBe(2);
    expect(index.root[0]?.parent).toBeUndefined();
    expect(index.root[0]?.parentColumns).toBe(1);
    expect(index.root[0]?.columns).toBe(1);
  });

  it('lists the groups and the placements an editor addresses', () => {
    const index = layoutIndex(nestedDocument());

    expect(index.groups.map((group) => [group.path, group.columns, group.parentColumns])).toEqual([
      [[0, 0, 0], 4, 2],
      [[0, 0, 0, 1], 2, 4],
      [[1], 3, 1],
    ]);
    expect(
      index.placements.map((placement) => [
        placement.fieldId,
        placement.path,
        placement.colSpan,
        placement.parentColumns,
      ]),
    ).toEqual([
      ['f_total', [0, 0, 0, 0], 1, 4],
      ['f_note', [0, 0, 0, 1, 0], 2, 2],
      ['f_extra', [1, 0], 1, 3],
    ]);
    expect(index.placementOf('f_note')?.path).toEqual([0, 0, 0, 1, 0]);
    expect(index.placementOf('f_note')?.node.kind).toBe('field');
    expect(index.placementOf('f_absent')).toBeUndefined();
  });

  it('states the presentation members an editor reads without a cast', () => {
    const index = layoutIndex(nestedDocument());

    expect(index.nodeAt([2])).toMatchObject({
      kind: 'callout',
      tone: 'warning',
      textKey: 'callout.note',
      titleKey: undefined,
    });
    expect(index.nodeAt([0, 0])).toMatchObject({ kind: 'step', stepId: 's_one', columns: 2 });
  });

  it('names a spelling the grammar does not admit instead of dropping the node', () => {
    const index = layoutIndex({
      schemaId: 'unknown_node',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      layout: [{ kind: 'banner' }, { kind: 'field', fieldId: 'f_note' }],
      messages: {},
    });

    expect(index.nodes.map((node) => [node.kind, node.path])).toEqual([
      ['unknown', [0]],
      ['field', [1]],
    ]);
    expect(index.placements.map((placement) => placement.fieldId)).toEqual(['f_note']);
  });
});
