import { describe, expect, it } from 'vitest';
import { messageKeyUses } from '../messages/slots.js';

describe('the message-slot walker', () => {
  it('does not read a root-level key as a field slot', () => {
    expect(messageKeyUses({ labelKey: 'phantom' })).toEqual([]);
  });

  it('reads a field slot at any nesting depth but at least one field', () => {
    const uses = messageKeyUses({
      fields: [
        {
          fieldId: 'f_outer',
          labelKey: 'outer.label',
          fields: [{ fieldId: 'f_inner', labelKey: 'inner.label' }],
        },
      ],
    });
    expect(uses.map((use) => [use.path, use.key])).toEqual([
      ['$.fields[0].labelKey', 'outer.label'],
      ['$.fields[0].fields[0].labelKey', 'inner.label'],
    ]);
  });

  it('admits a top-level layout node and one nested under children', () => {
    const uses = messageKeyUses({
      layout: [
        { kind: 'section', titleKey: 'top.title' },
        { kind: 'section', children: [{ kind: 'section', titleKey: 'nested.title' }] },
      ],
    });
    expect(uses.map((use) => use.key)).toEqual(['top.title', 'nested.title']);
  });

  it('reports a rule slot as binding its message arguments, whichever entry is written', () => {
    const uses = messageKeyUses({
      fields: [{ fieldId: 'f_a', labelKey: 'label.a' }],
      rules: [
        { ruleId: 'r_a', messageKey: 'rule.a', params: { n: 'f_a' } },
        { ruleId: 'r_b', messageKey: 'rule.b' },
        {
          ruleId: 'r_c',
          messageKey: 'rule.c',
          gate: { items: [{ itemId: 'i_a', messageKey: 'item.a' }] },
        },
      ],
    });
    expect(uses.map((use) => [use.key, use.params])).toEqual([
      ['label.a', 'none'],
      ['rule.a', 'optional'],
      ['rule.b', 'optional'],
      ['rule.c', 'optional'],
      ['item.a', 'optional'],
    ]);
  });
});
