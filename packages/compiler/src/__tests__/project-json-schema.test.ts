import { describe, expect, it } from 'vitest';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import {
  canonicalizeRestricted,
  DECIMAL_TEXT_PATTERN,
  INSTANT_PATTERN,
  isRecord,
  TIME_PATTERN,
  toEvaluationRecord,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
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

function validateWithDraft2020(schema: WireRecord, instance: unknown): boolean {
  // `@cfworker/json-schema` types `Schema` as an interface; `WireRecord` is plain JSON Schema data.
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
        f_note: { type: 'string' },
      },
      additionalProperties: false,
    });
    expect(Object.hasOwn(projected, 'required')).toBe(false);
    expect(validateWithDraft2020(projected, {})).toBe(true);
    expect(validateWithDraft2020(projected, { f_note: 'hello' })).toBe(true);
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

    expect(props['f_str']).toEqual({ type: 'string' });
    expect(props['f_bool']).toEqual({ type: 'boolean' });
    expect(props['f_int']).toEqual({ type: 'integer' });
    expect(props['f_dec']).toEqual({
      type: 'string',
      pattern: DECIMAL_TEXT_PATTERN.source,
      not: { const: '-0' },
    });
    expect(props['f_date']).toEqual({
      type: 'string',
      format: 'date',
      pattern: '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$',
    });
    expect(props['f_time']).toEqual({
      type: 'string',
      pattern: TIME_PATTERN.source,
    });
    expect(props['f_instant']).toEqual({
      type: 'string',
      format: 'date-time',
      pattern: INSTANT_PATTERN.source,
    });

    const arrItems = recordAt(recordAt(props, 'f_arr'), 'items');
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

    expect(props['f_status']).toEqual({ type: 'string', enum: ['PASS', 'FAIL'] });
    expect(props['f_rating']).toEqual({ type: 'integer', enum: [1, 2] });
    expect(props['f_confirm']).toEqual({ type: 'boolean', enum: [true, false] });
    expect(props['f_slot_dur']).toEqual({
      type: 'object',
      properties: {
        amount: { type: 'integer', minimum: 0, enum: [15, 30] },
        unit: { type: 'string', const: 'minutes' },
      },
      required: ['amount', 'unit'],
      additionalProperties: false,
    });
    expect(props['f_dynamic']).toEqual({ type: 'string' });
    expect(props['f_tags']).toEqual({
      type: 'array',
      items: { type: 'string', enum: ['PASS', 'FAIL'] },
      uniqueItems: true,
    });
    expect(props['f_dynamic_tags']).toEqual({
      type: 'array',
      items: { type: 'string' },
      uniqueItems: true,
    });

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
    expect(validateWithDraft2020(projected, { f_status: 'OTHER' })).toBe(false);
    expect(validateWithDraft2020(projected, { f_rating: 3 })).toBe(false);
    expect(validateWithDraft2020(projected, { f_slot_dur: { amount: 45, unit: 'minutes' } })).toBe(
      false,
    );
    expect(validateWithDraft2020(projected, { f_tags: ['PASS', 'PASS'] })).toBe(false);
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

    expect(props['f_title']).toEqual({ type: 'string', minLength: 3, maxLength: 40 });
    expect(props['f_age']).toEqual({ type: 'integer', minimum: 0, maximum: 120 });
    expect(props['f_warn_only']).toEqual({ type: 'string' });
    expect(props['f_cond_len']).toEqual({ type: 'string' });
    expect(props['f_profile']).toEqual({
      type: 'object',
      properties: {
        f_bio: { type: 'string', minLength: 5 },
      },
      additionalProperties: false,
    });
    expect(props['f_items']).toEqual({
      type: 'array',
      items: {
        type: 'object',
        properties: {
          f_item_label: { type: 'string', maxLength: 20 },
        },
        additionalProperties: false,
      },
      minItems: 1,
      maxItems: 5,
    });

    expect(validateWithDraft2020(projected, { f_title: 'ab' })).toBe(false);
    expect(validateWithDraft2020(projected, { f_title: 'abc' })).toBe(true);
    expect(validateWithDraft2020(projected, { f_age: -1 })).toBe(false);
    expect(validateWithDraft2020(projected, { f_age: 121 })).toBe(false);
    expect(validateWithDraft2020(projected, { f_age: 42 })).toBe(true);
    expect(validateWithDraft2020(projected, { f_items: [] })).toBe(false);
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

    expect(recordAt(props, 'f_dur')['uniqueItems']).toBeUndefined();
    expect(recordAt(props, 'f_s')['uniqueItems']).toBeUndefined();

    const record: WireRecord = {
      f_s: ['a', 'b'],
      f_i: [1, 2],
      f_d: ['0', '3.5'],
      f_m: [{ minor: '500', currency: 'USD', scale: 2 }],
      f_dt: ['2026-06-15'],
      f_med: [VALID_MEDIA_REF],
      f_q: [{ value: '4', unit: 'each' }],
      f_dur: [
        { amount: 10, unit: 'seconds' },
        { amount: 10, unit: 'seconds' },
      ],
    };

    expect(() => toEvaluationRecord(schema, record)).not.toThrow();
    expect(validateWithDraft2020(projected, record)).toBe(true);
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
});
