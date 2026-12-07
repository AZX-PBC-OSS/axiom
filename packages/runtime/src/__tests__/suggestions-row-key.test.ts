import { describe, expect, it } from 'vitest';
import type {
  AccessEntry,
  CompiledSuggestion,
  CompiledSchema,
  EvaluationInput,
} from '@azx-pbc/axiom-runtime';
import { bindRow } from '../eval/rule/current-row.js';
import { createEvaluationState } from '../eval/rule/create-state.js';
import { withScopedDelivery } from '../eval/rule/result.js';
import { evaluateSuggestions } from '../eval/suggestions.js';
import { valueOf } from '../eval/expr/value.js';
import { evaluationInputOf, parsedAccessOf } from '../model/input.js';

/**
 * The row key one alternative is evaluated against, `RULES-6.1.3`.
 *
 * The evaluation entry takes the row as an argument rather than reading it from a mutable field
 * of the shared isolate: one verdict's row must not survive into the next reader. The scoped
 * delivery resolver has no such argument, so an array whose identity cannot name a row states the
 * read withheld rather than answering from a field-wide access rule that may permit it.
 */

const FIELDS: CompiledSchema['fields'] = [
  {
    fieldId: 'f_lines',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ],
  },
];

const SCHEMA: CompiledSchema = {
  schemaId: 'suggestions_row_key',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_lines', access: 'read_write' },
  { fieldId: 'f_key', access: 'read_write' },
  { fieldId: 'f_qty', access: 'read_write' },
];

function inputOf(values: Readonly<Record<string, unknown>>): EvaluationInput {
  return evaluationInputOf({ values }, parsedAccessOf(undefined, ACCESS));
}

const DROP_CURRENT: CompiledSuggestion = {
  labelKey: 'm.alt.drop',
  operations: [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'current' }],
};

describe('the row an alternative is evaluated against', () => {
  it('uses the row key argument, never the state field the shared isolate carries', () => {
    const state = createEvaluationState(
      SCHEMA,
      inputOf({ f_lines: [{ f_key: 'state-row', f_qty: 1 }] }),
      {},
    );
    // The isolate is reused across verdicts, so a row written into it would answer for one this
    // call never judged. The argument is the row this evaluation names.
    bindRow(state, 'state-row', true);
    expect(evaluateSuggestions(state, [DROP_CURRENT], 'argument-row').suggestions).toEqual([
      {
        labelKey: 'm.alt.drop',
        operations: [{ kind: 'removeRow', fieldId: 'f_lines', rowKey: 'argument-row' }],
      },
    ]);
  });

  it('withholds a scoped read neither the array identity nor the row in force can name', () => {
    const state = createEvaluationState(
      SCHEMA,
      inputOf({
        f_lines: [
          { f_key: 'dup', f_qty: 1 },
          { f_key: 'dup', f_qty: 2 },
        ],
      }),
      {},
    );
    // The duplicate key makes `rowKeysOf` answer `undefined`, and no row is set on the state, so
    // no row-scoped access answer can be asked. A field-wide fallback would report the read
    // deliverable; the resolver withholds.
    const elements = [valueOf({ f_key: 'dup', f_qty: 1 }), valueOf({ f_key: 'dup', f_qty: 2 })];
    const answer = state.evaluator.withItemScope('f_lines', elements, 0, () =>
      withScopedDelivery(state, () => {
        const scope = state.evaluator.scopes.at(-1);
        if (scope?.delivery === undefined) throw new Error('no delivery resolver was installed');
        return scope.delivery(0, '');
      }),
    );
    expect(answer).toEqual([]);
  });
});
