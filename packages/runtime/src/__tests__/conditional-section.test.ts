import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  describeFormState,
  evaluate,
  evaluatePresentation,
  evaluateSubmission,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, LayoutSectionView } from '@azx-pbc/axiom-runtime';

/**
 * A conditional section, `MODEL-3.1.9`.
 *
 * A section's `visibleWhen` decides whether the section is painted. A hidden section is not a
 * data-visibility rule: its fields keep their values and their submission policy, but the
 * respondent cannot repair a control the page does not show, so readiness ignores their
 * required, validate and declared-fact blockers exactly as it ignores a hidden field's.
 */

const DOCUMENT = {
  schemaId: 's_conditional_section',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_premium', primitive: 'boolean', control: 'switch' },
    {
      fieldId: 'f_notes',
      primitive: 'string',
      control: 'textarea',
      required: true,
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.premium',
      visibleWhen: 'f_premium == true',
      children: [{ kind: 'field', fieldId: 'f_notes' }],
    },
  ],
  messages: { 'layout.premium': { en: 'Premium details' } },
};

function compiled(document: unknown = DOCUMENT): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.path}: ${entry.detail}`).join('\n'));
  }
  return result.schema;
}

function premiumSection(views: ReturnType<typeof evaluatePresentation>): LayoutSectionView {
  const node = views[0];
  if (node?.kind !== 'section') throw new Error('the layout has no section');
  return node;
}

describe('a conditional section', () => {
  it('is compiled with the predicate the presentation channel evaluates', () => {
    const [section] = compiled().layout ?? [];
    expect(section?.kind).toBe('section');
    expect(section?.kind === 'section' ? section.visibleWhen : undefined).toEqual({
      kind: 'compare',
      op: '==',
      args: [
        { kind: 'path', path: 'f_premium' },
        { kind: 'literal', domain: 'boolean', value: true },
      ],
    });
  });

  it('paints neither the section nor its fields when the predicate is false', () => {
    const views = evaluatePresentation(compiled(), { values: { f_premium: false } });
    const section = premiumSection(views);
    expect(section.visible).toBe(false);
    expect(section.children[0]).toMatchObject({
      kind: 'field',
      fieldId: 'f_notes',
      visible: false,
    });
  });

  it('paints the section when the predicate is true', () => {
    const views = evaluatePresentation(compiled(), { values: { f_premium: true } });
    const section = premiumSection(views);
    expect(section.visible).toBe(true);
    expect(section.children[0]).toMatchObject({ kind: 'field', fieldId: 'f_notes', visible: true });
  });

  it('does not block readiness on a field the hidden section places', () => {
    const state = describeFormState(compiled(), { values: { f_premium: false } });
    expect(state.fields.find((field) => field.fieldId === 'f_notes')?.visible).toBe(false);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('blocks readiness on the same field when the section is shown', () => {
    const state = describeFormState(compiled(), { values: { f_premium: true } });
    expect(state.blockers).toEqual([{ kind: 'required', fieldId: 'f_notes' }]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('keeps the verdict door and the description door on one answer', () => {
    const input = { values: { f_premium: false } };
    const state = describeFormState(compiled(), input);
    const verdict = submissionVerdict(compiled(), input);
    expect(verdict.outcome).toBe(state.verdict === 'SUBMIT' ? 'SUBMIT' : 'BLOCKED');
    const boundary = evaluateSubmission(compiled(), input);
    if (boundary.outcome === 'refused') throw new Error(JSON.stringify(boundary.refusal));
    expect(boundary.report.status).toBe('PASS');
    expect(boundary.readiness.verdict).toBe('SUBMIT');
    expect(boundary.readiness.blockers).toEqual([]);
  });

  it('keeps a hidden field’s validation in the report and its value in the submission', () => {
    const schema = compiled({
      ...DOCUMENT,
      rules: [
        {
          ruleId: 'r_notes_valid',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_notes',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'msg.notes_valid',
          expr: 'false',
        },
      ],
      messages: { ...DOCUMENT.messages, 'msg.notes_valid': { en: 'Check the notes.' } },
    });
    const input = { values: { f_premium: false, f_notes: 'retain this answer' } };

    const report = evaluate(schema, input);
    expect(report.rules.find((rule) => rule.ruleId === 'r_notes_valid')?.status).toBe('FAIL');
    expect(report.status).toBe('FAIL');
    const decision = submissionVerdict(schema, input);
    expect(decision.outcome).toBe('SUBMIT');
    if (decision.outcome !== 'SUBMIT') return;
    expect(decision.form.blockers).toEqual([]);
    expect(decision.values).toEqual(input.values);
  });

  it('leaves a hidden field’s declared-fact blocker out of readiness', () => {
    const [section] = DOCUMENT.layout;
    if (section === undefined) throw new Error('the fixture declares no section');
    const schema = compiled({
      ...DOCUMENT,
      fields: [
        ...DOCUMENT.fields,
        {
          fieldId: 'f_measure',
          primitive: 'decimal',
          control: 'decimal',
          maxScale: 1,
          maxScaleMessageKey: 'msg.measure_scale',
        },
      ],
      layout: [
        {
          ...section,
          children: [...section.children, { kind: 'field', fieldId: 'f_measure' }],
        },
      ],
      messages: { ...DOCUMENT.messages, 'msg.measure_scale': { en: 'Use one decimal place.' } },
    });
    const state = describeFormState(schema, {
      values: { f_premium: false, f_notes: 'present', f_measure: '1.25' },
    });

    expect(state.fields.find((field) => field.fieldId === 'f_measure')?.visible).toBe(false);
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });
});
