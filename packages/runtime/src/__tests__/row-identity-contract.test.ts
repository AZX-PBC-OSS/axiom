import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  createEngine,
  evaluate,
  evaluateForm,
  exportSubmission,
  projectSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  SubmissionExportOptions,
} from '@azx-pbc/axiom-runtime';

/**
 * The one row-identity contract, `spec/semantics/identity-v1.md`.
 *
 * A row-addressed question is answered per row when the array's identity reconciles. When it
 * cannot, the answer is a *named* identity failure — never an undifferentiated `ENGINE_ERROR`
 * with no cause. A duplicate key is data the record carries, so it is reported per row rather
 * than refused at open: the user can then repair it in the form.
 *
 * The manifest itself is one fact per call. A stateless export states it once for its evaluation
 * and its projection, a projection of an already-evaluated snapshot reads the copy its snapshot
 * carries, and a session names its own committed rows, so the doors cannot project one row set
 * against another.
 */

const OPEN = { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] };

function itemRuleSchema(): CompiledSchema {
  return {
    schemaId: 'row_identity_contract',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_qty',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'msg.row',
        expr: {
          kind: 'compare',
          op: '>',
          args: [
            { kind: 'path', path: '$it.f_qty' },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        },
      },
    ],
  };
}

function assignedSchema(): CompiledSchema {
  return {
    schemaId: 'row_identity_assigned',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
      },
    ],
    rules: [
      {
        ruleId: 'r_qty',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'msg.row',
        expr: {
          kind: 'compare',
          op: '>',
          args: [
            { kind: 'path', path: '$it.f_qty' },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        },
      },
    ],
  };
}

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const multiply = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'call',
  op: '*',
  args: [left, right],
});

/** A host-assigned array whose per-row total only an addressed row can own. */
function assignedProjectionSchema(): CompiledSchema {
  return {
    schemaId: 'row_identity_assigned_projection',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_row_total',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_total',
        evaluateOn: 'client',
        expr: multiply(path('$it.f_qty'), integer(2)),
      },
    ],
  };
}

/** The ids the host mints for the two rows, in array order. */
const ASSIGNED_IDS = ['row-a', 'row-b'] as const;

const assignedRowKeys = (fieldId: string): readonly string[] | undefined =>
  fieldId === 'f_rows' ? ASSIGNED_IDS : undefined;

class InheritedExportOptions implements SubmissionExportOptions {
  get writableOnly(): boolean {
    return true;
  }
  get assignedRowKeys(): typeof assignedRowKeys {
    return assignedRowKeys;
  }
}

const ROWS_INPUT: EvaluationInput = { values: { f_rows: [{ f_qty: 2 }, { f_qty: 3 }] } };

/** The same rows beside the totals the item writer decided for each of them. */
const ROWS_WITH_TOTALS = {
  f_rows: [
    { f_qty: 2, f_total: 4 },
    { f_qty: 3, f_total: 6 },
  ],
};

describe('one row-identity contract', () => {
  it('reports a duplicate natural key as a per-row failure naming the key', () => {
    const report = evaluate(
      itemRuleSchema(),
      {
        values: {
          f_rows: [
            { f_key: 'a', f_qty: 1 },
            { f_key: 'a', f_qty: 2 },
          ],
        },
      },
      {},
    );
    const results = report.rules.filter((rule) => rule.ruleId === 'r_qty');
    // Two rows share one key, so the array names one row twice. The failure is representable as
    // data: one result per offending row, each naming the key the record carries.
    expect(results.map((result) => [result.status, result.rowKey])).toEqual([
      ['FAIL', 'a'],
      ['FAIL', 'a'],
    ]);
    const identity = report.diagnostics.filter((diagnostic) => diagnostic.code === 'ROW_IDENTITY');
    expect(identity).toHaveLength(1);
    expect(identity[0]).toMatchObject({ fieldId: 'f_rows', rowKey: 'a' });
    expect(identity[0]?.params).toMatchObject({ reason: 'duplicate', rowKey: 'a' });
    // No undifferentiated engine error carries the same cause.
    expect(report.diagnostics.some((diagnostic) => diagnostic.code === 'ENGINE_ERROR')).toBe(false);
  });

  it('opens a session over a duplicate natural key and reports the same per-row failure', () => {
    const session = createEngine(itemRuleSchema(), {
      input: {
        values: {
          f_rows: [
            { f_key: 'a', f_qty: 1 },
            { f_key: 'a', f_qty: 2 },
          ],
        },
        overlay: OPEN,
      },
    });
    const report = session.report();
    expect(
      report.rules
        .filter((rule) => rule.ruleId === 'r_qty')
        .map((result) => [result.status, result.rowKey]),
    ).toEqual([
      ['FAIL', 'a'],
      ['FAIL', 'a'],
    ]);
    expect(
      report.diagnostics.filter((diagnostic) => diagnostic.code === 'ROW_IDENTITY'),
    ).toHaveLength(1);
  });

  it('names an unreconciled assigned array once against the array, not as an engine error', () => {
    const report = evaluate(assignedSchema(), { values: { f_rows: [{ f_qty: 2 }] } }, {});
    const results = report.rules.filter((rule) => rule.ruleId === 'r_qty');
    // No manifest exists, so no row can be named: the honest answer is one undecided result
    // against the array, with a cause that says which array and why.
    expect(results).toHaveLength(1);
    expect(results[0]?.status).toBe('UNKNOWN');
    expect(results[0]?.rowKey).toBeUndefined();
    const identity = report.diagnostics.filter((diagnostic) => diagnostic.code === 'ROW_IDENTITY');
    expect(identity).toHaveLength(1);
    expect(identity[0]).toMatchObject({ fieldId: 'f_rows' });
    expect(identity[0]?.params).toMatchObject({ reason: 'unreconciled' });
    expect(report.diagnostics.some((diagnostic) => diagnostic.code === 'ENGINE_ERROR')).toBe(false);
  });
});

/** The refusal a call throws, so a case can assert the code and the message a caller repairs from. */
function refusalOf(call: () => unknown): AxiomError {
  try {
    call();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('one assigned-row manifest reaches every projection door', () => {
  it('projects the same rows through the export door, a snapshot and a session', () => {
    const compiled = assignedProjectionSchema();
    // The stateless door that evaluates and projects: one manifest, stated once.
    const exported = exportSubmission(compiled, ROWS_INPUT, {}, { assignedRowKeys });
    // The projection of an evaluation that already ran: the snapshot carries its own manifest.
    const snapshot = evaluateForm(
      compiled,
      ROWS_INPUT,
      {},
      {
        identity: new Map([['f_rows', [...ASSIGNED_IDS]]]),
      },
    );
    const projected = projectSubmission(compiled, ROWS_INPUT, {
      report: snapshot.report,
      access: snapshot.access.snapshotAccess(),
      assignedRowKeys,
    });
    // The session that owns the ids: no caller states them at all. The factory stands behind a
    // later append, which is why a session over an assigned array always needs one.
    const session = createEngine(compiled, {
      input: ROWS_INPUT,
      identity: { f_rows: [...ASSIGNED_IDS] },
      ports: { idFactory: () => 'row-c' },
    });

    expect(exported).toEqual(ROWS_WITH_TOTALS);
    expect(projected).toEqual(exported);
    expect(session.exportSubmission()).toEqual(exported);
  });

  it('reads an inherited projection option at the stateless export door', () => {
    const base = assignedProjectionSchema();
    const compiled: CompiledSchema = {
      ...base,
      fields: [...base.fields, { fieldId: 'f_note', primitive: 'string', control: 'text' }],
    };

    const exported = exportSubmission(
      compiled,
      {
        values: { ...ROWS_INPUT.values, f_note: 'server-held' },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_note', access: 'read_only' }],
        },
      },
      {},
      new InheritedExportOptions(),
    );

    expect(exported).toEqual(ROWS_WITH_TOTALS);
  });

  it('refuses a manifest inherited through structurally typed options', () => {
    const compiled = assignedProjectionSchema();
    const snapshot = evaluateForm(
      compiled,
      ROWS_INPUT,
      {},
      { identity: new Map([['f_rows', [...ASSIGNED_IDS]]]) },
    );

    const refusal = refusalOf(() =>
      projectSubmission(
        compiled,
        ROWS_INPUT,
        { report: snapshot.report, access: snapshot.access.snapshotAccess() },
        new InheritedExportOptions(),
      ),
    );

    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.message).toContain('exportSubmission');
  });

  it('refuses a manifest stated at a door that does not read it', () => {
    const compiled = assignedProjectionSchema();
    const snapshot = evaluateForm(
      compiled,
      ROWS_INPUT,
      {},
      {
        identity: new Map([['f_rows', [...ASSIGNED_IDS]]]),
      },
    );
    // The export door's options are structurally assignable to the projection's, so a JavaScript
    // host, or a caller sharing one options object between both doors, can state a manifest at a
    // door that reads its rows elsewhere. Both refuse it, naming the route that works, rather than
    // answering for a row set the door never resolved.
    const options: SubmissionExportOptions = { assignedRowKeys };
    const projectionRefusal = refusalOf(() =>
      projectSubmission(
        compiled,
        ROWS_INPUT,
        { report: snapshot.report, access: snapshot.access.snapshotAccess() },
        options,
      ),
    );
    // A session states its own committed identity, so a caller-supplied manifest is refused there
    // for the same reason: the door would otherwise ignore rows the session already holds.
    const session = createEngine(compiled, {
      input: ROWS_INPUT,
      identity: { f_rows: [...ASSIGNED_IDS] },
      ports: { idFactory: () => 'row-c' },
    });
    const sessionRefusal = refusalOf(() => session.exportSubmission(options));

    for (const refusal of [projectionRefusal, sessionRefusal]) {
      expect(refusal.code).toBe('ENGINE_ERROR');
      expect(refusal.message).toContain('exportSubmission');
    }
  });
});
