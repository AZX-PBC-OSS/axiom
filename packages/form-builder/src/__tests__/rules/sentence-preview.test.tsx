// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { RuleBuilder, defaultRuleTemplateDraft, ruleSentence } from '@azx-pbc/axiom-form-builder';
import type {
  ReadableRule,
  RuleSentenceLabels,
  RuleTemplateDraft,
} from '@azx-pbc/axiom-form-builder';
import { CONTEXT } from './fixtures.js';

afterEach(cleanup);

/** The formula template, controlled the way a host controls it. */
function FormulaHarness(): ReactElement {
  const [value, setValue] = useState<RuleTemplateDraft>({
    template: 'calculate-formula',
    fieldId: 'f_total',
    source: '',
  });
  return <RuleBuilder value={value} context={CONTEXT} onChange={setValue} />;
}

/**
 * The sentence is the surface's claim about the rule: "What this check will say" is the preview a
 * host shows above the commit button. It has to state the same values the compiled expression
 * carries, and every word of it has to be a word the host can translate.
 */
describe('a rule sentence and the rule under it', () => {
  it('states a money amount in the units the author typed, in the builder preview', () => {
    const draft = {
      ...defaultRuleTemplateDraft('check', CONTEXT),
      messageKey: 'rule.r_total',
      validation: {
        fieldId: 'f_total',
        operator: 'equals' as const,
        operand: { kind: 'value' as const, text: '10.50' },
      },
    };
    render(
      <RuleBuilder value={draft} context={CONTEXT} messageKey="rule.r_total" onChange={() => {}} />,
    );
    // AUD, scale 2: the author typed ten dollars fifty, so the sentence must state major units.
    const sentence = document.querySelector('.axb-rule-preview__sentence')?.textContent ?? '';
    expect(sentence).toContain('10.50');
    expect(sentence).not.toContain('1050');
  });

  it('states a money amount in the units the author typed, in the stored rule a list reads', () => {
    const rule: ReadableRule = {
      ruleId: 'r_total',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_total',
      expr: 'f_total == money { "minor": "1050", "currency": "AUD", "scale": 2 }',
      messageKey: 'rule.r_total',
      severity: 'block',
    };
    const sentence = ruleSentence(rule, CONTEXT);
    expect(sentence).toContain('10.50');
    expect(sentence).not.toContain('1050');
  });

  it('takes every word of the presence predicate from the host catalogue', () => {
    // A host localises a sentence by passing its own catalogue. Every member below is the host's
    // German; a sentence that still reads English names a member the package never routed.
    const german = {
      and: 'und',
      or: 'oder',
      not: 'nicht',
      always: 'immer',
      advanced: 'Eine Bedingung, die dieser Editor nicht zeigen kann',
      listAnd: (items: readonly string[]) => items.join(', '),
      operator: {
        equals: 'ist gleich',
        not_equals: 'ist nicht gleich',
        greater_than: 'ist groesser als',
        less_than: 'ist kleiner als',
        greater_or_equal: 'ist groesser oder gleich',
        less_or_equal: 'ist kleiner oder gleich',
        contains: 'enthaelt',
        starts_with: 'beginnt mit',
        ends_with: 'endet mit',
      },
      required: (field: string) => `${field} ist erforderlich`,
      requiredWhen: (field: string, condition: string) =>
        `${field} ist erforderlich, wenn ${condition}`,
      visibleAlways: (fields: string) => `${fields} immer zeigen`,
      visibleWhen: (fields: string, condition: string) => `${fields} zeigen, wenn ${condition}`,
      hiddenWhen: (fields: string, condition: string) => `${fields} verbergen, wenn ${condition}`,
      calculateTotal: (field: string, column: string, table: string) =>
        `${field} als Summe von ${column} in ${table}`,
      calculateCount: (field: string, table: string, condition: string) =>
        `${field} als Anzahl in ${table}, wenn ${condition}`,
      calculateAny: (field: string, table: string, condition: string) =>
        `${field} als mindestens eine Zeile in ${table}, wenn ${condition}`,
      calculateAll: (field: string, table: string, condition: string) =>
        `${field} als alle Zeilen in ${table}, wenn ${condition}`,
      calculateFormula: (field: string, source: string) => `${field} als ${source}`,
      check: (condition: string) => `Pruefe ${condition}`,
      unique: (column: string, table: string) => `Kein doppelter Wert in ${column} in ${table}`,
      gate: (conditions: readonly string[]) => `Senden gesperrt bis ${conditions.join(' und ')}`,
      gateWhen: (conditions: readonly string[], activeWhen: string) =>
        `Senden gesperrt bis ${conditions.join(' und ')}, wenn ${activeWhen}`,
      screen: (field: string | undefined, condition: string) =>
        `Warnung${field === undefined ? '' : ` zu ${field}`}, wenn ${condition}`,
      enable: (field: string, condition: string) => `${field} beantwortbar, wenn ${condition}`,
      default: (field: string, source: string) => `${field} beginnt bei ${source}`,
      isNot: (operand: string) => `ist nicht ${operand}`,
      isEmpty: (operand: string) => `${operand} ist leer`,
      isNotEmpty: (operand: string) => `${operand} ist nicht leer`,
      isBetween: (value: string, lower: string, upper: string) =>
        `${value} liegt zwischen ${lower} und ${upper}`,
      isOneOf: (value: string, candidates: string) => `${value} ist eines von ${candidates}`,
      isNotOneOf: (value: string, candidates: string) => `${value} ist keines von ${candidates}`,
      matches: (value: string, pattern: string) => `${value} entspricht dem Muster ${pattern}`,
      noDuplicate: (column: string, table: string) =>
        `Kein doppelter Wert in ${column} in ${table}`,
    } satisfies RuleSentenceLabels;
    // `is_empty` is the first operator the check template offers, so this is the sentence of a
    // brand new check, not an exotic one. A repair adds the catalogue member the positive branch
    // reads (the negative one already reads `isNot`) and this host's German for it.
    expect(
      ruleSentence(
        {
          ruleId: 'r_name',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_name',
          expr: 'empty(f_name)',
          messageKey: 'rule.r_name',
        },
        CONTEXT,
        german,
      ),
    ).toBe('Pruefe Name ist leer');
  });

  it('does not re-announce the whole preview on every keystroke', () => {
    render(<FormulaHarness />);
    const preview = document.querySelector('[role="status"]');
    const seen = new Set<string>();
    const textarea = screen.getByLabelText('Formula');
    for (const text of ['f', 'f_', 'f_t']) {
      fireEvent.change(textarea, { target: { value: text } });
      seen.add(preview?.textContent ?? '');
    }
    // A polite live region announces what changed inside it; when the region's text is rewritten
    // on every keystroke the reader hears the whole block again per character.
    expect(seen.size).toBeLessThan(3);
  });
});
