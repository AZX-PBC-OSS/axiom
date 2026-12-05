import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  CompiledSchema,
  ExprNode,
  Outcome,
  Severity,
} from '@azx-pbc/axiom-runtime';
import { reportStatus } from '../eval/seal.js';
import { assertNever } from '../model/errors.js';

/**
 * The fold, stated as one matrix over kind, outcome and severity, `ENGINE-3.1.7` and
 * `RULES-1.1.5`.
 *
 * Three queries read the same rule results: `report.status` folds what counts against the
 * record, `no_blocking(kind)` answers whether anything of that kind does, and
 * `rule_ok(ruleId)` reads the named rule's own four-valued outcome. The first two share one
 * classification — a `block`-severity `FAIL` of a kind whose failure states a branch counts
 * for nothing, and every `UNKNOWN` or `DEFERRED` counts, because nothing was decided — while
 * `rule_ok` preserves the outcome it reads. Stating the arms directly rather than diffing one
 * golden shows which kind and severity moved; every case below turns red when its
 * classification changes.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const FALSE: ExprNode = { kind: 'literal', domain: 'boolean', value: false };
/** A declared field the artifact holds no value for, so reading it decides nothing. */
const UNDECIDED: ExprNode = { kind: 'path', path: 'f_undecided' };

const KINDS = ['validate', 'visible', 'required', 'enabled'] as const;
const STATUSES = ['PASS', 'FAIL', 'UNKNOWN', 'DEFERRED'] as const;
const SEVERITIES = ['block', 'warn', 'info'] as const;

/** The kinds whose `FAIL` may or may not count against the record, `RULES-1.1.5`. */
type FoldingKind = (typeof KINDS)[number];

/** The expression that makes a rule of that status: a decided condition, or one nothing decides. */
function exprOf(status: Outcome): ExprNode {
  switch (status) {
    case 'PASS':
    case 'DEFERRED':
      return TRUE;
    case 'FAIL':
      return FALSE;
    case 'UNKNOWN':
      return UNDECIDED;
  }
}

/** One rule of this kind, severity and status, reading a sibling field it does not decide. */
function ruleOf(kind: FoldingKind, status: Outcome, severity: Severity): CompiledRule {
  const base = {
    ruleId: `r_${kind}`,
    scope: 'field' as const,
    fieldId: 'f_amount',
    severity,
    // A server-tier rule is never evaluated on the client, so it reports `DEFERRED` unread.
    evaluateOn: status === 'DEFERRED' ? ('server' as const) : ('client' as const),
    expr: exprOf(status),
  };
  switch (kind) {
    case 'validate':
      return { ...base, kind, messageKey: 'validate.status' };
    case 'visible':
    case 'required':
    case 'enabled':
      return { ...base, kind };
    default:
      return assertNever(kind);
  }
}

/** The two checks a gate folds about a rule: its own outcome, and its kind's decidedness. */
function foldingGate(rule: CompiledRule): CompiledRule {
  return {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    severity: 'block',
    messageKey: 'gate.status',
    expr: TRUE,
    gate: {
      hard: true,
      items: [
        {
          itemId: 'i_rule_ok',
          messageKey: 'gate.rule_ok',
          expr: {
            kind: 'call',
            op: 'rule_ok',
            args: [{ kind: 'literal', domain: 'string', value: rule.ruleId }],
          },
        },
        {
          itemId: 'i_no_blocking',
          messageKey: 'gate.no_blocking',
          expr: {
            kind: 'call',
            op: 'no_blocking',
            args: [{ kind: 'literal', domain: 'string', value: rule.kind }],
          },
        },
      ],
    },
  };
}

function schemaOf(rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 'test_status_schema',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_undecided', primitive: 'decimal', control: 'decimal' },
    ],
    rules,
  };
}

/** The statuses the reported gate states for its two checks, in declared order. */
function gateItemStatuses(rule: CompiledRule): readonly [Outcome, Outcome] {
  const report = evaluate(schemaOf([rule, foldingGate(rule)]), { values: {} }, {});
  const gate = report.gates?.['r_gate'];
  if (gate === undefined || !('items' in gate)) throw new Error('the gate states no items');
  const [ok, blocking] = gate.items.map((item) => item.status);
  if (ok === undefined || blocking === undefined) throw new Error('the gate states no items');
  return [ok, blocking];
}

describe('the status fold', () => {
  it.each<{
    readonly kind: FoldingKind;
    readonly status: Outcome;
    readonly record: Outcome;
    readonly noBlocking: Outcome;
  }>([
    // A `validate` failure is the record failing; a hidden field, a requirement that does not
    // apply and a control the author leaves writable are branches a whole record may take.
    { kind: 'validate', status: 'PASS', record: 'PASS', noBlocking: 'PASS' },
    { kind: 'validate', status: 'FAIL', record: 'FAIL', noBlocking: 'FAIL' },
    { kind: 'validate', status: 'UNKNOWN', record: 'UNKNOWN', noBlocking: 'FAIL' },
    { kind: 'validate', status: 'DEFERRED', record: 'DEFERRED', noBlocking: 'FAIL' },
    { kind: 'visible', status: 'PASS', record: 'PASS', noBlocking: 'PASS' },
    { kind: 'visible', status: 'FAIL', record: 'PASS', noBlocking: 'PASS' },
    { kind: 'visible', status: 'UNKNOWN', record: 'UNKNOWN', noBlocking: 'FAIL' },
    { kind: 'visible', status: 'DEFERRED', record: 'DEFERRED', noBlocking: 'FAIL' },
    { kind: 'required', status: 'PASS', record: 'PASS', noBlocking: 'PASS' },
    { kind: 'required', status: 'FAIL', record: 'PASS', noBlocking: 'PASS' },
    { kind: 'required', status: 'UNKNOWN', record: 'UNKNOWN', noBlocking: 'FAIL' },
    { kind: 'required', status: 'DEFERRED', record: 'DEFERRED', noBlocking: 'FAIL' },
    { kind: 'enabled', status: 'PASS', record: 'PASS', noBlocking: 'PASS' },
    { kind: 'enabled', status: 'FAIL', record: 'PASS', noBlocking: 'PASS' },
    { kind: 'enabled', status: 'UNKNOWN', record: 'UNKNOWN', noBlocking: 'FAIL' },
    { kind: 'enabled', status: 'DEFERRED', record: 'DEFERRED', noBlocking: 'FAIL' },
  ])(
    'folds a block-severity $kind $status as $record, and no_blocking as $noBlocking',
    ({ kind, status, record, noBlocking }) => {
      const rule = ruleOf(kind, status, 'block');
      expect(evaluate(schemaOf([rule]), { values: {} }, {}).status).toBe(record);
      const [ruleOk, blocking] = gateItemStatuses(rule);
      // `rule_ok` preserves the rule's own outcome, `DEFERRED` included, so a handoff is never
      // flattened into a decided `false` (`ENGINE-3.1.7`).
      expect(ruleOk).toBe(status);
      expect(blocking).toBe(noBlocking);
    },
  );

  it.each(
    KINDS.flatMap((kind) =>
      SEVERITIES.filter((severity) => severity !== 'block').map((severity) => ({ kind, severity })),
    ),
  )('reports but does not fold a $severity $kind rule', ({ kind, severity }) => {
    for (const status of STATUSES) {
      const rule = ruleOf(kind, status, severity);
      expect(evaluate(schemaOf([rule]), { values: {} }, {}).status).toBe('PASS');
      const [ruleOk, blocking] = gateItemStatuses(rule);
      expect(ruleOk).toBe(status);
      expect(blocking).toBe('PASS');
    }
  });

  it('folds a block diagnostic as UNKNOWN', () => {
    expect(reportStatus([], [{ severity: 'block' }])).toBe('UNKNOWN');
  });

  it('does not fold a warn or info diagnostic', () => {
    expect(reportStatus([], [{ severity: 'warn' }, { severity: 'info' }])).toBe('PASS');
    expect(
      reportStatus(
        [{ kind: 'validate', severity: 'block', status: 'PASS' }],
        [{ severity: 'warn' }],
      ),
    ).toBe('PASS');
  });

  it('folds nothing to PASS', () => {
    expect(reportStatus([], [])).toBe('PASS');
  });
});

/**
 * `no_blocking(kind)` and the rule asking it, `RULES-1.1.9`, `EXPR-15.1.7`.
 *
 * A gate's body is the only place the query may appear, so the asker is always in progress when
 * it asks. The rule that is asking is the one rule the fold cannot read: its own outcome does
 * not exist until the fold answers, and reading it would be the cycle the guard reports. Every
 * other block rule of the kind still decides the answer — including one the evaluation is
 * already inside, which is a genuine cycle and fails closed rather than being skipped.
 */
describe('no_blocking and the rule asking', () => {
  /** A gate whose own expression decides `expr` and whose one item asks `no_blocking('gate')`. */
  function asking(expr: ExprNode, ruleId = 'r_asker'): CompiledRule {
    return {
      ruleId,
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.asker',
      expr,
      gate: {
        hard: false,
        items: [
          {
            itemId: 'i_gates',
            messageKey: 'gate.asker',
            expr: {
              kind: 'call',
              op: 'no_blocking',
              args: [{ kind: 'literal', domain: 'string', value: 'gate' }],
            },
          },
        ],
      },
    };
  }

  /** A gate that folds another rule's outcome. */
  function folding(targetId: string, ruleId: string): CompiledRule {
    return {
      ruleId,
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.folding',
      expr: TRUE,
      gate: {
        hard: false,
        items: [
          {
            itemId: 'i_fold',
            messageKey: 'gate.folding',
            expr: {
              kind: 'call',
              op: 'rule_ok',
              args: [{ kind: 'literal', domain: 'string', value: targetId }],
            },
          },
        ],
      },
    };
  }

  /** The item statuses a gate states, in declared order. */
  function itemsOf(report: ReturnType<typeof evaluate>, ruleId: string): readonly Outcome[] {
    const gate = report.gates?.[ruleId];
    if (gate === undefined || !('items' in gate)) throw new Error(`${ruleId} states no items`);
    return gate.items.map((item) => item.status);
  }

  it('excludes the asking gate even when its own verdict fails', () => {
    // The gate's result is a decided `FAIL`, and the query it asks still answers `true`: the
    // asker is not part of the fold, so a gate demonstrates self-exclusion by its own failure.
    const report = evaluate(schemaOf([asking(FALSE)]), { values: {} }, {});
    expect(report.rules.map((result) => [result.ruleId, result.status])).toEqual([
      ['r_asker', 'FAIL'],
    ]);
    expect(itemsOf(report, 'r_asker')).toEqual(['PASS']);
    expect(report.status).toBe('FAIL');
  });

  it('counts a second block gate that fails', () => {
    const other: CompiledRule = {
      ruleId: 'r_other',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'gate.other',
      expr: TRUE,
      gate: { hard: false, items: [{ itemId: 'i_other', messageKey: 'gate.other', expr: FALSE }] },
    };
    const report = evaluate(schemaOf([asking(TRUE), other]), { values: {} }, {});
    // Both gates fail: the asker composes its own `PASS` expression with the query's `FAIL`.
    expect(report.rules.map((result) => [result.ruleId, result.status])).toEqual([
      ['r_asker', 'FAIL'],
      ['r_other', 'FAIL'],
    ]);
    expect(itemsOf(report, 'r_asker')).toEqual(['FAIL']);
    expect(report.status).toBe('FAIL');
  });

  it('fails closed when the query would have to read a rule already in progress', () => {
    // The outer gate folds the inner one through `rule_ok`; the inner one folds every gate
    // through `no_blocking('gate')`. The graph is a genuine cycle: the inner query reaches the
    // outer gate, which is undecided because it is waiting for the inner one. The engine
    // reports the cycle instead of answering `true` over a rule it could not read.
    const report = evaluate(
      schemaOf([folding('r_inner', 'r_outer'), asking(TRUE, 'r_inner')]),
      { values: {} },
      {},
    );
    expect(report.rules.map((result) => [result.ruleId, result.status])).toEqual([
      ['r_inner', 'UNKNOWN'],
      ['r_outer', 'UNKNOWN'],
    ]);
    expect(itemsOf(report, 'r_inner')).toEqual(['UNKNOWN']);
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
    // The query is not answered `PASS` over the rule it could not decide, and the report says
    // the same thing the item does.
    expect(report.status).toBe('UNKNOWN');
  });
});
