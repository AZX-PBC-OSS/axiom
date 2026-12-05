import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  canonicalizeRestricted,
  describeFormState,
  evaluate,
  evaluatePresentation,
  evaluateSubmission,
  explain,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationReport } from '@azx-pbc/axiom-runtime';
import { DOCUMENT_TEXT, INPUT, SENTINELS } from './fixtures.js';

/**
 * Non-disclosure of a withheld value.
 *
 * Access on a device is presentation, never protection: the engine cannot detect a host that
 * sent too much, and the host must redact before the payload leaves the server
 * (`[ACCESS-7.1.2]`). What the engine owns is narrower and is what this file pins: a value it was
 * given and its access answer withholds never appears in anything the engine emits — the report,
 * a diagnostic argument, a message parameter, the derived state an agent reads, or the
 * submission projection. `packages/runtime/src/__tests__/no-disclosure.test.ts` is the thorough
 * oracle over every surface; this file re-proves the promise through the public authoring path,
 * so a compiled document cannot lose the guarantee on the way from text to artifact.
 */

function compiled(): CompiledSchema {
  const result = compile(DOCUMENT_TEXT);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

/** The sentinels whose states withhold delivery; `visible` is readable and must travel. */
const WITHHELD = ['hidden', 'masked', 'writeOnly', 'redacted'] as const;

/** Every withheld sentinel a text spells, as `state in surface` labels. */
function leaked(text: string, surface: string): readonly string[] {
  return WITHHELD.filter((state) => text.includes(SENTINELS[state])).map(
    (state) => `${state} in ${surface}`,
  );
}

function diagnosticText(report: EvaluationReport): string {
  return JSON.stringify(report.diagnostics ?? []);
}

describe('a withheld value never leaves the engine', () => {
  it('spells no withheld value in the canonical report', () => {
    const report = evaluate(compiled(), INPUT, { tier: 'client' });
    expect(leaked(canonicalizeRestricted(report), 'report')).toEqual([]);
  });

  it('spells none in the report’s diagnostics or their message arguments', () => {
    const report = evaluate(compiled(), INPUT, { tier: 'client' });
    expect(report.diagnostics?.map((diagnostic) => diagnostic.code)).toEqual([
      'ACCESS_DENIED',
      'ACCESS_DENIED',
      'ACCESS_DENIED',
      'DEFERRED_SERVER_CHECK',
    ]);
    expect(leaked(diagnosticText(report), 'diagnostics')).toEqual([]);

    for (const diagnostic of report.diagnostics ?? []) {
      for (const parameter of Object.values(diagnostic.params ?? {})) {
        expect(WITHHELD.map((state) => SENTINELS[state])).not.toContain(parameter);
      }
    }
  });

  it('carries a readable message argument and drops the whole set when one is withheld', () => {
    // The loop above proves nothing travels; this case proves the surface *can* travel a value,
    // and that a withheld argument takes its siblings with it rather than being partially
    // rewritten into a payload the reader would hear wrong.
    const document = {
      schemaId: 's_argument_isolation',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
      messages: { 'validate.arguments': { en: 'Quantity {qty}' } },
      rules: [
        {
          ruleId: 'r_arguments',
          kind: 'validate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'warn',
          messageKey: 'validate.arguments',
          expr: 'f_qty > 0',
          params: { qty: 'f_qty', hidden: 'f_hidden' },
        },
      ],
    };
    const result = compile(JSON.stringify(document));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const values = { f_hidden: SENTINELS.hidden, f_qty: 0 };

    const readable = evaluate(result.schema, { values }, { tier: 'client' });
    // The positive control: with both arguments readable the report spells both of them.
    expect(readable.rules.find((rule) => rule.ruleId === 'r_arguments')?.params).toEqual({
      qty: 0,
      hidden: SENTINELS.hidden,
    });

    const withheld = evaluate(
      result.schema,
      {
        values,
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_hidden', access: 'hidden' }],
        },
      },
      { tier: 'client' },
    );
    // One withheld argument drops the payload rather than editing it: no half-stated message.
    expect(withheld.rules.find((rule) => rule.ruleId === 'r_arguments')?.params).toBeUndefined();
    expect(canonicalizeRestricted(withheld)).not.toContain(SENTINELS.hidden);
  });

  it('spells none in the derived form state an agent plans over', () => {
    const state = describeFormState(compiled(), INPUT);
    expect(leaked(JSON.stringify(state), 'state')).toEqual([]);

    const fieldOf = (fieldId: string): { readonly kind: string; readonly reason?: string } => {
      const field = state.fields.find((entry) => entry.fieldId === fieldId);
      if (field === undefined) throw new Error(`${fieldId} is not in the state`);
      return field.value;
    };

    // The field entry stays — an agent must know the field exists — and states why it is withheld.
    expect(fieldOf('f_hidden')).toEqual({ kind: 'withheld', reason: 'hidden' });
    expect(fieldOf('f_masked')).toEqual({ kind: 'withheld', reason: 'masked' });
    expect(fieldOf('f_write_only')).toEqual({ kind: 'withheld', reason: 'write_only' });
    expect(fieldOf('f_visible')).toEqual({ kind: 'value', value: SENTINELS.visible });

    // Presence is metadata: `f_hidden` is required and the record carried a value, so the
    // requirement is satisfied although the value cannot be read. The absent half of this pair
    // lives in `test/security/withheld-data.test.ts` (`keeps a required hidden field present …`),
    // which is the authoritative copy.
    const hidden = state.fields.find((entry) => entry.fieldId === 'f_hidden');
    expect(hidden?.required).toBe(true);
    expect(hidden?.missingRequired).toBe('satisfied');
  });

  it('spells none in the derivation explanation or the presentation channel', () => {
    const schema = compiled();
    expect(
      leaked(canonicalizeRestricted(explain(schema, INPUT, { tier: 'client' })), 'explain'),
    ).toEqual([]);
    expect(
      leaked(canonicalizeRestricted(evaluatePresentation(schema, INPUT)), 'presentation'),
    ).toEqual([]);
  });

  it('spells none in the submission projection, which carries only readable values', () => {
    const submission = exportSubmission(compiled(), INPUT, { tier: 'client' });
    expect(leaked(canonicalizeRestricted(submission), 'submission')).toEqual([]);
    expect(Object.keys(submission).sort()).toEqual(['f_qty', 'f_rate', 'f_total', 'f_visible']);
  });

  it('withholds the same way when the record crosses the wire boundary', () => {
    const body: unknown = JSON.parse(JSON.stringify({ values: INPUT.values }));
    const outcome = evaluateSubmission(
      compiled(),
      body,
      { tier: 'client' },
      { overlay: INPUT.overlay, redacted: INPUT.redacted },
    );
    if (outcome.outcome === 'refused') throw new Error(JSON.stringify(outcome.refusal));
    expect(leaked(canonicalizeRestricted(outcome.report), 'wire report')).toEqual([]);

    // The authority is the host's; a client body that states the same overlay is refused by
    // name rather than read as if the caller could decide the question it is judged by.
    const returned = evaluateSubmission(
      compiled(),
      JSON.parse(JSON.stringify({ values: INPUT.values, overlay: INPUT.overlay })),
      { tier: 'client' },
    );
    expect(
      returned.outcome === 'evaluated'
        ? undefined
        : { code: returned.refusal.code, path: returned.refusal.path },
    ).toEqual({ code: 'ENGINE_ERROR', path: '$.overlay' });
  });

  it('returns the caller’s own record at the wire door, so a host stores the projection', () => {
    const body: unknown = JSON.parse(JSON.stringify({ values: INPUT.values }));
    const outcome = evaluateSubmission(
      compiled(),
      body,
      { tier: 'client' },
      { overlay: INPUT.overlay, redacted: INPUT.redacted },
    );
    if (outcome.outcome === 'refused') throw new Error(JSON.stringify(outcome.refusal));

    // The same host facts stated in the body are refused at the member path.
    const returned = evaluateSubmission(
      compiled(),
      JSON.parse(JSON.stringify({ values: INPUT.values, redacted: INPUT.redacted })),
      { tier: 'client' },
    );
    expect(
      returned.outcome === 'evaluated'
        ? undefined
        : { code: returned.refusal.code, path: returned.refusal.path },
    ).toEqual({ code: 'ENGINE_ERROR', path: '$.redacted' });

    // `input` is what the host itself sent, parsed: returning it is not amplification, and the
    // engine must not pretend it is a redacted payload. The projection is the artifact a host
    // logs or stores. This case pins the seam so a host cannot mistake one for the other.
    expect(canonicalizeRestricted(outcome.input)).toContain(SENTINELS.hidden);
    expect(
      leaked(
        canonicalizeRestricted(exportSubmission(compiled(), outcome.input, outcome.env)),
        'projection',
      ),
    ).toEqual([]);
  });

  it('never amends a computed value into a withheld delivery', () => {
    // A writer owns its target, so the stale submitted `f_total` never travels: the report
    // states the value the rule computed for a readable target.
    const report = evaluate(compiled(), INPUT, { tier: 'client' });
    const computed = report.rules.find((rule) => rule.ruleId === 'r_total');
    expect(computed?.value).toBe('21');
    expect(exportSubmission(compiled(), INPUT, { tier: 'client' })['f_total']).toBe('21');
  });
});
