import type { BuiltinOperator, ExprNode } from '@azx-pbc/axiom-runtime';
import type { DeprecatedCall } from '../deprecation.js';
import { ExpressionCompileError } from '../diagnostics.js';
import type { Punctuation, Token } from '../lexer.js';
import { MAX_AST_NODES } from './budget.js';

/**
 * Levels of expression nesting the recursive descent may descend. The depth budget above is
 * measured on the finished tree, so it cannot see a parenthesised group (which builds no node)
 * and it runs only after the descent has happened — a source inside the token budget can nest
 * far enough to overflow the host stack before any tree exists. The bound doubles
 * `MAX_AST_DEPTH`, which is what a legal expression needs, and stays an order of magnitude
 * below the smallest stack this browser-safe compiler runs on.
 */
const MAX_PARSE_NESTING = 64;

/** The refusal for `xs[0]`, naming the forms that replace indexing. */
export function indexingError(offset: number): ExpressionCompileError {
  return new ExpressionCompileError(
    'EXPR_PARSE_ERROR',
    offset,
    'indexing is not part of Expr v1; use a comprehension binder ($it, $i, $prev, $next) for element access, or len and the aggregates for whole-list questions',
    ['$it', '$i', '$prev', '$next', 'len'],
  );
}

/**
 * The cursor the descent reads and moves: lookahead and consumption over the token stream,
 * plus the bookkeeping every production records — each node's source offset, the node and
 * nesting budgets, and the binders currently in scope.
 */
export class TokenStream {
  private readonly tokens: readonly Token[];
  private index: number = 0;
  private nodes: number = 0;
  /** Expression nesting the descent currently holds, refused past `MAX_PARSE_NESTING`. */
  private nesting: number = 0;
  readonly offsets: WeakMap<ExprNode, number> = new WeakMap();
  /** The `pow` nodes the authored `**`/`^` spelling produced, so typing can keep its rule. */
  readonly powerOperators: WeakSet<ExprNode> = new WeakSet();
  /** Postfix `.length` member-read calls that lower to `len` when the receiver is a string or list. */
  readonly lengthProperties: WeakSet<ExprNode> = new WeakSet();
  /** Binder names in scope, so a nested binder cannot shadow an outer one. */
  private readonly binders: string[] = [];
  /** Authored calls to names the language has deprecated, in source order. */
  private readonly deprecatedCalls: DeprecatedCall[] = [];

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  peek(offset: number = 0): Token {
    return (
      this.tokens[Math.min(this.index + offset, this.tokens.length - 1)] ?? {
        kind: 'eof',
        text: '',
        offset: 0,
      }
    );
  }

  next(): Token {
    const token = this.peek();
    this.index += 1;
    return token;
  }

  /**
   * Records the token offset a node starts at. A caller that has consumed more than one
   * token passes the first token's offset explicitly; otherwise the token just consumed is
   * the node's own token.
   */
  node<T extends ExprNode>(node: T, offset?: number): T {
    const start = offset ?? this.tokens[Math.max(0, this.index - 1)]?.offset;
    if (start !== undefined) this.offsets.set(node, start);
    this.nodes += 1;
    if (this.nodes > MAX_AST_NODES) {
      throw new ExpressionCompileError(
        'COST_BUDGET_EXCEEDED',
        0,
        `the expression exceeds the ${String(MAX_AST_NODES)}-node AST budget`,
      );
    }
    return node;
  }

  /** Records one authored call to a deprecated name, at the call's source offset. */
  noteDeprecated(name: BuiltinOperator, offset: number): void {
    this.deprecatedCalls.push({ name, offset });
  }

  /** The authored deprecated calls seen so far, in source order. */
  deprecations(): readonly DeprecatedCall[] {
    return this.deprecatedCalls;
  }

  atPunctuation(text: Punctuation): boolean {
    const token = this.peek();
    return token.kind === 'punctuation' && token.text === text;
  }

  /** Whether the cursor is at the first token, used to name a leading spreadsheet `=`. */
  isAtStart(): boolean {
    return this.index === 0;
  }

  atKeyword(text: string): boolean {
    const token = this.peek();
    return token.kind === 'keyword' && token.text === text;
  }

  keywordAt(offset: number, keyword: string): boolean {
    const token = this.peek(offset);
    return token.kind === 'keyword' && token.text === keyword;
  }

  eatPunctuation(text: Punctuation): boolean {
    if (!this.atPunctuation(text)) return false;
    this.index += 1;
    return true;
  }

  eatKeyword(text: string): boolean {
    if (!this.atKeyword(text)) return false;
    this.index += 1;
    return true;
  }

  expectPunctuation(text: Punctuation): Token {
    if (!this.atPunctuation(text)) {
      throw this.unexpected(`expected \`${text}\``);
    }
    return this.next();
  }

  expectIdentifier(what: string): string {
    const token = this.peek();
    if (token.kind !== 'identifier') throw this.unexpected(`expected ${what}`);
    this.index += 1;
    return token.text;
  }

  unexpected(detail: string): ExpressionCompileError {
    const token = this.peek();
    // A `[` anywhere the grammar does not build a list is the indexing form of
    // so it is reported with its alternatives rather than as a missing
    // separator: `len(xs[0])` and `xs[0]` are the same authoring mistake.
    if (token.kind === 'punctuation' && token.text === '[') return indexingError(token.offset);
    return new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      token.offset,
      `${detail}, found \`${token.kind === 'eof' ? 'end of input' : token.text}\``,
    );
  }

  /**
   * Descends one level of expression nesting. A source of nested groups is
   * bounded here rather than after parsing because the host stack gives out first, and a
   * `RangeError` is not the refusal this compiler reports.
   */
  nest<T>(parse: () => T): T {
    if (this.nesting >= MAX_PARSE_NESTING) {
      throw new ExpressionCompileError(
        'COST_BUDGET_EXCEEDED',
        this.peek().offset,
        `the expression nests more than ${String(MAX_PARSE_NESTING)} levels deep`,
      );
    }
    this.nesting += 1;
    try {
      return parse();
    } finally {
      this.nesting -= 1;
    }
  }

  hasBinder(name: string): boolean {
    return this.binders.includes(name);
  }

  pushBinder(name: string): void {
    this.binders.push(name);
  }

  popBinder(): void {
    this.binders.pop();
  }
}
