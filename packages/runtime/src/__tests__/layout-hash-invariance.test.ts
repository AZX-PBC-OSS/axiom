import { describe, expect, it } from 'vitest';
import {
  artifactBehaviour,
  canonicalizeRestricted,
  evaluate,
  evaluatePresentation,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  LayoutNode,
  LayoutNodeView,
} from '@azx-pbc/axiom-runtime';

/**
 * Layout is presentation only, `spec/semantics/model-v1.md` `MODEL-3.1.11` and
 * `RULES-5.1.2`.
 *
 * A layout edit that adds no expression and no field reference must leave `behaviorHash` and
 * `reportHash` byte-identical. The positive controls in this file are what make the negative
 * meaningful: a rule edit moves `behaviorHash`, and a rule that reads a new field moves
 * `reportHash`, so a suite that never compiled the layout at all could not pass both.
 */

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_amount',
    primitive: 'decimal',
    control: 'decimal',
    annotations: { sectionId: 'sec_first' },
  },
  {
    fieldId: 'f_flag',
    primitive: 'boolean',
    control: 'checkbox',
    annotations: { sectionId: 'sec_second' },
  },
];

function path(fieldId: string): ExprNode {
  return { kind: 'path', path: fieldId };
}

function validate(expr: ExprNode): CompiledRule {
  return {
    ruleId: 'r_amount',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_amount',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.amount',
    expr,
  };
}

const GREATER_THAN_ZERO: ExprNode = {
  kind: 'compare',
  op: '>',
  args: [path('f_amount'), { kind: 'literal', domain: 'decimal', value: '0' }],
};

const AT_LEAST_ZERO: ExprNode = {
  kind: 'compare',
  op: '>=',
  args: [path('f_amount'), { kind: 'literal', domain: 'decimal', value: '0' }],
};

const GREATER_THAN_ZERO_AND_FLAG: ExprNode = {
  kind: 'and',
  args: [GREATER_THAN_ZERO, path('f_flag')],
};

const FIELD: LayoutNode = { kind: 'field', fieldId: 'f_amount', colSpan: 1 };

const BASE_LAYOUT: readonly LayoutNode[] = [
  {
    kind: 'section',
    titleKey: 'layout.section',
    columns: 1,
    children: [{ kind: 'group', titleKey: 'layout.group', columns: 1, children: [FIELD] }],
  },
];

/** Two sections in declaration order, and the same two swapped. */
const ORDERED_LAYOUT: readonly LayoutNode[] = [
  { kind: 'section', titleKey: 'layout.first', columns: 1, children: [FIELD] },
  {
    kind: 'section',
    titleKey: 'layout.second',
    columns: 1,
    children: [{ kind: 'field', fieldId: 'f_flag', colSpan: 1 }],
  },
];

const REORDERED_LAYOUT: readonly LayoutNode[] = [...ORDERED_LAYOUT].reverse();

/** The ordered sections, each anchored to the review section it presents (`MODEL-3.1.2`). */
const ANCHORED_LAYOUT: readonly LayoutNode[] = [
  {
    kind: 'section',
    sectionId: 'sec_first',
    titleKey: 'layout.first',
    columns: 1,
    children: [FIELD],
  },
  {
    kind: 'section',
    sectionId: 'sec_second',
    titleKey: 'layout.second',
    columns: 1,
    children: [{ kind: 'field', fieldId: 'f_flag', colSpan: 1 }],
  },
];

const EDITED_LAYOUT: readonly LayoutNode[] = [
  {
    kind: 'section',
    titleKey: 'layout.section',
    columns: 2,
    collapsible: true,
    children: [
      { kind: 'group', titleKey: 'layout.group', columns: 2, children: [FIELD] },
      { kind: 'callout', tone: 'info', textKey: 'layout.hint' },
    ],
  },
];

function compiled(layout: readonly LayoutNode[], rule: CompiledRule): CompiledSchema {
  return {
    schemaId: 'hash_invariance',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    layout,
    rules: [rule],
  };
}

const INPUT = { values: { f_amount: '12.5', f_flag: true } };

function hashes(schema: CompiledSchema): {
  readonly behavior: string;
  readonly report: string;
  readonly access: string;
} {
  const report = evaluate(schema, INPUT, {});
  return {
    behavior: artifactBehaviour(schema).behaviorHash,
    report: report.reportHash,
    access: canonicalizeRestricted(report.access),
  };
}

/** The top-level sections' titles and placed fields, in the order the view walks them. */
function viewOrder(layout: readonly LayoutNodeView[]): readonly string[] {
  return layout.flatMap((node) => {
    if (node.kind !== 'section') return [];
    const placed = node.children.flatMap((child) =>
      child.kind === 'field' ? [child.fieldId] : [],
    );
    return [`${node.sectionId ?? '-'}/${node.titleKey}:${placed.join(',')}`];
  });
}

describe('layout invariance', () => {
  it('a layout-only edit leaves behaviorHash and reportHash byte-identical', () => {
    const before = compiled(BASE_LAYOUT, validate(GREATER_THAN_ZERO));
    const after = compiled(EDITED_LAYOUT, validate(GREATER_THAN_ZERO));

    // The edit is real: the artifact carries the new node and the view walks it.
    expect(canonicalizeRestricted(before.layout)).not.toBe(canonicalizeRestricted(after.layout));
    expect(evaluatePresentation(after, INPUT).map((node) => node.kind)).toEqual(['section']);
    expect(canonicalizeRestricted(evaluatePresentation(after, INPUT))).toContain('callout');
    expect(hashes(after)).toEqual(hashes(before));
  });

  it('a reordered layout and a changed anchor leave access and both hashes byte-identical', () => {
    // `MODEL-3.1.2` and amendment 3: an anchor is a presentation anchor, so changing every one
    // of them — and moving the sections themselves — moves neither access nor a hash.
    const ordered = compiled(ORDERED_LAYOUT, validate(GREATER_THAN_ZERO));
    const reordered = compiled(REORDERED_LAYOUT, validate(GREATER_THAN_ZERO));
    const anchored = compiled(ANCHORED_LAYOUT, validate(GREATER_THAN_ZERO));

    // Each edit is real: the artifact differs and the view follows the new order and anchors.
    expect(canonicalizeRestricted(reordered.layout)).not.toBe(
      canonicalizeRestricted(ordered.layout),
    );
    expect(viewOrder(evaluatePresentation(reordered, INPUT))).toEqual([
      '-/layout.second:f_flag',
      '-/layout.first:f_amount',
    ]);
    expect(viewOrder(evaluatePresentation(anchored, INPUT))).toEqual([
      'sec_first/layout.first:f_amount',
      'sec_second/layout.second:f_flag',
    ]);

    expect(hashes(reordered)).toEqual(hashes(ordered));
    expect(hashes(anchored)).toEqual(hashes(ordered));
  });

  it('a rule edit moves behaviorHash', () => {
    const before = hashes(compiled(BASE_LAYOUT, validate(GREATER_THAN_ZERO)));
    const after = hashes(compiled(BASE_LAYOUT, validate(AT_LEAST_ZERO)));
    expect(after.behavior).not.toBe(before.behavior);
  });

  it('a new field reference in a rule moves reportHash', () => {
    const before = hashes(compiled(BASE_LAYOUT, validate(GREATER_THAN_ZERO)));
    const after = hashes(compiled(BASE_LAYOUT, validate(GREATER_THAN_ZERO_AND_FLAG)));
    expect(after.report).not.toBe(before.report);
  });
});
