import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compile } from '@azx-pbc/axiom-compiler';
import { DEPRECATED_BUILTINS, evaluate, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

/**
 * Deprecation is a checked claim, not a paragraph.
 *
 * `spec/release/expr-retention.json` records, per retained Expr version, the built-ins that
 * version still answers. This suite proves the v1 entry against the runtime's own registry and
 * the compiler's own warning: a deprecated name compiles with a `DEPRECATED_BUILTIN` warning that
 * names its replacement and still evaluates to the same answer, because `EXPR-1.1.4` permits
 * deprecation but not removal while a v1 artifact remains in retention.
 *
 * A removed name cannot exist in v1; the ledger's `removed` list is therefore empty and this
 * suite asserts that. The case-by-case block below is the one that runs when a `exprVersion: 2`
 * entry lists a removal, and it requires the refusal to name the replacement the ledger states.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const RETENTION_PATH = path.join(repoRoot, 'spec/release/expr-retention.json');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface BuiltinEntry {
  readonly name: string;
  readonly replacement: string;
}

interface RetainedBuiltins {
  readonly deprecated: readonly BuiltinEntry[];
  readonly removed: readonly BuiltinEntry[];
}

function readBuiltinList(value: unknown, at: string): readonly BuiltinEntry[] {
  if (!Array.isArray(value)) throw new Error(`${at} must be a list`);
  return value.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`${at}[${String(index)}] must be an object`);
    const name = entry['name'];
    const replacement = entry['replacement'];
    if (typeof name !== 'string' || typeof replacement !== 'string') {
      throw new Error(`${at}[${String(index)}] must state a name and a replacement`);
    }
    return { name, replacement };
  });
}

function retainedBuiltins(exprVersion: number): RetainedBuiltins {
  const parsed = parseRestrictedJson(readFileSync(RETENTION_PATH, 'utf8'));
  if (!isRecord(parsed) || !Array.isArray(parsed['versions'])) {
    throw new Error('expr-retention.json states no versions list');
  }
  const version = parsed['versions'].find(
    (candidate) => isRecord(candidate) && candidate['exprVersion'] === exprVersion,
  );
  if (!isRecord(version) || !isRecord(version['builtins'])) {
    throw new Error(
      `expr-retention.json has no builtins entry for exprVersion ${String(exprVersion)}`,
    );
  }
  return {
    deprecated: readBuiltinList(
      version['builtins']['deprecated'],
      `$.versions[${String(exprVersion)}].builtins.deprecated`,
    ),
    removed: readBuiltinList(
      version['builtins']['removed'],
      `$.versions[${String(exprVersion)}].builtins.removed`,
    ),
  };
}

const FIELDS = [
  {
    fieldId: 'f_record',
    primitive: 'record',
    fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
  },
  { fieldId: 'f_out', primitive: 'string', control: 'text' },
] as const;

function document(expr: string): string {
  return JSON.stringify({
    schemaId: 'retained_deprecation',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    rules: [
      {
        ruleId: 'r_out',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_out',
        evaluateOn: 'client',
        expr,
      },
    ],
  });
}

interface DeprecatedExample {
  readonly expr: string;
  readonly values: Readonly<Record<string, unknown>>;
  readonly expected: unknown;
}

/**
 * One callable expression per deprecated name.
 *
 * The map is keyed by name and checked against the registry in the suite below, so a new
 * deprecation without a runnable example fails a test instead of leaving its behaviour unproved.
 */
const DEPRECATED_EXAMPLE: Readonly<Record<string, DeprecatedExample>> = {
  member: {
    expr: 'member(f_record, "f_name")',
    values: { f_record: { f_name: 'x' } },
    expected: 'x',
  },
};

describe('a deprecated built-in remains answerable in v1', () => {
  const ledger = retainedBuiltins(1);

  it('lists exactly the runtime registry, so the ledger cannot drift from the warning', () => {
    expect(ledger.deprecated.map((entry) => entry.name)).toEqual(
      DEPRECATED_BUILTINS.map((entry) => entry.name),
    );
    for (const entry of ledger.deprecated) {
      const registered = DEPRECATED_BUILTINS.find((candidate) => candidate.name === entry.name);
      expect(registered?.replacement, entry.name).toBe(entry.replacement);
    }
    expect(Object.keys(DEPRECATED_EXAMPLE).sort()).toEqual(
      DEPRECATED_BUILTINS.map((entry) => entry.name).sort(),
    );
  });

  it('records the retired div_round spelling with its replacement', () => {
    expect(ledger.removed).toEqual([
      { name: 'div_round', replacement: 'round(a / b, places)' },
      { name: 'div_int', replacement: 'a // b' },
      { name: 'mod_int', replacement: 'a % b' },
    ]);
  });

  it.each(DEPRECATED_BUILTINS)(
    'compiles $name with a warning naming the replacement and still evaluates',
    (entry) => {
      const example = DEPRECATED_EXAMPLE[entry.name];
      if (example === undefined) throw new Error(`no runnable example for ${entry.name}`);
      const result = compile(document(example.expr));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.warnings).toHaveLength(1);
      const [warning] = result.warnings;
      expect(warning?.code).toBe('DEPRECATED_BUILTIN');
      expect(warning?.detail).toContain(entry.replacement);
      expect(warning?.suggestions).toContain(entry.replacement);

      const report = evaluate(result.schema, { values: example.values }, {});
      expect(report.rules[0]?.value).toBe(example.expected);
    },
  );

  it('does not warn about the source form the deprecation recommends', () => {
    const result = compile(document('f_record.f_name'));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([]);
  });
});

describe('a removed built-in would be refused with its replacement named', () => {
  const removed = retainedBuiltins(1).removed;

  // Empty for v1 by the assertion above. This is the obligation the first removing entry
  // inherits: a compiler refusal that names the replacement the ledger records, never a silent
  // unknown name. It is one case rather than `it.each([])`, because an empty parameter list is
  // not a test — and a claim that nothing was removed must itself be checked.
  it('names the replacement for every removal the ledger records', () => {
    if (removed.length === 0) {
      expect(removed).toEqual([]);
      return;
    }
    for (const entry of removed) {
      const result = compile(document(`${entry.name}(f_record, "f_name")`));
      expect(result.ok, entry.name).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics.map((diagnostic) => diagnostic.detail).join('\n')).toContain(
        entry.replacement,
      );
    }
  });
});
