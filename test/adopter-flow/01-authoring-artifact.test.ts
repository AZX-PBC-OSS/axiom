import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { canonicalizeRestricted, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { SCHEMA_ID, TABLE_ID, TABLE_VERSION } from './runtime-fixture.js';
import { authorFlow, compileFor, removeScratch, scratchDirectory } from './fixture.js';

const directories: string[] = [];

afterAll(async () => {
  await removeScratch(directories);
});

describe('authoring to artifact', () => {
  it('serialises the authored document and compiles two artifacts that differ only where the tier rewrites rules', async () => {
    const directory = await scratchDirectory('authoring');
    directories.push(directory);

    const flow = authorFlow();

    // The text a build compiles is the store's own serialisation, and it round-trips to the
    // document the store holds.
    const serialised = parseRestrictedJson(flow.source);
    expect(canonicalizeRestricted(serialised)).toBe(canonicalizeRestricted(flow.document));
    await writeFile(
      path.join(directory, 'document.json'),
      `${JSON.stringify(serialised, null, 2)}\n`,
      'utf8',
    );

    const server = compileFor(flow, 'server');
    const client = compileFor(flow, 'client');
    await writeFile(
      path.join(directory, 'artifact.server.canonical.json'),
      canonicalizeRestricted(server),
      'utf8',
    );
    await writeFile(
      path.join(directory, 'artifact.client.canonical.json'),
      canonicalizeRestricted(client),
      'utf8',
    );

    expect(server.schemaId).toBe(SCHEMA_ID);
    expect(server.datasets).toEqual([
      { tableId: TABLE_ID, tableVersion: TABLE_VERSION, sha256: flow.tableDeclaration.sha256 },
    ]);

    // The declarations the journey was authored for: the record array, the conditional
    // sub-record, the generated required and visible rules, the computes and the gate.
    const authoredRuleIds = (server.rules ?? []).map((rule) => `${rule.ruleId}:${rule.kind}`);
    expect(authoredRuleIds).toEqual([
      'r_amount_limit:validate',
      'r_amount_server:validate',
      'r_total:compute',
      'r_band:compute',
      'r_gate:gate',
      'r_f_case_ref_required:required',
      'r_f_legacy_note_visible:visible',
      'r_f_exception_visible:visible',
      'r_f_qty_required:required',
    ]);

    const items = server.fields.find((field) => field.fieldId === 'f_items');
    expect(items?.primitive).toBe('array');
    expect(items?.rowKey).toEqual({ mode: 'natural', fieldId: 'f_code' });
    const exception = server.fields.find((field) => field.fieldId === 'f_exception');
    expect(exception?.primitive).toBe('record');
    expect(exception?.fields?.map((field) => field.fieldId)).toEqual(['f_exception_note']);
    const legacy = server.fields.find((field) => field.fieldId === 'f_legacy_note');
    expect(legacy?.onHide).toBe('exclude');
    const amount = server.fields.find((field) => field.fieldId === 'f_amount');
    expect(amount?.primitive).toBe('money');
    expect(amount?.currency).toBe('USD');
    expect(amount?.scale).toBe(2);

    // The packaging label is the only non-rule member that differs: the server artifact states
    // the runtime's default by omitting it, and the client artifact names its tier.
    const { target: serverTarget, rules: serverRules, ...serverRest } = server;
    const { target: clientTarget, rules: clientRules, ...clientRest } = client;
    expect(serverTarget).toBeUndefined();
    expect(clientTarget).toBe('client');
    expect(canonicalizeRestricted(clientRest)).toBe(canonicalizeRestricted(serverRest));

    // One rule set, in one order; each rule is the same object unless the tier rewrote it.
    expect((clientRules ?? []).map((rule) => rule.ruleId)).toEqual(
      (serverRules ?? []).map((rule) => rule.ruleId),
    );
    const deferredMarker = canonicalizeRestricted({
      kind: 'literal',
      domain: 'boolean',
      value: true,
    });
    const serverRulesById = new Map((serverRules ?? []).map((rule) => [rule.ruleId, rule]));
    for (const clientRule of clientRules ?? []) {
      const serverRule = serverRulesById.get(clientRule.ruleId);
      expect(serverRule, clientRule.ruleId).toBeDefined();
      if (serverRule === undefined) continue;
      if (clientRule.evaluateOn === 'client') {
        expect(canonicalizeRestricted(clientRule), clientRule.ruleId).toBe(
          canonicalizeRestricted(serverRule),
        );
        continue;
      }

      // Every server-tier rule is the deferred stub on the client: identity kept, logic and
      // embedded evidence stripped. The authored artifact keeps the expression and the cases.
      expect(canonicalizeRestricted(clientRule.expr), clientRule.ruleId).toBe(deferredMarker);
      expect(clientRule.testCases, clientRule.ruleId).toBeUndefined();
      expect(canonicalizeRestricted(serverRule.expr), clientRule.ruleId).not.toBe(deferredMarker);
      expect(serverRule.testCases?.length ?? 0, clientRule.ruleId).toBeGreaterThan(0);
      if (clientRule.gate !== undefined) {
        expect(
          clientRule.gate.items.every(
            (item) => canonicalizeRestricted(item.expr) === deferredMarker,
          ),
          clientRule.ruleId,
        ).toBe(true);
      }
    }
  });
});
