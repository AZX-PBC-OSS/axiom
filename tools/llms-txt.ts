/**
 * Generates `docs/llms.txt`: a single self-contained reference for humans and models authoring
 * Axiom schema documents or repairing `compile()` diagnostics.
 *
 * All contract facts are sourced directly from code registries: identifier grammar, primitive
 * and expression vocabularies, and call operators from the embedded metaschema; the control
 * matrix from the compiler; built-in signatures from the runtime documentation registry; and
 * diagnostic codes from the runtime catalog. `pnpm docs:check` verifies the output byte for byte.
 *
 * The minimal document is also emitted as an executable `axiom-schema` block so the docs check
 * compiles and evaluates it on every run.
 */
import { CONTROLS_BY_PRIMITIVE } from '@azx-pbc/axiom-compiler';
import type { ExprDiagnosticCode, SchemaDiagnosticCode } from '@azx-pbc/axiom-compiler';
// The embedded copy, not the authored file: the page states the patterns the compiler
// actually validates against, and the sync gate proves the two are the same bytes.
import { SCHEMA_V1 } from '../packages/compiler/src/schema/schema-v1.generated.js';
import {
  ARITHMETIC_OPERATORS,
  BUILTIN_OPERATORS,
  DEPRECATED_BUILTINS,
} from '@azx-pbc/axiom-runtime';
import type { BuiltinOperator, DiagnosticDoc } from '@azx-pbc/axiom-runtime';
import type { BuiltinDoc } from '@azx-pbc/axiom-runtime/docs';

/** Index metadata parsed from an authored built-in reference page. */
export interface AuthoredBuiltinSummary {
  /** Formatted signature text from the page's `- **Signature:**` bullet (without trailing period). */
  readonly signature: string;
  /** Single-line summary from the page's opening paragraph. */
  readonly summary: string;
}

/** The ten categories used to group every built-in in the reference index and `docs/llms.txt`. */
export const BUILTIN_CATEGORIES = [
  'Strings & patterns',
  'Numbers & rounding',
  'Conversions & parsing',
  'Money',
  'Dates, instants, times & durations',
  'Presence & relevance',
  'Lists, comprehensions & aggregates',
  'Records',
  'Datasets & tables',
  'Gates, steps, capabilities & signatures',
] as const;

export type BuiltinCategory = (typeof BUILTIN_CATEGORIES)[number];

/**
 * Exhaustive category assignment for every operator in `BUILTIN_OPERATORS`.
 * Adding a built-in to the language without categorizing it fails `tsc`.
 */
export const BUILTIN_CATEGORY: Readonly<Record<BuiltinOperator, BuiltinCategory>> = {
  // Strings & patterns
  lower: 'Strings & patterns',
  upper: 'Strings & patterns',
  trim: 'Strings & patterns',
  starts_with: 'Strings & patterns',
  ends_with: 'Strings & patterns',
  contains: 'Strings & patterns',
  ascii_match: 'Strings & patterns',
  matches: 'Strings & patterns',
  is_email: 'Strings & patterns',
  is_phone: 'Strings & patterns',
  is_url: 'Strings & patterns',
  replace: 'Strings & patterns',
  split: 'Strings & patterns',
  join: 'Strings & patterns',
  substring: 'Strings & patterns',
  index_of: 'Strings & patterns',
  concat: 'Strings & patterns',

  // Numbers & rounding
  between: 'Numbers & rounding',
  abs: 'Numbers & rounding',
  round: 'Numbers & rounding',
  round_up: 'Numbers & rounding',
  round_down: 'Numbers & rounding',
  round_even: 'Numbers & rounding',
  ceil: 'Numbers & rounding',
  floor: 'Numbers & rounding',
  pow: 'Numbers & rounding',

  // Conversions & parsing
  to_decimal: 'Conversions & parsing',
  to_string: 'Conversions & parsing',
  parse_integer: 'Conversions & parsing',
  parse_decimal: 'Conversions & parsing',
  parse_date: 'Conversions & parsing',
  parse_instant: 'Conversions & parsing',

  // Money
  money_minor: 'Money',
  money_from_minor: 'Money',
  money_currency: 'Money',
  money_scale: 'Money',

  // Dates, instants, times & durations
  add_days: 'Dates, instants, times & durations',
  add_months: 'Dates, instants, times & durations',
  add_years: 'Dates, instants, times & durations',
  add_minutes: 'Dates, instants, times & durations',
  days_between: 'Dates, instants, times & durations',
  months_between: 'Dates, instants, times & durations',
  minutes_between: 'Dates, instants, times & durations',
  duration_minutes: 'Dates, instants, times & durations',
  duration_seconds: 'Dates, instants, times & durations',
  start_of_day: 'Dates, instants, times & durations',
  civil_date: 'Dates, instants, times & durations',
  year: 'Dates, instants, times & durations',
  month: 'Dates, instants, times & durations',
  day: 'Dates, instants, times & durations',
  weekday: 'Dates, instants, times & durations',

  // Presence & relevance
  present: 'Presence & relevance',
  absent: 'Presence & relevance',
  empty: 'Presence & relevance',
  is_relevant: 'Presence & relevance',

  // Lists, comprehensions & aggregates
  len: 'Lists, comprehensions & aggregates',
  all: 'Lists, comprehensions & aggregates',
  any: 'Lists, comprehensions & aggregates',
  map: 'Lists, comprehensions & aggregates',
  filter: 'Lists, comprehensions & aggregates',
  sum: 'Lists, comprehensions & aggregates',
  avg: 'Lists, comprehensions & aggregates',
  median: 'Lists, comprehensions & aggregates',
  mode: 'Lists, comprehensions & aggregates',
  min: 'Lists, comprehensions & aggregates',
  max: 'Lists, comprehensions & aggregates',
  count_where: 'Lists, comprehensions & aggregates',
  count_distinct: 'Lists, comprehensions & aggregates',
  is_unique: 'Lists, comprehensions & aggregates',
  first: 'Lists, comprehensions & aggregates',
  last: 'Lists, comprehensions & aggregates',
  sort: 'Lists, comprehensions & aggregates',
  slice: 'Lists, comprehensions & aggregates',
  distinct: 'Lists, comprehensions & aggregates',
  reverse: 'Lists, comprehensions & aggregates',

  // Records
  keys: 'Records',
  values: 'Records',
  member: 'Records',

  // Datasets & tables
  in_set: 'Datasets & tables',
  lookup: 'Datasets & tables',
  decide_keys: 'Datasets & tables',

  // Gates, steps, capabilities & signatures
  rule_ok: 'Gates, steps, capabilities & signatures',
  no_blocking: 'Gates, steps, capabilities & signatures',
  rule_ok_in: 'Gates, steps, capabilities & signatures',
  no_blocking_in: 'Gates, steps, capabilities & signatures',
  required_in: 'Gates, steps, capabilities & signatures',
  has_cap: 'Gates, steps, capabilities & signatures',
  digest: 'Gates, steps, capabilities & signatures',
};

const DEPRECATED_NAMES: ReadonlySet<string> = new Set(
  DEPRECATED_BUILTINS.map((entry) => entry.name),
);

/**
 * Extracts the first sentence of a summary for compact index tables and `docs/llms.txt`.
 * Ignores periods inside backticked code spans and non-terminating periods such as `E.164`.
 */
export function firstSentence(text: string): string {
  const trimmed = text.trim();
  let inCode = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '`') {
      inCode = !inCode;
      continue;
    }
    if (!inCode && ch === '.') {
      const next = trimmed[i + 1];
      if (next === undefined || /\s/.test(next)) {
        return trimmed.slice(0, i + 1);
      }
    }
  }
  return trimmed;
}

/** The generated page, relative to the repository root. */
export const LLMS_TXT_PATH = 'docs/llms.txt';

/**
 * Size ceiling in bytes for `docs/llms.txt`. Both `--write` and `--check` enforce this limit so
 * the document stays compact enough to fit in a single prompt context window. Raising the limit
 * requires an intentional change here.
 */
export const LLMS_TXT_CEILING_BYTES = 40_960;

/** The page's sections, in the order they must appear. */
export const LLMS_SECTIONS = [
  'Minimal document',
  'Authoring identifiers',
  'Primitives and controls',
  'Expressions and built-ins',
  'Diagnostics and repair',
  'Publish contract',
  'Compile loop',
] as const;

type LlmsSection = (typeof LLMS_SECTIONS)[number];

/**
 * One rung of the expression ladder, tightest first, as `docs/llms.txt` states it.
 *
 * The grammar file is the ladder's source, and `test/dsl/grammar-lock.test.ts` derives the same
 * rungs from its productions: the production name, the operators it repeats, and the
 * associativity its comment states. This constant is the one hand-written spelling the generator
 * reads, so the page and the grammar cannot drift by a line.
 */
export interface ExprPrecedenceRung {
  /** The `spec/grammar/expr-v1.ebnf` production this rung descends through. */
  readonly production: string;
  /** The operators the production repeats, as the grammar spells them. */
  readonly operators: readonly string[];
  /** How one rung binds: to the left, as a chain, or as a prefix. */
  readonly associates: 'left' | 'right' | 'chain' | 'prefix';
  /** The rung as the page reads it, in backticked source. */
  readonly label: string;
}

export const EXPR_PRECEDENCE: readonly ExprPrecedenceRung[] = [
  {
    production: 'unary',
    operators: ['not', '!', '-'],
    associates: 'prefix',
    label: '`not` (also `!`) and unary `-`',
  },
  {
    production: 'power',
    operators: ['**', '^'],
    associates: 'right',
    label: '`**` (also `^`), right-associative integer power (`pow`)',
  },
  {
    production: 'multiplicative',
    operators: ['*', '/', '%', '//'],
    associates: 'left',
    label: '`*`, `/`, `%` (floor remainder) and `//` (floor division)',
  },
  { production: 'additive', operators: ['+', '-'], associates: 'left', label: '`+` and `-`' },
  {
    production: 'comparison',
    operators: ['==', '!=', '<>', '=', '===', '!==', '<', '<=', '>', '>=', 'in'],
    associates: 'chain',
    label:
      'comparison (`==`/`=`/`===`, `!=`/`<>`/`!==`, `<`, `<=`, `>`, `>=`, `in`) (chains except `in`)',
  },
  {
    production: 'conjunction',
    operators: ['and', '&&'],
    associates: 'left',
    label: '`and` (also `&&`)',
  },
  {
    production: 'disjunction',
    operators: ['or', '||'],
    associates: 'left',
    label: '`or` (also `||`)',
  },
  { production: 'coalesce', operators: ['??'], associates: 'left', label: '`??`' },
  {
    production: 'conditional',
    operators: ['?', ':'],
    associates: 'right',
    label: 'ternary `? :` (right-associative; prints as `if`)',
  },
];

/** One accepted source spelling and the canonical source the document holds. */
export interface ExprSpellingRow {
  /** What an author may type. */
  readonly written: string;
  /** What the compiler records and the printer emits. */
  readonly canonical: string;
}

/**
 * The spellings an author may write, and the canonical form each stores.
 *
 * Every row maps one-to-one onto a node the language already has, which is why the evaluator,
 * the type checker and the printer need no knowledge of them. The table is the one place the
 * page and the alias test read, so a row cannot be documented and unproven.
 */
export const EXPR_SPELLING_ROWS: readonly ExprSpellingRow[] = [
  { written: 'f_a <> 2', canonical: 'f_a != 2' },
  { written: 'f_a === 2', canonical: 'f_a == 2' },
  { written: 'f_a !== 2', canonical: 'f_a != 2' },
  { written: 'f_a = 2', canonical: 'f_a == 2' },
  { written: '1 < f_x < 5', canonical: '1 < f_x and f_x < 5' },
  { written: 'f_ok ? "yes" : "no"', canonical: 'if(f_ok, "yes", "no")' },
  { written: 'None', canonical: 'null' },
  { written: 'nil', canonical: 'null' },
  { written: '"a" in f_s', canonical: 'contains(f_s, "a")' },
  { written: 'f_a ** 2', canonical: 'pow(f_a, 2)' },
  { written: 'f_a ^ 2', canonical: 'pow(f_a, 2)' },
  { written: 'f_a && f_b', canonical: 'f_a and f_b' },
  { written: 'f_a || f_b', canonical: 'f_a or f_b' },
  { written: '!f_ok', canonical: 'not f_ok' },
  { written: 'AND(f_a, f_b)', canonical: 'f_a and f_b' },
  { written: 'OR(f_a, f_b)', canonical: 'f_a or f_b' },
  { written: 'NOT(f_ok)', canonical: 'not f_ok' },
  { written: 'f_s.trim()', canonical: 'trim(f_s)' },
  { written: 'f_s.toUpperCase()', canonical: 'upper(f_s)' },
  { written: 'f_s.startsWith("a")', canonical: 'starts_with(f_s, "a")' },
  { written: 'f_s.length', canonical: 'len(f_s)' },
];

const GENERATED_BY =
  '<!-- Generated by tools/gen-expr-docs.ts from the metaschema, the control matrix, the built-in registry and the diagnostic catalogue. Do not edit by hand; run `pnpm docs:gen` to regenerate. -->';

/** The embedded metaschema, read as data: the page states its patterns, not a copy of them. */
const METASCHEMA: unknown = SCHEMA_V1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One member of the embedded metaschema, or `undefined` when it does not declare it. */
function at(root: unknown, segments: readonly string[]): unknown {
  let cursor = root;
  for (const segment of segments) {
    if (!isRecord(cursor)) return undefined;
    cursor = cursor[segment];
  }
  return cursor;
}

/** A string member the page cannot be written without. */
function textAt(segments: readonly string[], what: string): string {
  const value = at(METASCHEMA, segments);
  if (typeof value !== 'string') {
    throw new Error(`docs/llms.txt: the embedded metaschema declares no ${what}`);
  }
  return value;
}

/** A closed vocabulary the page cannot be written without. */
function namesAt(segments: readonly string[], what: string): readonly string[] {
  const value = at(METASCHEMA, segments);
  if (!Array.isArray(value) || !value.every((item: unknown) => typeof item === 'string')) {
    throw new Error(`docs/llms.txt: the embedded metaschema declares no ${what}`);
  }
  return value;
}

/**
 * One definition's members and required names, following the `allOf` branches it composes.
 *
 * A definition that reuses another's members states them once, where they are declared: the
 * pages that describe a composed definition read the whole closure rather than only the branch
 * the document happens to spell out inline.
 */
function composedAt(
  name: string,
  what: string,
): { readonly required: readonly string[]; readonly members: readonly string[] } {
  const required: string[] = [];
  const members: string[] = [];
  const visit = (definition: unknown): void => {
    if (!isRecord(definition)) return;
    for (const name of Array.isArray(definition['required']) ? definition['required'] : []) {
      if (typeof name === 'string' && !required.includes(name)) required.push(name);
    }
    for (const name of Object.keys(
      isRecord(definition['properties']) ? definition['properties'] : {},
    )) {
      if (!members.includes(name)) members.push(name);
    }
    const branches = Array.isArray(definition['allOf']) ? definition['allOf'] : [];
    for (const branch of branches) {
      if (isRecord(branch) && typeof branch['$ref'] === 'string') {
        const target = /^#\/\$defs\/(.+)$/.exec(branch['$ref'])?.[1];
        if (target !== undefined) visit(at(METASCHEMA, ['$defs', target]));
      }
    }
  };
  visit(at(METASCHEMA, ['$defs', name]));
  if (members.length === 0) {
    throw new Error(`docs/llms.txt: the embedded metaschema declares no ${what}`);
  }
  return { required, members };
}

function code(value: string): string {
  return `\`${value}\``;
}

function codeList(values: readonly string[]): string {
  return values.map(code).join(', ');
}

/**
 * The document refusals the language catalogue does not already state.
 *
 * `CYCLE_DETECTED` and `DUPLICATE_WRITER` are raised by the document walk as well, but they are
 * registered language codes: the table above lists them and `docs/expr/diagnostics.md` states
 * their cause and fix, so they are not repeated here.
 *
 * The mapped type is the drift gate: a code added to `SchemaDiagnosticCode` (and not one of the
 * excluded codes) is a missing property here, so `pnpm typecheck` fails until this page states
 * its cause and repair; a removed code is an excess property for the same reason.
 */
type DocumentRefusalCode = Exclude<
  SchemaDiagnosticCode,
  ExprDiagnosticCode | 'CYCLE_DETECTED' | 'DUPLICATE_WRITER'
>;

interface DocumentRefusalDoc {
  readonly cause: string;
  readonly repair: string;
}

/** Document-level compile error reference keyed by the compiler's error union. */
const DOCUMENT_REFUSALS: { readonly [Code in DocumentRefusalCode]: DocumentRefusalDoc } = {
  JSON_INGEST_ERROR: {
    cause:
      'The input is not valid restricted JSON: duplicate keys, non-integer numbers, nesting depth over 128, `-0`, or invalid syntax.',
    repair:
      'Provide restricted JSON with unique keys, integer numbers only (encode decimals as strings such as `"1.5"`), and no `-0`. Check the diagnostic offset.',
  },
  YAML_INGEST_ERROR: {
    cause:
      'The YAML parser rejected the input: multiple documents, custom tags (such as `!!timestamp`), merge keys (`<<`), non-string keys, non-integer numbers, duplicate keys, or cyclic aliases.',
    repair:
      'Use only JSON-compatible YAML: one document, plain scalars without custom tags, explicit keys without merges, string keys, integer numbers only (decimals as strings such as `"1.5"`), unique keys, and acyclic aliases.',
  },
  SCHEMA_INVALID: {
    cause:
      'Metaschema validation failed: a missing required property, unknown property, wrong type, or unsupported enum value.',
    repair:
      'Fix the property at the diagnostic `path`. Inspect `keyword`, `instancePath`, and `schemaPath` for the exact constraint.',
  },
  OVERLAY_REFUSED: {
    cause:
      'Layered compilation rejected an overlay that removes or renames a published `fieldId`, redeclares a rule or table, weakens a safety bound, or narrows a field type.',
    repair:
      'Update the overlay to be additive and preserve or tighten field domains and safety bounds. Check the diagnostic detail for the affected field and overlay.',
  },
  CAPABILITY_REFUSED: {
    cause:
      'A compile capability policy refused a primitive, control, option source, or dataset the document declares.',
    repair:
      'Remove the refused capability from the document, or compile with a policy that admits it.',
  },
  DUPLICATE_IDENTIFIER: {
    cause:
      'Two declarations share the same ID (`fieldId`, `ruleId`, gate `itemId`, wizard step ID, table ID, or message key).',
    repair: 'Assign each declaration a unique identifier.',
  },
  INVALID_ROW_KEY: {
    cause:
      'An array natural `rowKey` references a missing property, a non-string/non-integer property, or a computed field.',
    repair:
      'Use `{ "mode": "natural", "fieldId": ... }` on record arrays, `{ "mode": "assigned" }` on freeform scalar arrays, and omit `rowKey` on scalar arrays with `options` or `optionSource`.',
  },
  INVALID_CONTROL: {
    cause:
      'The field `control` is incompatible with its `primitive`, a scalar field omits `control`, or a container (`record`/`array`) declares a `control`.',
    repair:
      'Choose a control listed in `CONTROLS_BY_PRIMITIVE` for the field primitive, and omit `control` on `record` and `array` fields.',
  },
  INVALID_RULE_SCOPE: {
    cause:
      'The rule `scope` does not match its target: an `item` rule on a nested array, a missing `targetFieldId` for a writer/`required`/`enabled` item rule, a target outside the direct row fields, or an `optionSource` referencing another array row.',
    repair: 'Match the rule scope to its field and specify a direct row member in `targetFieldId`.',
  },
  SIGNATURE_COVERAGE: {
    cause:
      'A `signature_ref` `covers` list references itself, its parent container, an undeclared field, or an inner array element instead of the array field.',
    repair:
      'List only declared fields in `covers` (name the array field itself to cover all rows) and exclude the signature field and its container.',
  },
  INVALID_TEST_VALUE: {
    cause:
      'A `testCases` entry contains a non-canonical JSON value in `values`, `context`, `redacted`, `sessionWrites`, or `expected`, or references an undeclared field.',
    repair:
      'Use canonical JSON formats (decimals as `"1.5"`, dates as `"2026-03-01"`) and reference only declared fields.',
  },
  UNRESOLVED_MESSAGE_KEY: {
    cause: 'A rule or field references a message key not defined in `messages`.',
    repair: 'Define the key in `messages` or reference an existing key.',
  },
  MESSAGE_LOCALE: {
    cause:
      'A message entry is missing a declared locale, includes an undeclared locale, or uses a non-canonical BCP-47 tag.',
    repair:
      'Provide every declared locale in every message entry using canonical BCP-47 tags (`pt-BR`, not `pt-br`).',
  },
  DATASET_DECLARATION_MISSING: {
    cause: 'An expression or `datasets` pin references a table not passed to `compile()`.',
    repair:
      'Compile the dataset table and pass its declaration in the `datasets` option of `compile()` at the pinned version.',
  },
  MESSAGE_COMPILE_ERROR: {
    cause:
      'A message string is invalid ICU MessageFormat 1: unclosed braces, unsupported argument type, malformed plural/select syntax, or unreachable plural branch.',
    repair: 'Fix the ICU message syntax at the diagnostic path and offset.',
  },
  MESSAGE_BINDING: {
    cause:
      'A message references an argument not bound in `params`, or a `select` targets a field without `options` or `optionSource` or includes an impossible branch.',
    repair:
      'Bind every interpolated placeholder in `params` and ensure `select` fields have a declared option domain.',
  },
  UNKNOWN_OPTION: {
    cause:
      'An expression compares against or writes an option code not listed in the field `options`.',
    repair:
      'Use a declared option code or add it to `options` (dynamic `optionSource` fields are exempt).',
  },
  PRIMARY_SELECTION: {
    cause:
      'The schema declares gates or screens without setting `primaryGateId` or `primaryScreenId`, or the ID does not match any declared gate or screen.',
    repair:
      'Set `primaryGateId` or `primaryScreenId` to a declared gate or screen ID, or remove all gates/screens.',
  },
  LAYOUT_STRUCTURE: {
    cause:
      'The layout tree violates structural rules: invalid nesting, unsupported node properties, duplicate interactive fields, `colSpan` wider than its parent, missing section anchor or step gate, multiple wizards, or `visibleWhen` on a node type other than a section.',
    repair:
      'Inspect `layoutReason` (`LayoutShapeReason`) and fix the layout node at the reported path.',
  },
};

/**
 * Codes the diagnostic registry stages as compile-only but that a report can also carry.
 *
 * `COST_BUDGET_EXCEEDED` is raised by the parser for a source over the token, node or nesting
 * budget, and by the evaluator when a rule or pass crosses `evaluationBudget`
 * (`packages/runtime/src/eval/rule/diagnostics.ts`), where it lands in `report.diagnostics` with
 * the limit and dimension. `packages/runtime/src/__tests__/scale.test.ts` executes that path.
 */
const EXTRA_STAGES: ReadonlyMap<string, string> = new Map([['COST_BUDGET_EXCEEDED', 'runtime']]);

/** The stage a code is raised at, naming both when a report can also carry it. */
export function stageLabel(doc: DiagnosticDoc): string {
  const extra = EXTRA_STAGES.get(doc.code);
  return extra === undefined || extra === doc.stage ? doc.stage : `${doc.stage}, ${extra}`;
}

/**
 * Fails when two closed vocabularies disagree. The control matrix and the metaschema's own
 * enumerations are authored separately, so the page cannot state one without noticing that a
 * member the other does not admit exists.
 */
function assertSameVocabulary(
  declared: readonly string[],
  matrix: readonly string[],
  what: string,
): void {
  const missingFromMatrix = declared.filter((name) => !matrix.includes(name));
  const undeclared = matrix.filter((name) => !declared.includes(name));
  if (missingFromMatrix.length === 0 && undeclared.length === 0) return;
  throw new Error(
    `docs/llms.txt: ${what} disagree; not in the matrix: ${missingFromMatrix.join(', ') || 'none'}; not in the metaschema: ${undeclared.join(', ') || 'none'}`,
  );
}

/**
 * The smallest document that compiles: one field, one rule, one message.
 *
 * It is printed twice: once as the bare JSON object `compile()` takes, and once as the
 * executable `axiom-schema` vector `pnpm docs:check` compiles and evaluates. Splitting the two
 * keeps the page's first block a document an author can copy, while the vector keeps the
 * example's claim checked rather than illustrated.
 */
const MINIMAL_DOCUMENT = {
  schemaId: 's_example',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  messages: { 'validate.note': { en: 'The note is longer than 200 characters.' } },
  rules: [
    {
      ruleId: 'r_note_length',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.note',
      expr: 'len(f_note) <= 200',
    },
  ],
};

/** The minimal document plus the record and the outcome it must produce. */
const MINIMAL_VECTOR = {
  schema: MINIMAL_DOCUMENT,
  input: { values: { f_note: 'The lift is out of service.' } },
  env: { tier: 'server' },
  expect: { status: 'PASS', rules: { r_note_length: 'PASS' } },
};

/** The "Minimal document" section. */
function minimalDocument(): readonly string[] {
  const required = namesAt(['required'], 'root required members');
  return [
    'An Axiom schema is a single JSON object. It compiles when it includes every required root',
    'property, at least one field, a valid `control` for every scalar field, a message entry for',
    'every referenced message key, and type-checked rule expressions.',
    `Required root properties: ${codeList(required)}.`,
    '',
    'Below is a complete, minimal schema document ready to pass as a JSON string to `compile()`:',
    '',
    '```json',
    JSON.stringify(MINIMAL_DOCUMENT, null, 2),
    '```',
    '',
    'For automated verification, `pnpm docs:check` runs the executable vector below. `schema` holds',
    'the document above, while `input`, `env`, and `expect` are test harness fields (`compile()`',
    'accepts only the `schema` object itself).',
    '',
    '```axiom-schema',
    JSON.stringify(MINIMAL_VECTOR, null, 2),
    '```',
  ];
}

/** The "Authoring identifiers" section. */
function authoringIdentifiers(): readonly string[] {
  return [
    'All identifiers use lowercase ASCII `snake_case` (a leading letter followed by letters, digits,',
    'or underscores). Prefixes like `f_` and `r_` are conventions for readability, not grammar rules.',
    '',
    '| Identifier kind | Pattern |',
    '| --- | --- |',
    `| Schema IDs: \`fieldId\`, \`ruleId\`, \`tableId\` | ${code(textAt(['$defs', 'identifier', 'pattern'], 'the identifier pattern'))} |`,
    `| Dotted names: context roots, message keys | ${code(textAt(['$defs', 'dottedName', 'pattern'], 'the dotted-name pattern'))} |`,
    `| Expression identifiers: binders, function names | ${code(textAt(['$defs', 'exprIdentifier', 'pattern'], 'the expression-identifier pattern'))} |`,
    `| Expression paths: fields or \`context.\` lookups | ${code(textAt(['$defs', 'exprPath', 'pattern'], 'the expression-path pattern'))} |`,
    '',
    'Expressions reference fields by `fieldId` and context roots by declared path. Misspelled',
    'identifiers fail at compile time with `UNKNOWN_IDENTIFIER`.',
  ];
}

/** The "Primitives and controls" section. */
function primitivesAndControls(): readonly string[] {
  const controls = namesAt(
    ['$defs', 'field', 'properties', 'control', 'enum'],
    'the control vocabulary',
  );
  const primitives = namesAt(['$defs', 'primitive', 'enum'], 'the primitive vocabulary');
  assertSameVocabulary(
    primitives,
    Object.keys(CONTROLS_BY_PRIMITIVE),
    'the primitive vocabulary and the control matrix',
  );
  assertSameVocabulary(
    controls,
    Object.values(CONTROLS_BY_PRIMITIVE).flat(),
    'the control vocabulary and the control matrix',
  );
  const lines = [
    `Supported primitives: ${codeList(primitives)}.`,
    '',
    'A `control` describes the semantic input affordance for a field. Every primitive that permits',
    'controls must declare one from the matrix below:',
    '',
    '| Primitive | Controls |',
    '| --- | --- |',
  ];
  for (const [primitive, admitted] of Object.entries(CONTROLS_BY_PRIMITIVE)) {
    lines.push(`| ${code(primitive)} | ${admitted.length === 0 ? 'None' : codeList(admitted)} |`);
  }
  lines.push(
    '',
    'Shorthand field keywords compile into rules with deterministic IDs. Attach inline test vectors',
    'using the matching `<member>TestCases` property on the field:',
    '',
    '| Field keyword | Compiled rule |',
    '| --- | --- |',
    '| `required: true` / `requiredWhen` | `r_<fieldId>_required` |',
    '| `visibleWhen` | `r_<fieldId>_visible` |',
    '| `minimum` / `maximum` | `r_<fieldId>_minimum` / `r_<fieldId>_maximum` |',
    '| `minLength` / `maxLength` | `r_<fieldId>_min_length` / `r_<fieldId>_max_length` |',
    '| `minItems` / `maxItems` | Enforced directly as array cardinality (no generated rule) |',
    '',
    'Static option entries support conditional availability and suggested alternatives:',
    '',
    '| Option property | Purpose |',
    '| --- | --- |',
    '| `availableWhen` | Boolean expression controlling whether the option can be selected |',
    '| `unavailableMessageKey` | Message key explaining why the option is unavailable |',
    '| `unavailableParams` | Parameter expressions for the unavailable message |',
    '| `suggests` | Alternative values suggested when the selected option becomes unavailable |',
    '',
    'Option availability has three states: `available`, `unavailable` (with a reason), and',
    '`undetermined` (`unknown` or `deferred`). Undetermined options are withheld from selection, and',
    'an existing held value is kept in the record while readiness flags it as blocked. `suggests` is',
    'supported on declared options and `validate` rules, evaluating only when a rule fails or a held',
    'option is unavailable. Rule results expose alternatives as JSON values and option readiness',
    'blockers list them directly; the engine never auto-applies suggestions. Host-loaded option pages',
    'set `available: false` directly and do not include alternatives.',
    '',
    'Declare bounds (`minLength`, `maximum`, `minItems`, and siblings) directly on the field, and',
    'write format or cross-field checks as `validate` rules. Money fields declare `currency` and',
    '`scale` on the schema so every consumer formats and parses identically.',
  );
  return lines;
}

/** The "Expressions and built-ins" section. */
function expressionsAndBuiltins(
  builtins: readonly BuiltinDoc[],
  authoredPages: ReadonlyMap<string, AuthoredBuiltinSummary>,
): readonly string[] {
  const callOperators = namesAt(['$defs', 'callOperator', 'enum'], 'the call-operator vocabulary');
  assertSameVocabulary(
    callOperators,
    [...ARITHMETIC_OPERATORS, ...BUILTIN_OPERATORS],
    'the call-operator vocabulary and runtime operators',
  );
  const generated = new Map<string, BuiltinDoc>(builtins.map((builtin) => [builtin.name, builtin]));
  const lines = [
    `Precedence (tightest first): ${EXPR_PRECEDENCE.map((rung) => rung.label).join('; ')}.`,
    '',
    '`and`, `or`, and `??` are left-associative. Chained comparisons expand into conjunctions of',
    'adjacent pairs (`1 < x < 5` becomes `1 < x and x < 5`); `in` does not chain. Parentheses group',
    'any sub-expression. `/` divides numbers to 34 significant digits (half-even) and divides matching',
    'money values into a decimal ratio. `//` computes floor division and `%` computes the matching',
    'remainder so `a == (a // b) * b + a % b` holds for all integers.',
    '',
    'Accepted syntax shorthands and their canonical forms:',
    '',
    '| Accepted syntax | Canonical form |',
    '| --- | --- |',
    ...EXPR_SPELLING_ROWS.map(
      (row) =>
        `| ${code(row.written.replaceAll('|', '\\|'))} | ${code(row.canonical.replaceAll('|', '\\|'))} |`,
    ),
    '',
    'Each shorthand lowers directly to its canonical AST node (`/` is canonical with its own typing',
    'rules; `**` and `^` print as `pow`; ternary `? :` prints as `if`). Unsupported method syntax',
    'and `\\` fail at compile time with suggestions for the Expr v1 equivalent. Expressions do not',
    'support inline comments; document intent in `descriptionKey`, `messages`, or YAML comments.',
    '',
    'Author expressions as strings; the compiler lowers them into a closed AST with these node kinds:',
    '',
    `${codeList(namesAt(['$defs', 'exprNode', 'properties', 'kind', 'enum'], 'the expression node kinds'))}.`,
    '',
    'Typed literals declare their domain explicitly (`"1.5"` is a string; `decimal "1.5"` is a',
    `decimal). Supported literal domains: ${codeList(namesAt(['$defs', 'literalDomain', 'enum'], 'the literal domains'))}.`,
    '',
    'Omitted fields are absent (distinct from `0`, `false`, and `""`) and evaluate to `UNKNOWN` in',
    'most operations (check empty text with `empty(x)` or `len(x) == 0`). Redacted fields evaluate',
    'to `DEFERRED`. The coalesce operator `??` replaces only `null` or absent values; `UNKNOWN ?? x`',
    'remains `UNKNOWN`.',
    '',
    `Arithmetic call operators: ${codeList(ARITHMETIC_OPERATORS)}.`,
    '',
    'Built-in functions by category:',
  ];
  for (const category of BUILTIN_CATEGORIES) {
    const items: string[] = [];
    for (const name of BUILTIN_OPERATORS) {
      if (BUILTIN_CATEGORY[name] !== category) continue;
      const tag = DEPRECATED_NAMES.has(name) ? ' *(deprecated)*' : '';
      const builtin = generated.get(name);
      if (builtin !== undefined) {
        items.push(`- ${code(builtin.signature)}${tag}: ${firstSentence(builtin.summary)}`);
        continue;
      }
      const authored = authoredPages.get(name);
      if (authored !== undefined) {
        items.push(`- ${authored.signature}${tag}: ${firstSentence(authored.summary)}`);
      }
    }
    if (items.length === 0) continue;
    lines.push('', `### ${category}`, '', ...items);
  }
  return lines;
}

/** Whether a string names a code the document-refusal table states. */
function isDocumentRefusalCode(value: string): value is DocumentRefusalCode {
  return Object.hasOwn(DOCUMENT_REFUSALS, value);
}

/** The "Diagnostics and repair" section. */
function diagnosticsAndRepair(diagnostics: readonly DiagnosticDoc[]): readonly string[] {
  const documentRows = Object.keys(DOCUMENT_REFUSALS)
    .filter(isDocumentRefusalCode)
    .sort()
    .map((key) => {
      const doc = DOCUMENT_REFUSALS[key];
      return `| ${code(key)} | ${doc.cause} | ${doc.repair} |`;
    });
  return [
    '`compile()` returns all diagnostics found in the failing stage. Each diagnostic includes a',
    '`code`, a `path` in the schema document, and a `detail` message; when applicable it also',
    'provides `keyword`, `expected`, and `suggestions` for typos. Fix each reported `path` and',
    'recompile. A document that fails structural schema checks (unknown properties, missing message',
    'keys, invalid controls) never reaches the language stage, so expression diagnostics appear on',
    'the next compile pass.',
    '',
    'Expression and runtime diagnostic codes:',
    '',
    '| Code | Stage | Default severity |',
    '| --- | --- | --- |',
    ...diagnostics.map((doc) => `| ${code(doc.code)} | ${stageLabel(doc)} | ${doc.severity} |`),
    '',
    '`COST_BUDGET_EXCEEDED` is emitted in both stages: at compile time when an expression exceeds',
    'token, AST node, or nesting caps, and at runtime when evaluation exceeds `evaluationBudget`',
    '(with `params` identifying the limit and dimension).',
    '',
    'Document-level compile errors (reported before expression evaluation):',
    '',
    '| Code | Cause | Repair |',
    '| --- | --- | --- |',
    ...documentRows,
    '',
    '`CYCLE_DETECTED` and `DUPLICATE_WRITER` are also document-level errors and appear in the',
    'expression table above.',
    '',
    'See `docs/expr/diagnostics.md` for full causes, minimal examples, and fixes.',
  ];
}

/** The "Publish contract" section. */
function publishContract(): readonly string[] {
  const testCase = composedAt('testCase', 'the test-case members');
  const required = testCase.required;
  const optional = testCase.members.filter((name) => !required.includes(name));
  return [
    'Publishing requires executed test evidence covering every reachable branch of every rule.',
    'Constant boolean expressions (literals, `not false`, `true and true`) on `validate`, `visible`,',
    '`required`, or `enabled` rules have one reachable branch; all other rules need both a firing',
    'and a non-firing case. `validate` expects `FAIL` when firing and `PASS` otherwise; `visible`,',
    '`required`, and `enabled` fire on `PASS` (so constant `true` needs only the firing case and',
    'constant `false` only the non-firing case); `compute` and `defaultCompute` expect their',
    'computed value; `gate` expects `FAIL` when failing and `PASS` otherwise; `screen` expects',
    '`SCREEN_REFER` or `SCREEN_FAIL` when firing and `SCREEN_PASS` otherwise (plain `PASS` or `FAIL`',
    'asserts the rule status directly).',
    '',
    'Field-level assertions (`requiredFields`, `missingRequiredFields`, `visibleFields`,',
    '`hiddenFields`, `disabledFields`, and per-row `required`/`enabled`/`missingRequired`) credit',
    'the single rule of that kind that determined the outcome.',
    '',
    'Rules may embed a non-empty `testCases` array. Publish verification unions embedded vectors',
    'with external scenario suites, so rules covered by external suites can omit inline `testCases`.',
    '',
    'Shorthand field keywords accept inline test vectors in matching `<member>TestCases` properties',
    '(`requiredTestCases`, `visibleWhenTestCases`, `minimumTestCases`, `maximumTestCases`,',
    '`minLengthTestCases`, `maxLengthTestCases`). The compiler attaches them to the synthesized',
    'rule identically to hand-written rules. `minItems` and `maxItems` are cardinality checks and do',
    'not take test case properties.',
    '',
    `Each test case requires ${codeList(required)} (input values by \`fieldId\` and the expected`,
    `outcome). Optional properties: ${codeList(optional)} (context, access overlay, withheld and`,
    'session-written targets, capability flags, record date, and tier).',
    '',
    '`compile()` does not execute test cases; it returns `declaredEvidence` listing any uncovered',
    'gaps. Call `verifyPublishReadiness()` to execute vectors and suites and compute readiness.',
    '',
    'Run `verifyPublishReadiness()` against the server artifact. Client artifacts fail with a',
    '`client_artifact` gap because their server-tier rules are deferred stubs with no test cases.',
    '',
    'For form-filling workflows, read the derived form state specified in',
    '`spec/semantics/engine-v1.md` §7: `fillable`, four-state `missingRequired` (`missing`,',
    '`satisfied`, `undetermined`, `deferred`), `invalidValue`, `options`/`optionSource`,',
    '`unavailableOptions`, `ready` with `hasDeferredChecks`, and `verdict` with `undeterminedChecks`.',
    'Deferred checks signal a server handoff; undetermined checks yield `UNDETERMINED`.',
  ];
}

/** The "Compile loop" section. */
function compileLoop(): readonly string[] {
  return [
    '1. Author the schema document, starting from the minimal document above and adding fields,',
    '   rules, and messages incrementally.',
    '2. Run `compile(source)` from `@azx-pbc/axiom-compiler`. It returns `{ ok: true, schema, deps,',
    '   declaredEvidence }` or `{ ok: false, diagnostics }`.',
    '3. If compilation fails, fix each diagnostic at its `path` and recompile.',
    '4. Call `evaluate(schema, input, env)` from `@azx-pbc/axiom-runtime` and inspect `status`,',
    '   `rules`, `gates`, `screens`, `diagnostics`, and `lookups`.',
    '5. Test both client and server tiers. Server-tier rules report `DEFERRED` on the client and',
    '   execute authoritatively on the server.',
    '',
    'For live editor validation while authoring, use `spec/metaschema/authoring.llm.json` (the',
    'authored-only projection of the published metaschema without compiled AST definitions).',
    '',
    '`pnpm docs:check` compiles and evaluates the minimal document above on every run to keep this',
    'reference aligned with the compiler and runtime.',
  ];
}

/** Every section's body, keyed so a missing section is a typecheck failure. */
function sections(
  builtins: readonly BuiltinDoc[],
  diagnostics: readonly DiagnosticDoc[],
  authoredPages: ReadonlyMap<string, AuthoredBuiltinSummary>,
): Readonly<Record<LlmsSection, readonly string[]>> {
  return {
    'Minimal document': minimalDocument(),
    'Authoring identifiers': authoringIdentifiers(),
    'Primitives and controls': primitivesAndControls(),
    'Expressions and built-ins': expressionsAndBuiltins(builtins, authoredPages),
    'Diagnostics and repair': diagnosticsAndRepair(diagnostics),
    'Publish contract': publishContract(),
    'Compile loop': compileLoop(),
  };
}

/** The page, byte for byte. */
export function renderLlmsTxt(
  builtins: readonly BuiltinDoc[],
  diagnostics: readonly DiagnosticDoc[],
  authoredPages: ReadonlyMap<string, AuthoredBuiltinSummary> = new Map(),
): string {
  const bodies = sections(builtins, diagnostics, authoredPages);
  const lines = [
    GENERATED_BY,
    '',
    '# Axiom: authoring a schema document',
    '',
    'Axiom compiles a JSON schema document into an artifact that evaluates identically on client',
    'devices and servers. This reference covers the complete authoring contract: minimal document,',
    'identifier syntax, primitive-to-control matrix, expression grammar and built-in signatures,',
    'diagnostics, publish verification rules, and the compile loop.',
    '',
  ];
  for (const heading of LLMS_SECTIONS) {
    lines.push(`## ${heading}`, '', ...bodies[heading], '');
  }
  return lines.join('\n');
}

/** Every problem with a rendered page: its size against the one declared ceiling. */
export function llmsTxtProblems(content: string): readonly string[] {
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes <= LLMS_TXT_CEILING_BYTES) return [];
  return [
    `${LLMS_TXT_PATH}: ${String(bytes)} bytes exceeds the declared ceiling of ${String(LLMS_TXT_CEILING_BYTES)}; shorten the page or raise it deliberately`,
  ];
}
