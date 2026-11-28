import { describe, expect, it } from 'vitest';
import { AxiomError } from '@azx-pbc/axiom-runtime';
import type { CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { declaredStep, rulesInStep, stepFieldsOf } from '../eval/rule/steps.js';

/**
 * Step scopes for the foldable predicates, `spec/semantics/rules-v1.md` `[RULES-1.1.12]`.
 *
 * A step is the unit an author groups rules by, so "every rule in this step passes" is derived
 * from the field placements the artifact already carries instead of a hand-written rule-id list
 * that drifts when a rule is added.
 */

function rule(ruleId: string, fieldId: string): CompiledRule {
  return {
    ruleId,
    kind: 'validate',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'msg.rule',
    expr: { kind: 'literal', domain: 'boolean', value: true },
  };
}

function schema(): CompiledSchema {
  return {
    schemaId: 'step_scope',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_a', primitive: 'string', control: 'text' },
      { fieldId: 'f_b', primitive: 'string', control: 'text' },
      { fieldId: 'f_outside', primitive: 'string', control: 'text' },
    ],
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 's_one',
            titleKey: 'step.one',
            columns: 1,
            children: [
              { kind: 'field', fieldId: 'f_a', colSpan: 1 },
              {
                kind: 'section',
                titleKey: 'section.one',
                columns: 1,
                children: [{ kind: 'field', fieldId: 'f_b', colSpan: 1 }],
              },
            ],
          },
        ],
      },
    ],
    rules: [rule('r_a', 'f_a'), rule('r_b', 'f_b'), rule('r_outside', 'f_outside')],
  };
}

describe('step scopes', () => {
  it('names every field a step places, at any nesting depth', () => {
    expect([...stepFieldsOf(schema(), 's_one')].sort()).toEqual(['f_a', 'f_b']);
  });

  it('folds exactly the rules whose targets the step places', () => {
    expect(rulesInStep(schema(), 's_one', undefined, 'rule_ok_in').map((r) => r.ruleId)).toEqual([
      'r_a',
      'r_b',
    ]);
  });

  it('excludes the asking rule, so a step gate never folds its own verdict', () => {
    const compiled = schema();
    const asking = compiled.rules?.[0];
    if (asking === undefined) throw new Error('fixture has no first rule');
    expect(rulesInStep(compiled, 's_one', asking, 'rule_ok_in').map((r) => r.ruleId)).toEqual([
      'r_b',
    ]);
  });

  it('refuses an undeclared step rather than answering over an empty set', () => {
    expect(() => rulesInStep(schema(), 's_missing', undefined, 'no_blocking_in')).toThrow(
      /no_blocking_in names layout target/,
    );
    try {
      rulesInStep(schema(), 's_missing', undefined, 'no_blocking_in');
    } catch (error) {
      expect((error as AxiomError).name).toBe('AxiomError');
      expect((error as AxiomError).code).toBe('ENGINE_ERROR');
      expect((error as AxiomError).path).toBe('s_missing');
    }
  });

  it('finds the declared step node by id', () => {
    expect(declaredStep(schema(), 's_one')).toMatchObject({ kind: 'step', stepId: 's_one' });
    expect(declaredStep(schema(), 's_missing')).toBeUndefined();
  });
});
