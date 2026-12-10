import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  createEngine,
  evaluateGate,
  evaluateSubmission,
  exportSubmission,
  fieldKey,
  signatureBinding,
  submissionVerdict,
  toSubmissionInput,
  tryExportSubmission,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  AccessOverlay,
  CompiledField,
  CompiledSchema,
  EvaluationEnvDocument,
  FieldRef,
  LookupPort,
  SubmissionAuthority,
  SubmissionRefusal,
} from '@azx-pbc/axiom-runtime';

/**
 * The untrusted-submission door, and the admission that follows it.
 *
 * A backend hands `evaluateSubmission` the body it parsed and gets back either a sealed report
 * or one refusal carrying the runtime's code, path and detail. The door cases cover inputs that
 * previously produced a raw `TypeError`, a `PASS` for a value the wire cannot carry, or a throw
 * from the export that followed — so each one is a regression the door exists to prevent.
 *
 * The second suite answers what an admitted body may then be given back: which `heldValues` a
 * declaration merges, which rows `rowManifest` names, and what this session may write.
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

describe('declaration-aware heldValues merge, rowManifest, and write authority', () => {
  const ASSIGNED_MERGE_SCHEMA: CompiledSchema = {
    schemaId: 'submission_writable_merge',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_addr',
        primitive: 'record',
        fields: [
          { fieldId: 'f_city', primitive: 'string', control: 'text' },
          { fieldId: 'f_zip', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_meta',
            primitive: 'record',
            fields: [
              { fieldId: 'f_tag', primitive: 'string', control: 'text' },
              { fieldId: 'f_verified', primitive: 'string', control: 'text' },
            ],
          },
        ],
      },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        minItems: 2,
        fields: [
          { fieldId: 'f_item', primitive: 'string', control: 'text' },
          { fieldId: 'f_locked_col', primitive: 'string', control: 'text' },
        ],
      },
    ],
  };

  const ASSIGNED_HELD = {
    f_addr: { f_city: 'Sydney', f_zip: '2000', f_meta: { f_tag: 'primary', f_verified: 'yes' } },
    f_rows: [
      { f_item: 'A', f_locked_col: 'col_a' },
      { f_item: 'B', f_locked_col: 'col_b' },
    ],
  };

  const ASSIGNED_ENTRIES: readonly AccessEntry[] = [
    { fieldId: 'f_addr', access: 'read_write' },
    { fieldId: 'f_city', access: 'read_write' },
    { fieldId: 'f_zip', access: 'read_only' },
    { fieldId: 'f_meta', access: 'read_write' },
    { fieldId: 'f_tag', access: 'read_write' },
    { fieldId: 'f_verified', access: 'read_only' },
    { fieldId: 'f_rows', access: 'read_write' },
    { fieldId: 'f_item', access: 'read_write' },
    { fieldId: 'f_locked_col', access: 'read_only' },
    { fieldId: 'f_rows', rowKey: 'id_b', access: 'read_only' },
  ];

  it('keeps server-held record members and locked assigned rows for a writableOnly export without body.rowManifest', () => {
    const engine = createEngine(ASSIGNED_MERGE_SCHEMA, {
      input: { values: ASSIGNED_HELD, access: ASSIGNED_ENTRIES },
      identity: { f_rows: ['id_a', 'id_b'] },
      ports: { idFactory: () => 'minted' },
    });
    const body = engine.tryExportSubmission({ writableOnly: true });
    expect(body.ok).toBe(true);
    if (!body.ok) throw new Error('unreachable');
    expect(body.values).toEqual({
      f_addr: { f_city: 'Sydney', f_meta: { f_tag: 'primary' } },
      f_rows: [{ f_item: 'A' }],
    });
    expect(body.rowManifest).toEqual({ f_rows: ['id_a'] });

    const outcome = evaluateSubmission(
      ASSIGNED_MERGE_SCHEMA,
      { values: body.values },
      { tier: 'server' },
      { heldValues: ASSIGNED_HELD },
      { kind: 'access', entries: ASSIGNED_ENTRIES },
      { identity: new Map([['f_rows', ['id_a', 'id_b']]]) },
    );
    if (outcome.outcome !== 'evaluated') throw new Error(JSON.stringify(outcome.refusal));
    expect(outcome.input.values['f_addr']).toEqual({
      f_city: 'Sydney',
      f_zip: '2000',
      f_meta: { f_tag: 'primary', f_verified: 'yes' },
    });
    expect(outcome.input.values['f_rows']).toEqual([
      { f_item: 'A', f_locked_col: 'col_a' },
      { f_item: 'B', f_locked_col: 'col_b' },
    ]);
    expect(outcome.rowManifest).toEqual({ f_rows: ['id_a', 'id_b'] });
    expect(outcome.readiness.verdict).toBe('SUBMIT');

    const verdict = submissionVerdict(
      ASSIGNED_MERGE_SCHEMA,
      { values: body.values },
      { tier: 'server' },
      { heldValues: ASSIGNED_HELD },
      { kind: 'access', entries: ASSIGNED_ENTRIES },
      { identity: new Map([['f_rows', ['id_a', 'id_b']]]) },
    );
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome === 'SUBMIT') {
      expect(verdict.values['f_rows']).toEqual([
        { f_item: 'A', f_locked_col: 'col_a' },
        { f_item: 'B', f_locked_col: 'col_b' },
      ]);
    }
  });

  it('supports explicit body.rowManifest for adding, editing, reordering, and deleting writable rows around locked rows', () => {
    const schema: CompiledSchema = {
      schemaId: 'assigned_structural_edits',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_rows', rowKey: 'id_b', access: 'read_only' },
    ];
    const held = {
      f_rows: [{ f_item: 'A' }, { f_item: 'B' }, { f_item: 'C' }],
    };
    const heldIdentity = new Map([['f_rows', ['id_a', 'id_b', 'id_c']]]);

    // Add a new row while editing id_a and omitting id_c (deleting id_c) and omitting locked id_b (preserved after id_a).
    const addedBody = {
      values: { f_rows: [{ f_item: 'A2' }, { f_item: 'NEW' }] },
      rowManifest: { f_rows: ['id_a', 'id_new'] },
    };
    const added = evaluateSubmission(
      schema,
      addedBody,
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: heldIdentity },
    );
    if (added.outcome !== 'evaluated') throw new Error(JSON.stringify(added.refusal));
    expect(added.input.values['f_rows']).toEqual([
      { f_item: 'A2' },
      { f_item: 'B' },
      { f_item: 'NEW' },
    ]);
    expect(added.rowManifest).toEqual({ f_rows: ['id_a', 'id_b', 'id_new'] });

    const addedVerdict = submissionVerdict(
      schema,
      addedBody,
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: heldIdentity },
    );
    expect(addedVerdict.outcome).toBe('SUBMIT');
    if (addedVerdict.outcome === 'SUBMIT') {
      expect(addedVerdict.values['f_rows']).toEqual([
        { f_item: 'A2' },
        { f_item: 'B' },
        { f_item: 'NEW' },
      ]);
      expect(addedVerdict.rowManifest).toEqual({ f_rows: ['id_a', 'id_b', 'id_new'] });
    }

    // Reorder writable rows: [C', A'] -> locked id_b stays anchored after id_a => [C', A', B].
    const reorderedBody = {
      values: { f_rows: [{ f_item: 'C2' }, { f_item: 'A2' }] },
      rowManifest: { f_rows: ['id_c', 'id_a'] },
    };
    const reordered = evaluateSubmission(
      schema,
      reorderedBody,
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: heldIdentity },
    );
    if (reordered.outcome !== 'evaluated') throw new Error(JSON.stringify(reordered.refusal));
    expect(reordered.input.values['f_rows']).toEqual([
      { f_item: 'C2' },
      { f_item: 'A2' },
      { f_item: 'B' },
    ]);
    expect(reordered.rowManifest).toEqual({ f_rows: ['id_c', 'id_a', 'id_b'] });

    const reorderedVerdict = submissionVerdict(
      schema,
      reorderedBody,
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: heldIdentity },
    );
    expect(reorderedVerdict.outcome).toBe('SUBMIT');
    if (reorderedVerdict.outcome === 'SUBMIT') {
      expect(reorderedVerdict.values['f_rows']).toEqual([
        { f_item: 'C2' },
        { f_item: 'A2' },
        { f_item: 'B' },
      ]);
      expect(reorderedVerdict.rowManifest).toEqual({ f_rows: ['id_c', 'id_a', 'id_b'] });
    }
  });

  it('enforces row-level access on assigned rows before member claims, refusing forged writes to read_only rows', () => {
    const schema: CompiledSchema = {
      schemaId: 'assigned_row_lock',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_rows', rowKey: 'id_b', access: 'read_only' },
    ];
    const held = { f_rows: [{ f_item: 'A' }, { f_item: 'B' }] };
    const heldIdentity = new Map([['f_rows', ['id_a', 'id_b']]]);

    // Explicit rowManifest targeting the read_only row id_b is refused even though f_item is read_write.
    const explicitForge = evaluateSubmission(
      schema,
      {
        values: { f_rows: [{ f_item: 'FORGED' }] },
        rowManifest: { f_rows: ['id_b'] },
      },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: heldIdentity },
    );
    expect(explicitForge.outcome).toBe('refused');
    if (explicitForge.outcome === 'refused') {
      expect(explicitForge.refusal.code).toBe('ACCESS_DENIED');
      expect(explicitForge.refusal.path).toBe('$.values.f_rows[0]');
    }

    // Full-length body without rowManifest aligns against full held manifest and refuses locked row at index 1.
    const fullLengthForge = evaluateSubmission(
      schema,
      { values: { f_rows: [{ f_item: 'A' }, { f_item: 'FORGED' }] } },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: heldIdentity },
    );
    expect(fullLengthForge.outcome).toBe('refused');
    if (fullLengthForge.outcome === 'refused') {
      expect(fullLengthForge.refusal.code).toBe('ACCESS_DENIED');
      expect(fullLengthForge.refusal.path).toBe('$.values.f_rows[1]');
    }

    // Ambiguous sparse length without body.rowManifest against protected held rows fails closed.
    const ambiguous = evaluateSubmission(
      schema,
      { values: { f_rows: [{ f_item: 'X' }, { f_item: 'Y' }, { f_item: 'Z' }] } },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: heldIdentity },
    );
    expect(ambiguous.outcome).toBe('refused');
    if (ambiguous.outcome === 'refused') {
      expect(ambiguous.refusal.code).toBe('ENGINE_ERROR');
      expect(ambiguous.refusal.path).toBe('$.values.f_rows');
    }
  });

  it.each([
    {
      label: '[a(rw), b(ro)] with body [a]',
      held: [{ f_item: 'A' }, { f_item: 'B' }],
      heldIds: ['id_a', 'id_b'],
      body: [{ f_item: 'A2' }],
      bodyIds: ['id_a'],
      expectedRows: [{ f_item: 'A2' }, { f_item: 'B' }],
      expectedIds: ['id_a', 'id_b'],
    },
    {
      label: '[b(ro), a(rw)] with body [a]',
      held: [{ f_item: 'B' }, { f_item: 'A' }],
      heldIds: ['id_b', 'id_a'],
      body: [{ f_item: 'A2' }],
      bodyIds: ['id_a'],
      expectedRows: [{ f_item: 'B' }, { f_item: 'A2' }],
      expectedIds: ['id_b', 'id_a'],
    },
    {
      label: 'delete a from [a(rw), b(ro), c(rw)] -> [b, c]',
      held: [{ f_item: 'A' }, { f_item: 'B' }, { f_item: 'C' }],
      heldIds: ['id_a', 'id_b', 'id_c'],
      body: [{ f_item: 'C2' }],
      bodyIds: ['id_c'],
      expectedRows: [{ f_item: 'B' }, { f_item: 'C2' }],
      expectedIds: ['id_b', 'id_c'],
    },
    {
      label: 'body [] against [a(rw), b(ro)] -> [b]',
      held: [{ f_item: 'A' }, { f_item: 'B' }],
      heldIds: ['id_a', 'id_b'],
      body: [],
      bodyIds: [],
      expectedRows: [{ f_item: 'B' }],
      expectedIds: ['id_b'],
    },
  ])(
    'preserves locked rows in predecessor-anchored order: $label',
    ({ held, heldIds, body, bodyIds, expectedRows, expectedIds }) => {
      const schema: CompiledSchema = {
        schemaId: 'predecessor_anchor_order',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'assigned' },
            fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }],
          },
        ],
      };
      const entries: readonly AccessEntry[] = [
        { fieldId: 'f_rows', access: 'read_write' },
        { fieldId: 'f_item', access: 'read_write' },
        { fieldId: 'f_rows', rowKey: 'id_b', access: 'read_only' },
      ];
      const outcome = evaluateSubmission(
        schema,
        { values: { f_rows: body }, rowManifest: { f_rows: bodyIds } },
        { tier: 'server' },
        { heldValues: { f_rows: held } },
        { kind: 'access', entries },
        { identity: new Map([['f_rows', heldIds]]) },
      );
      if (outcome.outcome !== 'evaluated') throw new Error(JSON.stringify(outcome.refusal));
      expect(outcome.input.values['f_rows']).toEqual(expectedRows);
      expect(outcome.rowManifest).toEqual({ f_rows: expectedIds });
    },
  );

  it('reconciles natural-key arrays with read_only natural keys and read_only row members without unlocking locked rows or new rows', () => {
    const naturalSchema: CompiledSchema = {
      schemaId: 'natural_merge_contract',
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
            { fieldId: 'f_cost', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
    };
    const held = {
      f_lines: [
        { f_code: 'k1', f_note: 'old', f_cost: 100 },
        { f_code: 'k2', f_note: 'locked', f_cost: 200 },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'read_only' },
      { fieldId: 'f_note', access: 'read_write' },
      { fieldId: 'f_cost', access: 'read_only' },
      { fieldId: 'f_lines', rowKey: 'k2', access: 'read_only' },
    ];

    // Editing writable row k1 while echoing read_only natural key f_code and omitting read_only f_cost succeeds and merges.
    const edited = evaluateSubmission(
      naturalSchema,
      { values: { f_lines: [{ f_code: 'k1', f_note: 'updated' }] } },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
    );
    if (edited.outcome !== 'evaluated') throw new Error(JSON.stringify(edited.refusal));
    expect(edited.input.values['f_lines']).toEqual([
      { f_code: 'k1', f_note: 'updated', f_cost: 100 },
      { f_code: 'k2', f_note: 'locked', f_cost: 200 },
    ]);

    // Adding a NEW row k_new when f_code is read_only is refused ACCESS_DENIED.
    const addedNew = evaluateSubmission(
      naturalSchema,
      {
        values: {
          f_lines: [
            { f_code: 'k1', f_note: 'updated' },
            { f_code: 'k_new', f_note: 'inserted' },
          ],
        },
      },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
    );
    expect(addedNew.outcome).toBe('refused');
    if (addedNew.outcome === 'refused') {
      expect(addedNew.refusal.code).toBe('ACCESS_DENIED');
      expect(addedNew.refusal.path).toBe('$.values.f_lines[1].f_code');
    }

    // Forged write to locked natural-key row k2 is refused at row level BEFORE member checks.
    const lockedRow = evaluateSubmission(
      naturalSchema,
      { values: { f_lines: [{ f_code: 'k2', f_note: 'tampered' }] } },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
    );
    expect(lockedRow.outcome).toBe('refused');
    if (lockedRow.outcome === 'refused') {
      expect(lockedRow.refusal.code).toBe('ACCESS_DENIED');
      expect(lockedRow.refusal.path).toBe('$.values.f_lines[0]');
    }
  });

  it('refuses record: null, array: null, and omitting a writable row when held protected content would be destroyed', () => {
    // 1. record: null over held record with populated read_only member -> ACCESS_DENIED.
    const clearRecord = evaluateSubmission(
      ASSIGNED_MERGE_SCHEMA,
      { values: { f_addr: null } },
      { tier: 'server' },
      { heldValues: ASSIGNED_HELD },
      { kind: 'access', entries: ASSIGNED_ENTRIES },
      { identity: new Map([['f_rows', ['id_a', 'id_b']]]) },
    );
    expect(clearRecord.outcome).toBe('refused');
    if (clearRecord.outcome === 'refused') {
      expect(clearRecord.refusal.code).toBe('ACCESS_DENIED');
    }

    // 2. array: null over held array with locked row -> ACCESS_DENIED.
    const clearArray = evaluateSubmission(
      ASSIGNED_MERGE_SCHEMA,
      { values: { f_rows: null } },
      { tier: 'server' },
      { heldValues: ASSIGNED_HELD },
      { kind: 'access', entries: ASSIGNED_ENTRIES },
      { identity: new Map([['f_rows', ['id_a', 'id_b']]]) },
    );
    expect(clearArray.outcome).toBe('refused');
    if (clearArray.outcome === 'refused') {
      expect(clearArray.refusal.code).toBe('ACCESS_DENIED');
    }

    // 3. Omitting writable row id_a that holds a populated read_only member f_locked_col -> ACCESS_DENIED.
    const deleteRowWithLockedMember = evaluateSubmission(
      ASSIGNED_MERGE_SCHEMA,
      { values: { f_rows: [] }, rowManifest: { f_rows: [] } },
      { tier: 'server' },
      { heldValues: ASSIGNED_HELD },
      { kind: 'access', entries: ASSIGNED_ENTRIES },
      { identity: new Map([['f_rows', ['id_a', 'id_b']]]) },
    );
    expect(deleteRowWithLockedMember.outcome).toBe('refused');
    if (deleteRowWithLockedMember.outcome === 'refused') {
      expect(deleteRowWithLockedMember.refusal.code).toBe('ACCESS_DENIED');
    }

    // 4. record: null over held record with populated redacted member -> ACCESS_DENIED.
    const redactedRecordClear = evaluateSubmission(
      ASSIGNED_MERGE_SCHEMA,
      { values: { f_addr: null } },
      { tier: 'server' },
      {
        heldValues: { f_addr: { f_city: 'Sydney' } },
        redacted: [{ fieldId: 'f_city' }],
      },
      {
        kind: 'access',
        entries: [
          { fieldId: 'f_addr', access: 'read_write' },
          { fieldId: 'f_city', access: 'read_write' },
        ],
      },
    );
    expect(redactedRecordClear.outcome).toBe('refused');
    if (redactedRecordClear.outcome === 'refused') {
      expect(redactedRecordClear.refusal.code).toBe('ACCESS_DENIED');
    }

    // 5. record: null over held record whose populated members are all writable and unredacted -> allowed.
    const allowedRecordClear = evaluateSubmission(
      ASSIGNED_MERGE_SCHEMA,
      { values: { f_addr: null } },
      { tier: 'server' },
      { heldValues: { f_addr: { f_city: 'Sydney' } } },
      {
        kind: 'access',
        entries: [
          { fieldId: 'f_addr', access: 'read_write' },
          { fieldId: 'f_city', access: 'read_write' },
        ],
      },
    );
    expect(allowedRecordClear.outcome).toBe('evaluated');
    if (allowedRecordClear.outcome === 'evaluated') {
      expect(allowedRecordClear.input.values['f_addr']).toBeNull();
    }
  });

  it('refuses clearing a held container that carries an unattested write_only binding at any depth', () => {
    const SENTINEL = 'SENTINEL-SECRET-4b7';
    const schema: CompiledSchema = {
      schemaId: 'write_only_held_containers',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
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
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_item', primitive: 'string', control: 'text' },
            { fieldId: 'f_row_secret', primitive: 'string', control: 'password' },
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
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_rec', access: 'read_write' },
      { fieldId: 'f_secret', access: 'write_only' },
      { fieldId: 'f_inner', access: 'read_write' },
      { fieldId: 'f_inner_secret', access: 'write_only' },
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_row_secret', access: 'write_only' },
      { fieldId: 'f_block', access: 'read_write' },
      { fieldId: 'f_deep', access: 'read_write' },
      { fieldId: 'f_deep_secret', access: 'write_only' },
    ];

    // Depth 1: `record -> write_only`.
    const depthOne = expectHeldWriteOnlyRefusal(
      evaluateSubmission(
        schema,
        { values: { f_rec: null } },
        { tier: 'server' },
        { heldValues: { f_rec: { f_secret: SENTINEL } } },
        { kind: 'access', entries },
      ),
      'f_secret',
    );
    expect(JSON.stringify(depthOne)).not.toContain(SENTINEL);

    // Depth 2: `record -> record -> write_only`.
    expectHeldWriteOnlyRefusal(
      evaluateSubmission(
        schema,
        { values: { f_rec: null } },
        { tier: 'server' },
        { heldValues: { f_rec: { f_inner: { f_inner_secret: SENTINEL } } } },
        { kind: 'access', entries },
      ),
      'f_inner_secret',
    );

    // Omitting the binding rather than clearing its container keeps the server's value.
    const omitted = evaluateSubmission(
      schema,
      { values: { f_rec: {} } },
      { tier: 'server' },
      { heldValues: { f_rec: { f_secret: SENTINEL } } },
      { kind: 'access', entries },
    );
    if (omitted.outcome !== 'evaluated') throw new Error(JSON.stringify(omitted.refusal));
    expect(omitted.input.values['f_rec']).toEqual({ f_secret: SENTINEL });

    // Attesting every `write_only` descendant lets the same clear through.
    const attestedDepthTwo = evaluateSubmission(
      schema,
      { values: { f_rec: null } },
      { tier: 'server' },
      {
        heldValues: { f_rec: { f_inner: { f_inner_secret: SENTINEL } } },
        sessionWrites: [{ fieldId: 'f_inner_secret' }],
      },
      { kind: 'access', entries },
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
        schema,
        { values: { f_rec: null } },
        { tier: 'server' },
        partiallyAttestedAuthority,
        { kind: 'access', entries },
      ),
      'f_secret',
    );
    const partialVerdict = submissionVerdict(
      schema,
      { values: { f_rec: null } },
      { tier: 'server' },
      partiallyAttestedAuthority,
      { kind: 'access', entries },
    );
    if (partialVerdict.outcome !== 'REFUSED') throw new Error('expected a refused verdict');
    expect(partialVerdict.refusal).toEqual(partialRefusal);
    expect(JSON.stringify(partialVerdict)).not.toContain(SENTINEL);
    expect(JSON.stringify(partialVerdict)).not.toContain('second-secret');

    // Depth 3 inside an assigned row: `array -> record -> record -> write_only`.
    expectHeldWriteOnlyRefusal(
      evaluateSubmission(
        schema,
        { values: { f_rows: [{ f_block: null }] }, rowManifest: { f_rows: ['row-1'] } },
        { tier: 'server' },
        {
          heldValues: {
            f_rows: [{ f_item: 'A', f_block: { f_deep: { f_deep_secret: SENTINEL } } }],
          },
        },
        { kind: 'access', entries },
        { identity: new Map([['f_rows', ['row-1']]]) },
      ),
      'f_deep_secret',
    );

    // A held binding the server explicitly nulled is protected the same way: clearing it would
    // answer whether the binding is null or carries a value the session may not read.
    expectHeldWriteOnlyRefusal(
      evaluateSubmission(
        schema,
        { values: { f_rec: null } },
        { tier: 'server' },
        { heldValues: { f_rec: { f_secret: null } } },
        { kind: 'access', entries },
      ),
      'f_secret',
    );

    // `array: null` over a row whose member is an unattested `write_only` binding.
    expectHeldWriteOnlyRefusal(
      evaluateSubmission(
        schema,
        { values: { f_rows: null } },
        { tier: 'server' },
        { heldValues: { f_rows: [{ f_item: 'A', f_row_secret: SENTINEL }] } },
        { kind: 'access', entries },
        { identity: new Map([['f_rows', ['row-1']]]) },
      ),
      'f_row_secret',
    );

    const attestedArrayClear = evaluateSubmission(
      schema,
      { values: { f_rows: null } },
      { tier: 'server' },
      {
        heldValues: { f_rows: [{ f_item: 'A', f_row_secret: SENTINEL }] },
        sessionWrites: [{ fieldId: 'f_row_secret', rowKey: 'row-1' }],
      },
      { kind: 'access', entries },
      { identity: new Map([['f_rows', ['row-1']]]) },
    );
    if (attestedArrayClear.outcome !== 'evaluated') {
      throw new Error(JSON.stringify(attestedArrayClear.refusal));
    }
    expect(attestedArrayClear.input.values['f_rows']).toBeNull();

    // A present claim over the held binding stays the direct-claim refusal, whether it replaces
    // the value or states `null`.
    const replacementClaim = refusalOf(
      evaluateSubmission(
        schema,
        { values: { f_rec: { f_secret: 'replacement' } } },
        { tier: 'server' },
        { heldValues: { f_rec: { f_secret: SENTINEL } } },
        { kind: 'access', entries },
      ),
    );
    expect(replacementClaim.code).toBe('WRITE_UNRECORDED');
    expect(JSON.stringify(replacementClaim)).not.toContain(SENTINEL);

    const nullClaim = refusalOf(
      evaluateSubmission(
        schema,
        { values: { f_rec: { f_secret: null } } },
        { tier: 'server' },
        { heldValues: { f_rec: { f_secret: SENTINEL } } },
        { kind: 'access', entries },
      ),
    );
    expect(nullClaim.code).toBe('WRITE_UNRECORDED');

    // The same claim is the session's own write once its reference is attested.
    const attestedClaim = evaluateSubmission(
      schema,
      { values: { f_rec: { f_secret: 'new' } } },
      { tier: 'server' },
      { heldValues: { f_rec: { f_secret: SENTINEL } }, sessionWrites: [{ fieldId: 'f_secret' }] },
      { kind: 'access', entries },
    );
    if (attestedClaim.outcome !== 'evaluated') {
      throw new Error(JSON.stringify(attestedClaim.refusal));
    }
    expect(attestedClaim.input.values['f_rec']).toEqual({ f_secret: 'new' });

    // The verdict door refuses the same clear for the same reason, without the value.
    const clearVerdict = submissionVerdict(
      schema,
      { values: { f_rec: null } },
      { tier: 'server' },
      { heldValues: { f_rec: { f_secret: SENTINEL } } },
      { kind: 'access', entries },
    );
    expect(clearVerdict).toMatchObject({ outcome: 'REFUSED', refusal: { code: 'ACCESS_DENIED' } });
    if (clearVerdict.outcome === 'REFUSED') {
      expect(clearVerdict.refusal.detail).toContain(
        'held write_only binding is withheld from this session',
      );
      expect(JSON.stringify(clearVerdict.refusal)).not.toContain(SENTINEL);
    }

    // Attesting the binding's exact reference makes the clear the session's own write.
    const cleared = evaluateSubmission(
      schema,
      { values: { f_rec: null } },
      { tier: 'server' },
      { heldValues: { f_rec: { f_secret: SENTINEL } }, sessionWrites: [{ fieldId: 'f_secret' }] },
      { kind: 'access', entries },
    );
    if (cleared.outcome !== 'evaluated') throw new Error(JSON.stringify(cleared.refusal));
    expect(cleared.input.values['f_rec']).toBeNull();

    const verdict = submissionVerdict(
      schema,
      { values: { f_rec: null } },
      { tier: 'server' },
      { heldValues: { f_rec: { f_secret: SENTINEL } }, sessionWrites: [{ fieldId: 'f_secret' }] },
      { kind: 'access', entries },
    );
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome === 'SUBMIT') {
      expect(verdict.values['f_rec']).toBeNull();
      expect(JSON.stringify(verdict.values)).not.toContain(SENTINEL);
    }
  });

  it('refuses omitting a visible assigned row that holds an unattested write_only binding and needs that row exact reference', () => {
    const SENTINEL = 'SENTINEL-ROW-SECRET-91c';
    const schema: CompiledSchema = {
      schemaId: 'write_only_held_row_deletion',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_item', primitive: 'string', control: 'text' },
            { fieldId: 'f_row_secret', primitive: 'string', control: 'password' },
          ],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_row_secret', access: 'write_only' },
    ];
    const held = {
      f_rows: [
        { f_item: 'A', f_row_secret: SENTINEL },
        { f_item: 'B', f_row_secret: 'second' },
      ],
    };
    const identity = new Map([['f_rows', ['1', '2']]]);
    const deleteFirstRow = (sessionWrites?: readonly FieldRef[]) =>
      evaluateSubmission(
        schema,
        { values: { f_rows: [{ f_item: 'B' }] }, rowManifest: { f_rows: ['2'] } },
        { tier: 'server' },
        {
          heldValues: held,
          ...(sessionWrites === undefined ? {} : { sessionWrites }),
        },
        { kind: 'access', entries },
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
      schema,
      { values: { f_rows: [{ f_item: 'B' }] }, rowManifest: { f_rows: ['2'] } },
      { tier: 'server' },
      { heldValues: held, sessionWrites: [{ fieldId: 'f_row_secret', rowKey: '1' }] },
      { kind: 'access', entries },
      { identity },
    );
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome === 'SUBMIT') {
      // The retained row's stored secret is not this session's write, so the verdict's record
      // never carries it.
      expect(JSON.stringify(verdict.values)).not.toContain('second');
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
        expect(JSON.stringify(verdict.values)).not.toContain('held-1');
        expect(JSON.stringify(verdict.values)).not.toContain('held-2');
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

    it('aligns a legacy sparse body by leaving preserved rows out of the writable manifest', () => {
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

      // A length that matches neither the held list nor its writable rows still fails closed.
      const mismatched = submit([{ f_label: 'A' }, { f_label: 'B' }, { f_label: 'C' }], held, [
        'row-1',
        'row-2',
      ]);
      expect(refusalOf(mismatched)).toMatchObject({
        code: 'ENGINE_ERROR',
        path: '$.values.f_rows',
      });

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
          expect(JSON.stringify(verdict.values)).not.toContain(SECRET_KEY);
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
        expect(JSON.stringify(verdict.values)).not.toContain('k1');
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

  it('refuses omitting a visible natural-keyed row and an unaddressable natural body over unattested write_only bindings', () => {
    const SENTINEL = 'SENTINEL-LINE-SECRET-5ad';
    const schema: CompiledSchema = {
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
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'read_write' },
      { fieldId: 'f_note', access: 'read_write' },
      { fieldId: 'f_line_secret', access: 'write_only' },
    ];
    const held = {
      f_lines: [{ f_code: 'k1', f_note: 'stored', f_line_secret: SENTINEL }],
    };

    expectHeldWriteOnlyRefusal(
      evaluateSubmission(
        schema,
        { values: { f_lines: [] } },
        { tier: 'server' },
        { heldValues: held },
        { kind: 'access', entries },
      ),
      'f_line_secret',
    );

    const deleted = evaluateSubmission(
      schema,
      { values: { f_lines: [] } },
      { tier: 'server' },
      { heldValues: held, sessionWrites: [{ fieldId: 'f_line_secret', rowKey: 'k1' }] },
      { kind: 'access', entries },
    );
    if (deleted.outcome !== 'evaluated') throw new Error(JSON.stringify(deleted.refusal));
    expect(deleted.input.values['f_lines']).toEqual([]);

    // A body row that states no natural key addresses no held row, so replacing the list would
    // drop the held secret rather than edit one row: it fails closed instead.
    const unaddressable = expectHeldWriteOnlyRefusal(
      evaluateSubmission(
        schema,
        { values: { f_lines: [{ f_note: 'replacement' }] } },
        { tier: 'server' },
        { heldValues: held },
        { kind: 'access', entries },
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
        schema,
        duplicateBody,
        { tier: 'server' },
        { heldValues: held },
        { kind: 'access', entries },
      ),
      'f_line_secret',
    );
    const duplicateVerdict = submissionVerdict(
      schema,
      duplicateBody,
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
    );
    if (duplicateVerdict.outcome !== 'REFUSED') throw new Error('expected a refused verdict');
    expect(duplicateVerdict.refusal).toEqual(duplicateRefusal);
    expect(JSON.stringify(duplicateVerdict)).not.toContain(SENTINEL);

    // The same unaddressable body over a `write_only` natural key never spells the key it could
    // not address (`[ACCESS-1.3.4]`).
    const secretKey = 'SENTINEL-NATURAL-KEY-8e2';
    const writeOnlyKeyRefusal = expectHeldWriteOnlyRefusal(
      evaluateSubmission(
        schema,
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

  it('keeps a writableOnly natural-row export admissible when its key is write_only', () => {
    const schema: CompiledSchema = {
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
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'write_only' },
      { fieldId: 'f_note', access: 'read_write' },
    ];
    const held = { f_lines: [{ f_code: 'stored-key', f_note: 'stored-note' }] };
    const exported = tryExportSubmission(
      schema,
      { values: held, access: entries },
      {},
      { writableOnly: true },
    );
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    // The key column is not readable, so the projected rows name no held row: the whole array is
    // withheld rather than exported as a keyless body admission would have to refuse or replace.
    expect(exported.values['f_lines']).toBeUndefined();
    expect(exported.withheld).toContain('f_lines');
    expect(exported.rowIdentity['f_lines']).toBeUndefined();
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

    // A session that wrote the key can address the row it wrote, so the export carries it and the
    // admission merges that row instead of preserving an array the body never named.
    const sessionWrites = [{ fieldId: 'f_code', rowKey: 'stored-key' }];
    const writtenExport = tryExportSubmission(
      schema,
      { values: held, access: entries, sessionWrites },
      {},
      { writableOnly: true },
    );
    if (!writtenExport.ok) throw new Error(JSON.stringify(writtenExport.refusal));
    expect(writtenExport.values['f_lines']).toEqual([
      { f_code: 'stored-key', f_note: 'stored-note' },
    ]);
    const writtenAdmission = evaluateSubmission(
      schema,
      { values: writtenExport.values, rowManifest: writtenExport.rowManifest },
      { tier: 'server' },
      { heldValues: held, sessionWrites },
      { kind: 'access', entries },
    );
    if (writtenAdmission.outcome !== 'evaluated') {
      throw new Error(JSON.stringify(writtenAdmission.refusal));
    }
    expect(writtenAdmission.input.values).toEqual(held);

    // Attesting one row's key does not make a two-row list addressable: the unattested row still
    // names no held row, so the list stays withheld instead of exporting the rows it can name.
    const partlyWritten = [{ fieldId: 'f_code', rowKey: 'stored-key' }];
    const twoHeldRows = {
      f_lines: [
        { f_code: 'stored-key', f_note: 'stored-note' },
        { f_code: 'other-key', f_note: 'other-note' },
      ],
    };
    const partialExport = tryExportSubmission(
      schema,
      { values: twoHeldRows, access: entries, sessionWrites: partlyWritten },
      {},
      { writableOnly: true },
    );
    if (!partialExport.ok) throw new Error(JSON.stringify(partialExport.refusal));
    expect(partialExport.values['f_lines']).toBeUndefined();
    const partialAdmission = evaluateSubmission(
      schema,
      { values: partialExport.values, rowManifest: partialExport.rowManifest },
      { tier: 'server' },
      { heldValues: twoHeldRows, sessionWrites: partlyWritten },
      { kind: 'access', entries },
    );
    if (partialAdmission.outcome !== 'evaluated') {
      throw new Error(JSON.stringify(partialAdmission.refusal));
    }
    expect(partialAdmission.input.values).toEqual(twoHeldRows);
  });

  it('withholds an unaddressable natural array together with signatures declared inside its rows', () => {
    const schema: CompiledSchema = {
      schemaId: 'write_only_natural_key_with_row_signature',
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
            {
              fieldId: 'f_sig',
              primitive: 'signature_ref',
              control: 'signature_capture',
              covers: ['f_note'],
            },
          ],
        },
      ],
    };
    const signature = {
      id: 'sig_1',
      mediaRefId: 'm_1',
      signerRole: 'OPERATOR',
      signedAt: '2026-01-01T00:00:00.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_note' }],
      dataHash: signatureBinding([{ target: { fieldId: 'f_note' }, value: 'stored-note' }], 1),
      status: 'SIGNED',
    };
    const values = {
      f_lines: [{ f_code: 'stored-key', f_note: 'stored-note', f_sig: signature }],
    };
    const access: readonly AccessEntry[] = [
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'write_only' },
      { fieldId: 'f_note', access: 'read_write' },
      { fieldId: 'f_sig', access: 'read_write' },
    ];
    const exported = tryExportSubmission(schema, { values, access }, {}, { writableOnly: true });
    // The signature is omitted with its row, so it is not a carried signature whose covered value
    // was left behind. Only a signature outside the withheld array could require that refusal.
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    expect(exported.values).toEqual({});
    expect(exported.withheld).toContain('f_lines');
    expect(JSON.stringify(exported)).not.toContain('stored-key');
    expect(JSON.stringify(exported)).not.toContain('sig_1');

    const externalSignatureField: CompiledField = {
      fieldId: 'f_external_sig',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_note'],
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
        { values: { ...values, f_external_sig: signature }, access },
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
    expect(exported.withheld).toContain(fieldKey({ fieldId: 'f_lines', rowKey: 'doc-1' }));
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

  it('fails closed with ENGINE_ERROR when a held assigned array with an unattested write_only member is submitted without options.identity', () => {
    const schema: CompiledSchema = {
      schemaId: 'write_only_held_missing_identity',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_item', primitive: 'string', control: 'text' },
            { fieldId: 'f_row_secret', primitive: 'string', control: 'password' },
          ],
        },
      ],
    };
    const refusal = refusalOf(
      evaluateSubmission(
        schema,
        { values: { f_rows: [{ f_item: 'A2' }] } },
        { tier: 'server' },
        { heldValues: { f_rows: [{ f_item: 'A', f_row_secret: 'SENTINEL-IDENTITY-3d9' }] } },
        {
          kind: 'access',
          entries: [
            { fieldId: 'f_rows', access: 'read_write' },
            { fieldId: 'f_item', access: 'read_write' },
            { fieldId: 'f_row_secret', access: 'write_only' },
          ],
        },
      ),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('options.identity.f_rows');
    expect(refusal.detail).toContain('requires options.identity');
  });

  it.each([
    { label: 'a nested assigned record list', rowKey: { mode: 'assigned' } },
    { label: 'a nested unkeyed record list', rowKey: undefined },
  ] satisfies readonly { readonly label: string; readonly rowKey: CompiledField['rowKey'] }[])(
    'withholds $label holding an unattested write_only binding from a writableOnly export and admission preserves it',
    (shape) => {
      const SENTINEL = 'SENTINEL-NESTED-6f1';
      const schema: CompiledSchema = {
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
                ...(shape.rowKey === undefined ? {} : { rowKey: shape.rowKey }),
                fields: [
                  { fieldId: 'f_sub_note', primitive: 'string', control: 'text' },
                  { fieldId: 'f_sub_secret', primitive: 'string', control: 'password' },
                ],
              },
            ],
          },
        ],
      };
      const entries: readonly AccessEntry[] = [
        { fieldId: 'f_rows', access: 'read_write' },
        { fieldId: 'f_item', access: 'read_write' },
        { fieldId: 'f_sub', access: 'read_write' },
        { fieldId: 'f_sub_note', access: 'read_write' },
        { fieldId: 'f_sub_secret', access: 'write_only' },
      ];
      const held = {
        f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'note', f_sub_secret: SENTINEL }] }],
      };
      const identity = new Map([['f_rows', ['id_a']]]);
      const redacted: readonly FieldRef[] = [{ fieldId: 'f_sub_secret', rowKey: 'id_a' }];
      const exported = tryExportSubmission(
        schema,
        { values: held, access: entries },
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
        { heldValues: held },
        { kind: 'access', entries },
        { identity },
      );
      if (admitted.outcome !== 'evaluated') throw new Error(JSON.stringify(admitted.refusal));
      expect(admitted.input.values['f_rows']).toEqual(held.f_rows);

      // A client need not hold the stored secret at all. The export must still omit the nested
      // list, because admission cannot distinguish its sparse rows from a forged replacement.
      const withoutStoredSecret = tryExportSubmission(
        schema,
        {
          values: { f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'note' }] }] },
          access: entries,
          redacted,
        },
        {},
        { writableOnly: true, assignedRowKeys: () => ['id_a'] },
      );
      if (!withoutStoredSecret.ok) throw new Error(JSON.stringify(withoutStoredSecret.refusal));
      expect(withoutStoredSecret.values).toEqual(exported.values);
      // The nested list has no addressable row manifest of its own, so its absent redaction is
      // stated at the declaration rather than disclosing an enclosing row key.
      expect(withoutStoredSecret.withheld).toEqual(['f_sub']);
      const admittedWithoutStoredSecret = evaluateSubmission(
        schema,
        { values: withoutStoredSecret.values, rowManifest: withoutStoredSecret.rowManifest },
        { tier: 'server' },
        { heldValues: held, redacted },
        { kind: 'access', entries },
        { identity },
      );
      if (admittedWithoutStoredSecret.outcome !== 'evaluated') {
        throw new Error(JSON.stringify(admittedWithoutStoredSecret.refusal));
      }
      expect(admittedWithoutStoredSecret.input.values['f_rows']).toEqual(held.f_rows);

      const forgedReplacement = evaluateSubmission(
        schema,
        {
          values: { f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'note' }] }] },
          rowManifest: { f_rows: ['id_a'] },
        },
        { tier: 'server' },
        { heldValues: held },
        { kind: 'access', entries },
        { identity },
      );
      expectHeldWriteOnlyRefusal(forgedReplacement, 'f_sub_secret');

      const forgedEmpty = evaluateSubmission(
        schema,
        { values: { f_rows: [{ f_item: 'A', f_sub: [] }] }, rowManifest: { f_rows: ['id_a'] } },
        { tier: 'server' },
        { heldValues: held },
        { kind: 'access', entries },
        { identity },
      );
      expectHeldWriteOnlyRefusal(forgedEmpty, 'f_sub_secret');

      // A `write_only` member this session wrote is the session's own value, so the nested list
      // stays writable and travels with the export.
      const attested = tryExportSubmission(
        schema,
        {
          values: {
            f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'note', f_sub_secret: 'mine' }] }],
          },
          access: entries,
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
        { heldValues: held, sessionWrites: [{ fieldId: 'f_sub_secret' }] },
        { kind: 'access', entries },
        { identity },
      );
      if (admittedAttested.outcome !== 'evaluated') {
        throw new Error(JSON.stringify(admittedAttested.refusal));
      }
      expect(admittedAttested.input.values['f_rows']).toEqual(attested.values['f_rows']);
    },
  );

  it('validates body.rowManifest strictly while keeping public toSubmissionInput values-only', () => {
    // Public toSubmissionInput remains strictly values-only.
    expect(() => toSubmissionInput({ values: {}, rowManifest: {} })).toThrow(/undeclared member/);

    const mixedSchema: CompiledSchema = {
      schemaId: 'manifest_validation',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_assigned',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_a', primitive: 'string' }],
        },
        {
          fieldId: 'f_natural',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_k' },
          fields: [{ fieldId: 'f_k', primitive: 'string' }],
        },
      ],
    };

    const cases: readonly {
      readonly label: string;
      readonly body: unknown;
      readonly path: string;
    }[] = [
      {
        label: 'non-object rowManifest',
        body: { values: {}, rowManifest: [] },
        path: '$.rowManifest',
      },
      {
        label: 'undeclared fieldId',
        body: { values: {}, rowManifest: { f_unknown: [] } },
        path: '$.rowManifest.f_unknown',
      },
      {
        label: 'natural-key array',
        body: { values: { f_natural: [{ f_k: 'k1' }] }, rowManifest: { f_natural: ['k1'] } },
        path: '$.rowManifest.f_natural',
      },
      {
        label: 'reserved id current',
        body: { values: { f_assigned: [{ f_a: 'x' }] }, rowManifest: { f_assigned: ['current'] } },
        path: '$.rowManifest.f_assigned[0]',
      },
      {
        label: 'duplicate id',
        body: {
          values: { f_assigned: [{ f_a: 'x' }, { f_a: 'y' }] },
          rowManifest: { f_assigned: ['id_1', 'id_1'] },
        },
        path: '$.rowManifest.f_assigned[1]',
      },
      {
        label: 'length mismatch',
        body: {
          values: { f_assigned: [{ f_a: 'x' }] },
          rowManifest: { f_assigned: ['id_1', 'id_2'] },
        },
        path: '$.rowManifest.f_assigned',
      },
    ];
    for (const testCase of cases) {
      const refused = refusalOf(evaluateSubmission(mixedSchema, testCase.body));
      expect(refused.code, testCase.label).toBe('ENGINE_ERROR');
      expect(refused.path, testCase.label).toBe(testCase.path);
    }
  });

  it('threads resolvedIdentity into auditSignatures so a captured signature on an assigned row verifies against the merged record', () => {
    const signedSchema: CompiledSchema = {
      schemaId: 'assigned_merged_signature',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_summary', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_item', primitive: 'string', control: 'text' },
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
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_summary', access: 'read_only' },
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_sig', access: 'read_write' },
      { fieldId: 'f_rows', rowKey: 'id_b', access: 'read_only' },
    ];
    const dataHash = signatureBinding([{ target: { fieldId: 'f_summary' }, value: 'approved' }], 1);
    const sigValue = {
      id: 'sig_1',
      mediaRefId: 'm_1',
      signerRole: 'OPERATOR',
      signedAt: '2026-01-01T00:00:00.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_summary' }],
      dataHash,
      status: 'SIGNED',
    };
    const outcome = evaluateSubmission(
      signedSchema,
      {
        values: { f_rows: [{ f_item: 'A2', f_sig: sigValue }] },
        rowManifest: { f_rows: ['id_a'] },
      },
      { tier: 'server' },
      {
        heldValues: {
          f_summary: 'approved',
          f_rows: [{ f_item: 'A' }, { f_item: 'B' }],
        },
      },
      {
        kind: 'access',
        entries,
        signatures: [
          {
            ref: { fieldId: 'f_sig', rowKey: 'id_a' },
            signature: {
              coveredTargets: sigValue.coveredTargets,
              schemaVersion: 1,
              dataHash,
            },
          },
        ],
      },
      { identity: new Map([['f_rows', ['id_a', 'id_b']]]) },
    );
    if (outcome.outcome !== 'evaluated') throw new Error(JSON.stringify(outcome.refusal));
    expect(outcome.rowManifest).toEqual({ f_rows: ['id_a', 'id_b'] });
    expect(outcome.readiness.verdict).toBe('SUBMIT');
  });

  it('reconciles nested natural-keyed record arrays inside array rows without dropping protected members or signatures', () => {
    const nestedSchema: CompiledSchema = {
      schemaId: 'nested_row_array_merge',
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
              fields: [
                { fieldId: 'f_code', primitive: 'string', control: 'text' },
                { fieldId: 'f_note', primitive: 'string', control: 'text' },
                { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
              ],
            },
          ],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'read_write' },
      { fieldId: 'f_note', access: 'read_only' },
      { fieldId: 'f_qty', access: 'read_write' },
    ];
    const held = {
      f_rows: [{ f_item: 'A', f_lines: [{ f_code: 'k1', f_note: 'server note', f_qty: 2 }] }],
    };
    const engine = createEngine(nestedSchema, {
      input: { values: held, access: entries },
      identity: { f_rows: ['id_a'] },
      ports: { idFactory: () => 'minted' },
    });

    // The session engine refuses wholesale replacement of the nested array that omits `f_note`.
    expect(
      engine.setValue({ fieldId: 'f_lines', rowKey: 'id_a' }, [{ f_code: 'k1', f_qty: 5 }], 'user'),
    ).toMatchObject({ outcome: 'refused', code: 'ACCESS_DENIED' });

    // A writableOnly export omits `f_note`; submission reconciliation preserves it member-wise.
    const exported = engine.tryExportSubmission({ writableOnly: true });
    expect(exported.ok).toBe(true);
    if (!exported.ok) throw new Error('unreachable');
    expect(exported.values['f_rows']).toEqual([
      { f_item: 'A', f_lines: [{ f_code: 'k1', f_qty: 2 }] },
    ]);

    const roundTripped = evaluateSubmission(
      nestedSchema,
      { values: exported.values, rowManifest: exported.rowManifest },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: new Map([['f_rows', ['id_a']]]) },
    );
    if (roundTripped.outcome !== 'evaluated') throw new Error(JSON.stringify(roundTripped.refusal));
    expect(roundTripped.input.values['f_rows']).toEqual([
      { f_item: 'A', f_lines: [{ f_code: 'k1', f_note: 'server note', f_qty: 2 }] },
    ]);

    // Omitting a nested row that holds a read_only member or clearing via null refuses ACCESS_DENIED.
    const droppedRow = evaluateSubmission(
      nestedSchema,
      { values: { f_rows: [{ f_item: 'A', f_lines: [] }] }, rowManifest: { f_rows: ['id_a'] } },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: new Map([['f_rows', ['id_a']]]) },
    );
    expect(droppedRow).toMatchObject({ outcome: 'refused', refusal: { code: 'ACCESS_DENIED' } });

    const clearedNested = evaluateSubmission(
      nestedSchema,
      { values: { f_rows: [{ f_item: 'A', f_lines: null }] }, rowManifest: { f_rows: ['id_a'] } },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: new Map([['f_rows', ['id_a']]]) },
    );
    expect(clearedNested).toMatchObject({ outcome: 'refused', refusal: { code: 'ACCESS_DENIED' } });

    // A captured signature inside a nested natural-keyed row cannot be dropped by omitting it.
    const signedSchema: CompiledSchema = {
      schemaId: 'nested_row_signature',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_summary', primitive: 'string', control: 'text' },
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
              fields: [
                { fieldId: 'f_code', primitive: 'string', control: 'text' },
                {
                  fieldId: 'f_sig',
                  primitive: 'signature_ref',
                  control: 'signature_capture',
                  covers: ['f_summary'],
                },
              ],
            },
          ],
        },
      ],
    };
    const signedEntries: readonly AccessEntry[] = [
      { fieldId: 'f_summary', access: 'read_only' },
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'read_write' },
      { fieldId: 'f_sig', access: 'read_write' },
    ];
    const dataHash = signatureBinding([{ target: { fieldId: 'f_summary' }, value: 'approved' }], 1);
    const storedSignature = {
      id: 'sig_1',
      mediaRefId: 'm_1',
      signerRole: 'OPERATOR',
      signedAt: '2026-01-01T00:00:00.000Z',
      schemaVersion: 1,
      coveredTargets: [{ fieldId: 'f_summary' }],
      dataHash,
      status: 'SIGNED',
    };
    const heldSigned = {
      f_summary: 'approved',
      f_rows: [{ f_item: 'A', f_lines: [{ f_code: 'k1', f_sig: storedSignature }] }],
    };

    // Without a capture attestation, preserving the held signature triggers auditSignatures refusal.
    const uncapturedSig = evaluateSubmission(
      signedSchema,
      { values: { f_rows: [{ f_item: 'A2', f_lines: [{ f_code: 'k1' }] }] } },
      { tier: 'server' },
      { heldValues: heldSigned },
      { kind: 'access', entries: signedEntries },
      { identity: new Map([['f_rows', ['id_a']]]) },
    );
    expect(uncapturedSig).toMatchObject({ outcome: 'refused', refusal: { code: 'ACCESS_DENIED' } });

    // With the host capture attestation, the signature survives in the merged record.
    const verifiedSig = evaluateSubmission(
      signedSchema,
      { values: { f_rows: [{ f_item: 'A2', f_lines: [{ f_code: 'k1' }] }] } },
      { tier: 'server' },
      { heldValues: heldSigned },
      {
        kind: 'access',
        entries: signedEntries,
        signatures: [
          {
            ref: { fieldId: 'f_sig', rowKey: 'k1' },
            signature: {
              coveredTargets: storedSignature.coveredTargets,
              schemaVersion: 1,
              dataHash,
            },
          },
        ],
      },
      { identity: new Map([['f_rows', ['id_a']]]) },
    );
    if (verifiedSig.outcome !== 'evaluated') throw new Error(JSON.stringify(verifiedSig.refusal));
    expect(JSON.stringify(verifiedSig.input.values['f_rows'])).toContain('sig_1');

    // Omitting the nested row holding the signature refuses ACCESS_DENIED.
    const droppedSigRow = evaluateSubmission(
      signedSchema,
      { values: { f_rows: [{ f_item: 'A2', f_lines: [] }] } },
      { tier: 'server' },
      { heldValues: heldSigned },
      { kind: 'access', entries: signedEntries },
      { identity: new Map([['f_rows', ['id_a']]]) },
    );
    expect(droppedSigRow).toMatchObject({ outcome: 'refused', refusal: { code: 'ACCESS_DENIED' } });
  });

  it('refuses replacing a nested assigned record array that holds protected members while allowing unprotected replacement', () => {
    const nestedAssignedSchema: CompiledSchema = {
      schemaId: 'nested_assigned_array_protection',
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
              rowKey: { mode: 'assigned' },
              fields: [
                { fieldId: 'f_sub_note', primitive: 'string', control: 'text' },
                { fieldId: 'f_sub_qty', primitive: 'integer', control: 'integer' },
              ],
            },
          ],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_sub', access: 'read_write' },
      { fieldId: 'f_sub_note', access: 'read_only' },
      { fieldId: 'f_sub_qty', access: 'read_write' },
    ];
    const protectedHeld = {
      f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'server', f_sub_qty: 1 }] }],
    };
    const refused = evaluateSubmission(
      nestedAssignedSchema,
      {
        values: { f_rows: [{ f_item: 'A', f_sub: [{ f_sub_qty: 2 }] }] },
        rowManifest: { f_rows: ['id_a'] },
      },
      { tier: 'server' },
      { heldValues: protectedHeld },
      { kind: 'access', entries },
      { identity: new Map([['f_rows', ['id_a']]]) },
    );
    expect(refused).toMatchObject({ outcome: 'refused', refusal: { code: 'ACCESS_DENIED' } });

    // Without protected members held in `f_sub`, replacement succeeds.
    const unprotectedHeld = {
      f_rows: [{ f_item: 'A', f_sub: [{ f_sub_qty: 1 }] }],
    };
    const allowed = evaluateSubmission(
      nestedAssignedSchema,
      {
        values: { f_rows: [{ f_item: 'A', f_sub: [{ f_sub_qty: 2 }] }] },
        rowManifest: { f_rows: ['id_a'] },
      },
      { tier: 'server' },
      { heldValues: unprotectedHeld },
      { kind: 'access', entries },
      { identity: new Map([['f_rows', ['id_a']]]) },
    );
    if (allowed.outcome !== 'evaluated') throw new Error(JSON.stringify(allowed.refusal));
    expect(allowed.input.values['f_rows']).toEqual([{ f_item: 'A', f_sub: [{ f_sub_qty: 2 }] }]);
  });

  it('refuses clearing a record whose non-writable descendant is explicitly null', () => {
    const schema: CompiledSchema = {
      schemaId: 'clear_null_protected',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_addr',
          primitive: 'record',
          fields: [{ fieldId: 'f_city', primitive: 'string', control: 'text' }],
        },
      ],
    };
    const outcome = evaluateSubmission(
      schema,
      { values: { f_addr: null } },
      { tier: 'server' },
      { heldValues: { f_addr: { f_city: null } } },
      {
        kind: 'access',
        entries: [
          { fieldId: 'f_addr', access: 'read_write' },
          { fieldId: 'f_city', access: 'read_only' },
        ],
      },
    );
    expect(outcome).toMatchObject({ outcome: 'refused', refusal: { code: 'ACCESS_DENIED' } });
  });

  it('never spells withheld natural or redacted assigned row keys in protected-clear refusals and names redaction accurately', () => {
    const sentinelKey = 'SENTINEL-KEY-9f3';
    const naturalSchema: CompiledSchema = {
      schemaId: 'withheld_key_refusal',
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
    };
    const naturalRefusal = evaluateSubmission(
      naturalSchema,
      { values: { f_lines: null } },
      { tier: 'server' },
      { heldValues: { f_lines: [{ f_code: sentinelKey, f_note: 'stored' }] } },
      {
        kind: 'access',
        entries: [
          { fieldId: 'f_lines', access: 'read_write' },
          { fieldId: 'f_code', access: 'write_only' },
          { fieldId: 'f_note', access: 'read_only' },
        ],
      },
    );
    expect(naturalRefusal.outcome).toBe('refused');
    if (naturalRefusal.outcome === 'refused') {
      expect(naturalRefusal.refusal.code).toBe('ACCESS_DENIED');
      expect(JSON.stringify(naturalRefusal.refusal)).not.toContain(sentinelKey);
      if (naturalRefusal.refusal.cause?.kind === 'write') {
        expect(naturalRefusal.refusal.cause.write.rowKey).toBeUndefined();
      }
    }

    const sentinelId = 'SERVER-ID-7c1';
    const assignedSchema: CompiledSchema = {
      schemaId: 'withheld_id_refusal',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }],
        },
      ],
    };
    const redactedRefusal = evaluateSubmission(
      assignedSchema,
      { values: { f_rows: null } },
      { tier: 'server' },
      {
        heldValues: { f_rows: [{ f_item: 'A' }] },
        redacted: [{ fieldId: 'f_rows' }],
      },
      {
        kind: 'access',
        entries: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_item', access: 'read_write' },
        ],
      },
      { identity: new Map([['f_rows', [sentinelId]]]) },
    );
    expect(redactedRefusal.outcome).toBe('refused');
    if (redactedRefusal.outcome === 'refused') {
      expect(redactedRefusal.refusal.code).toBe('ACCESS_DENIED');
      expect(JSON.stringify(redactedRefusal.refusal)).not.toContain(sentinelId);
      expect(redactedRefusal.refusal.detail).toContain('redacted');
      expect(redactedRefusal.refusal.detail).not.toContain('access is read_write');
      if (redactedRefusal.refusal.cause?.kind === 'write') {
        expect(redactedRefusal.refusal.cause.write.rowKey).toBeUndefined();
      }
    }

    const hiddenRefusal = evaluateSubmission(
      assignedSchema,
      { values: { f_rows: null } },
      { tier: 'server' },
      { heldValues: { f_rows: [{ f_item: 'A' }] } },
      {
        kind: 'access',
        entries: [
          { fieldId: 'f_rows', access: 'read_write' },
          { fieldId: 'f_rows', rowKey: sentinelId, access: 'hidden' },
          { fieldId: 'f_item', access: 'read_write' },
        ],
      },
      { identity: new Map([['f_rows', [sentinelId]]]) },
    );
    expect(hiddenRefusal.outcome).toBe('refused');
    if (hiddenRefusal.outcome === 'refused') {
      expect(hiddenRefusal.refusal.code).toBe('ACCESS_DENIED');
      expect(JSON.stringify(hiddenRefusal.refusal)).not.toContain(sentinelId);
      if (hiddenRefusal.refusal.cause?.kind === 'write') {
        expect(hiddenRefusal.refusal.cause.write.rowKey).toBeUndefined();
      }
    }
  });

  it('reconciles nested natural-keyed arrays with read_only keys within their enclosing row without authorizing sibling rows or new keys', () => {
    const naturalLines = {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_code' },
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
      ],
    } as const;
    const nestedSchema: CompiledSchema = {
      schemaId: 'nested_natural_read_only_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }, naturalLines],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'read_only' },
      { fieldId: 'f_qty', access: 'read_write' },
      { fieldId: 'f_note', access: 'read_only' },
    ];
    const held = {
      f_rows: [
        {
          f_item: 'A',
          f_lines: [{ f_code: 'k1', f_qty: 2, f_note: 'server-a' }],
        },
        {
          f_item: 'B',
          f_lines: [{ f_code: 'k2', f_qty: 5, f_note: 'server-b' }],
        },
      ],
    };
    const engine = createEngine(nestedSchema, {
      input: { values: held, access: entries },
      identity: { f_rows: ['id_a', 'id_b'] },
      ports: { idFactory: () => 'minted' },
    });
    const exported = engine.tryExportSubmission({ writableOnly: true });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    expect(exported.values['f_rows']).toEqual([
      { f_item: 'A', f_lines: [{ f_code: 'k1', f_qty: 2 }] },
      { f_item: 'B', f_lines: [{ f_code: 'k2', f_qty: 5 }] },
    ]);

    const accepted = evaluateSubmission(
      nestedSchema,
      {
        values: {
          f_rows: [
            { f_item: 'A', f_lines: [{ f_code: 'k1', f_qty: 3 }] },
            { f_item: 'B', f_lines: [{ f_code: 'k2', f_qty: 6 }] },
          ],
        },
        rowManifest: exported.rowManifest,
      },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: new Map([['f_rows', ['id_a', 'id_b']]]) },
    );
    if (accepted.outcome !== 'evaluated') throw new Error(JSON.stringify(accepted.refusal));
    expect(accepted.input.values['f_rows']).toEqual([
      { f_item: 'A', f_lines: [{ f_code: 'k1', f_qty: 3, f_note: 'server-a' }] },
      { f_item: 'B', f_lines: [{ f_code: 'k2', f_qty: 6, f_note: 'server-b' }] },
    ]);

    // A key held under enclosing row id_a must never authorize writing that key under id_b.
    const crossRow = evaluateSubmission(
      nestedSchema,
      {
        values: {
          f_rows: [
            { f_item: 'A', f_lines: [{ f_code: 'k1', f_qty: 2 }] },
            { f_item: 'B', f_lines: [{ f_code: 'k1', f_qty: 9 }] },
          ],
        },
        rowManifest: { f_rows: ['id_a', 'id_b'] },
      },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: new Map([['f_rows', ['id_a', 'id_b']]]) },
    );
    expect(crossRow).toMatchObject({
      outcome: 'refused',
      refusal: {
        code: 'ACCESS_DENIED',
        path: '$.values.f_rows[1].f_lines[0].f_code',
      },
    });

    // A genuinely new read_only natural key at nested depth is still refused.
    const newNestedKey = evaluateSubmission(
      nestedSchema,
      {
        values: {
          f_rows: [
            {
              f_item: 'A',
              f_lines: [
                { f_code: 'k1', f_qty: 2 },
                { f_code: 'k_new', f_qty: 1 },
              ],
            },
            { f_item: 'B', f_lines: [{ f_code: 'k2', f_qty: 5 }] },
          ],
        },
        rowManifest: { f_rows: ['id_a', 'id_b'] },
      },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: new Map([['f_rows', ['id_a', 'id_b']]]) },
    );
    expect(newNestedKey).toMatchObject({
      outcome: 'refused',
      refusal: {
        code: 'ACCESS_DENIED',
        path: '$.values.f_rows[0].f_lines[1].f_code',
      },
    });
  });

  it('withholds nested assigned arrays holding protected members from writableOnly exports so admission accepts and preserves held rows', () => {
    const nestedAssignedSchema: CompiledSchema = {
      schemaId: 'nested_assigned_writable_round_trip',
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
              rowKey: { mode: 'assigned' },
              fields: [
                { fieldId: 'f_sub_note', primitive: 'string', control: 'text' },
                { fieldId: 'f_sub_qty', primitive: 'integer', control: 'integer' },
              ],
            },
          ],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_rows', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_sub', access: 'read_write' },
      { fieldId: 'f_sub_note', access: 'read_only' },
      { fieldId: 'f_sub_qty', access: 'read_write' },
    ];
    const held = {
      f_rows: [{ f_item: 'A', f_sub: [{ f_sub_note: 'server', f_sub_qty: 1 }] }],
    };
    const engine = createEngine(nestedAssignedSchema, {
      input: { values: held, access: entries },
      identity: { f_rows: ['id_a'] },
      ports: { idFactory: () => 'minted' },
    });
    engine.setValue({ fieldId: 'f_item', rowKey: 'id_a' }, 'A2', 'user');

    const exported = engine.tryExportSubmission({ writableOnly: true });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    expect(exported.values['f_rows']).toEqual([{ f_item: 'A2' }]);
    expect(exported.withheld).toEqual([fieldKey({ fieldId: 'f_sub', rowKey: 'id_a' })]);

    const admitted = evaluateSubmission(
      nestedAssignedSchema,
      { values: exported.values, rowManifest: exported.rowManifest },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
      { identity: new Map([['f_rows', ['id_a']]]) },
    );
    if (admitted.outcome !== 'evaluated') throw new Error(JSON.stringify(admitted.refusal));
    expect(admitted.input.values['f_rows']).toEqual([
      { f_item: 'A2', f_sub: [{ f_sub_note: 'server', f_sub_qty: 1 }] },
    ]);
  });

  it('withholds an assigned list it cannot address so admission keeps the held rows', () => {
    const compiled: CompiledSchema = {
      schemaId: 'unaddressed_assigned_row_redaction_admission',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [
            { fieldId: 'f_item', primitive: 'string', control: 'text' },
            { fieldId: 'f_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_item', access: 'read_write' },
      { fieldId: 'f_note', access: 'read_write' },
    ];
    const held = { f_lines: [{ f_item: 'A', f_note: 'server' }] };
    const exported = tryExportSubmission(
      compiled,
      {
        values: { f_lines: [{ f_item: 'A2', f_note: 'server' }] },
        redacted: [{ fieldId: 'f_note', rowKey: 'id_a' }],
        access: entries,
      },
      {},
      { writableOnly: true },
    );
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    // The body states no row it cannot name, so the list is left out whole rather than carrying a
    // value the server kept under a declaration the projection could not place.
    expect(exported.values).toEqual({});
    expect(exported.withheld).toEqual(['f_lines']);

    const admitted = evaluateSubmission(
      compiled,
      { values: exported.values, rowManifest: exported.rowManifest },
      { tier: 'server' },
      { heldValues: held },
      { kind: 'access', entries },
    );
    if (admitted.outcome !== 'evaluated') throw new Error(JSON.stringify(admitted.refusal));
    expect(admitted.input.values['f_lines']).toEqual([{ f_item: 'A', f_note: 'server' }]);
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
            op: '>',
            args: [
              { kind: 'path', path: '$it.f_qty' },
              { kind: 'literal', domain: 'integer', value: 0 },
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
            { f_code: 'k1', f_qty: 1 },
            { f_code: 'k2', f_qty: -1 },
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

  it('collapses unquotable natural row keys on WRITE_UNRECORDED and directs hosts to attest each written row reference', () => {
    const secretKey = 'SECRET-KEY-987';
    const schema: CompiledSchema = {
      schemaId: 'write_unrecorded_collapsed_natural_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'password' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
    };
    const entries: readonly AccessEntry[] = [
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_code', access: 'write_only' },
      { fieldId: 'f_qty', access: 'read_write' },
    ];
    const refused = evaluateSubmission(
      schema,
      { values: { f_lines: [{ f_code: secretKey, f_qty: 1 }] } },
      { tier: 'server' },
      {},
      { kind: 'access', entries },
    );
    expect(refused.outcome).toBe('refused');
    if (refused.outcome === 'refused') {
      expect(refused.refusal.code).toBe('WRITE_UNRECORDED');
      expect(JSON.stringify(refused.refusal)).not.toContain(secretKey);
      expect(refused.refusal.cause).toEqual({
        kind: 'session-write',
        ref: { fieldId: 'f_code' },
        access: 'write_only',
      });
      expect(refused.refusal.detail).toContain('{ fieldId, rowKey }');
      expect(refused.refusal.detail).toContain('authority.sessionWrites');
      expect(refused.refusal.detail).not.toContain('list it in');
    }

    // Attesting the row reference resolves the refusal.
    const accepted = evaluateSubmission(
      schema,
      { values: { f_lines: [{ f_code: secretKey, f_qty: 1 }] } },
      { tier: 'server' },
      { sessionWrites: [{ fieldId: 'f_code', rowKey: secretKey }] },
      { kind: 'access', entries },
    );
    expect(accepted.outcome).toBe('evaluated');
  });
});
