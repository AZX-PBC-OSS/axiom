/**
 * A manual scale benchmark: 500 declared fields, a 12-rule item form and a simple
 * aggregate, over 20 and 30,000 rows.
 *
 * It is not a test: wall-clock numbers are indicative, and the assertions it does make are
 * counts — decisions produced, diagnostics raised, canonicalisations performed, AST visits
 * against the published budget, and a coarse heap ceiling — so a regression fails a budget
 * rather than a stopwatch. Run it with `pnpm exec tsx examples/engine-node/src/bench.ts`
 * after `pnpm typecheck` has built the packages; `AXIOM_BENCH_ROWS=20000` narrows the large
 * run.
 */
import {
  artifactBehaviour,
  canonicalizeOwned,
  evaluate,
  evaluationBudget,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import { restrictedCanonicalizations, wireValidations } from '@azx-pbc/axiom-runtime/testing';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

const SCALAR_FIELDS = 500;
const ITEM_RULES = 12;
const SMALL_ROWS = 20;
const LARGE_ROWS = Number(process.env['AXIOM_BENCH_ROWS'] ?? '30000');
const FIELD_RULES = 8;

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const literal = (value: number | string, domain: 'integer' | 'decimal'): ExprNode => ({
  kind: 'literal',
  domain,
  value,
});
const compare = (op: '>=' | '>', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});

function scalarFields(): readonly CompiledField[] {
  return Array.from({ length: SCALAR_FIELDS }, (_, index) => ({
    fieldId: `f_${String(index).padStart(3, '0')}`,
    primitive: 'decimal' as const,
    control: 'decimal' as const,
  }));
}

function rowsField(): CompiledField {
  return {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    ],
  };
}

/** One item predicate: a fixed shape whose visit count the benchmark can state exactly. */
function itemPredicate(offset: number): ExprNode {
  return {
    kind: 'and',
    args: [
      compare('>=', path('$it.f_qty'), literal(offset % 7, 'integer')),
      compare('>', path('$it.f_amount'), literal('0', 'decimal')),
      compare('>=', path('$it.f_qty'), literal(-1, 'integer')),
    ],
  };
}

function rules(): readonly CompiledRule[] {
  const itemRules = Array.from(
    { length: ITEM_RULES },
    (_, index): CompiledRule => ({
      ruleId: `r_item_${String(index)}`,
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.qty_positive',
      expr: itemPredicate(index),
    }),
  );
  const aggregate: CompiledRule = {
    ruleId: 'r_sum',
    kind: 'validate',
    scope: 'array',
    fieldId: 'f_rows',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.sum_positive',
    expr: compare(
      '>=',
      {
        kind: 'call',
        op: 'sum',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'x' },
            source: path('f_rows'),
            valueExpr: path('x.f_amount'),
          },
        ],
      },
      literal('0', 'decimal'),
    ),
  };
  const fieldRules = Array.from(
    { length: FIELD_RULES },
    (_, index): CompiledRule => ({
      ruleId: `r_field_${String(index)}`,
      kind: 'validate',
      scope: 'field',
      fieldId: `f_${String(index).padStart(3, '0')}`,
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.amount_positive',
      expr: compare('>', path(`f_${String(index).padStart(3, '0')}`), literal('0', 'decimal')),
    }),
  );
  return [...itemRules, aggregate, ...fieldRules];
}

function artifact(): CompiledSchema {
  return {
    schemaId: 'bench_scale',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [...scalarFields(), rowsField()],
    rules: rules(),
  };
}

function rows(count: number): readonly Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => ({
    f_row_key: `r_${String(index)}`,
    f_qty: index % 9,
    f_amount: String((index % 13) + 1),
  }));
}

function input(count: number): EvaluationInput {
  const values: Record<string, unknown> = { f_rows: rows(count) };
  for (let index = 0; index < FIELD_RULES; index += 1) {
    values[`f_${String(index).padStart(3, '0')}`] = '1';
  }
  return { values };
}

/** The nodes a subtree visits once. */
function nodeCount(node: ExprNode): number {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return 1;
    case 'list':
      return 1 + node.items.reduce((total, item) => total + nodeCount(item), 0);
    case 'comprehension':
      return (
        1 +
        nodeCount(node.source) +
        (node.valueExpr === undefined ? 0 : nodeCount(node.valueExpr)) +
        (node.predicate === undefined ? 0 : nodeCount(node.predicate))
      );
    default:
      return 1 + node.args.reduce((total, arg) => total + nodeCount(arg), 0);
  }
}

/** The visits an expression makes when it folds `count` elements once. */
function visitsOver(node: ExprNode, count: number): number {
  switch (node.kind) {
    case 'literal':
    case 'path':
      return 1;
    case 'list':
      return 1 + node.items.reduce((total, item) => total + visitsOver(item, count), 0);
    case 'comprehension': {
      const perElement =
        (node.valueExpr === undefined ? 0 : nodeCount(node.valueExpr)) +
        (node.predicate === undefined ? 0 : nodeCount(node.predicate));
      return 1 + nodeCount(node.source) + perElement * count;
    }
    default:
      return 1 + node.args.reduce((total, arg) => total + visitsOver(arg, count), 0);
  }
}

/** The AST visits one rule makes over `count` rows. */
function visitsOf(rule: CompiledRule, count: number): number {
  return rule.scope === 'item' ? nodeCount(rule.expr) * count : visitsOver(rule.expr, count);
}

function millis(work: () => void): number {
  const started = process.hrtime.bigint();
  work();
  return Number(process.hrtime.bigint() - started) / 1e6;
}

interface Phase {
  readonly ms: number;
  readonly canonicalisations: number;
  readonly validations: number;
}

function phase(work: () => void): Phase {
  const before = restrictedCanonicalizations();
  const beforeValidations = wireValidations();
  const ms = millis(work);
  return {
    ms,
    canonicalisations: restrictedCanonicalizations() - before,
    validations: wireValidations() - beforeValidations,
  };
}

function measure(count: number): void {
  const compiled = artifact();
  const record = input(count);
  const method = evaluationBudget(count, (compiled.rules ?? []).length);
  const expectedDecisions = count * ITEM_RULES + 1 + FIELD_RULES;
  const plannedVisits = (compiled.rules ?? []).map((rule) => visitsOf(rule, count));
  const totalPlannedVisits = plannedVisits.reduce((total, visits) => total + visits, 0);
  const arrayMembers = rowsField().fields?.length ?? 0;
  const heapBefore = process.memoryUsage().heapUsed;

  // The first evaluation builds the schema's derived indexes and hashes; the timed one runs
  // against the cached preparation.
  evaluate(compiled, record, {});
  const prepare = phase(() => {
    artifactBehaviour(artifact());
  });

  let report = evaluate(compiled, record, {});
  const evaluatePhase = phase(() => {
    report = evaluate(compiled, record, {});
  });
  const hashPhase = phase(() => {
    canonicalizeOwned(report);
  });
  const submission = phase(() => {
    exportSubmission(compiled, record, {});
  });

  const heapGrowth = process.memoryUsage().heapUsed - heapBefore;
  const unknown = report.rules.filter((result) => result.status === 'UNKNOWN').length;
  const diagnostics = report.diagnostics.map((diagnostic) => diagnostic.code);

  console.log(
    JSON.stringify(
      {
        rows: count,
        rules: compiled.rules?.length ?? 0,
        fields: compiled.fields.length,
        resultEntries: report.rules.length,
        expectedDecisions,
        unknown,
        diagnostics,
        reportHash: report.reportHash,
        ms: {
          prepare: Number(prepare.ms.toFixed(2)),
          evaluate: Number(evaluatePhase.ms.toFixed(2)),
          hash: Number(hashPhase.ms.toFixed(2)),
          submission: Number(submission.ms.toFixed(2)),
        },
        // The seal's own entry: RFC 8785 *text* of the report body. The digest is SHA-256 over
        // that text and is paid inside the evaluate phase's seal, not here. It no longer pays
        // the profile copy a consumer of `canonicalizeRestricted` pays, so this share is the
        // floor the report contract sets rather than the defence around it.
        hashShareOfEvaluate: Number((hashPhase.ms / evaluatePhase.ms).toFixed(3)),
        canonicalisations: {
          prepare: prepare.canonicalisations,
          evaluate: evaluatePhase.canonicalisations,
          hash: hashPhase.canonicalisations,
          submission: submission.canonicalisations,
        },
        // The values a pass copies and checks. Twelve item rules and an aggregate read the
        // same array; the submission is validated once for the pass, so this count does not
        // move with the number of readers.
        validations: {
          evaluate: evaluatePhase.validations,
          submission: submission.validations,
        },
        budget: {
          perRule: method.perRule,
          total: method.total,
          elements: method.elements,
          maxRuleVisits: Math.max(...plannedVisits),
          totalVisits: totalPlannedVisits,
        },
        heapGrowthBytes: heapGrowth,
      },
      null,
      2,
    ),
  );

  // Count gates. These are properties of the artifact and the engine, not of the machine:
  // a decision lost to a budget, a store called per row instead of once, a canonicalisation
  // added back to the hot path, or a report that grew a second copy all fail here.
  if (unknown !== 0) {
    throw new Error(`${String(unknown)} results are UNKNOWN at ${String(count)} rows`);
  }
  if (diagnostics.length !== 0) {
    throw new Error(`${String(diagnostics.length)} diagnostics at ${String(count)} rows`);
  }
  if (report.rules.length !== expectedDecisions) {
    throw new Error(
      `${String(report.rules.length)} results, expected ${String(expectedDecisions)}`,
    );
  }
  // The seal hashes the engine's own body through the trusted entry, so a pass canonicalises
  // nothing as untrusted input. A restricted canonicalisation here is the defensive copy
  // coming back, which this gate fails at every row count.
  if (evaluatePhase.canonicalisations > 0) {
    throw new Error(
      `${String(evaluatePhase.canonicalisations)} canonicalisations in one evaluation`,
    );
  }
  // Twelve item rules and an aggregate read the same array, so the pass validates the
  // submitted rows once: the count is the array's members plus the row list itself. A
  // regression that re-validates per reader multiplies it by the number of readers.
  const validationCeiling = (arrayMembers + 2) * count + SCALAR_FIELDS + FIELD_RULES;
  if (evaluatePhase.validations > validationCeiling) {
    throw new Error(
      `${String(evaluatePhase.validations)} wire validations over a ${String(validationCeiling)} ceiling at ${String(count)} rows`,
    );
  }
  if (Math.max(...plannedVisits) > method.perRule) {
    throw new Error(
      `one rule plans ${String(Math.max(...plannedVisits))} visits over a ${String(method.perRule)} allowance`,
    );
  }
  if (totalPlannedVisits > method.total) {
    throw new Error(
      `the pass plans ${String(totalPlannedVisits)} visits over a ${String(method.total)} ceiling`,
    );
  }
  if (count > method.elements) {
    throw new Error(`${String(count)} rows exceed the ${String(method.elements)}-element cap`);
  }
  // The hash phase uses the seal's own entry, which validates nothing: one report hash is one
  // canonical text and one digest, and the restricted entry — the copy that proves the profile
  // for an untrusted value — must not appear on this path.
  if (hashPhase.canonicalisations !== 0) {
    throw new Error(
      `${String(hashPhase.canonicalisations)} restricted canonicalisations for one report hash`,
    );
  }
  if (prepare.canonicalisations > (compiled.rules?.length ?? 0) + 2) {
    throw new Error(
      `${String(prepare.canonicalisations)} canonicalisations to hash ${String(compiled.rules?.length ?? 0)} rules`,
    );
  }
  // A coarse retained-memory ceiling: the report itself is one entry per rule per row, and
  // the hash copies it once. Measured growth at 30k rows is about 500 MB; this fails a
  // regression that keeps a second report or an unbounded per-row cache.
  const heapCeiling = 1_000_000_000;
  if (heapGrowth > heapCeiling) {
    throw new Error(
      `${String(heapGrowth)} bytes of heap growth over a ${String(heapCeiling)} ceiling`,
    );
  }
}

measure(SMALL_ROWS);
measure(LARGE_ROWS);
