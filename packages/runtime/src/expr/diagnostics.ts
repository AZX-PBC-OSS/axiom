import { AxiomError } from '../model/errors.js';
import type { DiagnosticCode, Severity } from '../model/types.js';

/**
 * The single source of truth for every diagnostic code the language defines.
 *
 * A code carries its stage, its default severity and the message key a report uses,
 * plus the cause, a minimal example and the fix that the generated catalogue needs.
 * Nothing else in the runtime invents a code or a message key.
 */
export interface DiagnosticDoc {
  readonly code: DiagnosticCode;
  readonly stage: 'compile' | 'runtime';
  readonly severity: Severity;
  readonly messageKey: string;
  readonly cause: string;
  readonly example: string;
  readonly fix: string;
}

/** Every code with the documentation the generated catalogue renders, keyed by code. */
const DIAGNOSTIC_RECORDS: Record<DiagnosticCode, Omit<DiagnosticDoc, 'code'>> = {
  UNDETERMINED: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.undetermined',
    cause: 'A gate item or gate rule could not be decided on this device.',
    example: 'a gate item reading a required local measurement that is missing',
    fix: 'Record the missing reading, or move the item to the server tier if it is a server check.',
  },
  ENGINE_ERROR: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.engine_error',
    cause:
      'The engine stopped before it could decide the rule. It hit an operation it cannot perform, a result outside its budget, a stored value outside its declaration, or a construct this build does not implement.',
    example: '`+` on two money values whose currencies differ',
    fix: 'Correct the inputs or the expression; the report names the path the engine refused.',
  },
  STALE_DATA: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.stale_data',
    cause:
      'A lookup table version the artifact requires is missing, or its effective range does not cover the record date.',
    example: 'a data-bound price table resolved with no as-of date',
    fix: 'Install the required table version on the device or supply the record date the table covers.',
  },
  ACCESS_DENIED: {
    stage: 'runtime',
    severity: 'warn',
    messageKey: 'runtime.access_denied',
    cause:
      'An expression read a value it may not see: a stored write-only value, or a masked or hidden value the overlay does not list in `allowMaskedRead`.',
    example: 'a rule reading a stored `write_only` field that was not written in this session',
    fix: 'Read a field the overlay grants, or evaluate the rule on the server where the value is readable.',
  },
  DEFERRED_SERVER_CHECK: {
    stage: 'runtime',
    severity: 'info',
    messageKey: 'runtime.deferred_server_check',
    cause:
      'A server-tier rule was evaluated on the client and its result is deferred to the server.',
    example: 'a server-tier history rule in a device artifact',
    fix: 'Take no client action; the server enforces the rule when it receives the submission.',
  },
  REQUIRED_UNKNOWN: {
    stage: 'runtime',
    severity: 'warn',
    messageKey: 'runtime.required_unknown',
    cause:
      'A required rule could not read the input it requires, so the requirement is not satisfied and the device cannot say whether it should be.',
    example: 'a required rule reading a masked field',
    fix: 'Grant the read, or enforce the requirement on the server; do not treat the field as optional.',
  },
  ROW_IDENTITY: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.row_identity',
    cause:
      'A rule that answers per row met an array whose rows it cannot name: two rows share one key, a row states none, or the array has no reconciled identity.',
    example: 'two rows of a natural-key array both state `f_key: "a"`',
    fix: 'Give each row a unique key, or supply the assigned-row manifest the session owns; never match rows by position.',
  },
  SIGNATURE_COVER_EXCLUDED: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.signature_cover_excluded',
    cause:
      'The submission leaves out a value that a signature covers while still exporting the signature, so the export would carry a digest over data it does not carry.',
    example: 'a signature covering a field a `visible` rule hides under `onHide: "exclude"`',
    fix: 'Keep the covered value in the projection (`onHide: "preserve"`), withhold the signature too, or re-sign the values that travel.',
  },
  LATE_BOUND_TYPE_MISMATCH: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.late_bound_type_mismatch',
    cause:
      'A host supplied a value that contradicts the domain the artifact declares for the slot it is read into, such as a number for a `string` context root, text in a `decimal` dataset column, or an option code the field does not declare.',
    example: 'a context root declared `string` supplied the number `42`',
    fix: 'Fix the host input so the value has the declared domain, or change the declaration to admit it. This is a host bug, not a form error: the host should log it rather than ask the respondent to correct the form.',
  },
  EXPR_PARSE_ERROR: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.expr_parse_error',
    cause: 'The expression source is not valid Expr v1 syntax.',
    example: '`x in ys in zs`',
    fix: 'Fix the syntax; the compiler names the token and the intended operator where one is close.',
  },
  TYPE_MISMATCH: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.type_mismatch',
    cause: 'An operator received an operand outside its declared type.',
    example: '`not "text"`',
    fix: 'Compare or convert the operand first so the operator sees the type its signature declares.',
  },
  UNKNOWN_IDENTIFIER: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.unknown_identifier',
    cause: 'An identifier, operator name or rule reference is not declared.',
    example: '`sum1(xs)`',
    fix: 'Use a declared name; the compiler offers the closest declared name within a bounded distance.',
  },
  MONEY_ARITHMETIC: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.money_arithmetic',
    cause:
      'Unary `-` has no money form. A money is added and subtracted with `+` and `-`; a `*` with two money operands is a `TYPE_MISMATCH`, and a number beside one money operand scales it.',
    example: '`-f_total` where `f_total` is money',
    fix: 'Add and subtract money with `+` and `-`, scale it with a unit-less number, or convert with `money_minor` and `money_from_minor`.',
  },
  PATTERN_UNSUPPORTED: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.pattern_unsupported',
    cause:
      'A pattern uses a construct outside the bounded ASCII subset (`ascii_match`), uses exponential backtracking or disallowed flags in `matches`, or calls `matches` when `allowRegex: false`.',
    example: 'a lookahead in `ascii_match`, or calling `matches` when `allowRegex: false`',
    fix: 'Rewrite the pattern inside the supported subset (backreferences, lookaround and nested quantifiers are refused), or enable `allowRegex` or replace `matches` with `ascii_match` or literal string built-ins.',
  },
  COST_BUDGET_EXCEEDED: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.cost_budget_exceeded',
    cause:
      'An expression exceeds the compile-time token, node or nesting budget, or evaluation crosses the runtime `evaluationBudget` or 10,000-element comprehension cap.',
    example:
      'more than 4,000 tokens at compile time, or a comprehension exceeding `evaluationBudget` or 10,000 produced elements at runtime',
    fix: 'Split the expression into named intermediate rules so each stays inside the compile budget, or reduce list sizes and comprehension fan-out to stay within `evaluationBudget` and the 10,000-element cap.',
  },
  CYCLE_DETECTED: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.cycle_detected',
    cause: 'A computed field depends on itself, directly or transitively.',
    example: 'a computed field whose expression reads that same field',
    fix: 'Break the cycle by computing the value once and reading the computed field instead.',
  },
  DUPLICATE_WRITER: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.duplicate_writer',
    cause: 'Two rules write one field.',
    example: 'two `compute` rules targeting the same `fieldId`',
    fix: 'Keep one writer and fold the other computation into it.',
  },
  TABLE_NOT_DECLARED: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.table_not_declared',
    cause: 'An expression names a dataset the schema does not declare.',
    example: '`in_set(t_missing, code)`',
    fix: 'Declare the table in the schema, or correct the table id.',
  },
  RULE_REFERENCE: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.rule_reference',
    cause:
      '`rule_ok`, `no_blocking`, `rule_ok_in`, `no_blocking_in` or `required_in` reads the gate fold, the pass or block outcome of other rules, outside the `gate` rule that supplies it.',
    example: 'a `validate` rule whose expression is `rule_ok("r_total")`',
    fix: 'Move the check into a gate item, or remove the fold from the expression that has no gate.',
  },
  DEPRECATED_BUILTIN: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.deprecated_builtin',
    cause:
      'The expression calls a built-in that is deprecated within Expr v1. The document still compiles and the runtime still answers the call.',
    example: '`member(f_record, "f_name")`',
    fix: 'Write the source form the deprecation names, such as `f_record.f_name` or `lookup(t, [k]).col`.',
  },
  UNDECIDED_AGGREGATE: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.undecided_aggregate',
    cause:
      'An aggregate folds a list that may be empty, so the expression decides nothing when the list has no entries. The document still compiles and the runtime still evaluates the call.',
    example: '`min(f_rows)` on an array that declares no `minItems`',
    fix: 'Declare `minItems: 1` on the array when a form with no rows is impossible; a numeric total that should start at zero is `sum`.',
  },
  REQUIRED_ON_ARRAY: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.required_on_array',
    cause:
      'A field declares `required: true` on an `array` and no `minItems` of at least one, so the requirement admits an empty list: `required` asks whether a value is present, and `[]` is a value. The document still compiles and the runtime still evaluates it.',
    example: '`required: true` on a photos array that states no `minItems`',
    fix: 'Declare `minItems: 1` on the array when at least one entry is required; a count outside the declared range is a decided, blocking fact.',
  },
  INVALID_CONSTANT_EXPRESSION: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.invalid_constant_expression',
    cause:
      'An expression over literals can never produce a value: an integer result, including a `ceil` or `floor` of a decimal, leaves -(2^53 - 1)..(2^53 - 1); a divisor is the literal zero; a `between` range puts its low bound above its high bound.',
    example: '`9007199254740991 + 1`, `f_count // 0` or `between(f_age, 65, 18)`',
    fix: 'Correct the literal operands or bounds so the expression can produce a value: keep an integer result, including a `ceil` or `floor` of a decimal literal, inside -(2^53 - 1)..(2^53 - 1), divide by a non-zero value, and write `between(x, low, high)` with `low <= high`.',
  },
  CONSTANT_COMPARISON: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.constant_comparison',
    cause:
      'A comparison is always true or always false from the declared range of its operand, or a `matches` tests a literal empty pattern, so the expression decides one way on every record. The document still compiles and the runtime still evaluates it.',
    example: '`len(f_name) < 0`, `year(f_date) > 9999` or `matches(f_name, "")`',
    fix: 'Remove the comparison or compare against a bound the operand can reach; an empty pattern matches every string, so write the pattern the check meant or drop it.',
  },
  UNSATISFIABLE_CONDITION: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.unsatisfiable_condition',
    cause:
      'A conjunction or disjunction over one field has literal bounds that cannot both hold, or a rule or gate item has a condition that is a literal `false` or an empty range, so it can never fire. The document still compiles and the runtime still evaluates it.',
    example:
      '`f_count > 5 and f_count < 3`, a `validate` rule with `expr: false`, or a gate item with `expr: false`',
    fix: 'Correct the bounds so the condition can hold, or remove the rule or gate item; a condition that never fires states nothing about the record.',
  },
  REDUNDANT_CONDITION: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.redundant_condition',
    cause:
      'A disjunction repeats one of its own branches, so the repeated branch states nothing the first one did not. The document still compiles and the runtime still evaluates it.',
    example: '`f_status == "OPEN" or f_status == "OPEN"`',
    fix: 'Remove the repeated branch, or change it to the alternative the author meant; a disjunction of identical conditions is just that condition.',
  },
  REQUIRED_NEVER_VISIBLE: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.required_never_visible',
    cause:
      'A field is required but its `visibleWhen` can never hold, so the requirement is addressed to a control the form never shows. The document still compiles and the runtime still evaluates it.',
    example: 'a required field whose `visibleWhen` is `false`, or whose bounds cannot both hold',
    fix: 'Correct the visibility condition so the field can be shown while it is required, or remove the requirement if the field is genuinely never shown.',
  },
};

export const DIAGNOSTICS: readonly DiagnosticDoc[] = Object.entries(DIAGNOSTIC_RECORDS).map(
  ([code, doc]) => ({ code: code as DiagnosticCode, ...doc }),
);

const BY_CODE: ReadonlyMap<DiagnosticCode, DiagnosticDoc> = new Map(
  DIAGNOSTICS.map((doc) => [doc.code, doc]),
);

/** The catalogue entry for a code. A code without a documented cause is a defect. */
export function diagnosticDoc(code: DiagnosticCode): DiagnosticDoc {
  const doc = BY_CODE.get(code);
  if (doc === undefined) {
    throw new AxiomError('ENGINE_ERROR', `no diagnostic catalogue entry for ${code}`);
  }
  return doc;
}
