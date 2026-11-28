import { readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';
import {
  createEngine,
  isRecord,
  parseRestrictedJson,
  rowKeyValue,
  SessionRefusedError,
  toFieldRef,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The reserved row spelling `current`, `RULES-6.1.2`.
 *
 * The report contract excludes the literal string from every row-key position, because the same
 * bytes name the symbolic row an item-scoped owner judged. The runtime therefore states no row
 * for it: a record that holds it cannot seal a report its own contract refuses.
 */

const repoRoot = nodePath.resolve(import.meta.dirname, '../../../..');

const OPEN = { accessVersion: 1, defaultAccess: 'read_write', rules: [] } as const;

const NATURAL: CompiledField = {
  fieldId: 'f_rows',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_key' },
  fields: [
    { fieldId: 'f_key', primitive: 'string', control: 'text' },
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
  ],
};

const ASSIGNED: CompiledField = {
  fieldId: 'f_rows',
  primitive: 'array',
  rowKey: { mode: 'assigned' },
  fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
};

const VALUE_IDENTIFIED: CompiledField = {
  fieldId: 'f_tags',
  primitive: 'array',
  items: { primitive: 'string' },
  control: 'tags',
};

function schema(field: CompiledField): CompiledSchema {
  return {
    schemaId: 'reserved_row_key',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
  };
}

/** The refusal a session open raises, or `undefined` when it opened. */
function openRefusal(
  field: CompiledField,
  values: Readonly<Record<string, unknown>>,
  idFactory?: () => string,
): unknown {
  try {
    createEngine(schema(field), {
      input: { values, overlay: OPEN },
      ports: idFactory === undefined ? {} : { idFactory },
    });
    return undefined;
  } catch (error) {
    return error;
  }
}

/** A parsed document that is a JSON object, which is the only shape a metaschema fixture has. */
function isSchema(value: unknown): value is Schema {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

describe('the reserved row spelling `current`', () => {
  it('names no row as a resolved key', () => {
    expect(rowKeyValue('current')).toBeUndefined();
    // Case is significant: the contract reserves the exact spelling, not the word.
    expect(rowKeyValue('Current')).toBe('Current');
  });

  it('refuses a natural array with one row keyed `current` at open', () => {
    const refusal = openRefusal(NATURAL, { f_rows: [{ f_key: 'current', f_qty: 1 }] });
    expect(refusal).toBeInstanceOf(SessionRefusedError);
    if (!(refusal instanceof SessionRefusedError)) throw new Error('the session opened');
    expect(refusal.refusal).toMatchObject({ code: 'IDENTITY_UNSUPPORTED', fieldId: 'f_rows' });
  });

  it('refuses a value-identified array whose item is the reserved spelling', () => {
    const refusal = openRefusal(VALUE_IDENTIFIED, { f_tags: ['current'] });
    expect(refusal).toBeInstanceOf(SessionRefusedError);
    if (!(refusal instanceof SessionRefusedError)) throw new Error('the session opened');
    expect(refusal.refusal).toMatchObject({ code: 'IDENTITY_UNSUPPORTED', fieldId: 'f_tags' });
  });

  it('refuses an `idFactory` that mints the reserved spelling', () => {
    const refusal = openRefusal(ASSIGNED, { f_rows: [{ f_qty: 1 }] }, () => 'current');
    expect(refusal).toBeInstanceOf(SessionRefusedError);
    if (!(refusal instanceof SessionRefusedError)) throw new Error('the session opened');
    expect(refusal.refusal).toMatchObject({ code: 'IDENTITY_UNSUPPORTED', fieldId: 'f_rows' });
  });

  it('refuses an append whose row states the reserved spelling', () => {
    const session = createEngine(schema(NATURAL), {
      input: { values: { f_rows: [{ f_key: 'r1', f_qty: 1 }] }, overlay: OPEN },
      ports: {},
    });
    const before = session.values();
    expect(session.append('f_rows', { f_key: 'current', f_qty: 2 }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
    expect(session.values()).toEqual(before);
  });

  it('refuses a hydrated manifest naming the reserved spelling', () => {
    const session = createEngine(schema(ASSIGNED), {
      input: { values: { f_rows: [{ f_qty: 1 }] }, overlay: OPEN },
      ports: { idFactory: () => 'r1' },
    });
    expect(session.hydrate({ f_rows: [{ f_qty: 2 }] }, { f_rows: ['current'] })).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
  });

  it('admits `Current`, and the report it seals validates against the published contract', () => {
    const document: unknown = parseRestrictedJson(
      readFileSync(nodePath.join(repoRoot, 'spec/metaschema/report.v1.json'), 'utf8'),
    );
    if (!isSchema(document)) throw new Error('the report metaschema is not a JSON object');
    const reportValidator = new Validator(document, '2020-12', false);
    const session = createEngine(schema(NATURAL), {
      input: { values: { f_rows: [{ f_key: 'Current', f_qty: 1 }] }, overlay: OPEN },
      ports: {},
    });
    expect(session.getField('f_rows').addressableRows).toEqual(['Current']);

    const validated = reportValidator.validate(session.report());
    expect(validated.errors, JSON.stringify(validated.errors)).toEqual([]);
    expect(validated.valid).toBe(true);
  });

  it('refuses a natural-key record hydrated with the reserved spelling', () => {
    const session = createEngine(schema(NATURAL), {
      input: { values: { f_rows: [{ f_key: 'r1', f_qty: 1 }] }, overlay: OPEN },
      ports: {},
    });
    const before = session.values();
    expect(session.hydrate({ f_rows: [{ f_key: 'current', f_qty: 2 }] })).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
    expect(session.values()).toEqual(before);
  });

  it('refuses an append or insert into an assigned array whose factory mints the spelling', () => {
    const session = createEngine(schema(ASSIGNED), {
      input: { values: { f_rows: [] }, overlay: OPEN },
      ports: { idFactory: () => 'current' },
    });
    const before = session.values();
    expect(session.append('f_rows', { f_qty: 1 }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
    expect(session.insert('f_rows', 0, { f_qty: 2 }, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
    expect(session.values()).toEqual(before);
  });

  it('is refused by the published report contract at every row-key position', () => {
    const document: unknown = parseRestrictedJson(
      readFileSync(nodePath.join(repoRoot, 'spec/metaschema/report.v1.json'), 'utf8'),
    );
    if (!isSchema(document)) throw new Error('the report metaschema is not a JSON object');
    const rule: CompiledRule = {
      ruleId: 'r_row',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.row',
      expr: { kind: 'literal', domain: 'boolean', value: false },
    };
    const compiled: CompiledSchema = { ...schema(NATURAL), rules: [rule] };
    const session = createEngine(compiled, {
      input: { values: { f_rows: [{ f_key: 'Current', f_qty: 1 }] }, overlay: OPEN },
      ports: {},
    });
    const sealed: unknown = structuredClone(session.report());
    if (!isRecord(sealed) || !Array.isArray(sealed['rules'])) {
      throw new Error('the report states no rules list');
    }
    const result: unknown = sealed['rules'][0];
    if (!isRecord(result)) throw new Error('the report states no rule result');
    // The runtime cannot seal this, and the contract refuses it at the position that names a
    // row, so the two boundaries agree about the spelling the engine's predicate excludes.
    result['rowKey'] = 'current';
    const validated = new Validator(document, '2020-12', false).validate(sealed);
    expect(validated.valid).toBe(false);
    expect(validated.errors.length).toBeGreaterThan(0);
  });

  it('refuses the reserved spelling at the host reference door, naming the cause', () => {
    expect(() => toFieldRef({ fieldId: 'f_x', rowKey: 'current' }, '$.redacted[0]')).toThrow(
      /reserved spelling `current`/u,
    );
  });
});
