import { describe, expect, it } from 'vitest';
import { paintsStaticValue } from '../field-editability.js';

type Facts = Parameters<typeof paintsStaticValue>[0];

/** One binding's facts, with every decision input at its ordinary writable value. */
function binding(overrides: Partial<Facts> = {}): Facts {
  return { computation: { kind: 'none' }, access: 'read_write', mayWrite: true, ...overrides };
}

describe('whether a binding paints as static text', () => {
  it.each([
    {
      mode: 'an ordinary writable binding',
      facts: binding(),
      static: false,
    },
    {
      mode: 'a redacted binding the reader may write',
      facts: binding({ withheldReason: 'redacted' }),
      static: false,
    },
    {
      mode: 'a redacted binding the access answer refuses',
      facts: binding({ withheldReason: 'redacted', mayWrite: false }),
      static: false,
    },
    {
      mode: 'an empty write_only binding',
      facts: binding({ access: 'write_only' }),
      static: false,
    },
    {
      mode: 'a stored write_only binding the reader may write',
      facts: binding({ access: 'write_only', withheldReason: 'write_only' }),
      static: false,
    },
    {
      mode: 'a stored write_only binding the reader may not write',
      facts: binding({ access: 'write_only', withheldReason: 'write_only', mayWrite: false }),
      static: true,
    },
    {
      mode: 'a masked value',
      facts: binding({ access: 'masked', withheldReason: 'masked', mayWrite: false }),
      static: true,
    },
    {
      mode: 'a masked access whose value state has not been classified',
      facts: binding({ access: 'masked', mayWrite: false }),
      static: true,
    },
    {
      mode: 'a computed value',
      facts: binding({ computation: { kind: 'value', value: 12 } }),
      static: true,
    },
    {
      mode: 'a computed value whose outcome is withheld',
      facts: binding({ computation: { kind: 'withheld' } }),
      static: true,
    },
    {
      mode: 'a computed value whose outcome is undetermined',
      facts: binding({ computation: { kind: 'undetermined', status: 'UNKNOWN' } }),
      static: true,
    },
  ])('$mode paints static: $static', ({ facts, static: expected }) => {
    expect(paintsStaticValue(facts)).toBe(expected);
  });
});
