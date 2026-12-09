import Papa from 'papaparse';
import {
  AxiomError,
  DEFAULT_EVIDENCE_TIER,
  IDENTIFIER_PATTERN,
  JsonIngestError,
  assertNever,
  compareCodePoints,
  isTier,
  isWireValue,
  parsePlainDate,
  parseRestrictedJson,
  sameWireValue,
  toContextRootKey,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ContextRoot,
  Primitive,
  Tier,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { parseCanonicalScalarCell } from '../csv/scalar.js';
import type { CellResult, CsvScalarPrimitive } from '../csv/scalar.js';
import { nonTextSourceDetail } from '../ingest/document.js';
import {
  MAX_CELL_BYTES,
  MAX_COLUMNS,
  MAX_DATA_ROWS,
  MAX_INPUT_BYTES,
  exceedsUtf8Bytes,
  utf8Crossing,
} from '../csv/limits.js';
import type {
  Scenario,
  ScenarioAssertion,
  ScenarioSuiteDocument,
  ScenarioSuiteParse,
} from './document.js';
import { validateReferences } from './references.js';
import type { ScenarioDiagnostic } from './report.js';
import { isOutcome, isVectorScreenOutcome } from './vocabulary.js';

/**
 * A flat scenario matrix, read as the closed suite the runner already executes.
 *
 * A business analyst authors cases in a spreadsheet, one row per scenario and one column per
 * fact. This module translates between that grid and `ScenarioSuiteDocument`: it owns the
 * locked header families, the cell grammar, the RFC 4180 export and the application of the
 * bounds declared in `csv/limits.ts`. It holds no runner, classifier or coverage rule — the
 * parsed suite goes to the same `runScenarioSuite` a JSON suite does — and it parses no
 * expression: the AST authority stays the compiler's `parseExpr`.
 *
 * The dialect is deliberately narrow and never coercive. An empty value cell is *absent*; the
 * exact text `null` is the wire null; a text value is a JSON string literal, so `""`, `"null"`
 * and `"001"` are three different strings; a number, date or instant is its canonical
 * spelling and nothing else. A shape the grid cannot carry — a nested record, an array, money,
 * an attachment, a redaction, a capability, a row-key assertion — is refused with the JSON
 * suite named as the alternative rather than approximated.
 */

/** The tag a tagged expectation cell starts with. */
const OUTCOME_TAG = 'outcome:';
const SCREEN_TAG = 'screen:';
const VALUE_TAG = 'value:';

/** The characters a spreadsheet reads as the start of a formula or a line. */
const FORMULA_LEADS: ReadonlySet<string> = new Set(['=', '+', '-', '@', '\t', '\r']);

function diagnostic(
  path: string,
  detail: string,
  code: ScenarioDiagnostic['code'] = 'SCENARIOS_INVALID',
): ScenarioDiagnostic {
  return { code, path, detail };
}

function boundsExceeded(path: string, detail: string): ScenarioDiagnostic {
  return diagnostic(path, detail, 'CSV_BOUNDS');
}

/** One column of the matrix, resolved against the artifact while the header is read. */
type ScenarioColumn = { readonly header: string; readonly cell: number } & (
  | { readonly kind: 'caseId' }
  | { readonly kind: 'tier' }
  | { readonly kind: 'recordDate' }
  | {
      readonly kind: 'value';
      readonly field: CompiledField;
      readonly primitive: CsvScalarPrimitive;
    }
  | { readonly kind: 'context'; readonly rootPath: string; readonly primitive: CsvScalarPrimitive }
  | { readonly kind: 'rule'; readonly rule: CompiledRule }
  | { readonly kind: 'gateItem'; readonly ruleId: string; readonly itemId: string }
  | {
      readonly kind: 'computed';
      readonly fieldId: string;
      readonly primitive: CsvScalarPrimitive;
    }
  | { readonly kind: 'hidden'; readonly fieldId: string }
);

/** The artifact facts the header and cell grammars read, indexed once per parse. */
interface ScenarioIndex {
  /** The declared top-level fields, by the id a `value.` column names. */
  readonly fields: ReadonlyMap<string, CompiledField>;
  /** The declared context roots, by the path a `context.` column names. */
  readonly roots: ReadonlyMap<string, ContextRoot>;
  readonly rules: ReadonlyMap<string, CompiledRule>;
}

function indexOf(schema: CompiledSchema): ScenarioIndex {
  return {
    fields: new Map(schema.fields.map((field) => [field.fieldId, field] as const)),
    roots: new Map(
      (schema.context?.roots ?? []).map((root) => [toContextRootKey(root.path), root] as const),
    ),
    rules: new Map((schema.rules ?? []).map((rule) => [rule.ruleId, rule] as const)),
  };
}

/**
 * A flat scalar admission for a primitive, or the sentence naming the JSON suite that states
 * the shape a cell cannot.
 */
type ScalarAdmission =
  | { readonly kind: 'scalar'; readonly primitive: CsvScalarPrimitive }
  | { readonly kind: 'refused'; readonly detail: string };

function admitPrimitive(primitive: Primitive): ScalarAdmission {
  switch (primitive) {
    case 'string':
    case 'boolean':
    case 'integer':
    case 'decimal':
    case 'date':
    case 'instant':
      return { kind: 'scalar', primitive };
    case 'money':
      return {
        kind: 'refused',
        detail:
          'a money value carries minor units, a currency and a scale, which one cell cannot state; write a JSON suite',
      };
    case 'media_ref':
    case 'signature_ref':
      return {
        kind: 'refused',
        detail: `a \`${primitive}\` value is an object, not a flat cell; write a JSON suite`,
      };
    case 'timeslot':
      return {
        kind: 'refused',
        detail: 'a `timeslot` value names an option, not a flat cell; write a JSON suite',
      };
    case 'time':
      return {
        kind: 'refused',
        detail: 'a `time` value is a clock reading, not a flat cell; write a JSON suite',
      };
    case 'record':
      return {
        kind: 'refused',
        detail: 'a nested record has no flat column; write a JSON suite',
      };
    case 'array':
      return {
        kind: 'refused',
        detail: 'an array value is not a scalar cell; write a JSON suite',
      };
    case 'quantity':
      return {
        kind: 'refused',
        detail: 'a quantity names a unit, not a flat cell; write a JSON suite',
      };
    case 'duration':
      return {
        kind: 'refused',
        detail: 'a duration names a unit, not a flat cell; write a JSON suite',
      };
    case 'address':
    case 'coordinate':
      return {
        kind: 'refused',
        detail: `a \`${primitive}\` value is an object, not a flat cell; write a JSON suite`,
      };
    default:
      return assertNever(primitive);
  }
}

/**
 * The header families a matrix may not state, with the JSON alternative.
 *
 * Each names a shape the closed suite contract carries and a grid cannot, so the refusal
 * points at the format that can instead of accepting a lossy approximation.
 */
const UNSUPPORTED_HEADERS: readonly { readonly family: string; readonly detail: string }[] = [
  {
    family: 'redacted',
    detail: 'a redaction is not a matrix column; write a JSON suite',
  },
  {
    family: 'sessionWrites',
    detail: 'a session write is not a matrix column; write a JSON suite',
  },
  {
    family: 'accessOverlay',
    detail: 'an access overlay is not a matrix column; write a JSON suite',
  },
  {
    family: 'capabilities',
    detail: 'a capability list is not a matrix column; write a JSON suite',
  },
  {
    family: 'datasets',
    detail: 'a table exposure is not a matrix column; write a JSON suite',
  },
  {
    family: 'expect.rows',
    detail: 'a row-key assertion is not a matrix column; write a JSON suite',
  },
];

/** The families a matrix states, named in the refusal for a column outside them. */
const ACCEPTED_HEADERS =
  '`caseId`, `tier`, `recordDate`, `value.<fieldId>`, `context.<rootPath>`, `expect.rule.<ruleId>`, `expect.gate.<ruleId>.<itemId>`, `expect.computed.<fieldId>` or `expect.hidden.<fieldId>`';

/**
 * One cell read as the value its primitive declares.
 *
 * Shared by both directions: the exporter re-reads each cell it writes with this function, so
 * an export whose text would not parse back is refused rather than shipped lossy.
 */
function readScalarCell(text: string, primitive: CsvScalarPrimitive): CellResult {
  if (text === 'null') return { ok: true, value: null };
  if (primitive === 'string') {
    // A text cell is a JSON string literal, so `""`, `"null"` and `"001"` keep their identity
    // instead of collapsing into absent, null and an integer. The cell text itself is never
    // trimmed or rewritten.
    let decoded: unknown;
    try {
      decoded = parseRestrictedJson(text);
    } catch (cause) {
      if (!(cause instanceof JsonIngestError)) throw cause;
      return {
        ok: false,
        detail: `string cells are JSON string literals, for example \`"Ada"\`: ${cause.message}`,
      };
    }
    return typeof decoded === 'string'
      ? { ok: true, value: decoded }
      : {
          ok: false,
          detail: `string cells are JSON string literals, for example \`"Ada"\`; \`${text}\` is not one`,
        };
  }
  return parseCanonicalScalarCell(strippedExportPrefix(text), primitive);
}

/** The characters an export prefixes a `'` to, so a spreadsheet reads the cell as text. */
function isFormulaLead(character: string): boolean {
  return FORMULA_LEADS.has(character);
}

/** A cell's text with the one prefix an export added, or the text unchanged. */
function strippedExportPrefix(text: string): string {
  // A raw cell an export neutralised starts `'` and then a formula lead. A JSON string cell
  // starts with `"`, so a value whose content is `'=1` keeps its own characters: the prefix is
  // only ever removed from the raw numeric cells the exporter writes it for.
  return text.startsWith("'") && isFormulaLead(text.charAt(1)) ? text.slice(1) : text;
}

/** A cell's text as an export writes it: neutralised before RFC 4180 quoting. */
function neutralised(cell: string): string {
  return isFormulaLead(cell.charAt(0)) ? `'${cell}` : cell;
}

/** The resolved column for one header cell, or the reason it is not one. */
function resolveColumn(
  header: string,
  cell: number,
  index: ScenarioIndex,
): ScenarioColumn | ScenarioDiagnostic {
  if (header === 'caseId') return { header, cell, kind: 'caseId' };
  if (header === 'tier') return { header, cell, kind: 'tier' };
  if (header === 'recordDate') return { header, cell, kind: 'recordDate' };

  if (header.startsWith('value.')) {
    const name = header.slice('value.'.length);
    const field = index.fields.get(name);
    if (field === undefined) {
      return diagnostic(
        `$.header[${String(cell)}]`,
        name.includes('.')
          ? `\`${header}\` names a nested member; a matrix states top-level fields only, so write a JSON suite`
          : `the artifact declares no field \`${name}\`; a \`value.\` column names a declared top-level field`,
      );
    }
    const admission = admitPrimitive(field.primitive);
    if (admission.kind === 'refused') {
      return diagnostic(`$.header[${String(cell)}]`, `\`${name}\`: ${admission.detail}`);
    }
    return { header, cell, kind: 'value', field, primitive: admission.primitive };
  }

  if (header.startsWith('context.')) {
    const rootPath = header.slice('context.'.length);
    const root = index.roots.get(rootPath);
    if (root === undefined) {
      const stripped = toContextRootKey(rootPath);
      const prefixHint =
        stripped !== rootPath && index.roots.has(stripped)
          ? `; write the column as \`context.${stripped}\` without repeating \`context.\``
          : '';
      return diagnostic(
        `$.header[${String(cell)}]`,
        rootPath === 'record_date'
          ? '`context.record_date` is the `recordDate` column of the environment, not a record context root'
          : rootPath === 'schema_version'
            ? '`context.schema_version` is the artifact’s own version and cannot be stated per scenario'
            : `the artifact declares no context root \`${rootPath}\`${prefixHint}`,
      );
    }
    const admission = admitPrimitive(root.primitive);
    if (admission.kind === 'refused') {
      return diagnostic(
        `$.header[${String(cell)}]`,
        `context root \`${rootPath}\`: ${admission.detail}`,
      );
    }
    return { header, cell, kind: 'context', rootPath, primitive: admission.primitive };
  }

  if (header.startsWith('expect.rule.')) {
    const ruleId = header.slice('expect.rule.'.length);
    const rule = index.rules.get(ruleId);
    if (rule === undefined) {
      return diagnostic(
        `$.header[${String(cell)}]`,
        `the artifact declares no rule \`${ruleId}\`; an \`expect.rule.\` column names a declared rule`,
      );
    }
    return { header, cell, kind: 'rule', rule };
  }

  if (header.startsWith('expect.gate.')) {
    const parts = header.slice('expect.gate.'.length).split('.');
    const ruleId = parts[0];
    const itemId = parts[1];
    if (parts.length !== 2 || ruleId === undefined || itemId === undefined || itemId === '') {
      return diagnostic(
        `$.header[${String(cell)}]`,
        `\`${header}\` is not a gate item column; name the gate rule and its item as \`expect.gate.<ruleId>.<itemId>\``,
      );
    }
    return { header, cell, kind: 'gateItem', ruleId, itemId };
  }

  if (header.startsWith('expect.computed.')) {
    const fieldId = header.slice('expect.computed.'.length);
    const field = index.fields.get(fieldId);
    if (field === undefined) {
      return diagnostic(
        `$.header[${String(cell)}]`,
        `the artifact declares no field \`${fieldId}\`; an \`expect.computed.\` column names a declared field`,
      );
    }
    const admission = admitPrimitive(field.primitive);
    if (admission.kind === 'refused') {
      return diagnostic(`$.header[${String(cell)}]`, `\`${fieldId}\`: ${admission.detail}`);
    }
    return { header, cell, kind: 'computed', fieldId, primitive: admission.primitive };
  }

  if (header.startsWith('expect.hidden.')) {
    return { header, cell, kind: 'hidden', fieldId: header.slice('expect.hidden.'.length) };
  }

  for (const unsupported of UNSUPPORTED_HEADERS) {
    if (header === unsupported.family || header.startsWith(`${unsupported.family}.`)) {
      return diagnostic(`$.header[${String(cell)}]`, unsupported.detail);
    }
  }
  return diagnostic(
    `$.header[${String(cell)}]`,
    `unknown column \`${header}\`; a matrix states ${ACCEPTED_HEADERS}`,
  );
}

/**
 * The record field a writer rule writes, or `undefined` when the rule states no record value.
 *
 * Both directions need this: a `value:` cell is typed by the field the writer produces, and the
 * exporter refuses a suite whose value assertion has no column. A row-scope writer is not one:
 * its value lives on one row of an array, and a matrix states no array at all, so there is no
 * cell a row value could occupy.
 */
function writerFieldOf(rule: CompiledRule, index: ScenarioIndex): CompiledField | undefined {
  if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') return undefined;
  if (rule.scope === 'item') return undefined;
  return rule.fieldId === undefined ? undefined : index.fields.get(rule.fieldId);
}

/** The sentence saying why a rule's value has no cell, or `undefined` when it has one. */
function writerValueRefusal(rule: CompiledRule): string | undefined {
  if (rule.kind !== 'compute' && rule.kind !== 'defaultCompute') {
    return `a \`${rule.kind}\` rule states an outcome, not a value`;
  }
  if (rule.scope === 'item') {
    return 'an item rule writes one value per row, and a matrix states no rows; write a JSON suite';
  }
  return undefined;
}

/** One tagged expectation cell, split at its first `:`. */
type TaggedCell = { readonly tag: string; readonly body: string } | { readonly reason: string };

function splitTag(text: string): TaggedCell {
  const colon = text.indexOf(':');
  if (colon <= 0) {
    return {
      reason: `expectation cells are tagged: \`${OUTCOME_TAG}…\`, \`${SCREEN_TAG}…\` or \`${VALUE_TAG}…\``,
    };
  }
  return { tag: text.slice(0, colon), body: text.slice(colon + 1) };
}

/** The assertion one `expect.rule.` cell states, or the reason it states none. */
function readRuleAssertion(
  text: string,
  rule: CompiledRule,
  index: ScenarioIndex,
): ScenarioAssertion | string {
  const tagged = splitTag(text);
  if ('reason' in tagged) return tagged.reason;
  switch (tagged.tag) {
    case 'outcome': {
      const outcome = tagged.body;
      if (!isOutcome(outcome)) {
        return `\`${OUTCOME_TAG}\` states one of PASS, FAIL, UNKNOWN or DEFERRED`;
      }
      return { kind: 'rule', ruleId: rule.ruleId, observation: { kind: 'outcome', outcome } };
    }
    case 'screen': {
      const outcome = tagged.body;
      if (!isVectorScreenOutcome(outcome)) {
        return `\`${SCREEN_TAG}\` states one of SCREEN_PASS, SCREEN_FAIL or SCREEN_REFER`;
      }
      return { kind: 'rule', ruleId: rule.ruleId, observation: { kind: 'screen', outcome } };
    }
    case 'value': {
      const noValue = writerValueRefusal(rule);
      if (noValue !== undefined) return noValue;
      const field = writerFieldOf(rule, index);
      if (field === undefined) {
        return `\`${rule.ruleId}\` names no declared field, so no column states its value`;
      }
      const admission = admitPrimitive(field.primitive);
      if (admission.kind === 'refused') return admission.detail;
      const cell = readScalarCell(tagged.body, admission.primitive);
      if (!cell.ok) return cell.detail;
      return {
        kind: 'rule',
        ruleId: rule.ruleId,
        observation: { kind: 'value', value: cell.value },
      };
    }
    default:
      return `unknown expectation tag \`${tagged.tag}\`; rule expectations are \`${OUTCOME_TAG}\`, \`${SCREEN_TAG}\` or \`${VALUE_TAG}\``;
  }
}

/** The assertion one `expect.gate.` cell states, or the reason it states none. */
function readGateItemAssertion(
  text: string,
  ruleId: string,
  itemId: string,
): ScenarioAssertion | string {
  const tagged = splitTag(text);
  if ('reason' in tagged) return tagged.reason;
  if (tagged.tag !== 'outcome') {
    return 'a gate item states an outcome, so its cell is `outcome:PASS`';
  }
  if (!isOutcome(tagged.body)) {
    return `\`${OUTCOME_TAG}\` states one of PASS, FAIL, UNKNOWN or DEFERRED`;
  }
  return {
    kind: 'gateItem',
    ruleId,
    itemId,
    observation: { kind: 'outcome', outcome: tagged.body },
  };
}

/**
 * The assertion one `expect.computed.` cell states, or the reason it states none.
 *
 * The primitive is the admitted one the column already resolved, so this reader cannot be
 * called for a field a flat cell cannot state.
 */
function readComputedAssertion(
  text: string,
  fieldId: string,
  primitive: CsvScalarPrimitive,
): ScenarioAssertion | string {
  const tagged = splitTag(text);
  if ('reason' in tagged) return tagged.reason;
  if (tagged.tag !== 'value') {
    return 'a computed value is stated as `value:<typed value>`';
  }
  const cell = readScalarCell(tagged.body, primitive);
  if (!cell.ok) return cell.detail;
  return { kind: 'computed', fieldId, expected: cell.value };
}

/** The assertion one `expect.hidden.` cell states, or the reason it states none. */
function readHiddenAssertion(text: string, fieldId: string): ScenarioAssertion | string {
  if (text === 'true') return { kind: 'fieldHidden', fieldId };
  if (text === 'false') return { kind: 'fieldVisible', fieldId };
  return 'hidden cells are `true` (assert the field hidden) or `false` (assert it visible)';
}

/** The path and detail of one cell refusal, naming the row and the column. */
function cellRefusal(rowNumber: number, header: string, detail: string): ScenarioDiagnostic {
  return diagnostic(`$.rows[${String(rowNumber - 1)}]['${header}']`, detail);
}

/**
 * One scenario read from one row, or the diagnostics that stopped it.
 *
 * A cell that is empty states nothing for `value.` and `context.` (absent) or `expect.` (no
 * assertion). The structural `caseId`, `tier` and `recordDate` cells are never empty. The exact
 * text `null` is the wire null in a value cell.
 */
function readRow(
  cells: readonly string[],
  columns: readonly ScenarioColumn[],
  header: readonly string[],
  index: ScenarioIndex,
  rowNumber: number,
  seenCaseIds: Set<string>,
): { readonly scenario: Scenario } | { readonly diagnostics: readonly ScenarioDiagnostic[] } {
  const diagnostics: ScenarioDiagnostic[] = [];
  const refuse = (column: ScenarioColumn, detail: string): void => {
    diagnostics.push(cellRefusal(rowNumber, column.header, detail));
  };
  if (cells.length !== header.length) {
    // The width is the row's fact, so the path stays on the row; the column names the cell to fix
    // — the first the row does not state, or the first it states past the header.
    const firstMissing = cells.length < header.length ? header[cells.length] : undefined;
    const firstExtra = cells.length > header.length ? cells[header.length] : undefined;
    const where =
      firstMissing === undefined
        ? firstExtra === undefined
          ? ''
          : `; the first cell past the header is ${JSON.stringify(firstExtra)} in column ${String(header.length + 1)}`
        : `; the first missing column is \`${firstMissing}\` (column ${String(cells.length + 1)})`;
    diagnostics.push(
      diagnostic(
        `$.rows[${String(rowNumber - 1)}]`,
        `row ${String(rowNumber)} carries ${String(cells.length)} cells for ${String(header.length)} columns${where}`,
      ),
    );
    return { diagnostics };
  }
  for (const [position, cell] of cells.entries()) {
    if (!exceedsUtf8Bytes(cell, MAX_CELL_BYTES)) continue;
    // The bound is stated before the cell is read: a 64 KiB value would otherwise be parsed
    // into a record the run could not publish and the terminal could not print.
    diagnostics.push(
      boundsExceeded(
        `$.rows[${String(rowNumber - 1)}]['${header[position] ?? ''}']`,
        `row ${String(rowNumber)}, column \`${header[position] ?? ''}\`: the cell exceeds the ${String(MAX_CELL_BYTES)}-byte limit`,
      ),
    );
  }
  if (diagnostics.length > 0) return { diagnostics };

  const values: Record<string, WireValue> = {};
  const context: Record<string, WireValue> = {};
  const assertions: ScenarioAssertion[] = [];
  let caseId: string | undefined;
  let tier: Tier | undefined;
  let recordDate: string | undefined;
  let stated = 0;

  for (const column of columns) {
    const text = cells[column.cell] ?? '';
    switch (column.kind) {
      case 'caseId': {
        if (text === '') {
          refuse(column, `row ${String(rowNumber)} states no \`caseId\``);
          break;
        }
        if (!IDENTIFIER_PATTERN.test(text)) {
          refuse(
            column,
            `\`${text}\` is not a case id: an id starts with a lower-case letter and carries lower-case letters, digits and underscores`,
          );
          break;
        }
        caseId = text;
        break;
      }
      case 'tier': {
        if (!isTier(text)) {
          refuse(column, 'tier cells are `server` or `client`');
          break;
        }
        tier = text;
        break;
      }
      case 'recordDate': {
        if (text === '') {
          refuse(
            column,
            '`recordDate` is an empty structural cell; state a canonical civil date or omit the column',
          );
          break;
        }
        try {
          parsePlainDate(text);
        } catch (cause) {
          if (!(cause instanceof AxiomError)) throw cause;
          refuse(column, cause.message);
          break;
        }
        recordDate = text;
        break;
      }
      case 'value': {
        if (text === '') break;
        const cell = readScalarCell(text, column.primitive);
        if (!cell.ok) {
          refuse(column, cell.detail);
          break;
        }
        values[column.field.fieldId] = cell.value;
        break;
      }
      case 'context': {
        if (text === '') break;
        const cell = readScalarCell(text, column.primitive);
        if (!cell.ok) {
          refuse(column, cell.detail);
          break;
        }
        context[column.rootPath] = cell.value;
        break;
      }
      case 'rule': {
        if (text === '') break;
        const assertion = readRuleAssertion(text, column.rule, index);
        if (typeof assertion === 'string') {
          refuse(column, assertion);
          break;
        }
        assertions.push(assertion);
        stated += 1;
        break;
      }
      case 'gateItem': {
        if (text === '') break;
        const assertion = readGateItemAssertion(text, column.ruleId, column.itemId);
        if (typeof assertion === 'string') {
          refuse(column, assertion);
          break;
        }
        assertions.push(assertion);
        stated += 1;
        break;
      }
      case 'computed': {
        if (text === '') break;
        const assertion = readComputedAssertion(text, column.fieldId, column.primitive);
        if (typeof assertion === 'string') {
          refuse(column, assertion);
          break;
        }
        assertions.push(assertion);
        stated += 1;
        break;
      }
      case 'hidden': {
        if (text === '') break;
        const assertion = readHiddenAssertion(text, column.fieldId);
        if (typeof assertion === 'string') {
          refuse(column, assertion);
          break;
        }
        assertions.push(assertion);
        stated += 1;
        break;
      }
      default:
        assertNever(column);
    }
  }

  if (caseId !== undefined) {
    if (seenCaseIds.has(caseId)) {
      diagnostics.push(
        diagnostic(
          `$.rows[${String(rowNumber - 1)}]['caseId']`,
          `row ${String(rowNumber)} repeats the case id \`${caseId}\`; each row states its own`,
        ),
      );
    } else {
      seenCaseIds.add(caseId);
    }
  }
  if (diagnostics.length === 0 && stated === 0) {
    diagnostics.push(
      diagnostic(
        `$.rows[${String(rowNumber - 1)}]`,
        `row ${String(rowNumber)} states no assertion; a scenario states at least one \`expect.\` cell`,
      ),
    );
  }
  if (diagnostics.length > 0) return { diagnostics };
  if (caseId === undefined) {
    // The `caseId` column exists and its cell was read, so reaching here means the guard above
    // and this reader disagree about the contract.
    throw new Error('the matrix header has no caseId column');
  }
  return {
    scenario: {
      scenarioId: caseId,
      input: {
        values,
        ...(Object.keys(context).length === 0 ? {} : { context }),
      },
      // The JSON reader starts a scenario at the evidence default tier, so a matrix that states none
      // does too; a client matrix states it per row.
      env: {
        tier: tier ?? DEFAULT_EVIDENCE_TIER,
        ...(recordDate === undefined ? {} : { recordDate }),
      },
      datasets: [],
      assertions,
    },
  };
}

/**
 * Reads one scenario matrix against the artifact it will be judged by.
 *
 * The artifact is needed because a cell's primitive is the field's declaration: a `value.`
 * cell for an integer field is an integer spelling, one for a string field is a JSON string
 * literal. Nothing here evaluates a rule; the suite is handed to `runScenarioSuite` exactly as
 * a JSON suite is, and every reference it names is checked by that runner's own
 * `validateReferences` before a record runs.
 */
export function parseScenarioCsv(text: string, schema: CompiledSchema): ScenarioSuiteParse {
  const nonText = nonTextSourceDetail(text, 'the scenario matrix');
  if (nonText !== undefined) {
    return { ok: false, diagnostics: [diagnostic('$', nonText)] };
  }
  // The bound is read before the byte-order mark is removed: slicing first would materialise a
  // copy of an input that is about to be refused.
  const crossing = utf8Crossing(text, MAX_INPUT_BYTES);
  if (crossing !== undefined) {
    return {
      ok: false,
      diagnostics: [
        boundsExceeded(
          '$',
          `the matrix exceeds the ${String(MAX_INPUT_BYTES)}-byte (8 MiB) input limit at byte ${String(crossing.offset)}`,
        ),
      ],
    };
  }
  // RFC 8259 permits one leading byte-order mark; a spreadsheet may write one.
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const parsed = Papa.parse<string[]>(source, {
    header: false,
    dynamicTyping: false,
    // No record is dropped before its width and `caseId` are checked: even an empty or quoted-empty
    // line is a one-cell row, and a whitespace-only line must not be trimmed into one either.
    skipEmptyLines: false,
    // A matrix is comma-separated by contract; inferring a delimiter from the first line would
    // let a stray semicolon choose the format.
    delimiter: ',',
    // One row past the bound is enough to know it is exceeded, so an 8 MiB file of one-cell
    // rows is refused without first materialising two million records.
    preview: MAX_DATA_ROWS + 2,
  });
  const parseDiagnostics = parsed.errors.map((error) =>
    diagnostic(
      // Papa counts every row from the header, so data row `n` is `row - 1` and its 1-based
      // number is `row`.
      `${error.row === undefined ? '$.rows' : `$.rows[${String(Math.max(error.row - 1, 0))}]`}`,
      `${error.row === undefined ? '' : `row ${String(error.row + 1)}: `}${error.code}: ${error.message}`,
    ),
  );
  if (parseDiagnostics.length > 0) return { ok: false, diagnostics: parseDiagnostics };

  // With empty-line skipping off, Papa represents the final record terminator as one last empty
  // row. Remove exactly that sentinel only when the preview reached the input's end: when it is
  // truncated, a final empty row is real input and the row bound below must see it.
  const last = parsed.data[parsed.data.length - 1];
  const data =
    !parsed.meta.truncated &&
    (source.endsWith('\n') || source.endsWith('\r')) &&
    last?.length === 1 &&
    last[0] === ''
      ? parsed.data.slice(0, -1)
      : parsed.data;
  const header = data[0];
  if (header === undefined || header.length === 0) {
    return {
      ok: false,
      diagnostics: [diagnostic('$', 'a scenario matrix needs a header row and at least one row')],
    };
  }
  if (header.length > MAX_COLUMNS) {
    return {
      ok: false,
      diagnostics: [
        boundsExceeded(
          `$.header[${String(MAX_COLUMNS)}]`,
          `the matrix declares ${String(header.length)} columns; the limit is ${String(MAX_COLUMNS)}, so column ${String(MAX_COLUMNS + 1)} is the first past it`,
        ),
      ],
    };
  }
  const headerBounds = header.flatMap((name, cell) =>
    exceedsUtf8Bytes(name, MAX_CELL_BYTES)
      ? [
          boundsExceeded(
            `$.header[${String(cell)}]`,
            `the header cell exceeds the ${String(MAX_CELL_BYTES)}-byte limit`,
          ),
        ]
      : [],
  );
  if (headerBounds.length > 0) return { ok: false, diagnostics: headerBounds };
  const rows = data.slice(1);
  if (rows.length === 0) {
    return {
      ok: false,
      diagnostics: [diagnostic('$.rows', 'a scenario matrix needs at least one data row')],
    };
  }
  if (rows.length > MAX_DATA_ROWS) {
    return {
      ok: false,
      diagnostics: [
        boundsExceeded(
          '$.rows',
          `the matrix carries more than ${String(MAX_DATA_ROWS)} data rows; the limit is ${String(MAX_DATA_ROWS)}`,
        ),
      ],
    };
  }

  // A duplicate header is refused before any column is resolved, so two spellings of one
  // column cannot both land and quietly win by position. Case is the normalisation the
  // identifier grammar makes: every declared id is lower-case, so `value.f_A` and `value.f_a`
  // name one column.
  const headerDiagnostics: ScenarioDiagnostic[] = [];
  const exact = new Set<string>();
  const normalised = new Map<string, string>();
  for (const [cell, name] of header.entries()) {
    if (exact.has(name)) {
      headerDiagnostics.push(
        diagnostic(`$.header[${String(cell)}]`, `the header repeats \`${name}\``),
      );
      continue;
    }
    exact.add(name);
    const key = name.toLowerCase();
    const first = normalised.get(key);
    if (first !== undefined) {
      headerDiagnostics.push(
        diagnostic(
          `$.header[${String(cell)}]`,
          `\`${name}\` duplicates \`${first}\` once case is ignored, so one column is named twice`,
        ),
      );
      continue;
    }
    normalised.set(key, name);
  }
  if (headerDiagnostics.length > 0) return { ok: false, diagnostics: headerDiagnostics };

  const index = indexOf(schema);
  const columns: ScenarioColumn[] = [];
  const columnDiagnostics: ScenarioDiagnostic[] = [];
  for (const [cell, name] of header.entries()) {
    const column = resolveColumn(name, cell, index);
    if ('code' in column) columnDiagnostics.push(column);
    else columns.push(column);
  }
  if (!columns.some((column) => column.kind === 'caseId')) {
    columnDiagnostics.push(
      diagnostic('$.header', 'a scenario matrix needs a `caseId` column, one id per row'),
    );
  }
  if (columnDiagnostics.length > 0) return { ok: false, diagnostics: columnDiagnostics };

  const seenCaseIds = new Set<string>();
  const scenarios: Scenario[] = [];
  for (const [position, cells] of rows.entries()) {
    const row = readRow(cells, columns, header, index, position + 1, seenCaseIds);
    if ('diagnostics' in row) columnDiagnostics.push(...row.diagnostics);
    else scenarios.push(row.scenario);
  }
  if (columnDiagnostics.length > 0) return { ok: false, diagnostics: columnDiagnostics };

  const suite: ScenarioSuiteDocument = { suiteVersion: 1, defaults: {}, scenarios };
  // The runner's own reference check is the one authority for what a suite may name, so a
  // matrix cannot produce a document it would refuse. The paths it states are the scenario
  // paths an author reads in a JSON suite; the cell-level refusals above already name the
  // spreadsheet coordinate.
  const references = validateReferences(schema, suite);
  if (references.length > 0) return { ok: false, diagnostics: references };
  return { ok: true, suite };
}

/** A scenario matrix's text, or the reasons the suite it names cannot be one. */
export type ScenarioCsvExport =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly diagnostics: readonly ScenarioDiagnostic[] };

/** The cell text one wire value has under its declared primitive, or the refusal. */
function encodeScalarCell(
  value: WireValue,
  primitive: CsvScalarPrimitive,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly detail: string } {
  const text = ((): string | undefined => {
    if (value === null) return 'null';
    switch (primitive) {
      case 'string':
        return typeof value === 'string' ? JSON.stringify(value) : undefined;
      case 'boolean':
        return typeof value === 'boolean' ? (value ? 'true' : 'false') : undefined;
      case 'integer':
        return typeof value === 'number' ? String(value) : undefined;
      case 'decimal':
      case 'date':
      case 'instant':
        return typeof value === 'string' ? value : undefined;
      case 'quantity':
        // A quantity is a `{ value, unit }` pair; a flat cell cannot carry both members.
        return undefined;
      default:
        return assertNever(primitive);
    }
  })();
  if (text === undefined) {
    return { ok: false, detail: `the value is not a canonical \`${primitive}\`` };
  }
  // The export re-reads what it wrote: a suite the row would not parse back is refused here
  // rather than shipped as a file that loses a value.
  const read = readScalarCell(text, primitive);
  if (!read.ok) return { ok: false, detail: read.detail };
  if (!sameWireValue(read.value, value)) {
    return { ok: false, detail: `the value is not a canonical \`${primitive}\`` };
  }
  return { ok: true, text };
}

/** The tagged `value:` body for one expectation, or the refusal. */
function encodeTaggedValue(
  value: WireValue,
  primitive: CsvScalarPrimitive,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly detail: string } {
  const encoded = encodeScalarCell(value, primitive);
  return encoded.ok ? { ok: true, text: `${VALUE_TAG}${encoded.text}` } : encoded;
}

/** One cell of one scenario, keyed by the header it belongs to. */
type ScenarioCells = ReadonlyMap<string, string>;

/**
 * The one row a scenario writes, or the reasons its facts have no cell.
 *
 * A suite that states a description, a defaults block, an overlay, a capability, a table
 * exposure, a redaction or a session write has no column for it; so does an assertion kind
 * the locked families do not name. Exporting it would drop a fact the suite holds, so the
 * exporter refuses and points at the JSON suite that states it.
 */
function cellsOfScenario(
  scenario: Scenario,
  scenarioPath: string,
  index: ScenarioIndex,
): { readonly cells: ScenarioCells } | { readonly diagnostics: readonly ScenarioDiagnostic[] } {
  const diagnostics: ScenarioDiagnostic[] = [];
  const refuse = (path: string, detail: string): void => {
    diagnostics.push(diagnostic(path, detail));
  };
  if (scenario.description !== undefined) {
    refuse(
      `${scenarioPath}.description`,
      'a description is not a matrix column; write a JSON suite',
    );
  }
  if (scenario.datasets.length > 0) {
    refuse(
      `${scenarioPath}.given.datasets`,
      'a table exposure is not a matrix column; write a JSON suite',
    );
  }
  const { env, input } = scenario;
  if (input.overlay !== undefined) {
    refuse(
      `${scenarioPath}.given.accessOverlay`,
      'an access overlay is not a matrix column; write a JSON suite',
    );
  }
  if (env.capabilities !== undefined) {
    refuse(
      `${scenarioPath}.given.capabilities`,
      'a capability list is not a matrix column; write a JSON suite',
    );
  }
  if (env.accessVersion !== undefined) {
    refuse(
      `${scenarioPath}.given.accessVersion`,
      'an access version belongs to an access overlay; write a JSON suite',
    );
  }
  if (env.lookup !== undefined) {
    refuse(
      `${scenarioPath}.given.lookup`,
      'a lookup store is a run-time port, not a matrix column',
    );
  }
  if (input.access !== undefined) {
    refuse(
      `${scenarioPath}.given.access`,
      'an access projection is not a matrix column; write a JSON suite',
    );
  }
  if (input.redacted !== undefined) {
    refuse(
      `${scenarioPath}.given.redacted`,
      'a redaction is not a matrix column; write a JSON suite',
    );
  }
  if (input.sessionWrites !== undefined) {
    refuse(
      `${scenarioPath}.given.sessionWrites`,
      'a session write is not a matrix column; write a JSON suite',
    );
  }
  if (input.context !== undefined && Object.keys(input.context).length === 0) {
    refuse(
      `${scenarioPath}.given.context`,
      'an empty context object has no matrix column; write a JSON suite',
    );
  }

  const cells = new Map<string, string>();
  const put = (header: string, text: string): void => {
    if (cells.has(header)) {
      refuse(
        scenarioPath,
        `two expectations of this scenario share the \`${header}\` column, so one matrix row cannot carry both`,
      );
      return;
    }
    cells.set(header, text);
  };
  cells.set('caseId', scenario.scenarioId);
  if (env.tier === 'client') cells.set('tier', 'client');
  if (env.recordDate !== undefined) cells.set('recordDate', env.recordDate);

  for (const [fieldId, value] of Object.entries(input.values)) {
    if (!isWireValue(value)) {
      refuse(`${scenarioPath}.given.values.${fieldId}`, 'the value is not a canonical wire value');
      continue;
    }
    const field = index.fields.get(fieldId);
    if (field === undefined) {
      refuse(
        `${scenarioPath}.given.values.${fieldId}`,
        `the artifact declares no field \`${fieldId}\``,
      );
      continue;
    }
    const admission = admitPrimitive(field.primitive);
    if (admission.kind === 'refused') {
      refuse(`${scenarioPath}.given.values.${fieldId}`, admission.detail);
      continue;
    }
    const encoded = encodeScalarCell(value, admission.primitive);
    if (!encoded.ok) {
      refuse(`${scenarioPath}.given.values.${fieldId}`, encoded.detail);
      continue;
    }
    put(`value.${fieldId}`, encoded.text);
  }

  for (const [rootPath, value] of Object.entries(input.context ?? {})) {
    if (!isWireValue(value)) {
      refuse(
        `${scenarioPath}.given.context.${rootPath}`,
        'the value is not a canonical wire value',
      );
      continue;
    }
    const root = index.roots.get(rootPath);
    if (root === undefined) {
      refuse(
        `${scenarioPath}.given.context.${rootPath}`,
        `the artifact declares no context root \`${rootPath}\``,
      );
      continue;
    }
    const admission = admitPrimitive(root.primitive);
    if (admission.kind === 'refused') {
      refuse(`${scenarioPath}.given.context.${rootPath}`, admission.detail);
      continue;
    }
    const encoded = encodeScalarCell(value, admission.primitive);
    if (!encoded.ok) {
      refuse(`${scenarioPath}.given.context.${rootPath}`, encoded.detail);
      continue;
    }
    put(`context.${rootPath}`, encoded.text);
  }

  for (const [assertionIndex, assertion] of scenario.assertions.entries()) {
    const assertionPath = `${scenarioPath}.expect[${String(assertionIndex)}]`;
    switch (assertion.kind) {
      case 'rule': {
        if (assertion.rowKey !== undefined) {
          refuse(assertionPath, 'a row-key assertion is not a matrix column; write a JSON suite');
          break;
        }
        const observation = assertion.observation;
        if (observation.kind === 'outcome') {
          put(`expect.rule.${assertion.ruleId}`, `${OUTCOME_TAG}${observation.outcome}`);
          break;
        }
        if (observation.kind === 'screen') {
          put(`expect.rule.${assertion.ruleId}`, `${SCREEN_TAG}${observation.outcome}`);
          break;
        }
        const rule = index.rules.get(assertion.ruleId);
        const noValue = rule === undefined ? undefined : writerValueRefusal(rule);
        const field = rule === undefined ? undefined : writerFieldOf(rule, index);
        if (noValue !== undefined || field === undefined) {
          refuse(
            assertionPath,
            noValue ??
              `\`${assertion.ruleId}\` names no declared field, so no column states its value`,
          );
          break;
        }
        const admission = admitPrimitive(field.primitive);
        if (admission.kind === 'refused') {
          refuse(assertionPath, admission.detail);
          break;
        }
        const encoded = encodeTaggedValue(observation.value, admission.primitive);
        if (!encoded.ok) {
          refuse(assertionPath, encoded.detail);
          break;
        }
        put(`expect.rule.${assertion.ruleId}`, encoded.text);
        break;
      }
      case 'gateItem': {
        if (assertion.observation.kind !== 'outcome') {
          refuse(assertionPath, 'a gate item states an outcome, not a value or a screen outcome');
          break;
        }
        put(
          `expect.gate.${assertion.ruleId}.${assertion.itemId}`,
          `${OUTCOME_TAG}${assertion.observation.outcome}`,
        );
        break;
      }
      case 'computed': {
        const field = index.fields.get(assertion.fieldId);
        if (field === undefined) {
          refuse(assertionPath, `the artifact declares no field \`${assertion.fieldId}\``);
          break;
        }
        const admission = admitPrimitive(field.primitive);
        if (admission.kind === 'refused') {
          refuse(assertionPath, admission.detail);
          break;
        }
        const encoded = encodeTaggedValue(assertion.expected, admission.primitive);
        if (!encoded.ok) {
          refuse(assertionPath, encoded.detail);
          break;
        }
        put(`expect.computed.${assertion.fieldId}`, encoded.text);
        break;
      }
      case 'fieldHidden':
        put(`expect.hidden.${assertion.fieldId}`, 'true');
        break;
      case 'fieldVisible':
        put(`expect.hidden.${assertion.fieldId}`, 'false');
        break;
      case 'ready':
      case 'fieldRequired':
      case 'fieldMissingRequired':
      case 'fieldDisabled':
      case 'rowFact':
      case 'gateStatus':
      case 'gateOutcome':
      case 'gateUndeterminedItem':
      case 'screenOutcome':
      case 'screenReason':
      case 'exportIncludes':
      case 'exportExcludes':
      case 'exportValue':
      case 'exportRefused':
        refuse(
          assertionPath,
          `a \`${assertion.kind}\` expectation is not a matrix column; write a JSON suite`,
        );
        break;
      default:
        return assertNever(assertion);
    }
  }
  return diagnostics.length > 0 ? { diagnostics } : { cells };
}

/** How one header family sorts relative to another, for a deterministic column order. */
function columnRank(header: string): number {
  if (header === 'caseId') return 0;
  if (header === 'tier') return 1;
  if (header === 'recordDate') return 2;
  if (header.startsWith('value.')) return 3;
  if (header.startsWith('context.')) return 4;
  if (header.startsWith('expect.rule.')) return 5;
  if (header.startsWith('expect.gate.')) return 6;
  if (header.startsWith('expect.computed.')) return 7;
  return 8;
}

/**
 * Writes a suite as a deterministic RFC 4180 matrix.
 *
 * The columns are the union of every scenario's facts in a fixed family order, each family
 * sorted by code point; the rows are the suite's scenarios in order; the line ending is CRLF.
 * A cell whose text begins with a character a spreadsheet reads as a formula is neutralised
 * with one leading `'` before RFC 4180 quoting, and `parseScenarioCsv` removes exactly that
 * prefix from a raw numeric cell, so a negative value round-trips. A text cell is a JSON
 * string literal, which already begins with `"` — a spreadsheet reads it as text, and its
 * contents are never rewritten, so `=1+1` exported and re-imported is still `=1+1`.
 */
export function exportScenarioCsv(
  suite: ScenarioSuiteDocument,
  schema: CompiledSchema,
): ScenarioCsvExport {
  const diagnostics: ScenarioDiagnostic[] = [];
  if (suite.description !== undefined) {
    diagnostics.push(
      diagnostic('$.description', 'a description is not a matrix column; write a JSON suite'),
    );
  }
  if (Object.keys(suite.defaults).length > 0) {
    diagnostics.push(
      diagnostic('$.defaults', 'a defaults block is not a matrix column; write a JSON suite'),
    );
  }
  if (suite.scenarios.length === 0) {
    diagnostics.push(diagnostic('$.scenarios', 'a matrix states at least one scenario'));
  }
  const index = indexOf(schema);
  const headers = new Set<string>();
  const rows: ScenarioCells[] = [];
  for (const [position, scenario] of suite.scenarios.entries()) {
    const row = cellsOfScenario(scenario, `$.scenarios[${String(position)}]`, index);
    if ('diagnostics' in row) {
      diagnostics.push(...row.diagnostics);
      continue;
    }
    for (const header of row.cells.keys()) headers.add(header);
    rows.push(row.cells);
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };

  const ordered = [...headers].sort((left, right) => {
    const byRank = columnRank(left) - columnRank(right);
    return byRank === 0 ? compareCodePoints(left, right) : byRank;
  });
  const table: string[][] = [
    ordered,
    ...rows.map((cells) =>
      ordered.map((header) => {
        // A shared tier column cannot leave a default-tier row's structural cell empty. When no
        // row is a client the column is absent altogether and the reader's default still applies.
        const cell = cells.get(header) ?? (header === 'tier' ? DEFAULT_EVIDENCE_TIER : '');
        return neutralised(cell);
      }),
    ),
  ];
  const text = `${Papa.unparse(table, { newline: '\r\n' })}\r\n`;
  // The document type is not proof that a hand-built suite is closed, and the matrix has bounds
  // and structural rules as well as typed cells. A successful export must never be text this
  // adapter's own reader refuses, so the finished file crosses that same boundary before return.
  const parsed = parseScenarioCsv(text, schema);
  if (!parsed.ok) return { ok: false, diagnostics: parsed.diagnostics };
  return { ok: true, text };
}
