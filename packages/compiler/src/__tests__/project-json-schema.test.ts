import { describe, expect, it } from 'vitest';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import {
  canonicalizeRestricted,
  DECIMAL_TEXT_PATTERN,
  evaluateSubmission,
  INSTANT_PATTERN,
  isRecord,
  MIME_TYPE_PATTERN,
  TIME_PATTERN,
  toEvaluationRecord,
  toWireValue,
  tryExportSubmission,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema, WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import { compile, projectJsonSchema } from '../index.js';

function compileOrThrow(
  document: Record<string, unknown>,
  options?: { readonly target?: 'server' | 'client' },
): CompiledSchema {
  const result = compile(JSON.stringify(document), options);
  if (!result.ok) {
    throw new Error(
      `expected schema to compile, got diagnostics: ${JSON.stringify(result.diagnostics)}`,
    );
  }
  return result.schema;
}

function recordAt(parent: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = parent[key];
  if (!isRecord(value)) {
    throw new Error(`expected object at ${key}`);
  }
  return value;
}

function nullableOf(schema: WireRecord): WireRecord {
  return { anyOf: [schema, { type: 'null' }] };
}

function nonNullBranchOf(parent: Record<string, unknown>, key: string): Record<string, unknown> {
  const wrapper = recordAt(parent, key);
  const arms = wrapper['anyOf'];
  if (!Array.isArray(arms) || !isRecord(arms[0])) {
    throw new Error(`expected nullable anyOf schema at ${key}`);
  }
  return arms[0];
}

function runtimeAccepts(field: CompiledField, value: unknown): boolean {
  try {
    toWireValue(value, '$.value', wireDeclarationOf(field));
    return true;
  } catch {
    return false;
  }
}

function validateWithDraft2020(
  schema: Readonly<Record<string, unknown>>,
  instance: unknown,
): boolean {
  // `@cfworker/json-schema` types `Schema` as an interface; projected schemas are plain JSON objects.
  const validator = new Validator(schema as unknown as Schema, '2020-12', false);
  return validator.validate(instance).valid;
}

const VALID_SHA256 = 'a'.repeat(64);

const VALID_MEDIA_REF: WireRecord = {
  id: 'm_photo_1',
  sha256: VALID_SHA256,
  mime: 'image/png',
  byteSize: 2048,
  capturedAt: '2026-06-15T10:30:00.000Z',
  geo: { lat: '-33.8688', lon: '151.2093', accuracyM: '5.5' },
  source: 'CAMERA',
  tags: ['front', 'exterior'],
  status: 'UPLOADED',
};

const VALID_SIGNATURE_REF: WireRecord = {
  id: 'sig_1',
  mediaRefId: 'm_sig_1',
  signerRole: 'INSPECTOR',
  signedAt: '2026-06-15T10:35:00.000Z',
  schemaVersion: 1,
  coveredTargets: [{ fieldId: 'f_str' }, { fieldId: 'f_row_name', rowKey: 'row_1' }],
  dataHash: VALID_SHA256,
  status: 'VERIFIED',
};

describe('projectJsonSchema', () => {
  it('emits a Draft 2020-12 root object with additionalProperties false and omits empty required', () => {
    const schema = compileOrThrow({
      schemaId: 'minimal_form',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    });

    const projected = projectJsonSchema(schema);

    expect(projected).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        f_note: nullableOf({ type: 'string' }),
      },
      additionalProperties: false,
    });
    expect(Object.hasOwn(projected, 'required')).toBe(false);
    expect(validateWithDraft2020(projected, {})).toBe(true);
    expect(validateWithDraft2020(projected, { f_note: 'hello' })).toBe(true);
    expect(validateWithDraft2020(projected, { f_note: null })).toBe(true);
    expect(validateWithDraft2020(projected, { f_note: 42 })).toBe(false);
    expect(validateWithDraft2020(projected, { f_extra: 'nope' })).toBe(false);
  });

  it('projects statically required fields while excluding requiredWhen and conditionally visible fields', () => {
    const schema = compileOrThrow({
      schemaId: 'req_form',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_always', primitive: 'string', control: 'text', required: true },
        { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
        {
          fieldId: 'f_conditional',
          primitive: 'string',
          control: 'text',
          requiredWhen: 'f_flag == true',
        },
        {
          fieldId: 'f_hidden_req',
          primitive: 'string',
          control: 'text',
          required: true,
          visibleWhen: 'f_flag == true',
        },
        { fieldId: 'f_second', primitive: 'integer', control: 'integer', required: true },
      ],
    });

    const projected = projectJsonSchema(schema);

    expect(projected['required']).toEqual(['f_always', 'f_second']);
    expect(validateWithDraft2020(projected, { f_always: 'ok', f_second: 1 })).toBe(true);
    expect(validateWithDraft2020(projected, { f_always: null, f_second: null })).toBe(true);
    expect(validateWithDraft2020(projected, { f_always: 'ok' })).toBe(false);
    expect(validateWithDraft2020(projected, { f_second: 1 })).toBe(false);
  });

  it('does not treat server-tier stubbed rules on a client artifact as statically required', () => {
    const serverDocument = {
      schemaId: 'client_target_form',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_client_req', primitive: 'string', control: 'text', required: true },
        { fieldId: 'f_server_cond', primitive: 'string', control: 'text' },
        { fieldId: 'f_server_vis_req', primitive: 'string', control: 'text', required: true },
      ],
      rules: [
        {
          ruleId: 'r_server_req',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_server_cond',
          evaluateOn: 'server',
          expr: 'f_client_req == "trigger"',
        },
        {
          ruleId: 'r_server_vis',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_server_vis_req',
          evaluateOn: 'server',
          expr: 'f_client_req == "show"',
        },
      ],
    };

    const clientArtifact = compileOrThrow(serverDocument, { target: 'client' });
    const projected = projectJsonSchema(clientArtifact);

    expect(projected['required']).toEqual(['f_client_req']);
  });

  it('projects all 17 Axiom wire primitives accurately and matches runtime wire validation', () => {
    const schema = compileOrThrow({
      schemaId: 'all_primitives',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_str', primitive: 'string', control: 'text', required: true },
        { fieldId: 'f_bool', primitive: 'boolean', control: 'checkbox' },
        { fieldId: 'f_int', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_dec', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_money', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
        { fieldId: 'f_date', primitive: 'date', control: 'date' },
        { fieldId: 'f_time', primitive: 'time', control: 'time' },
        { fieldId: 'f_instant', primitive: 'instant', control: 'datetime' },
        {
          fieldId: 'f_qty',
          primitive: 'quantity',
          control: 'quantity',
          units: ['kg', 'g'],
          scale: 2,
        },
        { fieldId: 'f_slot', primitive: 'timeslot', control: 'timeslot' },
        { fieldId: 'f_dur_default', primitive: 'duration', control: 'duration' },
        { fieldId: 'f_dur_hours', primitive: 'duration', control: 'duration', unit: 'hours' },
        { fieldId: 'f_addr', primitive: 'address', control: 'address' },
        { fieldId: 'f_coord', primitive: 'coordinate', control: 'map' },
        {
          fieldId: 'f_media',
          primitive: 'media_ref',
          control: 'media_capture',
          minBytes: 100,
          maxBytes: 10000,
        },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_str'],
        },
        {
          fieldId: 'f_rec',
          primitive: 'record',
          fields: [
            { fieldId: 'f_rec_code', primitive: 'string', control: 'text', required: true },
            { fieldId: 'f_rec_count', primitive: 'integer', control: 'integer' },
          ],
        },
        {
          fieldId: 'f_arr',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_name' },
          fields: [
            { fieldId: 'f_row_name', primitive: 'string', control: 'text' },
            { fieldId: 'f_row_qty', primitive: 'integer', control: 'integer', required: true },
            { fieldId: 'f_row_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
    });

    const projected = projectJsonSchema(schema);
    const props = recordAt(projected, 'properties');

    expect(props['f_str']).toEqual(nullableOf({ type: 'string' }));
    expect(props['f_bool']).toEqual(nullableOf({ type: 'boolean' }));
    expect(props['f_int']).toEqual(
      nullableOf({
        type: 'integer',
        minimum: Number.MIN_SAFE_INTEGER,
        maximum: Number.MAX_SAFE_INTEGER,
      }),
    );
    expect(props['f_dec']).toEqual(
      nullableOf({
        type: 'string',
        pattern: DECIMAL_TEXT_PATTERN.source,
        not: { const: '-0' },
      }),
    );
    expect(props['f_date']).toEqual(
      nullableOf({
        type: 'string',
        format: 'date',
        pattern: '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$',
      }),
    );
    expect(props['f_time']).toEqual(
      nullableOf({
        type: 'string',
        pattern: TIME_PATTERN.source,
      }),
    );
    expect(props['f_instant']).toEqual(
      nullableOf({
        type: 'string',
        format: 'date-time',
        pattern: INSTANT_PATTERN.source,
      }),
    );

    const arrItems = recordAt(nonNullBranchOf(props, 'f_arr'), 'items');
    expect(arrItems['required']).toEqual(['f_row_name', 'f_row_qty']);

    const fullValidRecord: WireRecord = {
      f_str: 'hello',
      f_bool: true,
      f_int: 42,
      f_dec: '-12.34',
      f_money: { minor: '1250', currency: 'AUD', scale: 2 },
      f_date: '2026-06-15',
      f_time: '09:30',
      f_instant: '2026-06-15T10:30:00.000Z',
      f_qty: { value: '3.25', unit: 'kg' },
      f_slot: {
        slotId: 'slot_morning',
        localDate: '2026-06-15',
        start: '2026-06-15T00:00:00.000Z',
        end: '2026-06-15T01:00:00.000Z',
      },
      f_dur_default: { amount: 30, unit: 'minutes' },
      f_dur_hours: { amount: 2, unit: 'hours' },
      f_addr: {
        line1: '100 George St',
        city: 'Sydney',
        region: 'NSW',
        postalCode: '2000',
        country: 'AU',
      },
      f_coord: { latitude: '-33.8688', longitude: '151.2093', accuracy: '10' },
      f_media: VALID_MEDIA_REF,
      f_sig: VALID_SIGNATURE_REF,
      f_rec: { f_rec_code: 'ABC', f_rec_count: 3 },
      f_arr: [{ f_row_name: 'row_1', f_row_qty: 2 }],
    };

    // Confirmed valid by BOTH Axiom's runtime wire reader and the projected JSON Schema.
    expect(() => toEvaluationRecord(schema, fullValidRecord)).not.toThrow();
    expect(validateWithDraft2020(projected, fullValidRecord)).toBe(true);

    // Representative rejections for wire-shape violations across primitives.
    const invalidCases: readonly [string, WireRecord][] = [
      ['decimal -0', { ...fullValidRecord, f_dec: '-0' }],
      ['decimal trailing zero', { ...fullValidRecord, f_dec: '1.50' }],
      ['decimal JSON float', { ...fullValidRecord, f_dec: 1.5 }],
      [
        'money wrong currency',
        { ...fullValidRecord, f_money: { minor: '100', currency: 'USD', scale: 2 } },
      ],
      [
        'money wrong scale',
        { ...fullValidRecord, f_money: { minor: '100', currency: 'AUD', scale: 0 } },
      ],
      [
        'money non-canonical minor',
        { ...fullValidRecord, f_money: { minor: '-0', currency: 'AUD', scale: 2 } },
      ],
      ['quantity undeclared unit', { ...fullValidRecord, f_qty: { value: '1', unit: 'lb' } }],
      [
        'timeslot missing slotId',
        {
          ...fullValidRecord,
          f_slot: {
            localDate: '2026-06-15',
            start: '2026-06-15T00:00:00.000Z',
            end: '2026-06-15T01:00:00.000Z',
          },
        },
      ],
      ['duration wrong unit', { ...fullValidRecord, f_dur_hours: { amount: 2, unit: 'minutes' } }],
      [
        'duration negative amount',
        { ...fullValidRecord, f_dur_default: { amount: -1, unit: 'minutes' } },
      ],
      [
        'address missing country',
        { ...fullValidRecord, f_addr: { line1: '100 George St', city: 'Sydney' } },
      ],
      [
        'address lowercase country',
        { ...fullValidRecord, f_addr: { line1: '100 George St', city: 'Sydney', country: 'au' } },
      ],
      [
        'coordinate float latitude',
        { ...fullValidRecord, f_coord: { latitude: -33.8, longitude: '151.2' } },
      ],
      [
        'media_ref byteSize below minBytes',
        { ...fullValidRecord, f_media: { ...VALID_MEDIA_REF, byteSize: 50 } },
      ],
      [
        'media_ref byteSize above maxBytes',
        { ...fullValidRecord, f_media: { ...VALID_MEDIA_REF, byteSize: 20000 } },
      ],
      [
        'media_ref bad sha256',
        { ...fullValidRecord, f_media: { ...VALID_MEDIA_REF, sha256: 'not-hex' } },
      ],
      [
        'signature_ref empty coveredTargets',
        { ...fullValidRecord, f_sig: { ...VALID_SIGNATURE_REF, coveredTargets: [] } },
      ],
      [
        'signature_ref reserved rowKey current',
        {
          ...fullValidRecord,
          f_sig: {
            ...VALID_SIGNATURE_REF,
            coveredTargets: [{ fieldId: 'f_row_name', rowKey: 'current' }],
          },
        },
      ],
      ['time invalid hour', { ...fullValidRecord, f_time: '24:00' }],
      ['instant missing milliseconds', { ...fullValidRecord, f_instant: '2026-06-15T10:30:00Z' }],
      ['date bad month', { ...fullValidRecord, f_date: '2026-13-01' }],
      ['date calendar-invalid', { ...fullValidRecord, f_date: '2026-02-30' }],
      [
        'media_ref duplicate tags',
        { ...fullValidRecord, f_media: { ...VALID_MEDIA_REF, tags: ['front', 'front'] } },
      ],
      ['record missing required child', { ...fullValidRecord, f_rec: { f_rec_count: 1 } }],
      ['record extra property', { ...fullValidRecord, f_rec: { f_rec_code: 'A', f_extra: 1 } }],
      ['array item missing natural row key', { ...fullValidRecord, f_arr: [{ f_row_qty: 2 }] }],
      ['array item missing required child', { ...fullValidRecord, f_arr: [{ f_row_name: 'r1' }] }],
    ];

    for (const [label, candidate] of invalidCases) {
      expect(validateWithDraft2020(projected, candidate), `expected invalid: ${label}`).toBe(false);
    }
  });

  it('projects closed options to enum and omits enum when optionSource is declared', () => {
    const schema = compileOrThrow({
      schemaId: 'options_form',
      schemaVersion: 1,
      exprVersion: 1,
      messages: {
        'opt.pass': { en: 'Pass' },
        'opt.fail': { en: 'Fail' },
        'opt.one': { en: 'One' },
        'opt.two': { en: 'Two' },
        'opt.yes': { en: 'Yes' },
        'opt.no': { en: 'No' },
        'opt.short': { en: '15m' },
        'opt.long': { en: '30m' },
      },
      fields: [
        {
          fieldId: 'f_status',
          primitive: 'string',
          control: 'select',
          options: [
            { code: 'PASS', labelKey: 'opt.pass' },
            { code: 'FAIL', labelKey: 'opt.fail' },
          ],
        },
        {
          fieldId: 'f_rating',
          primitive: 'integer',
          control: 'rating',
          options: [
            { code: 1, labelKey: 'opt.one' },
            { code: 2, labelKey: 'opt.two' },
          ],
        },
        {
          fieldId: 'f_confirm',
          primitive: 'boolean',
          control: 'radio',
          options: [
            { code: 'true', labelKey: 'opt.yes' },
            { code: 'false', labelKey: 'opt.no' },
          ],
        },
        {
          fieldId: 'f_slot_dur',
          primitive: 'duration',
          unit: 'minutes',
          control: 'select',
          options: [
            { code: 15, labelKey: 'opt.short' },
            { code: 30, labelKey: 'opt.long' },
          ],
        },
        {
          fieldId: 'f_dynamic',
          primitive: 'string',
          control: 'combobox',
          optionSource: { kind: 'host', sourceId: 'countries' },
        },
        {
          fieldId: 'f_tags',
          primitive: 'array',
          items: { primitive: 'string' },
          control: 'multiselect',
          options: [
            { code: 'PASS', labelKey: 'opt.pass' },
            { code: 'FAIL', labelKey: 'opt.fail' },
          ],
        },
        {
          fieldId: 'f_dynamic_tags',
          primitive: 'array',
          items: { primitive: 'string' },
          control: 'multiselect',
          optionSource: { kind: 'host', sourceId: 'remote_tags' },
        },
      ],
    });

    const projected = projectJsonSchema(schema);
    const props = recordAt(projected, 'properties');

    expect(props['f_status']).toEqual(nullableOf({ type: 'string', enum: ['PASS', 'FAIL'] }));
    expect(props['f_rating']).toEqual(
      nullableOf({
        type: 'integer',
        minimum: Number.MIN_SAFE_INTEGER,
        maximum: Number.MAX_SAFE_INTEGER,
        enum: [1, 2],
      }),
    );
    expect(props['f_confirm']).toEqual(nullableOf({ type: 'boolean', enum: [true, false] }));
    expect(props['f_slot_dur']).toEqual(
      nullableOf({
        type: 'object',
        properties: {
          amount: {
            type: 'integer',
            minimum: 0,
            maximum: Number.MAX_SAFE_INTEGER,
            enum: [15, 30],
          },
          unit: { type: 'string', const: 'minutes' },
        },
        required: ['amount', 'unit'],
        additionalProperties: false,
      }),
    );
    expect(props['f_dynamic']).toEqual(nullableOf({ type: 'string' }));
    expect(props['f_tags']).toEqual(
      nullableOf({
        type: 'array',
        items: nullableOf({ type: 'string', enum: ['PASS', 'FAIL'] }),
      }),
    );
    expect(props['f_dynamic_tags']).toEqual(
      nullableOf({
        type: 'array',
        items: nullableOf({ type: 'string' }),
      }),
    );

    expect(
      validateWithDraft2020(projected, {
        f_status: 'PASS',
        f_rating: 2,
        f_confirm: true,
        f_slot_dur: { amount: 15, unit: 'minutes' },
        f_dynamic: 'AU',
        f_tags: ['PASS'],
      }),
    ).toBe(true);
    expect(
      validateWithDraft2020(projected, {
        f_status: null,
        f_rating: null,
        f_confirm: null,
        f_slot_dur: null,
        f_dynamic: null,
        f_tags: ['PASS', null, null],
        f_dynamic_tags: null,
      }),
    ).toBe(true);
    expect(validateWithDraft2020(projected, { f_status: 'OTHER' })).toBe(false);
    expect(validateWithDraft2020(projected, { f_rating: 3 })).toBe(false);
    expect(validateWithDraft2020(projected, { f_slot_dur: { amount: 45, unit: 'minutes' } })).toBe(
      false,
    );
    expect(validateWithDraft2020(projected, { f_tags: ['OTHER'] })).toBe(false);
  });

  it('projects static scalar constraints across top-level, nested record, and array item fields', () => {
    const schema = compileOrThrow({
      schemaId: 'constraints_form',
      schemaVersion: 1,
      exprVersion: 1,
      messages: {
        'err.min_len': { en: 'Too short' },
        'err.max_len': { en: 'Too long' },
        'err.min': { en: 'Too small' },
        'err.max': { en: 'Too large' },
        'err.warn': { en: 'Advisory length' },
        'err.cond': { en: 'Conditional length' },
      },
      fields: [
        {
          fieldId: 'f_title',
          primitive: 'string',
          control: 'text',
          minLength: 3,
          minLengthMessageKey: 'err.min_len',
          maxLength: 40,
          maxLengthMessageKey: 'err.max_len',
        },
        {
          fieldId: 'f_age',
          primitive: 'integer',
          control: 'integer',
          minimum: 0,
          minimumMessageKey: 'err.min',
          maximum: 120,
          maximumMessageKey: 'err.max',
        },
        {
          fieldId: 'f_warn_only',
          primitive: 'string',
          control: 'text',
        },
        {
          fieldId: 'f_toggle',
          primitive: 'boolean',
          control: 'checkbox',
        },
        {
          fieldId: 'f_cond_len',
          primitive: 'string',
          control: 'text',
        },
        {
          fieldId: 'f_profile',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_bio',
              primitive: 'string',
              control: 'textarea',
              minLength: 5,
              minLengthMessageKey: 'err.min_len',
            },
          ],
        },
        {
          fieldId: 'f_items',
          primitive: 'array',
          minItems: 1,
          maxItems: 5,
          rowKey: { mode: 'assigned' },
          fields: [
            {
              fieldId: 'f_item_label',
              primitive: 'string',
              control: 'text',
              maxLength: 20,
              maxLengthMessageKey: 'err.max_len',
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_warn_len',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_warn_only',
          severity: 'warn',
          evaluateOn: 'client',
          expr: 'absent(f_warn_only) or len(f_warn_only ?? "") >= 10',
          messageKey: 'err.warn',
        },
        {
          ruleId: 'r_cond_len',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_cond_len',
          severity: 'block',
          evaluateOn: 'client',
          expr: 'f_toggle == true or len(f_cond_len ?? "") >= 8',
          messageKey: 'err.cond',
        },
      ],
    });

    const projected = projectJsonSchema(schema);
    const props = recordAt(projected, 'properties');

    expect(props['f_title']).toEqual(nullableOf({ type: 'string', minLength: 3, maxLength: 40 }));
    expect(props['f_age']).toEqual(nullableOf({ type: 'integer', minimum: 0, maximum: 120 }));
    expect(props['f_warn_only']).toEqual(nullableOf({ type: 'string' }));
    expect(props['f_cond_len']).toEqual(nullableOf({ type: 'string' }));
    expect(props['f_profile']).toEqual(
      nullableOf({
        type: 'object',
        properties: {
          f_bio: nullableOf({ type: 'string', minLength: 5 }),
        },
        additionalProperties: false,
      }),
    );
    expect(props['f_items']).toEqual(
      nullableOf({
        type: 'array',
        items: {
          type: 'object',
          properties: {
            f_item_label: nullableOf({ type: 'string', maxLength: 20 }),
          },
          additionalProperties: false,
        },
        minItems: 1,
        maxItems: 5,
      }),
    );

    expect(validateWithDraft2020(projected, { f_title: 'ab' })).toBe(false);
    expect(validateWithDraft2020(projected, { f_title: 'abc' })).toBe(true);
    expect(validateWithDraft2020(projected, { f_title: null })).toBe(true);
    expect(validateWithDraft2020(projected, { f_age: -1 })).toBe(false);
    expect(validateWithDraft2020(projected, { f_age: 121 })).toBe(false);
    expect(validateWithDraft2020(projected, { f_age: 42 })).toBe(true);
    expect(validateWithDraft2020(projected, { f_age: null })).toBe(true);
    expect(validateWithDraft2020(projected, { f_profile: null })).toBe(true);
    expect(validateWithDraft2020(projected, { f_profile: { f_bio: null } })).toBe(true);
    expect(validateWithDraft2020(projected, { f_profile: { f_bio: 'ab' } })).toBe(false);
    expect(validateWithDraft2020(projected, { f_items: null })).toBe(true);
    expect(validateWithDraft2020(projected, { f_items: [] })).toBe(false);
    expect(validateWithDraft2020(projected, { f_items: [null] })).toBe(false);
    expect(validateWithDraft2020(projected, { f_items: [{ f_item_label: null }] })).toBe(true);
    expect(validateWithDraft2020(projected, { f_items: [{ f_item_label: 'ok' }] })).toBe(true);
    expect(validateWithDraft2020(projected, { f_items: [{ f_item_label: 'x'.repeat(21) }] })).toBe(
      false,
    );
  });

  it('projects every scalar and attachment array ItemPrimitive cleanly', () => {
    const schema = compileOrThrow({
      schemaId: 'scalar_arrays',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_s',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
        },
        {
          fieldId: 'f_i',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'integer' },
        },
        {
          fieldId: 'f_d',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'decimal' },
        },
        {
          fieldId: 'f_m',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'money', currency: 'USD', scale: 2 },
        },
        {
          fieldId: 'f_dt',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'date' },
        },
        {
          fieldId: 'f_b',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'boolean' },
        },
        {
          fieldId: 'f_inst',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'instant' },
        },
        {
          fieldId: 'f_t',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'time' },
        },
        {
          fieldId: 'f_med',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'media_ref' },
          minBytes: 10,
          maxBytes: 5000,
        },
        {
          fieldId: 'f_q',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'quantity', units: ['each'], scale: 0 },
        },
        {
          fieldId: 'f_dur',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'duration', unit: 'seconds' },
        },
      ],
    });

    const projected = projectJsonSchema(schema);
    const props = recordAt(projected, 'properties');

    expect(nonNullBranchOf(props, 'f_dur')['uniqueItems']).toBeUndefined();
    expect(nonNullBranchOf(props, 'f_s')['uniqueItems']).toBeUndefined();
    expect(recordAt(nonNullBranchOf(props, 'f_b'), 'items')).toEqual(
      nullableOf({ type: 'boolean' }),
    );
    expect(recordAt(nonNullBranchOf(props, 'f_inst'), 'items')).toEqual(
      nullableOf({ type: 'string', format: 'date-time', pattern: INSTANT_PATTERN.source }),
    );
    expect(recordAt(nonNullBranchOf(props, 'f_t'), 'items')).toEqual(
      nullableOf({ type: 'string', pattern: TIME_PATTERN.source }),
    );

    const record: WireRecord = {
      f_s: ['a', 'b'],
      f_i: [1, 2],
      f_d: ['0', '3.5'],
      f_m: [{ minor: '500', currency: 'USD', scale: 2 }],
      f_dt: ['2026-06-15'],
      f_b: [true, false],
      f_inst: ['2026-06-15T10:30:00.000Z'],
      f_t: ['09:30'],
      f_med: [VALID_MEDIA_REF],
      f_q: [{ value: '4', unit: 'each' }],
      f_dur: [
        { amount: 10, unit: 'seconds' },
        { amount: 10, unit: 'seconds' },
      ],
    };

    expect(() => toEvaluationRecord(schema, record)).not.toThrow();
    expect(validateWithDraft2020(projected, record)).toBe(true);

    const clearedItemsRecord: WireRecord = {
      f_s: [null],
      f_i: [null],
      f_d: [null],
      f_m: [null],
      f_dt: [null],
      f_b: [null],
      f_inst: [null],
      f_t: [null],
      f_med: [null],
      f_q: [null],
      f_dur: [null],
    };
    expect(() => toEvaluationRecord(schema, clearedItemsRecord)).not.toThrow();
    expect(validateWithDraft2020(projected, clearedItemsRecord)).toBe(true);

    expect(
      validateWithDraft2020(projected, {
        f_med: [{ ...VALID_MEDIA_REF, byteSize: 9999 }],
      }),
    ).toBe(false);
  });

  it('enforces decimal maxScale and quantity scale in projected patterns', () => {
    const schema = compileOrThrow({
      schemaId: 'decimal_scale_form',
      schemaVersion: 1,
      exprVersion: 1,
      messages: {
        'err.scale': { en: 'Too many decimal places' },
      },
      fields: [
        {
          fieldId: 'f_scale_0',
          primitive: 'decimal',
          control: 'decimal',
          maxScale: 0,
          maxScaleMessageKey: 'err.scale',
        },
        {
          fieldId: 'f_scale_1',
          primitive: 'decimal',
          control: 'decimal',
          maxScale: 1,
          maxScaleMessageKey: 'err.scale',
        },
        {
          fieldId: 'f_scale_2',
          primitive: 'decimal',
          control: 'decimal',
          maxScale: 2,
          maxScaleMessageKey: 'err.scale',
        },
        {
          fieldId: 'f_qty_int',
          primitive: 'quantity',
          control: 'quantity',
          units: ['each'],
        },
      ],
    });

    const projected = projectJsonSchema(schema);
    const validCases: readonly WireRecord[] = [
      {
        f_scale_0: '0',
        f_scale_1: '1.5',
        f_scale_2: '-12.34',
        f_qty_int: { value: '5', unit: 'each' },
      },
      {
        f_scale_0: '-42',
        f_scale_1: '10',
        f_scale_2: '3.5',
        f_qty_int: { value: '0', unit: 'each' },
      },
    ];
    for (const candidate of validCases) {
      expect(validateWithDraft2020(projected, candidate)).toBe(true);
    }

    const invalidCases: readonly [string, Record<string, WireValue>][] = [
      ['maxScale 0 rejects fraction', { f_scale_0: '1.5' }],
      ['maxScale 0 rejects -0', { f_scale_0: '-0' }],
      ['maxScale 1 rejects 2 fractional digits', { f_scale_1: '1.25' }],
      ['maxScale 1 rejects trailing zero', { f_scale_1: '1.0' }],
      ['maxScale 2 rejects 3 fractional digits', { f_scale_2: '1.234' }],
      ['default quantity scale 0 rejects fraction', { f_qty_int: { value: '1.5', unit: 'each' } }],
    ];
    for (const [label, candidate] of invalidCases) {
      expect(validateWithDraft2020(projected, candidate), `expected invalid: ${label}`).toBe(false);
    }
  });

  it('is pure, deterministic, and passes canonicalizeRestricted with zero undefined members', () => {
    const schema = compileOrThrow({
      schemaId: 'determinism_check',
      schemaVersion: 1,
      exprVersion: 1,
      messages: {
        'm.a': { en: 'A' },
        'm.b': { en: 'B' },
        'm.min': { en: 'Min' },
      },
      fields: [
        {
          fieldId: 'f_code',
          primitive: 'string',
          required: true,
          control: 'select',
          options: [
            { code: 'A', labelKey: 'm.a' },
            { code: 'B', labelKey: 'm.b' },
          ],
        },
        {
          fieldId: 'f_count',
          primitive: 'integer',
          control: 'integer',
          minimum: 1,
          minimumMessageKey: 'm.min',
        },
        {
          fieldId: 'f_money',
          primitive: 'money',
          control: 'money',
          currency: 'AUD',
          scale: 2,
        },
        {
          fieldId: 'f_nested',
          primitive: 'record',
          fields: [
            { fieldId: 'f_inner', primitive: 'decimal', control: 'decimal', required: true },
          ],
        },
        {
          fieldId: 'f_rows',
          primitive: 'array',
          minItems: 1,
          maxItems: 3,
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
        },
      ],
    });

    const snapshotBefore = canonicalizeRestricted(schema);
    const first = projectJsonSchema(schema);
    const second = projectJsonSchema(schema);
    const snapshotAfter = canonicalizeRestricted(schema);

    expect(snapshotAfter).toBe(snapshotBefore);
    expect(first).toEqual(second);

    const canonicalFirst = canonicalizeRestricted(first);
    const canonicalSecond = canonicalizeRestricted(second);
    expect(canonicalFirst).toBe(canonicalSecond);
    expect(JSON.parse(canonicalFirst)).toEqual(first);
  });

  it('agrees with the runtime wire reader across every primitive including cleared null values', () => {
    const compiled = compileOrThrow({
      schemaId: 'wire_differential',
      schemaVersion: 1,
      exprVersion: 1,
      messages: { 'm.ok': { en: 'OK' } },
      fields: [
        { fieldId: 'f_str', primitive: 'string', control: 'text' },
        { fieldId: 'f_bool', primitive: 'boolean', control: 'checkbox' },
        { fieldId: 'f_int', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_dec', primitive: 'decimal', control: 'decimal' },
        { fieldId: 'f_money', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
        { fieldId: 'f_date', primitive: 'date', control: 'date' },
        { fieldId: 'f_time', primitive: 'time', control: 'time' },
        { fieldId: 'f_instant', primitive: 'instant', control: 'datetime' },
        { fieldId: 'f_qty', primitive: 'quantity', control: 'quantity', units: ['kg'] },
        { fieldId: 'f_slot', primitive: 'timeslot', control: 'timeslot' },
        { fieldId: 'f_dur', primitive: 'duration', control: 'duration' },
        { fieldId: 'f_addr', primitive: 'address', control: 'address' },
        { fieldId: 'f_coord', primitive: 'coordinate', control: 'map' },
        { fieldId: 'f_media', primitive: 'media_ref', control: 'media_capture' },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_str'],
        },
        {
          fieldId: 'f_rec',
          primitive: 'record',
          fields: [{ fieldId: 'f_rec_code', primitive: 'string', control: 'text' }],
        },
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_row_name', primitive: 'string', control: 'text' }],
        },
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
        },
      ],
    });

    const candidates: readonly [string, unknown][] = [
      ['null', null],
      ['empty string', ''],
      ['empty object', {}],
      ['empty array', []],
      ['false', false],
      ['0', 0],
      ['max safe integer', Number.MAX_SAFE_INTEGER],
      ['min safe integer', Number.MIN_SAFE_INTEGER],
      ['unsafe positive integer 2^53', 2 ** 53],
      ['unsafe negative integer -2^53', -(2 ** 53)],
      ['1.5', 1.5],
      ['decimal text', '1.25'],
      ['decimal scale overflow', '1.255'],
      ['integer text', '12'],
      ['date valid', '2026-06-15'],
      ['date calendar-invalid', '2026-02-30'],
      ['time valid', '09:30'],
      ['instant valid', '2026-06-15T10:30:00.000Z'],
      ['money canonical', { minor: '1250', currency: 'AUD', scale: 2 }],
      ['money scale 7', { minor: '1', currency: 'AUD', scale: 7 }],
      ['money scale 0', { minor: '1', currency: 'AUD', scale: 0 }],
      ['money negative minor', { minor: '-5', currency: 'AUD', scale: 2 }],
      ['quantity integer text', { value: '3', unit: 'kg' }],
      ['quantity fractional text', { value: '3.25', unit: 'kg' }],
      [
        'timeslot valid',
        {
          slotId: 'slot_1',
          localDate: '2026-06-15',
          start: '2026-06-15T00:00:00.000Z',
          end: '2026-06-15T01:00:00.000Z',
        },
      ],
      ['duration minutes', { amount: 30, unit: 'minutes' }],
      ['duration hours', { amount: 2, unit: 'hours' }],
      ['duration negative', { amount: -2, unit: 'minutes' }],
      ['address minimal', { line1: '1 St', city: 'Sydney', country: 'AU' }],
      ['coordinate', { latitude: '-33.8688', longitude: '151.2093' }],
      ['media_ref', VALID_MEDIA_REF],
      ['signature_ref', VALID_SIGNATURE_REF],
      ['record', { f_rec_code: 'A' }],
      ['record cleared member', { f_rec_code: null }],
      ['rows', [{ f_row_name: 'r1' }]],
      ['rows cleared member', [{ f_row_name: null }]],
      ['rows duplicate-assigned', [{ f_row_name: 'r1' }, { f_row_name: 'r1' }]],
      ['array with null element', [null]],
      ['tags', ['a', 'b']],
      ['tags duplicate', ['a', 'a']],
      ['tags with null item', ['a', null]],
      ['tags repeated nulls', ['a', null, null]],
    ];

    const projected = projectJsonSchema(compiled);
    const properties = recordAt(projected, 'properties');

    const disagreements: string[] = [];
    for (const field of compiled.fields) {
      const fieldSchema = properties[field.fieldId];
      if (!isRecord(fieldSchema)) {
        disagreements.push(`${field.fieldId}: absent from projection`);
        continue;
      }
      for (const [label, candidate] of candidates) {
        const schemaSays = validateWithDraft2020(fieldSchema, candidate);
        const runtimeSays = runtimeAccepts(field, candidate);
        if (schemaSays !== runtimeSays) {
          disagreements.push(
            `${field.fieldId} (${field.primitive}) / ${label}: schema=${String(schemaSays)} runtime=${String(runtimeSays)}`,
          );
        }
      }
    }
    expect(disagreements).toEqual([]);
  });

  it('accepts cleared top-level, nested record, and array values emitted by tryExportSubmission', () => {
    const compiled = compileOrThrow({
      schemaId: 'cleared_export_contract',
      schemaVersion: 1,
      exprVersion: 1,
      messages: { 'm.ok': { en: 'OK' } },
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_profile',
          primitive: 'record',
          fields: [{ fieldId: 'f_bio', primitive: 'string', control: 'text' }],
        },
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_row_note', primitive: 'string', control: 'text' }],
        },
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
        },
      ],
    });
    const projected = projectJsonSchema(compiled);

    const clearedTopLevel = tryExportSubmission(compiled, {
      values: { f_note: null, f_profile: null, f_rows: null, f_tags: null },
    });
    expect(clearedTopLevel.ok).toBe(true);
    if (!clearedTopLevel.ok) return;
    expect(clearedTopLevel.values).toEqual({
      f_note: null,
      f_profile: null,
      f_rows: null,
      f_tags: null,
    });
    expect(validateWithDraft2020(projected, clearedTopLevel.values)).toBe(true);

    const clearedNested = tryExportSubmission(compiled, {
      values: {
        f_note: 'ok',
        f_profile: { f_bio: null },
        f_rows: [{ f_row_note: null }],
        f_tags: ['alpha', null],
      },
    });
    expect(clearedNested.ok).toBe(true);
    if (!clearedNested.ok) return;
    expect(clearedNested.values).toEqual({
      f_note: 'ok',
      f_profile: { f_bio: null },
      f_rows: [{ f_row_note: null }],
      f_tags: ['alpha', null],
    });
    expect(validateWithDraft2020(projected, clearedNested.values)).toBe(true);
  });

  it('accepts repeated null cleared entries in a value-identity array across runtime export and projection', () => {
    const compiled = compileOrThrow({
      schemaId: 'value_identity_repeated_nulls',
      schemaVersion: 1,
      exprVersion: 1,
      messages: {
        'opt.pass': { en: 'Pass' },
        'opt.fail': { en: 'Fail' },
      },
      fields: [
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          options: [
            { code: 'PASS', labelKey: 'opt.pass' },
            { code: 'FAIL', labelKey: 'opt.fail' },
          ],
        },
        {
          fieldId: 'f_photo',
          primitive: 'media_ref',
          control: 'media_capture',
        },
      ],
    });
    const projected = projectJsonSchema(compiled);
    const props = recordAt(projected, 'properties');

    // Value-identity nullable arrays omit `uniqueItems`, whereas `media_ref.tags` keeps it.
    expect(nonNullBranchOf(props, 'f_tags')['uniqueItems']).toBeUndefined();
    const photoProps = recordAt(nonNullBranchOf(props, 'f_photo'), 'properties');
    expect(recordAt(photoProps, 'tags')['uniqueItems']).toBe(true);

    const exported = tryExportSubmission(compiled, {
      values: { f_tags: ['PASS', null, null] },
    });
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.values).toEqual({ f_tags: ['PASS', null, null] });
    expect(validateWithDraft2020(projected, exported.values)).toBe(true);
  });

  it('does not project minLength from an empty()-guarded length rule that accepts empty strings at runtime', () => {
    const compiled = compileOrThrow({
      schemaId: 'empty_guard_length',
      schemaVersion: 1,
      exprVersion: 1,
      messages: {
        'err.title_len': { en: 'Title must be at least 3 characters when provided' },
        'err.code_len': { en: 'Code must be at least 3 characters' },
      },
      fields: [
        { fieldId: 'f_title', primitive: 'string', control: 'text' },
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_title_len',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_title',
          severity: 'block',
          evaluateOn: 'client',
          expr: 'empty(f_title) or len(f_title ?? "") >= 3',
          messageKey: 'err.title_len',
        },
        {
          ruleId: 'r_code_len',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_code',
          severity: 'block',
          evaluateOn: 'client',
          expr: 'absent(f_code) or len(f_code ?? "") >= 3',
          messageKey: 'err.code_len',
        },
      ],
    });

    const projected = projectJsonSchema(compiled);
    const props = recordAt(projected, 'properties');

    expect(props['f_title']).toEqual(nullableOf({ type: 'string' }));
    expect(props['f_code']).toEqual(nullableOf({ type: 'string', minLength: 3 }));

    // Empty string is accepted by both runtime submission evaluation and the projected schema.
    const emptyTitleEval = evaluateSubmission(compiled, { values: { f_title: '' } });
    expect(emptyTitleEval.outcome).toBe('evaluated');
    if (emptyTitleEval.outcome !== 'evaluated') return;
    expect(emptyTitleEval.readiness.verdict).toBe('SUBMIT');
    expect(validateWithDraft2020(projected, { f_title: '' })).toBe(true);

    // Non-empty valid string is accepted by both.
    const validTitleEval = evaluateSubmission(compiled, { values: { f_title: 'abc' } });
    expect(validTitleEval.outcome).toBe('evaluated');
    if (validTitleEval.outcome !== 'evaluated') return;
    expect(validTitleEval.readiness.verdict).toBe('SUBMIT');
    expect(validateWithDraft2020(projected, { f_title: 'abc' })).toBe(true);

    // Non-empty short string still blocks at runtime.
    const shortTitleEval = evaluateSubmission(compiled, { values: { f_title: 'ab' } });
    expect(shortTitleEval.outcome).toBe('evaluated');
    if (shortTitleEval.outcome !== 'evaluated') return;
    expect(shortTitleEval.readiness.verdict).toBe('BLOCKED');

    // By contrast, `absent(f_code) or len(f_code ?? "") >= 3` rejects `""` in both runtime and schema.
    const emptyCodeEval = evaluateSubmission(compiled, { values: { f_code: '' } });
    expect(emptyCodeEval.outcome).toBe('evaluated');
    if (emptyCodeEval.outcome !== 'evaluated') return;
    expect(emptyCodeEval.readiness.verdict).toBe('BLOCKED');
    expect(validateWithDraft2020(projected, { f_code: '' })).toBe(false);
  });

  const lengthBoundCases: readonly {
    readonly label: string;
    readonly expr: string;
    readonly expectedBounds: Readonly<Record<string, number>>;
    readonly accepted: readonly WireRecord[];
    readonly rejected: readonly WireRecord[];
  }[] = [
    {
      label: 'documented strict greater-than idiom (absent(f_note) or len(f_note) > 0)',
      expr: 'absent(f_note) or len(f_note) > 0',
      expectedBounds: { minLength: 1 },
      accepted: [{}, { f_note: 'a' }, { f_note: 'abc' }],
      rejected: [{ f_note: '' }],
    },
    {
      label:
        'null-and-absent guarded strict greater-than (absent(f_note) or f_note == null or len(f_note) > 0)',
      expr: 'absent(f_note) or f_note == null or len(f_note) > 0',
      expectedBounds: { minLength: 1 },
      accepted: [{}, { f_note: null }, { f_note: 'a' }],
      rejected: [{ f_note: '' }],
    },
    {
      label: 'left-oriented strict greater-than (len(f_note) > 2)',
      expr: 'absent(f_note) or len(f_note) > 2',
      expectedBounds: { minLength: 3 },
      accepted: [{}, { f_note: 'abc' }, { f_note: 'abcd' }],
      rejected: [{ f_note: '' }, { f_note: 'ab' }],
    },
    {
      label: 'left-oriented >= (len(f_note) >= 3)',
      expr: 'absent(f_note) or len(f_note) >= 3',
      expectedBounds: { minLength: 3 },
      accepted: [{}, { f_note: 'abc' }, { f_note: 'abcd' }],
      rejected: [{ f_note: '' }, { f_note: 'ab' }],
    },
    {
      label: 'left-oriented <= (len(f_note) <= 5)',
      expr: 'absent(f_note) or len(f_note) <= 5',
      expectedBounds: { maxLength: 5 },
      accepted: [{}, { f_note: '' }, { f_note: 'abcde' }],
      rejected: [{ f_note: 'abcdef' }],
    },
    {
      label: 'left-oriented strict less-than (len(f_note) < 5)',
      expr: 'absent(f_note) or len(f_note) < 5',
      expectedBounds: { maxLength: 4 },
      accepted: [{}, { f_note: '' }, { f_note: 'abcd' }],
      rejected: [{ f_note: 'abcde' }],
    },
    {
      label: 'mirrored strict less-than (0 < len(f_note))',
      expr: 'absent(f_note) or 0 < len(f_note)',
      expectedBounds: { minLength: 1 },
      accepted: [{}, { f_note: 'a' }, { f_note: 'abc' }],
      rejected: [{ f_note: '' }],
    },
    {
      label: 'mirrored <= (3 <= len(f_note))',
      expr: 'absent(f_note) or 3 <= len(f_note)',
      expectedBounds: { minLength: 3 },
      accepted: [{}, { f_note: 'abc' }, { f_note: 'abcd' }],
      rejected: [{ f_note: '' }, { f_note: 'ab' }],
    },
    {
      label: 'mirrored strict greater-than (5 > len(f_note))',
      expr: 'absent(f_note) or 5 > len(f_note)',
      expectedBounds: { maxLength: 4 },
      accepted: [{}, { f_note: '' }, { f_note: 'abcd' }],
      rejected: [{ f_note: 'abcde' }],
    },
    {
      label: 'mirrored >= (5 >= len(f_note))',
      expr: 'absent(f_note) or 5 >= len(f_note)',
      expectedBounds: { maxLength: 5 },
      accepted: [{}, { f_note: '' }, { f_note: 'abcde' }],
      rejected: [{ f_note: 'abcdef' }],
    },
    {
      label: 'left-oriented strict < 1 boundary projects maxLength 0',
      expr: 'absent(f_note) or len(f_note) < 1',
      expectedBounds: { maxLength: 0 },
      accepted: [{}, { f_note: '' }],
      rejected: [{ f_note: 'a' }],
    },
    {
      label: 'mirrored strict 1 > boundary projects maxLength 0',
      expr: 'absent(f_note) or 1 > len(f_note)',
      expectedBounds: { maxLength: 0 },
      accepted: [{}, { f_note: '' }],
      rejected: [{ f_note: 'a' }],
    },
    {
      label: 'left-oriented strict > -1 boundary projects minLength 0',
      expr: 'absent(f_note) or len(f_note) > -1',
      expectedBounds: { minLength: 0 },
      accepted: [{}, { f_note: '' }, { f_note: 'a' }],
      rejected: [],
    },
    {
      label: 'mirrored strict -1 < boundary projects minLength 0',
      expr: 'absent(f_note) or -1 < len(f_note)',
      expectedBounds: { minLength: 0 },
      accepted: [{}, { f_note: '' }, { f_note: 'a' }],
      rejected: [],
    },
  ];

  it.each(lengthBoundCases)(
    'projects string length bounds and agrees with runtime evaluation for $label',
    ({ expr, expectedBounds, accepted, rejected }) => {
      const compiled = compileOrThrow({
        schemaId: 'length_bound_matrix',
        schemaVersion: 1,
        exprVersion: 1,
        messages: { 'err.len': { en: 'Invalid note length' } },
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
        rules: [
          {
            ruleId: 'r_note_len',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_note',
            severity: 'block',
            evaluateOn: 'client',
            expr,
            messageKey: 'err.len',
          },
        ],
      });

      const projected = projectJsonSchema(compiled);
      const props = recordAt(projected, 'properties');
      expect(props['f_note']).toEqual(nullableOf({ type: 'string', ...expectedBounds }));

      for (const values of accepted) {
        const evaluated = evaluateSubmission(compiled, { values });
        expect(evaluated.outcome).toBe('evaluated');
        if (evaluated.outcome !== 'evaluated') return;
        expect(evaluated.readiness.verdict).toBe('SUBMIT');
        expect(validateWithDraft2020(projected, values)).toBe(true);
      }

      for (const values of rejected) {
        const evaluated = evaluateSubmission(compiled, { values });
        expect(evaluated.outcome).toBe('evaluated');
        if (evaluated.outcome !== 'evaluated') return;
        expect(evaluated.readiness.verdict).toBe('BLOCKED');
        expect(validateWithDraft2020(projected, values)).toBe(false);
      }
    },
  );

  it.each([
    {
      label: 'left-oriented > MAX_SAFE_INTEGER (+1 overflow)',
      expr: 'absent(f_note) or len(f_note) > 9007199254740991',
      runtimeAcceptsSample: false,
    },
    {
      label: 'mirrored MAX_SAFE_INTEGER < (+1 overflow)',
      expr: 'absent(f_note) or 9007199254740991 < len(f_note)',
      runtimeAcceptsSample: false,
    },
    {
      label: 'left-oriented < 0 (-1 underflow)',
      expr: 'absent(f_note) or len(f_note) < 0',
      runtimeAcceptsSample: false,
    },
    {
      label: 'mirrored 0 > (-1 underflow)',
      expr: 'absent(f_note) or 0 > len(f_note)',
      runtimeAcceptsSample: false,
    },
    {
      label: 'left-oriented > -2 (negative minLength)',
      expr: 'absent(f_note) or len(f_note) > -2',
      runtimeAcceptsSample: true,
    },
    {
      label: 'mirrored -2 < (negative minLength)',
      expr: 'absent(f_note) or -2 < len(f_note)',
      runtimeAcceptsSample: true,
    },
    {
      label: 'left-oriented >= -1 (negative minLength)',
      expr: 'absent(f_note) or len(f_note) >= -1',
      runtimeAcceptsSample: true,
    },
    {
      label: 'left-oriented <= -1 (negative maxLength)',
      expr: 'absent(f_note) or len(f_note) <= -1',
      runtimeAcceptsSample: false,
    },
    {
      label: 'mirrored -1 >= (negative maxLength)',
      expr: 'absent(f_note) or -1 >= len(f_note)',
      runtimeAcceptsSample: false,
    },
    {
      label: 'mirrored -1 <= (negative minLength)',
      expr: 'absent(f_note) or -1 <= len(f_note)',
      runtimeAcceptsSample: true,
    },
  ])(
    'omits projected length bounds at safe-integer and negative boundaries: $label',
    ({ expr, runtimeAcceptsSample }) => {
      const compiled = compileOrThrow({
        schemaId: 'length_bound_overflow',
        schemaVersion: 1,
        exprVersion: 1,
        messages: { 'err.len': { en: 'Invalid note length' } },
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
        rules: [
          {
            ruleId: 'r_note_len',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_note',
            severity: 'block',
            evaluateOn: 'client',
            expr,
            messageKey: 'err.len',
          },
        ],
      });

      const projected = projectJsonSchema(compiled);
      const props = recordAt(projected, 'properties');
      expect(props['f_note']).toEqual(nullableOf({ type: 'string' }));
      expect(() => canonicalizeRestricted(projected)).not.toThrow();

      for (const sample of ['', 'abc']) {
        const evaluated = evaluateSubmission(compiled, { values: { f_note: sample } });
        expect(evaluated.outcome).toBe('evaluated');
        if (evaluated.outcome !== 'evaluated') return;
        expect(evaluated.readiness.verdict).toBe(runtimeAcceptsSample ? 'SUBMIT' : 'BLOCKED');
        // Projection without the unsafe/negative bound stays valid Draft 2020-12 and never rejects
        // values accepted by runtime.
        expect(validateWithDraft2020(projected, { f_note: sample })).toBe(true);
      }
    },
  );

  it('defaults safe-integer bounds across all six integer wire sites and rejects 2^53 and -2^53', () => {
    const unsafePos = 2 ** 53;
    const unsafeNeg = -(2 ** 53);

    const compiled = compileOrThrow({
      schemaId: 'safe_integer_bounds',
      schemaVersion: 1,
      exprVersion: 1,
      messages: {
        'err.min': { en: 'Too small' },
        'err.max': { en: 'Too large' },
        'opt.one': { en: 'One' },
        'opt.two': { en: 'Two' },
      },
      fields: [
        { fieldId: 'f_int', primitive: 'integer', control: 'integer' },
        {
          fieldId: 'f_int_min_only',
          primitive: 'integer',
          control: 'integer',
          minimum: 10,
          minimumMessageKey: 'err.min',
        },
        {
          fieldId: 'f_int_max_only',
          primitive: 'integer',
          control: 'integer',
          maximum: 50,
          maximumMessageKey: 'err.max',
        },
        {
          fieldId: 'f_int_arr',
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'integer' },
        },
        {
          fieldId: 'f_int_arr_enum',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'integer' },
          options: [
            { code: 1, labelKey: 'opt.one' },
            { code: 2, labelKey: 'opt.two' },
          ],
        },
        { fieldId: 'f_dur', primitive: 'duration', control: 'duration' },
        { fieldId: 'f_media_unbounded', primitive: 'media_ref', control: 'media_capture' },
        {
          fieldId: 'f_media_bounded',
          primitive: 'media_ref',
          control: 'media_capture',
          minBytes: 16,
          maxBytes: 4096,
        },
        {
          fieldId: 'f_sig',
          primitive: 'signature_ref',
          control: 'signature_capture',
          covers: ['f_int'],
        },
      ],
    });

    const projected = projectJsonSchema(compiled);
    const props = recordAt(projected, 'properties');

    // 1. integer fields (unbounded and one-sided bounds preserve tighter declared bounds).
    expect(props['f_int']).toEqual(
      nullableOf({
        type: 'integer',
        minimum: Number.MIN_SAFE_INTEGER,
        maximum: Number.MAX_SAFE_INTEGER,
      }),
    );
    expect(props['f_int_min_only']).toEqual(
      nullableOf({
        type: 'integer',
        minimum: 10,
        maximum: Number.MAX_SAFE_INTEGER,
      }),
    );
    expect(props['f_int_max_only']).toEqual(
      nullableOf({
        type: 'integer',
        minimum: Number.MIN_SAFE_INTEGER,
        maximum: 50,
      }),
    );

    // 2. integer array items (unbounded and with enum).
    expect(nonNullBranchOf(props, 'f_int_arr')['items']).toEqual(
      nullableOf({
        type: 'integer',
        minimum: Number.MIN_SAFE_INTEGER,
        maximum: Number.MAX_SAFE_INTEGER,
      }),
    );
    expect(nonNullBranchOf(props, 'f_int_arr_enum')['items']).toEqual(
      nullableOf({
        type: 'integer',
        minimum: Number.MIN_SAFE_INTEGER,
        maximum: Number.MAX_SAFE_INTEGER,
        enum: [1, 2],
      }),
    );

    // 3. duration.amount preserves minimum 0 and bounds maximum to MAX_SAFE_INTEGER.
    const durProps = recordAt(nonNullBranchOf(props, 'f_dur'), 'properties');
    expect(durProps['amount']).toEqual({
      type: 'integer',
      minimum: 0,
      maximum: Number.MAX_SAFE_INTEGER,
    });

    // 4. media_ref.byteSize defaults maximum to MAX_SAFE_INTEGER when maxBytes is absent,
    //    and preserves declared maxBytes when present; mime uses runtime MIME_TYPE_PATTERN.
    const unboundedMediaProps = recordAt(nonNullBranchOf(props, 'f_media_unbounded'), 'properties');
    expect(unboundedMediaProps['byteSize']).toEqual({
      type: 'integer',
      minimum: 0,
      maximum: Number.MAX_SAFE_INTEGER,
    });
    expect(unboundedMediaProps['mime']).toEqual({
      type: 'string',
      pattern: MIME_TYPE_PATTERN.source,
    });

    const boundedMediaProps = recordAt(nonNullBranchOf(props, 'f_media_bounded'), 'properties');
    expect(boundedMediaProps['byteSize']).toEqual({
      type: 'integer',
      minimum: 16,
      maximum: 4096,
    });

    // 5 & 6. signature_ref.schemaVersion and coveredTargets[].rowKey integer arm.
    const sigProps = recordAt(nonNullBranchOf(props, 'f_sig'), 'properties');
    expect(sigProps['schemaVersion']).toEqual({
      type: 'integer',
      minimum: 1,
      maximum: Number.MAX_SAFE_INTEGER,
    });
    const targetProps = recordAt(
      recordAt(recordAt(sigProps, 'coveredTargets'), 'items'),
      'properties',
    );
    expect(targetProps['rowKey']).toEqual({
      oneOf: [
        { type: 'string', minLength: 1, not: { const: 'current' } },
        {
          type: 'integer',
          minimum: Number.MIN_SAFE_INTEGER,
          maximum: Number.MAX_SAFE_INTEGER,
        },
      ],
    });

    // Safe boundary values are accepted by both runtime wire validation and projected schema.
    const safeBoundaryRecords: readonly WireRecord[] = [
      { f_int: Number.MAX_SAFE_INTEGER },
      { f_int: Number.MIN_SAFE_INTEGER },
      { f_int_arr: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER] },
      { f_dur: { amount: Number.MAX_SAFE_INTEGER, unit: 'minutes' } },
      { f_media_unbounded: { ...VALID_MEDIA_REF, byteSize: Number.MAX_SAFE_INTEGER } },
      {
        f_sig: {
          ...VALID_SIGNATURE_REF,
          schemaVersion: Number.MAX_SAFE_INTEGER,
          coveredTargets: [
            { fieldId: 'f_int', rowKey: Number.MAX_SAFE_INTEGER },
            { fieldId: 'f_int', rowKey: Number.MIN_SAFE_INTEGER },
          ],
        },
      },
    ];
    for (const candidate of safeBoundaryRecords) {
      expect(() => toEvaluationRecord(compiled, candidate)).not.toThrow();
      expect(validateWithDraft2020(projected, candidate)).toBe(true);
    }

    // Unsafe integers 2^53 and -2^53 are rejected by both runtime and projected schema across all 6 sites.
    const unsafeCases: readonly [string, Record<string, unknown>][] = [
      ['integer field 2^53', { f_int: unsafePos }],
      ['integer field -2^53', { f_int: unsafeNeg }],
      ['integer array item 2^53', { f_int_arr: [unsafePos] }],
      ['integer array item -2^53', { f_int_arr: [unsafeNeg] }],
      ['duration.amount 2^53', { f_dur: { amount: unsafePos, unit: 'minutes' } }],
      [
        'media_ref.byteSize 2^53 (unbounded)',
        { f_media_unbounded: { ...VALID_MEDIA_REF, byteSize: unsafePos } },
      ],
      [
        'signature_ref.schemaVersion 2^53',
        { f_sig: { ...VALID_SIGNATURE_REF, schemaVersion: unsafePos } },
      ],
      [
        'signature_ref.coveredTargets[].rowKey 2^53',
        {
          f_sig: {
            ...VALID_SIGNATURE_REF,
            coveredTargets: [{ fieldId: 'f_int', rowKey: unsafePos }],
          },
        },
      ],
      [
        'signature_ref.coveredTargets[].rowKey -2^53',
        {
          f_sig: {
            ...VALID_SIGNATURE_REF,
            coveredTargets: [{ fieldId: 'f_int', rowKey: unsafeNeg }],
          },
        },
      ],
    ];
    for (const [label, candidate] of unsafeCases) {
      expect(() => toEvaluationRecord(compiled, candidate), `runtime rejects ${label}`).toThrow();
      expect(validateWithDraft2020(projected, candidate), `schema rejects ${label}`).toBe(false);
    }
  });
});
