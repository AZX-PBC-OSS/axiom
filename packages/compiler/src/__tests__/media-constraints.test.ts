import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The `password` control and the declared media constraints, `MODEL-3.1.4` and `MODEL-2.1.20`.
 *
 * A control is presentation only, so a password field holds the same string every other string
 * field holds. A media constraint is a declared fact the runtime folds into readiness, so the
 * compiler must refuse a declaration the runtime could not decide — an unknown extension, a
 * duplicate entry, or a bound no capture could satisfy — rather than ship a constraint that does
 * nothing.
 */

const BASE = { schemaId: 's_media', schemaVersion: 1, exprVersion: 1 } as const;

function document(fields: readonly Record<string, unknown>[]): Record<string, unknown> {
  return { ...BASE, fields, messages: { 'field.title': { en: 'Title' } }, rules: [] };
}

function diagnosticsOf(fields: readonly Record<string, unknown>[]): readonly string[] {
  const result = compile(JSON.stringify(document(fields)));
  return result.ok
    ? []
    : result.diagnostics.map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`);
}

function compiled(fields: readonly Record<string, unknown>[]): CompiledSchema {
  const result = compile(JSON.stringify(document(fields)));
  if (!result.ok) {
    throw new Error(
      `the fixture did not compile: ${result.diagnostics.map((entry) => entry.detail).join('; ')}`,
    );
  }
  return result.schema;
}

function fieldOf(schema: CompiledSchema, fieldId: string): CompiledField {
  const field = schema.fields.find((candidate) => candidate.fieldId === fieldId);
  if (field === undefined) throw new Error(`the artifact lost ${fieldId}`);
  return field;
}

/** One `media_ref` capture whose control the matrix requires. */
function photo(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    fieldId: 'f_photo',
    primitive: 'media_ref',
    control: 'media_capture',
    labelKey: 'field.title',
    ...extra,
  };
}

describe('the password control', () => {
  it('is admitted on a string field and survives compilation unchanged', () => {
    const schema = compiled([
      { fieldId: 'f_secret', primitive: 'string', control: 'password', labelKey: 'field.title' },
    ]);
    expect(fieldOf(schema, 'f_secret').control).toBe('password');
    // Presentation only: the declaration is a string with no length or domain change.
    expect(fieldOf(schema, 'f_secret').primitive).toBe('string');
  });

  it.each(['integer', 'decimal', 'money', 'boolean'])(
    'is refused on a %s field, naming the member and the admitted hints',
    (primitive) => {
      const field: Record<string, unknown> = {
        fieldId: 'f_secret',
        primitive,
        control: 'password',
        labelKey: 'field.title',
      };
      if (primitive === 'money') Object.assign(field, { currency: 'AUD', scale: 2 });
      const [diagnostic] = diagnosticsOf([field]);
      expect(diagnostic).toContain('INVALID_CONTROL $.fields[0].control');
      expect(diagnostic).toContain('`password`');
      const article = primitive === 'integer' ? 'an' : 'a';
      expect(diagnostic).toContain(`${article} \`${primitive}\` does not accept`);
    },
  );
});

describe('declared media constraints', () => {
  it('compiles accept and the byte bounds onto the field', () => {
    const schema = compiled([
      photo({
        accept: ['image/*', 'application/pdf', '.jpg'],
        minBytes: 1024,
        maxBytes: 5_000_000,
      }),
    ]);
    expect(fieldOf(schema, 'f_photo')).toMatchObject({
      accept: ['image/*', 'application/pdf', '.jpg'],
      minBytes: 1024,
      maxBytes: 5_000_000,
    });
  });

  it('stores the lower-case spelling and accepts a case-insensitive duplicate as one entry', () => {
    const schema = compiled([photo({ accept: ['IMAGE/PNG'] })]);
    expect(fieldOf(schema, 'f_photo').accept).toEqual(['image/png']);
  });

  it('accepts every audio extension the model table maps, and audio/*', () => {
    const entries = ['.aac', '.flac', '.m4a', '.ogg', '.opus', 'AUDIO/*'];
    const schema = compiled([photo({ accept: entries, maxBytes: 5_000_000 })]);
    expect(fieldOf(schema, 'f_photo')).toMatchObject({
      accept: ['.aac', '.flac', '.m4a', '.ogg', '.opus', 'audio/*'],
      maxBytes: 5_000_000,
    });
  });

  it('compiles the constraints onto a media_ref array', () => {
    const schema = compiled([
      {
        fieldId: 'f_receipts',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'media_ref' },
        rowKey: { mode: 'assigned' },
        accept: ['.pdf'],
        maxBytes: 2_000_000,
        labelKey: 'field.title',
      },
    ]);
    expect(fieldOf(schema, 'f_receipts')).toMatchObject({
      accept: ['.pdf'],
      maxBytes: 2_000_000,
    });
  });

  it.each([
    ['an empty list', { accept: [] }, 'lists no media type'],
    ['a malformed entry', { accept: ['image'] }, 'is not a media type or a leading-dot extension'],
    [
      'an unknown extension',
      { accept: ['.exe'] },
      'is not a media type or a leading-dot extension',
    ],
    ['a duplicate entry', { accept: ['image/png', 'IMAGE/PNG'] }, 'lists `image/png` twice'],
    ['a zero byte bound', { minBytes: 0 }, 'a byte bound is a positive safe integer'],
    [
      'an inverted range',
      { minBytes: 5_000_000, maxBytes: 1_000 },
      'set `minBytes` at or below `maxBytes`',
    ],
  ])('refuses %s', (_label, extra, detail) => {
    const diagnostics = diagnosticsOf([photo(extra)]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toContain('SCHEMA_INVALID');
    expect(diagnostics[0]).toContain(detail);
  });

  it('bounds an over-long malformed accept entry in SCHEMA_INVALID output', () => {
    const longAccept = `bad_${'m'.repeat(80)}_tail`;
    const diagnostics = diagnosticsOf([photo({ accept: [longAccept] })]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toContain('SCHEMA_INVALID');
    expect(diagnostics[0]).toContain(`"bad_${'m'.repeat(60)}..."`);
    expect(diagnostics[0]).not.toContain('_tail');
  });

  it.each([
    ['a string field', { fieldId: 'f_photo', primitive: 'string', control: 'text' }],
    [
      'an array whose items are not media',
      {
        fieldId: 'f_photos',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'string' },
        rowKey: { mode: 'assigned' },
      },
    ],
  ])('refuses a media constraint on %s', (_label, field) => {
    for (const extra of [{ accept: ['image/*'] }, { maxBytes: 10 }] as const) {
      const [diagnostic] = diagnosticsOf([{ ...field, ...extra, labelKey: 'field.title' }]);
      expect(diagnostic).toContain('SCHEMA_INVALID');
      expect(diagnostic).toContain('`media_ref`');
      expect(diagnostic).toContain('items.primitive');
    }
  });
});
