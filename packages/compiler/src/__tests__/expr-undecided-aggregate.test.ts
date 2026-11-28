import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { ExpressionDeclarations } from '@azx-pbc/axiom-runtime';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import { parseExpression } from '../expr/parser.js';
import { checkExpression } from '../expr/typecheck.js';
import type { UndecidedFold } from '../expr/typecheck.js';
import { removeScratchDirs, runAxiom, scratchDocument } from './cli-harness.js';

/**
 * A hang guard for the compile each case runs, never a latency budget.
 *
 * Twenty cases each compile a document or an expression through the real compiler; the work is
 * CPU-bound and descheduled under a loaded pool, where the worst case is within a second of the
 * 5 s default. The assertions read diagnostics and artifacts, never elapsed time.
 */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS });

/**
 * A fold that is legal but decides nothing on an empty list.
 *
 * `min` and `max` answer `UNKNOWN` over an empty list, and `sum` answers `UNKNOWN` over an
 * empty list of money because money names no currency to total (`EXPR-10.2.2`, `EXPR-7.2.13`).
 * The warning names the expression, the reason and the declaration that proves the list
 * non-empty; it never refuses the document, so `ok` stays true and the artifact still
 * evaluates.
 *
 * A numeric `sum` is deliberately not warned about: a present empty list totals `0`
 * (`EXPR-6.1.9`), so that form is decided and there is nothing to repair. A declared
 * `minItems: 1` is a proof rather than a pragma: it makes the list non-empty by declaration,
 * and the warning must not fire.
 */

const DECIMAL_ITEMS = { primitive: 'decimal' } as const;
const MONEY_ITEMS = { primitive: 'money', currency: 'AUD', scale: 2 } as const;

function arrayField(
  fieldId: string,
  items: typeof DECIMAL_ITEMS | typeof MONEY_ITEMS,
  minItems?: number,
): Record<string, unknown> {
  return {
    fieldId,
    primitive: 'array',
    control: 'tags',
    items,
    rowKey: { mode: 'assigned' },
    ...(minItems === undefined ? {} : { minItems }),
  };
}

function fields(options: { readonly proven?: boolean } = {}): Record<string, unknown>[] {
  const rows = options.proven === true ? 1 : undefined;
  return [
    arrayField('f_numbers', DECIMAL_ITEMS, rows),
    arrayField('f_amounts', MONEY_ITEMS, rows),
    {
      fieldId: 'f_record',
      primitive: 'record',
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          control: 'tags',
          items: DECIMAL_ITEMS,
          rowKey: { mode: 'assigned' },
        },
      ],
    },
    { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
    {
      fieldId: 'f_money_total',
      primitive: 'money',
      currency: 'AUD',
      scale: 2,
      control: 'money',
    },
  ];
}

function documentObject(
  expr: string,
  options: { readonly target?: string; readonly proven?: boolean } = {},
): Record<string, unknown> {
  return {
    schemaId: 'undecided_aggregate',
    schemaVersion: 1,
    exprVersion: 1,
    fields: fields(options),
    rules: [
      {
        ruleId: 'r_fold',
        kind: 'compute',
        scope: 'field',
        fieldId: options.target ?? 'f_total',
        evaluateOn: 'client',
        expr,
      },
    ],
  };
}

function document(
  expr: string,
  options: { readonly target?: string; readonly proven?: boolean } = {},
): string {
  return JSON.stringify(documentObject(expr, options));
}

/** The warnings one document compile reports, requiring the compile to succeed. */
function warningsOf(
  expr: string,
  options: { readonly target?: string; readonly proven?: boolean } = {},
) {
  const result = compile(document(expr, options));
  expect(result.ok, JSON.stringify(result.ok ? [] : result.diagnostics)).toBe(true);
  if (!result.ok) throw new Error('the document did not compile');
  return result.warnings;
}

describe('sum over a possibly-empty money list', () => {
  it('warns, names the money reason and the declaration that would prove the list non-empty', () => {
    const warnings = warningsOf('sum(f_amounts)', { target: 'f_money_total' });
    expect(warnings).toHaveLength(1);
    const [warning] = warnings;
    expect(warning?.code).toBe('UNDECIDED_AGGREGATE');
    expect(warning?.path).toBe('$.rules[0].expr');
    expect(warning?.messageKey).toBe('compile.undecided_aggregate');
    expect(warning?.detail).toBe(
      '`sum` over `f_amounts` is undecided when the list is empty, because an empty list of money has no currency to total; declare `minItems: 1` on `f_amounts` if a form with no rows is impossible',
    );
    expect(warning?.offsetSource).toBe('expression');
  });

  it('keeps the compile successful and the artifact evaluating to UNKNOWN on an empty list', () => {
    const result = compile(document('sum(f_amounts)', { target: 'f_money_total' }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toHaveLength(1);
    // The warning does not change `ok`, and the artifact still runs: the empty fold answers
    // the sentinel rather than a fabricated zero.
    const report = evaluate(result.schema, { values: { f_amounts: [] } }, {});
    expect(report.rules[0]?.status).toBe('UNKNOWN');
  });
});

describe('min and max over a possibly-empty list', () => {
  it.each(['min', 'max'] as const)(
    'warns for %s, naming the expression, the reason and the declaration',
    (op) => {
      const warnings = warningsOf(`${op}(f_numbers)`);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.detail).toBe(
        `\`${op}\` over \`f_numbers\` is undecided when the list is empty, so a form with no rows would silently decide nothing; declare \`minItems: 1\` on \`f_numbers\` if this list is never empty`,
      );
    },
  );

  it.each(['min', 'max'] as const)('leaves %s successful and undecided on an empty list', (op) => {
    const result = compile(document(`${op}(f_numbers)`));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toHaveLength(1);
    expect(evaluate(result.schema, { values: { f_numbers: [] } }, {}).rules[0]?.status).toBe(
      'UNKNOWN',
    );
  });
});

describe('a list whose emptiness depends on the record', () => {
  it('names the row declaration rather than the path the author wrote', () => {
    const warnings = warningsOf('min(f_record.f_items)');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.detail).toBe(
      '`min` over `f_record.f_items` is undecided when the list is empty, so a form with no rows would silently decide nothing; declare `minItems: 1` on `f_items` if this list is never empty',
    );
  });
});

describe('a declaration that proves the list non-empty', () => {
  it.each(['min', 'max'] as const)('silences %s over a list that declares minItems: 1', (op) => {
    expect(warningsOf(`${op}(f_numbers)`, { proven: true })).toEqual([]);
  });

  it('silences sum over a money list that declares minItems: 1', () => {
    expect(warningsOf('sum(f_amounts)', { target: 'f_money_total', proven: true })).toEqual([]);
  });

  it('silences a fold over a comprehension of a list that declares minItems: 1', () => {
    expect(warningsOf('min(x in f_numbers: x)', { proven: true })).toEqual([]);
  });

  it('still warns about a filtered comprehension, whose filter may empty the list', () => {
    // The source cannot be empty, but the filter can drop every element, so the fold is still
    // undecided. Treating a filter as a proof would clear the warning on a list that is empty
    // exactly when the author's condition holds.
    expect(warningsOf('min(x in f_numbers: x if x > decimal "0")', { proven: true })).toHaveLength(
      1,
    );
  });

  it('still warns when the proof is on a different member', () => {
    // `f_record.f_items` declares no minItems while `f_numbers` does: the proof is per
    // declaration, not a property of the compile.
    const warnings = warningsOf('min(f_record.f_items)', { proven: true });
    expect(warnings).toHaveLength(1);
  });
});

describe('the repaired expression', () => {
  it('does not warn about sum, which is decided on an empty list', () => {
    expect(warningsOf('sum(f_numbers)')).toEqual([]);
  });

  it('does not warn about a numeric sum, whose empty value is a decided zero', () => {
    // `sum([])` over numbers is decimal `0` (`EXPR-10.2.2`), so the form decides; warning
    // here would send an author to repair something that already works.
    expect(warningsOf('sum(f_numbers)')).toEqual([]);
  });

  it('does not warn about a non-empty list literal', () => {
    expect(warningsOf('min([decimal "2", decimal "1"])')).toEqual([]);
  });

  it('warns without naming a declaration when the list has no declared member', () => {
    // `?? []` makes an absent list empty; the fold is still undecided on that empty list, and
    // there is no single declaration to point at.
    const warnings = warningsOf('min(f_numbers ?? [])');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.detail).toBe(
      '`min` over this list is undecided when the list is empty, so a form with no rows would silently decide nothing; aggregate a declared list that states `minItems: 1` if this list is never empty',
    );
  });
});

describe('the standalone expression compiler', () => {
  const declarations: ExpressionDeclarations = {
    fields: [
      {
        fieldId: 'f_numbers',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'decimal' },
        rowKey: { mode: 'assigned' },
      },
    ],
  };

  it('returns the same finding on warnings, at the expression root', () => {
    const result = compileExpr('min(f_numbers)', declarations);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]?.path).toBe('$');
    expect(result.warnings[0]?.code).toBe('UNDECIDED_AGGREGATE');
  });
});

describe('axiom-cli check', () => {
  afterEach(removeScratchDirs);

  it('prints the warning to stderr and still exits 0 with the document valid', async () => {
    const file = await scratchDocument('undecided.json', documentObject('min(f_numbers)'));
    const run = runAxiom(['check', file]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(': valid (schemaId undecided_aggregate');
    expect(run.stderr).toContain('$.rules[0].expr: UNDECIDED_AGGREGATE:');
    expect(run.stderr).toContain('declare `minItems: 1` on `f_numbers`');
  });
});

describe('the declaration a fold can rely on', () => {
  const itemDeclarations: ExpressionDeclarations = {
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'assigned' },
        fields: [
          {
            fieldId: 'f_scores',
            primitive: 'array',
            control: 'tags',
            items: { primitive: 'decimal' },
            rowKey: { mode: 'assigned' },
          },
        ],
      },
    ],
  };

  it('does not attribute a row member to a declaration v1 refuses minItems on', () => {
    // `$it`, `$prev` and `$next` are rebound by a comprehension, so a declaration reached
    // through them cannot be attributed to the folded list; a row member reached through `$row`
    // lives inside an array, where the declaration is refused. Neither is offered as a proof.
    const { node, offsets } = parseExpression('min($row.f_scores) > decimal "0"');
    const findings: UndecidedFold[] = [];
    checkExpression(itemDeclarations, node, offsets, {
      itemFieldId: 'f_rows',
      onUndecidedFold: (finding) => findings.push(finding),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.list).toBe('$row.f_scores');
    expect(findings[0]?.declaration).toBeUndefined();
  });
});
