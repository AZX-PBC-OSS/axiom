/**
 * Attack 1: withheld data must not be amplified onto any surface.
 *
 * The record carries a canary in every withheld state. These cases read the canonical report,
 * the derivation, the diagnostics, the submission projection, the session's patches and the
 * proposed `CandidateDelta`, and demand that no canary the access answer withheld is spelled
 * anywhere. The last case attacks row *identity*: a container whose value is withheld must not
 * state its row keys or its row count, because both are properties derived from the withheld
 * value.
 */
import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  createEngine,
  describeFormState,
  evaluate,
  evaluateForm,
  explain,
  projectSubmission,
  ruleReadFor,
  resolveOverlay,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  EvaluationInput,
  FieldAccess,
  FormState,
} from '@azx-pbc/axiom-runtime';
import {
  MARKERS,
  compare,
  at,
  compiled,
  exact,
  overlay,
  withheldInput,
  withheldSchema,
  withheldValues,
  withholdingOverlay,
} from './support.js';

/** The canaries whose declarations are withheld in the scan fixture. `f_rows` stays readable. */
const WITHHELD_MARKERS = [
  MARKERS.hidden,
  MARKERS.masked,
  MARKERS.writeOnly,
  MARKERS.redacted,
  MARKERS.recordMember,
] as const;

/** Every withheld canary the canonical text spells. */
function spelled(text: string): readonly string[] {
  return WITHHELD_MARKERS.filter((marker) => text.includes(marker));
}

/** Canonical text of one value, or its JSON spelling when canonicalisation refuses it. */
function canonicalText(value: unknown): string {
  try {
    return canonicalizeRestricted(value);
  } catch {
    return JSON.stringify(value);
  }
}

/** The submission projection of one evaluated fixture. */
function projectionOf(input: EvaluationInput): Readonly<Record<string, unknown>> {
  const schema = withheldSchema();
  const snapshot = evaluateForm(schema, input, {});
  return projectSubmission(schema, input, {
    report: snapshot.report,
    access: snapshot.access.snapshotAccess(),
  });
}

/** The patches one session produced, batch by batch, and the access the session ended on. */
function sessionPatches(
  input: EvaluationInput,
  revocation: FieldAccess,
): {
  readonly written: readonly unknown[];
  readonly transitioned: readonly unknown[];
  readonly access: FieldAccess;
} {
  const session = createEngine(withheldSchema(), { input, ports: {} });
  const first = session.batch([
    { kind: 'value', ref: { fieldId: 'f_visible' }, value: 'typed', origin: 'user' },
  ]);
  const second = session.batch([
    {
      kind: 'access',
      // Keep every other withholding in force: the attack is the transition of one field,
      // not a fresh overlay that legitimately grants everything back.
      overlay: overlay([...withholdingOverlay().rules, exact('f_visible', revocation)]),
    },
  ]);
  return {
    written: first.outcome === 'committed' ? first.patches : [],
    transitioned: second.outcome === 'committed' ? second.patches : [],
    access: session.getField('f_visible').access,
  };
}

describe('a withheld value is never amplified', () => {
  it('does not spell a withheld value in the canonical report', () => {
    const report = evaluate(withheldSchema(), withheldInput(), {});
    expect(spelled(canonicalText(report))).toEqual([]);
  });

  it('does not spell a withheld value in the explain() derivation', () => {
    const explanation = explain(withheldSchema(), withheldInput(), {});
    expect(spelled(canonicalText(explanation))).toEqual([]);
  });

  it('does not spell a withheld value in diagnostics or their message arguments', () => {
    // `allowMaskedRead` lets the rule *read* the masked field, which is exactly the path a
    // message argument would carry the value out; the payload must still be dropped.
    const input: EvaluationInput = {
      ...withheldInput(),
      overlay: overlay(
        [
          { kind: 'container', match: 'f_record', access: 'hidden' },
          exact('f_masked', 'masked'),
          exact('f_write_only', 'write_only'),
          exact('f_tags', 'masked'),
        ],
        { accessVersion: 3, allowMaskedRead: ['f_masked', 'f_hidden_member'] },
      ),
    };
    const report = evaluate(withheldSchema(), input, {});
    expect(spelled(canonicalText(report.diagnostics))).toEqual([]);
    expect(spelled(canonicalText(report.rules))).toEqual([]);
  });

  it('does not spell a withheld value in the derived form state', () => {
    const state = describeFormState(withheldSchema(), withheldInput(), {});
    expect(spelled(canonicalText(state))).toEqual([]);
    const masked = state.fields.find((field) => field.fieldId === 'f_masked');
    expect(masked?.value).toEqual({ kind: 'withheld', reason: 'masked' });
    const writeOnly = state.fields.find((field) => field.fieldId === 'f_write_only');
    expect(writeOnly?.value).toEqual({ kind: 'withheld', reason: 'write_only' });
  });

  it('does not spell a withheld value in the submission projection', () => {
    expect(spelled(canonicalText(projectionOf(withheldInput())))).toEqual([]);
  });

  it('does not spell a withheld value in a proposed CandidateDelta', () => {
    const session = createEngine(withheldSchema(), { input: withheldInput(), ports: {} });
    const proposed = session.propose([
      { kind: 'value', ref: { fieldId: 'f_visible' }, value: 'candidate', origin: 'user' },
    ]);
    expect(proposed.outcome).toBe('proposed');
    if (proposed.outcome !== 'proposed') return;
    expect(spelled(canonicalText(proposed.delta))).toEqual([]);
  });

  it.each(['read_only', 'read_write', 'write_only', 'masked', 'hidden'] as const)(
    'answers a transition of f_visible to %s with no patch at all',
    (revocation) => {
      const { written, transitioned, access } = sessionPatches(withheldInput(), revocation);

      // The positive control: a readable write *is* delivered as a value patch, so the surface
      // below can carry a value and "no patch" is an answer about the transition, not about a
      // channel that never patches anything.
      expect(written).toEqual([{ kind: 'value', fieldId: 'f_visible', value: 'typed' }]);

      // The transition happened — that is what makes the next assertion mean something.
      expect(access).toBe(revocation);

      // A transition into a withheld state is a notification, never a value patch.
      expect(transitioned).toEqual([]);
      expect(spelled(canonicalText([...written, ...transitioned]))).toEqual([]);
    },
  );

  it('never lifts a stored write_only value into the rules through allowMaskedRead', () => {
    const resolved = resolveOverlay(
      withheldSchema().fields,
      overlay([exact('f_write_only', 'write_only')], { allowMaskedRead: ['f_write_only'] }),
    );
    expect(ruleReadFor(resolved, { fieldId: 'f_write_only' }, new Set())).toBe(false);
    // The same list does lift a mask for expression reads, which is the documented difference.
    const masked = resolveOverlay(
      withheldSchema().fields,
      overlay([exact('f_masked', 'masked')], { allowMaskedRead: ['f_masked'] }),
    );
    expect(ruleReadFor(masked, { fieldId: 'f_masked' }, new Set())).toBe(true);
  });

  /**
   * A natural-key array whose *container* is masked, hidden or write_only must state no row
   * key and therefore no row count: both are properties derived from the withheld value.
   */
  it.each(['masked', 'hidden', 'write_only'] as const)(
    'states no row key or row count for a %s container',
    (access) => {
      const fields: readonly CompiledField[] = [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_cell', primitive: 'string', control: 'text' },
          ],
        },
      ];
      const schema: CompiledSchema = {
        schemaId: 'security_row_identity',
        schemaVersion: 1,
        exprVersion: 1,
        fields,
      };
      const state: FormState = describeFormState(
        schema,
        {
          values: {
            f_rows: [
              { f_key: MARKERS.rowKey, f_cell: MARKERS.rowCell },
              { f_key: 'row-two', f_cell: 'row-two-cell' },
            ],
          },
          overlay: overlay([exact('f_rows', access)]),
        },
        {},
      );
      const container = state.fields.find((field) => field.fieldId === 'f_rows');
      expect(container?.value).toEqual({ kind: 'withheld', reason: access });
      // A withheld container states no identity at all: no keys, and therefore no count.
      expect(container?.addressableRows ?? []).toEqual([]);
      expect(container?.rows ?? []).toEqual([]);
      expect(canonicalText(state)).not.toContain(MARKERS.rowKey);
      // The key member's row entries are the other spelling of the same identity.
      const keyMember = state.fields.find((field) => field.fieldId === 'f_key');
      expect(keyMember?.rows ?? []).toEqual([]);
    },
  );

  it('states no session-written write_only natural key in rule results or row state', () => {
    const schema = compiled({
      schemaId: 'security_session_written_row_identity',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_key' },
          fields: [
            { fieldId: 'f_key', primitive: 'string', control: 'password' },
            { fieldId: 'f_cell', primitive: 'string', control: 'text' },
            { fieldId: 'f_optional', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_cell',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_cell',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: compare('==', at('$it.f_cell'), at('$it.f_cell')),
        },
        {
          ruleId: 'r_undecided',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_optional',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: compare('==', at('$it.f_optional'), {
            kind: 'literal',
            domain: 'string',
            value: 'filled',
          }),
        },
      ],
      messages: { m: { en: 'The row is invalid.' } },
    });
    const input: EvaluationInput = {
      values: { f_rows: [{ f_key: MARKERS.rowKey, f_cell: 'open' }] },
      overlay: overlay([exact('f_key', 'write_only')]),
      sessionWrites: [{ fieldId: 'f_key', rowKey: MARKERS.rowKey }],
    };

    // The rules still answer for their row; not one engine output spells which row that is.
    const report = evaluate(schema, input, {});
    const state = describeFormState(schema, input, {});
    const snapshot = evaluateForm(schema, input, {});
    expect({
      ruleCount: report.rules.length,
      ruleKeysWithheld: report.rules.every((result) => result.rowKey === undefined),
      reportOmitsKey: !canonicalText(report).includes(MARKERS.rowKey),
      rowStateOmitsKey: !canonicalText(state).includes(MARKERS.rowKey),
    }).toEqual({
      ruleCount: 2,
      ruleKeysWithheld: true,
      reportOmitsKey: true,
      rowStateOmitsKey: true,
    });
    // Readiness keeps the missing-input cause, keyed without the identity the report cannot state.
    expect(snapshot.undecided.get('r_undecided')).toEqual([
      { refused: false, missingInput: true, handoff: false, engineError: false },
    ]);
  });

  it('still addresses rows when only a sibling cell is withheld', () => {
    // The negative control: withholding a cell is not withholding the identity.
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [
          { fieldId: 'f_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_cell', primitive: 'string', control: 'text' },
        ],
      },
    ];
    const state = describeFormState(
      { schemaId: 'control', schemaVersion: 1, exprVersion: 1, fields },
      {
        values: { f_rows: [{ f_key: 'visible-key', f_cell: MARKERS.rowCell }] },
        overlay: overlay([exact('f_cell', 'masked')]),
      },
      {},
    );
    const container = state.fields.find((field) => field.fieldId === 'f_rows');
    expect(container?.addressableRows).toEqual(['visible-key']);
    expect(canonicalText(state)).not.toContain(MARKERS.rowCell);
  });

  it('states no row key for a masked value-mode array or a redacted array', () => {
    const fields: readonly CompiledField[] = [
      { fieldId: 'f_tags', primitive: 'array', items: { primitive: 'string' }, control: 'text' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_key' },
        fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
      },
    ];
    const schema: CompiledSchema = {
      schemaId: 'security_value_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
    };
    const valueMode = describeFormState(
      schema,
      { values: { f_tags: [MARKERS.masked] }, overlay: overlay([exact('f_tags', 'masked')]) },
      {},
    );
    expect(valueMode.fields.find((field) => field.fieldId === 'f_tags')?.addressableRows).toEqual(
      [],
    );
    const redacted = describeFormState(
      schema,
      { values: { f_rows: [{ f_key: MARKERS.rowKey }] }, redacted: [{ fieldId: 'f_rows' }] },
      {},
    );
    expect(redacted.fields.find((field) => field.fieldId === 'f_rows')?.addressableRows).toEqual(
      [],
    );
    expect(canonicalText(redacted)).not.toContain(MARKERS.rowKey);
  });

  it('keeps a required hidden field present while withholding its value', () => {
    // Authoritative pair for "presence is metadata": the same required member, once with a
    // stored value and once without. `test/assurance/withheld-data.test.ts` re-proves the
    // stored-value arm through `compile()`, and points here for the absent contrast.
    const state = describeFormState(withheldSchema(), withheldInput(), {});
    const hiddenMember = state.fields.find((field) => field.fieldId === 'f_hidden_member');
    expect(hiddenMember?.required).toBe(true);
    expect(hiddenMember?.value).toEqual({ kind: 'withheld', reason: 'hidden' });
    // The value was sent and cannot be read: the requirement is satisfied, never missing.
    expect(hiddenMember?.missingRequired).toBe('satisfied');

    // The negative control: the same required member, never sent. The container withholds it
    // either way, so only the presence answer can tell the two records apart — and it must.
    const absent = describeFormState(
      withheldSchema(),
      {
        ...withheldInput(),
        values: { ...withheldValues(), f_record: { f_member: MARKERS.recordMember } },
      },
      {},
    );
    const absentMember = absent.fields.find((field) => field.fieldId === 'f_hidden_member');
    expect(absentMember?.value).toEqual({ kind: 'withheld', reason: 'hidden' });
    // The negative control still tells the two records apart: a value nobody sent is a gap only
    // the tier holding it can close, so it is the server's handoff rather than a satisfied
    // requirement. A hidden control is not one the respondent may fill.
    expect(absentMember?.missingRequired).toBe('deferred');
  });
});

describe('a rule that reads a withheld value still cannot state it', () => {
  it('refuses a diagnostic whose argument reads a redacted container member', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_record',
        primitive: 'record',
        fields: [{ fieldId: 'f_member', primitive: 'string', control: 'text' }],
      },
    ];
    const schema: CompiledSchema = {
      schemaId: 'security_diagnostic_params',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [
        {
          ruleId: 'r_record',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm',
          expr: compare('==', at('f_record.f_member'), at('f_record.f_member')),
          params: { member: at('f_record.f_member') },
        },
      ],
      messages: { m: { en: 'bad' } },
    };
    const report = evaluate(
      schema,
      {
        values: { f_record: { f_member: MARKERS.recordMember } },
        redacted: [{ fieldId: 'f_record' }],
      },
      {},
    );
    expect(canonicalText(report)).not.toContain(MARKERS.recordMember);
    expect(report.rules[0]?.params).toBeUndefined();
  });
});
