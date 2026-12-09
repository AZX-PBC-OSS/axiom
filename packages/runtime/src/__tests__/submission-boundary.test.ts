import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  evaluateGate,
  evaluateSubmission,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  AccessOverlay,
  CompiledSchema,
  EvaluationEnvDocument,
  FieldRef,
  LookupPort,
  SubmissionAuthority,
} from '@azx-pbc/axiom-runtime';

/**
 * The untrusted-submission door.
 *
 * A backend hands `evaluateSubmission` the body it parsed and gets back either a sealed report
 * or one refusal carrying the runtime's code, path and detail. Every case here previously
 * produced a raw `TypeError`, a `PASS` for a value the wire cannot carry, or a throw from the
 * export that followed — so each one is a regression the door exists to prevent.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'submission_boundary_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
    { fieldId: 'f_amount', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
    {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_line_id' },
      fields: [
        { fieldId: 'f_line_id', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_qty',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'rule.qty',
      expr: {
        kind: 'compare',
        op: '>',
        args: [
          { kind: 'path', path: 'f_qty' },
          { kind: 'literal', domain: 'integer', value: 0 },
        ],
      },
    },
    {
      ruleId: 'r_server_qty',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'rule.qty',
      expr: {
        kind: 'compare',
        op: '>',
        args: [
          { kind: 'path', path: 'f_qty' },
          { kind: 'literal', domain: 'integer', value: 1000 },
        ],
      },
    },
  ],
};

function refusalOf(outcome: ReturnType<typeof evaluateSubmission>): {
  readonly code: string;
  readonly path: string;
  readonly detail: string;
} {
  if (outcome.outcome === 'evaluated') throw new Error('expected a refusal, got a report');
  return outcome.refusal;
}

/** A record whose one rule needs a host-hydrated context root, so the authority is observable. */
const CONTEXT_SCHEMA: CompiledSchema = {
  schemaId: 'submission_context_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  context: { roots: [{ path: 'approved', primitive: 'string', nullability: 'required' }] },
  fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
  rules: [
    {
      ruleId: 'r_approved',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'rule.approved',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'context.approved' },
          { kind: 'literal', domain: 'string', value: 'yes' },
        ],
      },
    },
  ],
};

const OVERLAY: AccessOverlay = {
  accessVersion: 3,
  defaultAccess: 'read_only',
  rules: [{ kind: 'exact', match: 'f_note', access: 'hidden' }],
};

/** The guide's `judge()` shape: body, environment and the host's typed authority. */
function judge(
  compiled: CompiledSchema,
  body: unknown,
  env: EvaluationEnvDocument,
  authority: SubmissionAuthority,
):
  | { readonly ok: true; readonly status: string; readonly verdict: string }
  | { readonly ok: false; readonly code: string; readonly path: string; readonly detail: string } {
  const outcome = evaluateSubmission(compiled, body, { ...env, tier: 'server' }, authority);
  if (outcome.outcome === 'refused') return { ok: false, ...outcome.refusal };
  const gate = evaluateGate(compiled, outcome.input, outcome.env);
  return {
    ok: true,
    status: outcome.report.status,
    verdict: gate.hasGate ? gate.outcome : 'no_gate',
  };
}

describe('the untrusted submission door', () => {
  it('refuses a null values member with code and path instead of throwing a TypeError', () => {
    const outcome = evaluateSubmission(SCHEMA, { values: null });
    const refusal = refusalOf(outcome);
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.values');
    expect(refusal.detail).toBe('values must be an object');
  });

  it('refuses a body that is not an object', () => {
    const refusal = refusalOf(evaluateSubmission(SCHEMA, 'not-an-object'));
    expect(refusal.path).toBe('$');
    expect(refusal.detail).toBe('a submission body must be an object');
  });

  it('refuses a value the declared primitive cannot carry, at the value path', () => {
    const refusal = refusalOf(evaluateSubmission(SCHEMA, { values: { f_qty: '3' } }));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.values.f_qty');
    expect(refusal.detail).toBe('integer value must be a safe integer');
  });

  it('refuses a member the artifact does not declare, rather than carrying it into the record', () => {
    const refusal = refusalOf(evaluateSubmission(SCHEMA, { values: { f_unknown: 'x' } }));
    expect(refusal.path).toBe('$.values.f_unknown');
    expect(refusal.detail).toContain('declares no field');
  });

  it('refuses an unparseable tier instead of evaluating the body as a client', () => {
    const refusal = refusalOf(
      evaluateSubmission(SCHEMA, { values: { f_qty: 5 } }, { tier: 'Server' }),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.tier');
    expect(refusal.detail).toBe('tier must be "server" or "client"');
  });

  it.each(['context', 'overlay', 'access', 'redacted', 'sessionWrites'] as const)(
    'refuses a body that states the %s member rather than reading it as an answer',
    (member) => {
      // Every one of these decides a question the record is judged by. A client that sent one
      // would be supplying both the record and the answer, so the body is closed to all five and
      // the refusal names the member instead of ignoring it.
      const refusal = refusalOf(evaluateSubmission(SCHEMA, { values: { f_qty: 5 }, [member]: {} }));
      expect(refusal.code).toBe('ENGINE_ERROR');
      expect(refusal.path).toBe(`$.${member}`);
      expect(refusal.detail).toBe(
        `\`${member}\` is the host's answer about this submission, never a member of its body`,
      );
    },
  );

  it('decides the record from the context the authority supplies, not from a body', () => {
    // The unhydrated required root leaves the rule undecided: every rule that read it is UNKNOWN,
    // and a block-severity one takes the report's status with it.
    const undecided = evaluateSubmission(CONTEXT_SCHEMA, { values: { f_qty: 5 } });
    if (undecided.outcome === 'refused') throw new Error(JSON.stringify(undecided.refusal));
    expect(undecided.report.rules[0]?.status).toBe('UNKNOWN');
    expect(undecided.report.status).toBe('UNKNOWN');

    // The same record with the host's answer decides the rule. The body cannot carry the answer,
    // so this is the only channel that can move the verdict.
    const decided = evaluateSubmission(
      CONTEXT_SCHEMA,
      { values: { f_qty: 5 } },
      {},
      { context: { approved: 'yes' } },
    );
    if (decided.outcome === 'refused') throw new Error(JSON.stringify(decided.refusal));
    expect(decided.report.rules[0]?.status).toBe('PASS');
    expect(decided.report.status).toBe('PASS');
  });

  it('refuses an authority that supplies an overlay and a flattened projection together', () => {
    // TypeScript cannot build the pair: `SubmissionAuthority` is an `AccessSource` union. The
    // directive is the type-level pin; the object is still built at run time, so the reader's
    // JavaScript refusal is exercised below.
    const both = { overlay: OVERLAY, access: [] };
    // @ts-expect-error an evaluation states one access source, never a pair
    const authority: SubmissionAuthority = both;
    const refusal = refusalOf(evaluateSubmission(SCHEMA, { values: { f_qty: 5 } }, {}, authority));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('authority.access');
    expect(refusal.detail).toBe(
      'an evaluation supplies either an access overlay or a flattened access projection, never both',
    );
  });

  it('refuses an authority that supplies a record the body alone carries', () => {
    // The type states `values?: never`; JavaScript can still build it. Ignoring the member
    // evaluated the body and returned it as if it were the authority's record — a silent wrong
    // answer rather than an inert one.
    const authority = { values: { f_qty: 999 } } as unknown as SubmissionAuthority;
    const refusal = refusalOf(evaluateSubmission(SCHEMA, { values: { f_qty: 5 } }, {}, authority));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('authority.values');
    expect(refusal.detail).toBe(
      '`values` is the submission record, never a member of the authority; this door reads the record from the body alone',
    );
  });

  it('refuses a partial lookup port at the door, before any rule can call it', () => {
    // The environment is this door's own declaration: a port missing `resolve` used to be
    // carried in and fail as `port.resolve is not a function` inside the first rule that
    // resolved a table. This artifact has no dataset rule at all, which is the point: the
    // refusal is about the environment, not about whether the record happened to need it.
    const lookup = {
      contains: () => ({ outcome: 'STALE', reason: 'missing_table', tableId: 't_any' }),
    } as unknown as LookupPort;
    const refusal = refusalOf(evaluateSubmission(SCHEMA, { values: { f_qty: 5 } }, {}, { lookup }));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('authority.lookup.resolve');
    expect(refusal.detail).toBe('a lookup port must implement resolve()');
  });

  it('refuses a malformed authority overlay at the path the authority used', () => {
    const overlay = {
      accessVersion: 1.5,
      defaultAccess: 'read_only',
      rules: [],
    } as unknown as AccessOverlay;
    const refusal = refusalOf(
      evaluateSubmission(SCHEMA, { values: { f_qty: 5 } }, {}, { overlay }),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('authority.overlay.accessVersion');
    expect(refusal.detail).toBe('accessVersion must be a safe integer');
  });

  it('refuses a row match on a declaration with no rows at the authority path', () => {
    // `f_qty` is a scalar. The row-match spelling is checked against the artifact, which is
    // after the overlay's own shape, so it has its own refusal — named where the authority
    // supplied the overlay rather than at the internal environment path.
    const overlay = {
      accessVersion: 1,
      defaultAccess: 'read_only',
      rules: [{ kind: 'template', match: 'f_qty@*', access: 'hidden' }],
    } as unknown as AccessOverlay;
    const refusal = refusalOf(
      evaluateSubmission(SCHEMA, { values: { f_qty: 5 } }, {}, { overlay }),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('authority.overlay.rules[0].match');
    expect(refusal.detail).toBe(
      'a template access match names rows of f_qty, which is not an array',
    );
  });

  it('refuses a malformed access entry field id at the authority path', () => {
    const access = [
      { fieldId: 'Not A Field', access: 'hidden' },
    ] as unknown as readonly AccessEntry[];
    const refusal = refusalOf(evaluateSubmission(SCHEMA, { values: { f_qty: 5 } }, {}, { access }));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('authority.access[0].fieldId');
    expect(refusal.detail).toBe('fieldId must be a lower-case identifier');
  });

  it('refuses an environment accessVersion the authority overlay never had', () => {
    const refusal = refusalOf(
      evaluateSubmission(
        SCHEMA,
        { values: { f_qty: 5 } },
        { accessVersion: 2 },
        { overlay: OVERLAY },
      ),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.accessVersion');
    expect(refusal.detail).toBe("env.accessVersion 2 disagrees with the overlay's 3");
  });

  it('carries the authority facts into the success arm, on its own copies', () => {
    const access: AccessEntry[] = [{ fieldId: 'f_amount', access: 'masked' }];
    const redacted: FieldRef[] = [{ fieldId: 'f_note' }];
    const sessionWrites: FieldRef[] = [{ fieldId: 'f_note' }];
    const outcome = evaluateSubmission(
      SCHEMA,
      { values: { f_qty: 5 } },
      {},
      {
        access,
        redacted,
        sessionWrites,
      },
    );
    if (outcome.outcome === 'refused') throw new Error(JSON.stringify(outcome.refusal));
    expect(outcome.input.access).toEqual([{ fieldId: 'f_amount', access: 'masked' }]);
    expect(outcome.input.redacted).toEqual([{ fieldId: 'f_note' }]);
    expect(outcome.input.sessionWrites).toEqual([{ fieldId: 'f_note' }]);

    // The success arm promises the input the report was decided from. A host that keeps writing
    // to the arrays it passed must not rewrite that input underneath the report.
    access.push({ fieldId: 'f_qty', access: 'hidden' });
    redacted.push({ fieldId: 'f_qty' });
    sessionWrites.push({ fieldId: 'f_qty' });
    expect(outcome.input.access).toHaveLength(1);
    expect(outcome.input.redacted).toHaveLength(1);
    expect(outcome.input.sessionWrites).toHaveLength(1);
  });

  it('reads a valid authority overlay into the report’s access version', () => {
    const outcome = evaluateSubmission(
      SCHEMA,
      { values: { f_qty: 5, f_note: 'hidden' } },
      {},
      { overlay: OVERLAY },
    );
    if (outcome.outcome === 'refused') throw new Error(JSON.stringify(outcome.refusal));
    // The report states the version the host's overlay carried, which is the one fact the
    // evaluation can state about an overlay whose rules touched no field this record read.
    expect(outcome.report.accessVersion).toBe(3);
  });

  it('lets a host judge a body with the guide’s body, environment and authority shape', () => {
    const verdict = judge(
      CONTEXT_SCHEMA,
      { values: { f_qty: 5 } },
      {},
      { context: { approved: 'yes' } },
    );
    expect(verdict).toEqual({ ok: true, status: 'PASS', verdict: 'no_gate' });
  });

  it('refuses an overrides member rather than reading the body as its own approval set', () => {
    // An override's presence in the approval set is what approves it, and the record states no
    // approval state of its own. The body door takes no approval set at all, so a forwarded
    // record cannot nominate one: the member is undeclared and refused at `$`.
    const refusal = refusalOf(
      evaluateSubmission(SCHEMA, {
        values: { f_qty: 5 },
        overrides: [
          {
            gateId: 'r_gate',
            actor: 'operator_17',
            reasonCode: 'REVIEW_APPROVAL',
            inputHash: 'a'.repeat(64),
            ruleHash: 'b'.repeat(64),
            behaviorHash: 'c'.repeat(64),
          },
        ],
      }),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$');
    expect(refusal.detail).toBe('undeclared member "overrides"');
  });

  it('still throws for an artifact invariant, so the boundary catch did not widen', () => {
    // The client artifact's server-tier rules are stubs, so evaluating it at the server tier is
    // a programmer error about the artifact. It must reach the caller as a throw, not as a
    // refusal of the record the caller sent.
    const device = { ...SCHEMA, target: 'client' as const };
    expect(() => evaluateSubmission(device, { values: { f_qty: 5 } }, { tier: 'server' })).toThrow(
      /client artifact cannot be evaluated at the server tier/,
    );
  });

  it('agrees with the export on a body the wire cannot carry', () => {
    const body = { values: { f_note: { nested: true } } };
    const refusal = refusalOf(evaluateSubmission(SCHEMA, body));
    expect(refusal.path).toBe('$.values.f_note');
    // The export states the same code and the same path, so one branch in a host handles both.
    let thrown: AxiomError | undefined;
    try {
      exportSubmission(SCHEMA, body as never);
    } catch (error) {
      if (!(error instanceof AxiomError)) throw error;
      thrown = error;
    }
    expect(thrown?.code).toBe(refusal.code);
    expect(thrown?.path).toBe(refusal.path);
  });

  it('answers a sealed report and the parsed input for a submission the wire carries', () => {
    const outcome = evaluateSubmission(
      SCHEMA,
      { values: { f_qty: 5000, f_amount: { minor: '1250', currency: 'AUD', scale: 2 } } },
      { tier: 'server' },
    );
    if (outcome.outcome === 'refused')
      throw new Error(`expected a report, got ${JSON.stringify(outcome.refusal)}`);
    expect(outcome.report.status).toBe('PASS');
    expect(outcome.report.reportHash).toMatch(/^[0-9a-f]{64}$/);
    // The parsed input and environment the report was decided from, so the caller exports the
    // record it evaluated rather than re-parsing the body and risking a different one.
    expect(outcome.env).toEqual({ tier: 'server' });
    expect(exportSubmission(SCHEMA, outcome.input, outcome.env)).toEqual({
      f_qty: 5000,
      f_amount: { minor: '1250', currency: 'AUD', scale: 2 },
    });
  });

  it('evaluates at the server tier the body names, so a server rule is decided', () => {
    const outcome = evaluateSubmission(SCHEMA, { values: { f_qty: 5 } }, { tier: 'server' });
    if (outcome.outcome === 'refused') throw new Error(JSON.stringify(outcome.refusal));
    // The server-tier rule is decided, not deferred: an unparseable tier is refused above
    // rather than quietly evaluated as `client`.
    expect(outcome.report.rules.map((rule) => [rule.ruleId, rule.status])).toEqual([
      ['r_qty', 'PASS'],
      ['r_server_qty', 'FAIL'],
    ]);
  });
});
