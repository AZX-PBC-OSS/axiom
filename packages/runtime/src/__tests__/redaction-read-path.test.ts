import { describe, expect, it, vi } from 'vitest';
import {
  canonicalHash,
  canonicalizeRestricted,
  describeFormState,
  evaluate,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

/**
 * A `redacted` entry on the read path, `[ACCESS-3.1.2`, `[ACCESS-7.1.6]`.
 *
 * The record holds the value; the server withheld it from this device. Every question the
 * engine asks therefore answers "not decided on this tier" — a value read is `DEFERRED`, a
 * presence question confirms neither state, a lookup whose key would quote it never resolves,
 * and a requirement on it is `undetermined` rather than satisfied or missing. None of those may
 * become `absent`, because that would let a rule conclude "nothing was recorded" from an access
 * decision (`[ACCESS-3.1.1]`).
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const str = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

const MARKER = 'MARKER-REDACTED-7a3f';

const FIELDS: readonly CompiledField[] = [
  { fieldId: 'f_redacted', primitive: 'string', control: 'text' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  { fieldId: 'f_out', primitive: 'string', control: 'text' },
];

function schema(
  rules: readonly CompiledRule[] = [],
  fields: readonly CompiledField[] = FIELDS,
): CompiledSchema {
  return { schemaId: 'redaction_read_path', schemaVersion: 1, exprVersion: 1, fields, rules };
}

function validate(
  expr: ExprNode,
  fieldId = 'f_note',
  params?: Record<string, ExprNode>,
): CompiledRule {
  return {
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.check',
    ...(params === undefined ? {} : { params }),
    expr,
  };
}

const INPUT = {
  values: { f_redacted: MARKER, f_note: 'x', f_out: 'y' },
  redacted: [{ fieldId: 'f_redacted' }],
} as const;

describe('a redacted value on the read path', () => {
  it('reads DEFERRED, not absent', () => {
    const report = evaluate(
      schema([
        validate({
          kind: 'compare',
          op: '==',
          args: [path('f_redacted'), str(MARKER)],
        }),
      ]),
      { ...INPUT, values: { ...INPUT.values } },
      {},
    );
    expect(report.rules[0]?.status).toBe('DEFERRED');
    expect(report.status).toBe('DEFERRED');
  });

  it('confirms neither presence nor absence, and does not call it empty', () => {
    for (const expr of [
      { kind: 'call' as const, op: 'present' as const, args: [path('f_redacted')] },
      { kind: 'call' as const, op: 'absent' as const, args: [path('f_redacted')] },
    ]) {
      const report = evaluate(
        schema([validate(expr)]),
        { ...INPUT, values: { ...INPUT.values } },
        {},
      );
      // The question answered `false`, and the answer is not an access refusal: `present` and
      // `absent` are boolean questions that never report a denied read (`[ACCESS-3.1.1]`).
      expect(report.rules[0]?.status).toBe('FAIL');
      expect(report.diagnostics).toEqual([]);
    }
    const empty = evaluate(
      schema([validate({ kind: 'call', op: 'empty', args: [path('f_redacted')] })]),
      { ...INPUT, values: { ...INPUT.values } },
      {},
    );
    expect(empty.rules[0]?.status).toBe('DEFERRED');
  });

  it('drops a message argument that reads it', () => {
    const report = evaluate(
      schema([validate(TRUE, 'f_note', { secret: path('f_redacted') })]),
      { ...INPUT, values: { ...INPUT.values } },
      {},
    );
    expect(report.rules[0]?.params).toBeUndefined();
    expect(canonicalizeRestricted(report)).not.toContain(MARKER);
  });

  it('never resolves a lookup whose key reads it', () => {
    const table: LookupTableDocument = {
      tableId: 't_rates',
      tableVersion: 1,
      binding: 'data',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2027-01-01',
      columns: [
        { columnId: 'key', role: 'key', primitive: 'string' },
        { columnId: 'out', role: 'output', primitive: 'string' },
      ],
      rows: [{ rowId: 'r1', key: [MARKER], output: { out: 'HIT' } }],
    };
    const compiled: CompiledSchema = {
      ...schema([
        validate(
          {
            kind: 'call',
            op: 'lookup',
            args: [path('t_rates'), { kind: 'list', items: [path('f_redacted')] }],
          },
          'f_out',
        ),
      ]),
      datasets: [{ tableId: 't_rates', tableVersion: 1, sha256: canonicalHash(table) }],
    };

    // The store is the boundary the call would reach, so a spy on it is the evidence that the
    // key never became a query: no resolution is recorded, and no stale-table diagnostic is
    // raised for a call that was never made.
    const store = new MemoryLookupStore([table]);
    const resolve = vi.spyOn(store, 'resolve');
    const report = evaluate(compiled, { ...INPUT, values: { ...INPUT.values } }, { lookup: store });
    expect(report.rules[0]?.status).toBe('DEFERRED');
    expect(report.lookups).toEqual([]);
    expect(report.diagnostics).toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('defers a requirement on it to the server and submits with a handoff', () => {
    const compiled = schema([
      {
        ruleId: 'r_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_redacted',
        evaluateOn: 'client',
        expr: TRUE,
      },
    ]);
    const form = describeFormState(compiled, { ...INPUT, values: { ...INPUT.values } }, {});
    const field = form.fields.find((entry) => entry.fieldId === 'f_redacted');
    expect(field?.missingRequired).toBe('deferred');
    expect(field?.value).toEqual({ kind: 'withheld', reason: 'redacted' });
    // A redacted value belongs to the server, so the requirement is its check: no open question
    // for the respondent, and the verdict is a submission with a stated handoff.
    expect(form.undeterminedChecks).toEqual([]);
    expect(form.hasDeferredChecks).toBe(true);
    expect(form.verdict).toBe('SUBMIT');

    const verdict = submissionVerdict(
      compiled,
      { ...INPUT, values: { ...INPUT.values } },
      {},
      {},
      { kind: 'trusted-host', reason: 'a stored record the test constructed' },
    );
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    expect(verdict.deferred).toBe(true);
    expect(canonicalizeRestricted(verdict)).not.toContain(MARKER);

    // The same record without the redaction is submittable, so the refusal is the redaction's.
    const readable = submissionVerdict(compiled, { values: { ...INPUT.values } });
    expect(readable.outcome).toBe('SUBMIT');
  });

  it('defers a whole-container array read when a row-scoped natural key is redacted and never discloses the key', () => {
    const secretKey = 'SECRET-WHOLE-READ-KEY-9e1';
    const arraySchema: CompiledSchema = {
      schemaId: 'row_redacted_natural_key_whole_read',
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
          ruleId: 'r_count',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.count',
          expr: {
            kind: 'compare',
            op: '>',
            args: [
              { kind: 'call', op: 'len', args: [path('f_rows')] },
              { kind: 'literal', domain: 'integer', value: 0 },
            ],
          },
        },
      ],
    };
    const report = evaluate(
      arraySchema,
      {
        values: {
          f_rows: [
            { f_key: secretKey, f_qty: 1 },
            { f_key: 'visible', f_qty: 2 },
          ],
        },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
        redacted: [{ fieldId: 'f_key', rowKey: secretKey }],
      },
      { tier: 'client' },
    );
    expect(report.rules[0]?.status).toBe('DEFERRED');
    expect(JSON.stringify(report)).not.toContain(secretKey);
  });
});
