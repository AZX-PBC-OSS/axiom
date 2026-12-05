/**
 * Attack 3 — the restricted profile is a reader, not a validator after `JSON.parse`.
 *
 * A document that `JSON.parse` would accept while dropping a conflict, polluting a prototype,
 * overflowing the stack or smuggling a non-integer number must be refused before a value
 * exists. These cases exercise each refusal as a refusal; acceptance is the failure.
 */
import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  JsonIngestError,
  canonicalizeRestricted,
  evaluateSubmission,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, JsonIngestReason } from '@azx-pbc/axiom-runtime';
import { parseScenarioSuite } from '@azx-pbc/axiom-compiler';

/** The refusal `parseRestrictedJson` gives one text, or `undefined` when it accepts it. */
function ingestRefusal(text: string): JsonIngestError | undefined {
  try {
    parseRestrictedJson(text);
    return undefined;
  } catch (cause) {
    if (cause instanceof JsonIngestError) return cause;
    throw cause;
  }
}

/** The refusal `canonicalizeRestricted` gives one value, or `undefined` when it accepts it. */
function canonicalRefusal(value: unknown): AxiomError | undefined {
  try {
    canonicalizeRestricted(value);
    return undefined;
  } catch (cause) {
    if (cause instanceof AxiomError) return cause;
    throw cause;
  }
}

/** A parsed object, checked rather than asserted. */
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`expected an object, received ${typeof value}`);
  }
  return value as Record<string, unknown>;
}

describe('duplicate member names are refused before a value exists', () => {
  it.each([
    ['{"a":1,"a":2}', 'duplicate_member'],
    ['{"a":1,"\\u0061":2}', 'duplicate_member'],
    ['{"a":1,"a":{"nested":true}}', 'duplicate_member'],
    ['{"__proto__":{"x":1},"__proto__":{"x":2}}', 'duplicate_member'],
  ] as const)('refuses %s', (text, reason) => {
    const refusal = ingestRefusal(text);
    expect(refusal?.reason).toBe(reason satisfies JsonIngestReason);
  });
});

describe('a prototype-named member is data, never a prototype', () => {
  it('keeps __proto__ as an own data member and never pollutes Object.prototype', () => {
    const parsed = record(parseRestrictedJson('{"__proto__":{"polluted":true},"a":1}'));
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.hasOwn(parsed, '__proto__')).toBe(true);
    expect(record(parsed['__proto__'])['polluted']).toBe(true);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    // The canonical text keeps the member, so a hash over it cannot silently drop the key.
    expect(canonicalizeRestricted(parsed)).toContain('__proto__');
  });

  it('keeps constructor as an own data member', () => {
    const parsed = record(parseRestrictedJson('{"constructor":{"x":1}}'));
    expect(Object.hasOwn(parsed, 'constructor')).toBe(true);
    expect(record(parsed['constructor'])['x']).toBe(1);
    expect(typeof ({} as Record<string, unknown>)['constructor']).toBe('function');
  });

  it('refuses an accessor and a sparse array at canonicalisation', () => {
    const accessor = {};
    Object.defineProperty(accessor, 'x', { get: () => 1, enumerable: true });
    expect(canonicalRefusal(accessor)?.message).toContain('accessor');
    const sparse: unknown[] = [];
    sparse[2] = 1;
    expect(canonicalRefusal(sparse)?.message).toContain('sparse');
  });
});

describe('nesting is bounded before either recursive walk reaches the stack', () => {
  it('accepts the documented bound and refuses hostile depth', () => {
    expect(ingestRefusal(`${'['.repeat(120)}${']'.repeat(120)}`)).toBeUndefined();
    const deepArray = ingestRefusal(`${'['.repeat(100_000)}${']'.repeat(100_000)}`);
    expect(deepArray?.reason).toBe('nesting');
    const deepObject = ingestRefusal(`${'{"a":'.repeat(100_000)}null${'}'.repeat(100_000)}`);
    expect(deepObject?.reason).toBe('nesting');
  });

  it('refuses a hand-built deep tree at canonicalisation instead of overflowing', () => {
    let deep: unknown = null;
    for (let index = 0; index < 20_000; index += 1) deep = [deep];
    const refusal = canonicalRefusal(deep);
    expect(refusal?.code).toBe('ENGINE_ERROR');
    expect(refusal?.message).toContain('nesting');
  });
});

describe('numbers are canonical integers or nothing', () => {
  it.each([
    ['1.0', 'integer'],
    ['1e2', 'integer'],
    ['-0', 'negative_zero'],
    ['9007199254740992', 'unsafe_integer'],
    ['999999999999999999999', 'unsafe_integer'],
    ['NaN', 'syntax'],
    ['Infinity', 'syntax'],
    ['+1', 'integer'],
    ['01', 'integer'],
  ] as const)('refuses %s', (text, reason) => {
    expect(ingestRefusal(text)?.reason).toBe(reason satisfies JsonIngestReason);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -0, 1.5])(
    'refuses %s at canonicalisation',
    (value) => {
      expect(canonicalRefusal(value)?.code).toBe('ENGINE_ERROR');
    },
  );

  it('accepts a safe integer and a legitimate negative', () => {
    expect(parseRestrictedJson('9007199254740991')).toBe(9007199254740991);
    expect(parseRestrictedJson('-7')).toBe(-7);
  });
});

describe('a lone surrogate has no canonical form', () => {
  it.each(['["\\uD800"]', '["\\uDC00"]', '{"\\uD800":1}'] as const)(
    'refuses %s at ingestion',
    (text) => {
      expect(ingestRefusal(text)?.reason).toBe('unpaired_surrogate');
    },
  );

  it('refuses a lone surrogate handed in as JavaScript text', () => {
    expect(canonicalRefusal({ text: '\uD800' })?.message).toContain('unpaired surrogate');
    expect(canonicalRefusal({ '\uDC00': 1 })?.message).toContain('unpaired surrogate');
  });

  it('accepts a genuine surrogate pair', () => {
    expect(parseRestrictedJson('["\\uD83D\\uDE00"]')).toEqual(['😀']);
  });
});

describe('a submission member named __proto__ is refused, not carried', () => {
  it('refuses a values member the artifact does not declare and never touches a prototype', () => {
    const schema: CompiledSchema = {
      schemaId: 'submission_ingestion',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_a', primitive: 'string' as const, control: 'text' as const }],
      rules: [],
    };
    const body: unknown = JSON.parse('{"values":{"__proto__":{"polluted":true},"f_a":"x"}}');
    const result = evaluateSubmission(schema, body, {});
    expect(result.outcome).toBe('refused');
    if (result.outcome === 'evaluated') return;
    expect(result.refusal.path).toBe('$.values.__proto__');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('refuses a record member named __proto__ that the declaration does not carry', () => {
    const schema: CompiledSchema = {
      schemaId: 'submission_ingestion',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rec',
          primitive: 'record' as const,
          fields: [{ fieldId: 'f_m', primitive: 'string' as const, control: 'text' as const }],
        },
      ],
      rules: [],
    };
    const body: unknown = JSON.parse('{"values":{"f_rec":{"__proto__":{"x":1}}}}');
    const result = evaluateSubmission(schema, body, {});
    expect(result.outcome).toBe('refused');
    if (result.outcome === 'evaluated') return;
    expect(result.refusal.detail).toContain('__proto__');
  });
});

describe('a scenario suite crosses the same ingestion boundary', () => {
  it('refuses a duplicate member instead of keeping the last one', () => {
    const parsed = parseScenarioSuite('{"suiteVersion":1,"suiteVersion":1,"scenarios":[]}');
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.diagnostics[0]?.code).toBe('SCENARIOS_INVALID');
    expect(parsed.diagnostics[0]?.detail).toContain('duplicate');
  });

  it('refuses a hostile nesting depth as a diagnostic, not a stack overflow', () => {
    const deep = `${'['.repeat(50_000)}${']'.repeat(50_000)}`;
    const parsed = parseScenarioSuite(deep);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.diagnostics[0]?.detail).toContain('nesting');
  });
});
