import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  createAuthoringStore,
  createEmptySchema,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringDocument, AuthoringField } from '@azx-pbc/axiom-builder';

/**
 * A decimal field's `maxScale` is authorable and survives the store's save/load path.
 *
 * The command shape, its reader and the metaschema-coverage table are one vocabulary: a member
 * an author can write is a member the document keeps. The document is then compiled, so the
 * authoring case proves the emitted document is one the compiler admits rather than only one
 * the store stored.
 */

const SCHEMA_ID = 'max_scale_authoring';
const SCALE_MESSAGE = 'validate.amount_scale';
const SCALE_TEXT = 'Use at most two decimal places.';

function store() {
  const authoring = createAuthoringStore(
    createEmptySchema({ schemaId: SCHEMA_ID, defaultLocale: 'en', locales: ['en'] }),
  );
  for (const command of [
    {
      kind: 'addField',
      field: { fieldId: 'f_amount', label: 'Amount', primitive: 'decimal', control: 'decimal' },
    },
    {
      kind: 'setFieldDeclaration',
      fieldId: 'f_amount',
      declaration: { maxScale: 2, maxScaleMessageKey: SCALE_MESSAGE },
    },
    {
      kind: 'setMessageText',
      messageKey: SCALE_MESSAGE,
      locale: 'en',
      text: SCALE_TEXT,
    },
  ] satisfies readonly AuthoringCommand[]) {
    const outcome = authoring.dispatch(command);
    if (!outcome.ok) throw new Error(`${command.kind}: ${outcome.refusal.detail}`);
  }
  return authoring;
}

function field(document: AuthoringDocument): AuthoringField | undefined {
  return document.fields.find((entry) => entry.fieldId === 'f_amount');
}

describe('authoring a decimal maxScale', () => {
  it('round-trips maxScale and its sentence through serializeDocument and readDocument', () => {
    const authoring = store();
    expect(
      authoring.dispatch({
        kind: 'setFieldDeclaration',
        fieldId: 'f_amount',
        declaration: { maxScale: 2, maxScaleMessageKey: SCALE_MESSAGE },
      }),
    ).toMatchObject({ ok: true });

    const text = serializeDocument(authoring.getState().document);
    const read = readDocument(JSON.parse(text) as unknown);
    if (!read.ok) throw new Error(read.refusal.detail);
    expect(field(read.document)).toMatchObject({
      fieldId: 'f_amount',
      primitive: 'decimal',
      maxScale: 2,
      maxScaleMessageKey: SCALE_MESSAGE,
    });

    const compiled = compile(text);
    if (!compiled.ok) {
      throw new Error(
        compiled.diagnostics.map((entry) => `${entry.path}: ${entry.detail}`).join('\n'),
      );
    }
    expect(compiled.schema.fields[0]).toMatchObject({
      maxScale: 2,
      maxScaleMessageKey: SCALE_MESSAGE,
    });
  });

  it('refuses the member on a field that is not a decimal, at the member', () => {
    const authoring = store();
    authoring.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_count', label: 'Count', primitive: 'integer', control: 'integer' },
    });
    const outcome = authoring.dispatch({
      kind: 'setFieldDeclaration',
      fieldId: 'f_count',
      declaration: { maxScale: 2, maxScaleMessageKey: SCALE_MESSAGE },
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.code).toBe('INVALID_STRUCTURE');
    expect(outcome.refusal.path.endsWith('.maxScale')).toBe(true);
    expect(outcome.refusal.detail).toContain('integer');
    expect(outcome.refusal.detail).toContain('decimal');
  });
});
