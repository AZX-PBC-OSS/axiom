import type { ExprNode } from '@azx-pbc/axiom-runtime';
import type { DeprecatedCall } from './deprecation.js';
import { ExpressionCompileError } from './diagnostics.js';
import type { ExprDiagnostic } from './diagnostics.js';
import { tokenize } from './lexer.js';
import type { Token } from './lexer.js';
import { checkExpressionBudget } from './parse/budget.js';
import { parseExpression as parseTokenStream } from './parse/grammar.js';
import { TokenStream, indexingError } from './parse/stream.js';
import { spellSource } from './print/spell.js';

/** The AST budget of a finished tree; also the parser's public entry for a compiled node. */
export { checkExpressionBudget } from './parse/budget.js';

/**
 * Parses Expr v1 source into the closed compiled AST.
 *
 * The parser owns the grammar's structural rules: the source token budget, the AST node
 * and depth budgets, the restricted placement of a comprehension, comparison chains and the
 * refusal of indexing. Static types are the checker's business, so this module never guesses
 * what a path denotes.
 *
 * Token navigation, the descent and the literal productions are separate modules under
 * `parse/`; this entry tokenizes, runs the descent, refuses a trailing token and measures the
 * finished tree.
 */
function parseTokens(tokens: readonly Token[]): {
  readonly node: ExprNode;
  readonly offsets: WeakMap<ExprNode, number>;
  readonly powerOperators: WeakSet<ExprNode>;
  readonly lengthProperties: WeakSet<ExprNode>;
  readonly deprecations: readonly DeprecatedCall[];
} {
  const stream = new TokenStream(tokens);
  const node = parseTokenStream(stream);
  const token = stream.peek();
  if (token.kind === 'punctuation' && token.text === '[') throw indexingError(token.offset);
  if (token.kind !== 'eof') {
    const familiar = trailingSpellingRefusal(stream, node, token);
    if (familiar !== undefined) throw familiar;
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      token.offset,
      `unexpected \`${token.text}\` after the end of the expression; remove it, or join it with an operator`,
    );
  }
  checkExpressionBudget(node);
  return {
    node,
    offsets: stream.offsets,
    powerOperators: stream.powerOperators,
    lengthProperties: stream.lengthProperties,
    deprecations: stream.deprecations(),
  };
}

/**
 * The refusal for a trailing `LIKE`, when the shape is certain.
 *
 * `f_s LIKE "a%"` parses as an expression followed by a token the grammar has no place for, so
 * the plain sentence would name `LIKE` and leave the author to find the built-in. The repair is
 * offered only when the pattern is one string literal to the end of the source; anything else
 * keeps the plain refusal, because a suggestion that does not compile is worse than none.
 */
function trailingSpellingRefusal(
  stream: TokenStream,
  node: ExprNode,
  token: Token,
): ExpressionCompileError | undefined {
  if (token.kind !== 'identifier' || token.text.toUpperCase() !== 'LIKE') return undefined;
  const pattern = stream.peek(1);
  if (pattern.kind !== 'string' || stream.peek(2).kind !== 'eof') return undefined;
  const subject = spellSource(node);
  if (subject === undefined) return undefined;
  return new ExpressionCompileError(
    'EXPR_PARSE_ERROR',
    token.offset,
    `\`LIKE\` is not an Expr v1 operator; write \`matches(${subject}, ${pattern.text})\``,
    ['matches'],
  );
}

/** What a caller supplied instead of expression text, named without reading into it. */
function describeExprSource(source: unknown): string {
  if (source === null) return 'null';
  if (Array.isArray(source)) return 'an array';
  return `a value of type ${typeof source}`;
}

/**
 * Tokenizes and parses Expr v1 source, or raises the diagnostic that refused it.
 *
 * The result carries the authored deprecated calls beside the tree. A caller that only wants the
 * AST reads `node`; a compiler reports the warnings and never refuses on them (`EXPR-7.1.6`).
 */
export function parseExpression(source: string): {
  readonly node: ExprNode;
  readonly offsets: WeakMap<ExprNode, number>;
  readonly powerOperators: WeakSet<ExprNode>;
  readonly lengthProperties: WeakSet<ExprNode>;
  readonly deprecations: readonly DeprecatedCall[];
} {
  // The declared type is text, but a JavaScript caller can hand over anything. Raise the
  // language's own refusal so `parseExpr` and every caller catching `ExpressionCompileError`
  // receive structured data instead of a raw `TypeError` from the lexer.
  if (typeof source !== 'string') {
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      0,
      `the expression must be supplied as text; received ${describeExprSource(source)}`,
    );
  }
  return parseTokens(tokenize(source));
}

/**
 * The outcome of parsing one expression that may still be a draft: the closed AST, or the
 * diagnostic that refused it. Unlike `parseExpression` it never raises a refusal, so a
 * caller that reads expressions the author is still typing — a visual rule builder
 * recognizing a subset, impact analysis over an incomplete rule — gets a value it can
 * render instead of an exception it has to catch. The parse is the same one `compileExpr`
 * runs; it deliberately skips static typing, so it never rejects a string `compileExpr`
 * would accept, while a type error the compiler reports may still parse here.
 */
export type ParseExprResult =
  | { readonly ok: true; readonly node: ExprNode }
  | { readonly ok: false; readonly diagnostics: readonly ExprDiagnostic[] };

/** Runs a parse and turns the language's own refusal into a value, re-throwing a defect. */
function outcome(parse: () => ExprNode): ParseExprResult {
  try {
    return { ok: true, node: parse() };
  } catch (error) {
    // A refusal is the language's own diagnostic; anything else is a defect in the parser
    // and must not be reported as though the author's text were at fault.
    if (!(error instanceof ExpressionCompileError)) throw error;
    return { ok: false, diagnostics: [error.diagnostic] };
  }
}

export function parseExpr(source: string): ParseExprResult {
  return outcome(() => parseExpression(source).node);
}

/**
 * The same outcome as `parseExpr` for text the caller has already tokenized.
 *
 * The printer measures the source it wrote with the lexer, then reads the very tokens it measured
 * back rather than tokenizing the same text twice; the token budget has already been enforced by
 * `tokenize`, so this entry never re-lexes and never accepts a wider stream than `parseExpr`.
 */
export function parseTokenizedExpr(tokens: readonly Token[]): ParseExprResult {
  return outcome(() => parseTokens(tokens).node);
}
