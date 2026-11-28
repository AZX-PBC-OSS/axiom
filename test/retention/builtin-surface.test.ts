import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_OPERATORS,
  DEPRECATED_BUILTINS,
  EXPR_OPERATORS,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

/**
 * The v1 name surface is a register, and the register is checked against the evaluator.
 *
 * `EXPR-1.1.4` permits additive change within v1 and forbids removal, but "additive" is only
 * meaningful against a recorded baseline. `spec/release/expr-retention.json` is that baseline:
 * every callable name v1 answers is either `current`, `deprecated` with the replacement its
 * warning names, or `removed` with the replacement its refusal names. This suite makes the
 * register total and exact, which is what separates a feature from a break:
 *
 * - a name added to the evaluator without the register moving fails here, so the author has to
 *   record the addition (and move the package version);
 * - a name that disappears from the evaluator while the register still names it fails here, so a
 *   removal cannot be laundered as a refactor.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const RETENTION_PATH = 'spec/release/expr-retention.json';

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown, at: string): readonly string[] {
  if (!Array.isArray(value)) throw new Error(`${at} must be a list`);
  return value.map((entry, index) => {
    if (typeof entry !== 'string') throw new Error(`${at}[${String(index)}] must be a string`);
    return entry;
  });
}

interface NamedEntry {
  readonly name: string;
  readonly replacement: string;
}

function namedList(value: unknown, at: string): readonly NamedEntry[] {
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

interface Surface {
  readonly current: readonly string[];
  readonly deprecated: readonly NamedEntry[];
  readonly removed: readonly NamedEntry[];
  readonly infixOperators: readonly string[];
}

function surface(): Surface {
  const parsed = parseRestrictedJson(readFileSync(path.join(repoRoot, RETENTION_PATH), 'utf8'));
  if (!isRecord(parsed) || !Array.isArray(parsed['versions'])) {
    throw new Error(`${RETENTION_PATH} states no versions list`);
  }
  const version = parsed['versions'].find(
    (candidate) => isRecord(candidate) && candidate['exprVersion'] === 1,
  );
  if (!isRecord(version) || !isRecord(version['builtins'])) {
    throw new Error(`${RETENTION_PATH} states no v1 builtins register`);
  }
  const builtins = version['builtins'];
  return {
    current: stringList(builtins['current'], '$.versions[v1].builtins.current'),
    deprecated: namedList(builtins['deprecated'], '$.versions[v1].builtins.deprecated'),
    removed: namedList(builtins['removed'], '$.versions[v1].builtins.removed'),
    infixOperators: stringList(version['infixOperators'], '$.versions[v1].infixOperators'),
  };
}

describe('the v1 name surface is registered exactly', () => {
  const registered = surface();

  it('accounts for every name the language defines, and no other', () => {
    const declared = [
      ...registered.current,
      ...registered.deprecated.map((entry) => entry.name),
      ...registered.infixOperators,
    ];
    // A name that appears without the register moving, or one the register still names after the
    // evaluator stopped answering it, moves one side of this equality.
    expect([...declared].sort()).toEqual([...EXPR_OPERATORS].sort());
    expect(new Set(declared).size, 'no name is registered twice').toBe(declared.length);
  });

  it('lists every current callable name the registry defines', () => {
    expect([...registered.current].sort()).toEqual(
      BUILTIN_OPERATORS.filter(
        (name) => !registered.deprecated.some((entry) => entry.name === name),
      ).sort(),
    );
  });

  it('names the deprecated set the compiler warns about, with the same replacement', () => {
    expect(registered.deprecated.map((entry) => entry.name).sort()).toEqual(
      DEPRECATED_BUILTINS.map((entry) => entry.name).sort(),
    );
    for (const entry of registered.deprecated) {
      const warning = DEPRECATED_BUILTINS.find((candidate) => candidate.name === entry.name);
      expect(warning?.replacement, entry.name).toBe(entry.replacement);
    }
  });

  it('records the retired spelling with the replacement its refusal names', () => {
    expect(registered.removed).toEqual([
      { name: 'div_round', replacement: 'round(a / b, places)' },
      { name: 'div_int', replacement: 'a // b' },
      { name: 'mod_int', replacement: 'a % b' },
    ]);
    for (const entry of registered.removed) {
      expect(EXPR_OPERATORS as readonly string[], entry.name).not.toContain(entry.name);
    }
  });

  it('states the infix spellings the grammar and the evaluator share', () => {
    expect([...registered.infixOperators].sort()).toEqual(
      EXPR_OPERATORS.filter(
        (name) => !(BUILTIN_OPERATORS as readonly string[]).includes(name),
      ).sort(),
    );
  });
});
