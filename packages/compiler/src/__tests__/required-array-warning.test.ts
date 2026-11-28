import { afterEach, describe, expect, it } from 'vitest';
import { diagnosticDoc, submissionVerdict } from '@azx-pbc/axiom-runtime';
import { compile } from '@azx-pbc/axiom-compiler';
import { removeScratchDirs, runAxiom, scratchDocument } from './cli-harness.js';

/**
 * `required: true` on an array asks only that a value is present, and `[]` is a value.
 *
 * The compile reports a warning naming the field and `minItems: 1`, because an author who means
 * "block until photographed" gets no block from the requirement alone. The warning never
 * refuses the document, and `minItems: 1` is the declaration that does block.
 */

afterEach(removeScratchDirs);

interface ProbeField {
  fieldId: string;
  primitive: string;
  control?: string;
  items?: { primitive: string };
  rowKey?: { mode: 'natural' | 'assigned'; fieldId?: string };
  required?: boolean;
  requiredMessageKey?: string;
  minItems?: number;
}

function photos(extra: Partial<ProbeField> = {}): ProbeField {
  return {
    fieldId: 'f_photos',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'media_ref' },
    rowKey: { mode: 'assigned' },
    required: true,
    requiredMessageKey: 'required.photos',
    ...extra,
  };
}

function document(fields: readonly ProbeField[]): string {
  return JSON.stringify({
    schemaId: 's_required_array',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    messages: { 'required.photos': { en: 'Take at least one photo.' } },
  });
}

describe('a required list without a count', () => {
  it('warns, naming the field, the empty list it admits and `minItems: 1`', () => {
    const compiled = compile(document([photos()]));
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.warnings).toEqual([
      {
        code: 'REQUIRED_ON_ARRAY',
        path: '$.fields[0].required',
        detail: expect.stringContaining('`f_photos`'),
        messageKey: 'compile.required_on_array',
        suggestions: ['minItems: 1'],
      },
    ]);
    const detail = compiled.warnings[0]?.detail ?? '';
    expect(detail).toContain('`[]`');
    expect(detail).toContain('`minItems: 1`');
    expect(detail).toContain('blocks the submission');
  });

  it('names a required array nested in a record at its declaration path', () => {
    const compiled = compile(
      JSON.stringify({
        schemaId: 's_required_array_nested',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_site',
            primitive: 'record',
            fields: [photos()],
          },
        ],
        messages: { 'required.photos': { en: 'Take at least one photo.' } },
      }),
    );
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.warnings[0]?.path).toBe('$.fields[0].fields[0].required');
  });

  it('warns when `minItems` is stated below one', () => {
    const compiled = compile(document([photos({ minItems: 0 })]));
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.warnings.map((warning) => warning.code)).toEqual(['REQUIRED_ON_ARRAY']);
  });

  it('stays silent when `minItems: 1` states the requirement the author meant', () => {
    const compiled = compile(document([photos({ minItems: 1 })]));
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.warnings).toEqual([]);
  });

  it('stays silent for a required scalar, and for a list required by condition', () => {
    const scalar = compile(
      document([{ fieldId: 'f_note', primitive: 'string', control: 'text', required: true }]),
    );
    expect(scalar.ok).toBe(true);
    if (scalar.ok) expect(scalar.warnings).toEqual([]);
    const conditional = compile(
      JSON.stringify({
        schemaId: 's_required_when',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_photos',
            primitive: 'array',
            control: 'tags',
            items: { primitive: 'media_ref' },
            rowKey: { mode: 'assigned' },
            requiredWhen: {
              kind: 'literal',
              domain: 'boolean',
              value: true,
            },
          },
        ],
      }),
    );
    expect(conditional.ok).toBe(true);
    if (conditional.ok) expect(conditional.warnings).toEqual([]);
  });

  it('reports the finding in the runtime catalogue as a warning', () => {
    const doc = diagnosticDoc('REQUIRED_ON_ARRAY');
    expect(doc.stage).toBe('compile');
    expect(doc.severity).toBe('warn');
    expect(doc.messageKey).toBe('compile.required_on_array');
    expect(doc.fix).toContain('minItems: 1');
  });
});

describe('the readiness fact the warning points at', () => {
  it('admits `[]` under `required: true` and blocks it under `minItems: 1`', () => {
    const requiredOnly = compile(document([photos()]));
    expect(requiredOnly.ok).toBe(true);
    if (!requiredOnly.ok) return;
    expect(submissionVerdict(requiredOnly.schema, { values: { f_photos: [] } }, {}).outcome).toBe(
      'SUBMIT',
    );

    const counted = compile(document([photos({ minItems: 1 })]));
    expect(counted.ok).toBe(true);
    if (!counted.ok) return;
    // `[]` satisfies the `required` rule — the field states a value — and blocks on the count.
    const empty = submissionVerdict(counted.schema, { values: { f_photos: [] } }, {});
    expect(empty.outcome).toBe('BLOCKED');
    if (empty.outcome === 'BLOCKED') {
      expect(empty.form.blockers).toEqual([
        { kind: 'cardinality', fieldId: 'f_photos', bound: 'minItems', count: 0, limit: 1 },
      ]);
    }
    // An absent list also states zero entries, so the count blocks it beside the requirement.
    expect(submissionVerdict(counted.schema, { values: {} }, {}).outcome).toBe('BLOCKED');
    expect(submissionVerdict(counted.schema, { values: { f_photos: [MEDIA] } }, {}).outcome).toBe(
      'SUBMIT',
    );
  });
});

/** One canonical `media_ref`, so a complete list submits. */
const MEDIA = {
  id: 'photo_1',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  byteSize: 4,
  tags: [],
  status: 'CAPTURED',
};

describe('the command line renders the warning without failing the check', () => {
  it('prints the warning on the diagnostics stream and exits 0', async () => {
    const file = await scratchDocument('photos.json', JSON.parse(document([photos()])));
    const run = runAxiom(['check', file]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('valid');
    expect(run.stderr).toContain('REQUIRED_ON_ARRAY');
    expect(run.stderr).toContain('$.fields[0].required');
    expect(run.stderr).toContain('`f_photos`');
    expect(run.stderr).toContain('`minItems: 1`');
  });
});
