import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  artifactBehaviour,
  canonicalizeRestricted,
  createEngine,
  evaluate,
  toAccessOverlay,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  Engine,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

/**
 * The written contract for one session per artifact, determinism by state, and the version a
 * report records (`spec/semantics/engine-v1.md`, `spec/semantics/evolution-v1.md`).
 *
 * The engine's report is the same answer the stateless door gives, so these cases compare the
 * public exits rather than an internal pass structure.
 */

const OPEN = { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] };

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
];

function path(value: string): ExprNode {
  return { kind: 'path', path: value };
}

function integer(value: number): ExprNode {
  return { kind: 'literal', domain: 'integer', value };
}

const RULES: readonly CompiledRule[] = [
  {
    ruleId: 'r_total',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_total',
    evaluateOn: 'client',
    expr: { kind: 'call', op: '*', args: [path('f_qty'), integer(2)] },
  },
];

function schema(): CompiledSchema {
  return {
    schemaId: 'engine_clauses',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules: RULES,
  };
}

function engine(values: Readonly<Record<string, unknown>>): Engine {
  return createEngine(schema(), { input: { values, overlay: OPEN }, ports: {} });
}

describe('engine clauses', () => {
  it('[ENGINE-1.1.1] one engine owns one session, and the artifact is read-only in both', () => {
    const artifact = schema();
    const before = canonicalizeRestricted(artifact);
    const first = createEngine(artifact, {
      input: { values: { f_qty: 1 }, overlay: OPEN },
      ports: {},
    });
    const second = createEngine(artifact, {
      input: { values: { f_qty: 1 }, overlay: OPEN },
      ports: {},
    });

    expect(first.setValue({ fieldId: 'f_qty' }, 9, 'user').outcome).toBe('committed');
    expect(first.values()).toEqual({ f_qty: 9 });
    expect(first.getField('f_total').computation).toEqual({ kind: 'value', value: 18 });
    // The sibling session and the shared artifact both still state their own committed answer.
    expect(second.values()).toEqual({ f_qty: 1 });
    expect(second.getField('f_total').computation).toEqual({ kind: 'value', value: 2 });
    expect(canonicalizeRestricted(artifact)).toBe(before);
  });

  it('[ENGINE-3.1.6] two sessions that reach the same state produce the same report bytes', () => {
    const direct = engine({ f_qty: 1 });
    const walked = engine({ f_qty: 0 });
    expect(walked.setValue({ fieldId: 'f_qty' }, 1, 'user').outcome).toBe('committed');

    // The history differs (one opened at the final value, the other wrote to it), so the
    // answer must be a property of state rather than of the operations that produced it.
    expect(canonicalizeRestricted(walked.report())).toBe(canonicalizeRestricted(direct.report()));
    expect(walked.report().reportHash).toBe(direct.report().reportHash);
  });

  it('[ENGINE-2.1.2] a writable container is not the way around a signature refusal', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'signature_container',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_record',
            primitive: 'record',
            fields: [
              {
                fieldId: 'f_signature',
                primitive: 'signature_ref',
                control: 'signature_capture',
                covers: ['f_note'],
              },
              { fieldId: 'f_note', primitive: 'string', control: 'text' },
            ],
          },
        ],
        rules: [],
      }),
    );
    if (!result.ok) throw new Error('the fixture did not compile');
    const session = createEngine(result.schema, {
      input: {
        values: {},
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      ports: {},
    });
    const signature = {
      id: 'sig_1',
      mediaRefId: 'media_1',
      signerRole: 'APPLICANT',
      signedAt: '2026-01-01T00:00:00.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_note' }],
      dataHash: 'a'.repeat(64),
      status: 'SIGNED',
    } as const;
    // The container is writable, but writing it would set the nested signature, so the same
    // refusal the signature field answers is named against the container the caller wrote.
    expect(
      session.setValue({ fieldId: 'f_record' }, { f_note: 'x', f_signature: signature }, 'user'),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED', fieldId: 'f_record' });
    // Only the host's system-origin capture ceremony may write one.
    expect(
      session.setValue({ fieldId: 'f_record' }, { f_note: 'x', f_signature: signature }, 'system')
        .outcome,
    ).toBe('committed');
  });

  it('[ENGINE-2.1.5] setContext replaces a declared root and refuses an undeclared one', () => {
    const contextSchema: CompiledSchema = {
      ...schema(),
      context: { roots: [{ path: 'region', primitive: 'string' }] },
    };
    const session = createEngine(contextSchema, {
      input: { values: { f_qty: 1 }, context: { region: 'north' }, overlay: OPEN },
      ports: {},
    });
    const refused = session.setContext('undeclared', 'x');
    expect(refused).toMatchObject({
      outcome: 'refused',
      code: 'UNKNOWN_CONTEXT_ROOT',
      root: 'undeclared',
    });
    expect(session.setContext('region', 'south').outcome).toBe('committed');
  });
});

describe('identity clauses', () => {
  const ASSIGNED: CompiledSchema = {
    schemaId: 'identity_clauses',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_cell', primitive: 'string', control: 'text' }],
      },
    ],
  };

  function assignedEngine(): Engine {
    let next = 0;
    return createEngine(ASSIGNED, {
      input: {
        values: { f_rows: [{ f_cell: 'a' }] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_rows', access: 'read_write' }],
        },
      },
      ports: {
        idFactory: () => {
          next += 1;
          return `id_${String(next)}`;
        },
      },
    });
  }

  it('[IDENT-1.1.1] [MODEL-4.1.3] values stay plain: no _rowId or runtime marker enters the record', () => {
    const session = assignedEngine();
    expect(session.values()).toEqual({ f_rows: [{ f_cell: 'a' }] });
    expect(session.append('f_rows', { f_cell: 'b' }, 'user').outcome).toBe('committed');
    const rows = session.values()['f_rows'];
    expect(Array.isArray(rows)).toBe(true);
    if (!Array.isArray(rows)) return;
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(canonicalizeRestricted(row)).not.toContain('_rowId');
      expect(canonicalizeRestricted(row)).not.toContain('_key');
    }
    expect(canonicalizeRestricted(session.values())).not.toContain('_rowId');
  });

  it('[IDENT-2.1.3] a patch carries the fieldId and the rowKey it applies to', () => {
    const session = assignedEngine();
    const outcome = session.setValue({ fieldId: 'f_cell', rowKey: 'id_1' }, 'b', 'user');
    expect(outcome.outcome).toBe('committed');
    if (outcome.outcome !== 'committed') return;
    expect(outcome.patches).toContainEqual({
      kind: 'value',
      fieldId: 'f_cell',
      rowKey: 'id_1',
      value: 'b',
    });
  });
});

describe('access clauses', () => {
  it('[ACCESS-1.1.1] FieldAccess is exactly the five declared states', () => {
    // A sixth spelling is refused at the overlay boundary rather than treated as an alias.
    expect(() =>
      toAccessOverlay({
        accessVersion: 1,
        rules: [{ kind: 'exact', match: 'f_a', access: 'owner' }],
      }),
    ).toThrow(/read_write, read_only, write_only, masked, hidden/);
  });
});

describe('evolution clauses', () => {
  it('[EVOL-1.1.2] a report records the schemaVersion and behaviorHash it was produced under', () => {
    const artifact = schema();
    const report = evaluate(artifact, { values: { f_qty: 1 }, overlay: OPEN }, {});
    expect(report.schemaVersion).toBe(artifact.schemaVersion);
    expect(report.behaviorHash).toBe(artifactBehaviour(artifact).behaviorHash);
  });
});
