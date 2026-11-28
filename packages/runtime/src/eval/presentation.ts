import { assertNever } from '../model/errors.js';
import type { LayoutNode, LayoutReadout, LayoutTone } from '../model/layout.js';
import type { ExprNode, WireValue } from '../model/types.js';
import type { EvaluationEnv, EvaluationInput } from '../model/access.js';
import type { CompiledSchema } from '../model/schema.js';
import type { PresentationReads } from './presentation-reads.js';
import { Evaluation, assertTierPairing } from './rule/runner.js';
import { assertArtifactReceipt } from './receipt.js';

/**
 * The presentation-only channel, `spec/semantics/model-v1.md` `MODEL-3.1.11`.
 *
 * A layout is chrome: its `visibleWhen`, message `params` and summary-card `readouts` read the
 * record to decide what to show, and none of that may reach the evaluation report. So the
 * channel owns a dedicated evaluation and asks it for the presentation projection: the reads
 * are made through the same access-safe and visibility-safe reader a rule uses, and the
 * evaluation's diagnostics, provenance and considered refs are discarded with it.
 *
 * Visibility fails open. A `visibleWhen` hides only when it decides `FAIL`; `UNKNOWN`,
 * `DEFERRED` and an evaluation error leave the chrome visible, because hiding is never how an
 * undetermined presentation condition is allowed to answer. `hideWhenEmpty` counts a field's
 * presence, not its readability: a `write_only` or `masked` field is present, and only
 * `hidden` access or a `visible` rule that decided `FAIL` makes a container empty.
 *
 * One view is produced per layout node, carrying the message keys the caller resolves with
 * `resolveSchemaLocale` and `formatMessage`, the evaluated parameters and readouts, and the
 * derived `visible`/`empty` flags. The wizard cursor is the host's: step views carry their
 * visibility, never a selected step.
 */

/** One readout's label and the value the channel could decide for it. */
export interface LayoutReadoutView {
  readonly labelKey: string;
  /** Absent when the expression was undetermined, absent or refused; never a plaintext leak. */
  readonly value?: WireValue;
}

interface LayoutNodeViewBase {
  readonly nodeId: string;
  /** Ancestor visibility and this node's own chrome predicate, folded into one answer. */
  readonly visible: boolean;
  readonly sectionId?: string;
}

export interface LayoutSectionView extends LayoutNodeViewBase {
  readonly kind: 'section';
  readonly titleKey: string;
  readonly descriptionKey?: string;
  readonly columns: number;
  readonly collapsible: boolean;
  /** The author's expanded state, absent when they stated none; the renderer chooses then. */
  readonly defaultExpanded?: boolean;
  readonly hideWhenEmpty: boolean;
  /** Whether this container places no visible field leaf. */
  readonly empty: boolean;
  readonly children: readonly LayoutNodeView[];
}

export interface LayoutGroupView extends LayoutNodeViewBase {
  readonly kind: 'group';
  readonly titleKey?: string;
  readonly descriptionKey?: string;
  readonly columns: number;
  readonly collapsible: boolean;
  /** The author's expanded state, absent when they stated none; the renderer chooses then. */
  readonly defaultExpanded?: boolean;
  readonly hideWhenEmpty: boolean;
  readonly empty: boolean;
  readonly children: readonly LayoutNodeView[];
}

export interface LayoutWizardView extends LayoutNodeViewBase {
  readonly kind: 'wizard';
  readonly children: readonly LayoutStepView[];
}

export interface LayoutStepView extends LayoutNodeViewBase {
  readonly kind: 'step';
  readonly stepId: string;
  readonly titleKey: string;
  readonly descriptionKey?: string;
  readonly gateId?: string;
  readonly columns: number;
  readonly hideWhenEmpty: boolean;
  readonly empty: boolean;
  readonly children: readonly LayoutNodeView[];
}

export interface LayoutFieldView extends LayoutNodeViewBase {
  readonly kind: 'field';
  readonly fieldId: string;
  readonly colSpan: number;
}

export interface LayoutHeadingView extends LayoutNodeViewBase {
  readonly kind: 'heading';
  readonly titleKey: string;
  readonly textKey?: string;
}

export interface LayoutCalloutView extends LayoutNodeViewBase {
  readonly kind: 'callout';
  readonly tone: LayoutTone;
  readonly titleKey?: string;
  readonly textKey: string;
  readonly params?: Readonly<Record<string, WireValue>>;
}

export interface LayoutDividerView extends LayoutNodeViewBase {
  readonly kind: 'divider';
}

export interface LayoutSopBlockView extends LayoutNodeViewBase {
  readonly kind: 'sop_block';
  readonly titleKey: string;
  readonly textKey?: string;
  readonly params?: Readonly<Record<string, WireValue>>;
}

export interface LayoutSummaryCardView extends LayoutNodeViewBase {
  readonly kind: 'summary_card';
  readonly titleKey: string;
  readonly textKey?: string;
  readonly params?: Readonly<Record<string, WireValue>>;
  readonly readouts?: readonly LayoutReadoutView[];
  readonly fields?: readonly string[];
}

/** One node of the presentation view, tagged by the same closed kinds as the artifact. */
export type LayoutNodeView =
  | LayoutSectionView
  | LayoutGroupView
  | LayoutWizardView
  | LayoutStepView
  | LayoutFieldView
  | LayoutHeadingView
  | LayoutCalloutView
  | LayoutDividerView
  | LayoutSopBlockView
  | LayoutSummaryCardView;

/** Whether a field leaf is present for `hideWhenEmpty`: masked and write-only count. */
function fieldPresent(reads: PresentationReads, fieldId: string): boolean {
  return !reads.fieldHidden(fieldId) && reads.fieldVisible(fieldId);
}

/**
 * Every node's presence, bottom-up. Presence is a fact about the subtree alone, so a container
 * that collapses for emptiness is still counted by its own parent exactly as its fields are.
 */
function presenceOf(
  node: LayoutNode,
  reads: PresentationReads,
  memo: Map<LayoutNode, boolean>,
): boolean {
  const cached = memo.get(node);
  if (cached !== undefined) return cached;
  const present = ((): boolean => {
    switch (node.kind) {
      case 'field':
        return fieldPresent(reads, node.fieldId);
      case 'section':
        // A section its own predicate hides is off-screen, so a parent that collapses for
        // emptiness counts it exactly as a hidden field: not present. The condition is a
        // decided `FAIL` only; an undecided predicate leaves the section visible.
        return (
          ownVisible(node, reads) && node.children.some((child) => presenceOf(child, reads, memo))
        );
      case 'group':
      case 'step':
      case 'wizard':
        return node.children.some((child) => presenceOf(child, reads, memo));
      case 'heading':
      case 'callout':
      case 'divider':
      case 'sop_block':
      case 'summary_card':
        return false;
      default:
        return assertNever(node);
    }
  })();
  memo.set(node, present);
  return present;
}

/** The decided arguments of one chrome node's message, or `undefined` when none decided. */
function paramsOf(
  reads: PresentationReads,
  params: Readonly<Record<string, ExprNode>> | undefined,
): Readonly<Record<string, WireValue>> | undefined {
  if (params === undefined) return undefined;
  const decided: Record<string, WireValue> = {};
  for (const [name, node] of Object.entries(params)) {
    const value = reads.valueOf(node);
    if (value !== undefined) decided[name] = value;
  }
  return Object.keys(decided).length === 0 ? undefined : decided;
}

/** One summary card's readouts, each with the value the channel could decide. */
function readoutsOf(
  reads: PresentationReads,
  readouts: readonly LayoutReadout[] | undefined,
): readonly LayoutReadoutView[] | undefined {
  if (readouts === undefined) return undefined;
  return readouts.map((readout) => {
    const value = reads.valueOf(readout.value);
    return value === undefined
      ? { labelKey: readout.labelKey }
      : { labelKey: readout.labelKey, value };
  });
}

/** The chrome predicate's answer: only a decided `FAIL` hides. */
function ownVisible(node: LayoutNode, reads: PresentationReads): boolean {
  if (
    node.kind !== 'section' &&
    node.kind !== 'step' &&
    node.kind !== 'callout' &&
    node.kind !== 'sop_block' &&
    node.kind !== 'summary_card'
  ) {
    return true;
  }
  const visibleWhen = node.visibleWhen;
  return visibleWhen === undefined || reads.outcomeOf(visibleWhen) !== 'FAIL';
}

interface Built {
  readonly view: LayoutNodeView;
  readonly present: boolean;
}

/**
 * One node's view. `ancestorVisible` is folded into `visible`, so a renderer skips a hidden
 * subtree without re-deriving why it is hidden.
 */
function buildNode(
  node: LayoutNode,
  reads: PresentationReads,
  nodeId: string,
  ancestorVisible: boolean,
  memo: Map<LayoutNode, boolean>,
): Built {
  const present = presenceOf(node, reads, memo);
  const sectionId = 'sectionId' in node ? node.sectionId : undefined;
  const withSectionId = sectionId === undefined ? {} : { sectionId };
  const own = ownVisible(node, reads);
  const containerVisible = ancestorVisible && own;
  const childrenOf = (nodes: readonly LayoutNode[], visible: boolean): readonly LayoutNodeView[] =>
    nodes.map(
      (child, index) =>
        buildNode(child, reads, `${nodeId}.children[${String(index)}]`, visible, memo).view,
    );

  switch (node.kind) {
    case 'section': {
      const collapsed = (node.hideWhenEmpty ?? false) && !present;
      const visible = containerVisible && !collapsed;
      return {
        present,
        view: {
          kind: 'section',
          nodeId,
          visible,
          ...withSectionId,
          titleKey: node.titleKey,
          ...(node.descriptionKey === undefined ? {} : { descriptionKey: node.descriptionKey }),
          columns: node.columns,
          collapsible: node.collapsible ?? false,
          ...(node.defaultExpanded === undefined ? {} : { defaultExpanded: node.defaultExpanded }),
          hideWhenEmpty: node.hideWhenEmpty ?? false,
          empty: !present,
          children: childrenOf(node.children, visible),
        },
      };
    }
    case 'group': {
      const collapsed = (node.hideWhenEmpty ?? false) && !present;
      const visible = containerVisible && !collapsed;
      return {
        present,
        view: {
          kind: 'group',
          nodeId,
          visible,
          ...(node.titleKey === undefined ? {} : { titleKey: node.titleKey }),
          ...(node.descriptionKey === undefined ? {} : { descriptionKey: node.descriptionKey }),
          columns: node.columns,
          collapsible: node.collapsible ?? false,
          ...(node.defaultExpanded === undefined ? {} : { defaultExpanded: node.defaultExpanded }),
          hideWhenEmpty: node.hideWhenEmpty ?? false,
          empty: !present,
          children: childrenOf(node.children, visible),
        },
      };
    }
    case 'wizard': {
      const children = childrenOf(node.children, containerVisible).filter(
        (child): child is LayoutStepView => child.kind === 'step',
      );
      return {
        present,
        view: { kind: 'wizard', nodeId, visible: containerVisible, children },
      };
    }
    case 'step': {
      const collapsed = (node.hideWhenEmpty ?? false) && !present;
      const visible = containerVisible && !collapsed;
      return {
        present,
        view: {
          kind: 'step',
          nodeId,
          visible,
          ...withSectionId,
          stepId: node.stepId,
          titleKey: node.titleKey,
          ...(node.descriptionKey === undefined ? {} : { descriptionKey: node.descriptionKey }),
          ...(node.gateId === undefined ? {} : { gateId: node.gateId }),
          columns: node.columns,
          hideWhenEmpty: node.hideWhenEmpty ?? false,
          empty: !present,
          children: childrenOf(node.children, visible),
        },
      };
    }
    case 'field':
      return {
        present,
        view: {
          kind: 'field',
          nodeId,
          visible: containerVisible && present,
          ...withSectionId,
          fieldId: node.fieldId,
          colSpan: node.colSpan,
        },
      };
    case 'heading':
      return {
        present,
        view: {
          kind: 'heading',
          nodeId,
          visible: containerVisible,
          titleKey: node.titleKey,
          ...(node.textKey === undefined ? {} : { textKey: node.textKey }),
        },
      };
    case 'callout': {
      const params = paramsOf(reads, node.params);
      return {
        present,
        view: {
          kind: 'callout',
          nodeId,
          visible: containerVisible,
          tone: node.tone,
          ...(node.titleKey === undefined ? {} : { titleKey: node.titleKey }),
          textKey: node.textKey,
          ...(params === undefined ? {} : { params }),
        },
      };
    }
    case 'divider':
      return { present, view: { kind: 'divider', nodeId, visible: containerVisible } };
    case 'sop_block': {
      const params = paramsOf(reads, node.params);
      return {
        present,
        view: {
          kind: 'sop_block',
          nodeId,
          visible: containerVisible,
          ...withSectionId,
          titleKey: node.titleKey,
          ...(node.textKey === undefined ? {} : { textKey: node.textKey }),
          ...(params === undefined ? {} : { params }),
        },
      };
    }
    case 'summary_card': {
      const params = paramsOf(reads, node.params);
      const readouts = readoutsOf(reads, node.readouts);
      return {
        present,
        view: {
          kind: 'summary_card',
          nodeId,
          visible: containerVisible,
          ...withSectionId,
          titleKey: node.titleKey,
          ...(node.textKey === undefined ? {} : { textKey: node.textKey }),
          ...(params === undefined ? {} : { params }),
          ...(readouts === undefined ? {} : { readouts }),
          ...(node.fields === undefined ? {} : { fields: node.fields }),
        },
      };
    }
    default:
      return assertNever(node);
  }
}

/**
 * The layout view for one record: presentation only, carrying no report.
 *
 * The evaluation this builds is the channel's own, so a chrome predicate that reads a stored
 * `write_only` or a `masked` value resolves `UNKNOWN` without delivering it and no read appears
 * in any caller's `report.access`, `report.lookups` or `report.diagnostics`.
 */
export function evaluatePresentation(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
): readonly LayoutNodeView[] {
  assertArtifactReceipt(compiled);
  // A form with no layout has no presentation to evaluate: building an `Evaluation` here would
  // run every computed writer per keystroke to map an empty array. The tier pairing is still
  // refused, because it is the artifact's contract rather than a fact of the layout.
  assertTierPairing(compiled, env);
  const nodes = compiled.layout ?? [];
  if (nodes.length === 0) return [];
  const reads = new Evaluation(compiled, input, env).presentation();
  const memo = new Map<LayoutNode, boolean>();
  return nodes.map(
    (node, index) => buildNode(node, reads, `layout[${String(index)}]`, true, memo).view,
  );
}
