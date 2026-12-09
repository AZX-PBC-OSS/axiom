import { assertNever } from '@azx-pbc/axiom-runtime';
import type {
  DatasetDiagnostic,
  DatasetDiagnosticCode,
  SchemaDiagnostic,
} from '@azx-pbc/axiom-compiler';
import type { AuthoringOption } from '../schema/document.js';

/**
 * The closed set of reasons an authoring store refuses a change.
 *
 * A refusal is not a diagnostic: a diagnostic says what is wrong with a document a caller may
 * still hold, and a refusal says the store declined to produce one at all. The distinction is
 * the ticket's hard/soft line — a hard refusal commits nothing, so the document and the undo
 * chain are untouched.
 *
 * Every code is switched exhaustively by `repairFor`, so a new refusal cannot ship without a
 * stated repair and a README line beside the others.
 */
export type AuthoringRefusalCode =
  /** The command is not one the store states: a missing member, a wrong type, an unknown member. */
  | 'MALFORMED_COMMAND'
  /** The command names a field the document does not declare. */
  | 'UNKNOWN_FIELD'
  /** The command names an option code the field's domain does not declare. */
  | 'UNKNOWN_OPTION'
  /**
   * A control that offers a declared domain — a chooser, a rating, a Likert scale — states
   * neither `options` nor `optionSource`, so there is nothing for the control to offer.
   */
  | 'MISSING_OPTION_DOMAIN'
  /** The command names a message key no declaration, rule or layout node of the draft states. */
  | 'UNKNOWN_MESSAGE'
  /**
   * The text is filed under a locale the document's catalogue does not own: not one of `locales`,
   * and not a locale of any entry it already states.
   */
  | 'UNDECLARED_LOCALE'
  /**
   * A locale the command states is not a canonical locale tag: a language name, or a tag whose
   * spelling the catalogue would never match.
   */
  | 'INVALID_LOCALE'
  /** The command names a rule the document does not declare. */
  | 'UNKNOWN_RULE'
  /** The command names a `gate` rule the document does not declare as that kind. */
  | 'UNKNOWN_GATE'
  /** The command names a `screen` rule the document does not declare as that kind. */
  | 'UNKNOWN_SCREEN'
  /** The command names a table id the document does not pin. */
  | 'UNKNOWN_DATASET'
  /** The command names a context root the document does not declare. */
  | 'UNKNOWN_CONTEXT_ROOT'
  /**
   * The expression cannot be stored as stated: a visual form this draft does not read back at the
   * rule's scope, or a tree the printer has no canonical source for.
   */
  | 'UNREPRESENTABLE_EXPRESSION'
  /** A field id, rule id, step id, layout placement or minted message key is already taken. */
  | 'DUPLICATE_ID'
  /** The change would rewrite a declaration that is already published. */
  | 'PUBLISHED_FIELD'
  /** The field or option is already deprecated, so there is nothing left to retire. */
  | 'ALREADY_DEPRECATED'
  /** The layout path names no node in the document's layout tree. */
  | 'UNKNOWN_LAYOUT'
  /** The candidate is not a document the compiler's structural stage admits. */
  | 'INVALID_STRUCTURE'
  /** The structural stage refused a member the node does not declare, `unevaluatedProperties`. */
  | 'UNKNOWN_PROPERTY'
  /** C11: `visibleWhen` may reach only a section, chrome or an instruction-only step. */
  | 'C11_VIOLATION'
  /** The layout grammar refuses this containment, member or reference. */
  | 'INVALID_LAYOUT'
  /** A field's `colSpan` is wider than the columns its layout parent lays out. */
  | 'COLUMN_OVERFLOW'
  /**
   * A dataset command names another table than the store holds. A Studio with several tables open
   * can dispatch a command against the wrong one, and the store states that rather than rewriting
   * the table it was handed.
   */
  | 'UNKNOWN_TABLE'
  /** A dataset command names a `rowId` the table does not hold. */
  | 'UNKNOWN_ROW'
  /** A dataset command names a `columnId` the table does not declare. */
  | 'UNKNOWN_COLUMN'
  /** A cell is not the canonical spelling its declared column's primitive requires. */
  | 'INVALID_CELL'
  /** The key a row would carry equals another row's, under a `UNIQUE` table. */
  | 'DUPLICATE_KEY'
  /** A row's members do not fit the table's kind: a lookup row's `outcome`, a PASS row's output. */
  | 'INVALID_ROW'
  /** The declared columns are not a column set the table's rows can be addressed by. */
  | 'INVALID_COLUMNS'
  /** An edit a table's `kind` or `binding` does not admit, or an effective range that is empty. */
  | 'INVALID_TABLE'
  /**
   * The document the store holds no longer answers the pin the schema states: another version,
   * another digest, or another table. Publishing it would claim the pinned bytes for rows that
   * are not them (`DATA-1.1.2`, `DATA-4.1.6`).
   */
  | 'DATASET_PIN_MISMATCH'
  /**
   * The pasted document states an older edition than the host published. An edition only moves
   * forward, so the paste is refused instead of opening the draft behind its published revision.
   */
  | 'STALE_EDITION';

/**
 * Every reason an authoring store refuses a change, as the tuple a caller names each by.
 *
 * The annotation refuses a name the union does not state, and the repair table below is typed
 * `Record<AuthoringRefusalCode, string>`, so a union member with no row fails typecheck. The two
 * therefore cannot drift, and a gate reads the codes without reaching the table.
 */
export const AUTHORING_REFUSAL_CODES: readonly AuthoringRefusalCode[] = Object.freeze([
  'MALFORMED_COMMAND',
  'UNKNOWN_FIELD',
  'UNKNOWN_OPTION',
  'MISSING_OPTION_DOMAIN',
  'UNKNOWN_MESSAGE',
  'UNDECLARED_LOCALE',
  'INVALID_LOCALE',
  'UNKNOWN_RULE',
  'UNKNOWN_GATE',
  'UNKNOWN_SCREEN',
  'UNKNOWN_DATASET',
  'UNKNOWN_CONTEXT_ROOT',
  'UNREPRESENTABLE_EXPRESSION',
  'DUPLICATE_ID',
  'PUBLISHED_FIELD',
  'ALREADY_DEPRECATED',
  'UNKNOWN_LAYOUT',
  'INVALID_STRUCTURE',
  'UNKNOWN_PROPERTY',
  'C11_VIOLATION',
  'INVALID_LAYOUT',
  'COLUMN_OVERFLOW',
  'UNKNOWN_TABLE',
  'UNKNOWN_ROW',
  'UNKNOWN_COLUMN',
  'INVALID_CELL',
  'DUPLICATE_KEY',
  'INVALID_ROW',
  'INVALID_COLUMNS',
  'INVALID_TABLE',
  'DATASET_PIN_MISMATCH',
  'STALE_EDITION',
]);

/** One refused change, at the document location that caused it, with the repair stated. */
export interface AuthoringRefusal {
  readonly code: AuthoringRefusalCode;
  /** The document path the refusal is about, or `#` when the command itself is malformed. */
  readonly path: string;
  /** The concrete cause, kept verbatim so a host reports or logs it unchanged. */
  readonly detail: string;
  /** What to do instead, in one sentence. */
  readonly repair: string;
  /**
   * The row a dataset refusal is about, when the command named one. A host can focus the grid on
   * it instead of parsing the detail; a schema refusal states none.
   */
  readonly rowId?: string;
  /**
   * The composite key of the row a dataset refusal is about, as its canonical JSON text. A row is
   * identified for an author by what it is keyed by, so the refusal states it beside the id.
   */
  readonly rowKey?: string;
  /**
   * The column a dataset refusal is about, when a cell is at fault. The detail names it too; the
   * structured member is what a grid scrolls to.
   */
  readonly column?: string;
}

/**
 * The repair each refusal states, keyed by the closed code union.
 *
 * A caller never spells a repair itself: `authoringRefusal` reads this table, and the gate in
 * `__tests__/authoring.test.ts` fails when a code is added without an imperative row or when
 * two codes would read the same.
 */
export const AUTHORING_REFUSAL_REPAIRS: Readonly<Record<AuthoringRefusalCode, string>> =
  Object.freeze({
    MALFORMED_COMMAND: 'Try the action again. If it keeps failing, reload the page.',
    UNKNOWN_FIELD: 'Add the question first, then choose it here.',
    UNKNOWN_OPTION:
      'name an option `code` the field’s own `options` declares, or add the option first',
    MISSING_OPTION_DOMAIN:
      'state `options` with at least one code and label, or an `optionSource`, in the same command that adds the field; a chooser or a rating with no domain offers the user nothing to choose',
    UNKNOWN_RULE: 'name a `ruleId` the document declares, or add the rule first',
    UNKNOWN_GATE: 'name a `ruleId` whose `kind` is `gate`, or add the gate first',
    UNKNOWN_SCREEN: 'name a `ruleId` whose `kind` is `screen`, or add the screen first',
    UNKNOWN_DATASET: 'name a `tableId` the document pins with `pinDataset`, or pin it first',
    UNKNOWN_CONTEXT_ROOT:
      'name a `path` the document declares in `context.roots`, or declare it with `setContextRoot` first',
    UNREPRESENTABLE_EXPRESSION:
      'state the rule as source, or build the visual form from declarations this draft holds: a declared field or context root, and `$it` only on an item-scoped rule',
    UNKNOWN_MESSAGE:
      'write the text of a message key the document names (`addField`, `addOption` and `addRule` mint one) or of a key `messages` already holds; a text nothing renders is unreachable and reserves the slot',
    UNDECLARED_LOCALE: 'Add this language under Languages before you translate it.',
    INVALID_LOCALE:
      'write a language as a canonical locale tag such as `en`, `pt-BR` or `es-419`; a language name like `Spanish` is not a tag',
    DUPLICATE_ID:
      'choose an unused `fieldId` (`suggestFieldId` mints one), rule id, option code, step id, message key or placement; retire an existing field with `deprecateField` instead of replacing it',
    PUBLISHED_FIELD:
      'retire the field with `deprecateField`, advance the edition with `setSchemaVersion`, and add a new `fieldId`; published declarations keep what a device reads',
    ALREADY_DEPRECATED: 'take no action; the field or option is already retired',
    UNKNOWN_LAYOUT:
      'name an index path into the document’s `layout` tree, as `[0, 1]` for the second child of the first node',
    INVALID_STRUCTURE: 'Fix the value the checker named.',
    UNKNOWN_PROPERTY:
      'remove the member the node does not declare, or spell the one the contract names',
    C11_VIOLATION:
      'move `visibleWhen` to a section, callout, sop_block, summary_card or instruction-only step; a group, wizard or data-bearing step cannot be hidden conditionally',
    INVALID_LAYOUT:
      'place the node where the layout grammar admits it: a step only inside a wizard, a wizard only at the top level, and a field under a container',
    COLUMN_OVERFLOW: 'Give the group more columns, or make this question narrower.',
    UNKNOWN_TABLE:
      'dispatch the command to the store that holds this `tableId`, or start the table with `createDatasetTable`',
    UNKNOWN_ROW: 'name a `rowId` the table holds, or add the row with `addDatasetRow` first',
    UNKNOWN_COLUMN:
      'name a `columnId` the table declares, or declare it with `setDatasetColumns` first',
    INVALID_CELL:
      'write the cell as its column’s primitive spells it: text, a boolean, a canonical integer, canonical decimal text, a money object, a `{ value, unit }` quantity, an existing ISO civil date or a fixed-millisecond instant',
    DUPLICATE_KEY:
      'choose a key no other row states; under `FIRST` and `COLLECT` a repeated key is legal, so change the policy with `setDatasetHitPolicy` if two rows are meant to share one',
    INVALID_ROW:
      'state the row the table kind expects: a lookup row has an `output` and no `outcome`, a decision row has an `outcome`, and a `PASS` row also has an `output`',
    INVALID_COLUMNS:
      'declare at least one `key` column, name each `columnId` once, and remove the rows with `removeDatasetRow` before changing the key or output columns they are addressed by',
    INVALID_TABLE:
      'send the command that fits this table: `setDatasetValues` writes a `set`, the row commands write a `lookup` or `decision_table`, and only a `data` table states an effective range',
    DATASET_PIN_MISMATCH:
      'publish the schema against the version and digest the rows now state (`pinDataset` names the version and the artifact pins the digest), or advance `tableVersion` so the edit is a new edition',
    STALE_EDITION:
      'state the published edition or a later one: an edition only moves forward, and the host owns the number it published',
  });

function repairFor(code: AuthoringRefusalCode): string {
  return AUTHORING_REFUSAL_REPAIRS[code];
}

/** A refusal with its repair filled in from the code, so a host never spells a repair itself. */
export function authoringRefusal(
  code: AuthoringRefusalCode,
  path: string,
  detail: string,
): AuthoringRefusal {
  return { code, path, detail, repair: repairFor(code) };
}

/** The row and column a dataset refusal is about, when the command named one. */
export interface DatasetRefusalSubject {
  readonly rowId?: string;
  /** The row’s composite key, as its canonical JSON text. */
  readonly rowKey?: string;
  readonly column?: string;
}

/**
 * A dataset refusal: the same shape a schema refusal states, with the row and column an author
 * repairs named structurally as well as in the detail.
 *
 * A grid focuses the cell `column` names and the row `rowId` names; a host that only logs reads the
 * detail, which states both. `exactOptionalPropertyTypes` means the subject members are spread only
 * when the subject stated them, so an absent one is absent rather than `undefined`.
 */
export function datasetRefusal(
  code: AuthoringRefusalCode,
  path: string,
  detail: string,
  subject: DatasetRefusalSubject = {},
): AuthoringRefusal {
  const { rowId, rowKey, column } = subject;
  return {
    code,
    path,
    detail,
    repair: repairFor(code),
    ...(rowId === undefined ? {} : { rowId }),
    ...(rowKey === undefined ? {} : { rowKey }),
    ...(column === undefined ? {} : { column }),
  };
}

/**
 * The diagnostic codes one JSON table document can compile to.
 *
 * `compileDataset` also reads CSV, which states `INVALID_HEADER` and `CSV_BOUNDS`, and
 * `compileDatasetInstallation` states `OVERLAPPING_WINDOW` for a set of individually valid tables.
 * Neither door is this store's: `checkDatasetCandidate` and `readDatasetDocument` compile one JSON
 * table, so the refusal mapping is total over these seven codes and never sees the other three.
 */
type DatasetDocumentDiagnosticCode = Exclude<
  DatasetDiagnosticCode,
  'INVALID_HEADER' | 'CSV_BOUNDS' | 'OVERLAPPING_WINDOW'
>;

function isDatasetDocumentDiagnosticCode(
  code: DatasetDiagnosticCode,
): code is DatasetDocumentDiagnosticCode {
  return code !== 'INVALID_HEADER' && code !== 'CSV_BOUNDS' && code !== 'OVERLAPPING_WINDOW';
}

/**
 * The dataset compiler's verdict as the store's refusal.
 *
 * The compiler is the only authority on a dataset's structure, so this maps its answer and nothing
 * else. A row diagnostic is a 1-based table row rather than an id, and its detail already names the
 * row it found; the declared column travels structurally because the diagnostic states it. The code
 * is the compiler's own reason: a duplicate identifier or key stays that reason, an uncanonical
 * cell stays `INVALID_CELL`, and a table-level semantic or bounds complaint is the candidate's structure.
 */
export function datasetDiagnosticRefusal(diagnostic: DatasetDiagnostic): AuthoringRefusal {
  const subject: DatasetRefusalSubject =
    diagnostic.column === undefined ? {} : { column: diagnostic.column };
  const code = diagnostic.code;
  if (!isDatasetDocumentDiagnosticCode(code)) {
    // A single-table JSON compile is the only producer this mapping serves, so a CSV or
    // installation code is a caller defect rather than a refusal to state.
    throw new Error(`a single-table dataset compile cannot state the \`${code}\` diagnostic`);
  }
  switch (code) {
    case 'DUPLICATE_IDENTIFIER':
      return datasetRefusal('DUPLICATE_ID', diagnostic.path, diagnostic.detail, subject);
    case 'DUPLICATE_KEY':
      return datasetRefusal('DUPLICATE_KEY', diagnostic.path, diagnostic.detail, subject);
    case 'INVALID_CELL':
      return datasetRefusal('INVALID_CELL', diagnostic.path, diagnostic.detail, subject);
    case 'INVALID_ROW':
      return datasetRefusal('INVALID_ROW', diagnostic.path, diagnostic.detail, subject);
    case 'DATASET_BOUNDS':
    case 'DATASET_INVALID':
    case 'JSON_INGEST_ERROR':
      return datasetRefusal('INVALID_STRUCTURE', diagnostic.path, diagnostic.detail, subject);
    default:
      return assertNever(code);
  }
}

/**
 * The refusal one closed-shape diagnostic earns, decided by the keyword that produced it.
 *
 * The closed metaschema is the only authority on what a document may contain, so this maps its
 * answer and nothing else: a member the node does not declare is `UNKNOWN_PROPERTY` (an author
 * can remove it), and every other failing keyword is `INVALID_STRUCTURE` (an author repairs the
 * value the detail names). Both the candidate gate and the document reader report through it, so a
 * member an edit would write and a member a stored draft carries are refused in one vocabulary.
 */
export function closedShapeRefusal(diagnostic: SchemaDiagnostic): AuthoringRefusal {
  return diagnostic.keyword === 'unevaluatedProperties' ||
    diagnostic.keyword === 'additionalProperties'
    ? authoringRefusal('UNKNOWN_PROPERTY', diagnostic.path, diagnostic.detail)
    : authoringRefusal('INVALID_STRUCTURE', diagnostic.path, diagnostic.detail);
}

/** Maximum Unicode code points preserved when echoing an untrusted identifier or kind in refusals. */
const MAX_REFUSAL_LABEL_CODE_POINTS = 64;

/** Maximum declared options listed inline in an option-domain refusal before summarizing. */
const MAX_REFUSAL_LIST_ITEMS = 12;

/**
 * Truncates an untrusted refusal label to `MAX_REFUSAL_LABEL_CODE_POINTS` Unicode code points
 * plus `...` without splitting UTF-16 surrogate pairs.
 */
export function boundedRefusalLabel(text: string): string {
  if (text.length <= MAX_REFUSAL_LABEL_CODE_POINTS) return text;
  let offset = 0;
  let count = 0;
  while (offset < text.length && count < MAX_REFUSAL_LABEL_CODE_POINTS) {
    const cp = text.codePointAt(offset);
    offset += cp !== undefined && cp > 0xffff ? 2 : 1;
    count += 1;
  }
  if (offset >= text.length) return text;
  return `${text.slice(0, offset)}...`;
}

/** Formats declared option codes as bounded backtick labels, capping inline entries at 12. */
export function boundedOptionDomain(options: readonly AuthoringOption[]): string {
  const shown = options
    .slice(0, MAX_REFUSAL_LIST_ITEMS)
    .map((declared) => `\`${boundedRefusalLabel(String(declared.code))}\``)
    .join(', ');
  if (options.length <= MAX_REFUSAL_LIST_ITEMS) return shown;
  return `${shown}, and ${String(options.length - MAX_REFUSAL_LIST_ITEMS)} more`;
}
