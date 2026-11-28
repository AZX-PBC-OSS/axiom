import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  describeFormState,
  evaluate,
  evaluateReadiness,
  rowKeyToken,
} from '@azx-pbc/axiom-runtime';
import type {
  ArrayCardinality,
  CompiledSchema,
  DecimalScale,
  EvaluationInput,
  FormBlocker,
  FormFieldState,
  FormRowState,
  MediaConstraints,
  Outcome,
  Readiness,
  RequiredStatus,
  RowCountState,
  SubmissionVerdict,
  WithheldReason,
} from '@azx-pbc/axiom-runtime';

/**
 * The validation matrix.
 *
 * Every value bound a field declaration admits is compiled into one artifact and tried against
 * the states a record can be in: a valid reading, an invalid reading, an absent reading, an
 * explicit `null`, a redacted reading and a stored `write_only` reading. A row states the report
 * status, the rule or diagnostic that decided it, the slot path it names, the sentence a reader
 * can act on, the admission verdict, and whether the failure blocks. A bound that silently
 * passes fails the row; a bound off by one fails the boundary row; a rule that names no remedy
 * fails the phrase assertion.
 *
 * The row set is derived from two registries, never from this file's memory of them:
 *
 * - `spec/metaschema/schema.v1.json` `$defs.field` states the members a declaration admits.
 *   `FIELD_MEMBER_INVENTORY` is the full member list, and the inventory test fails when a member
 *   is added or removed. The members this matrix exercises are asserted against it.
 * - `packages/compiler/src/schema/declarations.ts` states the cross-member rules JSON Schema
 *   cannot express (a bound out of order, a member on a primitive that admits none, a unit that
 *   is not a unit code). The compile rows assert those refusals at their exact slot path with
 *   the repair phrase the compiler states.
 *
 * `pattern`, `exclusiveMinimum` and `exclusiveMaximum` are not members of `$defs.field`;
 * `exclusiveMinimum` is admitted only as the positivity keyword of `step`'s number. The matrix
 * proves each is refused as a field member, and exercises a pattern through the `ascii_match`
 * rule the language does admit, so the refusal is not mistaken for an absent validation.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(file: string): unknown {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  return parsed;
}

const METASCHEMA = readJson(path.join(repoRoot, 'spec/metaschema/schema.v1.json'));
if (!isRecord(METASCHEMA)) throw new Error('schema.v1.json is not an object');
const DEFINITIONS = METASCHEMA['$defs'];
if (!isRecord(DEFINITIONS)) throw new Error('schema.v1.json states no $defs');
const FIELD_DEFINITION = DEFINITIONS['field'];
if (!isRecord(FIELD_DEFINITION)) throw new Error('schema.v1.json states no $defs.field');
const FIELD_PROPERTIES = FIELD_DEFINITION['properties'];
if (!isRecord(FIELD_PROPERTIES)) throw new Error('$defs.field states no properties');

/** The admitted members of a field declaration, in the order the metaschema states them. */
const FIELD_MEMBERS: readonly string[] = Object.keys(FIELD_PROPERTIES);

/**
 * The full member inventory, frozen at the time this matrix was written.
 *
 * A bound added to `$defs.field` changes this list and fails the inventory test, which is the
 * point: the new bound must be added to the matrix rather than silently skipped.
 */
const FIELD_MEMBER_INVENTORY: readonly string[] = [
  'fieldId',
  'primitive',
  'currency',
  'scale',
  'units',
  'unit',
  'control',
  'labelKey',
  'descriptionKey',
  'placeholderKey',
  'options',
  'optionSource',
  'rowKey',
  'items',
  'fields',
  'annotations',
  'onHide',
  'covers',
  'required',
  'requiredMessageKey',
  'visibleWhen',
  'requiredWhen',
  'minLength',
  'maxLength',
  'minLengthMessageKey',
  'maxLengthMessageKey',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'minimumMessageKey',
  'maximumMessageKey',
  'step',
  'maxScale',
  'maxScaleMessageKey',
  'requiredTestCases',
  'visibleWhenTestCases',
  'minimumTestCases',
  'maximumTestCases',
  'minLengthTestCases',
  'maxLengthTestCases',
  'accept',
  'minBytes',
  'maxBytes',
  'rowsFrom',
  'rowsFromSource',
];

/** The declaration members this matrix must exercise, as `MODEL-2.1.14`–`MODEL-2.1.27` name them. */
const REQUIRED_VALIDATION_MEMBERS: readonly string[] = [
  'required',
  'requiredWhen',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'maxScale',
  'options',
  'currency',
  'scale',
  'units',
  'unit',
  'rowKey',
  'covers',
  'accept',
  'minBytes',
  'maxBytes',
  'rowsFrom',
];

/** Keywords that look like field bounds and are not admitted at all. */
const REFUSED_KEYWORDS: readonly string[] = ['pattern', 'exclusiveMinimum', 'exclusiveMaximum'];

/** Validation concepts that live in a rule rather than a declaration member. */
const RULE_VALIDATIONS: readonly string[] = ['unique'];

const MESSAGES: Readonly<Record<string, { readonly en: string }>> = {
  'm.req': { en: 'This field is required.' },
  'm.cond': { en: 'This field is required when the toggle is on.' },
  'm.len_min': { en: 'Enter at least 2 characters.' },
  'm.len_max': { en: 'Enter at most 4 characters.' },
  'm.min': { en: 'Enter at least 1.' },
  'm.max': { en: 'Enter at most 3.' },
  'm.dec_min': { en: 'Enter at least 1.5.' },
  'm.dec_max': { en: 'Enter at most 3.5.' },
  'm.scale': { en: 'Use at most 2 decimal places.' },
  'm.pat': { en: 'Use three capital letters.' },
  'm.warn': { en: 'This is a warning only.' },
  'm.red': { en: 'Red' },
  'm.amber': { en: 'Amber' },
  'm.one': { en: 'One' },
  'm.two': { en: 'Two' },
  'm.five': { en: 'Five' },
  'm.unique': { en: 'Each row needs a distinct code.' },
  'm.item': { en: 'The row code is not allowed.' },
  'm.accept': { en: 'Capture a PNG.' },
  'm.rows': { en: 'The row count must match.' },
};

type DocId =
  | 'required'
  | 'required_all'
  | 'conditional'
  | 'scalar'
  | 'decimal_scale'
  | 'money'
  | 'quantity'
  | 'duration'
  | 'duration_options'
  | 'array'
  | 'array_options'
  | 'identity'
  | 'media'
  | 'rows';

interface DocumentSpec {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly exprVersion: number;
  readonly fields: readonly unknown[];
  readonly rules?: readonly unknown[];
  readonly messages: Readonly<Record<string, { readonly en: string }>>;
}

const DOCUMENTS: Readonly<Record<DocId, DocumentSpec>> = {
  required: {
    schemaId: 's_matrix_required',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_req',
        primitive: 'string',
        control: 'text',
        required: true,
        requiredMessageKey: 'm.req',
      },
      { fieldId: 'f_req_warn', primitive: 'string', control: 'text' },
    ],
    rules: [
      {
        ruleId: 'r_req_warn',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_req_warn',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'm.warn',
        expr: 'true',
      },
    ],
  },
  required_all: {
    schemaId: 's_matrix_required_all',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_s',
        primitive: 'string',
        control: 'text',
        required: true,
        requiredMessageKey: 'm.req',
      },
      {
        fieldId: 'f_m',
        primitive: 'money',
        control: 'money',
        currency: 'AUD',
        scale: 2,
        required: true,
        requiredMessageKey: 'm.req',
      },
      {
        fieldId: 'f_q',
        primitive: 'quantity',
        control: 'quantity',
        units: ['sqm', 'lm'],
        scale: 2,
        required: true,
        requiredMessageKey: 'm.req',
      },
      {
        fieldId: 'f_d',
        primitive: 'duration',
        control: 'duration',
        unit: 'minutes',
        required: true,
        requiredMessageKey: 'm.req',
      },
      {
        fieldId: 'f_a',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row' },
        required: true,
        requiredMessageKey: 'm.req',
        fields: [{ fieldId: 'f_row', primitive: 'string', control: 'text' }],
      },
    ],
  },
  conditional: {
    schemaId: 's_matrix_conditional',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      { fieldId: 'f_toggle', primitive: 'boolean', control: 'switch' },
      {
        fieldId: 'f_cond',
        primitive: 'string',
        control: 'text',
        requiredWhen: 'f_toggle == true',
        requiredMessageKey: 'm.cond',
      },
    ],
  },
  scalar: {
    schemaId: 's_matrix_scalar',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_len',
        primitive: 'string',
        control: 'text',
        minLength: 2,
        maxLength: 4,
        minLengthMessageKey: 'm.len_min',
        maxLengthMessageKey: 'm.len_max',
      },
      {
        fieldId: 'f_min',
        primitive: 'integer',
        control: 'integer',
        minimum: 1,
        maximum: 3,
        minimumMessageKey: 'm.min',
        maximumMessageKey: 'm.max',
      },
      {
        fieldId: 'f_dec',
        primitive: 'decimal',
        control: 'decimal',
        minimum: '1.5',
        maximum: '3.5',
        minimumMessageKey: 'm.dec_min',
        maximumMessageKey: 'm.dec_max',
        maxScale: 2,
        maxScaleMessageKey: 'm.scale',
      },
      { fieldId: 'f_warn', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_pat', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_code',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'RED', labelKey: 'm.red' },
          { code: 'AMBER', labelKey: 'm.amber' },
        ],
      },
      {
        fieldId: 'f_num',
        primitive: 'integer',
        control: 'integer',
        options: [
          { code: 1, labelKey: 'm.one' },
          { code: 2, labelKey: 'm.two' },
        ],
      },
      {
        fieldId: 'f_time',
        primitive: 'time',
        control: 'time',
        minimum: '08:00',
        maximum: '17:00',
        minimumMessageKey: 'm.min',
        maximumMessageKey: 'm.max',
      },
      {
        fieldId: 'f_date',
        primitive: 'date',
        control: 'date',
        minimum: '2026-01-01',
        maximum: '2026-12-31',
        minimumMessageKey: 'm.min',
        maximumMessageKey: 'm.max',
      },
      {
        fieldId: 'f_inst',
        primitive: 'instant',
        control: 'datetime',
        minimum: '2026-01-01T00:00:00.000Z',
        maximum: '2026-12-31T23:59:59.000Z',
        minimumMessageKey: 'm.min',
        maximumMessageKey: 'm.max',
      },
    ],
    rules: [
      {
        ruleId: 'r_warn',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_warn',
        severity: 'warn',
        evaluateOn: 'client',
        messageKey: 'm.warn',
        expr: 'empty(f_warn) or f_warn <= 3',
      },
      {
        ruleId: 'r_pat',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_pat',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.pat',
        expr: 'absent(f_pat) or f_pat == null or ascii_match(f_pat, "^[A-Z]{3}$")',
      },
    ],
  },
  decimal_scale: {
    schemaId: 's_matrix_decimal_scale',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_dec',
        primitive: 'decimal',
        control: 'decimal',
        maxScale: 2,
        maxScaleMessageKey: 'm.scale',
      },
    ],
  },
  money: {
    schemaId: 's_matrix_money',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_money',
        primitive: 'money',
        control: 'money',
        currency: 'AUD',
        scale: 2,
        minimum: 100,
        maximum: 300,
        minimumMessageKey: 'm.min',
        maximumMessageKey: 'm.max',
      },
    ],
    rules: [
      {
        ruleId: 'r_money',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_money',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.min',
        expr: 'empty(f_money) or money_minor(f_money) >= 0',
      },
    ],
  },
  quantity: {
    schemaId: 's_matrix_quantity',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_qty',
        primitive: 'quantity',
        control: 'quantity',
        units: ['sqm', 'lm'],
        scale: 2,
        minimum: '1',
        maximum: '10',
        minimumMessageKey: 'm.min',
        maximumMessageKey: 'm.max',
      },
    ],
    rules: [
      {
        ruleId: 'r_qty',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.min',
        expr: 'empty(f_qty) or f_qty.value >= 0',
      },
    ],
  },
  duration: {
    schemaId: 's_matrix_duration',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [{ fieldId: 'f_dur', primitive: 'duration', control: 'duration', unit: 'minutes' }],
    rules: [
      {
        ruleId: 'r_dur',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_dur',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.min',
        expr: 'empty(f_dur) or f_dur.amount >= 0',
      },
    ],
  },
  duration_options: {
    schemaId: 's_matrix_duration_options',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_dur',
        primitive: 'duration',
        control: 'select',
        unit: 'minutes',
        options: [{ code: 5, labelKey: 'm.five' }],
      },
    ],
  },
  array: {
    schemaId: 's_matrix_array',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row' },
        minItems: 1,
        maxItems: 2,
        fields: [
          { fieldId: 'f_row', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_item_code',
            primitive: 'string',
            control: 'select',
            options: [
              { code: 'A', labelKey: 'm.one' },
              { code: 'B', labelKey: 'm.two' },
            ],
          },
        ],
      },
    ],
  },
  array_options: {
    schemaId: 's_matrix_array_options',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row' },
        fields: [
          { fieldId: 'f_row', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_item_code',
            primitive: 'string',
            control: 'select',
            options: [
              { code: 'A', labelKey: 'm.one' },
              { code: 'B', labelKey: 'm.two' },
            ],
          },
        ],
      },
    ],
  },
  identity: {
    schemaId: 's_matrix_identity',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row' },
        fields: [
          { fieldId: 'f_row', primitive: 'string', control: 'text' },
          { fieldId: 'f_item_code', primitive: 'string', control: 'text' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_unique',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_items',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.unique',
        expr: 'is_unique(f_items, f_item_code)',
      },
      {
        ruleId: 'r_item',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_items',
        targetFieldId: 'f_item_code',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.item',
        expr: '$it.f_item_code != "BAD"',
      },
    ],
  },
  media: {
    schemaId: 's_matrix_media',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      {
        fieldId: 'f_media',
        primitive: 'media_ref',
        control: 'media_capture',
        accept: ['image/png'],
        minBytes: 10,
        maxBytes: 100,
      },
    ],
  },
  rows: {
    schemaId: 's_matrix_rows',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [
      { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'string' },
        rowsFrom: 'f_count',
        rowsFromSource: 'f_count',
      },
    ],
  },
};

const ARTIFACTS = new Map<DocId, CompiledSchema>();

/** The compiled artifact for one matrix document, compiled once and shared by every row. */
function artifact(id: DocId): CompiledSchema {
  const cached = ARTIFACTS.get(id);
  if (cached !== undefined) return cached;
  const spec = DOCUMENTS[id];
  const result = compile(JSON.stringify(spec));
  if (!result.ok) {
    throw new Error(
      `${id} did not compile:\n${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
        .join('\n')}`,
    );
  }
  ARTIFACTS.set(id, result.schema);
  return result.schema;
}

/** The authored sentence one rule raises, read from the compiled catalogue. */
function messageSource(schema: CompiledSchema, key: string): string {
  const entry = schema.messages?.[key]?.['en'];
  if (typeof entry === 'string') return entry;
  if (entry !== undefined && typeof entry === 'object') return entry.source;
  throw new Error(`message ${key} is not in the compiled catalogue`);
}

function messagePhrase(schema: CompiledSchema, key: string | undefined): string {
  if (key === undefined) throw new Error('a rule expected to state a message names none');
  return messageSource(schema, key);
}

interface AccessExpectation {
  readonly fieldId: string;
  readonly access: 'masked' | 'hidden' | 'write_only';
}

interface RuleExpectation {
  readonly ruleId: string;
  readonly status: Outcome;
  readonly messageKey?: string;
  /** A phrase of the authored sentence, proving the failure names a remedy. */
  readonly phrase?: string;
  readonly rowKey?: string | number;
  readonly severity?: 'block' | 'warn' | 'info';
}

interface DiagnosticExpectation {
  readonly code: string;
  readonly fieldId?: string;
  readonly rowKey?: string | number;
  /** The concrete value path inside `params.path`, where the diagnostic states one. */
  readonly path?: string;
  /** A phrase of `params.detail` that names the cause and the repair. */
  readonly detailPhrase?: string;
  /** The `params.reason` an identity diagnostic states. */
  readonly reason?: string;
}

interface BlockerExpectation {
  readonly kind: FormBlocker['kind'];
  readonly fieldId?: string;
  readonly ruleId?: string;
  readonly rowKey?: string | number;
  readonly limit?: number;
  readonly count?: number;
  readonly scale?: number;
  readonly value?: unknown;
  /** The admitted media types a `media`/`accept` blocker names. */
  readonly accept?: readonly string[];
  readonly expected?: number;
  readonly actual?: number;
  readonly messageKey?: string;
  /** A phrase of the artifact sentence a scale blocker carries, when it carries one. */
  readonly phrase?: string;
}

interface FieldExpectation {
  readonly fieldId: string;
  /** The value slot in the submitted record, as `FormFieldState.path` states it. */
  readonly slot: string;
  readonly missing?: RequiredStatus;
  readonly withheld?: WithheldReason;
  readonly valueKind?: 'absent' | 'value';
  readonly cardinality?: ArrayCardinality['kind'];
  readonly scale?: DecimalScale['kind'];
  readonly media?: MediaConstraints['kind'];
  readonly rowCount?: RowCountState['kind'];
  readonly invalidValue?: unknown;
  readonly rowKey?: string | number;
  readonly rowInvalidValue?: unknown;
}

interface RuntimeRow {
  readonly name: string;
  readonly doc: DocId;
  readonly members: readonly string[];
  /** The record state this row observes, so a duplicate cell fails the size test. */
  readonly state: 'valid' | 'invalid' | 'absent' | 'null' | 'redacted' | 'write_only';
  readonly values: Readonly<Record<string, unknown>>;
  readonly redacted?: readonly string[];
  readonly access?: AccessExpectation;
  readonly status: Outcome;
  readonly rule?: RuleExpectation;
  readonly diagnostic?: DiagnosticExpectation;
  readonly verdict: SubmissionVerdict;
  readonly blocks: boolean;
  readonly blocker?: BlockerExpectation;
  readonly deferred?: boolean;
  readonly field: FieldExpectation;
  /** A warn-severity failure: the row must not block. */
  readonly warn?: boolean;
}

interface CompileRow {
  readonly name: string;
  readonly members: readonly string[];
  readonly document: Readonly<Record<string, unknown>>;
  readonly code: string;
  readonly path: string;
  /** A phrase of `detail` that names the repair. */
  readonly phrase: string;
}

function documentWith(
  field: Readonly<Record<string, unknown>>,
  rules: readonly unknown[] = [],
): Readonly<Record<string, unknown>> {
  return {
    schemaId: 's_validation_matrix_refusal',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    rules,
    messages: MESSAGES,
  };
}

function field(fieldId: string, primitive: string, control: string): Record<string, unknown> {
  return { fieldId, primitive, control };
}

// ---------------------------------------------------------------------------
// Required and conditional requirement
// ---------------------------------------------------------------------------

const REQUIRED_ROWS: readonly RuntimeRow[] = [
  {
    name: 'required/string: a present value satisfies the requirement',
    doc: 'required',
    members: ['required'],
    state: 'valid',
    values: { f_req: 'x' },
    status: 'PASS',
    rule: { ruleId: 'r_f_req_required', status: 'PASS', messageKey: 'm.req', phrase: 'required' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_req', slot: 'f_req', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'required/string: an absent value is missing and blocks',
    doc: 'required',
    members: ['required'],
    state: 'absent',
    values: {},
    status: 'PASS',
    rule: { ruleId: 'r_f_req_required', status: 'PASS', messageKey: 'm.req', phrase: 'required' },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'required', fieldId: 'f_req', messageKey: 'm.req', phrase: 'required' },
    field: { fieldId: 'f_req', slot: 'f_req', missing: 'missing', valueKind: 'absent' },
  },
  {
    name: 'required/string: an explicit null is the authored empty value and is missing',
    doc: 'required',
    members: ['required'],
    state: 'null',
    values: { f_req: null },
    status: 'PASS',
    rule: { ruleId: 'r_f_req_required', status: 'PASS', messageKey: 'm.req', phrase: 'required' },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'required', fieldId: 'f_req', messageKey: 'm.req', phrase: 'required' },
    field: { fieldId: 'f_req', slot: 'f_req', missing: 'missing', valueKind: 'value' },
  },
  {
    name: 'required/string: a redacted value is a deferred server handoff, not a gap',
    doc: 'required',
    members: ['required'],
    state: 'redacted',
    values: { f_req: 'x' },
    redacted: ['f_req'],
    status: 'PASS',
    rule: { ruleId: 'r_f_req_required', status: 'PASS', messageKey: 'm.req', phrase: 'required' },
    verdict: 'SUBMIT',
    blocks: false,
    deferred: true,
    field: { fieldId: 'f_req', slot: 'f_req', missing: 'deferred', withheld: 'redacted' },
  },
  {
    name: 'required/string: a masked value is present metadata and satisfies the requirement',
    doc: 'required',
    members: ['required'],
    state: 'write_only',
    values: { f_req: 'x' },
    access: { fieldId: 'f_req', access: 'masked' },
    status: 'PASS',
    rule: { ruleId: 'r_f_req_required', status: 'PASS', messageKey: 'm.req', phrase: 'required' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_req', slot: 'f_req', missing: 'satisfied', withheld: 'masked' },
  },
  {
    name: 'required/string: a stored write_only value is present metadata and satisfies the requirement',
    doc: 'required',
    members: ['required'],
    state: 'write_only',
    values: { f_req: 'x' },
    access: { fieldId: 'f_req', access: 'write_only' },
    status: 'PASS',
    rule: { ruleId: 'r_f_req_required', status: 'PASS', messageKey: 'm.req', phrase: 'required' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_req', slot: 'f_req', missing: 'satisfied', withheld: 'write_only' },
  },
  {
    name: 'required/money: an absent money value is missing and blocks',
    doc: 'required_all',
    members: ['required'],
    state: 'absent',
    values: {},
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'required', fieldId: 'f_m', messageKey: 'm.req', phrase: 'required' },
    field: { fieldId: 'f_m', slot: 'f_m', missing: 'missing', valueKind: 'absent' },
  },
  {
    name: 'required/quantity: an absent quantity value is missing and blocks',
    doc: 'required_all',
    members: ['required'],
    state: 'absent',
    values: {},
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'required', fieldId: 'f_q', messageKey: 'm.req', phrase: 'required' },
    field: { fieldId: 'f_q', slot: 'f_q', missing: 'missing', valueKind: 'absent' },
  },
  {
    name: 'required/duration: an absent duration value is missing and blocks',
    doc: 'required_all',
    members: ['required'],
    state: 'absent',
    values: {},
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'required', fieldId: 'f_d', messageKey: 'm.req', phrase: 'required' },
    field: { fieldId: 'f_d', slot: 'f_d', missing: 'missing', valueKind: 'absent' },
  },
  {
    name: 'required/array: an absent array is missing and blocks',
    doc: 'required_all',
    members: ['required'],
    state: 'absent',
    values: {},
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'required', fieldId: 'f_a', messageKey: 'm.req', phrase: 'required' },
    field: { fieldId: 'f_a', slot: 'f_a', missing: 'missing', valueKind: 'absent' },
  },
  {
    name: 'required/warn: a warn-severity requirement is missing but does not block',
    doc: 'required',
    members: ['required'],
    state: 'absent',
    values: { f_req: 'x' },
    status: 'PASS',
    rule: {
      ruleId: 'r_req_warn',
      status: 'PASS',
      messageKey: 'm.warn',
      phrase: 'warning only',
      severity: 'warn',
    },
    verdict: 'SUBMIT',
    blocks: false,
    warn: true,
    field: { fieldId: 'f_req_warn', slot: 'f_req_warn', missing: 'missing', valueKind: 'absent' },
  },
];

const CONDITIONAL_ROWS: readonly RuntimeRow[] = [
  {
    name: 'requiredWhen: a true condition over an absent value is missing and blocks',
    doc: 'conditional',
    members: ['requiredWhen'],
    state: 'absent',
    values: { f_toggle: true },
    status: 'PASS',
    rule: { ruleId: 'r_f_cond_required', status: 'PASS', messageKey: 'm.cond', phrase: 'toggle' },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'required', fieldId: 'f_cond', messageKey: 'm.cond', phrase: 'toggle' },
    field: { fieldId: 'f_cond', slot: 'f_cond', missing: 'missing', valueKind: 'absent' },
  },
  {
    name: 'requiredWhen: a false condition answers FAIL but is not required and does not block',
    doc: 'conditional',
    members: ['requiredWhen'],
    state: 'absent',
    values: { f_toggle: false },
    status: 'PASS',
    rule: { ruleId: 'r_f_cond_required', status: 'FAIL', messageKey: 'm.cond' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_cond', slot: 'f_cond', missing: 'satisfied', valueKind: 'absent' },
  },
  {
    name: 'requiredWhen: a true condition over a present value is satisfied',
    doc: 'conditional',
    members: ['requiredWhen'],
    state: 'valid',
    values: { f_toggle: true, f_cond: 'x' },
    status: 'PASS',
    rule: { ruleId: 'r_f_cond_required', status: 'PASS', messageKey: 'm.cond', phrase: 'toggle' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_cond', slot: 'f_cond', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'requiredWhen: a true condition over an explicit null is missing and blocks',
    doc: 'conditional',
    members: ['requiredWhen'],
    state: 'null',
    values: { f_toggle: true, f_cond: null },
    status: 'PASS',
    rule: { ruleId: 'r_f_cond_required', status: 'PASS', messageKey: 'm.cond', phrase: 'toggle' },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'required', fieldId: 'f_cond', messageKey: 'm.cond', phrase: 'toggle' },
    field: { fieldId: 'f_cond', slot: 'f_cond', missing: 'missing', valueKind: 'value' },
  },
  {
    name: 'requiredWhen: a true condition over a redacted value is a deferred handoff',
    doc: 'conditional',
    members: ['requiredWhen'],
    state: 'redacted',
    values: { f_toggle: true, f_cond: 'x' },
    redacted: ['f_cond'],
    status: 'PASS',
    rule: { ruleId: 'r_f_cond_required', status: 'PASS', messageKey: 'm.cond', phrase: 'toggle' },
    verdict: 'SUBMIT',
    blocks: false,
    deferred: true,
    field: { fieldId: 'f_cond', slot: 'f_cond', missing: 'deferred', withheld: 'redacted' },
  },
  {
    name: 'requiredWhen: a true condition over a stored write_only value is satisfied',
    doc: 'conditional',
    members: ['requiredWhen'],
    state: 'write_only',
    values: { f_toggle: true, f_cond: 'x' },
    access: { fieldId: 'f_cond', access: 'write_only' },
    status: 'PASS',
    rule: { ruleId: 'r_f_cond_required', status: 'PASS', messageKey: 'm.cond', phrase: 'toggle' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_cond', slot: 'f_cond', missing: 'satisfied', withheld: 'write_only' },
  },
  {
    name: 'requiredWhen: a condition reading a value it may not see holds nobody to the field',
    doc: 'conditional',
    members: ['requiredWhen'],
    state: 'write_only',
    values: { f_toggle: true, f_cond: 'x' },
    access: { fieldId: 'f_toggle', access: 'masked' },
    status: 'UNKNOWN',
    rule: { ruleId: 'r_f_cond_required', status: 'UNKNOWN', messageKey: 'm.cond' },
    diagnostic: { code: 'REQUIRED_UNKNOWN', fieldId: 'f_cond' },
    // The condition's only undecided cause is a read this device may never perform, so the
    // requirement is skipped in readiness and the report keeps stating `UNKNOWN`.
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_cond', slot: 'f_cond', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'requiredWhen: a condition over an unfilled readable value is undetermined',
    doc: 'conditional',
    members: ['requiredWhen'],
    state: 'absent',
    values: {},
    status: 'UNKNOWN',
    rule: { ruleId: 'r_f_cond_required', status: 'UNKNOWN', messageKey: 'm.cond' },
    diagnostic: { code: 'REQUIRED_UNKNOWN', fieldId: 'f_cond' },
    // No refusal is involved: the respondent can fill `f_toggle` and settle the condition, so the
    // check stays an open question.
    verdict: 'UNDETERMINED',
    blocks: false,
    field: { fieldId: 'f_cond', slot: 'f_cond', missing: 'undetermined', valueKind: 'absent' },
  },
];

// ---------------------------------------------------------------------------
// Value bounds across the scalar, money, quantity, duration and date hosts
// ---------------------------------------------------------------------------

interface BoundHost {
  readonly name: string;
  readonly doc: DocId;
  readonly fieldId: string;
  readonly slot: string;
  readonly atMinimum: Readonly<Record<string, unknown>>;
  readonly belowMinimum: Readonly<Record<string, unknown>>;
  readonly atMaximum: Readonly<Record<string, unknown>>;
  readonly aboveMaximum: Readonly<Record<string, unknown>>;
  readonly minimumRule: string;
  readonly maximumRule: string;
  readonly minimumMessageKey: string;
  readonly minimumPhrase: string;
  readonly maximumMessageKey: string;
  readonly maximumPhrase: string;
}

const BOUND_HOSTS: readonly BoundHost[] = [
  {
    name: 'integer',
    doc: 'scalar',
    fieldId: 'f_min',
    slot: 'f_min',
    atMinimum: { f_min: 1 },
    belowMinimum: { f_min: 0 },
    atMaximum: { f_min: 3 },
    aboveMaximum: { f_min: 4 },
    minimumRule: 'r_f_min_minimum',
    maximumRule: 'r_f_min_maximum',
    minimumMessageKey: 'm.min',
    minimumPhrase: 'at least 1',
    maximumMessageKey: 'm.max',
    maximumPhrase: 'at most 3',
  },
  {
    name: 'decimal',
    doc: 'scalar',
    fieldId: 'f_dec',
    slot: 'f_dec',
    atMinimum: { f_dec: '1.5' },
    belowMinimum: { f_dec: '1.4' },
    atMaximum: { f_dec: '3.5' },
    aboveMaximum: { f_dec: '3.6' },
    minimumRule: 'r_f_dec_minimum',
    maximumRule: 'r_f_dec_maximum',
    minimumMessageKey: 'm.dec_min',
    minimumPhrase: 'at least 1.5',
    maximumMessageKey: 'm.dec_max',
    maximumPhrase: 'at most 3.5',
  },
  {
    name: 'money',
    doc: 'money',
    fieldId: 'f_money',
    slot: 'f_money',
    atMinimum: { f_money: { minor: '100', currency: 'AUD', scale: 2 } },
    belowMinimum: { f_money: { minor: '99', currency: 'AUD', scale: 2 } },
    atMaximum: { f_money: { minor: '300', currency: 'AUD', scale: 2 } },
    aboveMaximum: { f_money: { minor: '301', currency: 'AUD', scale: 2 } },
    minimumRule: 'r_f_money_minimum',
    maximumRule: 'r_f_money_maximum',
    minimumMessageKey: 'm.min',
    minimumPhrase: 'at least 1',
    maximumMessageKey: 'm.max',
    maximumPhrase: 'at most 3',
  },
  {
    name: 'quantity',
    doc: 'quantity',
    fieldId: 'f_qty',
    slot: 'f_qty',
    atMinimum: { f_qty: { value: '1', unit: 'sqm' } },
    belowMinimum: { f_qty: { value: '0.5', unit: 'sqm' } },
    atMaximum: { f_qty: { value: '10', unit: 'sqm' } },
    aboveMaximum: { f_qty: { value: '11', unit: 'sqm' } },
    minimumRule: 'r_f_qty_minimum',
    maximumRule: 'r_f_qty_maximum',
    minimumMessageKey: 'm.min',
    minimumPhrase: 'at least 1',
    maximumMessageKey: 'm.max',
    maximumPhrase: 'at most 3',
  },
  {
    name: 'date',
    doc: 'scalar',
    fieldId: 'f_date',
    slot: 'f_date',
    atMinimum: { f_date: '2026-01-01' },
    belowMinimum: { f_date: '2025-12-31' },
    atMaximum: { f_date: '2026-12-31' },
    aboveMaximum: { f_date: '2027-01-01' },
    minimumRule: 'r_f_date_minimum',
    maximumRule: 'r_f_date_maximum',
    minimumMessageKey: 'm.min',
    minimumPhrase: 'at least 1',
    maximumMessageKey: 'm.max',
    maximumPhrase: 'at most 3',
  },
  {
    name: 'instant',
    doc: 'scalar',
    fieldId: 'f_inst',
    slot: 'f_inst',
    atMinimum: { f_inst: '2026-01-01T00:00:00.000Z' },
    belowMinimum: { f_inst: '2025-12-31T23:59:59.000Z' },
    atMaximum: { f_inst: '2026-12-31T23:59:59.000Z' },
    aboveMaximum: { f_inst: '2027-01-01T00:00:00.000Z' },
    minimumRule: 'r_f_inst_minimum',
    maximumRule: 'r_f_inst_maximum',
    minimumMessageKey: 'm.min',
    minimumPhrase: 'at least 1',
    maximumMessageKey: 'm.max',
    maximumPhrase: 'at most 3',
  },
  {
    name: 'time',
    doc: 'scalar',
    fieldId: 'f_time',
    slot: 'f_time',
    atMinimum: { f_time: '08:00' },
    belowMinimum: { f_time: '07:59' },
    atMaximum: { f_time: '17:00' },
    aboveMaximum: { f_time: '17:01' },
    minimumRule: 'r_f_time_minimum',
    maximumRule: 'r_f_time_maximum',
    minimumMessageKey: 'm.min',
    minimumPhrase: 'at least 1',
    maximumMessageKey: 'm.max',
    maximumPhrase: 'at most 3',
  },
];

function boundRows(host: BoundHost): readonly RuntimeRow[] {
  return [
    {
      name: `${host.name} minimum: a value at the bound passes without a finding`,
      doc: host.doc,
      members: ['minimum'],
      state: 'valid',
      values: host.atMinimum,
      status: 'PASS',
      verdict: 'SUBMIT',
      blocks: false,
      field: { fieldId: host.fieldId, slot: host.slot, missing: 'satisfied', valueKind: 'value' },
    },
    {
      name: `${host.name} minimum: a value below the bound fails and blocks`,
      doc: host.doc,
      members: ['minimum'],
      state: 'invalid',
      values: host.belowMinimum,
      status: 'FAIL',
      rule: {
        ruleId: host.minimumRule,
        status: 'FAIL',
        messageKey: host.minimumMessageKey,
        phrase: host.minimumPhrase,
      },
      verdict: 'BLOCKED',
      blocks: true,
      blocker: { kind: 'rule', fieldId: host.fieldId, ruleId: host.minimumRule },
      field: { fieldId: host.fieldId, slot: host.slot, missing: 'satisfied', valueKind: 'value' },
    },
    {
      name: `${host.name} minimum: an absent value passes the guarded bound`,
      doc: host.doc,
      members: ['minimum'],
      state: 'absent',
      values: {},
      status: 'PASS',
      verdict: 'SUBMIT',
      blocks: false,
      field: { fieldId: host.fieldId, slot: host.slot, missing: 'satisfied', valueKind: 'absent' },
    },
    {
      name: `${host.name} minimum: an explicit null passes the guarded bound`,
      doc: host.doc,
      members: ['minimum'],
      state: 'null',
      values: { [host.fieldId]: null },
      status: 'PASS',
      verdict: 'SUBMIT',
      blocks: false,
      field: { fieldId: host.fieldId, slot: host.slot, missing: 'satisfied', valueKind: 'value' },
    },
    {
      name: `${host.name} minimum: a redacted value defers the bound and still submits`,
      doc: host.doc,
      members: ['minimum'],
      state: 'redacted',
      values: host.atMinimum,
      redacted: [host.fieldId],
      status: 'DEFERRED',
      rule: { ruleId: host.minimumRule, status: 'DEFERRED', messageKey: host.minimumMessageKey },
      verdict: 'SUBMIT',
      blocks: false,
      deferred: true,
      field: { fieldId: host.fieldId, slot: host.slot, missing: 'satisfied', withheld: 'redacted' },
    },
    {
      name: `${host.name} minimum: a stored write_only value leaves the bound undetermined`,
      doc: host.doc,
      members: ['minimum'],
      state: 'write_only',
      values: host.atMinimum,
      access: { fieldId: host.fieldId, access: 'write_only' },
      status: 'UNKNOWN',
      rule: { ruleId: host.minimumRule, status: 'UNKNOWN', messageKey: host.minimumMessageKey },
      diagnostic: { code: 'ACCESS_DENIED', fieldId: host.fieldId },
      // The report stays undecided, but a read this device may never perform is skipped in
      // readiness (`RULES-2.1.1`). A cached replay of that refusal is not a readable gap.
      verdict: 'SUBMIT',
      blocks: false,
      field: {
        fieldId: host.fieldId,
        slot: host.slot,
        missing: 'satisfied',
        withheld: 'write_only',
      },
    },
    {
      name: `${host.name} maximum: a value at the bound passes without a finding`,
      doc: host.doc,
      members: ['maximum'],
      state: 'valid',
      values: host.atMaximum,
      status: 'PASS',
      verdict: 'SUBMIT',
      blocks: false,
      field: { fieldId: host.fieldId, slot: host.slot, missing: 'satisfied', valueKind: 'value' },
    },
    {
      name: `${host.name} maximum: a value above the bound fails and blocks`,
      doc: host.doc,
      members: ['maximum'],
      state: 'invalid',
      values: host.aboveMaximum,
      status: 'FAIL',
      rule: {
        ruleId: host.maximumRule,
        status: 'FAIL',
        messageKey: host.maximumMessageKey,
        phrase: host.maximumPhrase,
      },
      verdict: 'BLOCKED',
      blocks: true,
      blocker: { kind: 'rule', fieldId: host.fieldId, ruleId: host.maximumRule },
      field: { fieldId: host.fieldId, slot: host.slot, missing: 'satisfied', valueKind: 'value' },
    },
  ];
}

const BOUND_ROWS: readonly RuntimeRow[] = BOUND_HOSTS.flatMap(boundRows);

// ---------------------------------------------------------------------------
// String length, decimal scale, closed options, pattern
// ---------------------------------------------------------------------------

const STRING_ROWS: readonly RuntimeRow[] = [
  {
    name: 'minLength: the exact bound passes',
    doc: 'scalar',
    members: ['minLength'],
    state: 'valid',
    values: { f_len: 'ab' },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_len', slot: 'f_len', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'minLength: one code point below the bound fails and blocks',
    doc: 'scalar',
    members: ['minLength'],
    state: 'invalid',
    values: { f_len: 'a' },
    status: 'FAIL',
    rule: {
      ruleId: 'r_f_len_min_length',
      status: 'FAIL',
      messageKey: 'm.len_min',
      phrase: 'at least 2',
    },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_len', ruleId: 'r_f_len_min_length' },
    field: { fieldId: 'f_len', slot: 'f_len', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'maxLength: the exact bound passes',
    doc: 'scalar',
    members: ['maxLength'],
    state: 'valid',
    values: { f_len: 'abcd' },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_len', slot: 'f_len', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'maxLength: one code point above the bound fails and blocks',
    doc: 'scalar',
    members: ['maxLength'],
    state: 'invalid',
    values: { f_len: 'abcde' },
    status: 'FAIL',
    rule: {
      ruleId: 'r_f_len_max_length',
      status: 'FAIL',
      messageKey: 'm.len_max',
      phrase: 'at most 4',
    },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_len', ruleId: 'r_f_len_max_length' },
    field: { fieldId: 'f_len', slot: 'f_len', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'minLength: an absent value passes the guarded bound',
    doc: 'scalar',
    members: ['minLength'],
    state: 'absent',
    values: {},
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_len', slot: 'f_len', missing: 'satisfied', valueKind: 'absent' },
  },
  {
    name: 'minLength: an explicit null passes the guarded bound',
    doc: 'scalar',
    members: ['minLength'],
    state: 'null',
    values: { f_len: null },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_len', slot: 'f_len', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'minLength: a redacted value defers both length bounds',
    doc: 'scalar',
    members: ['minLength'],
    state: 'redacted',
    values: { f_len: 'ab' },
    redacted: ['f_len'],
    status: 'DEFERRED',
    rule: { ruleId: 'r_f_len_min_length', status: 'DEFERRED', messageKey: 'm.len_min' },
    verdict: 'SUBMIT',
    blocks: false,
    deferred: true,
    field: { fieldId: 'f_len', slot: 'f_len', missing: 'satisfied', withheld: 'redacted' },
  },
  {
    name: 'minLength: a stored write_only value leaves both length bounds undetermined',
    doc: 'scalar',
    members: ['minLength'],
    state: 'write_only',
    values: { f_len: 'ab' },
    access: { fieldId: 'f_len', access: 'write_only' },
    status: 'UNKNOWN',
    rule: { ruleId: 'r_f_len_min_length', status: 'UNKNOWN', messageKey: 'm.len_min' },
    diagnostic: { code: 'ACCESS_DENIED', fieldId: 'f_len' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_len', slot: 'f_len', missing: 'satisfied', withheld: 'write_only' },
  },
];

const SCALE_ROWS: readonly RuntimeRow[] = [
  {
    name: 'maxScale: a value at the declared scale passes',
    doc: 'decimal_scale',
    members: ['maxScale'],
    state: 'valid',
    values: { f_dec: '2.55' },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_dec',
      slot: 'f_dec',
      missing: 'satisfied',
      valueKind: 'value',
      scale: 'within',
    },
  },
  {
    name: 'maxScale: one fractional digit above the bound blocks and names the scale',
    doc: 'decimal_scale',
    members: ['maxScale'],
    state: 'invalid',
    values: { f_dec: '2.555' },
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: {
      kind: 'scale',
      fieldId: 'f_dec',
      limit: 2,
      scale: 3,
      value: '2.555',
      messageKey: 'm.scale',
      phrase: 'at most 2 decimal places',
    },
    field: {
      fieldId: 'f_dec',
      slot: 'f_dec',
      missing: 'satisfied',
      valueKind: 'value',
      scale: 'aboveMax',
    },
  },
  {
    name: 'maxScale: an absent value is within the bound with no scale to state',
    doc: 'decimal_scale',
    members: ['maxScale'],
    state: 'absent',
    values: {},
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_dec',
      slot: 'f_dec',
      missing: 'satisfied',
      valueKind: 'absent',
      scale: 'within',
    },
  },
  {
    name: 'maxScale: an explicit null is within the bound',
    doc: 'decimal_scale',
    members: ['maxScale'],
    state: 'null',
    values: { f_dec: null },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_dec',
      slot: 'f_dec',
      missing: 'satisfied',
      valueKind: 'value',
      scale: 'within',
    },
  },
  {
    name: 'maxScale: a redacted value leaves the scale undetermined and does not block',
    doc: 'decimal_scale',
    members: ['maxScale'],
    state: 'redacted',
    values: { f_dec: '2.555' },
    redacted: ['f_dec'],
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_dec',
      slot: 'f_dec',
      missing: 'satisfied',
      withheld: 'redacted',
      scale: 'undetermined',
    },
  },
  {
    name: 'maxScale: a stored write_only value leaves the scale undetermined and does not block',
    doc: 'decimal_scale',
    members: ['maxScale'],
    state: 'write_only',
    values: { f_dec: '2.555' },
    access: { fieldId: 'f_dec', access: 'write_only' },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_dec',
      slot: 'f_dec',
      missing: 'satisfied',
      withheld: 'write_only',
      scale: 'undetermined',
    },
  },
];

interface OptionHost {
  readonly name: string;
  readonly doc: DocId;
  readonly fieldId: string;
  readonly slot: string;
  readonly valid: Readonly<Record<string, unknown>>;
  readonly invalid: Readonly<Record<string, unknown>>;
  readonly invalidValue: unknown;
  readonly invalidFieldId: string;
  readonly rowKey?: string | number;
}

const OPTION_HOSTS: readonly OptionHost[] = [
  {
    name: 'string',
    doc: 'scalar',
    fieldId: 'f_code',
    slot: 'f_code',
    valid: { f_code: 'RED' },
    invalid: { f_code: 'GREEN' },
    invalidValue: 'GREEN',
    invalidFieldId: 'f_code',
  },
  {
    name: 'integer',
    doc: 'scalar',
    fieldId: 'f_num',
    slot: 'f_num',
    valid: { f_num: 1 },
    invalid: { f_num: 3 },
    invalidValue: 3,
    invalidFieldId: 'f_num',
  },
  {
    name: 'duration',
    doc: 'duration_options',
    fieldId: 'f_dur',
    slot: 'f_dur',
    valid: { f_dur: { amount: 5, unit: 'minutes' } },
    invalid: { f_dur: { amount: 6, unit: 'minutes' } },
    invalidValue: { amount: 6, unit: 'minutes' },
    invalidFieldId: 'f_dur',
  },
  {
    name: 'array member',
    doc: 'array_options',
    fieldId: 'f_item_code',
    slot: 'f_items',
    valid: { f_items: [{ f_row: 'r1', f_item_code: 'A' }] },
    invalid: { f_items: [{ f_row: 'r1', f_item_code: 'Z' }] },
    invalidValue: 'Z',
    invalidFieldId: 'f_item_code',
    rowKey: 'r1',
  },
];

function optionRows(host: OptionHost): readonly RuntimeRow[] {
  const memberField: FieldExpectation =
    host.rowKey === undefined
      ? { fieldId: host.fieldId, slot: host.slot, missing: 'satisfied', valueKind: 'value' }
      : {
          fieldId: host.fieldId,
          slot: host.slot,
          missing: 'satisfied',
          rowKey: host.rowKey,
        };
  return [
    {
      name: `options/${host.name}: a declared code passes`,
      doc: host.doc,
      members: ['options'],
      state: 'valid',
      values: host.valid,
      status: 'PASS',
      verdict: 'SUBMIT',
      blocks: false,
      field: memberField,
    },
    {
      name: `options/${host.name}: a code outside the closed domain blocks`,
      doc: host.doc,
      members: ['options'],
      state: 'invalid',
      values: host.invalid,
      status: 'PASS',
      verdict: 'BLOCKED',
      blocks: true,
      blocker: {
        kind: 'invalidOption',
        fieldId: host.invalidFieldId,
        value: host.invalidValue,
        ...(host.rowKey === undefined ? {} : { rowKey: host.rowKey }),
      },
      field:
        host.rowKey === undefined
          ? {
              fieldId: host.fieldId,
              slot: host.slot,
              missing: 'satisfied',
              valueKind: 'value',
              invalidValue: host.invalidValue,
            }
          : {
              fieldId: host.fieldId,
              slot: host.slot,
              missing: 'satisfied',
              rowKey: host.rowKey,
              rowInvalidValue: host.invalidValue,
            },
    },
    {
      name: `options/${host.name}: an absent value is not outside the domain`,
      doc: host.doc,
      members: ['options'],
      state: 'absent',
      values: {},
      status: 'PASS',
      verdict: 'SUBMIT',
      blocks: false,
      field: { fieldId: host.fieldId, slot: host.slot, missing: 'satisfied', valueKind: 'absent' },
    },
    {
      name: `options/${host.name}: an explicit null is not outside the domain`,
      doc: host.doc,
      members: ['options'],
      state: 'null',
      values: { [host.fieldId]: null },
      status: 'PASS',
      verdict: 'SUBMIT',
      blocks: false,
      field: {
        fieldId: host.fieldId,
        slot: host.slot,
        missing: 'satisfied',
        // A null container holds no member value, so the member is absent rather than null.
        valueKind: host.rowKey === undefined ? 'value' : 'absent',
      },
    },
    {
      name: `options/${host.name}: a redacted value exposes no code to refuse`,
      doc: host.doc,
      members: ['options'],
      state: 'redacted',
      values: host.valid,
      redacted: [host.fieldId],
      status: 'PASS',
      verdict: 'SUBMIT',
      blocks: false,
      field: {
        fieldId: host.fieldId,
        slot: host.slot,
        missing: 'satisfied',
        withheld: 'redacted',
        ...(host.rowKey === undefined ? {} : { rowKey: host.rowKey }),
      },
    },
    {
      name: `options/${host.name}: a stored write_only value exposes no code to refuse`,
      doc: host.doc,
      members: ['options'],
      state: 'write_only',
      values: host.valid,
      access: { fieldId: host.fieldId, access: 'write_only' },
      status: 'PASS',
      verdict: 'SUBMIT',
      blocks: false,
      field: {
        fieldId: host.fieldId,
        slot: host.slot,
        missing: 'satisfied',
        withheld: 'write_only',
        ...(host.rowKey === undefined ? {} : { rowKey: host.rowKey }),
      },
    },
  ];
}

const OPTION_ROWS: readonly RuntimeRow[] = OPTION_HOSTS.flatMap(optionRows);

const PATTERN_ROWS: readonly RuntimeRow[] = [
  {
    name: 'pattern: a value matching ascii_match passes',
    doc: 'scalar',
    members: ['pattern'],
    state: 'valid',
    values: { f_pat: 'ABC' },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_pat', slot: 'f_pat', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'pattern: a value outside the pattern fails and blocks',
    doc: 'scalar',
    members: ['pattern'],
    state: 'invalid',
    values: { f_pat: 'abc' },
    status: 'FAIL',
    rule: { ruleId: 'r_pat', status: 'FAIL', messageKey: 'm.pat', phrase: 'three capital letters' },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_pat', ruleId: 'r_pat' },
    field: { fieldId: 'f_pat', slot: 'f_pat', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'pattern: an absent value passes the guarded pattern rule',
    doc: 'scalar',
    members: ['pattern'],
    state: 'absent',
    values: {},
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_pat', slot: 'f_pat', missing: 'satisfied', valueKind: 'absent' },
  },
  {
    name: 'pattern: an explicit null passes the guarded pattern rule',
    doc: 'scalar',
    members: ['pattern'],
    state: 'null',
    values: { f_pat: null },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_pat', slot: 'f_pat', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'pattern: a redacted value defers the pattern rule',
    doc: 'scalar',
    members: ['pattern'],
    state: 'redacted',
    values: { f_pat: 'ABC' },
    redacted: ['f_pat'],
    status: 'DEFERRED',
    rule: { ruleId: 'r_pat', status: 'DEFERRED', messageKey: 'm.pat' },
    verdict: 'SUBMIT',
    blocks: false,
    deferred: true,
    field: { fieldId: 'f_pat', slot: 'f_pat', missing: 'satisfied', withheld: 'redacted' },
  },
  {
    name: 'pattern: a stored write_only value leaves the pattern rule undetermined',
    doc: 'scalar',
    members: ['pattern'],
    state: 'write_only',
    values: { f_pat: 'ABC' },
    access: { fieldId: 'f_pat', access: 'write_only' },
    status: 'UNKNOWN',
    rule: { ruleId: 'r_pat', status: 'UNKNOWN', messageKey: 'm.pat' },
    diagnostic: { code: 'ACCESS_DENIED', fieldId: 'f_pat' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_pat', slot: 'f_pat', missing: 'satisfied', withheld: 'write_only' },
  },
];

const WARN_ROWS: readonly RuntimeRow[] = [
  {
    name: 'warn severity: a failed warn rule is reported but does not block',
    doc: 'scalar',
    members: ['minimum'],
    state: 'invalid',
    values: { f_warn: 5 },
    status: 'PASS',
    rule: {
      ruleId: 'r_warn',
      status: 'FAIL',
      messageKey: 'm.warn',
      phrase: 'warning only',
      severity: 'warn',
    },
    verdict: 'SUBMIT',
    blocks: false,
    warn: true,
    field: { fieldId: 'f_warn', slot: 'f_warn', missing: 'satisfied', valueKind: 'value' },
  },
];

// ---------------------------------------------------------------------------
// Array cardinality, media constraints, rowsFrom, quantity/duration domains and identity
// ---------------------------------------------------------------------------

const ARRAY_ROWS: readonly RuntimeRow[] = [
  {
    name: 'minItems: the exact lower bound passes',
    doc: 'array',
    members: ['minItems'],
    state: 'valid',
    values: { f_items: [{ f_row: 'r1', f_item_code: 'A' }] },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_items',
      slot: 'f_items',
      missing: 'satisfied',
      valueKind: 'value',
      cardinality: 'within',
    },
  },
  {
    name: 'maxItems: the exact upper bound passes',
    doc: 'array',
    members: ['maxItems'],
    state: 'valid',
    values: {
      f_items: [
        { f_row: 'r1', f_item_code: 'A' },
        { f_row: 'r2', f_item_code: 'B' },
      ],
    },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_items',
      slot: 'f_items',
      missing: 'satisfied',
      valueKind: 'value',
      cardinality: 'within',
    },
  },
  {
    name: 'minItems: an empty array is below the bound and blocks',
    doc: 'array',
    members: ['minItems'],
    state: 'invalid',
    values: { f_items: [] },
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'cardinality', fieldId: 'f_items', limit: 1, count: 0 },
    field: {
      fieldId: 'f_items',
      slot: 'f_items',
      missing: 'satisfied',
      valueKind: 'value',
      cardinality: 'belowMin',
    },
  },
  {
    name: 'maxItems: one entry above the bound blocks and names both numbers',
    doc: 'array',
    members: ['maxItems'],
    state: 'invalid',
    values: {
      f_items: [
        { f_row: 'r1', f_item_code: 'A' },
        { f_row: 'r2', f_item_code: 'B' },
        { f_row: 'r3', f_item_code: 'A' },
      ],
    },
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'cardinality', fieldId: 'f_items', limit: 2, count: 3 },
    field: {
      fieldId: 'f_items',
      slot: 'f_items',
      missing: 'satisfied',
      valueKind: 'value',
      cardinality: 'aboveMax',
    },
  },
  {
    name: 'minItems: an absent array counts as zero and blocks',
    doc: 'array',
    members: ['minItems'],
    state: 'absent',
    values: {},
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'cardinality', fieldId: 'f_items', limit: 1, count: 0 },
    field: {
      fieldId: 'f_items',
      slot: 'f_items',
      missing: 'satisfied',
      valueKind: 'absent',
      cardinality: 'belowMin',
    },
  },
  {
    name: 'minItems: an explicit null counts as zero and blocks',
    doc: 'array',
    members: ['minItems'],
    state: 'null',
    values: { f_items: null },
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'cardinality', fieldId: 'f_items', limit: 1, count: 0 },
    field: {
      fieldId: 'f_items',
      slot: 'f_items',
      missing: 'satisfied',
      valueKind: 'value',
      cardinality: 'belowMin',
    },
  },
  {
    name: 'minItems: a redacted array leaves the count undetermined and does not block',
    doc: 'array',
    members: ['minItems'],
    state: 'redacted',
    values: { f_items: [{ f_row: 'r1', f_item_code: 'A' }] },
    redacted: ['f_items'],
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_items',
      slot: 'f_items',
      missing: 'satisfied',
      withheld: 'redacted',
      cardinality: 'undetermined',
    },
  },
  {
    name: 'minItems: a stored write_only array leaves the count undetermined and does not block',
    doc: 'array',
    members: ['minItems'],
    state: 'write_only',
    values: { f_items: [{ f_row: 'r1', f_item_code: 'A' }] },
    access: { fieldId: 'f_items', access: 'write_only' },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_items',
      slot: 'f_items',
      missing: 'satisfied',
      withheld: 'write_only',
      cardinality: 'undetermined',
    },
  },
];

const MEDIA_CAPTURE: Readonly<Record<string, unknown>> = {
  id: 'm1',
  sha256: 'a'.repeat(64),
  mime: 'image/png',
  byteSize: 50,
  tags: [],
  status: 'READY',
};

const MEDIA_ROWS: readonly RuntimeRow[] = [
  {
    name: 'accept: a captured value admitted by the media type passes',
    doc: 'media',
    members: ['accept'],
    state: 'valid',
    values: { f_media: MEDIA_CAPTURE },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_media',
      slot: 'f_media',
      missing: 'satisfied',
      valueKind: 'value',
      media: 'within',
    },
  },
  {
    name: 'accept: a captured value outside the media type blocks and names the limit',
    doc: 'media',
    members: ['accept'],
    state: 'invalid',
    values: { f_media: { ...MEDIA_CAPTURE, mime: 'image/jpeg' } },
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: {
      kind: 'media',
      fieldId: 'f_media',
      accept: ['image/png'],
      value: 'image/jpeg',
    },
    field: {
      fieldId: 'f_media',
      slot: 'f_media',
      missing: 'satisfied',
      valueKind: 'value',
      media: 'violated',
    },
  },
  {
    name: 'minBytes: a capture below the byte bound blocks and names the limit',
    doc: 'media',
    members: ['minBytes'],
    state: 'invalid',
    values: { f_media: { ...MEDIA_CAPTURE, byteSize: 5 } },
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'media', fieldId: 'f_media', limit: 10, value: 5 },
    field: {
      fieldId: 'f_media',
      slot: 'f_media',
      missing: 'satisfied',
      valueKind: 'value',
      media: 'violated',
    },
  },
  {
    name: 'maxBytes: a capture above the byte bound blocks and names the limit',
    doc: 'media',
    members: ['maxBytes'],
    state: 'invalid',
    values: { f_media: { ...MEDIA_CAPTURE, byteSize: 200 } },
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'media', fieldId: 'f_media', limit: 100, value: 200 },
    field: {
      fieldId: 'f_media',
      slot: 'f_media',
      missing: 'satisfied',
      valueKind: 'value',
      media: 'violated',
    },
  },
  {
    name: 'accept: an absent capture is no capture, not a violation',
    doc: 'media',
    members: ['accept'],
    state: 'absent',
    values: {},
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_media', slot: 'f_media', missing: 'satisfied', valueKind: 'absent' },
  },
  {
    name: 'accept: an explicit null is no capture, not a violation',
    doc: 'media',
    members: ['accept'],
    state: 'null',
    values: { f_media: null },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_media', slot: 'f_media', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'accept: a redacted capture exposes no media member to judge',
    doc: 'media',
    members: ['accept'],
    state: 'redacted',
    values: { f_media: { ...MEDIA_CAPTURE, mime: 'image/jpeg' } },
    redacted: ['f_media'],
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_media',
      slot: 'f_media',
      missing: 'satisfied',
      withheld: 'redacted',
      media: 'undetermined',
    },
  },
  {
    name: 'accept: a stored write_only capture exposes no media member to judge',
    doc: 'media',
    members: ['accept'],
    state: 'write_only',
    values: { f_media: { ...MEDIA_CAPTURE, mime: 'image/jpeg' } },
    access: { fieldId: 'f_media', access: 'write_only' },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_media',
      slot: 'f_media',
      missing: 'satisfied',
      withheld: 'write_only',
      media: 'undetermined',
    },
  },
];

const ROW_COUNT_ROWS: readonly RuntimeRow[] = [
  {
    name: 'rowsFrom: the declared count matching the array length passes',
    doc: 'rows',
    members: ['rowsFrom'],
    state: 'valid',
    values: { f_count: 2, f_rows: ['a', 'b'] },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_rows',
      slot: 'f_rows',
      missing: 'satisfied',
      valueKind: 'value',
      rowCount: 'within',
    },
  },
  {
    name: 'rowsFrom: a count one above the array length blocks and names both numbers',
    doc: 'rows',
    members: ['rowsFrom'],
    state: 'invalid',
    values: { f_count: 2, f_rows: ['a'] },
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rowCount', fieldId: 'f_rows', expected: 2, actual: 1 },
    field: {
      fieldId: 'f_rows',
      slot: 'f_rows',
      missing: 'satisfied',
      valueKind: 'value',
      rowCount: 'mismatch',
    },
  },
  {
    name: 'rowsFrom: an absent array counts zero rows and blocks',
    doc: 'rows',
    members: ['rowsFrom'],
    state: 'absent',
    values: { f_count: 2 },
    status: 'PASS',
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rowCount', fieldId: 'f_rows', expected: 2, actual: 0 },
    field: {
      fieldId: 'f_rows',
      slot: 'f_rows',
      missing: 'satisfied',
      valueKind: 'absent',
      rowCount: 'mismatch',
    },
  },
  {
    name: 'rowsFrom: a redacted array leaves the actual count undetermined and does not block',
    doc: 'rows',
    members: ['rowsFrom'],
    state: 'redacted',
    values: { f_count: 2, f_rows: ['a', 'b'] },
    redacted: ['f_rows'],
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_rows',
      slot: 'f_rows',
      missing: 'satisfied',
      withheld: 'redacted',
      rowCount: 'undetermined',
    },
  },
  {
    name: 'rowsFrom: a stored write_only array leaves the actual count undetermined and does not block',
    doc: 'rows',
    members: ['rowsFrom'],
    state: 'write_only',
    values: { f_count: 2, f_rows: ['a', 'b'] },
    access: { fieldId: 'f_rows', access: 'write_only' },
    status: 'PASS',
    verdict: 'SUBMIT',
    blocks: false,
    field: {
      fieldId: 'f_rows',
      slot: 'f_rows',
      missing: 'satisfied',
      withheld: 'write_only',
      rowCount: 'undetermined',
    },
  },
];

const DOMAIN_ROWS: readonly RuntimeRow[] = [
  {
    name: 'money scale: a value whose scale disagrees with the declaration raises ENGINE_ERROR',
    doc: 'money',
    members: ['scale'],
    state: 'invalid',
    values: { f_money: { minor: '200', currency: 'AUD', scale: 3 } },
    status: 'UNKNOWN',
    rule: { ruleId: 'r_money', status: 'UNKNOWN', messageKey: 'm.min' },
    diagnostic: {
      code: 'ENGINE_ERROR',
      path: 'f_money',
      detailPhrase: 'money scale 3 disagrees with the declared 2',
    },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_money', ruleId: 'r_money' },
    field: { fieldId: 'f_money', slot: 'f_money', missing: 'satisfied', valueKind: 'absent' },
  },
  {
    name: 'money currency: a value in another currency raises ENGINE_ERROR, never a conversion',
    doc: 'money',
    members: ['currency'],
    state: 'invalid',
    values: { f_money: { minor: '200', currency: 'USD', scale: 2 } },
    status: 'UNKNOWN',
    rule: { ruleId: 'r_money', status: 'UNKNOWN', messageKey: 'm.min' },
    diagnostic: {
      code: 'ENGINE_ERROR',
      path: 'f_money',
      detailPhrase: 'money currency USD disagrees with the declared AUD',
    },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_money', ruleId: 'r_money' },
    field: { fieldId: 'f_money', slot: 'f_money', missing: 'satisfied', valueKind: 'absent' },
  },
  {
    name: 'quantity units: a unit outside the declared domain raises ENGINE_ERROR',
    doc: 'quantity',
    members: ['units'],
    state: 'invalid',
    values: { f_qty: { value: '2', unit: 'kg' } },
    status: 'UNKNOWN',
    rule: { ruleId: 'r_qty', status: 'UNKNOWN', messageKey: 'm.min' },
    diagnostic: {
      code: 'ENGINE_ERROR',
      path: 'f_qty.unit',
      detailPhrase: 'quantity unit kg is not one of the declared units sqm, lm',
    },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_qty', ruleId: 'r_qty' },
    field: { fieldId: 'f_qty', slot: 'f_qty', missing: 'satisfied', valueKind: 'absent' },
  },
  {
    name: 'quantity scale: a value with more fractional digits than the declaration admits raises ENGINE_ERROR',
    doc: 'quantity',
    members: ['scale'],
    state: 'invalid',
    values: { f_qty: { value: '2.555', unit: 'sqm' } },
    status: 'UNKNOWN',
    rule: { ruleId: 'r_qty', status: 'UNKNOWN', messageKey: 'm.min' },
    diagnostic: {
      code: 'ENGINE_ERROR',
      path: 'f_qty.value',
      detailPhrase: 'quantity value has 3 fractional digits; the declaration admits at most 2',
    },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_qty', ruleId: 'r_qty' },
    field: { fieldId: 'f_qty', slot: 'f_qty', missing: 'satisfied', valueKind: 'absent' },
  },
  {
    name: 'duration unit: a value in another unit raises ENGINE_ERROR, never a conversion',
    doc: 'duration',
    members: ['unit'],
    state: 'invalid',
    values: { f_dur: { amount: 5, unit: 'hours' } },
    status: 'UNKNOWN',
    rule: { ruleId: 'r_dur', status: 'UNKNOWN', messageKey: 'm.min' },
    diagnostic: {
      code: 'ENGINE_ERROR',
      path: 'f_dur.unit',
      detailPhrase: 'duration unit hours disagrees with the declared minutes',
    },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_dur', ruleId: 'r_dur' },
    field: { fieldId: 'f_dur', slot: 'f_dur', missing: 'satisfied', valueKind: 'absent' },
  },
];

const IDENTITY_ROWS: readonly RuntimeRow[] = [
  {
    name: 'unique: distinct row codes pass',
    doc: 'identity',
    members: ['unique'],
    state: 'valid',
    values: {
      f_items: [
        { f_row: 'r1', f_item_code: 'A' },
        { f_row: 'r2', f_item_code: 'B' },
      ],
    },
    status: 'PASS',
    rule: { ruleId: 'r_unique', status: 'PASS', messageKey: 'm.unique', phrase: 'distinct code' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_items', slot: 'f_items', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'unique: a duplicated row code fails and blocks',
    doc: 'identity',
    members: ['unique'],
    state: 'invalid',
    values: {
      f_items: [
        { f_row: 'r1', f_item_code: 'A' },
        { f_row: 'r2', f_item_code: 'A' },
      ],
    },
    status: 'FAIL',
    rule: { ruleId: 'r_unique', status: 'FAIL', messageKey: 'm.unique', phrase: 'distinct code' },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_items', ruleId: 'r_unique' },
    field: { fieldId: 'f_items', slot: 'f_items', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'unique: an absent array leaves uniqueness unprovable',
    doc: 'identity',
    members: ['unique'],
    state: 'absent',
    values: {},
    status: 'UNKNOWN',
    rule: { ruleId: 'r_unique', status: 'UNKNOWN', messageKey: 'm.unique' },
    verdict: 'UNDETERMINED',
    blocks: false,
    field: { fieldId: 'f_items', slot: 'f_items', missing: 'satisfied', valueKind: 'absent' },
  },
  {
    name: 'unique: an explicit null array leaves uniqueness unprovable',
    doc: 'identity',
    members: ['unique'],
    state: 'null',
    values: { f_items: null },
    status: 'UNKNOWN',
    rule: { ruleId: 'r_unique', status: 'UNKNOWN', messageKey: 'm.unique' },
    verdict: 'UNDETERMINED',
    blocks: false,
    field: { fieldId: 'f_items', slot: 'f_items', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'unique: a redacted array defers the uniqueness rule',
    doc: 'identity',
    members: ['unique'],
    state: 'redacted',
    values: { f_items: [{ f_row: 'r1', f_item_code: 'A' }] },
    redacted: ['f_items'],
    status: 'DEFERRED',
    rule: { ruleId: 'r_unique', status: 'DEFERRED', messageKey: 'm.unique' },
    verdict: 'SUBMIT',
    blocks: false,
    deferred: true,
    field: { fieldId: 'f_items', slot: 'f_items', missing: 'satisfied', withheld: 'redacted' },
  },
  {
    name: 'unique: a stored write_only array leaves uniqueness undetermined',
    doc: 'identity',
    members: ['unique'],
    state: 'write_only',
    values: { f_items: [{ f_row: 'r1', f_item_code: 'A' }] },
    access: { fieldId: 'f_items', access: 'write_only' },
    status: 'UNKNOWN',
    rule: { ruleId: 'r_unique', status: 'UNKNOWN', messageKey: 'm.unique' },
    diagnostic: { code: 'ACCESS_DENIED', fieldId: 'f_items' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_items', slot: 'f_items', missing: 'satisfied', withheld: 'write_only' },
  },
  {
    name: 'rowKey: two rows sharing a natural key fail once per offending row',
    doc: 'identity',
    members: ['rowKey'],
    state: 'invalid',
    values: {
      f_items: [
        { f_row: 'r1', f_item_code: 'A' },
        { f_row: 'r1', f_item_code: 'B' },
      ],
    },
    status: 'FAIL',
    rule: {
      ruleId: 'r_item',
      status: 'FAIL',
      messageKey: 'm.item',
      phrase: 'row code',
      rowKey: 'r1',
    },
    diagnostic: {
      code: 'ROW_IDENTITY',
      fieldId: 'f_items',
      rowKey: 'r1',
      reason: 'duplicate',
    },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_item_code', ruleId: 'r_item', rowKey: 'r1' },
    field: { fieldId: 'f_items', slot: 'f_items', missing: 'satisfied', valueKind: 'value' },
  },
  {
    name: 'rowKey: distinct natural keys address distinct rows',
    doc: 'identity',
    members: ['rowKey'],
    state: 'valid',
    values: {
      f_items: [
        { f_row: 'r1', f_item_code: 'A' },
        { f_row: 'r2', f_item_code: 'B' },
      ],
    },
    status: 'PASS',
    rule: { ruleId: 'r_item', status: 'PASS', messageKey: 'm.item' },
    verdict: 'SUBMIT',
    blocks: false,
    field: { fieldId: 'f_item_code', slot: 'f_items', missing: 'satisfied', rowKey: 'r1' },
  },
  {
    name: 'row scoped validate: a row value the rule refuses fails only that row',
    doc: 'identity',
    members: ['rowKey'],
    state: 'invalid',
    values: { f_items: [{ f_row: 'r1', f_item_code: 'BAD' }] },
    status: 'FAIL',
    rule: {
      ruleId: 'r_item',
      status: 'FAIL',
      messageKey: 'm.item',
      phrase: 'row code',
      rowKey: 'r1',
    },
    verdict: 'BLOCKED',
    blocks: true,
    blocker: { kind: 'rule', fieldId: 'f_item_code', ruleId: 'r_item', rowKey: 'r1' },
    field: { fieldId: 'f_item_code', slot: 'f_items', missing: 'satisfied', rowKey: 'r1' },
  },
];

// ---------------------------------------------------------------------------
// Declaration refusals the compiler states with a named repair
// ---------------------------------------------------------------------------

const COMPILE_ROWS: readonly CompileRow[] = [
  {
    name: 'pattern is not a member of a field declaration',
    members: ['pattern'],
    document: documentWith({ ...field('f_x', 'string', 'text'), pattern: '^[A-Z]+$' }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].pattern',
    phrase: 'not a member of this object',
  },
  {
    name: 'exclusiveMinimum is not a member of a field declaration',
    members: ['exclusiveMinimum'],
    document: documentWith({
      ...field('f_x', 'integer', 'integer'),
      exclusiveMinimum: 1,
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].exclusiveMinimum',
    phrase: 'not a member of this object',
  },
  {
    name: 'exclusiveMaximum is not a member of a field declaration',
    members: ['exclusiveMaximum'],
    document: documentWith({
      ...field('f_x', 'integer', 'integer'),
      exclusiveMaximum: 3,
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].exclusiveMaximum',
    phrase: 'not a member of this object',
  },
  {
    name: 'step is a positive integer on integer fields, so minimum refuses zero',
    members: ['step'],
    document: documentWith({ ...field('f_x', 'integer', 'integer'), step: 0 }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].step',
    phrase: 'smallest admitted value is 1',
  },
  {
    name: 'minLength above maxLength is refused at minLength',
    members: ['minLength'],
    document: documentWith({
      ...field('f_x', 'string', 'text'),
      minLength: 5,
      maxLength: 2,
      minLengthMessageKey: 'm.len_min',
      maxLengthMessageKey: 'm.len_max',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].minLength',
    phrase: 'at or below `maxLength`',
  },
  {
    name: 'minLength is admitted on a string and refused on an integer',
    members: ['minLength'],
    document: documentWith({
      ...field('f_x', 'integer', 'integer'),
      minLength: 1,
      minLengthMessageKey: 'm.len_min',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].minLength',
    phrase: 'counts the characters',
  },
  {
    name: 'minItems above maxItems is refused at minItems',
    members: ['minItems'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row' },
      minItems: 3,
      maxItems: 2,
      fields: [field('f_row', 'string', 'text')],
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].minItems',
    phrase: 'at or below `maxItems`',
  },
  {
    name: 'minItems on an integer names the nearest value bound',
    members: ['minItems'],
    document: documentWith({ ...field('f_x', 'integer', 'integer'), minItems: 1 }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].minItems',
    phrase: 'did you mean `minimum`',
  },
  {
    name: 'minItems on an array inside another array is refused as an unaddressable row',
    members: ['minItems'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row' },
      fields: [
        field('f_row', 'string', 'text'),
        {
          fieldId: 'f_y',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_z' },
          fields: [field('f_z', 'string', 'text')],
          minItems: 1,
        },
      ],
    }),
    code: 'INVALID_RULE_SCOPE',
    path: '$.fields[0].fields[1].minItems',
    phrase: 'nested array',
  },
  {
    name: 'minimum greater than maximum is refused at minimum',
    members: ['minimum'],
    document: documentWith({
      ...field('f_x', 'integer', 'integer'),
      minimum: 5,
      maximum: 2,
      minimumMessageKey: 'm.min',
      maximumMessageKey: 'm.max',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].minimum',
    phrase: 'at or below `maximum`',
  },
  {
    name: 'minimum on a string names minLength',
    members: ['minimum'],
    document: documentWith({
      ...field('f_x', 'string', 'text'),
      minimum: 1,
      minimumMessageKey: 'm.min',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].minimum',
    phrase: 'did you mean `minLength`',
  },
  {
    name: 'minimum on an array names minItems',
    members: ['minimum'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row' },
      minimum: 1,
      minimumMessageKey: 'm.min',
      fields: [field('f_row', 'string', 'text')],
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].minimum',
    phrase: 'did you mean `minItems`',
  },
  {
    name: 'maxScale above the decimal precision is refused at maxScale',
    members: ['maxScale'],
    document: documentWith({
      ...field('f_x', 'decimal', 'decimal'),
      maxScale: 35,
      maxScaleMessageKey: 'm.scale',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].maxScale',
    phrase: 'at or below 34',
  },
  {
    name: 'maxScale on money points at the money domain scale',
    members: ['maxScale'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
      scale: 2,
      maxScale: 2,
      maxScaleMessageKey: 'm.scale',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].maxScale',
    phrase: 'states its fractional digits in `scale`',
  },
  {
    name: 'money must declare currency and scale together',
    members: ['scale'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0]',
    phrase: 'required member `scale`',
  },
  {
    name: 'money scale is bounded at six',
    members: ['scale'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'money',
      control: 'money',
      currency: 'AUD',
      scale: 7,
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].scale',
    phrase: 'largest admitted value is 6',
  },
  {
    name: 'currency is the money domain and is refused on a string',
    members: ['currency'],
    document: documentWith({ ...field('f_x', 'string', 'text'), currency: 'AUD' }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].currency',
    phrase: 'money',
  },
  {
    name: 'a quantity must declare its unit domain',
    members: ['units'],
    document: documentWith({ fieldId: 'f_x', primitive: 'quantity', control: 'quantity' }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].units',
    phrase: 'state the non-empty',
  },
  {
    name: 'a quantity unit list is non-empty',
    members: ['units'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'quantity',
      control: 'quantity',
      units: [],
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].units',
    phrase: 'at least one lower-case unit code',
  },
  {
    name: 'a quantity unit list is duplicate free',
    members: ['units'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'quantity',
      control: 'quantity',
      units: ['sqm', 'sqm'],
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].units',
    phrase: 'remove the duplicate',
  },
  {
    name: 'a quantity unit is a lower-case unit code',
    members: ['units'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'quantity',
      control: 'quantity',
      units: ['SQM'],
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].units[0]',
    phrase: 'not a lower-case unit code',
  },
  {
    name: 'units belong to a quantity declaration and nowhere else',
    members: ['units'],
    document: documentWith({ ...field('f_x', 'string', 'text'), units: ['sqm'] }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].units',
    phrase: 'domain of a `quantity`',
  },
  {
    name: 'a quantity scale is bounded at six',
    members: ['scale'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'quantity',
      control: 'quantity',
      units: ['sqm'],
      scale: 7,
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].scale',
    phrase: 'largest admitted value is 6',
  },
  {
    name: 'a duration unit is minutes, hours or seconds',
    members: ['unit'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'duration',
      control: 'duration',
      unit: 'weeks',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].unit',
    phrase: 'minutes`, `hours` or `seconds',
  },
  {
    name: 'unit belongs to a duration declaration and nowhere else',
    members: ['unit'],
    document: documentWith({ ...field('f_x', 'string', 'text'), unit: 'minutes' }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].unit',
    phrase: 'states the unit of a `duration`',
  },
  {
    name: 'option codes are unique within their field',
    members: ['options'],
    document: documentWith({
      ...field('f_x', 'string', 'select'),
      options: [
        { code: 'A', labelKey: 'm.one' },
        { code: 'A', labelKey: 'm.two' },
      ],
    }),
    code: 'DUPLICATE_IDENTIFIER',
    path: '$.fields[0].options[1].code',
    phrase: 'does not already use',
  },
  {
    name: 'options and optionSource are two authorities for one domain',
    members: ['options'],
    document: documentWith({
      ...field('f_x', 'string', 'select'),
      options: [{ code: 'A', labelKey: 'm.one' }],
      optionSource: { kind: 'host', sourceId: 'src' },
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].optionSource',
    phrase: 'two authorities',
  },
  {
    name: 'accept is a non-empty list of media types',
    members: ['accept'],
    document: documentWith({
      ...field('f_x', 'media_ref', 'media_capture'),
      accept: [],
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].accept',
    phrase: 'at least one media type',
  },
  {
    name: 'accept stores one canonical spelling per entry',
    members: ['accept'],
    document: documentWith({
      ...field('f_x', 'media_ref', 'media_capture'),
      accept: ['image/png', 'IMAGE/PNG'],
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].accept[1]',
    phrase: 'remove the duplicate',
  },
  {
    name: 'an accept entry is a media type or a leading-dot extension',
    members: ['accept'],
    document: documentWith({
      ...field('f_x', 'media_ref', 'media_capture'),
      accept: ['not a type'],
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].accept[0]',
    phrase: 'not a media type',
  },
  {
    name: 'accept constrains a capture and is refused on a string',
    members: ['accept'],
    document: documentWith({ ...field('f_x', 'string', 'text'), accept: ['image/png'] }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].accept',
    phrase: 'constrains a captured `media_ref`',
  },
  {
    name: 'minBytes above maxBytes is refused at minBytes',
    members: ['minBytes'],
    document: documentWith({
      ...field('f_x', 'media_ref', 'media_capture'),
      minBytes: 100,
      maxBytes: 10,
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].minBytes',
    phrase: 'at or below `maxBytes`',
  },
  {
    name: 'a byte bound is a positive safe integer',
    members: ['minBytes'],
    document: documentWith({
      ...field('f_x', 'media_ref', 'media_capture'),
      minBytes: 0,
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].minBytes',
    phrase: 'positive safe integer',
  },
  {
    name: 'rowsFrom sizes an array and is refused on a string',
    members: ['rowsFrom'],
    document: documentWith({
      ...field('f_x', 'string', 'text'),
      rowsFrom: '1',
      rowsFromSource: '1',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].rowsFrom',
    phrase: 'sizes an `array` field',
  },
  {
    name: 'an array declares its row identity',
    members: ['rowKey'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'array',
      fields: [field('f_row', 'string', 'text')],
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0]',
    phrase: 'required member `rowKey`',
  },
  {
    name: 'a natural rowKey names a member of the item declaration',
    members: ['rowKey'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_missing' },
      fields: [field('f_row', 'string', 'text')],
    }),
    code: 'INVALID_ROW_KEY',
    path: '$.fields[0].rowKey.fieldId',
    phrase: 'names no member',
  },
  {
    name: 'a natural rowKey is a string or integer member',
    members: ['rowKey'],
    document: documentWith({
      fieldId: 'f_x',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row' },
      fields: [field('f_row', 'decimal', 'decimal')],
    }),
    code: 'INVALID_ROW_KEY',
    path: '$.fields[0].rowKey.fieldId',
    phrase: 'declare a `string` or `integer` member',
  },
  {
    name: 'a natural rowKey cannot be written by an item rule',
    members: ['rowKey'],
    document: documentWith(
      {
        fieldId: 'f_x',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row' },
        fields: [field('f_row', 'string', 'text')],
      },
      [
        {
          ruleId: 'r_c',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_x',
          targetFieldId: 'f_row',
          evaluateOn: 'client',
          expr: '"x"',
        },
      ],
    ),
    code: 'INVALID_RULE_SCOPE',
    path: '$.rules[0].targetFieldId',
    phrase: 'natural row key',
  },
  {
    name: 'required and requiredWhen state one requirement, not two',
    members: ['requiredWhen'],
    document: documentWith({
      ...field('f_x', 'string', 'text'),
      required: true,
      requiredWhen: 'true',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].requiredWhen',
    phrase: 'state one requirement',
  },
  {
    name: 'a signature capture declares the coverage it binds',
    members: ['covers'],
    document: documentWith({
      fieldId: 'f_sig',
      primitive: 'signature_ref',
      control: 'signature_capture',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0]',
    phrase: 'declares no `covers` list',
  },
  {
    name: 'covers is admitted only on a signature capture',
    members: ['covers'],
    document: documentWith({ ...field('f_x', 'string', 'text'), covers: ['f_x'] }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].covers',
    phrase: 'admitted only on a `signature_capture`',
  },
  {
    name: 'a decimal bound is canonical decimal text',
    members: ['minimum'],
    document: documentWith({
      ...field('f_x', 'decimal', 'decimal'),
      minimum: '01.5',
      minimumMessageKey: 'm.min',
    }),
    code: 'SCHEMA_INVALID',
    path: '$.fields[0].minimum',
    phrase: 'matches none of the admitted forms',
  },
];

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

const ALL_RUNTIME_ROWS: readonly RuntimeRow[] = [
  ...REQUIRED_ROWS,
  ...CONDITIONAL_ROWS,
  ...BOUND_ROWS,
  ...STRING_ROWS,
  ...SCALE_ROWS,
  ...OPTION_ROWS,
  ...PATTERN_ROWS,
  ...WARN_ROWS,
  ...ARRAY_ROWS,
  ...MEDIA_ROWS,
  ...ROW_COUNT_ROWS,
  ...DOMAIN_ROWS,
  ...IDENTITY_ROWS,
];

const ALL_ROWS: readonly (RuntimeRow | CompileRow)[] = [...ALL_RUNTIME_ROWS, ...COMPILE_ROWS];

/** The coverage arithmetic: every group contributes the rows its host table states. */
const EXPECTED_RUNTIME_ROWS =
  REQUIRED_ROWS.length +
  CONDITIONAL_ROWS.length +
  BOUND_HOSTS.length * 8 +
  STRING_ROWS.length +
  SCALE_ROWS.length +
  OPTION_HOSTS.length * 6 +
  PATTERN_ROWS.length +
  WARN_ROWS.length +
  ARRAY_ROWS.length +
  MEDIA_ROWS.length +
  ROW_COUNT_ROWS.length +
  DOMAIN_ROWS.length +
  IDENTITY_ROWS.length;

function inputOf(row: RuntimeRow): EvaluationInput {
  return {
    values: row.values,
    ...(row.redacted === undefined
      ? {}
      : { redacted: row.redacted.map((fieldId) => ({ fieldId })) }),
    ...(row.access === undefined
      ? {}
      : {
          overlay: {
            accessVersion: 1,
            defaultAccess: 'read_write' as const,
            rules: [
              {
                kind: 'exact' as const,
                match: row.access.fieldId,
                access: row.access.access,
              },
            ],
          },
        }),
  };
}

function ruleResultOf(
  reportRules: ReturnType<typeof evaluate>['rules'],
  expectation: RuleExpectation,
): ReturnType<typeof evaluate>['rules'][number] | undefined {
  return reportRules.find(
    (result) =>
      result.ruleId === expectation.ruleId &&
      (expectation.rowKey === undefined || result.rowKey === expectation.rowKey),
  );
}

function assertRuleRow(
  schema: CompiledSchema,
  report: ReturnType<typeof evaluate>,
  row: RuntimeRow,
): void {
  const expectation = row.rule;
  if (expectation === undefined) return;
  const result = ruleResultOf(report.rules, expectation);
  expect(result, `${row.name}: the ${expectation.ruleId} result`).toBeDefined();
  if (result === undefined) return;
  expect(result.status, `${row.name}: ${expectation.ruleId} status`).toBe(expectation.status);
  if (expectation.severity !== undefined) {
    expect(result.severity, `${row.name}: ${expectation.ruleId} severity`).toBe(
      expectation.severity,
    );
  }
  if (expectation.rowKey !== undefined) {
    expect(result.rowKey, `${row.name}: ${expectation.ruleId} row`).toBe(expectation.rowKey);
  }
  if (expectation.messageKey !== undefined) {
    expect(result.messageKey, `${row.name}: ${expectation.ruleId} message`).toBe(
      expectation.messageKey,
    );
  }
  if (expectation.phrase !== undefined) {
    expect(
      messagePhrase(schema, expectation.messageKey),
      `${row.name}: the sentence names the remedy`,
    ).toContain(expectation.phrase);
  }
}

function assertDiagnosticRow(report: ReturnType<typeof evaluate>, row: RuntimeRow): void {
  const expectation = row.diagnostic;
  if (expectation === undefined) return;
  const diagnostic = report.diagnostics.find(
    (entry) =>
      entry.code === expectation.code &&
      (expectation.fieldId === undefined || entry.fieldId === expectation.fieldId) &&
      (expectation.rowKey === undefined || entry.rowKey === expectation.rowKey),
  );
  expect(diagnostic, `${row.name}: the ${expectation.code} diagnostic`).toBeDefined();
  if (diagnostic === undefined) return;
  const params = diagnostic.params;
  if (expectation.path !== undefined) {
    expect(params?.['path'], `${row.name}: the diagnostic's slot path`).toBe(expectation.path);
  }
  if (expectation.detailPhrase !== undefined) {
    const detail = params?.['detail'];
    expect(typeof detail, `${row.name}: the diagnostic states its cause`).toBe('string');
    if (typeof detail === 'string') {
      expect(detail, `${row.name}: the diagnostic names the repair`).toContain(
        expectation.detailPhrase,
      );
    }
  }
  if (expectation.reason !== undefined) {
    expect(params?.['reason'], `${row.name}: the diagnostic's reason`).toBe(expectation.reason);
  }
}

/**
 * A blocker's members, read through the union rather than by casting.
 *
 * `FormBlocker` is a discriminated union, so a member one arm carries (`ruleId`, `limit`,
 * `count`) is absent from another. These helpers are the one narrowing each member needs.
 */
function blockerFieldId(blocker: FormBlocker): string | undefined {
  return 'fieldId' in blocker ? blocker.fieldId : undefined;
}

function blockerRowKey(blocker: FormBlocker): string | number | undefined {
  return 'rowKey' in blocker ? blocker.rowKey : undefined;
}

function blockerRuleId(blocker: FormBlocker): string | undefined {
  return 'ruleId' in blocker ? blocker.ruleId : undefined;
}

function blockerMessageKey(blocker: FormBlocker): string | undefined {
  return 'messageKey' in blocker ? blocker.messageKey : undefined;
}

function blockerLimit(blocker: FormBlocker): number | readonly string[] | undefined {
  return 'limit' in blocker ? blocker.limit : undefined;
}

function blockerCount(blocker: FormBlocker): number | undefined {
  return 'count' in blocker ? blocker.count : undefined;
}

function blockerScale(blocker: FormBlocker): number | undefined {
  return 'scale' in blocker ? blocker.scale : undefined;
}

function blockerValue(blocker: FormBlocker): unknown {
  return 'value' in blocker ? blocker.value : undefined;
}

function blockerExpected(blocker: FormBlocker): number | undefined {
  return 'expected' in blocker ? blocker.expected : undefined;
}

function blockerActual(blocker: FormBlocker): number | undefined {
  return 'actual' in blocker ? blocker.actual : undefined;
}

function matchesBlocker(blocker: FormBlocker, expectation: BlockerExpectation): boolean {
  if (blocker.kind !== expectation.kind) return false;
  if (expectation.fieldId !== undefined && blockerFieldId(blocker) !== expectation.fieldId) {
    return false;
  }
  if (expectation.ruleId !== undefined && blockerRuleId(blocker) !== expectation.ruleId) {
    return false;
  }
  if (expectation.rowKey !== undefined && blockerRowKey(blocker) !== expectation.rowKey) {
    return false;
  }
  if (expectation.limit !== undefined) {
    const limit = blockerLimit(blocker);
    if (typeof limit !== 'number' || limit !== expectation.limit) return false;
  }
  if (expectation.count !== undefined && blockerCount(blocker) !== expectation.count) {
    return false;
  }
  if (expectation.scale !== undefined && blockerScale(blocker) !== expectation.scale) {
    return false;
  }
  if (expectation.value !== undefined) {
    if (JSON.stringify(blockerValue(blocker)) !== JSON.stringify(expectation.value)) return false;
  }
  if (expectation.accept !== undefined) {
    const limit = blockerLimit(blocker);
    if (!Array.isArray(limit)) return false;
    if (JSON.stringify(limit) !== JSON.stringify(expectation.accept)) return false;
  }
  if (
    expectation.messageKey !== undefined &&
    blockerMessageKey(blocker) !== expectation.messageKey
  ) {
    return false;
  }
  if (expectation.expected !== undefined && blockerExpected(blocker) !== expectation.expected) {
    return false;
  }
  if (expectation.actual !== undefined && blockerActual(blocker) !== expectation.actual) {
    return false;
  }
  return true;
}

function assertBlockerRow(schema: CompiledSchema, readiness: Readiness, row: RuntimeRow): void {
  const expectation = row.blocker;
  if (expectation === undefined) return;
  const blocker = readiness.blockers.find((candidate) => matchesBlocker(candidate, expectation));
  expect(blocker, `${row.name}: the blocker ${expectation.kind} is listed`).toBeDefined();
  if (blocker === undefined) return;
  if (expectation.phrase !== undefined) {
    const key = blockerMessageKey(blocker);
    expect(key, `${row.name}: the blocker states a message key`).toBeDefined();
    if (key === undefined) return;
    expect(
      messagePhrase(schema, key),
      `${row.name}: the blocker's sentence names the remedy`,
    ).toContain(expectation.phrase);
  }
}

function fieldOf(form: ReturnType<typeof describeFormState>, fieldId: string): FormFieldState {
  const field = form.fields.find((candidate) => candidate.fieldId === fieldId);
  if (field === undefined) throw new Error(`field ${fieldId} is not in the derived state`);
  return field;
}

function assertFieldRow(
  schema: CompiledSchema,
  form: ReturnType<typeof describeFormState>,
  row: RuntimeRow,
): void {
  const expectation = row.field;
  const field = fieldOf(form, expectation.fieldId);
  expect(field.path.join('.'), `${row.name}: the value slot path`).toBe(expectation.slot);
  if (expectation.missing !== undefined) {
    expect(field.missingRequired, `${row.name}: the required answer`).toBe(expectation.missing);
  }
  if (expectation.withheld !== undefined) {
    // A member of an array holds no field-level value, so the row's cell is where its answer
    // lives; reading the field-level member reported whatever the access rule did to a value
    // that is never there.
    const expectedRowKey = expectation.rowKey;
    const value =
      expectedRowKey === undefined
        ? field.value
        : field.rows?.find(
            (candidate) => rowKeyToken(candidate.rowKey) === rowKeyToken(expectedRowKey),
          )?.value;
    expect(value, `${row.name}: the value is withheld`).toEqual({
      kind: 'withheld',
      reason: expectation.withheld,
    });
  }
  if (expectation.valueKind === 'absent') {
    expect(field.value, `${row.name}: the value is absent`).toEqual({ kind: 'absent' });
  }
  if (expectation.valueKind === 'value') {
    expect(field.value.kind, `${row.name}: the value is present`).toBe('value');
  }
  if (expectation.cardinality !== undefined) {
    expect(field.cardinality?.kind, `${row.name}: the array cardinality`).toBe(
      expectation.cardinality,
    );
  }
  if (expectation.scale !== undefined) {
    expect(field.decimalScale?.kind, `${row.name}: the decimal scale`).toBe(expectation.scale);
  }
  if (expectation.media !== undefined) {
    expect(field.media?.kind, `${row.name}: the media constraints`).toBe(expectation.media);
  }
  if (expectation.rowCount !== undefined) {
    expect(field.rowCount?.kind, `${row.name}: the row count`).toBe(expectation.rowCount);
  }
  if (expectation.invalidValue !== undefined) {
    expect(field.invalidValue, `${row.name}: the refused option value`).toEqual(
      expectation.invalidValue,
    );
  }
  if (expectation.rowKey !== undefined) {
    const rowState: FormRowState | undefined = field.rows?.find(
      (candidate) => candidate.rowKey === expectation.rowKey,
    );
    expect(rowState, `${row.name}: the row ${String(expectation.rowKey)}`).toBeDefined();
    if (rowState !== undefined && expectation.rowInvalidValue !== undefined) {
      expect(rowState.invalidValue, `${row.name}: the row refuses the option value`).toEqual(
        expectation.rowInvalidValue,
      );
    }
  }
  if (row.warn === true && field.required) {
    expect(field.requiredSeverity, `${row.name}: a warn requirement is marked warn`).toBe('warn');
  }
}

function assertRuntimeRow(row: RuntimeRow): void {
  const schema = artifact(row.doc);
  const input = inputOf(row);
  const report = evaluate(schema, input);
  const readiness = evaluateReadiness(schema, input);
  const form = describeFormState(schema, input);

  expect(report.status, `${row.name}: the report status`).toBe(row.status);
  assertRuleRow(schema, report, row);
  assertDiagnosticRow(report, row);
  expect(readiness.verdict, `${row.name}: the admission verdict`).toBe(row.verdict);
  expect(readiness.blockers.length > 0, `${row.name}: whether the failure blocks`).toBe(row.blocks);
  expect(readiness.hasDeferredChecks, `${row.name}: the deferred handoff flag`).toBe(
    row.deferred ?? false,
  );
  assertBlockerRow(schema, readiness, row);
  assertFieldRow(schema, form, row);
}

function assertCompileRow(row: CompileRow): void {
  const result = compile(JSON.stringify(row.document));
  expect(result.ok, `${row.name}: the document is refused`).toBe(false);
  if (result.ok) return;
  const diagnostic = result.diagnostics.find(
    (entry) => entry.code === row.code && entry.path === row.path,
  );
  expect(
    diagnostic,
    `${row.name}: ${row.code} at ${row.path}\nfound: ${result.diagnostics
      .map((entry) => `${entry.code} ${entry.path}`)
      .join(', ')}`,
  ).toBeDefined();
  if (diagnostic === undefined) return;
  expect(diagnostic.detail, `${row.name}: the detail names the repair`).toContain(row.phrase);
}

describe('the validation matrix is derived from the registries', () => {
  it('the metaschema field-member inventory is the one this matrix was written against', () => {
    expect(FIELD_MEMBERS).toEqual(FIELD_MEMBER_INVENTORY);
  });

  it('every admitted validation member and every refused keyword has a row', () => {
    expect(REQUIRED_VALIDATION_MEMBERS.every((member) => FIELD_MEMBERS.includes(member))).toBe(
      true,
    );
    expect(REFUSED_KEYWORDS.every((keyword) => !FIELD_MEMBERS.includes(keyword))).toBe(true);
    const covered = new Set(ALL_ROWS.flatMap((row) => row.members));
    for (const member of REQUIRED_VALIDATION_MEMBERS) {
      expect(covered.has(member), `${member} is exercised`).toBe(true);
    }
    for (const keyword of REFUSED_KEYWORDS) {
      expect(covered.has(keyword), `${keyword} is refused by a row`).toBe(true);
    }
    for (const validation of RULE_VALIDATIONS) {
      expect(covered.has(validation), `${validation} is exercised`).toBe(true);
    }
  });

  it('the row count is the coverage table the registries state', () => {
    expect(ALL_RUNTIME_ROWS.length).toBe(EXPECTED_RUNTIME_ROWS);
    expect(ALL_ROWS.length).toBe(EXPECTED_RUNTIME_ROWS + COMPILE_ROWS.length);
  });

  it('every row names at least one member it exercises', () => {
    for (const row of ALL_ROWS) {
      expect(row.members.length, `${row.name} names a member`).toBeGreaterThan(0);
    }
  });
});

describe('runtime validation rows', () => {
  it.each(ALL_RUNTIME_ROWS)('$name', (row) => {
    // The assertions live in the shared checker, so state that this case asserts at all.
    expect.hasAssertions();
    assertRuntimeRow(row);
  });
});

describe('declaration refusal rows', () => {
  it.each(COMPILE_ROWS)('$name', (row) => {
    expect.hasAssertions();
    assertCompileRow(row);
  });
});
