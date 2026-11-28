import { asDecimalString, parseDecimal } from '@azx-pbc/axiom-runtime';
import { ExpressionCompileError } from './diagnostics.js';

/** The reserved words. `UNKNOWN`/`DEFERRED` are deliberately absent. */
const KEYWORDS = [
  'and',
  'or',
  'not',
  'if',
  'in',
  'null',
  'None',
  'nil',
  'true',
  'false',
  'decimal',
  'date',
  'instant',
  'money',
] as const;

type Keyword = (typeof KEYWORDS)[number];

/**
 * The reserved words as a membership test. A path segment drawn from this set has no source
 * spelling: the lexer reads the word as the keyword it is, so an emitter refuses it rather than
 * write text that parses as a different expression.
 */
export const EXPR_RESERVED_WORDS: ReadonlySet<string> = new Set<string>(KEYWORDS);

function isKeyword(text: string): text is Keyword {
  return EXPR_RESERVED_WORDS.has(text);
}

export type Punctuation =
  | '??'
  | '=='
  | '!='
  | '<='
  | '>='
  | '<>'
  | '<'
  | '>'
  | '='
  | '!'
  | '+'
  | '-'
  | '*'
  | '**'
  | '/'
  | '%'
  | '//'
  | '^'
  | '?'
  | '&'
  | '&&'
  | '||'
  | '('
  | ')'
  | ','
  | ':'
  | '.'
  | '['
  | ']'
  | '{'
  | '}'
  | '$';

export type Token =
  | {
      readonly kind: 'integer';
      readonly text: string;
      readonly value: number;
      readonly offset: number;
    }
  | {
      readonly kind: 'decimal';
      readonly text: string;
      /** Canonical decimal text. */
      readonly value: string;
      readonly offset: number;
    }
  | {
      readonly kind: 'string';
      readonly text: string;
      readonly value: string;
      readonly offset: number;
    }
  | { readonly kind: 'identifier'; readonly text: string; readonly offset: number }
  | { readonly kind: 'keyword'; readonly text: Keyword; readonly offset: number }
  | { readonly kind: 'punctuation'; readonly text: Punctuation; readonly offset: number }
  | { readonly kind: 'eof'; readonly text: ''; readonly offset: number };

/** Source token budget. */
export const MAX_SOURCE_TOKENS: number = 4000;

function isIdentifierStart(character: string): boolean {
  return /[A-Za-z_]/.test(character);
}

function isIdentifierPart(character: string): boolean {
  return /[A-Za-z0-9_]/.test(character);
}

function isDigit(character: string): boolean {
  return /[0-9]/.test(character);
}

function isWhitespace(character: string): boolean {
  return character === ' ' || character === '\t' || character === '\r' || character === '\n';
}

/** One hexadecimal digit's value, or `undefined` when the character is not one. */
function hexValue(character: string): number | undefined {
  if (/[0-9]/.test(character)) return Number(character);
  if (/[a-fA-F]/.test(character)) return character.toLowerCase().charCodeAt(0) - 87;
  return undefined;
}

class Lexer {
  private readonly source: string;
  private index = 0;
  private readonly tokens: Token[] = [];

  constructor(source: string) {
    this.source = source;
  }

  tokenize(): readonly Token[] {
    for (;;) {
      this.skipTrivia();
      if (this.index >= this.source.length) break;
      const token = this.readToken();
      this.tokens.push(token);
      if (this.tokens.length > MAX_SOURCE_TOKENS) {
        throw new ExpressionCompileError(
          'COST_BUDGET_EXCEEDED',
          token.offset,
          `the expression exceeds the ${String(MAX_SOURCE_TOKENS)}-token source budget; split it into named intermediate rules`,
        );
      }
    }
    this.tokens.push({ kind: 'eof', text: '', offset: this.source.length });
    return this.tokens;
  }

  private peek(offset = 0): string {
    return this.source[this.index + offset] ?? '';
  }

  private skipTrivia(): void {
    for (;;) {
      const character = this.peek();
      if (isWhitespace(character)) {
        this.index += 1;
        continue;
      }
      // An expression has one normal form, the AST, and the AST carries no comment: a note in
      // the source would survive only until the first structural edit and then disappear.
      // The refusal names where a note does survive, so the author is not left to guess.
      if (character === '#' || (character === '/' && this.peek(1) === '*')) {
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          this.index,
          "a comment is not part of an expression; an expression is stored as an AST, so put the note in the field's or rule's `descriptionKey`, in a message in the catalogue, or as a `#` comment in the YAML authoring file",
        );
      }
      return;
    }
  }

  private readToken(): Token {
    const character = this.peek();
    if (isDigit(character)) return this.readNumber();
    if (isIdentifierStart(character)) return this.readWord();
    if (character === '"' || character === "'") return this.readString();
    return this.readPunctuation();
  }

  private readNumber(): Token {
    const offset = this.index;
    const start = this.index;
    while (isDigit(this.peek())) this.index += 1;
    const whole = this.source.slice(start, this.index);
    if (whole.length > 1 && whole.startsWith('0')) {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        offset,
        `\`${whole}\` has a leading zero; a numeric literal is written without one`,
      );
    }
    if (this.peek() === 'e' || this.peek() === 'E') {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        offset,
        'Expr v1 has no exponent form; write the number in full, as `1000` rather than `1e3`',
      );
    }
    // A dot followed by an identifier start (such as `1.length`) is member/method syntax rather
    // than a decimal fraction; leaving `.` for the parser lets it refuse the member read instead
    // of misreporting a malformed decimal literal.
    if (this.peek() !== '.' || isIdentifierStart(this.peek(1))) {
      const value = Number(whole);
      if (!Number.isSafeInteger(value)) {
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          offset,
          `integer \`${whole}\` is outside the range Expr v1 stores, -(2^53 - 1)..(2^53 - 1); write a smaller integer or a \`decimal\` literal`,
        );
      }
      return { kind: 'integer', text: whole, value, offset };
    }
    this.index += 1;
    const fractionStart = this.index;
    while (isDigit(this.peek())) this.index += 1;
    const fraction = this.source.slice(fractionStart, this.index);
    if (fraction === '') {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        offset,
        'a decimal literal needs at least one digit after the point; write `1.0`, not `1.`',
      );
    }
    if (this.peek() === '.' && !isIdentifierStart(this.peek(1))) {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        this.index,
        'a number has one decimal point at most; write `12.5`, not `1.2.5`',
      );
    }
    // canonical decimal text drops trailing fractional zeros, so `1.50`
    // and `1.5` are one value and the compiled literal is the canonical one.
    const trimmed = fraction.replace(/0+$/, '');
    const text = trimmed === '' ? whole : `${whole}.${trimmed}`;
    try {
      const canonical = asDecimalString(text);
      parseDecimal(canonical);
      return { kind: 'decimal', text, value: canonical, offset };
    } catch (error) {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        offset,
        error instanceof Error ? error.message : 'decimal literal is outside the numeric budget',
      );
    }
  }

  private readWord(): Token {
    const offset = this.index;
    const start = this.index;
    while (isIdentifierPart(this.peek())) this.index += 1;
    const text = this.source.slice(start, this.index);
    if (isKeyword(text)) return { kind: 'keyword', text, offset };
    return { kind: 'identifier', text, offset };
  }

  private readString(): Token {
    const offset = this.index;
    const quote = this.peek();
    this.index += 1;
    let value = '';
    for (;;) {
      if (this.index >= this.source.length) {
        // Name the delimiter the author opened: `'a` and `"a` are different mistakes, and a
        // reader who typed the wrong one needs to see which closing quote is missing.
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          offset,
          `a string literal is unterminated; expected a closing \`${quote}\``,
        );
      }
      const character = this.peek();
      this.index += 1;
      if (character === quote) break;
      if (character !== '\\') {
        value += character;
        continue;
      }
      value += this.readEscape();
    }
    return { kind: 'string', text: this.source.slice(offset, this.index), value, offset };
  }

  private readEscape(): string {
    // The backslash is one character behind the cursor once `peek` has read the escape
    // letter, so the caret lands on the escape rather than the string's opening quote.
    const escapeOffset = this.index - 1;
    const escape = this.peek();
    this.index += 1;
    switch (escape) {
      case '\\':
        return '\\';
      case "'":
        return "'";
      case '"':
        return '"';
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'u': {
        if (this.peek() !== '{') {
          throw new ExpressionCompileError(
            'EXPR_PARSE_ERROR',
            escapeOffset,
            'a unicode escape is written `\\u{XXXX}`',
          );
        }
        this.index += 1;
        const start = this.index;
        let scalar = 0;
        while (this.peek() !== '}') {
          const digit = hexValue(this.peek());
          if (digit === undefined) {
            throw new ExpressionCompileError(
              'EXPR_PARSE_ERROR',
              escapeOffset,
              'a unicode escape carries one to six hexadecimal digits',
            );
          }
          scalar = scalar * 16 + digit;
          this.index += 1;
          if (this.index - start > 6) {
            throw new ExpressionCompileError(
              'EXPR_PARSE_ERROR',
              escapeOffset,
              'a unicode escape carries one to six hexadecimal digits',
            );
          }
        }
        if (this.index === start) {
          throw new ExpressionCompileError(
            'EXPR_PARSE_ERROR',
            escapeOffset,
            'a unicode escape carries one to six hexadecimal digits',
          );
        }
        this.index += 1;
        // A lone surrogate is not a Unicode scalar value, so it cannot be spelled.
        if (scalar > 0x10ffff || (scalar >= 0xd800 && scalar <= 0xdfff)) {
          throw new ExpressionCompileError(
            'EXPR_PARSE_ERROR',
            escapeOffset,
            'a unicode escape must denote a Unicode scalar value',
          );
        }
        return String.fromCodePoint(scalar);
      }
      default:
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          escapeOffset,
          `\`\\${escape}\` is not a supported escape`,
        );
    }
  }

  private readPunctuation(): Token {
    const offset = this.index;
    const three = this.source.slice(this.index, this.index + 3);
    // The strict forms are the language's own equality: there is no coercion, so the extra
    // `=` distinguishes nothing. They are read as the canonical token so the AST never holds
    // a spelling the printer would not emit.
    if (three === '===' || three === '!==') {
      this.index += 3;
      return { kind: 'punctuation', text: three === '===' ? '==' : '!=', offset };
    }
    const two = this.source.slice(this.index, this.index + 2);
    switch (two) {
      case '??':
      case '==':
      case '!=':
      case '<=':
      case '>=':
      case '<>':
      case '&&':
      case '||':
      case '//':
      case '**':
        this.index += 2;
        return { kind: 'punctuation', text: two as Punctuation, offset };
      case ':=':
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          offset,
          '`:=` is not an Expr v1 operator; equality is written `f_a = 2`, or `f_a == 2`',
          ['=='],
          '==',
        );
      case '=>':
        throw new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          offset,
          '`=>` is not an Expr v1 operator; write `>=` to compare or `==` for equality',
          ['==', '>='],
        );
      default:
        break;
    }
    const character = this.peek();
    if (character === '\\') {
      throw new ExpressionCompileError(
        'EXPR_PARSE_ERROR',
        offset,
        '`\\` is not an Expr v1 operator; integer division is written `a // b`',
        ['//'],
      );
    }
    if ('<>+-*/%^&,:=.?(){}[]!$'.includes(character) && character !== '') {
      this.index += 1;
      return { kind: 'punctuation', text: character as Punctuation, offset };
    }
    throw new ExpressionCompileError(
      'EXPR_PARSE_ERROR',
      offset,
      `\`${character === '' ? 'end of input' : character}\` is not a token in Expr v1; check for a stray character before this point`,
    );
  }
}

/** Tokenizes Expr v1 source, refusing an unterminated literal, an unknown escape or an over-budget source. */
export function tokenize(source: string): readonly Token[] {
  return new Lexer(source).tokenize();
}
