import { describe, expect, it } from 'vitest';
import { declarationDiagnostics, writerComparisons } from '@azx-pbc/axiom-compiler/testing';

/**
 * The duplicate-writer check indexes the writers it has already seen.
 *
 * A document of computed columns declares one writer per field. Comparing every writer with
 * every earlier one made that check the writers squared; the index by what each writer writes,
 * and by the declarations above it, answers the same three questions — the same field, an
 * ancestor of it, a descendant of it — with a handful of map hits. The count is the writers
 * inspected, so a return to the pairwise scan fails by a number rather than a stopwatch.
 */

function documentOf(writers: number): Record<string, unknown> {
  const fields = Array.from({ length: writers }, (_unused, index) => ({
    fieldId: `f_${String(index).padStart(4, '0')}`,
    primitive: 'integer',
    control: 'integer',
    labelKey: `l_${String(index).padStart(4, '0')}`,
  }));
  const messages: Record<string, unknown> = {};
  for (let index = 0; index < writers; index += 1) {
    messages[`l_${String(index).padStart(4, '0')}`] = { en: `Field ${String(index)}` };
    messages[`m_${String(index).padStart(4, '0')}`] = { en: 'computed' };
  }
  return {
    schemaId: 'writer_scale',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields,
    messages,
    rules: Array.from({ length: writers }, (_unused, index) => {
      const target = `f_${String(index).padStart(4, '0')}`;
      return {
        ruleId: `r_${String(index).padStart(4, '0')}`,
        kind: 'compute',
        scope: 'field',
        fieldId: target,
        evaluateOn: 'client',
        messageKey: `m_${String(index).padStart(4, '0')}`,
        expr: `${target} + 1`,
      };
    }),
  };
}

describe('the duplicate-writer check is linear in the writers it weighs', () => {
  it('inspects each writer once, not each pair', () => {
    const small = documentOf(200);
    const large = documentOf(800);

    const smallBefore = writerComparisons();
    expect(declarationDiagnostics(small)).toEqual([]);
    const smallVisits = writerComparisons() - smallBefore;

    const largeBefore = writerComparisons();
    expect(declarationDiagnostics(large)).toEqual([]);
    const largeVisits = writerComparisons() - largeBefore;

    // Four times the writers is four times the visits, not sixteen.
    expect(smallVisits).toBe(200);
    expect(largeVisits).toBe(800);
  });

  it('reports every conflict shape the one-pass index must see', () => {
    // Two writers of one field, in declaration order.
    const duplicate = documentOf(2);
    const rules = duplicate['rules'];
    if (!Array.isArray(rules) || rules.length !== 2) throw new Error('the fixture lost its rules');
    const second = rules[1];
    if (typeof second !== 'object' || second === null) throw new Error('the fixture lost its rule');
    duplicate['rules'] = [rules[0], { ...second, fieldId: 'f_0000' }];
    expect(declarationDiagnostics(duplicate).map((entry) => entry.code)).toEqual([
      'DUPLICATE_WRITER',
    ]);

    // A record writer and a writer of one of its members, in both declaration orders.
    for (const containerFirst of [true, false]) {
      const document = documentOf(0);
      document['fields'] = [
        {
          fieldId: 'f_wrap',
          primitive: 'record',
          fields: [{ fieldId: 'f_inside', primitive: 'integer', control: 'integer' }],
        },
      ];
      document['messages'] = { m_one: { en: 'x' }, m_two: { en: 'x' } };
      const container = {
        ruleId: 'r_wrap',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_wrap',
        evaluateOn: 'client',
        messageKey: 'm_one',
        expr: 'null',
      };
      const member = {
        ruleId: 'r_inside',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_inside',
        evaluateOn: 'client',
        messageKey: 'm_two',
        expr: 'null',
      };
      document['rules'] = containerFirst ? [container, member] : [member, container];
      const diagnostics = declarationDiagnostics(document);
      expect(diagnostics.map((entry) => entry.code)).toEqual(['DUPLICATE_WRITER']);
      // The refusal names the second writer, which is the declaration an author can move.
      expect(diagnostics[0]?.path).toBe('$.rules[1].fieldId');
    }
  });
});
