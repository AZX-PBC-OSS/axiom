import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { artifactBehaviour, evaluate, explain } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationReport } from '@azx-pbc/axiom-runtime';

/**
 * A screen's reasons, in the two origins `[RULES-2.1.3]` allows.
 *
 * An author declares the reasons their screen states together with the condition each one
 * applies under; those are compiled onto the screen rule and stored once. An engine cause — a
 * table that would not resolve, a read that was refused, an expression that raised — is derived
 * from the diagnostic the evaluation recorded and is never stored a second time. Every engine
 * reason an evaluation reports therefore matches a diagnostic; only the author's reasons are
 * values the artifact carries.
 */

const FIELDS: readonly Record<string, unknown>[] = [
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_zero', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
];

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'screen.refer': { en: 'The record needs review.' },
  'screen.refer.amount': { en: 'The amount of {count} needs a second look.' },
  'screen.refer.note': { en: 'A note was left, so a reviewer reads it.' },
  'screen.refer.note.withheld': {
    en: 'A note was left, and this reader does not see its text.',
  },
};

function screenRule(
  ruleId: string,
  extra: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    ruleId,
    kind: 'screen',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'screen.refer',
    expr: 'f_amount > 10',
    referWhen: 'false',
    ...extra,
  };
}

function document(
  rules: readonly Record<string, unknown>[],
  extra: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify({
    schemaId: 'demo_screen_reasons',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    messages: MESSAGES,
    rules,
    ...extra,
  });
}

function compiledOrThrow(source: string): CompiledSchema {
  const result = compile(source);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function diagnosticsOf(
  source: string,
): readonly { code: string; path: string; keyword?: string }[] {
  const result: CompileResult = compile(source);
  if (result.ok) throw new Error('the document compiled when it should have been refused');
  return result.diagnostics;
}

const AMOUNT_REASON = {
  code: 'REVIEW_AMOUNT',
  messageKey: 'screen.refer.amount',
  params: { count: 'f_count' },
  when: 'f_amount > 10',
};

describe('an authored reason', () => {
  const source = document([screenRule('r_screen', { reasons: [AMOUNT_REASON] })], {
    primaryScreenId: 'r_screen',
  });

  it('is compiled onto the screen rule once, with the condition it applies under', () => {
    const artifact = compiledOrThrow(source);
    const rule = artifact.rules?.[0];
    if (rule?.kind !== 'screen') throw new Error('the artifact lost its screen rule');
    expect(rule.reasons).toHaveLength(1);
    const [reason] = rule.reasons ?? [];
    expect(reason?.code).toBe('REVIEW_AMOUNT');
    expect(reason?.messageKey).toBe('screen.refer.amount');
    expect(reason?.when).toMatchObject({ kind: 'compare', op: '>' });
    expect(reason?.params).toEqual({ count: { kind: 'path', path: 'f_count' } });
  });

  it('selects the parameter-free sentence when the screen’s arguments are withheld', () => {
    const artifact = compiledOrThrow(
      document(
        [
          screenRule('r_screen', {
            messageKey: 'screen.refer.note',
            params: { note: 'f_note' },
            withheldMessageKey: 'screen.refer.note.withheld',
            reasons: [
              {
                code: 'REVIEW_NOTE',
                messageKey: 'screen.refer.note',
                params: { note: 'f_note' },
                withheldMessageKey: 'screen.refer.note.withheld',
                when: 'f_amount > 10',
              },
            ],
          }),
        ],
        { primaryScreenId: 'r_screen' },
      ),
    );
    const rule = artifact.rules?.[0];
    if (rule?.kind !== 'screen') throw new Error('the artifact lost its screen rule');
    expect(rule.withheldMessageKey).toBe('screen.refer.note.withheld');
    expect(rule.reasons?.[0]?.withheldMessageKey).toBe('screen.refer.note.withheld');

    const report = evaluate(
      artifact,
      {
        values: { f_amount: '11', f_note: 'secret' },
        access: [{ fieldId: 'f_note', access: 'write_only' }],
        sessionWrites: [{ fieldId: 'f_note' }],
      },
      {},
    );
    expect(report.rules[0]?.messageKey).toBe('screen.refer.note.withheld');
    expect(report.rules[0]?.paramsWithheld).toBe(true);
    expect(report.screens?.['r_screen']?.reasons).toEqual([
      { code: 'REVIEW_NOTE', messageKey: 'screen.refer.note.withheld', paramsWithheld: true },
    ]);
  });

  it('refuses a withheld alternate beside an empty argument block', () => {
    const diagnostics = diagnosticsOf(
      document(
        [
          screenRule('r_screen', {
            reasons: [
              {
                ...AMOUNT_REASON,
                params: {},
                withheldMessageKey: 'screen.refer.note.withheld',
              },
            ],
          }),
        ],
        { primaryScreenId: 'r_screen' },
      ),
    );
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'SCHEMA_INVALID',
        keyword: 'minProperties',
        path: '$.rules[0].reasons[0].params',
      }),
    ]);
  });

  it('is hashed as behaviour', () => {
    const withoutReason = compiledOrThrow(
      document([screenRule('r_screen')], { primaryScreenId: 'r_screen' }),
    );
    const withReason = compiledOrThrow(source);
    expect(artifactBehaviour(withReason).behaviorHash).not.toBe(
      artifactBehaviour(withoutReason).behaviorHash,
    );
    expect(artifactBehaviour(withReason).rules[0]?.ruleHash).not.toBe(
      artifactBehaviour(withoutReason).rules[0]?.ruleHash,
    );
  });

  it('is reported when its condition decides true, with the arguments it binds', () => {
    const report = evaluate(
      compiledOrThrow(source),
      { values: { f_amount: '11', f_count: 3 } },
      {},
    );
    expect(report.screens?.['r_screen']?.reasons).toEqual([
      { code: 'REVIEW_AMOUNT', messageKey: 'screen.refer.amount', params: { count: 3 } },
    ]);
  });

  it('is not reported when its condition decides false', () => {
    // The reason is explanatory text, so it is stated only where the author's own condition
    // holds: a record under the screen's threshold has nothing to explain about the amount.
    const report = evaluate(compiledOrThrow(source), { values: { f_amount: '1' } }, {});
    expect(report.screens?.['r_screen']).toEqual({ outcome: 'SCREEN_FAIL', reasons: [] });
  });

  it('is not reported when its condition cannot be decided', () => {
    // An undecided condition claims nothing: stating the author's reason on a record whose
    // amount is unknown would assert a cause the evaluation did not establish.
    const report = evaluate(compiledOrThrow(source), { values: { f_count: 3 } }, {});
    expect(report.screens?.['r_screen']?.reasons).toEqual([]);
  });

  it('counts its condition and its arguments among the reads the rule performed', () => {
    // A reason is another expression slot of the screen, so a reactive host has to recompute the
    // screen when a field its reason reads changes.
    const explained = explain(
      compiledOrThrow(source),
      { values: { f_amount: '11', f_count: 3 } },
      {},
    );
    const entry = explained.rules.find((rule) => rule.ruleId === 'r_screen');
    const read = (entry?.reads ?? []).map((ref) => ref.fieldId);
    expect(read).toEqual(expect.arrayContaining(['f_amount', 'f_count']));
  });

  it('is not stated by a device that defers the screen', () => {
    // `RULES-2.1.3`: a reason is reported when its own `when` condition decides `true`. A screen
    // this device does not evaluate decides nothing, so the client states no reason even though
    // the artifact carries one — a cause the device never established must not be rendered.
    const artifact = compiledOrThrow(
      document([screenRule('r_screen', { evaluateOn: 'server', reasons: [AMOUNT_REASON] })], {
        primaryScreenId: 'r_screen',
      }),
    );
    const rule = artifact.rules?.[0];
    if (rule?.kind !== 'screen') throw new Error('the artifact lost its screen rule');
    expect(rule.reasons?.map((reason) => reason.code)).toEqual(['REVIEW_AMOUNT']);
    const values = { values: { f_amount: '11', f_count: 3 } };
    expect(evaluate(artifact, values, { tier: 'client' }).screens?.['r_screen']).toEqual({
      outcome: 'DEFERRED',
      reasons: [],
    });
    // The same artifact on the tier that decides it states the reason, so the client's empty
    // list is the deferral and not a reason the artifact lost.
    expect(evaluate(artifact, values, { tier: 'server' }).screens?.['r_screen']?.reasons).toEqual([
      { code: 'REVIEW_AMOUNT', messageKey: 'screen.refer.amount', params: { count: 3 } },
    ]);
  });

  it('is stripped from a client artifact of a server screen', () => {
    const result = compile(
      document([screenRule('r_screen', { evaluateOn: 'server', reasons: [AMOUNT_REASON] })], {
        primaryScreenId: 'r_screen',
      }),
      { target: 'client' },
    );
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
    if (!result.ok) return;
    const rule = result.schema.rules?.[0];
    if (rule?.kind !== 'screen') throw new Error('the artifact lost its screen rule');
    // A deferred report states no reason; the device artifact must also carry no server condition
    // or payload that could later be evaluated or disclosed outside that early return.
    expect(rule).not.toHaveProperty('reasons');
    expect(rule).not.toHaveProperty('referWhen');
    expect(
      evaluate(result.schema, { values: { f_amount: '11', f_count: 3 } }, { tier: 'client' })
        .screens?.['r_screen'],
    ).toEqual({ outcome: 'DEFERRED', reasons: [] });
  });

  it('is stated once, whatever the screen\u2019s outcome turned out to be', () => {
    // The reason list states causes, not outcome states: a record that is both over the threshold
    // and referred states its reason once rather than once per state it reached.
    const report = evaluate(
      compiledOrThrow(
        document([screenRule('r_screen', { referWhen: 'true', reasons: [AMOUNT_REASON] })], {
          primaryScreenId: 'r_screen',
        }),
      ),
      { values: { f_amount: '11', f_count: 3 } },
      {},
    );
    expect(report.screens?.['r_screen']?.reasons).toHaveLength(1);
  });
});

describe('an engine reason', () => {
  it('is derived from the diagnostic the screen recorded, and is not stored twice', () => {
    const artifact = compiledOrThrow(
      document(
        [
          screenRule('r_screen', {
            // A division by zero raises while the screen decides, so the screen states the
            // engine's cause and the artifact stores no copy of it.
            expr: 'f_amount / f_zero > 0',
            reasons: [AMOUNT_REASON],
          }),
        ],
        { primaryScreenId: 'r_screen' },
      ),
    );
    const rule = artifact.rules?.[0];
    if (rule?.kind !== 'screen') throw new Error('the artifact lost its screen rule');
    expect(rule.reasons?.map((reason) => reason.code)).toEqual(['REVIEW_AMOUNT']);

    const report = evaluate(artifact, { values: { f_amount: '1', f_zero: '0', f_count: 3 } }, {});
    expect(report.screens?.['r_screen']?.outcome).toBe('UNKNOWN');

    // Every reason the report states from the engine corresponds to exactly one diagnostic the
    // same rule recorded. The authored reason is identified from the artifact, so a reason added
    // without its diagnostic fails here rather than passing as text.
    const authored = new Set(
      (rule.reasons ?? []).map((reason) => `${reason.code}\u0000${reason.messageKey}`),
    );
    const engineReasons = (report.screens?.['r_screen']?.reasons ?? []).filter(
      (reason) => !authored.has(`${reason.code}\u0000${reason.messageKey}`),
    );
    expect(engineReasons).toEqual([
      expect.objectContaining({
        code: 'ENGINE_ERROR',
        messageKey: 'runtime.engine_error',
        params: expect.objectContaining({ operation: 'screen' }),
      }),
    ]);
    const matching = report.diagnostics.filter(
      (diagnostic) =>
        diagnostic.ruleId === 'r_screen' &&
        engineReasons.some((reason) => reason.code === diagnostic.code),
    );
    expect(matching.map((diagnostic) => diagnostic.code)).toEqual(['ENGINE_ERROR']);
  });

  it('states no reason for an outcome nothing went wrong in', () => {
    const report = evaluate(
      compiledOrThrow(document([screenRule('r_screen')], { primaryScreenId: 'r_screen' })),
      { values: { f_amount: '11' } },
      {},
    );
    expect(report.screens?.['r_screen']).toEqual({ outcome: 'SCREEN_PASS', reasons: [] });
  });
});

describe('two screens', () => {
  it('reports each screen under its own key with its own reasons', () => {
    const report: EvaluationReport = evaluate(
      compiledOrThrow(
        document(
          [
            screenRule('r_screen_amount', { reasons: [AMOUNT_REASON] }),
            screenRule('r_screen_note', {
              expr: 'present(f_note)',
              referWhen: 'present(f_note)',
              reasons: [
                {
                  code: 'REVIEW_NOTE',
                  messageKey: 'screen.refer.note',
                  when: 'present(f_note)',
                },
              ],
            }),
          ],
          { primaryScreenId: 'r_screen_note' },
        ),
      ),
      { values: { f_amount: '11', f_count: 2, f_note: 'left a note' } },
      {},
    );
    expect(Object.keys(report.screens ?? {})).toEqual(['r_screen_amount', 'r_screen_note']);
    expect(report.screens?.['r_screen_amount']?.reasons.map((reason) => reason.code)).toEqual([
      'REVIEW_AMOUNT',
    ]);
    expect(report.screens?.['r_screen_note']?.reasons.map((reason) => reason.code)).toEqual([
      'REVIEW_NOTE',
    ]);
    expect(report.primaryScreenId).toBe('r_screen_note');
  });
});

describe('a reason a document cannot honour', () => {
  it.each<{
    readonly name: string;
    readonly extra: Readonly<Record<string, unknown>>;
    readonly path: string;
    readonly code: string;
  }>([
    {
      name: 'a message key the catalogue does not declare',
      extra: { reasons: [{ ...AMOUNT_REASON, messageKey: 'screen.refer.missing' }] },
      path: '$.rules[0].reasons[0].messageKey',
      code: 'UNRESOLVED_MESSAGE_KEY',
    },
    {
      name: 'a message argument the reason does not bind',
      extra: {
        reasons: [
          {
            code: 'REVIEW_AMOUNT',
            messageKey: 'screen.refer.amount',
            when: 'f_amount > 10',
          },
        ],
      },
      path: '$.rules[0].reasons[0].messageKey',
      code: 'MESSAGE_BINDING',
    },
    {
      name: 'a reason with no condition',
      extra: {
        reasons: [{ code: 'REVIEW_AMOUNT', messageKey: 'screen.refer.note' }],
      },
      path: '$.rules[0].reasons[0]',
      code: 'SCHEMA_INVALID',
    },
    {
      name: 'a reason code that is not a problem code',
      extra: { reasons: [{ ...AMOUNT_REASON, code: 'review amount' }] },
      path: '$.rules[0].reasons[0].code',
      code: 'SCHEMA_INVALID',
    },
    {
      // The report states a reason's code under the same problem-code grammar, so a code the
      // report contract would refuse cannot be authored here.
      name: 'a reason code shorter than a problem code',
      extra: { reasons: [{ ...AMOUNT_REASON, code: 'AB' }] },
      path: '$.rules[0].reasons[0].code',
      code: 'SCHEMA_INVALID',
    },
  ])('refuses $name at $path', ({ extra, path, code }) => {
    const diagnostics = diagnosticsOf(
      document([screenRule('r_screen', extra)], { primaryScreenId: 'r_screen' }),
    );
    expect(diagnostics).toEqual([expect.objectContaining({ code, path })]);
  });

  it('refuses reasons on a rule that is not a screen', () => {
    const validate = {
      ruleId: 'r_amount',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'screen.refer',
      expr: 'f_amount > 10',
      reasons: [AMOUNT_REASON],
    };
    // The curated refusal names the member that is not admitted on a validate.
    expect(diagnosticsOf(document([validate]))).toEqual([
      expect.objectContaining({ code: 'SCHEMA_INVALID', path: '$.rules[0].reasons' }),
    ]);
  });
});
