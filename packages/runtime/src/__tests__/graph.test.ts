import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inspectDeps, ruleContextReads, ruleOkTargets, ruleReads } from '@azx-pbc/axiom-runtime';
import type { CompiledRule, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * The derived dependency graph: the reads a rule performs, the rules a
 * gate folds, and the recalculation order a reactive engine needs
 *
 */

const path = (name: string): ExprNode => ({ kind: 'path', path: name });

function schema(rules: readonly CompiledRule[]): CompiledSchema {
  return {
    schemaId: 'test_graph_schema',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_tax', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_gross', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_date', primitive: 'date', control: 'date' },
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_points', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules,
  };
}

function compute(ruleId: string, fieldId: string, expr: ExprNode): CompiledRule {
  return { ruleId, kind: 'compute', scope: 'field', fieldId, evaluateOn: 'client', expr };
}

describe('derived reads', () => {
  it('reports a container and the member a nested read lands on', () => {
    const rule: CompiledRule = {
      ruleId: 'r_check',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.check',
      expr: {
        kind: 'compare',
        op: '>',
        args: [
          { kind: 'call', op: 'sum', args: [{ kind: 'path', path: 'f_items' }] },
          { kind: 'literal', domain: 'decimal', value: '0' },
        ],
      },
    };
    expect(ruleReads(schema([rule]), rule)).toEqual([{ fieldId: 'f_items', rowScoped: false }]);
  });

  it('reports an item-scoped read against the array and the member it read', () => {
    const rule: CompiledRule = {
      ruleId: 'r_item',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_items',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.item',
      expr: {
        kind: 'compare',
        op: '>',
        args: [path('$it.f_points'), { kind: 'literal', domain: 'integer', value: 0 }],
      },
    };
    // Reads are sorted by fieldId, then a row-scoped read before an unkeyed one.
    expect(ruleReads(schema([rule]), rule)).toEqual([
      { fieldId: 'f_items', rowScoped: false },
      { fieldId: 'f_points', rowScoped: true },
    ]);
  });

  it('does not key a nested same-array comprehension read to the outer item row', () => {
    const rule: CompiledRule = {
      ruleId: 'r_item',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_items',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.item',
      expr: {
        kind: 'call',
        op: 'sum',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'inner' },
            source: path('f_items'),
            valueExpr: path('$it.f_points'),
          },
        ],
      },
    };
    expect(ruleReads(schema([rule]), rule)).toEqual([
      { fieldId: 'f_items', rowScoped: false },
      { fieldId: 'f_points', rowScoped: false },
    ]);
  });

  it('reports every member a bare item row reads', () => {
    const rule: CompiledRule = {
      ruleId: 'r_item',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_items',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.item',
      expr: { kind: 'call', op: 'present', args: [path('$it')] },
    };
    expect(ruleReads(schema([rule]), rule)).toEqual([
      { fieldId: 'f_code', rowScoped: true },
      { fieldId: 'f_items', rowScoped: false },
      { fieldId: 'f_points', rowScoped: true },
    ]);
  });

  it('names the rules a gate folds', () => {
    const gate: CompiledRule = {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      evaluateOn: 'server',
      messageKey: 'gate.blocked',
      expr: {
        kind: 'and',
        args: [
          {
            kind: 'call',
            op: 'rule_ok',
            args: [{ kind: 'literal', domain: 'string', value: 'r_b' }],
          },
          {
            kind: 'call',
            op: 'rule_ok',
            args: [{ kind: 'literal', domain: 'string', value: 'r_a' }],
          },
        ],
      },
      gate: {
        hard: true,
        items: [
          {
            itemId: 'g_a',
            messageKey: 'gate.a',
            expr: {
              kind: 'call',
              op: 'rule_ok',
              args: [{ kind: 'literal', domain: 'string', value: 'r_c' }],
            },
          },
        ],
      },
    };
    expect(ruleOkTargets(gate)).toEqual(['r_a', 'r_b', 'r_c']);
  });
});

describe('context reads', () => {
  it('keeps a context root as a dependency rather than treating it as a field', () => {
    const rule: CompiledRule = {
      ruleId: 'r_after',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'check.after',
      expr: {
        kind: 'compare',
        op: '<=',
        args: [path('context.recordDate'), path('f_date')],
      },
    };
    const compiled = schema([rule]);
    expect(ruleContextReads(compiled, rule)).toEqual(['context.recordDate']);
    expect(ruleReads(compiled, rule)).toEqual([{ fieldId: 'f_date', rowScoped: false }]);
    const inspected = inspectDeps(compiled);
    expect(inspected.ok).toBe(true);
    if (!inspected.ok) return;
    expect(inspected.report.rules[0]?.contextReads).toEqual(['context.recordDate']);
  });
});

describe('inspectDeps', () => {
  it('orders computed fields after everything they read', () => {
    const compiled = schema([
      compute('r_gross', 'f_gross', {
        kind: 'call',
        op: '+',
        args: [path('f_total'), path('f_tax')],
      }),
      compute('r_total', 'f_total', {
        kind: 'call',
        op: 'sum',
        args: [{ kind: 'path', path: 'f_amount' }],
      }),
      compute('r_tax', 'f_tax', {
        kind: 'call',
        op: 'sum',
        args: [{ kind: 'path', path: 'f_total' }],
      }),
    ]);
    const inspected = inspectDeps(compiled);
    expect(inspected.ok).toBe(true);
    if (!inspected.ok) return;
    // A writer is placed after every computed field it reads, and ties break by fieldId so
    // one artifact has one order on every target.
    expect(inspected.report.computed.map((entry) => entry.fieldId)).toEqual([
      'f_total',
      'f_tax',
      'f_gross',
    ]);
    expect(inspected.report.computed[1]?.readsComputed).toEqual(['f_total']);
  });

  it('refuses a cycle rather than ordering it', () => {
    const compiled = schema([
      compute('r_total', 'f_total', {
        kind: 'call',
        op: 'sum',
        args: [path('f_tax')],
      }),
      compute('r_tax', 'f_tax', {
        kind: 'call',
        op: 'sum',
        args: [path('f_total')],
      }),
    ]);
    const inspected = inspectDeps(compiled);
    expect(inspected.ok).toBe(false);
    if (inspected.ok) return;
    expect(inspected.problems).toEqual([
      { code: 'CYCLE_DETECTED', fieldId: 'f_tax', ruleIds: ['r_tax', 'r_total'] },
    ]);
  });

  it('refuses two writers of one field', () => {
    const inspected = inspectDeps(
      schema([
        compute('r_a', 'f_total', { kind: 'literal', domain: 'decimal', value: '1' }),
        compute('r_b', 'f_total', { kind: 'literal', domain: 'decimal', value: '2' }),
      ]),
    );
    expect(inspected.ok).toBe(false);
    if (inspected.ok) return;
    expect(inspected.problems).toEqual([
      { code: 'DUPLICATE_WRITER', fieldId: 'f_total', ruleIds: ['r_a', 'r_b'] },
    ]);
  });

  it('refuses a container writer and a writer of one of its members', () => {
    // An artifact the compiler would refuse: the container's value carries its members, so
    // the two writers answer for one value and no order lets one own it.
    const container = compute('r_container', 'f_items', {
      kind: 'list',
      items: [],
    });
    const member: CompiledRule = {
      ruleId: 'r_member',
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_items',
      targetFieldId: 'f_points',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'integer', value: 1 },
    };
    const inspected = inspectDeps(schema([container, member]));
    expect(inspected.ok).toBe(false);
    if (inspected.ok) return;
    expect(inspected.problems).toEqual([
      { code: 'DUPLICATE_WRITER', fieldId: 'f_items', ruleIds: ['r_container', 'r_member'] },
    ]);
  });

  it('refuses a field that reads its own value', () => {
    // the direct self-dependency has no recalculation order either.
    const inspected = inspectDeps(schema([compute('r_total', 'f_total', path('f_total'))]));
    expect(inspected.ok).toBe(false);
    if (inspected.ok) return;
    expect(inspected.problems).toEqual([
      { code: 'CYCLE_DETECTED', fieldId: 'f_total', ruleIds: ['r_total'] },
    ]);
  });

  it.each(['$it.f_points', '$it', '$prev', '$next'])(
    'refuses an item-scoped writer that reads its own target through %s',
    (read) => {
      // The writer owns `f_points`, not the `f_items` container it iterates. A bare row binder
      // reads that member too, so each spelling is the same self-dependency.
      const rule: CompiledRule = {
        ruleId: 'r_item_points',
        kind: 'compute',
        scope: 'item',
        fieldId: 'f_items',
        targetFieldId: 'f_points',
        evaluateOn: 'client',
        expr: path(read),
      };
      const inspected = inspectDeps(schema([rule]));
      expect(inspected.ok).toBe(false);
      if (inspected.ok) return;
      expect(inspected.problems).toEqual([
        { code: 'CYCLE_DETECTED', fieldId: 'f_points', ruleIds: ['r_item_points'] },
      ]);
    },
  );
});

/**
 * The dependency facts are split by responsibility, and the split is held by a gate rather than
 * by a note: the public surface re-exports and decides nothing, so each rule lives in exactly one
 * module, and no module in the folder reaches another in a cycle.
 */
describe('the graph module split', () => {
  const GRAPH = join(import.meta.dirname, '../graph');

  /** A module's text with its comments removed, so prose naming a sibling is not an edge. */
  function code(file: string): string {
    return readFileSync(join(GRAPH, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//gu, '')
      .replace(/(^|[^:])\/\/[^\n]*/gu, '$1');
  }

  /** The sibling modules one module reaches, through a relative `.js` specifier. */
  function localImports(file: string): readonly string[] {
    return [...code(file).matchAll(/from '\.\/([\w-]+)\.js'/gu)].flatMap((match) =>
      match[1] === undefined ? [] : [`${match[1]}.ts`],
    );
  }

  /** Every cycle reachable from `start`, as the path that closes it. */
  function cycleFrom(start: string): readonly string[] | undefined {
    const walk = (node: string, trail: readonly string[]): readonly string[] | undefined => {
      for (const next of localImports(node)) {
        if (next === start) return [...trail, next];
        if (trail.includes(next)) continue;
        const found = walk(next, [...trail, next]);
        if (found !== undefined) return found;
      }
      return undefined;
    };
    return walk(start, [start]);
  }

  it('holds no behaviour in the public surface, only the re-exports', () => {
    const statements = code('index.ts')
      .split(';')
      .map((statement) => statement.replace(/\s+/gu, ' ').trim())
      .filter((statement) => statement !== '');

    // Every statement is `export … from './sibling.js'`; a declaration here would be a second
    // home for a rule the folder already owns.
    for (const statement of statements) {
      expect(statement).toMatch(/^export (type )?\{[^}]*\} from '\.\/[\w-]+\.js'$/u);
    }
    expect(statements.length).toBeGreaterThan(0);
  });

  it('lays the folder out as one module per concept', () => {
    expect(readdirSync(GRAPH).sort()).toEqual([
      'freeze.ts',
      'index.ts',
      'inspect.ts',
      'read-walk.ts',
      'record-index.ts',
    ]);
  });

  it('sees the edges it walks, so the cycle case cannot pass vacuously', () => {
    expect([...localImports('inspect.ts')].sort()).toEqual(['freeze.ts', 'read-walk.ts']);
    expect(localImports('read-walk.ts')).toEqual(['record-index.ts']);
    expect(localImports('record-index.ts')).toEqual([]);
  });

  it('reaches no sibling in a cycle, so a module can be read on its own', () => {
    const modules = readdirSync(GRAPH).filter((file) => file.endsWith('.ts'));
    const cycles = modules.flatMap((file) => {
      const cycle = cycleFrom(file);
      return cycle === undefined ? [] : [cycle.join(' -> ')];
    });

    expect(cycles).toEqual([]);
  });
});
