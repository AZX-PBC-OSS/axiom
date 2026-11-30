import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluateSubmission,
  exportSubmission,
  readArtifact,
  signatureBinding,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  CompiledSuggestionOperation,
  SubmissionTrust,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';

/**
 * The authority the untrusted-submission door enforces.
 *
 * `evaluateSubmission` used to validate the *shape* of a body and nothing else: a body could
 * carry a value for a `read_only` field, a self-consistent `signature_ref`, or name a table the
 * artifact never pinned, and the door answered a sealed report. These cases pin the three
 * refusals — one per finding — and the stance a caller must state to get them.
 *
 * Each probe is written the way a server would call the door, through the package entry points,
 * so the answer is the runtime's own rather than a local re-implementation.
 */

// ---------------------------------------------------------------------------------------
// S1 — a body value for a field the host's access calls `read_only`.
// ---------------------------------------------------------------------------------------

const S1_SCHEMA: CompiledSchema = {
  schemaId: 's_security_write_authority',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_server', primitive: 'integer' },
    { fieldId: 'f_other', primitive: 'string' },
  ],
  rules: [
    {
      ruleId: 'r_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_server',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'security.write_authority',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_server' },
          { kind: 'literal', domain: 'integer', value: 1 },
        ],
      },
    },
  ],
};

/** The host's answer: the server owns `f_server`, the client may write `f_other`. */
const S1_ACCESS = [
  { fieldId: 'f_server', access: 'read_only' },
  { fieldId: 'f_other', access: 'read_write' },
] as const;

/** The body the probe posts: a forged `read_only` value beside a legal one. */
const S1_BODY = { values: { f_server: 1, f_other: 'x' } };

describe('S1 — write authority at the submission door', () => {
  it('refuses a body value for a `read_only` binding, naming the field and the access', () => {
    // The probe from the review: the rule reads the client's `f_server` and flips the verdict.
    const outcome = evaluateSubmission(
      S1_SCHEMA,
      S1_BODY,
      {},
      {},
      { kind: 'access', entries: S1_ACCESS },
    );

    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    // The refusal is the vocabulary `checkWrite` already states, not a second one.
    expect(outcome.refusal.code).toBe('ACCESS_DENIED');
    expect(outcome.refusal.path).toBe('$.values.f_server');
    expect(outcome.refusal.detail).toContain('f_server');
    expect(outcome.refusal.detail).toContain('read_only');
    // The structured cause names the binding and the access for a host that logs it.
    expect(outcome.refusal.cause).toMatchObject({
      kind: 'write',
      access: 'read_only',
      write: { outcome: 'refused', code: 'ACCESS_DENIED', origin: 'user', fieldId: 'f_server' },
    });
  });

  it('refuses a row member the access withholds at the row it names', () => {
    const schema: CompiledSchema = {
      schemaId: 's_security_write_row',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string' },
            { fieldId: 'f_score', primitive: 'integer' },
          ],
        },
      ],
      rules: [],
    };
    const outcome = evaluateSubmission(
      schema,
      { values: { f_rows: [{ f_key: 'r_1', f_score: 5 }] } },
      {},
      {},
      {
        kind: 'access',
        entries: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_key', access: 'read_write' },
          { fieldId: 'f_score', rowKey: 'r_1', access: 'read_only' },
        ],
      },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('ACCESS_DENIED');
    expect(outcome.refusal.path).toBe('$.values.f_rows[0].f_score');
    expect(outcome.refusal.cause).toMatchObject({
      kind: 'write',
      access: 'read_only',
      write: { fieldId: 'f_score', rowKey: 'r_1' },
    });
  });

  it('refuses a writable field whose `enabled` rule fails, with the predicate’s own code', () => {
    const schema: CompiledSchema = {
      schemaId: 's_security_write_disabled',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_qty', primitive: 'integer' }],
      rules: [
        {
          ruleId: 'r_enabled',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_qty',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    };
    const outcome = evaluateSubmission(
      schema,
      { values: { f_qty: 1 } },
      {},
      {},
      { kind: 'access', entries: [{ fieldId: 'f_qty', access: 'read_write' }] },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('DISABLED');
    expect(outcome.refusal.cause).toMatchObject({
      kind: 'write',
      enabled: false,
      write: { code: 'DISABLED' },
    });
  });

  it('accepts the body when the caller states it authorised it elsewhere', () => {
    const outcome = evaluateSubmission(
      S1_SCHEMA,
      S1_BODY,
      {},
      {},
      {
        kind: 'trusted-host',
        reason: 'the handler authorised the principal and the field set before calling',
      },
    );
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.trust).toBe('trusted-host');
  });

  it('accepts the same body when the access grants the write', () => {
    const outcome = evaluateSubmission(
      S1_SCHEMA,
      S1_BODY,
      {},
      {},
      {
        kind: 'access',
        entries: [
          { fieldId: 'f_server', access: 'read_write' },
          { fieldId: 'f_other', access: 'read_write' },
        ],
      },
    );
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    // The value travelled because the host's access permitted it, not because the door skipped.
    expect(exportSubmission(S1_SCHEMA, outcome.input, outcome.env)).toEqual(S1_BODY.values);
    expect(outcome.trust).toBe('access');
  });
});

// ---------------------------------------------------------------------------------------
// S2 — a client-supplied `signature_ref`.
// ---------------------------------------------------------------------------------------

const CORPUS = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  'spec',
  'corpus',
  'business-process',
  'home-inspection',
);

function readCorpus(file: string): unknown {
  return JSON.parse(readFileSync(path.join(CORPUS, file), 'utf8'));
}

function admittedArtifact(file: string): CompiledSchema {
  const admission = readArtifact(readCorpus(file));
  if (!admission.ok) throw new Error(JSON.stringify(admission.refusal));
  return admission.artifact;
}

const HOME_INSPECTION = admittedArtifact('artifact.json');
const HOME_VECTOR = readCorpus('vector.json') as {
  readonly input: { readonly values: Readonly<Record<string, WireValue>> };
};

/** The home-inspection record with a *self-consistent* signature the client computed itself. */
function forgedHomeInspection(): { readonly values: Readonly<Record<string, WireValue>> } {
  const values = structuredClone(HOME_VECTOR.input.values) as Record<string, WireValue>;
  const signature = values['f_signature'];
  if (signature === undefined || typeof signature !== 'object' || Array.isArray(signature)) {
    throw new Error('the home-inspection fixture carries no signature blob');
  }
  // The digest is public and deterministic, so a client can compute it over any values it chooses.
  const dataHash = signatureBinding(
    [
      { target: { fieldId: 'f_meter_reading' }, value: values['f_meter_reading'] as WireValue },
      { target: { fieldId: 'f_reading' }, value: values['f_reading'] as WireValue },
    ],
    HOME_INSPECTION.schemaVersion,
  );
  const blob: Record<string, WireValue> = JSON.parse(JSON.stringify(signature));
  blob['dataHash'] = dataHash;
  values['f_signature'] = blob;
  return { values };
}

describe('S2 — a signature the body carries', () => {
  it('refuses a self-consistent forged signature with no stated capture', () => {
    // The probe from the review: the forged blob verifies against the record it covers, so only
    // the capture path can say who produced it. The door has not been told, so it refuses.
    const outcome = evaluateSubmission(HOME_INSPECTION, forgedHomeInspection(), { tier: 'server' });

    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('ACCESS_DENIED');
    expect(outcome.refusal.path).toBe('$.values.f_signature');
    expect(outcome.refusal.detail).toContain('f_signature');
    expect(outcome.refusal.cause).toMatchObject({
      kind: 'signature',
      fieldId: 'f_signature',
      refusal: { kind: 'not-captured' },
    });
  });

  it('accepts the signature the host captured over the same record', () => {
    const body = forgedHomeInspection();
    const signature = body.values['f_signature'] as Record<string, WireValue>;
    const captured: SubmissionTrust = {
      kind: 'verified',
      signatures: [
        {
          ref: { fieldId: 'f_signature' },
          signature: {
            coveredTargets: [{ fieldId: 'f_meter_reading' }, { fieldId: 'f_reading' }],
            schemaVersion: HOME_INSPECTION.schemaVersion,
            dataHash: signature['dataHash'] as string,
          },
        },
      ],
    };
    const outcome = evaluateSubmission(HOME_INSPECTION, body, { tier: 'server' }, {}, captured);
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.trust).toBe('verified');
    expect(outcome.input.values['f_signature']).toMatchObject({ id: 'sig_1' });
  });

  it('refuses a captured signature that is not the one the body carries', () => {
    const outcome = evaluateSubmission(
      HOME_INSPECTION,
      forgedHomeInspection(),
      { tier: 'server' },
      {},
      {
        kind: 'verified',
        signatures: [
          {
            ref: { fieldId: 'f_signature' },
            signature: {
              coveredTargets: [{ fieldId: 'f_meter_reading' }, { fieldId: 'f_reading' }],
              schemaVersion: HOME_INSPECTION.schemaVersion,
              dataHash: 'c'.repeat(64),
            },
          },
        ],
      },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.cause).toMatchObject({
      kind: 'signature',
      refusal: { kind: 'capture-mismatch' },
    });
  });

  it('refuses a signature whose covered values changed after capture', () => {
    const body = forgedHomeInspection();
    const signature = body.values['f_signature'] as Record<string, WireValue>;
    const capturedDataHash = signature['dataHash'] as string;
    // The values move after the signature was captured: the capture still names the old digest,
    // so a body that rewrites both the values and the blob is not the captured signature.
    const changed = {
      values: { ...body.values, f_meter_reading: 1, f_signature: signature },
    };
    const outcome = evaluateSubmission(
      HOME_INSPECTION,
      changed,
      { tier: 'server' },
      {},
      {
        kind: 'verified',
        signatures: [
          {
            ref: { fieldId: 'f_signature' },
            signature: {
              coveredTargets: [{ fieldId: 'f_meter_reading' }, { fieldId: 'f_reading' }],
              schemaVersion: HOME_INSPECTION.schemaVersion,
              dataHash: capturedDataHash,
            },
          },
        ],
      },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('ENGINE_ERROR');
    expect(outcome.refusal.cause).toMatchObject({
      kind: 'signature',
      refusal: { kind: 'verification' },
      verification: { kind: 'tampered' },
    });
  });
});

// ---------------------------------------------------------------------------------------
// S5 — a table the artifact never declared.
// ---------------------------------------------------------------------------------------

/** A table the host's port holds and the artifact never pins. */
const SECRET_TABLE = {
  tableId: 't_secret',
  tableVersion: 1,
  binding: 'behavior' as const,
  kind: 'set' as const,
  values: ['alpha'],
};

const S5_SCHEMA: CompiledSchema = {
  schemaId: 's_security_dataset_scope',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_code', primitive: 'string' }],
  rules: [
    {
      ruleId: 'r_secret',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_code',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'security.dataset_scope',
      expr: {
        kind: 'call',
        op: 'in_set',
        args: [
          { kind: 'path', path: 't_secret' },
          { kind: 'path', path: 'f_code' },
        ],
      },
    },
  ],
};

describe('S5 — the artifact’s declared datasets are the allow-list', () => {
  it('refuses a rule that reads a table the artifact does not declare', () => {
    // The probe from the review: no `datasets` member, a store that holds the table, and the
    // rule used to resolve it and record provenance after the read had already happened.
    const outcome = evaluateSubmission(
      S5_SCHEMA,
      { values: { f_code: 'alpha' } },
      {},
      { lookup: new MemoryLookupStore([SECRET_TABLE]) },
    );

    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('TABLE_NOT_DECLARED');
    expect(outcome.refusal.detail).toContain('t_secret');
    expect(outcome.refusal.detail).toContain('r_secret');
    expect(outcome.refusal.cause).toEqual({
      kind: 'dataset',
      tableId: 't_secret',
      expression: 'r_secret',
    });
  });

  it('resolves a table the artifact declares', () => {
    const store = new MemoryLookupStore([SECRET_TABLE]);
    const declared: CompiledSchema = {
      ...S5_SCHEMA,
      datasets: [
        {
          tableId: 't_secret',
          tableVersion: 1,
          sha256: store.tableDigest('t_secret', 1) ?? '0'.repeat(64),
        },
      ],
    };
    const outcome = evaluateSubmission(
      declared,
      { values: { f_code: 'alpha' } },
      {},
      { lookup: store },
    );
    // The declaration is the allow-list: a declared table resolves through the same pinned port
    // the evaluation always used, and the probe asserts the door no longer refuses the *name*.
    expect(outcome.outcome).toBe('evaluated');
  });
});

// ---------------------------------------------------------------------------------------
// The stance is a parameter, and an unstated stance is visible.
// ---------------------------------------------------------------------------------------

describe('the trust stance is never a silent default', () => {
  it('reports `unstated` on the success arm of a body it did not authorise', () => {
    // `withheld-data`-style calls state host facts but no stance. The door still evaluates the
    // record — it refuses the two body members a client cannot originate, above — and it says in
    // the answer that it was not told what it may trust, so a host that logs the report records
    // the stance beside it.
    const outcome = evaluateSubmission(S1_SCHEMA, { values: { f_server: 1, f_other: 'x' } });
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.trust).toBe('unstated');
  });

  it('refuses a malformed stance at its own path instead of guessing', () => {
    const outcome = evaluateSubmission(S1_SCHEMA, { values: { f_server: 1 } }, {}, {}, {
      kind: 'access',
      entries: [{ fieldId: 'f_server', access: 'admin' }],
    } as never);
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('ENGINE_ERROR');
    expect(outcome.refusal.path).toBe('trust.entries[0]');
  });
});

// ---------------------------------------------------------------------------------------
// S1 (stateless door) — the same forged access answer through `submissionVerdict`.
// ---------------------------------------------------------------------------------------

describe('S1b — the stateless verdict door takes the same stance as the accept door', () => {
  /** The forged body the review posted: a privileged value plus the access answer that admits it. */
  const FORGED: unknown = {
    values: { f_server: 999 },
    access: [{ fieldId: 'f_server', access: 'read_write' }],
  };

  it('refuses a body-supplied access answer instead of honouring it', () => {
    const verdict = submissionVerdict(S1_SCHEMA, FORGED);
    expect(verdict.outcome).toBe('REFUSED');
    if (verdict.outcome !== 'REFUSED') return;
    expect(verdict.refusal).toMatchObject({ code: 'ENGINE_ERROR', path: '$.access' });
    expect(verdict.refusal.detail).toContain('host');
  });

  it('answers the accept door the same way for the same body', () => {
    // Two doors, one rule: the refusal is the same vocabulary and the same member path.
    const outcome = evaluateSubmission(S1_SCHEMA, FORGED);
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal).toMatchObject({ code: 'ENGINE_ERROR', path: '$.access' });
  });

  it('admits a constructed document only when the caller says it authored it', () => {
    const verdict = submissionVerdict(
      S1_SCHEMA,
      { values: { f_server: 1, f_other: 'x' }, access: S1_ACCESS },
      {},
      {},
      { kind: 'trusted-host', reason: 'a stored record the caller built, not a request body' },
    );
    expect(verdict.outcome).toBe('SUBMIT');
  });

  it('refuses a forged read_only value under a stated access answer', () => {
    const verdict = submissionVerdict(
      S1_SCHEMA,
      { values: { f_server: 999, f_other: 'x' } },
      {},
      {},
      { kind: 'access', entries: S1_ACCESS },
    );
    expect(verdict.outcome).toBe('REFUSED');
    if (verdict.outcome !== 'REFUSED') return;
    expect(verdict.refusal).toMatchObject({ code: 'ACCESS_DENIED', path: '$.values.f_server' });
  });
});

// ---------------------------------------------------------------------------------------
// S2b — the documented client payload is accepted by the door that enforces.
// ---------------------------------------------------------------------------------------

/** The review's fixture: a server-owned total beside a note the principal may write. */
const TOTAL_SCHEMA: CompiledSchema = {
  schemaId: 's_security_documented_body',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_total', primitive: 'integer' },
    { fieldId: 'f_note', primitive: 'string' },
  ],
  rules: [
    {
      ruleId: 'r_total_is_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_total',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'security.documented_body',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_total' },
          { kind: 'literal', domain: 'integer', value: 42 },
        ],
      },
    },
  ],
};

const TOTAL_ACCESS = [
  { fieldId: 'f_total', access: 'read_only' },
  { fieldId: 'f_note', access: 'read_write' },
] as const;

const TOTAL_TRUST = { kind: 'access', entries: TOTAL_ACCESS } as const;

describe('S2b — the writable body is the one the accept door admits', () => {
  it('exports exactly the values the principal may write', () => {
    const body = exportSubmission(
      TOTAL_SCHEMA,
      { values: { f_total: 42, f_note: 'a' }, access: TOTAL_ACCESS },
      {},
      { writableOnly: true },
    );
    // `f_total` is the server's record, not the client's claim: the client guide's old body
    // echoed it and the secure door refused every such submission.
    expect(body).toEqual({ f_note: 'a' });
  });

  it('accepts that body with the server’s held total, and stores both', () => {
    // The probe from the chapter: `{"f_total":42,"f_note":"a"}` used to answer ACCESS_DENIED at
    // `$.values.f_total`; the documented body plus `heldValues` is accepted.
    const body = { values: { f_note: 'a' } };
    const authority = { heldValues: { f_total: 42 } };
    const outcome = evaluateSubmission(TOTAL_SCHEMA, body, {}, authority, TOTAL_TRUST);
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.report.status).toBe('PASS');
    expect(outcome.input.values).toEqual({ f_total: 42, f_note: 'a' });
    expect(exportSubmission(TOTAL_SCHEMA, outcome.input, outcome.env)).toEqual({
      f_total: 42,
      f_note: 'a',
    });
  });

  it('still refuses the old full projection, naming the binding and the access', () => {
    const full = exportSubmission(TOTAL_SCHEMA, {
      values: { f_total: 42, f_note: 'a' },
      access: TOTAL_ACCESS,
    });
    const outcome = evaluateSubmission(TOTAL_SCHEMA, { values: full }, {}, {}, TOTAL_TRUST);
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal).toMatchObject({ code: 'ACCESS_DENIED', path: '$.values.f_total' });
    expect(outcome.refusal.detail).toContain('f_total');
    expect(outcome.refusal.detail).toContain('read_only');
  });

  it('reads the server’s value for a binding the body may not state', () => {
    // The rule binds the server's total, not whatever the body omitted or invented.
    const accepted = evaluateSubmission(
      TOTAL_SCHEMA,
      { values: { f_note: 'a' } },
      {},
      { heldValues: { f_total: 42 } },
      TOTAL_TRUST,
    );
    expect(accepted.outcome).toBe('evaluated');
    if (accepted.outcome === 'refused') return;
    expect(accepted.report.rules[0]?.status).toBe('PASS');

    const heldWrong = evaluateSubmission(
      TOTAL_SCHEMA,
      { values: { f_note: 'a' } },
      {},
      { heldValues: { f_total: 7 } },
      TOTAL_TRUST,
    );
    expect(heldWrong.outcome).toBe('evaluated');
    if (heldWrong.outcome === 'refused') return;
    expect(heldWrong.report.rules[0]?.status).toBe('FAIL');
    expect(heldWrong.report.status).toBe('FAIL');
  });

  it('refuses a forged non-writable value before the rule can read it', () => {
    const forged = evaluateSubmission(
      TOTAL_SCHEMA,
      { values: { f_total: 999, f_note: 'a' } },
      {},
      { heldValues: { f_total: 42 } },
      TOTAL_TRUST,
    );
    expect(forged.outcome).toBe('refused');
    if (forged.outcome === 'evaluated') return;
    expect(forged.refusal).toMatchObject({ code: 'ACCESS_DENIED', path: '$.values.f_total' });
  });

  it('gives the verdict door the same answer for the documented body', () => {
    const verdict = submissionVerdict(
      TOTAL_SCHEMA,
      { values: { f_note: 'a' } },
      {},
      { heldValues: { f_total: 42 } },
      TOTAL_TRUST,
    );
    expect(verdict.outcome).toBe('SUBMIT');
  });
});

// ---------------------------------------------------------------------------------------
// S4b — every rule slot reaches the dataset allow-list, not only `expr`.
// ---------------------------------------------------------------------------------------

/** A gate item that reads a table the artifact never declares. */
const GATE_TABLE_SCHEMA: CompiledSchema = {
  schemaId: 's_security_gate_dataset',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_code', primitive: 'string' }],
  rules: [
    {
      ruleId: 'r_gate_table',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'security.gate_dataset',
      expr: { kind: 'literal', domain: 'boolean', value: true },
      gate: {
        hard: false,
        items: [
          {
            itemId: 'g_table',
            messageKey: 'security.gate_dataset.item',
            expr: {
              kind: 'call',
              op: 'in_set',
              args: [
                { kind: 'path', path: 't_secret' },
                { kind: 'path', path: 'f_code' },
              ],
            },
          },
        ],
      },
    },
  ],
};

/** A validate rule whose only table read is inside one alternative operation. */
function suggestionTableSchema(operation: CompiledSuggestionOperation): CompiledSchema {
  return {
    ...S5_SCHEMA,
    schemaId: 's_security_suggestion_dataset',
    fields: [
      ...(S5_SCHEMA.fields ?? []),
      { fieldId: 'f_allowed', primitive: 'boolean' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string' },
          { fieldId: 'f_row_allowed', primitive: 'boolean' },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_secret_suggestion',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'security.dataset_scope.suggestion',
        expr: { kind: 'literal', domain: 'boolean', value: true },
        suggests: [{ labelKey: 'security.dataset_scope.suggestion', operations: [operation] }],
      },
    ],
  };
}

describe('S4b — a gate item and a screen reason reach the same allow-list', () => {
  it('refuses a gate item reading a table the artifact does not declare', () => {
    const outcome = evaluateSubmission(
      GATE_TABLE_SCHEMA,
      { values: { f_code: 'alpha' } },
      {},
      { lookup: new MemoryLookupStore([SECRET_TABLE]) },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('TABLE_NOT_DECLARED');
    expect(outcome.refusal.cause).toEqual({
      kind: 'dataset',
      tableId: 't_secret',
      expression: 'r_gate_table',
    });
    // The path names the slot the walk reached, not the rule's own `expr`.
    expect(outcome.refusal.path).toBe('$.rules.r_gate_table.gate.items[0].expr');
  });

  it.each<{
    readonly name: string;
    readonly operation: CompiledSuggestionOperation;
    readonly path: string;
  }>([
    {
      name: 'a value operation',
      operation: {
        kind: 'value',
        ref: { fieldId: 'f_allowed' },
        value: {
          kind: 'call',
          op: 'in_set',
          args: [
            { kind: 'path', path: 't_secret' },
            { kind: 'path', path: 'f_code' },
          ],
        },
      },
      path: '$.rules.r_secret_suggestion.suggests[0].operations[0].value',
    },
    {
      name: 'an append row template',
      operation: {
        kind: 'append',
        fieldId: 'f_rows',
        row: {
          f_row_key: { kind: 'literal', domain: 'string', value: 'r1' },
          f_row_allowed: {
            kind: 'call',
            op: 'in_set',
            args: [
              { kind: 'path', path: 't_secret' },
              { kind: 'path', path: 'f_code' },
            ],
          },
        },
      },
      path: '$.rules.r_secret_suggestion.suggests[0].operations[0].row.f_row_allowed',
    },
  ])('refuses $name reading a table the artifact does not declare', ({ operation, path }) => {
    const outcome = evaluateSubmission(
      suggestionTableSchema(operation),
      { values: { f_code: 'alpha' } },
      {},
      { lookup: new MemoryLookupStore([SECRET_TABLE]) },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('TABLE_NOT_DECLARED');
    expect(outcome.refusal.path).toBe(path);
    expect(outcome.refusal.cause).toEqual({
      kind: 'dataset',
      tableId: 't_secret',
      expression: 'r_secret_suggestion',
    });
  });

  it('refuses an array’s `rowsFrom` count reading a table the artifact does not declare', () => {
    const rowsFromSchema: CompiledSchema = {
      ...S5_SCHEMA,
      schemaId: 's_security_rowsfrom_dataset',
      fields: [
        { fieldId: 'f_code', primitive: 'string' },
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [{ fieldId: 'f_row_key', primitive: 'string' }],
          // The count is one row when the code is in the host's set, and the set is a table the
          // artifact never declared.
          rowsFrom: {
            kind: 'if',
            args: [
              {
                kind: 'call',
                op: 'in_set',
                args: [
                  { kind: 'path', path: 't_secret' },
                  { kind: 'path', path: 'f_code' },
                ],
              },
              { kind: 'literal', domain: 'integer', value: 1 },
              { kind: 'literal', domain: 'integer', value: 0 },
            ],
          },
        },
      ],
      rules: [],
    };
    const outcome = evaluateSubmission(
      rowsFromSchema,
      { values: { f_code: 'alpha' } },
      {},
      { lookup: new MemoryLookupStore([SECRET_TABLE]) },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('TABLE_NOT_DECLARED');
    expect(outcome.refusal.path).toBe('$.fields.f_rows.rowsFrom');
    expect(outcome.refusal.cause).toEqual({
      kind: 'dataset',
      tableId: 't_secret',
      expression: 'f_rows',
    });
  });

  it('refuses a declared option’s condition reading a table the artifact does not declare', () => {
    // A field's own expressions are reads the artifact performs: the condition decides what a
    // control may offer, so a table it names is as reachable as one a rule names.
    const fieldLevel: CompiledSchema = {
      ...S5_SCHEMA,
      schemaId: 's_security_option_dataset',
      fields: [
        {
          fieldId: 'f_code',
          primitive: 'string',
          control: 'select',
          options: [
            { code: 'alpha', labelKey: 'security.dataset_scope' },
            {
              code: 'beta',
              labelKey: 'security.dataset_scope',
              availableWhen: {
                kind: 'call',
                op: 'in_set',
                args: [
                  { kind: 'path', path: 't_secret' },
                  { kind: 'path', path: 'f_code' },
                ],
              },
            },
          ],
        },
      ],
      rules: [],
    };
    const outcome = evaluateSubmission(
      fieldLevel,
      { values: { f_code: 'alpha' } },
      {},
      { lookup: new MemoryLookupStore([SECRET_TABLE]) },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('TABLE_NOT_DECLARED');
    expect(outcome.refusal.path).toBe('$.fields.f_code.options[1].availableWhen');
    expect(outcome.refusal.cause).toEqual({
      kind: 'dataset',
      tableId: 't_secret',
      expression: 'f_code',
    });
  });

  it('refuses a screen reason reading a table the artifact does not declare', () => {
    const screen: CompiledSchema = {
      ...GATE_TABLE_SCHEMA,
      schemaId: 's_security_screen_dataset',
      rules: [
        {
          ruleId: 'r_screen_table',
          kind: 'screen',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'security.screen_dataset',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          referWhen: { kind: 'literal', domain: 'boolean', value: false },
          reasons: [
            {
              code: 'SECURITY_REASON',
              messageKey: 'security.screen_dataset.reason',
              when: {
                kind: 'call',
                op: 'in_set',
                args: [
                  { kind: 'path', path: 't_secret' },
                  { kind: 'path', path: 'f_code' },
                ],
              },
            },
          ],
        },
      ],
    };
    const outcome = evaluateSubmission(
      screen,
      { values: { f_code: 'alpha' } },
      {},
      { lookup: new MemoryLookupStore([SECRET_TABLE]) },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('TABLE_NOT_DECLARED');
    expect(outcome.refusal.path).toBe('$.rules.r_screen_table.reasons[0].when');
  });
});

// ---------------------------------------------------------------------------------------
// S5b — an assigned row's write lock is enforced when the host supplies the manifest.
// ---------------------------------------------------------------------------------------

const ASSIGNED_SCHEMA: CompiledSchema = {
  schemaId: 's_security_assigned_rows',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_score', primitive: 'integer' }],
    },
  ],
  rules: [],
};

describe('S5b — per-row write authority on an assigned-key array', () => {
  const body = { values: { f_rows: [{ f_score: 99 }] } };
  const trust: SubmissionTrust = {
    kind: 'access',
    entries: [
      { fieldId: 'f_rows', access: 'read_write' },
      // The review's shape: a field-wide grant plus a row-level lock. Without the manifest the
      // door cannot address the row, so the field-wide answer governs it — the documented limit.
      { fieldId: 'f_score', access: 'read_write' },
      { fieldId: 'f_score', rowKey: 'r_1', access: 'read_only' },
    ],
  };
  const identity = new Map([['f_rows', ['r_1']]]);

  it('refuses a write to the locked row when the manifest addresses it', () => {
    const outcome = evaluateSubmission(ASSIGNED_SCHEMA, body, {}, {}, trust, { identity });
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal).toMatchObject({
      code: 'ACCESS_DENIED',
      path: '$.values.f_rows[0].f_score',
    });
    expect(outcome.refusal.cause).toMatchObject({
      kind: 'write',
      access: 'read_only',
      write: { fieldId: 'f_score', rowKey: 'r_1' },
    });
  });

  it('states the documented limit when no manifest names the row', () => {
    // Without the host's identity the door cannot address the row; the field-wide answer governs
    // it. The door is not guessing: it was not told which row this is.
    const outcome = evaluateSubmission(ASSIGNED_SCHEMA, body, {}, {}, trust);
    expect(outcome.outcome).toBe('evaluated');
  });
});

// ---------------------------------------------------------------------------------------
// S6b — every host-supplied reference names a declaration.
// ---------------------------------------------------------------------------------------

const TYPO_SCHEMA: CompiledSchema = {
  schemaId: 's_security_typo_refs',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_account', primitive: 'string' }],
  rules: [],
};

describe('S6b — a host-supplied reference is validated against the declarations', () => {
  it('refuses a redacted ref that names no declaration', () => {
    const outcome = evaluateSubmission(
      TYPO_SCHEMA,
      { values: { f_account: 'x' } },
      {},
      { redacted: [{ fieldId: 'f_acount' }] },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal).toMatchObject({
      code: 'ENGINE_ERROR',
      path: 'authority.redacted[0].fieldId',
    });
    expect(outcome.refusal.detail).toContain('f_acount');
  });

  it('refuses a session write that names no declaration', () => {
    const outcome = evaluateSubmission(
      TYPO_SCHEMA,
      { values: {} },
      {},
      { sessionWrites: [{ fieldId: 'f_acount' }] },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.path).toBe('authority.sessionWrites[0].fieldId');
  });

  it('refuses an access entry that names no declaration', () => {
    const outcome = evaluateSubmission(
      TYPO_SCHEMA,
      { values: {} },
      {},
      {},
      {
        kind: 'access',
        entries: [{ fieldId: 'f_acount', access: 'read_write' }],
      },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal).toMatchObject({
      code: 'ENGINE_ERROR',
      path: 'trust.entries[0].fieldId',
    });
  });

  it('refuses a held value that names no declaration at the authority path', () => {
    const outcome = evaluateSubmission(
      TYPO_SCHEMA,
      { values: {} },
      {},
      { heldValues: { f_acount: 'x' } },
      { kind: 'access', entries: [{ fieldId: 'f_account', access: 'read_only' }] },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.path).toBe('authority.heldValues.f_acount');
  });
});

// ---------------------------------------------------------------------------------------
// S7b — a write_only value is refused rather than silently dropped.
// ---------------------------------------------------------------------------------------

const SECRET_SCHEMA: CompiledSchema = {
  schemaId: 's_security_session_write',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_secret', primitive: 'string' }],
  rules: [],
};

describe('S7b — an unrecorded write_only value is a refusal, not a silent drop', () => {
  const trust: SubmissionTrust = {
    kind: 'access',
    entries: [{ fieldId: 'f_secret', access: 'write_only' }],
  };

  it('refuses a write_only value the session did not record', () => {
    const outcome = evaluateSubmission(
      SECRET_SCHEMA,
      { values: { f_secret: 'hunter2' } },
      {},
      {},
      trust,
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal).toMatchObject({
      code: 'WRITE_UNRECORDED',
      path: '$.values.f_secret',
      cause: { kind: 'session-write', access: 'write_only' },
    });
    expect(outcome.refusal.detail).not.toContain('hunter2');
  });

  it('accepts and stores the value when the host lists the session write', () => {
    const outcome = evaluateSubmission(
      SECRET_SCHEMA,
      { values: { f_secret: 'hunter2' } },
      {},
      { sessionWrites: [{ fieldId: 'f_secret' }] },
      trust,
    );
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(exportSubmission(SECRET_SCHEMA, outcome.input, outcome.env)).toEqual({
      f_secret: 'hunter2',
    });
  });
});

// ---------------------------------------------------------------------------------------
// The guides' contract: the two doors, the body, and `ok` versus the decision.
// ---------------------------------------------------------------------------------------

describe('the integration guides state the two-door contract', () => {
  const guides = path.resolve(import.meta.dirname, '..', '..', 'docs', 'integration');

  it('names evaluateSubmission beside submissionVerdict in the host guide', () => {
    const text = readFileSync(path.join(guides, 'host-a-form.md'), 'utf8').replace(/\s+/g, ' ');
    // The host guide must document both doors together, including the `trusted-host` distinction.
    expect(text).toMatch(/`submissionVerdict\([^`]*\)`[\s\S]{0,120}`evaluateSubmission`/);
    expect(text).toContain('trusted-host');
    expect(text).toContain('writableOnly');
    expect(text).toContain('heldValues');
  });

  it('branches the reference judge on the admission verdict, not only on ok', () => {
    const text = readFileSync(path.join(guides, 'backend-and-guards.md'), 'utf8');
    const snippet = [...text.matchAll(/```typescript\n([\s\S]*?)```/g)]
      .map((match) => match[1] ?? '')
      .find((block) => block.includes('function judge('));
    expect(snippet).toBeDefined();
    // `status` is the rules fold; a declared count or media constraint leaves it PASS. The
    // handler branches on the admission answer beside it.
    expect(snippet).toContain("readiness.verdict !== 'SUBMIT'");
    const prose = text.replace(/\s+/g, ' ');
    // One sentence states the rule a host can rely on.
    expect(prose).toContain(
      "`outcome === 'evaluated'` is the parse answer; the decision is `readiness.verdict`",
    );
    expect(prose).toContain(
      '`report.status` is the rules fold; `readiness` on the submission envelope is the admission answer',
    );
    expect(prose).toContain('heldValues');
    // The door is not idempotent, and a retried request is a second acceptance.
    expect(prose).toContain('The door is not idempotent');
  });
});
