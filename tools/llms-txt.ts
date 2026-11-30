/**
 * Renders `docs/llms.txt`: the one page an author — human or model — reads before writing a
 * schema document, and the page an authoring loop re-reads when `compile()` refuses one.
 *
 * Every fact on the page comes from a registry rather than from prose someone must remember
 * to update: the identifier grammar, the primitive and expression vocabulary and the call
 * operators come from the embedded metaschema, the control matrix from the compiler, the
 * built-in signatures from the runtime's documentation registry, and the problem codes from
 * the runtime's diagnostic catalogue. The page is therefore a projection of the contract it
 * describes, and `pnpm docs:check` compares it byte for byte like the reference pages.
 *
 * The minimal document is rendered as an executable `axiom-schema` block, so the one example
 * the page hands an author is compiled by the same gate that ships it.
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
 * The page's size ceiling in bytes. It is declared here so the write and the check modes
 * read one number: raising it is the only way a larger page is accepted, and no tokenizer
 * stands between the gate and the bytes. The declaration vocabulary (`required`,
 * `minItems`/`maxItems`, `minimum`/`maximum`, the conditional and length declarations, and
 * their message keys), the step-scoped folds and the built-in signature table are what took the
 * page past 24 KiB; the list-producing and text built-ins that complete the expression
 * vocabulary took it past 28 KiB. The precedence ladder and the spelling table — the two facts
 * an author guesses before writing a first rule — took it past 36 KiB, and the accepted-spelling
 * table takes the words it needs. The configurator surface's three availability states and the
 * rule that the engine applies no alternative took the page past 39 KiB. The ceiling is 40 KiB:
 * still one page an author reads end to end, and still a number a change has to argue for.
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

/** The document-refusal vocabulary, keyed by the compiler's own closed type. */
const DOCUMENT_REFUSALS: { readonly [Code in DocumentRefusalCode]: DocumentRefusalDoc } = {
  JSON_INGEST_ERROR: {
    cause:
      'The text is not restricted JSON: a duplicate member name, a non-integer number, a depth beyond 128, `-0`, or text that does not parse.',
    repair:
      'Send restricted JSON — unique members, integers only (a decimal is a string such as `"1.5"`), no `-0` — and read the offset the diagnostic carries.',
  },
  YAML_INGEST_ERROR: {
    cause:
      'The YAML authoring front door refused the stream: a second document, a custom tag (including `!!timestamp`, which would become a `Date`), a merge key (`<<`), a non-string key, a non-integer number, a duplicate key, or an alias that constructs a cycle.',
    repair:
      'Write the document JSON can express: one document, plain scalars with no tags, members written out instead of merged, string keys, integers only (a decimal is a string such as `"1.5"`), one key per mapping and no cyclic alias. Use JSON if a second spelling is not worth the YAML feature.',
  },
  SCHEMA_INVALID: {
    cause:
      'A closed-metaschema check refused a member: a missing required member, an unknown member, a wrong type, a value outside a closed vocabulary, or a member the closed shape refuses.',
    repair:
      'Repair the member at the diagnostic `path`; `keyword`, `instancePath` and `schemaPath` name the check and where the contract declares it.',
  },
  OVERLAY_REFUSED: {
    cause:
      'A layered compilation refused an overlay: it would remove or rename a published `fieldId`, redeclare a rule or table, weaken a safety bound, or narrow a field domain a retained value may hold.',
    repair:
      'Change the named overlay so it adds rather than removes, and so a field domain or safety bound is preserved or tightened; the detail names the field, the overlay and the before and after values.',
  },
  DUPLICATE_IDENTIFIER: {
    cause:
      'Two declarations share an id: a `fieldId` anywhere in the document, a `ruleId`, a gate `itemId`, a wizard step id, a table id or a message key.',
    repair: 'Give each declaration a unique id; an id is the report’s and an override’s identity.',
  },
  INVALID_ROW_KEY: {
    cause:
      'An array’s natural `rowKey` names no direct member of the item, a member that is not a string or integer, or a computed member.',
    repair:
      'Declare `{ "mode": "natural", "fieldId": ... }` on a record array, `{ "mode": "assigned" }` on a freeform scalar array, and no `rowKey` on a scalar array with an `options` or `optionSource` domain.',
  },
  INVALID_CONTROL: {
    cause:
      'The field’s primitive does not admit the control it declares, a primitive whose matrix admits one declares none, or a container declares a control.',
    repair:
      'Use a control `CONTROLS_BY_PRIMITIVE` lists for that primitive; a record or array declares members instead of a control.',
  },
  INVALID_RULE_SCOPE: {
    cause:
      'The rule’s scope does not fit its declaration: an `item` rule on an array inside another array or a record, a missing `targetFieldId` for a writer, `required` or `enabled` item rule, a target that is not a direct row member, or an `optionSource` that reads another array’s row.',
    repair:
      'Place the rule at the scope its field admits, and name the direct row member it writes or constrains in `targetFieldId`.',
  },
  SIGNATURE_COVERAGE: {
    cause:
      'A `signature_ref`’s `covers` list names itself, its own container, a field the document does not declare, or a member of an array rather than the array.',
    repair:
      'Cover declared fields only — name the array itself when the whole list is covered — and never the signature or its container.',
  },
  INVALID_TEST_VALUE: {
    cause:
      'A `testCases` entry’s `values`, `context`, `redacted`, `sessionWrites` or `expected` is not a canonical wire value for the field or rule it names, or it names a field the document does not declare.',
    repair:
      'Write canonical wire values (a decimal is `"1.5"`, a date `"2026-03-01"`) and name declared fields only.',
  },
  UNRESOLVED_MESSAGE_KEY: {
    cause: 'A message slot names a key `messages` does not declare.',
    repair: 'Declare the key in `messages`, or point the slot at one that exists.',
  },
  MESSAGE_LOCALE: {
    cause:
      'A message is missing a declared locale, states a locale the document does not declare, or the locale set or its spelling is not canonical and complete.',
    repair:
      'Make every message complete in exactly the declared locales, in canonical BCP-47 form (`pt-BR`, not `pt-br`).',
  },
  DATASET_DECLARATION_MISSING: {
    cause:
      'An expression or a `datasets` pin names a table no supplied declaration provides, so the rule cannot be typed or resolved.',
    repair:
      'Compile the table and pass its declaration in `compile()`’s `datasets`, at the version the document pins.',
  },
  MESSAGE_COMPILE_ERROR: {
    cause:
      'A message is not valid ICU MessageFormat 1: an unclosed brace, an unknown argument type, a malformed plural or select, or a branch the declared locales can never select.',
    repair:
      'Repair the message source at the path; the diagnostic names the offset and the compiler’s refusal.',
  },
  MESSAGE_BINDING: {
    cause:
      'A message interpolates an argument its slot does not bind in `params`, or a `select` names a field with neither `options` nor `optionSource`, or a branch its domain cannot select.',
    repair:
      'Bind every interpolated argument in the slot’s `params`, and give a `select`’s field a closed or declared option domain.',
  },
  UNKNOWN_OPTION: {
    cause:
      'A comparison, membership list or writer literal names a code the field’s closed `options` do not declare, so the expression can never hold or the writer can never produce the value the control reads.',
    repair:
      'Spell a declared option code, or add the code to the field’s `options`; a dynamic `optionSource` is admitted because the compiler cannot enumerate its domain.',
  },
  PRIMARY_SELECTION: {
    cause:
      'The document declares gates or screens but designates no `primaryGateId` or `primaryScreenId`, or the designation names none of the declared ones.',
    repair:
      'Set the root designation to one of the declared gates or screens, or declare none of that kind.',
  },
  LAYOUT_STRUCTURE: {
    cause:
      'The layout grammar refuses a node: illegal containment, a member the kind does not admit, a duplicated interactive field, a `colSpan` wider than its parent, a missing section anchor or step gate, a second wizard, or `visibleWhen` on a node that cannot be hidden (a group, wizard, field, heading, divider or data-bearing step; a section is admitted).',
    repair:
      'Read `layoutReason` (the closed `LayoutShapeReason`) and repair the node at its path; the same walk is what an editor underlines.',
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
    'A document is one JSON object. It compiles when it declares every required root member,',
    'at least one field, a `control` on every field whose primitive admits one, a declared message',
    'for every message key it names, and rules whose expressions type against its own declarations.',
    `Root members no document may omit: ${codeList(required)}.`,
    '',
    'The block below is the whole of a working document, and it is the value `compile()` takes.',
    'Compilation reads its text, so a caller serialises it first.',
    '',
    '```json',
    JSON.stringify(MINIMAL_DOCUMENT, null, 2),
    '```',
    '',
    'The same document is executed by `pnpm docs:check` as the vector below: `schema` is the',
    'document above, and `input`, `env` and `expect` state the record and the outcome the build',
    'requires of it. A vector is a harness shape, not a document: `compile()` reads the `schema`',
    'member, and handed the whole vector it refuses `schema`, `input`, `env` and `expect` as',
    'undeclared root members.',
    '',
    '```axiom-schema',
    JSON.stringify(MINIMAL_VECTOR, null, 2),
    '```',
  ];
}

/** The "Authoring identifiers" section. */
function authoringIdentifiers(): readonly string[] {
  return [
    'Every identifier is lower-case ASCII in `snake_case`: a leading letter, then letters, digits',
    'and underscores. Prefixes are author guidance rather than grammar.',
    '',
    '| What it names | Pattern |',
    '| --- | --- |',
    `| an identifier: \`fieldId\`, \`ruleId\`, \`tableId\` | ${code(textAt(['$defs', 'identifier', 'pattern'], 'the identifier pattern'))} |`,
    `| a dotted name: a context root, a message key | ${code(textAt(['$defs', 'dottedName', 'pattern'], 'the dotted-name pattern'))} |`,
    `| an expression identifier: a binder or a call name | ${code(textAt(['$defs', 'exprIdentifier', 'pattern'], 'the expression-identifier pattern'))} |`,
    `| an expression path: a field or \`context.\` read | ${code(textAt(['$defs', 'exprPath', 'pattern'], 'the expression-path pattern'))} |`,
    '',
    'An expression reads a field by its `fieldId` and a context root by its declared path, so a',
    'misspelt name is a compile error rather than a silent `false`.',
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
    `The closed primitives are ${codeList(primitives)}.`,
    '',
    'A control is a semantic affordance, not a component. A field must declare one when its',
    'primitive admits any; the matrix below is the authority for which.',
    '',
    '| Primitive | Controls |',
    '| --- | --- |',
  ];
  for (const [primitive, admitted] of Object.entries(CONTROLS_BY_PRIMITIVE)) {
    // A record array declares its item's controls, and a record renders its members, so
    // neither has a single control of its own.
    lines.push(`| ${code(primitive)} | ${admitted.length === 0 ? '—' : codeList(admitted)} |`);
  }
  lines.push(
    '',
    'These field members are declarations rather than free-form rules. Each compiles to one rule',
    'with a deterministic id, and the cases that prove it sit in the sibling `<member>TestCases`',
    'member beside the declaration:',
    '',
    '| Member | Compiled rule |',
    '| --- | --- |',
    '| `required: true` / `requiredWhen` | `r_<fieldId>_required` |',
    '| `visibleWhen` | `r_<fieldId>_visible` |',
    '| `minimum` / `maximum` | `r_<fieldId>_minimum` / `r_<fieldId>_maximum` |',
    '| `minLength` / `maxLength` | `r_<fieldId>_min_length` / `r_<fieldId>_max_length` |',
    '| `minItems` / `maxItems` | a decided cardinality fact, not a rule |',
    '',
    'A declared option carries its own declarations. They compile into the field’s option slots',
    'rather than into a rule, and a host-loaded domain states them itself:',
    '',
    '| Option member | What it declares |',
    '| --- | --- |',
    '| `availableWhen` | The condition under which the code may be chosen |',
    '| `unavailableMessageKey` | The sentence beside a code that may not be chosen |',
    '| `unavailableParams` | The expressions filling that sentence |',
    '| `suggests` | The alternatives offered while the held code is unavailable |',
    '',
    'Availability has three states: available, unavailable with the reason it states, and',
    'undetermined with a cause (`unknown` or `deferred`). An undetermined option is never offered as',
    'available, and a code the record holds is never cleared: readiness states that the code may not',
    'be used and keeps the value. `suggests` is admitted on a declared option and on a `validate`',
    'rule, where it is evaluated only when the rule decides `FAIL` or the held code is unavailable.',
    'A rule result states its alternatives as wire values; an option states them on its readiness',
    'blocker. The engine applies none of them. A host-loaded option page states `available: false`',
    'itself, and its items carry no alternatives.',
    '',
    'The bounds are field keywords: declare `minLength`, `maximum`, `minItems` and their siblings on',
    'the field. A format or a cross-field condition is a `validate` rule whose expression states it.',
    'A money field declares its `currency` and `scale`, so a consumer formats and parses from the',
    'declaration and never from host-supplied format configuration.',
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
    `Precedence, tightest first: ${EXPR_PRECEDENCE.map((rung) => rung.label).join('; ')}.`,
    '',
    '`and`, `or` and `??` are left-associative. A comparison chain means the conjunction of its',
    'adjacent pairs: `1 < x < 5` is `1 < x and x < 5`. `in` does not chain. Parentheses group any',
    'expression. `/` divides two numbers at 34 significant digits with half-even rounding, and two',
    'money values of one spelling as a decimal ratio; `//` floors the quotient and `%` is the',
    'matching remainder, so `a == (a // b) * b + a % b` holds for every integer pair.',
    '',
    'The spellings an author may write, and the canonical source the document holds:',
    '',
    '| You may write | The document holds |',
    '| --- | --- |',
    ...EXPR_SPELLING_ROWS.map(
      (row) =>
        `| ${code(row.written.replaceAll('|', '\\|'))} | ${code(row.canonical.replaceAll('|', '\\|'))} |`,
    ),
    '',
    'An accepted spelling maps one-to-one onto a node the language already has, so familiarity is',
    'gained without a second meaning; `/` is canonical rather than an alias because it has its own',
    'typing and evaluation rules. `**` and `^` print as `pow`, and the ternary prints as `if`. A',
    'method outside the closed set and `\\` are refused with the Expr spelling to write instead.',
    'An expression has no comment: put a note in `descriptionKey`, in the message catalogue, or in',
    'the YAML file.',
    '',
    'An expression is authored as source text in its slot; the compiler replaces it with the closed',
    'tree the runtime evaluates. The tree has these node kinds:',
    '',
    `${codeList(namesAt(['$defs', 'exprNode', 'properties', 'kind', 'enum'], 'the expression node kinds'))}.`,
    '',
    'A literal declares its domain, so `"1.5"` and `decimal "1.5"` are different values. The domains',
    `are ${codeList(namesAt(['$defs', 'literalDomain', 'enum'], 'the literal domains'))}.`,
    '',
    'A reading the record never captured is absent — not `0`, `false` or `""` — and an operation on',
    'it is `UNKNOWN` (test for empty text with `empty(x)` or `len(x) == 0`, not `x == null`); a',
    'reading the host redacted is `DEFERRED`. `??` replaces an explicit `null` or an absent reading',
    'and nothing else, so `UNKNOWN ?? x` is `UNKNOWN`.',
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
        items.push(`- ${code(builtin.signature)}${tag} — ${firstSentence(builtin.summary)}`);
        continue;
      }
      const authored = authoredPages.get(name);
      if (authored !== undefined) {
        items.push(`- ${authored.signature}${tag} — ${firstSentence(authored.summary)}`);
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
    '`compile()` answers one list of diagnostics. Each carries the `code` to repair, the `path` into',
    'the document, and the `detail` that names the cause; where a check names one it also carries a',
    'suggested `keyword`, the `expected` canonical form, and `suggestions` for a misspelt name. Repair',
    'the `path`, then compile again: everything the stage that refused the document found is',
    'reported together. A document the closed shape refuses — an unknown member, a missing message',
    'key, a control its primitive does not admit — never reaches the language stage, so a fault in',
    'an expression appears on the next compile.',
    '',
    'Every language problem code the runtime or an expression refusal states:',
    '',
    '| Code | Stage | Default severity |',
    '| --- | --- | --- |',
    ...diagnostics.map((doc) => `| ${code(doc.code)} | ${stageLabel(doc)} | ${doc.severity} |`),
    '',
    '`COST_BUDGET_EXCEEDED` is the one code raised at both stages: the parser refuses a source over',
    'the token, node or nesting budget, and the evaluator records the same code when a rule or pass',
    'crosses its evaluation budget, with `params` naming the dimension and the limit. A host that',
    'handles a report branches on it too.',
    '',
    'A document can also be refused before any expression is read. These codes name a document',
    'member, not an expression, and are repaired where the path points:',
    '',
    '| Code | Cause | Repair |',
    '| --- | --- | --- |',
    ...documentRows,
    '',
    '`CYCLE_DETECTED` and `DUPLICATE_WRITER` are document refusals too, and are listed with the',
    'language codes above.',
    '',
    'Each entry in `docs/expr/diagnostics.md` states its cause, a minimal example and the fix.',
  ];
}

/** The "Publish contract" section. */
function publishContract(): readonly string[] {
  const testCase = composedAt('testCase', 'the test-case members');
  const required = testCase.required;
  const optional = testCase.members.filter((name) => !required.includes(name));
  return [
    'Publishing requires executed evidence of a case on each branch a rule can take. An expression',
    'that folds to a constant boolean — a literal, `not false`, `true and true` — on a `validate`,',
    '`visible`, `required` or `enabled` rule fixes its outcome and leaves one branch; every other',
    'rule needs one firing and one non-firing case. A `validate` case expects `FAIL` when it fires',
    'and `PASS` when it does not; a `visible`, `required` or `enabled` rule fires on `PASS`, so a',
    'constant `true` expression needs only the firing case and a constant `false` only the',
    'non-firing one; a `compute` or `defaultCompute` case expects the value the rule',
    'produces; a `gate` case expects `FAIL` when the gate folds to `FAIL` and `PASS` otherwise; a',
    '`screen` case states `SCREEN_REFER` or `SCREEN_FAIL` when it fires and `SCREEN_PASS` otherwise,',
    'while a plain `PASS` or `FAIL` is read as the rule’s own status.',
    '',
    'An assertion about a field’s consequence credits the rule that decided it: `requiredFields`,',
    '`missingRequiredFields`, `visibleFields`, `hiddenFields`, `disabledFields` and the per-row',
    '`required`/`enabled`/`missingRequired` facts are evidence of the one rule of that kind that',
    'decided the fact, and earn nothing where no single rule did.',
    '',
    'A rule MAY embed `testCases`; an embedded list holds at least one case, and an empty list is',
    'refused. Publishing evidence is the union of the embedded vectors and the external scenario',
    'suites executed against the artifact, so a rule may omit `testCases` and be covered by a suite',
    'alone.',
    '',
    'A field declaration MAY carry its rule’s evidence in the sibling `<member>TestCases` member —',
    '`requiredTestCases` with `required: true` or `requiredWhen`, `visibleWhenTestCases`,',
    '`minimumTestCases`, `maximumTestCases`, `minLengthTestCases` or `maxLengthTestCases` — and the',
    'compiler copies it onto the synthesized rule as that rule’s `testCases`. The artifact is the',
    'same bytes as the hand-written rule with the same cases; a gap names the field and the member,',
    'and `minItems`/`maxItems`, a decided fact rather than a rule, carry no evidence member.',
    '',
    `A case requires ${codeList(required)}: the values by \`fieldId\` and the outcome or value it`,
    `expects. It may also state ${codeList(optional)}: the context, the access overlay it is read`,
    'under, withheld and session-written targets, capability flags, record date and tier.',
    '',
    '`compile()` executes nothing, so it states `declaredEvidence` instead of a verdict: the `gaps`',
    'its embedded vectors leave, with the same `kind`, `path` and `detail` a verification reports. It',
    'has no `ready` member; `verifyPublishReadiness()` is the only entry that states readiness, which',
    'it derives from the vectors and suites it executed.',
    '',
    'A verification executes its cases against a server artifact. A device artifact — one compiled',
    'with a client target — is refused with a `client_artifact` gap before any case runs: its',
    'server-tier rules are deferred stubs and a stub keeps no cases, so there is nothing to execute.',
    'Verify the server artifact the same document compiles to.',
    '',
    'What an agent may fill is not the report. `spec/semantics/engine-v1.md` §7 states the derived',
    'form state a fill workflow reads: `fillable`, the four-state `missingRequired` (`missing`, `satisfied`, `undetermined`, `deferred`), the `invalidValue`',
    'a written value left behind, the `options` or `optionSource` the control offers, the codes',
    '`unavailableOptions` says this binding may not offer, `ready` with',
    '`hasDeferredChecks`, and `verdict` with `undeterminedChecks`; a deferred check is a handoff, and',
    'an undecided one is `UNDETERMINED`, never a field failure.',
  ];
}

/** The "Compile loop" section. */
function compileLoop(): readonly string[] {
  return [
    '1. Write the document. Start from the minimal document above and add one field, one rule and',
    '   one message at a time.',
    '2. Call `compile(source)` from `@azx-pbc/axiom-compiler`. It answers `{ ok: true, schema, deps,',
    '   declaredEvidence }` or `{ ok: false, diagnostics }`.',
    '3. If it refused, repair every diagnostic at its `path`: a name, a type, a missing message or a',
    '   layout placement. Nothing is published from a refused document.',
    '4. When it compiles, call `evaluate(schema, input, env)` from `@azx-pbc/axiom-runtime` and read',
    '   the report: `status`, `rules`, keyed `gates` and `screens`, `diagnostics`, `lookups`.',
    '5. Evaluate both tiers. A server-tier rule reports `DEFERRED` on the client by design: the',
    '   client never enforces what it does not hold, and the server never trusts what it did not see.',
    '',
    'A tool that validates a document while it is being written can read the same contract as a',
    'schema: `spec/metaschema/authoring.llm.json` is the authored-only projection of the published',
    'metaschema, with the compiled tree and every definition only it reached left out.',
    '',
    'The same loop ran here: the minimal document in the first section is compiled and evaluated by',
    '`pnpm docs:check`, so a contract change that broke it would fail the build rather than the page.',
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
    '# Axiom — authoring a schema document',
    '',
    'Axiom compiles one JSON document into the artifact that evaluates a record on a device and on',
    'a server, and produces the same report on both. This page is the whole contract an author',
    'needs: the smallest document that compiles, the identifier grammar, the control matrix, the',
    'expression vocabulary and built-in signatures, the language and document problem codes, the',
    'publish contract and the loop that turns a refusal into a document that compiles.',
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
