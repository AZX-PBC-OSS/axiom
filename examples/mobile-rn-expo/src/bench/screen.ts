import { renderLayout } from '@azx-pbc/axiom-react';
import type { RenderNode } from '@azx-pbc/axiom-react';
import { evaluatePresentation } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema, LayoutNode, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * The scale screen: 500 fields, a 20-row record and a 30,000-item list, counted.
 *
 * Nothing here times anything. The claim a benchmark can make without a stopwatch is a shape:
 * how many controls a 30,000-item record costs the screen, and how many render passes it takes.
 * The answer this screen asserts is that the renderer walks the layout — 500 controls, 20 row
 * groups, one list — and never the list's 30,000 items. The host harness beside it
 * (`examples/mobile-rn-expo/bench/harness.ts`, run via `pnpm --dir examples/mobile-rn-expo run bench`)
 * records the timings and peak RSS for this screen; those are observations, not gates.
 */
export interface ScreenMetrics {
  /** Declared fields at the top level, record members and the list field included. */
  readonly fields: number;
  readonly recordRows: number;
  readonly recordMembers: number;
  readonly listItems: number;
  readonly layoutNodes: number;
  /** Render nodes the tree holds, the error summary excluded because none is announced. */
  readonly renderedNodes: number;
  /** Control leaves: one per scalar field, one per row member, one for the list. */
  readonly controls: number;
  /**
   * How many times the layout was walked.
   *
   * This module measures the Node-side walk — document, presentation channel, render tree. The
   * *mounted* counts (painted controls and rows, read from the page) are observed where a screen
   * is mounted: `native/bench-mount.test.tsx`.
   */
  readonly treeWalks: number;
}

export const SCALAR_FIELDS = 500;
export const ROW_COUNT = 20;
export const LIST_ITEMS = 30_000;
export const SECTION_FIELDS = 100;
/** The column count every scale-screen section states. */
export const SCREEN_COLUMNS = 3;

function fieldIdOf(index: number): string {
  return `f_${String(index).padStart(3, '0')}`;
}

function scalarFields(): readonly CompiledField[] {
  return Array.from({ length: SCALAR_FIELDS }, (_unused, index) => ({
    fieldId: fieldIdOf(index),
    primitive: 'decimal' as const,
    control: 'decimal' as const,
  }));
}

const RECORD_FIELD: CompiledField = {
  fieldId: 'f_measures',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_measure_label' },
  labelKey: 'layout.measures',
  fields: [
    { fieldId: 'f_measure_label', primitive: 'string', control: 'text' },
    { fieldId: 'f_measure_value', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_measure_deviation', primitive: 'decimal', control: 'decimal' },
  ],
};

const LIST_FIELD: CompiledField = {
  fieldId: 'f_codes',
  primitive: 'array',
  control: 'tags',
  items: { primitive: 'string' },
  rowKey: { mode: 'assigned' },
  labelKey: 'layout.codes',
};

/** The scale document: 500 scalars in five sections, one record array, one long list. */
export function screenArtifact(): CompiledSchema {
  const fields: readonly CompiledField[] = [...scalarFields(), RECORD_FIELD, LIST_FIELD];
  const sections: LayoutNode[] = Array.from(
    { length: SCALAR_FIELDS / SECTION_FIELDS },
    (_unused, section) => ({
      kind: 'section',
      titleKey: `layout.section.${String(section)}`,
      columns: SCREEN_COLUMNS,
      children: Array.from({ length: SECTION_FIELDS }, (_unusedField, offset) => ({
        kind: 'field' as const,
        fieldId: fieldIdOf(section * SECTION_FIELDS + offset),
        colSpan: 1,
      })),
    }),
  );
  return {
    schemaId: 'bench_screen',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    layout: [
      ...sections,
      {
        kind: 'section',
        titleKey: 'layout.evidence',
        columns: 2,
        children: [
          { kind: 'field', fieldId: RECORD_FIELD.fieldId, colSpan: 1 },
          { kind: 'field', fieldId: LIST_FIELD.fieldId, colSpan: 1 },
        ],
      },
    ],
    messages: {},
  };
}

/** The record the screen renders: filled scalars, 20 measure rows and 30,000 codes. */
export function screenValues(): Readonly<Record<string, WireValue>> {
  const values: Record<string, WireValue> = {};
  for (let index = 0; index < SCALAR_FIELDS; index += 1) values[fieldIdOf(index)] = '1.5';
  values[RECORD_FIELD.fieldId] = Array.from({ length: ROW_COUNT }, (_unused, index) => ({
    f_measure_label: `m_${String(index)}`,
    f_measure_value: String(index % 9),
    f_measure_deviation: '0',
  }));
  values[LIST_FIELD.fieldId] = Array.from(
    { length: LIST_ITEMS },
    (_unused, index) => `c_${String(index)}`,
  );
  return values;
}

/** Every node of the tree, with a record container's members counted as controls. */
function countTree(nodes: readonly RenderNode[]): {
  readonly nodes: number;
  readonly controls: number;
} {
  let nodeCount = 0;
  let controls = 0;
  const visit = (node: RenderNode): void => {
    nodeCount += 1;
    switch (node.kind) {
      case 'field':
        controls += 1;
        return;
      case 'record':
        controls += node.members.length;
        return;
      case 'records':
        controls += node.members.length;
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
  return { nodes: nodeCount, controls };
}

/** Renders the scale screen once and returns the counts it produced. */
export function runBenchScreen(): ScreenMetrics {
  const compiled = screenArtifact();
  const values = screenValues();
  let treeWalks = 0;
  const walk = (): readonly RenderNode[] => {
    treeWalks += 1;
    const views = evaluatePresentation(compiled, { values }, { tier: 'client' });
    return renderLayout({ layout: views, fields: compiled.fields, translate: (key) => key });
  };
  const tree = walk();
  const counted = countTree(tree);
  return {
    fields: compiled.fields.length,
    recordRows: ROW_COUNT,
    recordMembers: RECORD_FIELD.fields?.length ?? 0,
    listItems: LIST_ITEMS,
    layoutNodes: (compiled.layout ?? []).length,
    renderedNodes: counted.nodes,
    controls: counted.controls,
    treeWalks,
  };
}
