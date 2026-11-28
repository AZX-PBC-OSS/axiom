import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  canonicalizeRestricted,
  canonicalHash,
  evaluate,
  parseRestrictedJson,
  toEvaluationInput,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, EvaluationReport } from '@azx-pbc/axiom-runtime';
import { DOCUMENT, DOCUMENT_TEXT, INPUT } from './fixtures.js';

/**
 * Deterministic replay.
 *
 * A report is evidence only if the same artifact, record, context, overlay and environment
 * reproduce it byte for byte, on any host. Nothing here inspects an internal: the artifact is
 * the compiler's public output, the report is the runtime's public output, and the comparison is
 * the canonical text a peer stores and compares.
 */

function compiled(): CompiledSchema {
  const result = compile(DOCUMENT_TEXT);
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.code} ${entry.path}`).join('; '));
  }
  return result.schema;
}

function evaluated(input: EvaluationInput = INPUT): EvaluationReport {
  return evaluate(compiled(), input, { tier: 'client' });
}

describe('the same inputs reproduce the same report', () => {
  it('compiles one document to one canonical artifact', () => {
    const first = compiled();
    const second = compiled();
    expect(canonicalizeRestricted(second)).toBe(canonicalizeRestricted(first));
    expect(canonicalHash(second)).toBe(canonicalHash(first));
  });

  it('answers the same report bytes and reportHash on every evaluation', () => {
    const first = evaluated();
    const second = evaluated();
    expect(canonicalizeRestricted(second)).toBe(canonicalizeRestricted(first));
    expect(second.reportHash).toBe(first.reportHash);
    // A sealed report is immutable, so a consumer cannot mutate the evidence it holds.
    expect(Object.isFrozen(first)).toBe(true);
  });

  it('does not depend on the order the caller inserted record members', () => {
    const forward: EvaluationInput = {
      values: {
        f_hidden: 'a',
        f_masked: 'a',
        f_write_only: 'b',
        f_visible: 'on-screen',
        f_qty: 2,
        f_rate: '10.5',
        f_total: '999',
      },
      overlay: INPUT.overlay,
    };
    const reversed = parseRestrictedJson(canonicalizeRestricted(forward));
    expect(
      canonicalHash(evaluate(compiled(), toEvaluationInput(reversed), { tier: 'client' })),
    ).toBe(canonicalHash(evaluate(compiled(), forward, { tier: 'client' })));
  });

  it('orders rule results canonically, so the author’s line order cannot move the hash', () => {
    const reversedDocument = {
      ...DOCUMENT,
      rules: [...DOCUMENT.rules].reverse(),
    };
    const reversedResult = compile(JSON.stringify(reversedDocument));
    if (!reversedResult.ok) throw new Error('the reversed document did not compile');

    const report = evaluated();
    const reversed = evaluate(reversedResult.schema, INPUT, { tier: 'client' });
    const ids = report.rules.map((rule) => rule.ruleId);
    expect(ids).toEqual([...ids].sort());
    expect(reversed.rules.map((rule) => rule.ruleId)).toEqual(ids);
    expect(reversed.reportHash).toBe(report.reportHash);
  });

  it('replays a decision archived as canonical text, not as an in-memory object', () => {
    const archived = evaluated();
    const archivedText = canonicalizeRestricted(archived);
    // The archived text crosses the same boundary parser a request body does, so the replay
    // proves the round trip a host performs rather than an in-memory shortcut.
    const archivedInput = toEvaluationInput(parseRestrictedJson(canonicalizeRestricted(INPUT)));

    const replayed = evaluate(compiled(), archivedInput, { tier: 'client' });
    expect(canonicalizeRestricted(replayed)).toBe(archivedText);
    expect(replayed.reportHash).toBe(archived.reportHash);
  });

  it('treats a different record as a different decision, never as the archived one', () => {
    const archived = evaluated();
    const tampered: EvaluationInput = {
      values: { ...INPUT.values, f_qty: 5 },
      overlay: INPUT.overlay,
    };
    const report = evaluate(compiled(), tampered, { tier: 'client' });
    expect(report.reportHash).not.toBe(archived.reportHash);
    // The tampered record is a new decision, and its own hash still names that decision.
    expect(evaluate(compiled(), tampered, { tier: 'client' }).reportHash).toBe(report.reportHash);
  });

  it('seals the report, so an edited copy cannot keep the archived hash', () => {
    const report = evaluated({
      values: { ...INPUT.values, f_qty: 0 },
      overlay: INPUT.overlay,
    });
    expect(report.status).toBe('FAIL');

    const body: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(report)) {
      if (key !== 'reportHash') body[key] = value;
    }
    // The hash is the digest of the report body, not a field the body can restate.
    expect(canonicalHash(body)).toBe(report.reportHash);

    body['status'] = 'PASS';
    expect(canonicalHash(body)).not.toBe(report.reportHash);
  });

  it('treats a new schema version as a new artifact and a new decision', () => {
    const first = compiled();
    const bumpedResult = compile(JSON.stringify({ ...DOCUMENT, schemaVersion: 2 }));
    if (!bumpedResult.ok) throw new Error(JSON.stringify(bumpedResult.diagnostics));

    expect(canonicalHash(bumpedResult.schema)).not.toBe(canonicalHash(first));
    // The version is part of the report, so an archived hash from version 1 cannot be presented
    // as a decision version 2 took.
    expect(evaluate(bumpedResult.schema, INPUT, { tier: 'client' }).reportHash).not.toBe(
      evaluate(first, INPUT, { tier: 'client' }).reportHash,
    );
  });

  it('states a server-tier rule as DEFERRED on a device and decides it on a server', () => {
    const client = evaluate(compiled(), INPUT, { tier: 'client' });
    const server = evaluate(compiled(), INPUT, { tier: 'server' });
    const statusOf = (report: EvaluationReport, ruleId: string): string | undefined =>
      report.rules.find((rule) => rule.ruleId === ruleId)?.status;

    expect(statusOf(client, 'r_server')).toBe('DEFERRED');
    expect(statusOf(server, 'r_server')).toBe('PASS');
    // The tier is part of the decision, so it is part of the identity.
    expect(server.reportHash).not.toBe(client.reportHash);
  });
});
