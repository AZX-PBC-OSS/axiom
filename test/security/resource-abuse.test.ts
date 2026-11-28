/**
 * Attack 6 — hostile size must be a refusal, not a hang, an OOM or a stack overflow.
 *
 * The compiler owns the expression budget, the restricted reader owns document depth, and the
 * evaluator owns per-pass work. These cases hand each one the largest input it is supposed to
 * survive and require a structured answer. The per-case timeout is a hang guard, not a latency
 * bound: a wall-clock assertion would fail a correct implementation on a loaded machine, so the
 * assertions below count what the work produced, never how long it took.
 */
import { describe, expect, it } from 'vitest';
import { JsonIngestError, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { createEngine, describeFormState, evaluate } from '@azx-pbc/axiom-runtime';
import { compile, parseScenarioSuite } from '@azx-pbc/axiom-compiler';

/**
 * A generous hang guard, not a latency budget. Every assertion below counts what the work
 * produced; nothing compares elapsed time. This number exists only so a hang or an unbounded
 * loop cannot hold the suite open, and is set far above any correct run on a loaded machine.
 */
const HANG_GUARD_MS = 30_000;

/** One document whose only expression is the supplied text. */
function document(expr: string): Record<string, unknown> {
  return {
    schemaId: 'security_resource',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_a', primitive: 'integer', control: 'integer' }],
    messages: { m: { en: 'bad' } },
    rules: [
      {
        ruleId: 'r_a',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_a',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm',
        expr,
      },
    ],
  };
}

describe('the expression budget refuses before a parser recursion can overflow', () => {
  it('refuses a 200k-operator chain as a cost budget, not a RangeError', () => {
    const result = compile(JSON.stringify(document(`${'not '.repeat(200_000)}(f_a == 1)`)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('COST_BUDGET_EXCEEDED');
  });

  it('refuses 5k nested parentheses as a cost budget', () => {
    const expr = `${'('.repeat(5_000)}f_a${')'.repeat(5_000)}`;
    const result = compile(JSON.stringify(document(expr)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('COST_BUDGET_EXCEEDED');
  });

  it('refuses an AST over the node budget only after the source budget bounded it', () => {
    const list = `[${Array.from({ length: 5_000 }, (_, index) => String(index)).join(', ')}]`;
    const result = compile(JSON.stringify(document(`count(${list}) > 0`)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('COST_BUDGET_EXCEEDED');
  });
});

describe('a hostile corpus depth is a diagnostic', () => {
  it('refuses a 100k-deep document at ingestion', () => {
    let thrown: unknown;
    try {
      parseRestrictedJson(`${'['.repeat(100_000)}${']'.repeat(100_000)}`);
    } catch (cause) {
      thrown = cause;
    }
    expect(thrown).toBeInstanceOf(JsonIngestError);
  });

  it('refuses a 50k-deep suite document without throwing', () => {
    const parsed = parseScenarioSuite(`${'['.repeat(50_000)}${']'.repeat(50_000)}`);
    expect(parsed.ok).toBe(false);
  });
});

describe('a 3000-row derivation stays bounded', () => {
  const ROWS = 3_000;
  const fields = [
    {
      fieldId: 'f_rows',
      primitive: 'array' as const,
      rowKey: { mode: 'natural' as const, fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string' as const, control: 'text' as const },
        { fieldId: 'f_qty', primitive: 'integer' as const, control: 'integer' as const },
        { fieldId: 'f_note', primitive: 'string' as const, control: 'text' as const },
        { fieldId: 'f_flag', primitive: 'boolean' as const, control: 'checkbox' as const },
      ],
    },
  ];
  const schema: CompiledSchema = {
    schemaId: 'security_scale',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules: [
      {
        ruleId: 'r_qty',
        kind: 'validate',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_qty',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm',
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
    messages: { m: { en: 'bad' } },
  };
  const values = {
    f_rows: Array.from({ length: ROWS }, (_, index) => ({
      f_key: `k${String(index)}`,
      f_qty: index % 5,
      f_note: 'note',
      f_flag: index % 2 === 0,
    })),
  };
  const input = {
    values,
    overlay: { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] },
  };

  it(
    'evaluates, derives and commits 3000 rows within a generous bound',
    () => {
      const report = evaluate(schema, input, {});
      expect(report.rules).toHaveLength(ROWS);

      const state = describeFormState(schema, input, {});
      const container = state.fields.find((field) => field.fieldId === 'f_rows');
      expect(container?.addressableRows).toHaveLength(ROWS);
      expect(container?.rows).toHaveLength(ROWS);

      const session = createEngine(schema, { input, ports: {} });
      const outcome = session.batch([
        { kind: 'value', ref: { fieldId: 'f_qty', rowKey: 'k1' }, value: 9, origin: 'user' },
      ]);
      expect(outcome.outcome).toBe('committed');
      // The write addresses one leaf, so the commit states its three addresses — the array, the
      // row and the member — and no patch names any other row. The count is the addressing depth,
      // not the 3000 rows in the record.
      const patches = outcome.outcome === 'committed' ? outcome.patches : [];
      expect(patches).toHaveLength(3);
      expect(
        new Set(patches.map((patch) => ('rowKey' in patch ? patch.rowKey : undefined))),
      ).toEqual(new Set([undefined, 'k1']));

      // Every assertion above is a count of what the work produced. This case's timeout is only
      // the hang guard (`HANG_GUARD_MS`), never a latency budget, so a loaded machine cannot make
      // a correct implementation fail.
    },
    HANG_GUARD_MS,
  );
});
