import { readFileSync } from 'node:fs';
import path from 'node:path';
import { builtinArity } from '@azx-pbc/axiom-compiler/testing';
import {
  ARITHMETIC_OPERATORS,
  BUILTIN_OPERATORS,
  COMPARISON_OPERATORS,
} from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';
import { EXPR_PRECEDENCE, EXPR_SPELLING_ROWS } from '../../tools/llms-txt.js';

/**
 * The frozen grammar is an artifact, and this is the gate that keeps it one.
 *
 * `spec/grammar/expr-v1.ebnf` is published as the language's grammar. A publication is only worth
 * something if it cannot drift from the code: a built-in added to `BUILTIN_OPERATORS` without a
 * production would leave the published grammar describing a language this build no longer speaks,
 * and a production naming a name the registry does not have would describe one it never spoke.
 *
 * The arity in each production is compared with the typechecker's own table through
 * `@azx-pbc/axiom-compiler/testing`, so the grammar's `expression, expression` is the same width
 * the compiler enforces, not a second opinion that happens to match today.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');
const GRAMMAR_PATH = 'spec/grammar/expr-v1.ebnf';

interface Production {
  readonly name: string;
  readonly rhs: string;
}

function isProductionName(name: string): boolean {
  return /^[A-Za-z][A-Za-z0-9-]*$/.test(name);
}

/** The production lines, with their right-hand sides, and comments left where they are. */
function productions(): readonly Production[] {
  const source = readFileSync(path.join(repoRoot, GRAMMAR_PATH), 'utf8');
  return source
    .split('\n')
    .map((line) => /^([A-Za-z][A-Za-z0-9-]*)\s*=\s*(.*)$/.exec(line))
    .flatMap((match) => {
      if (match === null) return [];
      const name = match[1];
      const rhs = match[2];
      if (name === undefined || rhs === undefined || !isProductionName(name)) return [];
      return [{ name, rhs }];
    });
}

/** One built-in production's name and the width its right-hand side states. */
interface BuiltinProduction {
  readonly production: string;
  readonly name: string;
  readonly min: number;
  readonly max: number | undefined;
}

/**
 * The width a built-in production states.
 *
 * An operand outside `[...]` or `{...}` is required. An optional group adds one. A repetition is
 * variadic, and the only variadic built-in states its ceiling in the production's comment because
 * plain EBNF has no upper-bounded repetition; the comment is the statement the gate reads.
 */
function widthOf(production: string, rhs: string): { min: number; max: number | undefined } {
  const body = rhs.replace(/\(\*.*?\*\)/g, '');
  const optional = /\[([^\]]*)\]/g;
  const repeated = /\{([^}]*)\}/g;
  let optionalCount = 0;
  for (const match of body.matchAll(optional)) {
    optionalCount += (match[1] ?? '').match(/\bexpression\b/g)?.length ?? 0;
  }
  const repeatedBody = [...body.matchAll(repeated)].map((match) => match[1] ?? '').join(' ');
  const requiredBody = body.replace(optional, ' ').replace(repeated, ' ');
  const min = requiredBody.match(/\bexpression\b/g)?.length ?? 0;
  const optionalExpressions = optionalCount;
  if (/\bexpression\b/.test(repeatedBody)) {
    const bound = /(\d+)\.\.(\d+)\s+operands/.exec(rhs);
    if (bound === null) {
      throw new Error(
        `${production}: a variadic production must state its ceiling as \`(* min..max operands *)\``,
      );
    }
    return { min, max: Number(bound[2]) };
  }
  return { min, max: min + optionalExpressions };
}

function builtinProductions(): readonly BuiltinProduction[] {
  return productions().flatMap(({ name, rhs }) => {
    const match = /^builtin-([a-z0-9-]+)$/.exec(name);
    if (match === null) return [];
    const terminal = /^"([a-z0-9_]+)"/.exec(rhs);
    if (terminal === null) throw new Error(`${name}: the production names no built-in`);
    const builtin = terminal[1] ?? '';
    const { min, max } = widthOf(name, rhs);
    return [{ production: name, name: builtin, min, max }];
  });
}

/** The alternatives inside one production, as its quoted terminals. */
function alternatives(name: string): readonly string[] {
  const found = productions().find((production) => production.name === name);
  if (found === undefined) throw new Error(`${GRAMMAR_PATH} states no \`${name}\` production`);
  return [...found.rhs.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? '');
}

/** The source line one production starts on, comment included. */
function productionLine(name: string): string {
  const source = readFileSync(path.join(repoRoot, GRAMMAR_PATH), 'utf8');
  const line = source.split('\n').find((candidate) => new RegExp(`^${name}\\s*=`).test(candidate));
  if (line === undefined) throw new Error(`${GRAMMAR_PATH} states no \`${name}\` production`);
  return line;
}

/** The rungs of the ladder, in the order the descent reaches them, from `expression` down. */
function descentLadder(): readonly string[] {
  const rungs: string[] = [];
  let name = 'expression';
  for (;;) {
    const production = productions().find((candidate) => candidate.name === name);
    if (production === undefined) throw new Error(`${GRAMMAR_PATH} states no \`${name}\` body`);
    const next = /^([A-Za-z][A-Za-z0-9-]*)/.exec(production.rhs)?.[1];
    if (next === undefined || next === 'primary') break;
    rungs.push(next);
    name = next;
  }
  return [...rungs].reverse();
}

/** The operators one rung repeats, with its explanatory comment removed first. */
function rungOperators(production: string): readonly string[] {
  if (production === 'comparison') return [...alternatives('comparisonOp')].sort();
  const found = productions().find((candidate) => candidate.name === production);
  if (found === undefined) throw new Error(`${GRAMMAR_PATH} states no \`${production}\` body`);
  const body = found.rhs.replace(/\(\*.*?\*\)/g, '');
  return [...new Set([...body.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? ''))].sort();
}

/** One production's RHS with explanatory comments stripped. */
function productionBody(name: string): string {
  const found = productions().find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`${GRAMMAR_PATH} states no \`${name}\` production`);
  return found.rhs.replace(/\(\*.*?\*\)/g, '');
}

/** Non-terminals from `names` referenced in a production RHS (excluding comments and terminals). */
function referencedProductions(rhs: string, names: ReadonlySet<string>): readonly string[] {
  const body = rhs.replace(/\(\*.*?\*\)/g, ' ').replace(/"[^"]*"/g, ' ');
  return [...body.matchAll(/\b[A-Za-z][A-Za-z0-9-]*\b/g)]
    .map((match) => match[0])
    .filter((token) => names.has(token));
}

/** Structural (non-builtin) productions reachable from `expression`. */
function reachableStructural(): ReadonlySet<string> {
  const byName = new Map(
    productions()
      .filter((production) => !production.name.startsWith('builtin-'))
      .map((production) => [production.name, production.rhs]),
  );
  const names = new Set(byName.keys());
  const visited = new Set<string>();
  const queue = ['expression'];
  while (queue.length > 0) {
    const current = queue.pop();
    if (current === undefined || visited.has(current)) continue;
    visited.add(current);
    const rhs = byName.get(current);
    if (rhs === undefined) continue;
    for (const ref of referencedProductions(rhs, names)) {
      if (!visited.has(ref)) queue.push(ref);
    }
  }
  return visited;
}

/** Quoted terminals declared across all structural (non-builtin) production bodies. */
function structuralTerminals(): ReadonlySet<string> {
  const terminals = new Set<string>();
  for (const production of productions()) {
    if (production.name.startsWith('builtin-')) continue;
    const body = production.rhs.replace(/\(\*.*?\*\)/g, '');
    for (const match of body.matchAll(/"([^"]+)"/g)) {
      if (match[1] !== undefined) terminals.add(match[1]);
    }
  }
  return terminals;
}

describe('the frozen Expr v1 grammar', () => {
  it('has one production per line, each terminated, and names the parser’s own structural rules', () => {
    const source = readFileSync(path.join(repoRoot, GRAMMAR_PATH), 'utf8');
    for (const line of source.split('\n')) {
      if (line.trim() === '' || line.trimStart().startsWith('(*')) continue;
      // A continuation line (an alternative under a rule) is allowed; every one ends in `;` on its
      // final alternative. The check is that no line starts a production without terminating it.
      const statement = line.replace(/\(\*.*?\*\)/g, '').trimEnd();
      if (/^[A-Za-z][A-Za-z0-9-]*\s*=/.test(statement)) {
        expect(statement.endsWith(';') || statement.endsWith('|'), line).toBe(true);
      }
    }
    const names = new Set(productions().map((production) => production.name));
    for (const expected of [
      'expression',
      'coalesce',
      'disjunction',
      'conjunction',
      'conditional',
      'comparison',
      'additive',
      'multiplicative',
      'power',
      'unary',
      'primary',
      'call',
      'path',
      'list',
      'comprehension',
      'typedLiteral',
    ]) {
      expect(names.has(expected), expected).toBe(true);
    }
  });

  it('states exactly one production per built-in the registry defines', () => {
    const productionsFound = builtinProductions();
    const names = productionsFound.map((production) => production.name);
    expect([...names].sort()).toEqual([...BUILTIN_OPERATORS].sort());
    // No duplicate: one name, one production.
    expect(new Set(names).size).toBe(names.length);
  });

  it('states the arity the typechecker enforces for every built-in', () => {
    for (const production of builtinProductions()) {
      const arity = builtinArity(production.name as (typeof BUILTIN_OPERATORS)[number]);
      expect(arity.min, `${production.name} minimum`).toBe(production.min);
      expect(arity.max, `${production.name} maximum`).toBe(production.max);
    }
  });

  it('names only operators the registry defines, in both infix families', () => {
    // `=`, `===`, `<>` and `!==` are accepted spellings of `==` and `!=`, not new node operators:
    // the compiled-set registries below are the AST surface, and the published grammar states the
    // source spellings that lower onto it.
    const comparisonAliases = ['=', '===', '<>', '!=='];
    expect([...alternatives('comparisonOp')].sort()).toEqual(
      [...COMPARISON_OPERATORS, ...comparisonAliases].sort(),
    );
    for (const alias of comparisonAliases) {
      expect(COMPARISON_OPERATORS as readonly string[], alias).not.toContain(alias);
    }

    const arithmetic = new Set(
      ['additive', 'multiplicative', 'unary'].flatMap((production) =>
        alternatives(production).filter((terminal) =>
          (ARITHMETIC_OPERATORS as readonly string[]).includes(terminal),
        ),
      ),
    );
    expect([...arithmetic].sort()).toEqual([...ARITHMETIC_OPERATORS].sort());
  });

  it('reaches every structural production from expression and admits chained method receivers', () => {
    const structural = productions()
      .filter((production) => !production.name.startsWith('builtin-'))
      .map((production) => production.name);
    const reachable = reachableStructural();
    const orphaned = structural.filter((name) => !reachable.has(name));
    expect(orphaned, 'orphaned structural productions').toEqual([]);

    const primary = productionBody('primary');
    for (const expected of ['methodCall', 'methodProperty', '"None"', '"nil"']) {
      expect(primary, `primary must state ${expected}`).toContain(expected);
    }
    expect(productionBody('methodCall'), 'methodCall must chain').toContain('methodCall');
    expect(productionBody('methodProperty'), 'methodProperty must chain off methodCall').toContain(
      'methodCall',
    );
  });

  it('derives every accepted spelling published in EXPR_SPELLING_ROWS', () => {
    const source = readFileSync(path.join(repoRoot, GRAMMAR_PATH), 'utf8');
    const terminals = structuralTerminals();
    for (const { written } of EXPR_SPELLING_ROWS) {
      // Method call spelling such as `f_s.trim()` or `f_s.startsWith("a")`.
      const methodMatch = /\.([A-Za-z_][A-Za-z0-9_]*)\(/.exec(written);
      if (methodMatch?.[1] !== undefined) {
        expect(source, `${written}: method map must name ${methodMatch[1]}`).toContain(
          methodMatch[1],
        );
        expect(productionBody('methodCall')).toContain('"." IDENT "("');
        continue;
      }
      // Property spelling such as `f_s.length`.
      const propertyMatch = /\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(written);
      if (propertyMatch?.[1] !== undefined) {
        expect(alternatives('methodProperty'), `${written}: property terminal`).toContain(
          propertyMatch[1],
        );
        continue;
      }
      // Spreadsheet connective calls such as `AND(f_a, f_b)`.
      const connectiveMatch = /^(AND|OR|NOT)\(/.exec(written);
      if (connectiveMatch?.[1] !== undefined) {
        expect(source, `${written}: accepted spellings must name ${connectiveMatch[1]}`).toContain(
          connectiveMatch[1],
        );
        continue;
      }
      // Every remaining spelling introduces an operator or keyword terminal; strip string
      // literals, sample field paths (`f_*`), and numbers so every spelling token is checked
      // directly against the grammar's quoted terminals.
      const stripped = written
        .replace(/"[^"]*"/g, ' ')
        .replace(/\bf_[a-z_]+\b/g, ' ')
        .replace(/\b\d+\b/g, ' ');
      const spellingTokens = [
        ...stripped.matchAll(/===|!==|==|!=|<>|<=|>=|\*\*|\/\/|\?\?|&&|\|\||[=<>?:^!]|[A-Za-z_]+/g),
      ].map((match) => match[0]);
      expect(spellingTokens.length, `${written}: expected at least one terminal`).toBeGreaterThan(
        0,
      );
      for (const token of spellingTokens) {
        expect(terminals.has(token), `${written}: grammar must state terminal "${token}"`).toBe(
          true,
        );
      }
    }
  });

  it('plants the failure the gate exists for: a built-in the grammar does not state', () => {
    // The set comparison above is what fails. This case states the shape of that failure without
    // editing the published file: a registry entry absent from the grammar's names is reported.
    const grammarNames = new Set(builtinProductions().map((production) => production.name));
    const planted = [...BUILTIN_OPERATORS, 'not_a_builtin'];
    expect(planted.filter((name) => !grammarNames.has(name))).toEqual(['not_a_builtin']);
  });

  it('states the ladder docs/llms.txt prints, rung for rung, with the same operators', () => {
    // `docs/llms.txt` names the precedence ladder as an exported constant the generator reads.
    // The grammar is the source of that ladder: deriving the rungs, their repeated operators and
    // the associativity each line's comment states proves the page cannot hand an author a
    // reading the parser does not implement.
    expect(EXPR_PRECEDENCE.map((rung) => rung.production)).toEqual(descentLadder());
    for (const rung of EXPR_PRECEDENCE) {
      expect([...rung.operators].sort(), rung.production).toEqual(rungOperators(rung.production));
      const line = productionLine(rung.production);
      if (rung.production === 'unary') {
        expect(line, rung.production).toContain('"not" unary');
        continue;
      }
      if (rung.associates === 'chain') {
        expect(line, rung.production).toContain('chain');
      } else if (rung.associates === 'right') {
        expect(line, rung.production).toContain('right-associative');
      } else {
        expect(line, rung.production).toContain('left-associative');
      }
    }
  });
});
