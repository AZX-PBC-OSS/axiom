import type { LayoutShapeReason, SchemaDiagnostic } from '../schema/diagnostic.js';
import type { LayoutKind } from './grammar.js';
import {
  admitsChild,
  admitsChildren,
  foreignMembers,
  isLayoutKind,
  isLayoutTone,
} from './grammar.js';
import type { RawLayoutNode } from './read.js';

/**
 * C11 and every structural check over the layout grammar, `spec/semantics/model-v1.md`
 * section 3.
 *
 * The metaschema closes each node's shape; this walk states what JSON Schema cannot: which
 * kind may hold which, that an interactive field is placed once and a step id is unique, that a
 * `colSpan` fits its parent, that a wizard is declared once at the top level, that a gate reference
 * and a section anchor resolve, and that `visibleWhen` reaches only a section, chrome or an
 * instruction-only step (C11). A section is admitted because its fields stay data: the value and
 * its submission policy are unchanged, and only the painted page and the readiness fold treat a
 * hidden section's fields as off-screen.
 *
 * It is exported because the authoring store needs the same verdict before a document is
 * compiled; the compiler calls it too, so there is one authority. Every refusal is a
 * `LAYOUT_STRUCTURE` diagnostic — never a throw — so one compile names every structural
 * reason instead of the first.
 */

/** What the layout walk needs from the document around it. */
export interface LayoutShapeContext {
  /** Every declared `fieldId`, at any nesting level. */
  readonly fieldIds: ReadonlySet<string>;
  /** Every `annotations.sectionId` a declared field states. */
  readonly sectionIds: ReadonlySet<string>;
  /** Every declared gate rule's `ruleId`, so a `step.gateId` can resolve. */
  readonly gateIds: ReadonlySet<string>;
}

/** The kinds a node may anchor a review section on. */
const ANCHOR_KINDS: readonly LayoutKind[] = ['section', 'step', 'sop_block', 'summary_card'];

/** The kinds C11 admits a `visibleWhen` on unconditionally. */
const CHROME_KINDS: readonly LayoutKind[] = ['section', 'callout', 'sop_block', 'summary_card'];

function containmentDetail(parent: LayoutKind | undefined, child: LayoutKind): string {
  if (child === 'step') return 'a step is only a direct child of a wizard';
  if (parent === 'wizard') return `a wizard holds only steps; move this \`${child}\` into a step`;
  if (child === 'wizard') {
    return parent === undefined
      ? 'a schema declares at most one wizard'
      : `a wizard is declared at the top level, not inside a \`${parent}\`; move it out`;
  }
  return `a \`${parent ?? 'top-level layout'}\` does not admit a \`${child}\` child`;
}

/** Whether any descendant of this node places an interactive field. */
function hasFieldDescendant(node: RawLayoutNode): boolean {
  return node.children.some((child) => child.kind === 'field' || hasFieldDescendant(child));
}

/** The C11 refusal a `visibleWhen` on this node earns, or `undefined` when it is permitted. */
function visibleWhenRefusal(node: RawLayoutNode, kind: LayoutKind): string | undefined {
  if (CHROME_KINDS.includes(kind)) return undefined;
  if (kind !== 'step') {
    return `\`visibleWhen\` is permitted only on a section, callout, sop_block, summary_card or an instruction-only step; a \`${kind}\` cannot be hidden conditionally — move the fields into a section and hide that section, or remove \`visibleWhen\` and hide each field with a \`visible\` rule`;
  }
  if (node.gateId !== undefined) {
    return '`visibleWhen` is forbidden on a step carrying a `gateId`; a presentation condition must never hide a gate-bearing step — remove the `gateId`, or remove `visibleWhen` and let the gate decide whether the step is open';
  }
  if (hasFieldDescendant(node)) {
    return '`visibleWhen` is forbidden on a step that places an interactive field because a presentation condition must never hide an interactive field; move the fields into a section and hide that section, or remove `visibleWhen` and hide each field with a `visible` rule';
  }
  return undefined;
}

/**
 * Every structural refusal in one layout tree, in declaration order. The result is empty for
 * a legal layout, and containing one entry per defect otherwise.
 */
export function layoutShapeErrors(
  layout: readonly RawLayoutNode[],
  context: LayoutShapeContext,
): readonly SchemaDiagnostic[] {
  const diagnostics: SchemaDiagnostic[] = [];
  const placedFields = new Map<string, string>();
  const stepIds = new Map<string, string>();
  const anchors = new Map<string, string>();
  let wizardPath: string | undefined;

  const refuse = (
    path: string,
    reason: LayoutShapeReason,
    detail: string,
    repairStated = false,
  ): void => {
    diagnostics.push({
      code: 'LAYOUT_STRUCTURE',
      path,
      detail,
      layoutReason: reason,
      ...(repairStated ? { repairStated: true } : {}),
    });
  };

  const visit = (
    node: RawLayoutNode,
    parent: LayoutKind | undefined,
    parentColumns: number,
  ): void => {
    if (!isLayoutKind(node.kind)) {
      refuse(
        node.path,
        'unknown_kind',
        `\`${node.kind}\` is not a layout kind; the grammar admits section, group, wizard, step, field, heading, callout, divider, sop_block and summary_card`,
      );
      return;
    }
    const kind = node.kind;
    if (!admitsChild(parent, kind))
      refuse(node.path, 'containment', containmentDetail(parent, kind));

    if (kind === 'wizard') {
      if (wizardPath === undefined) wizardPath = node.path;
      else {
        refuse(
          node.path,
          'containment',
          `a schema declares at most one wizard; the first is at ${wizardPath}`,
        );
      }
    }

    // `visibleWhen` placement is C11's alone: reporting it here as a foreign member as well
    // would state one defect twice and make the count of C11 refusals depend on the kind table.
    for (const member of foreignMembers(
      kind,
      node.members.filter((member) => member !== 'visibleWhen'),
    )) {
      refuse(node.path, 'foreign_member', `a \`${kind}\` does not admit \`${member}\``);
    }

    if (kind === 'callout' && node.tone !== undefined && !isLayoutTone(node.tone)) {
      refuse(
        node.path,
        'tone',
        `\`${node.tone}\` is not a callout tone; the vocabulary is info, warning, danger and success`,
      );
    }

    if (kind === 'step' && node.stepId !== undefined) {
      const first = stepIds.get(node.stepId);
      if (first === undefined) stepIds.set(node.stepId, node.path);
      else {
        refuse(
          `${node.path}.stepId`,
          'duplicate_step',
          `stepId \`${node.stepId}\` is declared more than once (first at ${first}); a layout node id is unique across the document`,
        );
      }
    }

    if (kind === 'field') {
      const fieldId = node.fieldId;
      if (fieldId === undefined) {
        refuse(node.path, 'field_missing', 'a field node names the field it places in `fieldId`');
      } else {
        if (!context.fieldIds.has(fieldId)) {
          refuse(
            node.path,
            'field_missing',
            `field \`${fieldId}\` is not declared by this document; a field leaf places a declared field`,
          );
        }
        const first = placedFields.get(fieldId);
        if (first === undefined) placedFields.set(fieldId, node.path);
        else {
          refuse(
            node.path,
            'duplicate_field',
            `field \`${fieldId}\` is placed more than once (first at ${first}); an interactive field has one placement`,
          );
        }
      }
      const colSpan = node.colSpan ?? 1;
      if (colSpan > parentColumns) {
        refuse(
          node.path,
          'columns',
          `colSpan ${String(colSpan)} exceeds the ${String(parentColumns)} column${parentColumns === 1 ? '' : 's'} its parent lays out; a field spans at most its parent's \`columns\` (the top level is 1 column)`,
        );
      }
    }

    if (node.sectionId !== undefined && ANCHOR_KINDS.includes(kind)) {
      const anchorPath = `${node.path}.sectionId`;
      if (!context.sectionIds.has(node.sectionId)) {
        refuse(
          anchorPath,
          'section_anchor',
          `sectionId "${node.sectionId}" names no field annotation section; declare that section on a field or remove the layout anchor.`,
        );
      }
      // Only a `section` node's anchor is unique: a summary card and an SOP block may both
      // belong to the same review section, which is what makes several chrome nodes share it.
      if (kind === 'section') {
        const first = anchors.get(node.sectionId);
        if (first === undefined) anchors.set(node.sectionId, node.path);
        else {
          refuse(
            anchorPath,
            'section_anchor',
            `sectionId "${node.sectionId}" is already anchored at ${first}; an anchor is unique across layout \`section\` nodes`,
          );
        }
      }
    }

    if (kind === 'step' && node.gateId !== undefined && !context.gateIds.has(node.gateId)) {
      refuse(
        node.path,
        'gate_reference',
        `gateId \`${node.gateId}\` names no declared gate rule; declare that gate or remove the step's \`gateId\``,
      );
    }

    if (kind === 'summary_card') {
      for (const fieldId of node.fields) {
        if (context.fieldIds.has(fieldId)) continue;
        refuse(
          node.path,
          'summary_field',
          `summary card field \`${fieldId}\` is not declared by this document; a summary card lists declared fields read-only`,
        );
      }
    }

    if (node.visibleWhen !== undefined) {
      const refusal = visibleWhenRefusal(node, kind);
      if (refusal !== undefined) refuse(`${node.path}.visibleWhen`, 'c11', refusal, true);
    }

    const columns =
      kind === 'section' || kind === 'group' || kind === 'step' ? (node.columns ?? 1) : 1;
    if (admitsChildren(kind)) {
      for (const child of node.children) visit(child, kind, columns);
    }
  };

  for (const node of layout) visit(node, undefined, 1);
  return diagnostics;
}
