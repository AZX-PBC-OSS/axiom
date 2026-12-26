import { describe, expect, it } from 'vitest';
import {
  createEngine,
  evaluateSubmission,
  fieldKey,
  signatureBinding,
  submissionVerdict,
  tryExportSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledField,
  CompiledSchema,
  FieldRef,
  SubmissionRefusal,
} from '@azx-pbc/axiom-runtime';

/**
 * Held-state reconciliation for withheld `write_only` bindings, unseen omitted rows,
 * natural-key export-admission parity, and scalar array protection.
 */

function refusalOf(outcome: ReturnType<typeof evaluateSubmission>): {
  readonly code: string;
  readonly path: string;
  readonly detail: string;
} {
  if (outcome.outcome === 'evaluated') throw new Error('expected a refusal, got a report');
  return outcome.refusal;
}

/**
 * Asserts one refusal is the `ACCESS_DENIED` an unattested held `write_only` binding states, and
 * returns it so the caller can state what the refusal must not disclose.
 */
function expectHeldWriteOnlyRefusal(
  outcome: ReturnType<typeof evaluateSubmission>,
  fieldId: string,
): SubmissionRefusal {
  if (outcome.outcome !== 'refused') {
    throw new Error(`expected an ACCESS_DENIED refusal over ${fieldId}`);
  }
  expect(outcome.refusal.code).toBe('ACCESS_DENIED');
  expect(outcome.refusal.detail).toContain('held write_only binding is withheld from this session');
  expect(outcome.refusal.cause).toMatchObject({
    kind: 'write',
    write: { code: 'ACCESS_DENIED', fieldId },
    access: 'write_only',
    enabled: true,
  });
  return outcome.refusal;
}

/** Shared assigned-array schema with one readable member and one write_only member. */
function assignedSecretSchema(
  schemaId: string,
  extraRowFields: readonly CompiledField[] = [],
  extraTopFields: readonly CompiledField[] = [],
): CompiledSchema {
  return {
    schemaId,
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      ...extraTopFields,
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [
          { fieldId: 'f_item', primitive: 'string', control: 'text' },
          { fieldId: 'f_row_secret', primitive: 'string', control: 'password' },
          ...extraRowFields,
        ],
      },
    ],
  };
}

const ASSIGNED_SECRET_SCHEMA: CompiledSchema = assignedSecretSchema(
  'write_only_held_assigned_rows',
);
const ASSIGNED_SECRET_ENTRIES: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_item', access: 'read_write' },
  { fieldId: 'f_row_secret', access: 'write_only' },
];

describe('held write_only reconciliation and unseen-row preservation', () => {
  describe('clearing containers that hold unattested write_only bindings', () => {
    const SENTINEL = 'SENTINEL-SECRET-4b7';
    const CONTAINER_SCHEMA: CompiledSchema = assignedSecretSchema(
      'write_only_held_containers',
      [
        {
          fieldId: 'f_block',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_deep',
              primitive: 'record',
              fields: [{ fieldId: 'f_deep_secret', primitive: 'string', control: 'password' }],
            },
          ],
        },
      ],
      [
        {
          fieldId: 'f_rec',
          primitive: 'record',
          fields: [
            { fieldId: 'f_secret', primitive: 'string', control: 'password' },
            {
              fieldId: 'f_inner',
              primitive: 'record',
              fields: [{ fieldId: 'f_inner_secret', primitive: 'string', control: 'password' }],
            },
          ],
        },
      ],
    );
    const CONTAINER_ENTRIES: readonly AccessEntry[] = [
      { fieldId: 'f_rec', access: 'read_write' },
      { fieldId: 'f_secret', access: 'write_only' },
      { fieldId: 'f_inner', access: 'read_write' },
      { fieldId: 'f_inner_secret', access: 'write_only' },
      ...ASSIGNED_SECRET_ENTRIES,
      { fieldId: 'f_block', access: 'read_write' },
      { fieldId: 'f_deep', access: 'read_write' },
      { fieldId: 'f_deep_secret', access: 'write_only' },
    ];

    it('refuses clearing a record with an unattested write_only descendant at depth 1 or 2 and preserves it when omitted', () => {
      // Depth 1: `record -> write_only`.
      const depthOne = expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          CONTAINER_SCHEMA,
          { values: { f_rec: null } },
          { tier: 'server' },
          { heldValues: { f_rec: { f_secret: SENTINEL } } },
          { kind: 'access', entries: CONTAINER_ENTRIES },
        ),
        'f_secret',
      );
      expect(JSON.stringify(depthOne)).not.toContain(SENTINEL);

      // Depth 2: `record -> record -> write_only`.
      expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          CONTAINER_SCHEMA,
          { values: { f_rec: null } },
          { tier: 'server' },
          { heldValues: { f_rec: { f_inner: { f_inner_secret: SENTINEL } } } },
          { kind: 'access', entries: CONTAINER_ENTRIES },
        ),
        'f_inner_secret',
      );

      // Omitting the binding rather than clearing its container keeps the server's value.
      const omitted = evaluateSubmission(
        CONTAINER_SCHEMA,
        { values: { f_rec: {} } },
        { tier: 'server' },
        { heldValues: { f_rec: { f_secret: SENTINEL } } },
        { kind: 'access', entries: CONTAINER_ENTRIES },
      );
      if (omitted.outcome !== 'evaluated') throw new Error(JSON.stringify(omitted.refusal));
      expect(omitted.input.values['f_rec']).toEqual({ f_secret: SENTINEL });
    });

    it('permits clearing a record only when every held write_only descendant is attested', () => {
      const attestedDepthTwo = evaluateSubmission(
        CONTAINER_SCHEMA,
        { values: { f_rec: null } },
        { tier: 'server' },
        {
          heldValues: { f_rec: { f_inner: { f_inner_secret: SENTINEL } } },
          sessionWrites: [{ fieldId: 'f_inner_secret' }],
        },
        { kind: 'access', entries: CONTAINER_ENTRIES },
      );
      if (attestedDepthTwo.outcome !== 'evaluated') {
        throw new Error(JSON.stringify(attestedDepthTwo.refusal));
      }
      expect(attestedDepthTwo.input.values['f_rec']).toBeNull();

      // Attesting one descendant does not authorise destroying another held binding beside it.
      const partiallyAttestedAuthority = {
        heldValues: {
          f_rec: { f_secret: SENTINEL, f_inner: { f_inner_secret: 'second-secret' } },
        },
        sessionWrites: [{ fieldId: 'f_inner_secret' }],
      };
      const partialRefusal = expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          CONTAINER_SCHEMA,
          { values: { f_rec: null } },
          { tier: 'server' },
          partiallyAttestedAuthority,
          { kind: 'access', entries: CONTAINER_ENTRIES },
        ),
        'f_secret',
      );
      const partialVerdict = submissionVerdict(
        CONTAINER_SCHEMA,
        { values: { f_rec: null } },
        { tier: 'server' },
        partiallyAttestedAuthority,
        { kind: 'access', entries: CONTAINER_ENTRIES },
      );
      if (partialVerdict.outcome !== 'REFUSED') throw new Error('expected a refused verdict');
      expect(partialVerdict.refusal).toEqual(partialRefusal);
      expect(JSON.stringify(partialVerdict)).not.toContain(SENTINEL);
      expect(JSON.stringify(partialVerdict)).not.toContain('second-secret');
    });

    it('refuses clearing a held record when its write_only member is explicitly null', () => {
      // A held binding the server explicitly nulled is protected the same way: clearing it would
      // answer whether the binding is null or carries a value the session may not read.
      const refusal = expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          CONTAINER_SCHEMA,
          { values: { f_rec: null } },
          { tier: 'server' },
          { heldValues: { f_rec: { f_secret: null } } },
          { kind: 'access', entries: CONTAINER_ENTRIES },
        ),
        'f_secret',
      );
      expect(refusal.path).toBe('$.values.f_rec.f_secret');
    });

    it('refuses clearing a nested record or assigned array holding an unattested write_only binding and permits attested clears', () => {
      // Depth 3 inside an assigned row: `array -> record -> record -> write_only`.
      expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          CONTAINER_SCHEMA,
          { values: { f_rows: [{ f_block: null }] }, rowManifest: { f_rows: ['row-1'] } },
          { tier: 'server' },
          {
            heldValues: {
              f_rows: [{ f_item: 'A', f_block: { f_deep: { f_deep_secret: SENTINEL } } }],
            },
          },
          { kind: 'access', entries: CONTAINER_ENTRIES },
          { identity: new Map([['f_rows', ['row-1']]]) },
        ),
        'f_deep_secret',
      );

      // `array: null` over a row whose member is an unattested `write_only` binding.
      expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          CONTAINER_SCHEMA,
          { values: { f_rows: null } },
          { tier: 'server' },
          { heldValues: { f_rows: [{ f_item: 'A', f_row_secret: SENTINEL }] } },
          { kind: 'access', entries: CONTAINER_ENTRIES },
          { identity: new Map([['f_rows', ['row-1']]]) },
        ),
        'f_row_secret',
      );

      const attestedArrayClear = evaluateSubmission(
        CONTAINER_SCHEMA,
        { values: { f_rows: null } },
        { tier: 'server' },
        {
          heldValues: { f_rows: [{ f_item: 'A', f_row_secret: SENTINEL }] },
          sessionWrites: [{ fieldId: 'f_row_secret', rowKey: 'row-1' }],
        },
        { kind: 'access', entries: CONTAINER_ENTRIES },
        { identity: new Map([['f_rows', ['row-1']]]) },
      );
      if (attestedArrayClear.outcome !== 'evaluated') {
        throw new Error(JSON.stringify(attestedArrayClear.refusal));
      }
      expect(attestedArrayClear.input.values['f_rows']).toBeNull();
    });

    it('keeps direct present write_only claims on WRITE_UNRECORDED until attested', () => {
      const replacementClaim = refusalOf(
        evaluateSubmission(
          CONTAINER_SCHEMA,
          { values: { f_rec: { f_secret: 'replacement' } } },
          { tier: 'server' },
          { heldValues: { f_rec: { f_secret: SENTINEL } } },
          { kind: 'access', entries: CONTAINER_ENTRIES },
        ),
      );
      expect(replacementClaim.code).toBe('WRITE_UNRECORDED');
      expect(JSON.stringify(replacementClaim)).not.toContain(SENTINEL);

      const nullClaim = refusalOf(
        evaluateSubmission(
          CONTAINER_SCHEMA,
          { values: { f_rec: { f_secret: null } } },
          { tier: 'server' },
          { heldValues: { f_rec: { f_secret: SENTINEL } } },
          { kind: 'access', entries: CONTAINER_ENTRIES },
        ),
      );
      expect(nullClaim.code).toBe('WRITE_UNRECORDED');

      const attestedClaim = evaluateSubmission(
        CONTAINER_SCHEMA,
        { values: { f_rec: { f_secret: 'new' } } },
        { tier: 'server' },
        {
          heldValues: { f_rec: { f_secret: SENTINEL } },
          sessionWrites: [{ fieldId: 'f_secret' }],
        },
        { kind: 'access', entries: CONTAINER_ENTRIES },
      );
      if (attestedClaim.outcome !== 'evaluated') {
        throw new Error(JSON.stringify(attestedClaim.refusal));
      }
      expect(attestedClaim.input.values['f_rec']).toEqual({ f_secret: 'new' });
    });

    it('matches evaluateSubmission on submissionVerdict for refused and attested record clears', () => {
      const clearVerdict = submissionVerdict(
        CONTAINER_SCHEMA,
        { values: { f_rec: null } },
        { tier: 'server' },
        { heldValues: { f_rec: { f_secret: SENTINEL } } },
        { kind: 'access', entries: CONTAINER_ENTRIES },
      );
      expect(clearVerdict).toMatchObject({
        outcome: 'REFUSED',
        refusal: { code: 'ACCESS_DENIED' },
      });
      if (clearVerdict.outcome === 'REFUSED') {
        expect(clearVerdict.refusal.detail).toContain(
          'held write_only binding is withheld from this session',
        );
        expect(JSON.stringify(clearVerdict)).not.toContain(SENTINEL);
      }

      const cleared = evaluateSubmission(
        CONTAINER_SCHEMA,
        { values: { f_rec: null } },
        { tier: 'server' },
        {
          heldValues: { f_rec: { f_secret: SENTINEL } },
          sessionWrites: [{ fieldId: 'f_secret' }],
        },
        { kind: 'access', entries: CONTAINER_ENTRIES },
      );
      if (cleared.outcome !== 'evaluated') throw new Error(JSON.stringify(cleared.refusal));
      expect(cleared.input.values['f_rec']).toBeNull();

      const verdict = submissionVerdict(
        CONTAINER_SCHEMA,
        { values: { f_rec: null } },
        { tier: 'server' },
        {
          heldValues: { f_rec: { f_secret: SENTINEL } },
          sessionWrites: [{ fieldId: 'f_secret' }],
        },
        { kind: 'access', entries: CONTAINER_ENTRIES },
      );
      expect(verdict.outcome).toBe('SUBMIT');
      if (verdict.outcome === 'SUBMIT') {
        expect(verdict.values['f_rec']).toBeNull();
        expect(JSON.stringify(verdict)).not.toContain(SENTINEL);
      }
    });
  });

  it('refuses omitting a visible assigned row that holds an unattested write_only binding and needs that row exact reference', () => {
    const SENTINEL = 'SENTINEL-ROW-SECRET-91c';
    const held = {
      f_rows: [
        { f_item: 'A', f_row_secret: SENTINEL },
        { f_item: 'B', f_row_secret: 'second' },
      ],
    };
    const identity = new Map([['f_rows', ['1', '2']]]);
    const deleteFirstRow = (sessionWrites?: readonly FieldRef[]) =>
      evaluateSubmission(
        ASSIGNED_SECRET_SCHEMA,
        { values: { f_rows: [{ f_item: 'B' }] }, rowManifest: { f_rows: ['2'] } },
        { tier: 'server' },
        {
          heldValues: held,
          ...(sessionWrites === undefined ? {} : { sessionWrites }),
        },
        { kind: 'access', entries: ASSIGNED_SECRET_ENTRIES },
        { identity },
      );

    expectHeldWriteOnlyRefusal(deleteFirstRow(), 'f_row_secret');
    // A sibling row's reference authorises that row, never this one.
    expectHeldWriteOnlyRefusal(
      deleteFirstRow([{ fieldId: 'f_row_secret', rowKey: '2' }]),
      'f_row_secret',
    );
    // A field-wide reference names no row, so it cannot authorise a row-scoped deletion.
    expectHeldWriteOnlyRefusal(deleteFirstRow([{ fieldId: 'f_row_secret' }]), 'f_row_secret');
    // The wire type of the row key is part of the reference: the integer `1` is not the
    // assigned id `"1"`.
    expectHeldWriteOnlyRefusal(
      deleteFirstRow([{ fieldId: 'f_row_secret', rowKey: 1 }]),
      'f_row_secret',
    );

    const deleted = deleteFirstRow([{ fieldId: 'f_row_secret', rowKey: '1' }]);
    if (deleted.outcome !== 'evaluated') throw new Error(JSON.stringify(deleted.refusal));
    expect(deleted.input.values['f_rows']).toEqual([{ f_item: 'B', f_row_secret: 'second' }]);
    expect(deleted.rowManifest).toEqual({ f_rows: ['2'] });

    const verdict = submissionVerdict(
      ASSIGNED_SECRET_SCHEMA,
      { values: { f_rows: [{ f_item: 'B' }] }, rowManifest: { f_rows: ['2'] } },
      { tier: 'server' },
      { heldValues: held, sessionWrites: [{ fieldId: 'f_row_secret', rowKey: '1' }] },
      { kind: 'access', entries: ASSIGNED_SECRET_ENTRIES },
      { identity },
    );
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome === 'SUBMIT') {
      // The retained row's stored secret is not this session's write, so the verdict's answer
      // never carries it.
      expect(JSON.stringify(verdict)).not.toContain('second');
      expect(verdict.rowManifest).toEqual({ f_rows: ['2'] });
    }
  });

  describe('an omitted keyed row the client never received', () => {
    /** An assigned array whose row member can be wholly withheld from the client. */
    const WITHHELD_ROWS_SCHEMA: CompiledSchema = {
      schemaId: 'withheld_only_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_label', primitive: 'string', control: 'text' },
            { fieldId: 'f_secret', primitive: 'string', control: 'password' },
          ],
        },
      ],
    };

    const WITHHELD_ROWS_ENTRIES: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_label', access: 'read_write' },
      { fieldId: 'f_secret', access: 'write_only' },
    ];

    it('preserves an unseen withheld-only row at HEAD and keeps its secret out of the answer', () => {
      const held = { f_rows: [{ f_secret: 'held-1' }, { f_label: 'v', f_secret: 'held-2' }] };
      const identity = new Map([['f_rows', ['row-1', 'row-2']]]);
      const submit = (
        row: Readonly<Record<string, unknown>>,
        sessionWrites?: readonly FieldRef[],
      ) =>
        evaluateSubmission(
          WITHHELD_ROWS_SCHEMA,
          { values: { f_rows: [row] }, rowManifest: { f_rows: ['row-2'] } },
          { tier: 'server' },
          { heldValues: held, ...(sessionWrites === undefined ? {} : { sessionWrites }) },
          { kind: 'access', entries: WITHHELD_ROWS_ENTRIES },
          { identity },
        );

      // The client edits the one row it received; the row it never received is not a deletion.
      const preserved = submit({ f_label: 'v2' });
      if (preserved.outcome !== 'evaluated') throw new Error(JSON.stringify(preserved.refusal));
      expect(preserved.input.values['f_rows']).toEqual([
        { f_secret: 'held-1' },
        { f_label: 'v2', f_secret: 'held-2' },
      ]);
      expect(preserved.rowManifest).toEqual({ f_rows: ['row-1', 'row-2'] });

      // A present claim on the visible row's secret is the session's own write to record.
      const unattested = submit({ f_label: 'v2', f_secret: 'new-2' });
      expect(refusalOf(unattested).code).toBe('WRITE_UNRECORDED');

      const attested = submit({ f_label: 'v2', f_secret: 'new-2' }, [
        { fieldId: 'f_secret', rowKey: 'row-2' },
      ]);
      if (attested.outcome !== 'evaluated') throw new Error(JSON.stringify(attested.refusal));
      expect(attested.input.values['f_rows']).toEqual([
        { f_secret: 'held-1' },
        { f_label: 'v2', f_secret: 'new-2' },
      ]);
      expect(attested.rowManifest).toEqual({ f_rows: ['row-1', 'row-2'] });

      // The preserved row is not immortal: attesting its withheld member makes it this session's
      // row to delete, which is the one path an omission may drop it through.
      const deleted = submit({ f_label: 'v2' }, [{ fieldId: 'f_secret', rowKey: 'row-1' }]);
      if (deleted.outcome !== 'evaluated') throw new Error(JSON.stringify(deleted.refusal));
      expect(deleted.input.values['f_rows']).toEqual([{ f_label: 'v2', f_secret: 'held-2' }]);
      expect(deleted.rowManifest).toEqual({ f_rows: ['row-2'] });

      const verdict = submissionVerdict(
        WITHHELD_ROWS_SCHEMA,
        { values: { f_rows: [{ f_label: 'v2' }] }, rowManifest: { f_rows: ['row-2'] } },
        { tier: 'server' },
        { heldValues: held },
        { kind: 'access', entries: WITHHELD_ROWS_ENTRIES },
        { identity },
      );
      expect(verdict.outcome).toBe('SUBMIT');
      if (verdict.outcome === 'SUBMIT') {
        expect(verdict.rowManifest).toEqual({ f_rows: ['row-1', 'row-2'] });
        expect(JSON.stringify(verdict)).not.toContain('held-1');
        expect(JSON.stringify(verdict)).not.toContain('held-2');
      }
    });

    it.each([
      {
        label: 'a withheld row before every surviving row stays at HEAD',
        held: [{ f_secret: 's-b' }, { f_label: 'C' }],
        heldIds: ['id_b', 'id_c'],
        body: [{ f_label: 'C2' }],
        bodyIds: ['id_c'],
        expectedRows: [{ f_secret: 's-b' }, { f_label: 'C2' }],
        expectedIds: ['id_b', 'id_c'],
      },
      {
        label: 'a withheld row between surviving rows stays after its predecessor',
        held: [{ f_label: 'A' }, { f_secret: 's-b' }, { f_label: 'C' }],
        heldIds: ['id_a', 'id_b', 'id_c'],
        body: [{ f_label: 'A2' }, { f_label: 'C2' }],
        bodyIds: ['id_a', 'id_c'],
        expectedRows: [{ f_label: 'A2' }, { f_secret: 's-b' }, { f_label: 'C2' }],
        expectedIds: ['id_a', 'id_b', 'id_c'],
      },
      {
        label: 'a withheld row after every surviving row stays last',
        held: [{ f_label: 'A' }, { f_secret: 's-b' }],
        heldIds: ['id_a', 'id_b'],
        body: [{ f_label: 'A2' }],
        bodyIds: ['id_a'],
        expectedRows: [{ f_label: 'A2' }, { f_secret: 's-b' }],
        expectedIds: ['id_a', 'id_b'],
      },
      {
        label: 'a new row is added after the withheld row it follows',
        held: [{ f_label: 'A' }, { f_secret: 's-b' }],
        heldIds: ['id_a', 'id_b'],
        body: [{ f_label: 'A2' }, { f_label: 'NEW' }],
        bodyIds: ['id_a', 'id_new'],
        expectedRows: [{ f_label: 'A2' }, { f_secret: 's-b' }, { f_label: 'NEW' }],
        expectedIds: ['id_a', 'id_b', 'id_new'],
      },
      {
        label: 'deleting the visible predecessor moves the withheld row to HEAD',
        held: [{ f_label: 'A' }, { f_secret: 's-b' }],
        heldIds: ['id_a', 'id_b'],
        body: [],
        bodyIds: [],
        expectedRows: [{ f_secret: 's-b' }],
        expectedIds: ['id_b'],
      },
      {
        label: 'a reorder leaves the withheld row ahead of every body row',
        held: [{ f_secret: 's-b' }, { f_label: 'A' }, { f_label: 'C' }],
        heldIds: ['id_b', 'id_a', 'id_c'],
        body: [{ f_label: 'C2' }, { f_label: 'A2' }],
        bodyIds: ['id_c', 'id_a'],
        expectedRows: [{ f_secret: 's-b' }, { f_label: 'C2' }, { f_label: 'A2' }],
        expectedIds: ['id_b', 'id_c', 'id_a'],
      },
      {
        label: 'two consecutive withheld rows keep their own order after the predecessor',
        held: [{ f_label: 'A' }, { f_secret: 's-b' }, { f_secret: 's-d' }, { f_label: 'C' }],
        heldIds: ['id_a', 'id_b', 'id_d', 'id_c'],
        body: [{ f_label: 'A2' }, { f_label: 'C2' }],
        bodyIds: ['id_a', 'id_c'],
        expectedRows: [
          { f_label: 'A2' },
          { f_secret: 's-b' },
          { f_secret: 's-d' },
          { f_label: 'C2' },
        ],
        expectedIds: ['id_a', 'id_b', 'id_d', 'id_c'],
      },
    ])(
      'keeps a row the client never received in predecessor-anchored order: $label',
      ({ held, heldIds, body, bodyIds, expectedRows, expectedIds }) => {
        const outcome = evaluateSubmission(
          WITHHELD_ROWS_SCHEMA,
          { values: { f_rows: body }, rowManifest: { f_rows: bodyIds } },
          { tier: 'server' },
          { heldValues: { f_rows: held } },
          { kind: 'access', entries: WITHHELD_ROWS_ENTRIES },
          { identity: new Map([['f_rows', heldIds]]) },
        );
        if (outcome.outcome !== 'evaluated') throw new Error(JSON.stringify(outcome.refusal));
        expect(outcome.input.values['f_rows']).toEqual(expectedRows);
        expect(outcome.rowManifest).toEqual({ f_rows: expectedIds });
      },
    );

    it('aligns a legacy sparse body by leaving preserved rows out of the writable manifest without disclosing held counts', () => {
      const held = { f_rows: [{ f_secret: 'held-1' }, { f_label: 'v', f_secret: 'held-2' }] };
      const submit = (
        rows: readonly unknown[],
        heldValues: Readonly<Record<string, unknown>>,
        ids: readonly string[],
      ) =>
        evaluateSubmission(
          WITHHELD_ROWS_SCHEMA,
          { values: { f_rows: rows } },
          { tier: 'server' },
          { heldValues },
          { kind: 'access', entries: WITHHELD_ROWS_ENTRIES },
          { identity: new Map([['f_rows', ids]]) },
        );

      // The body names no manifest, so the sparse row aligns with the one row the client received.
      const sparse = submit([{ f_label: 'v2' }], held, ['row-1', 'row-2']);
      if (sparse.outcome !== 'evaluated') throw new Error(JSON.stringify(sparse.refusal));
      expect(sparse.input.values['f_rows']).toEqual([
        { f_secret: 'held-1' },
        { f_label: 'v2', f_secret: 'held-2' },
      ]);
      expect(sparse.rowManifest).toEqual({ f_rows: ['row-1', 'row-2'] });

      // A full-length body aligns 1:1 with the held manifest and merges over both rows.
      const fullLength = submit([{ f_label: 'A2' }, { f_label: 'B2' }], held, ['row-1', 'row-2']);
      if (fullLength.outcome !== 'evaluated') throw new Error(JSON.stringify(fullLength.refusal));
      expect(fullLength.input.values['f_rows']).toEqual([
        { f_label: 'A2', f_secret: 'held-1' },
        { f_label: 'B2', f_secret: 'held-2' },
      ]);
      expect(fullLength.rowManifest).toEqual({ f_rows: ['row-1', 'row-2'] });

      // A length that matches neither the held list nor its writable rows still fails closed
      // without disclosing how many held or unseen withheld rows exist on the server.
      const mismatched = submit([{ f_label: 'A' }, { f_label: 'B' }, { f_label: 'C' }], held, [
        'row-1',
        'row-2',
      ]);
      const mismatchedRefusal = refusalOf(mismatched);
      expect(mismatchedRefusal).toMatchObject({
        code: 'ENGINE_ERROR',
        path: '$.values.f_rows',
      });
      expect(mismatchedRefusal.detail).toContain('body.rowManifest');
      expect(mismatchedRefusal.detail).not.toMatch(/\bheld rows\b/);
      expect(mismatchedRefusal.detail).not.toMatch(/\bwritable\b/);

      // Two held records with different counts of unseen withheld rows must produce the exact same
      // refusal detail so the error message cannot act as a row-count oracle.
      const mismatchedFive = submit(
        [{ f_label: 'A' }, { f_label: 'B' }, { f_label: 'C' }],
        {
          f_rows: [
            { f_secret: 'h1' },
            { f_secret: 'h2' },
            { f_secret: 'h3' },
            { f_secret: 'h4' },
            { f_label: 'v', f_secret: 'h5' },
          ],
        },
        ['r1', 'r2', 'r3', 'r4', 'r5'],
      );
      expect(refusalOf(mismatchedFive).detail).toBe(mismatchedRefusal.detail);

      // An empty body is planned as an empty manifest and the unseen row survives it.
      const emptied = submit([], { f_rows: [{ f_secret: 'held-1' }, { f_label: 'plain' }] }, [
        'row-1',
        'row-3',
      ]);
      if (emptied.outcome !== 'evaluated') throw new Error(JSON.stringify(emptied.refusal));
      expect(emptied.input.values['f_rows']).toEqual([{ f_secret: 'held-1' }]);
      expect(emptied.rowManifest).toEqual({ f_rows: ['row-1'] });
    });

    it('treats [] as a per-row omission and null as a refusal over an unseen row', () => {
      const held = { f_rows: [{ f_secret: 'held-1' }, { f_label: 'plain' }] };
      const identity = new Map([['f_rows', ['row-1', 'row-3']]]);
      const submit = (rows: unknown) =>
        evaluateSubmission(
          WITHHELD_ROWS_SCHEMA,
          { values: { f_rows: rows } },
          { tier: 'server' },
          { heldValues: held },
          { kind: 'access', entries: WITHHELD_ROWS_ENTRIES },
          { identity },
        );

      const emptied = submit([]);
      if (emptied.outcome !== 'evaluated') throw new Error(JSON.stringify(emptied.refusal));
      expect(emptied.input.values['f_rows']).toEqual([{ f_secret: 'held-1' }]);
      expect(emptied.rowManifest).toEqual({ f_rows: ['row-1'] });

      // Omitting the whole array is not a structural edit at all: every held row stays.
      const omitted = evaluateSubmission(
        WITHHELD_ROWS_SCHEMA,
        { values: {} },
        { tier: 'server' },
        { heldValues: held },
        { kind: 'access', entries: WITHHELD_ROWS_ENTRIES },
        { identity },
      );
      if (omitted.outcome !== 'evaluated') throw new Error(JSON.stringify(omitted.refusal));
      expect(omitted.input.values['f_rows']).toEqual(held.f_rows);

      // Wholesale null destroys the unseen row, so it is refused without stating its value.
      const nulled = expectHeldWriteOnlyRefusal(submit(null), 'f_secret');
      expect(JSON.stringify(nulled)).not.toContain('held-1');
    });

    const MEMBER_KINDS_SCHEMA: CompiledSchema = {
      schemaId: 'omitted_row_member_kinds',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_label', primitive: 'string', control: 'text' },
            { fieldId: 'f_num', primitive: 'integer', control: 'integer' },
            { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
            { fieldId: 'f_secret', primitive: 'string', control: 'password' },
            { fieldId: 'f_ro', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_nested',
              primitive: 'record',
              fields: [{ fieldId: 'f_inner', primitive: 'string', control: 'password' }],
            },
            {
              fieldId: 'f_box',
              primitive: 'record',
              fields: [{ fieldId: 'f_box_inner', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
    };

    const MEMBER_KINDS_ENTRIES: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_label', access: 'read_write' },
      { fieldId: 'f_num', access: 'read_write' },
      { fieldId: 'f_flag', access: 'read_write' },
      { fieldId: 'f_ro', access: 'read_only' },
      { fieldId: 'f_nested', access: 'read_write' },
      { fieldId: 'f_inner', access: 'write_only' },
    ];

    const MEMBER_KIND_CASES: readonly {
      readonly label: string;
      readonly members: Readonly<Record<string, unknown>>;
      readonly entries: readonly AccessEntry[];
      readonly redacted?: readonly FieldRef[];
      readonly expected: 'preserved' | 'refused' | 'deleted';
    }[] = [
      {
        label: 'a write_only member only',
        members: { f_secret: 's' },
        entries: [{ fieldId: 'f_secret', access: 'write_only' }],
        expected: 'preserved',
      },
      {
        label: 'a masked member only',
        members: { f_secret: 's' },
        entries: [{ fieldId: 'f_secret', access: 'masked' }],
        expected: 'preserved',
      },
      {
        label: 'a hidden member only',
        members: { f_secret: 's' },
        entries: [{ fieldId: 'f_secret', access: 'hidden' }],
        expected: 'preserved',
      },
      {
        label: 'a redacted member only',
        members: { f_secret: 's' },
        entries: [{ fieldId: 'f_secret', access: 'read_write' }],
        redacted: [{ fieldId: 'f_secret', rowKey: 'row-1' }],
        expected: 'preserved',
      },
      {
        label: 'an unwritten null member only',
        members: { f_secret: null },
        entries: [{ fieldId: 'f_secret', access: 'write_only' }],
        expected: 'preserved',
      },
      {
        label: 'a wholly withheld container only',
        members: { f_box: { f_box_inner: 'x' } },
        entries: [{ fieldId: 'f_box', access: 'write_only' }],
        expected: 'preserved',
      },
      {
        label: 'an explicit null beside a withheld member',
        members: { f_label: null, f_secret: 's' },
        entries: [{ fieldId: 'f_secret', access: 'write_only' }],
        expected: 'refused',
      },
      {
        label: 'an empty string beside a withheld member',
        members: { f_label: '', f_secret: 's' },
        entries: [{ fieldId: 'f_secret', access: 'write_only' }],
        expected: 'refused',
      },
      {
        label: 'zero beside a withheld member',
        members: { f_num: 0, f_secret: 's' },
        entries: [{ fieldId: 'f_secret', access: 'write_only' }],
        expected: 'refused',
      },
      {
        label: 'false beside a withheld member',
        members: { f_flag: false, f_secret: 's' },
        entries: [{ fieldId: 'f_secret', access: 'write_only' }],
        expected: 'refused',
      },
      {
        label: 'a read_only member only',
        members: { f_ro: 'x' },
        entries: [],
        expected: 'refused',
      },
      { label: 'no members at all', members: {}, entries: [], expected: 'deleted' },
    ];

    it.each(MEMBER_KIND_CASES)(
      'classifies an omitted assigned row by the members the client received: $label',
      ({ members, entries, redacted, expected }) => {
        const identity = new Map([['f_rows', ['row-1']]]);
        const authority = {
          heldValues: { f_rows: [members] },
          ...(redacted === undefined ? {} : { redacted }),
        };
        const access = { kind: 'access', entries: [...MEMBER_KINDS_ENTRIES, ...entries] } as const;
        const omitted = evaluateSubmission(
          MEMBER_KINDS_SCHEMA,
          { values: { f_rows: [] }, rowManifest: { f_rows: [] } },
          { tier: 'server' },
          authority,
          access,
          { identity },
        );

        if (expected === 'deleted') {
          if (omitted.outcome !== 'evaluated') throw new Error(JSON.stringify(omitted.refusal));
          expect(omitted.input.values['f_rows']).toEqual([]);
          expect(omitted.rowManifest).toEqual({ f_rows: [] });
          return;
        }

        if (expected === 'preserved') {
          if (omitted.outcome !== 'evaluated') throw new Error(JSON.stringify(omitted.refusal));
          expect(omitted.input.values['f_rows']).toEqual([members]);
          expect(omitted.rowManifest).toEqual({ f_rows: ['row-1'] });
          // The row is not immortal: a wholesale clear states the destruction and is refused.
          const cleared = evaluateSubmission(
            MEMBER_KINDS_SCHEMA,
            { values: { f_rows: null } },
            { tier: 'server' },
            authority,
            access,
            { identity },
          );
          expect(refusalOf(cleared).code).toBe('ACCESS_DENIED');
          return;
        }

        const refusal = refusalOf(omitted);
        expect(refusal.code).toBe('ACCESS_DENIED');
        // Both doors refuse the same deletion proposal for the same reason.
        const verdict = submissionVerdict(
          MEMBER_KINDS_SCHEMA,
          { values: { f_rows: [] }, rowManifest: { f_rows: [] } },
          { tier: 'server' },
          authority,
          access,
          { identity },
        );
        expect(verdict.outcome).toBe('REFUSED');
        if (verdict.outcome === 'REFUSED') expect(verdict.refusal).toEqual(refusal);
      },
    );

    it('refuses to drop a readable container that holds a withheld member and merges it when present', () => {
      const identity = new Map([['f_rows', ['row-1']]]);
      const authority = { heldValues: { f_rows: [{ f_nested: { f_inner: 'held' } }] } };
      const access = {
        kind: 'access',
        entries: MEMBER_KINDS_ENTRIES,
      } as const;

      const submitted = evaluateSubmission(
        MEMBER_KINDS_SCHEMA,
        { values: { f_rows: [{ f_nested: {} }] }, rowManifest: { f_rows: ['row-1'] } },
        { tier: 'server' },
        authority,
        access,
        { identity },
      );
      if (submitted.outcome !== 'evaluated') throw new Error(JSON.stringify(submitted.refusal));
      expect(submitted.input.values['f_rows']).toEqual([{ f_nested: { f_inner: 'held' } }]);

      const dropped = evaluateSubmission(
        MEMBER_KINDS_SCHEMA,
        { values: { f_rows: [] }, rowManifest: { f_rows: [] } },
        { tier: 'server' },
        authority,
        access,
        { identity },
      );
      expect(refusalOf(dropped).code).toBe('ACCESS_DENIED');
    });

    it('classifies an omitted row by its signature member and keeps a withheld capture', () => {
      const dataHash = signatureBinding(
        [{ target: { fieldId: 'f_summary' }, value: 'approved' }],
        1,
      );
      const coveredTargets = [{ fieldId: 'f_summary' }];
      const signature = {
        id: 'sig_1',
        mediaRefId: 'm_1',
        signerRole: 'OPERATOR',
        signedAt: '2026-01-01T00:00:00.000Z',
        schemaVersion: 1,
        coveredTargets,
        dataHash,
        status: 'SIGNED',
      };
      const signedSchema: CompiledSchema = {
        schemaId: 'omitted_row_signature',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_summary', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'assigned' },
            fields: [
              {
                fieldId: 'f_sig',
                primitive: 'signature_ref',
                control: 'signature_capture',
                covers: ['f_summary'],
              },
            ],
          },
        ],
      };
      const submit = (signatureAccess: 'read_write' | 'hidden') =>
        evaluateSubmission(
          signedSchema,
          { values: { f_rows: [] }, rowManifest: { f_rows: [] } },
          { tier: 'server' },
          { heldValues: { f_summary: 'approved', f_rows: [{ f_sig: signature }] } },
          {
            kind: 'access',
            entries: [
              { fieldId: 'f_rows', access: 'read_write' },
              { fieldId: 'f_sig', access: signatureAccess },
            ],
            signatures: [
              {
                ref: { fieldId: 'f_sig', rowKey: 'row-1' },
                signature: { coveredTargets, schemaVersion: 1, dataHash },
              },
            ],
          },
          { identity: new Map([['f_rows', ['row-1']]]) },
        );

      // A readable capture makes the row visible, so omitting it would drop captured evidence.
      expect(refusalOf(submit('read_write')).code).toBe('ACCESS_DENIED');
      // A withheld capture leaves the client no row to have proposed deleting.
      const withheld = submit('hidden');
      if (withheld.outcome !== 'evaluated') throw new Error(JSON.stringify(withheld.refusal));
      expect(withheld.input.values['f_rows']).toEqual([{ f_sig: signature }]);
      expect(withheld.rowManifest).toEqual({ f_rows: ['row-1'] });
    });
  });

  describe('an omitted natural-key row whose key the client cannot read', () => {
    const SECRET_KEY = 'SENTINEL-KEY-4c8';
    const NATURAL_KEY_FIELDS: readonly CompiledField[] = [
      { fieldId: 'f_code', primitive: 'string', control: 'text' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ];
    const TOP_LEVEL_SCHEMA: CompiledSchema = {
      schemaId: 'withheld_natural_key_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: NATURAL_KEY_FIELDS,
        },
      ],
    };
    const NESTED_SCHEMA: CompiledSchema = {
      schemaId: 'withheld_nested_natural_key_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_item', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_lines',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_code' },
              fields: NATURAL_KEY_FIELDS,
            },
          ],
        },
      ],
    };
    const KEY_MODES: readonly {
      readonly mode: string;
      readonly keyEntry: AccessEntry;
      readonly redacted?: readonly FieldRef[];
    }[] = [
      { mode: 'write_only', keyEntry: { fieldId: 'f_code', access: 'write_only' } },
      { mode: 'hidden', keyEntry: { fieldId: 'f_code', access: 'hidden' } },
      { mode: 'masked', keyEntry: { fieldId: 'f_code', access: 'masked' } },
      {
        mode: 'redacted',
        keyEntry: { fieldId: 'f_code', access: 'read_write' },
        redacted: [{ fieldId: 'f_code', rowKey: SECRET_KEY }],
      },
    ];
    const SIBLING_MODES: readonly { readonly sibling: string; readonly noteEntry: AccessEntry }[] =
      [
        {
          sibling: 'with a withheld-only sibling',
          noteEntry: { fieldId: 'f_note', access: 'write_only' },
        },
        {
          sibling: 'with a readable sibling',
          noteEntry: { fieldId: 'f_note', access: 'read_write' },
        },
      ];
    const KEY_CASES = KEY_MODES.flatMap((mode) =>
      SIBLING_MODES.map((sibling) => ({
        label: `${mode.mode} key ${sibling.sibling}`,
        keyEntry: mode.keyEntry,
        noteEntry: sibling.noteEntry,
        ...(mode.redacted === undefined ? {} : { redacted: mode.redacted }),
      })),
    );

    it.each(KEY_CASES)(
      'preserves held rows when the natural key is non-readable: $label',
      ({ keyEntry, noteEntry, redacted }) => {
        const entries: readonly AccessEntry[] = [
          { fieldId: 'f_lines', access: 'read_write' },
          keyEntry,
          noteEntry,
        ];
        const held = { f_lines: [{ f_code: SECRET_KEY, f_note: 'stored' }] };
        const authority = {
          heldValues: held,
          ...(redacted === undefined ? {} : { redacted }),
        };
        for (const body of [{ values: {} }, { values: { f_lines: [] } }]) {
          const outcome = evaluateSubmission(
            TOP_LEVEL_SCHEMA,
            body,
            { tier: 'server' },
            authority,
            { kind: 'access', entries },
          );
          if (outcome.outcome !== 'evaluated') throw new Error(JSON.stringify(outcome.refusal));
          expect(outcome.input.values['f_lines']).toEqual(held.f_lines);
          // A natural list states no assigned identity, so a preserved row invents no manifest.
          expect(outcome.rowManifest).toEqual({});
        }

        const nullBody = { values: { f_lines: null } };
        const nullOutcome = evaluateSubmission(
          TOP_LEVEL_SCHEMA,
          nullBody,
          { tier: 'server' },
          authority,
          { kind: 'access', entries },
        );
        if (nullOutcome.outcome !== 'refused') throw new Error('expected a refusal');
        const nullRefusal = nullOutcome.refusal;
        expect(nullRefusal.code).toBe('ACCESS_DENIED');
        // An unreadable row key is never spelled, and the collapse leaves no row key in the cause.
        expect(JSON.stringify(nullRefusal)).not.toContain(SECRET_KEY);
        if (nullRefusal.cause?.kind === 'write') {
          expect(nullRefusal.cause.write.rowKey).toBeUndefined();
        }
        const nullVerdict = submissionVerdict(
          TOP_LEVEL_SCHEMA,
          nullBody,
          { tier: 'server' },
          authority,
          { kind: 'access', entries },
        );
        expect(nullVerdict.outcome).toBe('REFUSED');
        if (nullVerdict.outcome === 'REFUSED') expect(nullVerdict.refusal).toEqual(nullRefusal);

        // The preserved row is the server's, so the client's own answer never states its key.
        const verdict = submissionVerdict(
          TOP_LEVEL_SCHEMA,
          { values: { f_lines: [] } },
          { tier: 'server' },
          authority,
          { kind: 'access', entries },
        );
        expect(verdict.outcome).toBe('SUBMIT');
        if (verdict.outcome === 'SUBMIT') {
          expect(JSON.stringify(verdict)).not.toContain(SECRET_KEY);
        }

        // The same list nested inside an assigned row follows the same rule.
        const nested = evaluateSubmission(
          NESTED_SCHEMA,
          { values: { f_rows: [{ f_item: 'A', f_lines: [] }] }, rowManifest: { f_rows: ['id_a'] } },
          { tier: 'server' },
          {
            heldValues: { f_rows: [{ f_item: 'A', f_lines: held.f_lines }] },
            ...(redacted === undefined ? {} : { redacted }),
          },
          {
            kind: 'access',
            entries: [
              { fieldId: 'f_rows', access: 'read_write' },
              { fieldId: 'f_item', access: 'read_write' },
              ...entries,
            ],
          },
          { identity: new Map([['f_rows', ['id_a']]]) },
        );
        if (nested.outcome !== 'evaluated') throw new Error(JSON.stringify(nested.refusal));
        expect(nested.input.values['f_rows']).toEqual([{ f_item: 'A', f_lines: held.f_lines }]);
        expect(nested.rowManifest).toEqual({ f_rows: ['id_a'] });
      },
    );

    it('keeps a write_only key unaddressable so an attested new row preserves the held row', () => {
      const entries: readonly AccessEntry[] = [
        { fieldId: 'f_lines', access: 'read_write' },
        { fieldId: 'f_code', access: 'write_only' },
        { fieldId: 'f_note', access: 'read_write' },
      ];
      const held = { f_lines: [{ f_code: 'k1', f_note: 'stored' }] };
      const addedBody = { values: { f_lines: [{ f_code: 'k2', f_note: 'new' }] } };
      const authority = {
        heldValues: held,
        sessionWrites: [{ fieldId: 'f_code', rowKey: 'k2' }],
      };

      const added = evaluateSubmission(TOP_LEVEL_SCHEMA, addedBody, { tier: 'server' }, authority, {
        kind: 'access',
        entries,
      });
      if (added.outcome !== 'evaluated') throw new Error(JSON.stringify(added.refusal));
      expect(added.input.values['f_lines']).toEqual([
        { f_code: 'k1', f_note: 'stored' },
        { f_code: 'k2', f_note: 'new' },
      ]);
      expect(added.rowManifest).toEqual({});

      const verdict = submissionVerdict(
        TOP_LEVEL_SCHEMA,
        addedBody,
        { tier: 'server' },
        authority,
        { kind: 'access', entries },
      );
      expect(verdict.outcome).toBe('SUBMIT');
      if (verdict.outcome === 'SUBMIT') {
        expect(JSON.stringify(verdict)).not.toContain('k1');
        expect(JSON.stringify(verdict.values)).toContain('k2');
      }

      // An exact wire-typed session write to the key addresses its row, so [] may delete it.
      const deleted = evaluateSubmission(
        TOP_LEVEL_SCHEMA,
        { values: { f_lines: [] } },
        { tier: 'server' },
        { heldValues: held, sessionWrites: [{ fieldId: 'f_code', rowKey: 'k1' }] },
        { kind: 'access', entries },
      );
      if (deleted.outcome !== 'evaluated') throw new Error(JSON.stringify(deleted.refusal));
      expect(deleted.input.values['f_lines']).toEqual([]);

      // The wire type of a row key is part of the reference: the integer 1 is not the text "1".
      const wrongType = evaluateSubmission(
        TOP_LEVEL_SCHEMA,
        { values: { f_lines: [] } },
        { tier: 'server' },
        {
          heldValues: { f_lines: [{ f_code: '1', f_note: 'stored' }] },
          sessionWrites: [{ fieldId: 'f_code', rowKey: 1 }],
        },
        { kind: 'access', entries },
      );
      if (wrongType.outcome !== 'evaluated') throw new Error(JSON.stringify(wrongType.refusal));
      expect(wrongType.input.values['f_lines']).toEqual([{ f_code: '1', f_note: 'stored' }]);

      // A new row whose key this session may not write never reaches reconciliation.
      const unwritableKeyModes: readonly {
        readonly label: string;
        readonly keyAccess: 'hidden' | 'masked' | 'read_only';
        readonly redacted?: readonly FieldRef[];
      }[] = [
        { label: 'hidden', keyAccess: 'hidden' },
        { label: 'masked', keyAccess: 'masked' },
        {
          label: 'redacted',
          keyAccess: 'read_only',
          redacted: [{ fieldId: 'f_code', rowKey: 'k1' }],
        },
      ];
      for (const mode of unwritableKeyModes) {
        const refusal = refusalOf(
          evaluateSubmission(
            TOP_LEVEL_SCHEMA,
            addedBody,
            { tier: 'server' },
            {
              heldValues: held,
              ...(mode.redacted === undefined ? {} : { redacted: mode.redacted }),
            },
            {
              kind: 'access',
              entries: [
                { fieldId: 'f_lines', access: 'read_write' },
                { fieldId: 'f_code', access: mode.keyAccess },
                { fieldId: 'f_note', access: 'read_write' },
              ],
            },
          ),
        );
        expect(refusal.code, mode.label).toBe('ACCESS_DENIED');
        expect(refusal.path, mode.label).toBe('$.values.f_lines[0].f_code');
      }
    });
  });

  describe('visible natural-keyed rows and unaddressable natural bodies', () => {
    const SENTINEL = 'SENTINEL-LINE-SECRET-5ad';
    const NATURAL_SECRET_SCHEMA: CompiledSchema = {
      schemaId: 'write_only_held_natural_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
            { fieldId: 'f_line_secret', primitive: 'string', control: 'password' },
          ],
        },
      ],
    };
    const NATURAL_SECRET_ENTRIES: readonly AccessEntry[] = [
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'read_write' },
      { fieldId: 'f_note', access: 'read_write' },
      { fieldId: 'f_line_secret', access: 'write_only' },
    ];
    const HELD_NATURAL = {
      f_lines: [{ f_code: 'k1', f_note: 'stored', f_line_secret: SENTINEL }],
    };

    it('refuses omitting a visible natural-keyed row with an unattested write_only member and allows attested deletion', () => {
      expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          NATURAL_SECRET_SCHEMA,
          { values: { f_lines: [] } },
          { tier: 'server' },
          { heldValues: HELD_NATURAL },
          { kind: 'access', entries: NATURAL_SECRET_ENTRIES },
        ),
        'f_line_secret',
      );

      const deleted = evaluateSubmission(
        NATURAL_SECRET_SCHEMA,
        { values: { f_lines: [] } },
        { tier: 'server' },
        { heldValues: HELD_NATURAL, sessionWrites: [{ fieldId: 'f_line_secret', rowKey: 'k1' }] },
        { kind: 'access', entries: NATURAL_SECRET_ENTRIES },
      );
      if (deleted.outcome !== 'evaluated') throw new Error(JSON.stringify(deleted.refusal));
      expect(deleted.input.values['f_lines']).toEqual([]);
    });

    it('fails closed when a natural-keyed body omits keys or supplies duplicate keys over held write_only bindings', () => {
      // A body row that states no natural key addresses no held row, so replacing the list would
      // drop the held secret rather than edit one row: it fails closed instead.
      const unaddressable = expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          NATURAL_SECRET_SCHEMA,
          { values: { f_lines: [{ f_note: 'replacement' }] } },
          { tier: 'server' },
          { heldValues: HELD_NATURAL },
          { kind: 'access', entries: NATURAL_SECRET_ENTRIES },
        ),
        'f_line_secret',
      );
      expect(JSON.stringify(unaddressable)).not.toContain(SENTINEL);

      // Duplicate keys are equally unaddressable: positional pairing must not destroy the held row.
      const duplicateBody = {
        values: {
          f_lines: [
            { f_code: 'duplicate', f_note: 'first' },
            { f_code: 'duplicate', f_note: 'second' },
          ],
        },
      };
      const duplicateRefusal = expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          NATURAL_SECRET_SCHEMA,
          duplicateBody,
          { tier: 'server' },
          { heldValues: HELD_NATURAL },
          { kind: 'access', entries: NATURAL_SECRET_ENTRIES },
        ),
        'f_line_secret',
      );
      const duplicateVerdict = submissionVerdict(
        NATURAL_SECRET_SCHEMA,
        duplicateBody,
        { tier: 'server' },
        { heldValues: HELD_NATURAL },
        { kind: 'access', entries: NATURAL_SECRET_ENTRIES },
      );
      if (duplicateVerdict.outcome !== 'REFUSED') throw new Error('expected a refused verdict');
      expect(duplicateVerdict.refusal).toEqual(duplicateRefusal);
      expect(JSON.stringify(duplicateVerdict)).not.toContain(SENTINEL);
    });

    it('withholds an unquotable write_only natural key from unaddressable-body refusals', () => {
      const secretKey = 'SENTINEL-NATURAL-KEY-8e2';
      const writeOnlyKeyRefusal = expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          NATURAL_SECRET_SCHEMA,
          { values: { f_lines: [{ f_note: 'replacement' }] } },
          { tier: 'server' },
          {
            heldValues: { f_lines: [{ f_code: secretKey, f_note: 'stored' }] },
          },
          {
            kind: 'access',
            entries: [
              { fieldId: 'f_lines', access: 'read_write' },
              { fieldId: 'f_code', access: 'write_only' },
              { fieldId: 'f_note', access: 'read_write' },
            ],
          },
        ),
        'f_code',
      );
      expect(JSON.stringify(writeOnlyKeyRefusal)).not.toContain(secretKey);
      if (writeOnlyKeyRefusal.cause?.kind === 'write') {
        expect(writeOnlyKeyRefusal.cause.write.rowKey).toBeUndefined();
      }
    });
  });

  describe('writableOnly natural-row export with write_only key', () => {
    const NATURAL_EXPORT_SCHEMA: CompiledSchema = {
      schemaId: 'write_only_natural_key_export',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'password' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
    };
    const NATURAL_EXPORT_ENTRIES: readonly AccessEntry[] = [
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'write_only' },
      { fieldId: 'f_note', access: 'read_write' },
    ];

    it('withholds a writableOnly natural-key array when its key is write_only and rolls back inner withheld entries', () => {
      const held = { f_lines: [{ f_code: 'stored-key', f_note: 'stored-note' }] };
      const exported = tryExportSubmission(
        NATURAL_EXPORT_SCHEMA,
        { values: held, access: NATURAL_EXPORT_ENTRIES },
        {},
        { writableOnly: true },
      );
      if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
      // The key column is not readable, so the projected rows name no held row: the whole array is
      // withheld rather than exported as a keyless body admission would have to refuse or replace,
      // and inner descendant entries from the aborted row walk are rolled back.
      expect(exported.values['f_lines']).toBeUndefined();
      expect(exported.withheld).toEqual(['f_lines']);
      expect(exported.rowIdentity['f_lines']).toBeUndefined();
      expect(JSON.stringify(exported)).not.toContain('stored-key');
      const admitted = evaluateSubmission(
        NATURAL_EXPORT_SCHEMA,
        { values: exported.values, rowManifest: exported.rowManifest },
        { tier: 'server' },
        { heldValues: held },
        { kind: 'access', entries: NATURAL_EXPORT_ENTRIES },
      );
      if (admitted.outcome !== 'evaluated') throw new Error(JSON.stringify(admitted.refusal));
      expect(admitted.input.values).toEqual(held);
    });

    it('exports a write_only natural-key array only when every row key is attested in sessionWrites', () => {
      const held = { f_lines: [{ f_code: 'stored-key', f_note: 'stored-note' }] };
      const sessionWrites = [{ fieldId: 'f_code', rowKey: 'stored-key' }];
      const writtenExport = tryExportSubmission(
        NATURAL_EXPORT_SCHEMA,
        { values: held, access: NATURAL_EXPORT_ENTRIES, sessionWrites },
        {},
        { writableOnly: true },
      );
      if (!writtenExport.ok) throw new Error(JSON.stringify(writtenExport.refusal));
      expect(writtenExport.values['f_lines']).toEqual([
        { f_code: 'stored-key', f_note: 'stored-note' },
      ]);
      const writtenAdmission = evaluateSubmission(
        NATURAL_EXPORT_SCHEMA,
        { values: writtenExport.values, rowManifest: writtenExport.rowManifest },
        { tier: 'server' },
        { heldValues: held, sessionWrites },
        { kind: 'access', entries: NATURAL_EXPORT_ENTRIES },
      );
      if (writtenAdmission.outcome !== 'evaluated') {
        throw new Error(JSON.stringify(writtenAdmission.refusal));
      }
      expect(writtenAdmission.input.values).toEqual(held);

      // Attesting one row's key does not make a two-row list addressable: the unattested row still
      // names no held row, so the list stays withheld instead of exporting the rows it can name.
      const twoHeldRows = {
        f_lines: [
          { f_code: 'stored-key', f_note: 'stored-note' },
          { f_code: 'other-key', f_note: 'other-note' },
        ],
      };
      const partialExport = tryExportSubmission(
        NATURAL_EXPORT_SCHEMA,
        { values: twoHeldRows, access: NATURAL_EXPORT_ENTRIES, sessionWrites },
        {},
        { writableOnly: true },
      );
      if (!partialExport.ok) throw new Error(JSON.stringify(partialExport.refusal));
      expect(partialExport.values['f_lines']).toBeUndefined();
      expect(partialExport.withheld).toEqual(['f_lines']);
      const partialAdmission = evaluateSubmission(
        NATURAL_EXPORT_SCHEMA,
        { values: partialExport.values, rowManifest: partialExport.rowManifest },
        { tier: 'server' },
        { heldValues: twoHeldRows, sessionWrites },
        { kind: 'access', entries: NATURAL_EXPORT_ENTRIES },
      );
      if (partialAdmission.outcome !== 'evaluated') {
        throw new Error(JSON.stringify(partialAdmission.refusal));
      }
      expect(partialAdmission.input.values).toEqual(twoHeldRows);
    });
  });

  it('does not withhold an unrestricted natural-key array when the user enters a duplicate or blank key', () => {
    const schema: CompiledSchema = {
      schemaId: 'unrestricted_natural_key_user_errors',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_note_nonempty',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_lines',
          targetFieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'server',
          messageKey: 'm.note',
          expr: {
            kind: 'compare',
            op: '!=',
            args: [
              { kind: 'path', path: '$it.f_note' },
              { kind: 'literal', domain: 'string', value: '' },
            ],
          },
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'read_write' },
      { fieldId: 'f_note', access: 'read_write' },
    ];
    const held = { f_lines: [{ f_code: 'stale', f_note: 'server-row' }] };

    // Duplicate user-entered keys remain in the writable export and surface as unresolved rather
    // than silently dropping the edit and preserving stale server rows.
    const dupInput = {
      f_lines: [
        { f_code: 'dup', f_note: 'first' },
        { f_code: 'dup', f_note: 'second' },
      ],
    };
    const dupExport = tryExportSubmission(
      schema,
      { values: dupInput, access: entries },
      {},
      { writableOnly: true },
    );
    if (!dupExport.ok) throw new Error(JSON.stringify(dupExport.refusal));
    expect(dupExport.values['f_lines']).toEqual(dupInput.f_lines);
    expect(dupExport.withheld).toEqual([]);
    expect(dupExport.rowIdentity['f_lines']).toEqual({
      mode: 'natural',
      rows: [{ kind: 'unresolved' }, { kind: 'unresolved' }],
    });
    const dupAdmitted = evaluateSubmission(
      schema,
      { values: dupExport.values },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
    );
    if (dupAdmitted.outcome !== 'evaluated') throw new Error(JSON.stringify(dupAdmitted.refusal));
    expect(dupAdmitted.input.values['f_lines']).toEqual(dupInput.f_lines);
    expect(dupAdmitted.readiness.verdict).toBe('BLOCKED');

    // A blank or missing user-entered key likewise travels to admission instead of being dropped.
    for (const badRows of [[{ f_code: '', f_note: 'blank' }], [{ f_note: 'missing' }]]) {
      const badExport = tryExportSubmission(
        schema,
        { values: { f_lines: badRows }, access: entries },
        {},
        { writableOnly: true },
      );
      if (!badExport.ok) throw new Error(JSON.stringify(badExport.refusal));
      expect(badExport.values['f_lines']).toEqual(badRows);
      expect(badExport.withheld).toEqual([]);
      expect(badExport.rowIdentity['f_lines']).toEqual({
        mode: 'natural',
        rows: [{ kind: 'unresolved' }],
      });
      const badAdmitted = evaluateSubmission(
        schema,
        { values: badExport.values },
        { tier: 'server' },
        { heldValues: held },
        { kind: 'access', entries },
      );
      if (badAdmitted.outcome !== 'evaluated') {
        throw new Error(JSON.stringify(badAdmitted.refusal));
      }
      expect(badAdmitted.input.values['f_lines']).toEqual(badRows);
      expect(badAdmitted.readiness.verdict).toBe('BLOCKED');
    }
  });

  it('withholds an unaddressable natural array together with signatures declared inside its rows', () => {
    const schema: CompiledSchema = {
      schemaId: 'write_only_natural_key_with_row_signature',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_header', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'password' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_sig',
              primitive: 'signature_ref',
              control: 'signature_capture',
              covers: ['f_header'],
            },
          ],
        },
      ],
    };
    const rowSignature = {
      id: 'sig_1',
      mediaRefId: 'm_1',
      signerRole: 'OPERATOR',
      signedAt: '2026-01-01T00:00:00.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_header' }],
      dataHash: signatureBinding([{ target: { fieldId: 'f_header' }, value: 'doc-header' }], 1),
      status: 'SIGNED',
    };
    const lines = [{ f_code: 'stored-key', f_note: 'stored-note', f_sig: rowSignature }];
    const values = { f_header: 'doc-header', f_lines: lines };
    const access: readonly AccessEntry[] = [
      { fieldId: 'f_header', access: 'read_write' },
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'write_only' },
      { fieldId: 'f_note', access: 'read_write' },
      { fieldId: 'f_sig', access: 'read_write' },
      { fieldId: 'f_external_sig', access: 'read_write' },
    ];
    const exported = tryExportSubmission(schema, { values, access }, {}, { writableOnly: true });
    // The signature is omitted with its row, so it is not a carried signature whose covered value
    // was left behind. Only a signature outside the withheld array could require that refusal.
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    expect(exported.values).toEqual({ f_header: 'doc-header' });
    expect(exported.withheld).toEqual(['f_lines']);
    expect(JSON.stringify(exported)).not.toContain('stored-key');
    expect(JSON.stringify(exported)).not.toContain('sig_1');

    const externalSignatureField: CompiledField = {
      fieldId: 'f_external_sig',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_lines'],
    };
    const externalSignatureValue = {
      id: 'sig_ext',
      mediaRefId: 'm_2',
      signerRole: 'OPERATOR',
      signedAt: '2026-01-01T00:00:00.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_lines' }],
      dataHash: signatureBinding([{ target: { fieldId: 'f_lines' }, value: lines }], 1),
      status: 'SIGNED',
    };
    for (const order of ['before', 'after'] as const) {
      const externalSignatureSchema: CompiledSchema = {
        ...schema,
        fields:
          order === 'before'
            ? [externalSignatureField, ...schema.fields]
            : [...schema.fields, externalSignatureField],
      };
      const externalSignature = tryExportSubmission(
        externalSignatureSchema,
        { values: { ...values, f_external_sig: externalSignatureValue }, access },
        {},
        { writableOnly: true },
      );
      expect(externalSignature, order).toMatchObject({
        ok: false,
        refusal: { code: 'SIGNATURE_COVER_EXCLUDED' },
      });
    }
  });

  it('keeps a writableOnly nested natural-row export admissible when its key is write_only', () => {
    const schema: CompiledSchema = {
      schemaId: 'write_only_nested_natural_key_export',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_docs',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_doc_code' },
          fields: [
            { fieldId: 'f_doc_code', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_lines',
              primitive: 'array',
              rowKey: { mode: 'natural', fieldId: 'f_code' },
              fields: [
                { fieldId: 'f_code', primitive: 'string', control: 'password' },
                { fieldId: 'f_note', primitive: 'string', control: 'text' },
              ],
            },
          ],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_docs', access: 'read_write' },
      { fieldId: 'f_doc_code', access: 'read_write' },
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'write_only' },
      { fieldId: 'f_note', access: 'read_write' },
    ];
    const held = {
      f_docs: [{ f_doc_code: 'doc-1', f_lines: [{ f_code: 'stored-key', f_note: 'stored-note' }] }],
    };
    const exported = tryExportSubmission(
      schema,
      { values: held, access: entries },
      {},
      { writableOnly: true },
    );
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    // The enclosing natural row is addressable, so it travels; the nested array its key column
    // cannot name is withheld inside that row, exactly as at the top level.
    expect(exported.values['f_docs']).toEqual([{ f_doc_code: 'doc-1' }]);
    expect(exported.withheld).toEqual([fieldKey({ fieldId: 'f_lines', rowKey: 'doc-1' })]);
    expect(JSON.stringify(exported)).not.toContain('stored-key');
    const admitted = evaluateSubmission(
      schema,
      { values: exported.values, rowManifest: exported.rowManifest },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
    );
    if (admitted.outcome !== 'evaluated') throw new Error(JSON.stringify(admitted.refusal));
    expect(admitted.input.values).toEqual(held);
  });

  it('refuses a committed container clear whose session snapshot attests only the container it emptied', () => {
    const SENTINEL = 'SENTINEL-SESSION-2c4';
    const schema: CompiledSchema = {
      schemaId: 'write_only_held_session_clear',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rec',
          primitive: 'record',
          fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'password' }],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_rec', access: 'read_write' },
      { fieldId: 'f_secret', access: 'write_only' },
    ];
    const engine = createEngine(schema, {
      input: { values: { f_rec: { f_secret: SENTINEL } }, access: entries },
    });
    const cleared = engine.setValue({ fieldId: 'f_rec' }, null, 'user');
    expect(cleared.outcome).toBe('committed');

    const exported = engine.tryExportSubmission({ writableOnly: true });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    expect(exported.values).toEqual({ f_rec: null });

    // The session wrote the container, not the binding underneath it, so the clear is not this
    // session's write to that binding: the server keeps the value unless the host names the
    // binding it intends to destroy.
    const refusal = expectHeldWriteOnlyRefusal(
      evaluateSubmission(
        schema,
        { values: exported.values },
        { tier: 'server' },
        { heldValues: { f_rec: { f_secret: SENTINEL } }, sessionWrites: engine.sessionWrites() },
        { kind: 'access', entries },
      ),
      'f_secret',
    );
    expect(JSON.stringify(refusal)).not.toContain(SENTINEL);
  });

  it('protects held scalar array elements on [] replacement consistently with null', () => {
    const SECRET_TAG = 'secret-tag-8f3';
    const schema: CompiledSchema = {
      schemaId: 'scalar_array_clear_protection',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_tags',
          primitive: 'array',
          items: { primitive: 'string' },
        },
      ],
    };

    // Container-only sessionWrites on a write_only scalar array cannot clear an unattested element.
    const writeOnlyEntries: readonly AccessEntry[] = [{ fieldId: 'f_tags', access: 'write_only' }];
    for (const replacement of [null, []] as const) {
      const refusal = expectHeldWriteOnlyRefusal(
        evaluateSubmission(
          schema,
          { values: { f_tags: replacement } },
          { tier: 'server' },
          {
            heldValues: { f_tags: [SECRET_TAG] },
            sessionWrites: [{ fieldId: 'f_tags' }],
          },
          { kind: 'access', entries: writeOnlyEntries },
        ),
        'f_tags',
      );
      expect(JSON.stringify(refusal)).not.toContain(SECRET_TAG);
      if (refusal.cause?.kind === 'write') {
        expect(refusal.cause.write.rowKey).toBeUndefined();
      }
    }

    // Attesting every held write_only element alongside the container permits clearing.
    const attestedClear = evaluateSubmission(
      schema,
      { values: { f_tags: [] } },
      { tier: 'server' },
      {
        heldValues: { f_tags: [SECRET_TAG] },
        sessionWrites: [{ fieldId: 'f_tags' }, { fieldId: 'f_tags', rowKey: SECRET_TAG }],
      },
      { kind: 'access', entries: writeOnlyEntries },
    );
    if (attestedClear.outcome !== 'evaluated') {
      throw new Error(JSON.stringify(attestedClear.refusal));
    }
    expect(attestedClear.input.values['f_tags']).toEqual([]);

    // A read_write container holding a read_only element refuses [] consistently with null.
    const lockedEntries: readonly AccessEntry[] = [
      { fieldId: 'f_tags', access: 'read_write' },
      { fieldId: 'f_tags', rowKey: 'locked-tag', access: 'read_only' },
    ];
    for (const replacement of [null, []] as const) {
      const refusal = refusalOf(
        evaluateSubmission(
          schema,
          { values: { f_tags: replacement } },
          { tier: 'server' },
          { heldValues: { f_tags: ['locked-tag'] } },
          { kind: 'access', entries: lockedEntries },
        ),
      );
      expect(refusal.code).toBe('ACCESS_DENIED');
    }

    // Unrestricted read_write scalar arrays continue to clear cleanly.
    const unrestricted = evaluateSubmission(
      schema,
      { values: { f_tags: [] } },
      { tier: 'server' },
      { heldValues: { f_tags: ['open-tag'] } },
      { kind: 'access', entries: [{ fieldId: 'f_tags', access: 'read_write' }] },
    );
    if (unrestricted.outcome !== 'evaluated') {
      throw new Error(JSON.stringify(unrestricted.refusal));
    }
    expect(unrestricted.input.values['f_tags']).toEqual([]);
  });

  it('fails closed with non-disclosing ROW_IDENTITY when a held assigned array with an unattested write_only member is submitted without options.identity', () => {
    const SENTINEL = 'SENTINEL-IDENTITY-3d9';
    const outcome = evaluateSubmission(
      ASSIGNED_SECRET_SCHEMA,
      { values: { f_rows: [{ f_item: 'A2' }] } },
      { tier: 'server' },
      { heldValues: { f_rows: [{ f_item: 'A', f_row_secret: SENTINEL }] } },
      { kind: 'access', entries: ASSIGNED_SECRET_ENTRIES },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'refused') {
      expect(outcome.refusal.code).toBe('ROW_IDENTITY');
      expect(outcome.refusal.path).toBe('$.values.f_rows');
      expect(outcome.refusal.detail).toContain('require options.identity');
      expect(outcome.refusal.cause).toBeUndefined();
      expect(outcome.refusal.detail).not.toContain(SENTINEL);
    }
  });

  describe('nested assigned and unkeyed record lists with unattested write_only bindings', () => {
    const SENTINEL = 'SENTINEL-NESTED-6f1';
    const NESTED_SHAPES = [
      { label: 'a nested assigned record list', rowKey: { mode: 'assigned' } },
      { label: 'a nested unkeyed record list', rowKey: undefined },
    ] satisfies readonly { readonly label: string; readonly rowKey: CompiledField['rowKey'] }[];
    const nestedSchemaFor = (rowKey: CompiledField['rowKey']): CompiledSchema => ({
      schemaId: 'nested_write_only_writable_round_trip',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_item', primitive: 'string', control: 'text' },
            {
              fieldId: 'f_sub',
              primitive: 'array',
              ...(rowKey === undefined ? {} : { rowKey }),
              fields: [
                { fieldId: 'f_sub_note', primitive: 'string', control: 'text' },
                { fieldId: 'f_sub_secret', primitive: 'string', control: 'password' },
              ],
            },
          ],
        },
      ],
    });
    const NESTED_ENTRIES: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_sub', access: 'read_write' },
      { fieldId: 'f_sub_note', access: 'read_write' },
      { fieldId: 'f_sub_secret', access: 'write_only' },
    ];
    const NESTED_HELD = {
      f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'note', f_sub_secret: SENTINEL }] }],
    };
    const NESTED_IDENTITY = new Map([['f_rows', ['id_a']]]);

    it.each(NESTED_SHAPES)(
      'withholds $label holding an unattested write_only binding from a writableOnly export and admission preserves it',
      (shape) => {
        const schema = nestedSchemaFor(shape.rowKey);
        const exported = tryExportSubmission(
          schema,
          { values: NESTED_HELD, access: NESTED_ENTRIES },
          {},
          { writableOnly: true, assignedRowKeys: () => ['id_a'] },
        );
        if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
        // The nested list is omitted whole rather than narrowed to the members the principal may
        // write, which admission would otherwise refuse as a wholesale replacement.
        expect(exported.values).toEqual({ f_rows: [{ f_item: 'A' }] });
        expect(exported.withheld).toEqual([fieldKey({ fieldId: 'f_sub', rowKey: 'id_a' })]);
        expect(JSON.stringify(exported)).not.toContain(SENTINEL);

        const admitted = evaluateSubmission(
          schema,
          { values: exported.values, rowManifest: exported.rowManifest },
          { tier: 'server' },
          { heldValues: NESTED_HELD },
          { kind: 'access', entries: NESTED_ENTRIES },
          { identity: NESTED_IDENTITY },
        );
        if (admitted.outcome !== 'evaluated') throw new Error(JSON.stringify(admitted.refusal));
        expect(admitted.input.values['f_rows']).toEqual(NESTED_HELD.f_rows);
      },
    );

    it.each(NESTED_SHAPES)(
      'withholds $label when the client holds only redacted metadata without the stored secret',
      (shape) => {
        const schema = nestedSchemaFor(shape.rowKey);
        const redacted: readonly FieldRef[] = [{ fieldId: 'f_sub_secret', rowKey: 'id_a' }];
        // A client need not hold the stored secret at all. The export must still omit the nested
        // list, because admission cannot distinguish its sparse rows from a forged replacement.
        const withoutStoredSecret = tryExportSubmission(
          schema,
          {
            values: { f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'note' }] }] },
            access: NESTED_ENTRIES,
            redacted,
          },
          {},
          { writableOnly: true, assignedRowKeys: () => ['id_a'] },
        );
        if (!withoutStoredSecret.ok) {
          throw new Error(JSON.stringify(withoutStoredSecret.refusal));
        }
        expect(withoutStoredSecret.values).toEqual({ f_rows: [{ f_item: 'A' }] });
        // The nested list has no addressable row manifest of its own, so its absent redaction is
        // stated at the declaration rather than disclosing an enclosing row key.
        expect(withoutStoredSecret.withheld).toEqual(['f_sub']);
        const admittedWithoutStoredSecret = evaluateSubmission(
          schema,
          { values: withoutStoredSecret.values, rowManifest: withoutStoredSecret.rowManifest },
          { tier: 'server' },
          { heldValues: NESTED_HELD, redacted },
          { kind: 'access', entries: NESTED_ENTRIES },
          { identity: NESTED_IDENTITY },
        );
        if (admittedWithoutStoredSecret.outcome !== 'evaluated') {
          throw new Error(JSON.stringify(admittedWithoutStoredSecret.refusal));
        }
        expect(admittedWithoutStoredSecret.input.values['f_rows']).toEqual(NESTED_HELD.f_rows);
      },
    );

    it.each(NESTED_SHAPES)(
      'refuses forged sparse replacement or empty list over $label holding an unattested write_only binding',
      (shape) => {
        const schema = nestedSchemaFor(shape.rowKey);
        const forgedReplacement = evaluateSubmission(
          schema,
          {
            values: { f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'note' }] }] },
            rowManifest: { f_rows: ['id_a'] },
          },
          { tier: 'server' },
          { heldValues: NESTED_HELD },
          { kind: 'access', entries: NESTED_ENTRIES },
          { identity: NESTED_IDENTITY },
        );
        const replacementRefusal = expectHeldWriteOnlyRefusal(forgedReplacement, 'f_sub_secret');
        expect(JSON.stringify(replacementRefusal)).not.toContain(SENTINEL);

        const forgedEmpty = evaluateSubmission(
          schema,
          { values: { f_rows: [{ f_item: 'A', f_sub: [] }] }, rowManifest: { f_rows: ['id_a'] } },
          { tier: 'server' },
          { heldValues: NESTED_HELD },
          { kind: 'access', entries: NESTED_ENTRIES },
          { identity: NESTED_IDENTITY },
        );
        const emptyRefusal = expectHeldWriteOnlyRefusal(forgedEmpty, 'f_sub_secret');
        expect(JSON.stringify(emptyRefusal)).not.toContain(SENTINEL);
      },
    );

    it.each(NESTED_SHAPES)(
      'exports and admits $label once the session attests its write_only binding',
      (shape) => {
        const schema = nestedSchemaFor(shape.rowKey);
        const attested = tryExportSubmission(
          schema,
          {
            values: {
              f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'note', f_sub_secret: 'mine' }] }],
            },
            access: NESTED_ENTRIES,
            sessionWrites: [{ fieldId: 'f_sub_secret' }],
          },
          {},
          { writableOnly: true, assignedRowKeys: () => ['id_a'] },
        );
        if (!attested.ok) throw new Error(JSON.stringify(attested.refusal));
        expect(attested.values).toEqual({
          f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'note', f_sub_secret: 'mine' }] }],
        });
        expect(attested.withheld).toEqual([]);
        const admittedAttested = evaluateSubmission(
          schema,
          { values: attested.values, rowManifest: attested.rowManifest },
          { tier: 'server' },
          { heldValues: NESTED_HELD, sessionWrites: [{ fieldId: 'f_sub_secret' }] },
          { kind: 'access', entries: NESTED_ENTRIES },
          { identity: NESTED_IDENTITY },
        );
        if (admittedAttested.outcome !== 'evaluated') {
          throw new Error(JSON.stringify(admittedAttested.refusal));
        }
        expect(admittedAttested.input.values['f_rows']).toEqual(attested.values['f_rows']);
      },
    );
  });

  it('does not let an enabled row’s collapsed result authorize a disabled sibling', () => {
    const schema: CompiledSchema = {
      schemaId: 'collapsed_natural_key_enabled_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'password' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_qty_enabled',
          kind: 'enabled',
          scope: 'item',
          fieldId: 'f_lines',
          targetFieldId: 'f_qty',
          evaluateOn: 'client',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: '$it.f_note' },
              { kind: 'literal', domain: 'string', value: 'open' },
            ],
          },
        },
      ],
    };
    const outcome = evaluateSubmission(
      schema,
      {
        values: {
          f_lines: [
            { f_code: 'k1', f_note: 'open', f_qty: 1 },
            { f_code: 'k2', f_note: 'closed', f_qty: 2 },
          ],
        },
      },
      { tier: 'server' },
      {
        sessionWrites: [
          { fieldId: 'f_code', rowKey: 'k1' },
          { fieldId: 'f_code', rowKey: 'k2' },
        ],
      },
      {
        kind: 'access',
        entries: [
          { fieldId: 'f_lines', access: 'read_write' },
          { fieldId: 'f_code', access: 'write_only' },
          { fieldId: 'f_note', access: 'read_write' },
          { fieldId: 'f_qty', access: 'read_write' },
        ],
      },
    );
    // The report may not name the disabled row, so admission fails closed on the first claim
    // rather than letting the first row's PASS authorize its disabled sibling.
    const refusal = refusalOf(outcome);
    expect(refusal).toMatchObject({
      code: 'DISABLED',
      path: '$.values.f_lines[0].f_qty',
    });
    expect(JSON.stringify(refusal)).not.toContain('k1');
    expect(JSON.stringify(refusal)).not.toContain('k2');
  });

  describe('held assigned record rows require options.identity when replaced or cleared', () => {
    const ASSIGNED_RECORDS_SCHEMA: CompiledSchema = {
      schemaId: 'held_assigned_record_rows_require_identity',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }],
        },
        {
          fieldId: 'f_section',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_items',
              primitive: 'array',
              rowKey: { mode: 'assigned' },
              fields: [{ fieldId: 'f_label', primitive: 'string', control: 'text' }],
            },
          ],
        },
      ],
    };
    const OPEN_ENTRIES: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_section', access: 'read_write' },
      { fieldId: 'f_items', access: 'read_write' },
      { fieldId: 'f_label', access: 'read_write' },
    ];
    const HELD_SENTINEL = 'HELD-SERVER-ROW-9c2';

    it.each([
      {
        label: 'body replaces held rows without rowManifest',
        body: { values: { f_rows: [{ f_item: 'client' }] } },
        heldValues: { f_rows: [{ f_item: HELD_SENTINEL }] },
        expectedPath: '$.values.f_rows',
      },
      {
        label: 'body replaces held rows with body.rowManifest',
        body: {
          values: { f_rows: [{ f_item: 'client' }] },
          rowManifest: { f_rows: ['id_client'] },
        },
        heldValues: { f_rows: [{ f_item: HELD_SENTINEL }] },
        expectedPath: '$.values.f_rows',
      },
      {
        label: 'body clears held rows with []',
        body: { values: { f_rows: [] } },
        heldValues: { f_rows: [{ f_item: HELD_SENTINEL }] },
        expectedPath: '$.values.f_rows',
      },
      {
        label: 'body clears held rows with null',
        body: { values: { f_rows: null } },
        heldValues: { f_rows: [{ f_item: HELD_SENTINEL }] },
        expectedPath: '$.values.f_rows',
      },
      {
        label: 'body clears ancestor record with null',
        body: { values: { f_section: null } },
        heldValues: { f_section: { f_items: [{ f_label: HELD_SENTINEL }] } },
        expectedPath: '$.values.f_section.f_items',
      },
    ])(
      'refuses with ROW_IDENTITY at $expectedPath when $label without options.identity',
      ({ body, heldValues, expectedPath }) => {
        const evaluated = evaluateSubmission(
          ASSIGNED_RECORDS_SCHEMA,
          body,
          { tier: 'server' },
          { heldValues },
          { kind: 'access', entries: OPEN_ENTRIES },
        );
        expect(evaluated.outcome).toBe('refused');
        if (evaluated.outcome === 'refused') {
          expect(evaluated.refusal.code).toBe('ROW_IDENTITY');
          expect(evaluated.refusal.path).toBe(expectedPath);
          expect(evaluated.refusal.cause).toBeUndefined();
          expect(evaluated.refusal.detail).toContain('options.identity');
          expect(evaluated.refusal.detail).not.toContain('body.rowManifest');
          expect(evaluated.refusal.detail).not.toContain('rowManifest');
          expect(evaluated.refusal.detail).not.toContain(HELD_SENTINEL);
        }

        const verdict = submissionVerdict(
          ASSIGNED_RECORDS_SCHEMA,
          body,
          { tier: 'server' },
          { heldValues },
          { kind: 'access', entries: OPEN_ENTRIES },
        );
        expect(verdict.outcome).toBe('REFUSED');
        if (verdict.outcome === 'REFUSED') {
          expect(verdict.refusal.code).toBe('ROW_IDENTITY');
          expect(verdict.refusal.path).toBe(expectedPath);
        }
      },
    );

    it('refuses with non-disclosing ROW_IDENTITY rather than bypassing row-scoped locks when options.identity is absent', () => {
      const rowLockedEntries: readonly AccessEntry[] = [
        ...OPEN_ENTRIES,
        { fieldId: 'f_rows', rowKey: 'id_locked', access: 'read_only' },
      ];
      for (const body of [
        { values: { f_rows: null } },
        { values: { f_rows: [{ f_item: 'client' }] } },
      ]) {
        const outcome = evaluateSubmission(
          ASSIGNED_RECORDS_SCHEMA,
          body,
          { tier: 'server' },
          { heldValues: { f_rows: [{ f_item: HELD_SENTINEL }] } },
          { kind: 'access', entries: rowLockedEntries },
        );
        expect(outcome.outcome).toBe('refused');
        if (outcome.outcome === 'refused') {
          expect(outcome.refusal.code).toBe('ROW_IDENTITY');
          expect(outcome.refusal.path).toBe('$.values.f_rows');
          expect(outcome.refusal.cause).toBeUndefined();
          expect(outcome.refusal.detail).toContain('options.identity');
          expect(outcome.refusal.detail).not.toContain('body.rowManifest');
          expect(outcome.refusal.detail).not.toContain('rowManifest');
          expect(outcome.refusal.detail).not.toContain(HELD_SENTINEL);
          expect(outcome.refusal.detail).not.toContain('id_locked');
        }
      }
    });

    it('keeps omission, scalar assigned arrays, empty held rows, and supplied identity admissible without ROW_IDENTITY', () => {
      const scalarSchema: CompiledSchema = {
        schemaId: 'held_scalar_assigned_members_may_be_replaced',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_tags',
            primitive: 'array',
            rowKey: { mode: 'assigned' },
            items: { primitive: 'string' },
          },
        ],
      };
      const scalarEntries: readonly AccessEntry[] = [{ fieldId: 'f_tags', access: 'read_write' }];

      const scalar = evaluateSubmission(
        scalarSchema,
        { values: { f_tags: ['client'] } },
        { tier: 'server' },
        { heldValues: { f_tags: ['server'] } },
        { kind: 'access', entries: scalarEntries },
      );
      if (scalar.outcome !== 'evaluated') throw new Error(JSON.stringify(scalar.refusal));
      expect(scalar.input.values['f_tags']).toEqual(['client']);

      const emptyHeld = evaluateSubmission(
        ASSIGNED_RECORDS_SCHEMA,
        { values: { f_rows: [{ f_item: 'client' }] } },
        { tier: 'server' },
        { heldValues: { f_rows: [] } },
        { kind: 'access', entries: OPEN_ENTRIES },
      );
      if (emptyHeld.outcome !== 'evaluated') throw new Error(JSON.stringify(emptyHeld.refusal));
      expect(emptyHeld.input.values['f_rows']).toEqual([{ f_item: 'client' }]);

      const omitted = evaluateSubmission(
        ASSIGNED_RECORDS_SCHEMA,
        { values: {} },
        { tier: 'server' },
        { heldValues: { f_rows: [{ f_item: HELD_SENTINEL }] } },
        { kind: 'access', entries: OPEN_ENTRIES },
      );
      if (omitted.outcome !== 'evaluated') throw new Error(JSON.stringify(omitted.refusal));
      expect(omitted.input.values['f_rows']).toEqual([{ f_item: HELD_SENTINEL }]);

      const withIdentity = evaluateSubmission(
        ASSIGNED_RECORDS_SCHEMA,
        { values: { f_rows: [{ f_item: 'client' }] }, rowManifest: { f_rows: ['id_held'] } },
        { tier: 'server' },
        { heldValues: { f_rows: [{ f_item: HELD_SENTINEL }] } },
        { kind: 'access', entries: OPEN_ENTRIES },
        { identity: new Map([['f_rows', ['id_held']]]) },
      );
      if (withIdentity.outcome !== 'evaluated') {
        throw new Error(JSON.stringify(withIdentity.refusal));
      }
      expect(withIdentity.input.values['f_rows']).toEqual([{ f_item: 'client' }]);
    });
  });
});
