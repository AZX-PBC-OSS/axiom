import type { ExprNode } from './types.js';

/**
 * The closed layout grammar, `spec/semantics/model-v1.md` section 3.
 *
 * Layout is presentation only: it never appears in `values`, never takes part in evaluation
 * and never affects `behaviorHash` or `reportHash`. The compiler is its only producer and
 * the checks that keep it away from data (C11) run there, so a node an artifact carries is
 * one it has already admitted.
 *
 * The nodes are a discriminated union tagged by `kind`, so a renderer that walks the tree
 * exhausts the grammar at typecheck time. `visibleWhen`, `params` and `readouts` carry
 * compiled expressions; they are evaluated only in the runtime's presentation-only channel.
 */

/** The emphasis a callout states, `MODEL-3.1.1`. */
export type LayoutTone = 'info' | 'warning' | 'danger' | 'success';

/** One read-only value a summary card shows beside its label. */
export interface LayoutReadout {
  /** The message key naming the readout, resolved through the artifact's catalogue. */
  readonly labelKey: string;
  /** The compiled expression the presentation channel evaluates for the value. */
  readonly value: ExprNode;
}

/**
 * A top-level or nested section. It places a review step's content and may be collapsed;
 * it never gates access (`annotations.sectionId` owns access, `ACCESS-2.1.4`).
 *
 * A `visibleWhen` decides whether the section is painted. It is presentation-only, so the
 * condition never changes a value or its submission policy; but a hidden section's fields are
 * not on the screen, so the derived readiness ignores their blockers exactly as it ignores a
 * hidden field's.
 */
export interface LayoutSection {
  readonly kind: 'section';
  readonly sectionId?: string;
  readonly titleKey: string;
  readonly descriptionKey?: string;
  /** The column count the section lays its children out in, `1..4`. */
  readonly columns: number;
  readonly collapsible?: boolean;
  readonly defaultExpanded?: boolean;
  readonly hideWhenEmpty?: boolean;
  readonly visibleWhen?: ExprNode;
  /** A section holds chrome and fields, never a `wizard` or a `step`. */
  readonly children: readonly LayoutNode[];
}

/** A titled field grouping inside a section or a step, with the same column contract. */
export interface LayoutGroup {
  readonly kind: 'group';
  readonly titleKey?: string;
  readonly descriptionKey?: string;
  readonly columns: number;
  readonly collapsible?: boolean;
  readonly defaultExpanded?: boolean;
  readonly hideWhenEmpty?: boolean;
  readonly children: readonly LayoutNode[];
}

/** A branching flow. At most one is declared, at the top level, and it holds only steps. */
export interface LayoutWizard {
  readonly kind: 'wizard';
  readonly children: readonly LayoutStep[];
}

/**
 * One page of a wizard. A step that carries a `gateId` or places an interactive field is data,
 * so C11 forbids a `visibleWhen` on it; only an instruction-only step is chrome the author may
 * hide conditionally.
 */
export interface LayoutStep {
  readonly kind: 'step';
  readonly stepId: string;
  readonly titleKey: string;
  readonly descriptionKey?: string;
  readonly sectionId?: string;
  /** The gate rule this step is judged by, when one applies. */
  readonly gateId?: string;
  readonly hideWhenEmpty?: boolean;
  readonly columns: number;
  readonly visibleWhen?: ExprNode;
  readonly children: readonly LayoutNode[];
}

/** One interactive field's placement. A field appears at most once across the layout. */
export interface LayoutField {
  readonly kind: 'field';
  readonly fieldId: string;
  /** How many of its parent's columns the field spans, `1..parent.columns`. */
  readonly colSpan: number;
}

/** A decorative title. A heading is a leaf and names no section anchor. */
export interface LayoutHeading {
  readonly kind: 'heading';
  readonly titleKey: string;
  readonly textKey?: string;
}

/** Presentation-only emphasis with an optional title and a body message. */
export interface LayoutCallout {
  readonly kind: 'callout';
  readonly tone: LayoutTone;
  readonly titleKey?: string;
  readonly textKey: string;
  readonly params?: Readonly<Record<string, ExprNode>>;
  readonly visibleWhen?: ExprNode;
}

/** A horizontal rule. */
export interface LayoutDivider {
  readonly kind: 'divider';
}

/** Standard operating procedure text rendered as chrome. */
export interface LayoutSopBlock {
  readonly kind: 'sop_block';
  readonly sectionId?: string;
  readonly titleKey: string;
  readonly textKey?: string;
  readonly params?: Readonly<Record<string, ExprNode>>;
  readonly visibleWhen?: ExprNode;
}

/** A read-only summary of placed fields and computed readouts. */
export interface LayoutSummaryCard {
  readonly kind: 'summary_card';
  readonly sectionId?: string;
  readonly titleKey: string;
  readonly textKey?: string;
  readonly params?: Readonly<Record<string, ExprNode>>;
  readonly readouts?: readonly LayoutReadout[];
  /** The declared fields the card lists read-only; it places no control. */
  readonly fields?: readonly string[];
  readonly visibleWhen?: ExprNode;
}

/** One node of the closed ten-kind layout grammar, `MODEL-3.1.1`. */
export type LayoutNode =
  | LayoutSection
  | LayoutGroup
  | LayoutWizard
  | LayoutStep
  | LayoutField
  | LayoutHeading
  | LayoutCallout
  | LayoutDivider
  | LayoutSopBlock
  | LayoutSummaryCard;
