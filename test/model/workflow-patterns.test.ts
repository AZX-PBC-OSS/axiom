import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompileOptions } from '@azx-pbc/axiom-compiler';
import { createEngine, submissionVerdict, toEngineOperations } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, CompiledSchema, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';

/**
 * The workflow patterns a host composes into a multi-stage journey, executed through the public
 * doors.
 *
 * A workflow is many artifacts and one application; Axiom owns one artifact at a time. These
 * cases are the patterns a host writes around that seam, each proved against the compiler and the
 * engine rather than described: a multi-file row, a warn-and-acknowledge pair, a checklist derived
 * from a decision table, and a suggested row the array keys from its own data.
 *
 * Every document is built in memory and every assertion is an observable outcome: a compiled
 * declaration, a report entry, a patch list, a row manifest. Nothing here reads a guide or a
 * fixture, so a page may be rewritten without moving these cases. The auditable override and the
 * seeded `assigned` row are proved beside the mechanisms they belong to
 * (`test/model/computed-and-rule-matrix.test.ts` and
 * `packages/runtime/src/__tests__/engine-identity.test.ts`) and are not repeated here.
 */

const READ_WRITE: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

/** The compiled artifact, or the diagnostics that refused the document, with any dataset pins. */
function compileOrThrow(document: unknown, options: CompileOptions = {}): CompiledSchema {
  const result = compile(JSON.stringify(document), options);
  if (!result.ok) {
    throw new Error(
      result.diagnostics
        .map((entry) => `${entry.code} at ${entry.path}: ${entry.detail}`)
        .join('; '),
    );
  }
  return result.schema;
}

describe('a multi-file upload row', () => {
  it('compiles a record row carrying the file, its document type and a per-file note', () => {
    const schema = compileOrThrow({
      schemaId: 's_workflow_documents',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_documents',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_file', primitive: 'media_ref', control: 'media_capture' },
            {
              fieldId: 'f_document_type',
              primitive: 'string',
              control: 'select',
              options: [{ code: 'invoice', labelKey: 'document.invoice' }],
            },
            { fieldId: 'f_note', primitive: 'string', control: 'textarea' },
          ],
        },
      ],
      rules: [],
      messages: { 'document.invoice': { en: 'Invoice' } },
    });

    // The three members keep the primitive and control the author declared, so a renderer paints
    // a capture control, a typed select and a free-text note inside one repeating row.
    expect(schema.fields[0]).toMatchObject({
      fieldId: 'f_documents',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_file', primitive: 'media_ref', control: 'media_capture' },
        { fieldId: 'f_document_type', primitive: 'string', control: 'select' },
        { fieldId: 'f_note', primitive: 'string', control: 'textarea' },
      ],
    });
  });
});

describe('a warning with an acknowledgment as data', () => {
  const document = {
    schemaId: 's_continue_with_acknowledgment',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_area_sqm', primitive: 'decimal', control: 'decimal' },
      {
        fieldId: 'f_acknowledgement',
        primitive: 'string',
        control: 'textarea',
        requiredWhen: 'not(f_area_sqm > 0)',
        requiredMessageKey: 'msg.acknowledge',
      },
    ],
    rules: [
      {
        ruleId: 'r_area_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_area_sqm',
        evaluateOn: 'client',
        severity: 'warn',
        messageKey: 'msg.area',
        expr: 'f_area_sqm > 0',
      },
      {
        ruleId: 'r_acknowledgement_content',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_acknowledgement',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'msg.acknowledge',
        expr: 'f_area_sqm > 0 or len(trim(f_acknowledgement ?? "")) > 0',
      },
    ],
    messages: {
      'msg.area': { en: 'A zero area is unusual.' },
      'msg.acknowledge': { en: 'Acknowledge the zero area to continue.' },
    },
  } as const;

  const schema = compileOrThrow(document);

  it.each([
    {
      record: 'a zero area with no acknowledgment',
      values: { f_area_sqm: '0' },
      outcome: 'BLOCKED',
    },
    {
      record: 'a zero area acknowledged in words',
      values: { f_area_sqm: '0', f_acknowledgement: 'Measured twice, zero.' },
      outcome: 'SUBMIT',
    },
    {
      record: 'a zero area acknowledged with a blank string',
      values: { f_area_sqm: '0', f_acknowledgement: '' },
      outcome: 'BLOCKED',
    },
    {
      record: 'a zero area acknowledged with whitespace',
      values: { f_area_sqm: '0', f_acknowledgement: '   ' },
      outcome: 'BLOCKED',
    },
    { record: 'a positive area', values: { f_area_sqm: '4' }, outcome: 'SUBMIT' },
    {
      record: 'a positive area beside an empty acknowledgment',
      values: { f_area_sqm: '4', f_acknowledgement: '' },
      outcome: 'SUBMIT',
    },
  ])('$record settles as $outcome', ({ values, outcome }) => {
    // The warning never blocks (`RULES-1.1.5`); the acknowledgment is a field whose requirement
    // is the negation of the warning's own condition, and `""` counts as present, so the blocking
    // rule is what refuses a blank one.
    const verdict = submissionVerdict(schema, { values }, { tier: 'client' });
    expect(verdict.outcome).toBe(outcome);
    if (verdict.outcome === 'REFUSED') throw new Error(JSON.stringify(verdict.refusal));
    expect(verdict.report.rules.find((rule) => rule.ruleId === 'r_area_positive')).toMatchObject({
      status: values.f_area_sqm === '0' ? 'FAIL' : 'PASS',
      severity: 'warn',
    });
  });
});

describe('a checklist whose rows come from earlier answers', () => {
  it('computes the complete record array and leaves each natural row key addressable', () => {
    const table = {
      tableId: 't_checklist',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'decision_table',
      hitPolicy: 'COLLECT',
      collectLimit: 10,
      columns: [
        { columnId: 'f_kind', primitive: 'string', role: 'key' },
        { columnId: 'f_item', primitive: 'string', role: 'output' },
        { columnId: 'f_note', primitive: 'string', role: 'output' },
      ],
      rows: [
        {
          rowId: 'row_a',
          key: ['a'],
          outcome: 'PASS',
          output: { f_item: 'row-a', f_note: 'Check the earlier answer.' },
        },
      ],
    } satisfies LookupTableDocument;
    const dataset = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!dataset.ok) throw new Error('the checklist table did not compile');

    const schema = compileOrThrow(
      {
        schemaId: 's_workflow_computed_checklist',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_kind', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_checklist',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_item' },
            fields: [
              { fieldId: 'f_item', primitive: 'string', control: 'text' },
              { fieldId: 'f_note', primitive: 'string', control: 'textarea' },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_checklist',
            kind: 'compute',
            scope: 'array',
            fieldId: 'f_checklist',
            evaluateOn: 'client',
            expr: 'decide_keys(t_checklist, [f_kind])',
          },
        ],
        datasets: [{ tableId: 't_checklist', tableVersion: 1 }],
        messages: {},
      },
      { datasets: [dataset.dataset.declaration] },
    );

    const engine = createEngine(schema, {
      input: { values: { f_kind: 'a' }, overlay: READ_WRITE },
      env: { lookup: new MemoryLookupStore([table]) },
    });

    // The computed array is the whole derived row list, and the natural key each row carries is
    // the handle a host uses to address it.
    expect(engine.report().rules[0]).toMatchObject({
      status: 'PASS',
      value: [{ f_item: 'row-a', f_note: 'Check the earlier answer.' }],
    });
    expect(engine.getField('f_checklist').addressableRows).toEqual(['row-a']);
  });
});

describe('a suggested row on a natural-keyed array', () => {
  it('commits through propose and commit without spending a host id', () => {
    const schema = compileOrThrow({
      schemaId: 's_workflow_checklist',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_checklist',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item' },
          fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }],
        },
      ],
      rules: [],
    });
    let minted = 0;
    const engine = createEngine(schema, {
      input: { values: { f_checklist: [{ f_item: 'row-a' }] }, overlay: READ_WRITE },
      ports: {
        idFactory: () => {
          minted += 1;
          return `minted-${String(minted)}`;
        },
      },
    });

    // The alternative a report offered, applied the way a host applies one: projected onto engine
    // operations, staged, then committed.
    const proposed = engine.propose(
      toEngineOperations(
        [{ kind: 'append', fieldId: 'f_checklist', row: { f_item: 'row-b' } }],
        'user',
      ),
    );
    if (proposed.outcome === 'refused') throw new Error(JSON.stringify(proposed));
    const outcome = engine.commit(proposed.candidate);

    expect(outcome).toMatchObject({ outcome: 'committed' });
    if (outcome.outcome !== 'committed') return;
    expect(outcome.patches).toContainEqual(
      expect.objectContaining({ kind: 'structure', fieldId: 'f_checklist' }),
    );
    // The row's own data is its identity, so the host factory is never the identity.
    expect(minted).toBe(0);
  });
});
