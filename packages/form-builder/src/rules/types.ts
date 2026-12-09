import type { ExprDiagnostic } from '@azx-pbc/axiom-compiler';
import type {
  ExprNode,
  ItemPrimitive,
  Primitive,
  ScalarPrimitive,
  TableBinding,
  TableKind,
} from '@azx-pbc/axiom-runtime';
import type { ReferableField } from '../reference/types.js';

/** One member of a table or record field, as an expression addresses it. */
interface RuleColumn {
  /** The member id inside the row, such as `f_line_total`. */
  readonly fieldId: string;
  readonly label: string;
  readonly primitive: Primitive;
  readonly currency?: string | undefined;
  readonly scale?: number | undefined;
}

/** One field the rule editor offers, with the label and grouping a host has already resolved. */
export interface RuleField extends ReferableField {
  readonly primitive: Primitive;
  /** A money field's currency and scale, which its literals must match. */
  readonly currency?: string | undefined;
  readonly scale?: number | undefined;
  /** A scalar or attachment array's element domain. */
  readonly itemPrimitive?: ItemPrimitive | undefined;
  /** A record or table field's members. */
  readonly columns?: readonly RuleColumn[] | undefined;
  /** The declared option codes, when the field closes its own domain. */
  readonly optionCodes?: readonly string[] | undefined;
  /** Whether the field is retired and cannot acquire new rules. */
  readonly deprecated?: boolean | undefined;
}

/** One declared table column, with its role in the table's key or output. */
export interface RuleTableColumn {
  readonly columnId: string;
  readonly label: string;
  readonly primitive: ScalarPrimitive;
  readonly role: 'key' | 'output';
}

/** A table a rule may name, with the label the author reads. */
export interface RuleTable {
  readonly tableId: string;
  readonly label: string;
  readonly kind: TableKind;
  readonly binding: TableBinding;
  readonly hitPolicy?: 'UNIQUE' | 'FIRST' | 'COLLECT' | undefined;
  readonly columns?: readonly RuleTableColumn[] | undefined;
}

/** A section the rule editor can target and use as a grouping. */
export interface RuleSection {
  readonly sectionId: string;
  readonly label: string;
  readonly fieldIds: readonly string[];
}

/**
 * Everything an expression editor needs to know about the draft.
 *
 * It is a view, not a store: the host maps its authoring document into these descriptors, and the
 * same descriptors build the declarations the compiler checks against. `pathPrefix` is for a
 * condition over a repeating row, where a field is read as `r.f_qty` rather than `f_qty`.
 */
export interface RuleContext {
  readonly fields: readonly RuleField[];
  readonly tables?: readonly RuleTable[] | undefined;
  readonly sections?: readonly RuleSection[] | undefined;
  /** The binder a row condition reads through, such as `r`; absent for a record-level path. */
  readonly pathPrefix?: string | undefined;
}

/** The badge a rule list shows for one evaluated rule. */
export type RuleStatus = 'pass' | 'fail' | 'not-answered';

/** A validation rule's verdict severity. */
export type RuleSeverity = 'block' | 'warn' | 'info';

/** The eight rule kinds the wire contract declares. */
export type RuleKind =
  | 'validate'
  | 'visible'
  | 'required'
  | 'enabled'
  | 'compute'
  | 'defaultCompute'
  | 'gate'
  | 'screen';

/** A rule's scope, as the schema spells it. */
export type RuleScope = 'field' | 'record' | 'array' | 'item';

/** A gate item as the rule list reads it. */
interface ReadableGateItem {
  readonly itemId: string;
  readonly expr: string;
  readonly messageKey: string;
}

/** A gate's own payload. */
interface ReadableGate {
  readonly items: readonly ReadableGateItem[];
  readonly hard: boolean;
  readonly activeWhen?: string | undefined;
}

/**
 * A rule as the list and sentence derivation read it.
 *
 * `expr` is Expr v1 source, the spelling the authoring document holds. Extra members a host's rule
 * carries are ignored rather than rejected, so a document's own rule type can be passed as-is.
 */
export interface ReadableRule {
  readonly ruleId: string;
  readonly kind: RuleKind;
  readonly scope: RuleScope;
  readonly expr: string;
  readonly fieldId?: string | undefined;
  readonly fieldIds?: readonly string[] | undefined;
  readonly messageKey?: string | undefined;
  readonly severity?: RuleSeverity | undefined;
  readonly gate?: ReadableGate | undefined;
}

/** Why a draft could not produce the expression the author asked for. */
export type ExpressionProblem =
  | { readonly code: 'missing-field'; readonly fieldId: string }
  | { readonly code: 'missing-table'; readonly tableId: string }
  | { readonly code: 'missing-operand' }
  | { readonly code: 'empty-list' }
  | {
      readonly code: 'invalid-literal';
      readonly fieldId: string;
      readonly text: string;
      readonly detail: string;
    }
  | { readonly code: 'unsupported-primitive'; readonly primitive: Primitive }
  | { readonly code: 'unprintable'; readonly detail: string };

/** A built expression, or the reason no source could be emitted. */
export type ExpressionBuild =
  | { readonly ok: true; readonly node: ExprNode; readonly source: string }
  | { readonly ok: false; readonly problem: ExpressionProblem };

/** The compiler's verdict on an expression's source. */
export type CompileCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly diagnostics: readonly ExprDiagnostic[] };

/** One value an operator may compare against. */
export type ValueOperand =
  | { readonly kind: 'value'; readonly text: string }
  | { readonly kind: 'field'; readonly fieldId: string };

/** The right-hand side of a text operator; the same two shapes a comparison accepts. */
type TextOperand = ValueOperand;

/** The right-hand side of `one_of` / `not_one_of`. */
export type ListOperand =
  | { readonly kind: 'list'; readonly items: readonly string[] }
  | { readonly kind: 'field'; readonly fieldId: string }
  | { readonly kind: 'table'; readonly tableId: string };

/** The operators that compare one typed value. */
export type ComparisonValidationOperator =
  | 'equals'
  | 'not_equals'
  | 'greater_than'
  | 'less_than'
  | 'greater_or_equal'
  | 'less_or_equal';

/** The operators that match text. */
export type TextValidationOperator = 'contains' | 'starts_with' | 'ends_with';

/** Every validation operator the owner named. */
export type ValidationOperator =
  | 'is_empty'
  | 'is_not_empty'
  | ComparisonValidationOperator
  | TextValidationOperator
  | 'one_of'
  | 'not_one_of'
  | 'between'
  | 'matches_pattern';

/**
 * One authored validation, discriminated by the operator so each operand shape is exact.
 *
 * The operands are drafts, not source: a value is the text the author typed until it is parsed
 * against the field's primitive, and a field operand names the declared id the picker inserted.
 */
export type ValidationDraft =
  | { readonly fieldId: string; readonly operator: 'is_empty' | 'is_not_empty' }
  | {
      readonly fieldId: string;
      readonly operator: ComparisonValidationOperator;
      readonly operand: ValueOperand;
    }
  | {
      readonly fieldId: string;
      readonly operator: TextValidationOperator;
      readonly operand: TextOperand;
    }
  | {
      readonly fieldId: string;
      readonly operator: 'one_of' | 'not_one_of';
      readonly operand: ListOperand;
    }
  | {
      readonly fieldId: string;
      readonly operator: 'between';
      readonly lower: ValueOperand;
      readonly upper: ValueOperand;
    }
  | {
      readonly fieldId: string;
      readonly operator: 'matches_pattern';
      readonly pattern: string;
    };

/** A condition is a validation predicate, optionally composed with `and`, `or` and `not`. */
export type ConditionDraft =
  | { readonly kind: 'predicate'; readonly predicate: ValidationDraft }
  | { readonly kind: 'and'; readonly operands: readonly [ConditionDraft, ConditionDraft] }
  | { readonly kind: 'or'; readonly operands: readonly [ConditionDraft, ConditionDraft] }
  | { readonly kind: 'not'; readonly operand: ConditionDraft };
