import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  canonicalHash,
  canonicalizeRestricted,
  compareCodePoints,
  evaluate,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationInput,
  EvaluationReport,
  LookupTableDocument,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import {
  OVERLAY,
  RECORD_DATE,
  TABLE_ID,
  TABLE_VERSION,
  completeRecord,
  negativeAmountRecord,
} from './runtime-fixture.js';
import { authorFlow, compileFor, removeScratch, scratchDirectory } from './fixture.js';

const directories: string[] = [];

afterAll(async () => {
  await removeScratch(directories);
});

/** A report's bytes are canonical when its hash binds them and a reparse yields the same text. */
function expectCanonical(report: EvaluationReport): void {
  const canonical = canonicalizeRestricted(report);
  expect(canonicalizeRestricted(parseRestrictedJson(canonical))).toBe(canonical);
  const { reportHash, ...body } = report;
  expect(canonicalHash(body)).toBe(reportHash);
  expect(Object.isFrozen(report)).toBe(true);
}

interface OfflineReports {
  readonly client: EvaluationReport;
  readonly clientAgain: EvaluationReport;
  readonly server: EvaluationReport;
}

/**
 * The offline run: one client evaluation, a second with a fresh in-memory store, and one server
 * evaluation of the same record — with the clock and the network made to fail if touched.
 */
function evaluateOffline(
  client: CompiledSchema,
  server: CompiledSchema,
  table: LookupTableDocument,
): OfflineReports {
  const input: EvaluationInput = { values: completeRecord(), overlay: OVERLAY };
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
    throw new Error('the evaluator read the clock');
  });
  const network = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('the evaluator used the network');
  });
  try {
    const clientReport = evaluate(client, input, {
      tier: 'client',
      recordDate: RECORD_DATE,
      lookup: new MemoryLookupStore([table]),
    });
    const clientAgain = evaluate(client, input, {
      tier: 'client',
      recordDate: RECORD_DATE,
      lookup: new MemoryLookupStore([table]),
    });
    const serverReport = evaluate(server, input, {
      tier: 'server',
      recordDate: RECORD_DATE,
      lookup: new MemoryLookupStore([table]),
    });
    expect(clock).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    return { client: clientReport, clientAgain, server: serverReport };
  } finally {
    clock.mockRestore();
    network.mockRestore();
  }
}

describe('evaluate offline', () => {
  it('defers the server rule on the client, decides it on the server and reproduces the client hash without a clock or a network', async () => {
    const directory = await scratchDirectory('offline');
    directories.push(directory);

    const flow = authorFlow();
    const client = compileFor(flow, 'client');
    const server = compileFor(flow, 'server');
    const reports = evaluateOffline(client, server, flow.table);

    // The device never runs the server-tier checks; it states the handoff by name.
    expect(reports.client.rules.find((rule) => rule.ruleId === 'r_amount_server')?.status).toBe(
      'DEFERRED',
    );
    expect(reports.client.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('DEFERRED');
    const deferredRuleIds = reports.client.diagnostics
      .filter((diagnostic) => diagnostic.code === 'DEFERRED_SERVER_CHECK')
      .map((diagnostic) => {
        if (diagnostic.ruleId === undefined) {
          throw new Error('a deferred-server-check diagnostic names no rule');
        }
        return diagnostic.ruleId;
      })
      .sort(compareCodePoints);
    expect(deferredRuleIds).toEqual(['r_amount_server', 'r_gate']);
    expect(reports.client.status).toBe('DEFERRED');

    // The server artifact runs the same record through the same rules and decides them.
    expect(reports.server.rules.find((rule) => rule.ruleId === 'r_amount_server')?.status).toBe(
      'PASS',
    );
    expect(reports.server.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('PASS');
    expect(reports.server.status).toBe('PASS');

    // The decision-table lookup resolved from the in-memory table alone, and the report carries
    // the provenance a seven-year replay reads.
    expect(reports.client.lookups).toEqual([
      {
        tableId: TABLE_ID,
        tableVersion: TABLE_VERSION,
        tableSha256: flow.tableDeclaration.sha256,
        key: ['30'],
        hit: true,
        matchedRowId: 'row_high',
      },
    ]);

    // The same record on the server's failing branch proves the server read the value rather
    // than reporting a stub's literal.
    const clientEnvironment = {
      tier: 'client' as const,
      recordDate: RECORD_DATE,
      lookup: new MemoryLookupStore([flow.table]),
    };
    const serverEnvironment = { ...clientEnvironment, tier: 'server' as const };
    const negativeInput: EvaluationInput = {
      values: negativeAmountRecord(),
      overlay: OVERLAY,
    };
    const failed = evaluate(server, negativeInput, serverEnvironment);
    expect(failed.rules.find((rule) => rule.ruleId === 'r_amount_server')?.status).toBe('FAIL');
    expect(failed.rules.find((rule) => rule.ruleId === 'r_gate')?.status).toBe('FAIL');
    const stillDeferred = evaluate(client, negativeInput, clientEnvironment);
    expect(stillDeferred.rules.find((rule) => rule.ruleId === 'r_amount_server')?.status).toBe(
      'DEFERRED',
    );

    expectCanonical(reports.client);
    expectCanonical(reports.server);

    // A second run with a fresh store and a fresh input object states the same bytes.
    expect(reports.clientAgain.reportHash).toBe(reports.client.reportHash);
    expect(canonicalizeRestricted(reports.clientAgain)).toBe(
      canonicalizeRestricted(reports.client),
    );

    await writeFile(
      path.join(directory, 'report.client.canonical.json'),
      canonicalizeRestricted(reports.client),
      'utf8',
    );
    await writeFile(
      path.join(directory, 'report.server.canonical.json'),
      canonicalizeRestricted(reports.server),
      'utf8',
    );
    await writeFile(
      path.join(directory, 'report.pin.json'),
      `${JSON.stringify(
        {
          clientReportHash: reports.client.reportHash,
          serverReportHash: reports.server.reportHash,
          clientArtifactSha256: canonicalHash(client),
          serverArtifactSha256: canonicalHash(server),
          tableSha256: canonicalHash(flow.table),
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
  });
});
