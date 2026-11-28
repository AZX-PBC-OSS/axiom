import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { InspectorChange } from '@azx-pbc/axiom-form-builder';
import { describe, expect, it } from 'vitest';
import {
  copiedRecords,
  inspectorCopiedRecords,
  machineTextBlocks,
  machineTextEvidence,
  machineTextKey,
} from '../studio/machine-text.js';

/**
 * The machine-text ledger, before any panel renders it.
 *
 * The claims are the ones the product makes: a copy is recorded with who and when, it stays a gap
 * while the copied text is what the draft holds, a person's replacement removes the row, and only
 * the host's own waiver set clears the count — the studio records no approver or instant.
 */

const AT = '2026-02-03T04:05:06.000Z';
const BY = 'studio@demo';

const documentWithGap: AuthoringDocument = {
  schemaId: 'machine_text_probe',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'es'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' }],
  layout: [{ kind: 'field', fieldId: 'f_note' }],
  messages: {
    'field.f_note': { en: 'Note', es: '' },
  },
};

describe('machine-text records', () => {
  it('records the default text under the other tag with who and when', () => {
    const records = copiedRecords({
      document: documentWithGap,
      entries: [{ messageKey: 'field.f_note', locale: 'es' }],
      recordedBy: BY,
      recordedAt: AT,
    });
    expect(records).toEqual([
      {
        messageKey: 'field.f_note',
        locale: 'es',
        text: 'Note',
        recordedBy: BY,
        recordedAt: AT,
        source: 'copied-from-default',
      },
    ]);
  });

  it('does not record a copy into the default locale, or a key with no default text', () => {
    expect(
      copiedRecords({
        document: documentWithGap,
        entries: [
          { messageKey: 'field.f_note', locale: 'en' },
          { messageKey: 'field.missing', locale: 'es' },
        ],
        recordedBy: BY,
        recordedAt: AT,
      }),
    ).toEqual([]);
  });

  it('reads the inspector copy control as machine text only when it wrote the default verbatim', () => {
    const copied: InspectorChange = {
      kind: 'translations',
      fieldId: 'f_note',
      entries: [{ member: 'label', locale: 'es', text: 'Note', messageKey: 'field.f_note' }],
    };
    const human: InspectorChange = {
      kind: 'translations',
      fieldId: 'f_note',
      entries: [{ member: 'label', locale: 'es', text: 'Nota', messageKey: 'field.f_note' }],
    };
    expect(
      inspectorCopiedRecords({
        document: documentWithGap,
        change: copied,
        recordedBy: BY,
        recordedAt: AT,
      }),
    ).toHaveLength(1);
    expect(
      inspectorCopiedRecords({
        document: documentWithGap,
        change: human,
        recordedBy: BY,
        recordedAt: AT,
      }),
    ).toEqual([]);
  });
});

describe('the publish gap', () => {
  const records = copiedRecords({
    document: documentWithGap,
    entries: [{ messageKey: 'field.f_note', locale: 'es' }],
    recordedBy: BY,
    recordedAt: AT,
  });

  it('is a gap while the copied text is what the draft holds', () => {
    const written: AuthoringDocument = {
      ...documentWithGap,
      messages: { 'field.f_note': { en: 'Note', es: 'Note' } },
    };
    const evidence = machineTextEvidence(written, records, new Set());
    expect(evidence.rows).toHaveLength(1);
    expect(evidence.unwaived).toHaveLength(1);
    expect(evidence.waived).toEqual([]);
    expect(machineTextBlocks(evidence)).toBe(true);
  });

  it('stops being a gap when a person replaces the text', () => {
    const replaced: AuthoringDocument = {
      ...documentWithGap,
      messages: { 'field.f_note': { en: 'Note', es: 'Nota' } },
    };
    const evidence = machineTextEvidence(replaced, records, new Set());
    expect(evidence.rows).toEqual([]);
    expect(machineTextBlocks(evidence)).toBe(false);
  });

  it("is cleared only by the host's waiver set, which states no approver", () => {
    const written: AuthoringDocument = {
      ...documentWithGap,
      messages: { 'field.f_note': { en: 'Note', es: 'Note' } },
    };
    const evidence = machineTextEvidence(
      written,
      records,
      new Set([machineTextKey('field.f_note', 'es')]),
    );
    expect(evidence.unwaived).toEqual([]);
    expect(evidence.waived).toHaveLength(1);
    expect(evidence.waived[0]?.waived).toBe(true);
    expect(machineTextBlocks(evidence)).toBe(false);
  });
});
