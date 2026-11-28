import type { Primitive } from '@azx-pbc/axiom-runtime';
import type { ComparisonValidationOperator, RuleField, ValidationOperator } from './types.js';

/** How many operands an operator's editor shows. */
type OperatorArity = 'none' | 'one' | 'two' | 'list' | 'pattern';

/** One operator's label and the editor shape it needs. */
export interface ValidationOperatorDefinition {
  readonly id: ValidationOperator;
  /** The owner's own phrase; a host may override every label through the editor's `labels`. */
  readonly label: string;
  readonly arity: OperatorArity;
}

/**
 * The validation operators, in the order a person reads them.
 *
 * The ids are the vocabulary the rules vocabulary and the inspector share; the labels are the
 * package's English defaults and every one is overridable. `satisfies` makes a missing or extra
 * operator a compile error rather than a silent hole in the editor.
 */
const VALIDATION_OPERATOR_DEFINITIONS: readonly ValidationOperatorDefinition[] = [
  { id: 'is_empty', label: 'is empty', arity: 'none' },
  { id: 'is_not_empty', label: 'is not empty', arity: 'none' },
  { id: 'equals', label: 'equals', arity: 'one' },
  { id: 'not_equals', label: 'does not equal', arity: 'one' },
  { id: 'greater_than', label: 'greater than', arity: 'one' },
  { id: 'less_than', label: 'less than', arity: 'one' },
  { id: 'greater_or_equal', label: 'greater than or equal', arity: 'one' },
  { id: 'less_or_equal', label: 'less than or equal', arity: 'one' },
  { id: 'contains', label: 'contains', arity: 'one' },
  { id: 'starts_with', label: 'starts with', arity: 'one' },
  { id: 'ends_with', label: 'ends with', arity: 'one' },
  { id: 'one_of', label: 'is one of', arity: 'list' },
  { id: 'not_one_of', label: 'is not one of', arity: 'list' },
  { id: 'between', label: 'between', arity: 'two' },
  { id: 'matches_pattern', label: 'matches pattern', arity: 'pattern' },
] as const satisfies readonly ValidationOperatorDefinition[];

/** The operator ids in reading order. */
const VALIDATION_OPERATOR_IDS: readonly ValidationOperator[] = VALIDATION_OPERATOR_DEFINITIONS.map(
  (definition) => definition.id,
);

const DEFINITIONS_BY_ID: ReadonlyMap<ValidationOperator, ValidationOperatorDefinition> = new Map(
  VALIDATION_OPERATOR_DEFINITIONS.map((definition) => [definition.id, definition]),
);

/** The definition for one operator. */
export function validationOperatorDefinition(
  operator: ValidationOperator,
): ValidationOperatorDefinition {
  const definition = DEFINITIONS_BY_ID.get(operator);
  if (definition === undefined) {
    // The union is closed and the map is built from it, so this is a broken invariant rather than
    // an author's mistake.
    throw new Error(`no definition for validation operator ${operator}`);
  }
  return definition;
}

/** The comparison operator one validation operator emits, or `undefined` for a call-shaped one. */
export function comparisonOperatorOf(
  operator: ComparisonValidationOperator,
): '==' | '!=' | '<' | '<=' | '>' | '>=' {
  switch (operator) {
    case 'equals':
      return '==';
    case 'not_equals':
      return '!=';
    case 'greater_than':
      return '>';
    case 'less_than':
      return '<';
    case 'greater_or_equal':
      return '>=';
    case 'less_or_equal':
      return '<=';
  }
}

const ORDERABLE: ReadonlySet<Primitive> = new Set([
  'string',
  'integer',
  'decimal',
  'money',
  'date',
  'instant',
]);

const EQUATABLE: ReadonlySet<Primitive> = new Set([
  'string',
  'boolean',
  'integer',
  'decimal',
  'money',
  'date',
  'instant',
]);

/** Whether an operator is offered for a field's primitive. */
export function operatorApplies(operator: ValidationOperator, primitive: Primitive): boolean {
  switch (operator) {
    case 'is_empty':
    case 'is_not_empty':
      // Presence is the one operator every declaration carries: `empty()` and `present()` are
      // typed over any operand, so the primitive registry cannot withhold them.
      return true;
    case 'equals':
    case 'not_equals':
      return EQUATABLE.has(primitive);
    case 'greater_than':
    case 'less_than':
    case 'greater_or_equal':
    case 'less_or_equal':
    case 'between':
      return ORDERABLE.has(primitive);
    case 'contains':
    case 'starts_with':
    case 'ends_with':
    case 'matches_pattern':
      return primitive === 'string';
    case 'one_of':
    case 'not_one_of':
      return EQUATABLE.has(primitive);
  }
}

/** The operators the editor offers for one field, in reading order. */
export function operatorsForField(field: RuleField | undefined): readonly ValidationOperator[] {
  if (field === undefined) return VALIDATION_OPERATOR_IDS;
  return VALIDATION_OPERATOR_IDS.filter((operator) => operatorApplies(operator, field.primitive));
}

/** The first operator a field may use, and the one a field change falls back to. */
export function defaultOperatorFor(field: RuleField | undefined): ValidationOperator {
  const [first] = operatorsForField(field);
  return first ?? 'equals';
}

/** Whether a field can stand in as the right-hand operand of an operator over `primitive`. */
export function operandFieldCompatible(
  operator: ValidationOperator,
  primitive: Primitive,
  candidate: RuleField,
): boolean {
  switch (operator) {
    case 'one_of':
    case 'not_one_of':
      // A list operand may name a field only when that field carries a list of the same domain.
      return (
        candidate.primitive === 'array' &&
        candidate.itemPrimitive !== undefined &&
        EQUATABLE.has(primitive) &&
        candidate.itemPrimitive === primitive
      );
    case 'is_empty':
    case 'is_not_empty':
    case 'matches_pattern':
      return false;
    default:
      return candidate.primitive === primitive;
  }
}
