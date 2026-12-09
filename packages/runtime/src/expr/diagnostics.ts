import { AxiomError } from '../model/errors.js';
import type { DiagnosticCode, Severity } from '../model/types.js';

/**
 * Single source of truth for every Expr v1 diagnostic code.
 *
 * Each entry defines its stage, default severity, message key, cause, minimal example, and fix
 * for the generated diagnostics catalog.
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

/** Diagnostic documentation keyed by code for catalog generation. */
const DIAGNOSTIC_RECORDS: Record<DiagnosticCode, Omit<DiagnosticDoc, 'code'>> = {
  UNDETERMINED: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.undetermined',
    cause: 'A gate item or gate rule could not be evaluated on this device.',
    example: 'A gate item reading a required local field that is missing.',
    fix: 'Record the missing field value, or move the rule to the server tier if it requires server data.',
  },
  ENGINE_ERROR: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.engine_error',
    cause:
      'Evaluation stopped after encountering an invalid operation, a result outside numeric limits, an out-of-domain stored value, or an unimplemented construct.',
    example: '`+` on two money values with different currencies.',
    fix: 'Fix the input data or expression. The report identifies the failing path.',
  },
  STALE_DATA: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.stale_data',
    cause:
      'A required lookup table version is missing, or its effective date range does not cover the record date.',
    example: 'A date-bounded price table resolved without an as-of date.',
    fix: 'Install the required table version on the device or pass a record date within its effective range.',
  },
  ACCESS_DENIED: {
    stage: 'runtime',
    severity: 'warn',
    messageKey: 'runtime.access_denied',
    cause:
      'An expression attempted to read a stored write-only field, or a masked or hidden field not listed in `allowMaskedRead`.',
    example:
      'A rule reading a stored `write_only` field that was not written in the current session.',
    fix: 'Read a field permitted by the access overlay, or evaluate the rule on the server where the value is readable.',
  },
  DEFERRED_SERVER_CHECK: {
    stage: 'runtime',
    severity: 'info',
    messageKey: 'runtime.deferred_server_check',
    cause:
      'A server-tier rule ran on the client and was deferred to the server for final evaluation.',
    example: 'A server-tier history rule in a client artifact.',
    fix: 'Take no client action; the server evaluates and enforces this rule on submission.',
  },
  REQUIRED_UNKNOWN: {
    stage: 'runtime',
    severity: 'warn',
    messageKey: 'runtime.required_unknown',
    cause:
      'A `required` rule could not read its input, leaving the requirement unsatisfied and undetermined.',
    example: 'A `required` rule reading a masked field.',
    fix: 'Grant read access in the overlay, or enforce the requirement on the server.',
  },
  ROW_IDENTITY: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.row_identity',
    cause:
      'A per-row rule encountered an array without valid row identities: duplicate natural keys, a missing key, or a missing assigned-row manifest.',
    example: 'Two rows in a natural-key array both set `f_key: "a"`.',
    fix: 'Give every row a unique key, or supply the session assigned-row manifest.',
  },
  SIGNATURE_COVER_EXCLUDED: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.signature_cover_excluded',
    cause:
      'The submission excludes a field covered by a signature while still exporting that signature, breaking digest verification.',
    example: 'A signature covering a field hidden by a `visible` rule with `onHide: "exclude"`.',
    fix: 'Keep the covered field in the projection (`onHide: "preserve"`), exclude the signature as well, or re-sign the exported values.',
  },
  LATE_BOUND_TYPE_MISMATCH: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.late_bound_type_mismatch',
    cause:
      'Your app supplied a runtime value whose type contradicts the schema declaration (for example, a number for a `string` context root, text in a `decimal` dataset column, or an undeclared option code).',
    example: 'Passing the number `42` for a context root declared as `string`.',
    fix: 'Correct your app input to match the declared type, or widen the schema declaration. Treat this as a host bug: the host should log it instead of showing it as a form validation error.',
  },
  UNKNOWN_SCHEMA_VERSION: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.unknown_schema_version',
    cause:
      'A stored signature records a schema version the host catalogue does not retain, so the declarations that locate its covered values cannot be resolved.',
    example:
      'Verifying a signature recorded at schema version 2 with a catalogue that retains only version 1.',
    fix: 'Install the published artifact for the recorded schema version in the host catalogue, or retain that version for as long as its signatures must verify.',
  },
  CLIENT_ARTIFACT_AT_SERVER_TIER: {
    stage: 'runtime',
    severity: 'block',
    messageKey: 'runtime.client_artifact_at_server_tier',
    cause:
      'A compiled client artifact was passed to a server-tier evaluation. A client artifact carries deferred stubs for server-tier rules, so evaluating it at the server tier would credit stubs as checks that ran.',
    example:
      'Calling `evaluate(clientArtifact, input, { tier: "server" })` with an artifact whose `target` is `"client"`.',
    fix: 'Pass the server-tier artifact when evaluating at the server tier, or pass `tier: "client"` when evaluating a client artifact.',
  },
  EXPR_PARSE_ERROR: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.expr_parse_error',
    cause: 'The expression contains invalid Expr v1 syntax.',
    example: '`x in ys in zs`',
    fix: 'Correct the syntax using the token position and operator hint from the compiler error.',
  },
  TYPE_MISMATCH: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.type_mismatch',
    cause: 'An operator or function received an argument whose type does not match its signature.',
    example: '`not "text"`',
    fix: 'Convert or compare the operand so it matches the expected input type.',
  },
  UNKNOWN_IDENTIFIER: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.unknown_identifier',
    cause: 'An identifier, built-in function name, or rule reference is not declared.',
    example: '`sum1(xs)`',
    fix: 'Use a declared identifier; check the compiler suggestion for close matches.',
  },
  MONEY_ARITHMETIC: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.money_arithmetic',
    cause:
      'Unary `-` is not supported on money values. Add and subtract money with `+` and `-`, scale money by multiplying with a plain number, and note that multiplying two money values raises `TYPE_MISMATCH`.',
    example: '`-f_total` where `f_total` has type `money`.',
    fix: 'Use `+` and `-` between money values, multiply by a unitless number to scale, or convert with `money_minor` and `money_from_minor`.',
  },
  PATTERN_UNSUPPORTED: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.pattern_unsupported',
    cause:
      'A pattern uses regex features outside the `ascii_match` subset, uses exponential backtracking or disallowed flags in `matches`, or calls `matches` when `allowRegex: false`.',
    example: 'Using a lookahead in `ascii_match`, or calling `matches` with `allowRegex: false`.',
    fix: 'Rewrite the pattern within the supported subset (without backreferences, lookarounds, or nested quantifiers), enable `allowRegex`, or replace `matches` with `ascii_match` or literal string functions.',
  },
  COST_BUDGET_EXCEEDED: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.cost_budget_exceeded',
    cause:
      'An expression exceeded compile-time token, AST node, or nesting limits, or exceeded runtime `evaluationBudget` or the 10,000-element comprehension cap.',
    example:
      'More than 4,000 tokens at compile time, or a comprehension producing more than 10,000 elements at runtime.',
    fix: 'Split large expressions into named intermediate rules to stay within compile budgets, or reduce list sizes and comprehension fan-out to stay within runtime limits.',
  },
  CYCLE_DETECTED: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.cycle_detected',
    cause: 'A computed field depends on itself directly or indirectly.',
    example: 'A computed field whose expression references its own `fieldId`.',
    fix: 'Remove the circular reference by computing the base value in a separate field and referencing it.',
  },
  DUPLICATE_WRITER: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.duplicate_writer',
    cause: 'Multiple rules target the same field.',
    example: 'Two `compute` rules targeting the same `fieldId`.',
    fix: 'Keep a single writer rule for the field and combine the logic into it.',
  },
  TABLE_NOT_DECLARED: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.table_not_declared',
    cause: 'An expression references a dataset table not declared in the schema.',
    example: '`in_set(t_missing, code)`',
    fix: 'Declare the dataset table in the schema or fix the table ID.',
  },
  RULE_REFERENCE: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.rule_reference',
    cause:
      '`rule_ok`, `no_blocking`, `rule_ok_in`, `no_blocking_in`, or `required_in` was called outside a `gate` rule.',
    example: 'A `validate` rule with `expr: rule_ok("r_total")`.',
    fix: 'Move the expression into a `gate` item, or remove the gate-only built-in from the rule.',
  },
  DEPRECATED_BUILTIN: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.deprecated_builtin',
    cause:
      'The expression calls a deprecated Expr v1 built-in. The document still compiles and evaluates normally.',
    example: '`member(f_record, "f_name")`',
    fix: 'Rewrite the call using the recommended syntax (for example, `f_record.f_name` or `lookup(t, [k]).col`).',
  },
  UNDECIDED_AGGREGATE: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.undecided_aggregate',
    cause:
      'An aggregate runs on a list that could be empty, returning `UNKNOWN` when there are no items. The document still compiles and evaluates normally.',
    example: '`min(f_rows)` on an array without `minItems`.',
    fix: 'Add `minItems: 1` if the array cannot be empty, or use `sum` if you want a numeric total that starts at zero.',
  },
  REQUIRED_ON_ARRAY: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.required_on_array',
    cause:
      'An array field sets `required: true` without `minItems >= 1`. Because `[]` counts as a present value, an empty array satisfies `required: true`. The document still compiles and evaluates normally.',
    example: '`required: true` on a photos array with no `minItems`.',
    fix: 'Add `minItems: 1` on the array to require at least one element.',
  },
  INVALID_CONSTANT_EXPRESSION: {
    stage: 'compile',
    severity: 'block',
    messageKey: 'compile.invalid_constant_expression',
    cause:
      'A constant expression can never produce a valid value: integer overflow (including `ceil` or `floor` outside `-(2^53 - 1)..(2^53 - 1)`), literal division by zero, or `between` with `low > high`.',
    example: '`9007199254740991 + 1`, `f_count // 0`, or `between(f_age, 65, 18)`.',
    fix: 'Correct the literal operands or bounds so the expression can produce a value: keep an integer result, including a `ceil` or `floor` of a decimal literal, inside -(2^53 - 1)..(2^53 - 1), divide by a non-zero value, and write `between(x, low, high)` with `low <= high`.',
  },
  CONSTANT_COMPARISON: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.constant_comparison',
    cause:
      'A comparison is always true or always false given the operand bounds, or `matches` tests an empty pattern `""`. The document still compiles and evaluates normally.',
    example: '`len(f_name) < 0`, `year(f_date) > 9999`, or `matches(f_name, "")`.',
    fix: 'Change the comparison bound to a reachable value, or provide a non-empty regex pattern.',
  },
  UNSATISFIABLE_CONDITION: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.unsatisfiable_condition',
    cause:
      'A condition has contradictory bounds on the same field, or a rule or gate item has a constant `false` expression that can never fire. The document still compiles and evaluates normally.',
    example:
      '`f_count > 5 and f_count < 3`, a `validate` rule with `expr: false`, or a gate item with `expr: false`.',
    fix: 'Fix the bounds so the condition is satisfiable, or remove the unreachable rule or gate item.',
  },
  REDUNDANT_CONDITION: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.redundant_condition',
    cause:
      'A disjunction (`or`) repeats an identical branch. The document still compiles and evaluates normally.',
    example: '`f_status == "OPEN" or f_status == "OPEN"`',
    fix: 'Remove the duplicate branch or replace it with the intended condition.',
  },
  REQUIRED_NEVER_VISIBLE: {
    stage: 'compile',
    severity: 'warn',
    messageKey: 'compile.required_never_visible',
    cause:
      'A required field has a `visibleWhen` condition that can never be true, so the form can never display it. The document still compiles and evaluates normally.',
    example: 'A required field with `visibleWhen: false` or contradictory bounds.',
    fix: 'Fix `visibleWhen` so the field can become visible when required, or remove the requirement.',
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
