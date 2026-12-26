import { DATASET_DECLARATION_CHANNELS } from './dataset-declaration.js';
import type { SchemaDiagnosticCode } from './diagnostic.js';

/**
 * The repair a schema diagnostic names, keyed by the closed code union.
 *
 * A diagnostic's `detail` states the concrete cause, and most causes already end with what to
 * change. The ones that do not — a metaschema keyword, an ingestion parser's sentence, a
 * catalogue count — would otherwise reach a terminal as a statement of fact with no action.
 * This table is the one repair per code, so `axiom-cli` can print it whenever the detail does
 * not carry it, and the gate in `__tests__/repair-gate.test.ts` fails when a code is added
 * without a row or a row stops naming an action.
 *
 * `anchor` is the phrase a detail uses when it already states the same repair; the renderer
 * prints `repair` only when the detail does not contain it, so a specific cause is never
 * repeated by a generic sentence.
 */
export interface SchemaDiagnosticRepair {
  /** The action that removes the diagnostic, in an author's vocabulary. */
  readonly repair: string;
  /** The phrase a detail carries when it already states this repair. */
  readonly anchor: string;
}

/**
 * Every schema diagnostic code, as the tuple a gate names each by.
 *
 * The annotation refuses a name the union does not state, and the repair table below is typed
 * `Record<SchemaDiagnosticCode, SchemaDiagnosticRepair>`, so a union member with no row fails
 * typecheck. A gate therefore reads the codes without reaching the table.
 */
export const SCHEMA_DIAGNOSTIC_CODES: readonly SchemaDiagnosticCode[] = [
  'JSON_INGEST_ERROR',
  'YAML_INGEST_ERROR',
  'SCHEMA_INVALID',
  'DUPLICATE_IDENTIFIER',
  'DUPLICATE_WRITER',
  'CYCLE_DETECTED',
  'INVALID_ROW_KEY',
  'INVALID_CONTROL',
  'INVALID_RULE_SCOPE',
  'SIGNATURE_COVERAGE',
  'INVALID_TEST_VALUE',
  'UNRESOLVED_MESSAGE_KEY',
  'MESSAGE_LOCALE',
  'DATASET_DECLARATION_MISSING',
  'MESSAGE_COMPILE_ERROR',
  'MESSAGE_BINDING',
  'RULE_REFERENCE',
  'UNKNOWN_OPTION',
  'PRIMARY_SELECTION',
  'LAYOUT_STRUCTURE',
  'OVERLAY_REFUSED',
  'CAPABILITY_REFUSED',
  'EXPR_PARSE_ERROR',
  'TYPE_MISMATCH',
  'UNKNOWN_IDENTIFIER',
  'MONEY_ARITHMETIC',
  'PATTERN_UNSUPPORTED',
  'COST_BUDGET_EXCEEDED',
  'TABLE_NOT_DECLARED',
  'INVALID_CONSTANT_EXPRESSION',
];

/** Every schema diagnostic code and the repair an author can act on. */
export const SCHEMA_DIAGNOSTIC_REPAIRS: Readonly<
  Record<SchemaDiagnosticCode, SchemaDiagnosticRepair>
> = {
  JSON_INGEST_ERROR: {
    anchor: 'correct the json',
    repair:
      'Correct the JSON text at the reported offset: state each member once, close and escape every string, and write no decimal as a JSON number.',
  },
  YAML_INGEST_ERROR: {
    anchor: 'correct the yaml',
    repair:
      'Correct the YAML text at the reported offset using only the JSON-compatible core schema: no custom tag, merge key or second document.',
  },
  SCHEMA_INVALID: {
    anchor: 'change the member',
    repair:
      'Change the member the detail names so it matches the closed metaschema; the path locates the value and the detail states its type or enum.',
  },
  DUPLICATE_IDENTIFIER: {
    anchor: 'choose an identifier',
    repair:
      'Choose an identifier no other declaration uses: a `fieldId`, `ruleId`, option code, step id and message key are unique within their owner.',
  },
  DUPLICATE_WRITER: {
    anchor: 'keep one writer',
    repair: 'Keep one writer for the field and fold the other computation into it.',
  },
  CYCLE_DETECTED: {
    anchor: 'break the cycle',
    repair: 'Break the cycle by computing the value once and reading the declared field instead.',
  },
  INVALID_ROW_KEY: {
    anchor: 'declare a `rowkey`',
    repair:
      'Declare a `rowKey` whose `fieldId` names an uncomputed `string` or `integer` member of the item declaration.',
  },
  INVALID_CONTROL: {
    anchor: 'declare a `control`',
    repair:
      "Declare a `control` from the list the field's `primitive` admits, or remove a control the primitive does not render.",
  },
  INVALID_RULE_SCOPE: {
    anchor: 'change the rule',
    repair:
      "Change the rule's `scope` or the field it names so the target is one the scope and rule kind admit.",
  },
  SIGNATURE_COVERAGE: {
    anchor: '`covers`',
    repair:
      "Declare the `signature_capture` field's `covers` list and make the compared `digest` bind the same targets in the same order.",
  },
  INVALID_TEST_VALUE: {
    anchor: 'change the test case',
    repair:
      "Change the test case's `values`, `context` or `expected` to the declaration the rule's field states.",
  },
  UNRESOLVED_MESSAGE_KEY: {
    anchor: 'declare the key in `messages`',
    repair:
      'Declare the key in `messages`, or point the rule or field at a key the catalogue holds.',
  },
  MESSAGE_LOCALE: {
    anchor: 'write the text under every',
    repair:
      'Write the text under every locale `locales` declares, and spell `defaultLocale` as one of them.',
  },
  DATASET_DECLARATION_MISSING: {
    anchor: '--dataset',
    repair: `Pass the compiled declaration of every table the document's \`datasets\` member pins, with ${DATASET_DECLARATION_CHANNELS}, at the version the \`datasetRef\` pins.`,
  },
  MESSAGE_COMPILE_ERROR: {
    anchor: 'rewrite the message',
    repair:
      'Rewrite the message so the ICU parser admits it: balance every brace and give each argument the type its slot declares.',
  },
  MESSAGE_BINDING: {
    anchor: 'bind the interpolated',
    repair:
      "Bind the interpolated name in the rule's `params`, or remove the placeholder from the message text.",
  },
  RULE_REFERENCE: {
    anchor: 'move the check',
    repair:
      'Move the check into a gate item, or name a rule `rule_ok`/`no_blocking` the document declares.',
  },
  UNKNOWN_OPTION: {
    anchor: 'spell the option code',
    repair:
      'Spell the option code the field declares, or declare that code on the field; a comparison against a code no declaration admits can never hold.',
  },
  PRIMARY_SELECTION: {
    anchor: 'designate',
    repair:
      'Designate one declared `ruleId` in `primaryGateId` or `primaryScreenId`, or remove the designation.',
  },
  LAYOUT_STRUCTURE: {
    anchor: 'move or rename',
    repair:
      'Move or rename the layout node so the containment, anchor, field or column rule the detail names holds.',
  },
  OVERLAY_REFUSED: {
    anchor: 'change the named overlay',
    repair:
      'Change the named overlay so it adds rather than removes or renames a published field, and states a domain that still admits every value the base already admitted.',
  },
  CAPABILITY_REFUSED: {
    anchor: 'compile with a policy that admits it',
    repair:
      'Change the document to remove the refused capability, or compile with a policy that admits it.',
  },
  EXPR_PARSE_ERROR: {
    anchor: 'correct the expression',
    repair:
      'Correct the expression syntax at the reported offset; the detail names the token or the intended operator.',
  },
  TYPE_MISMATCH: {
    anchor: 'convert or compare',
    repair:
      'Convert or compare the operand first so the operator receives the type its signature declares.',
  },
  UNKNOWN_IDENTIFIER: {
    anchor: 'use a declared',
    repair:
      'Use a declared field, context root, table or rule id; the compiler offers the closest declared name.',
  },
  MONEY_ARITHMETIC: {
    anchor: 'add or subtract',
    repair:
      'Add or subtract money with `+` and `-`, or convert with `money_minor` and `money_from_minor`.',
  },
  PATTERN_UNSUPPORTED: {
    anchor: 'rewrite the pattern',
    repair:
      'Rewrite the pattern inside the supported ASCII subset; remove lookaround, backreferences and nested quantifiers.',
  },
  COST_BUDGET_EXCEEDED: {
    anchor: 'split the expression',
    repair:
      'Split the expression into named intermediate rules so each stays inside the token, node and nesting budget.',
  },
  TABLE_NOT_DECLARED: {
    anchor: 'declare the table',
    repair:
      'Declare the table in `datasets` and pass its compiled declaration, or correct the table id.',
  },
  INVALID_CONSTANT_EXPRESSION: {
    anchor: 'correct the literal operands',
    repair:
      'Correct the literal operands or bounds so the expression can produce a value: keep an integer result, including a `ceil` or `floor` of a decimal literal, inside -(2^53 - 1)..(2^53 - 1), divide by a non-zero value, and write `between(x, low, high)` with `low <= high`.',
  },
};

/** The repair row for one schema code, total over the closed union. */
export function schemaDiagnosticRepair(code: SchemaDiagnosticCode): SchemaDiagnosticRepair {
  return SCHEMA_DIAGNOSTIC_REPAIRS[code];
}
