import { describe, expect, it } from 'vitest';
import type { AuthoringDocument, AuthoringGate } from '@azx-pbc/axiom-builder';
import type { PublishAttempt } from '../studio/publish.js';
import { readinessFacts } from '../studio/readiness.js';

/**
 * The gate row asks whether the primary gate has anything to say.
 *
 * A gate's `hard` member is policy, not readiness: a soft gate still fails a record, it only lets
 * the host override that failure. Unchecking "a hard blocker cannot be overridden" therefore
 * cannot leave the checklist row red forever. The row's one question about the declaration is that
 * the primary gate collects at least one item.
 */

function documentWithGate(gate: AuthoringGate): AuthoringDocument {
  return {
    schemaId: 'gate_readiness',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_total', primitive: 'integer', control: 'integer', labelKey: 'field.total' },
    ],
    layout: [{ kind: 'field', fieldId: 'f_total' }],
    messages: {
      'field.total': { en: 'Total' },
      'rule.r_gate': { en: 'The totals do not agree.' },
      'gate.i_total': { en: 'The total is too small.' },
    },
    rules: [
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        expr: 'true',
        messageKey: 'rule.r_gate',
        gate,
      },
    ],
    primaryGateId: 'r_gate',
  };
}

const ONE_ITEM = [
  { itemId: 'i_total', expr: 'f_total >= 10', messageKey: 'gate.i_total' },
] as const;

/** The gate row of one document's checklist. */
function gateFact(document: AuthoringDocument): ReturnType<typeof readinessFacts>[number] {
  const attempt: PublishAttempt = { kind: 'refused', diagnostics: [] };
  const facts = readinessFacts({ document, attempt, diff: undefined, schema: undefined });
  const fact = facts.find((entry) => entry.id === 'gates');
  if (fact === undefined) throw new Error('the checklist has no gate row');
  return fact;
}

describe('the publish checklist’s gate row', () => {
  it('passes a soft gate with one item', () => {
    expect(gateFact(documentWithGate({ hard: false, items: ONE_ITEM }))).toMatchObject({
      ok: true,
      detail: { kind: 'gates', primary: true, items: 1, hard: false },
    });
  });

  it('passes a hard gate with one item', () => {
    expect(gateFact(documentWithGate({ hard: true, items: ONE_ITEM }))).toMatchObject({ ok: true });
  });

  it('still fails a primary gate that collects no items', () => {
    expect(gateFact(documentWithGate({ hard: false, items: [] }))).toMatchObject({ ok: false });
  });
});
