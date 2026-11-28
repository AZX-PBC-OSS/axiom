import {
  canonicalFlags,
  compilePattern,
  compileRegex,
  unsafePattern,
} from '@azx-pbc/axiom-runtime';
import type { CallNode, ExprNode } from '@azx-pbc/axiom-runtime';
import { ExpressionCompileError } from '../diagnostics.js';
import type { CheckContext } from './context.js';
import type { Operands } from './operands.js';
import type { StaticType } from './types.js';
import { isPrimitive, primitiveType, typeName } from './types.js';

/** The string, text-rendering and pattern built-ins. */
export type StringOperator =
  | 'len'
  | 'lower'
  | 'upper'
  | 'trim'
  | 'is_email'
  | 'is_phone'
  | 'is_url'
  | 'empty'
  | 'to_string'
  | 'parse_integer'
  | 'parse_decimal'
  | 'starts_with'
  | 'ends_with'
  | 'contains'
  | 'ascii_match'
  | 'replace'
  | 'split'
  | 'join'
  | 'substring'
  | 'index_of'
  | 'matches'
  | 'concat';

/** The primitives `to_string` renders: every scalar, money included, but never a record or list. */
const TEXT_RENDERABLE: ReadonlySet<string> = new Set([
  'string',
  'integer',
  'decimal',
  'boolean',
  'date',
  'instant',
  'money',
]);

export function stringType(
  ctx: CheckContext,
  op: StringOperator,
  node: CallNode,
  operands: Operands,
): StaticType {
  switch (op) {
    case 'len':
      if (operands.typeAt(0).kind === 'list') return primitiveType('integer');
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string or list');
      return primitiveType('integer');
    case 'lower':
    case 'upper':
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      return primitiveType('string');
    case 'trim':
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      return primitiveType('string');
    case 'is_email':
    case 'is_phone':
    case 'is_url':
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      return primitiveType('boolean');
    case 'empty':
      // Any operand: a path answers from presence, which is the only way absence is
      // observable, and any other expression from its value. The operand
      // is still typed, so an unknown name or a misspelt member is refused here.
      return primitiveType('boolean');
    case 'to_string':
      operands.requireType(
        0,
        (type) => type.kind === 'primitive' && TEXT_RENDERABLE.has(type.primitive),
        'a string, number, boolean, date, instant or money',
      );
      return primitiveType('string');
    case 'parse_integer':
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      // `string -> integer | null`: text that spells no canonical integer is the empty value,
      // not a zero (`EXPR-7.2.9`, `EXPR-6.1.12`).
      return primitiveType('integer', undefined, true);
    case 'parse_decimal':
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      return primitiveType('decimal', undefined, true);
    case 'starts_with':
    case 'ends_with':
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      operands.requireType(1, (type) => isPrimitive(type, 'string'), 'a string');
      return primitiveType('boolean');
    case 'contains':
      // Substring test only. List membership is spelled `x in xs`, which names the value
      // first; a second spelling with the operands reversed was a trap, not a convenience.
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      operands.requireType(1, (type) => isPrimitive(type, 'string'), 'a string');
      return primitiveType('boolean');
    case 'ascii_match': {
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      operands.requireType(1, (type) => isPrimitive(type, 'string'), 'a string');
      const pattern = operands.nodeAt(1);
      // A literal pattern is inside the compiler's reach, so an unsupported construct is
      // refused here; a computed pattern is checked at evaluation.
      if (pattern.kind === 'literal' && typeof pattern.value === 'string') {
        try {
          compilePattern(pattern.value);
        } catch (error) {
          const cause =
            error instanceof Error ? error.message : 'the pattern is outside the subset';
          throw new ExpressionCompileError(
            'PATTERN_UNSUPPORTED',
            ctx.offsetOf(pattern),
            `${cause}; rewrite the pattern inside the supported ASCII subset`,
          );
        }
      }
      return primitiveType('boolean');
    }
    case 'replace': {
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      operands.requireType(1, (type) => isPrimitive(type, 'string'), 'a string');
      operands.requireType(2, (type) => isPrimitive(type, 'string'), 'a string');
      // An empty needle has no occurrence to replace: every position would match, including
      // the end, so the result would be an insertion at every character boundary rather than a
      // replacement. It is refused where it is written, and at evaluation when computed.
      const find = operands.nodeAt(1);
      if (find.kind === 'literal' && find.value === '') {
        throw ctx.mismatch(
          find,
          '`replace` requires a non-empty find operand; an empty one would insert the replacement at every character boundary',
        );
      }
      return primitiveType('string');
    }
    case 'split': {
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      operands.requireType(1, (type) => isPrimitive(type, 'string'), 'a string');
      const separator = operands.nodeAt(1);
      if (separator.kind === 'literal' && separator.value === '') {
        throw ctx.mismatch(separator, '`split` requires a non-empty separator operand');
      }
      return { kind: 'list', element: primitiveType('string'), open: false };
    }
    case 'join': {
      const list = operands.requireList(0);
      const element = list.element;
      if (element === undefined && list.open) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          '`join` requires a list of text, and this list declares no element type',
        );
      }
      if (element !== undefined && !isPrimitive(element, 'string')) {
        throw ctx.mismatch(operands.nodeAt(0), '`join` requires a list of text');
      }
      operands.requireType(1, (type) => isPrimitive(type, 'string'), 'a string');
      return primitiveType('string');
    }
    case 'substring': {
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      operands.requireType(1, (type) => isPrimitive(type, 'integer'), 'an integer start');
      operands.requireType(2, (type) => isPrimitive(type, 'integer'), 'an integer length');
      // A negative start or length has no reading the clamp rule covers: the window would begin
      // before the text, and the repair is to start at zero and take the absolute length.
      const start = operands.nodeAt(1);
      if (start.kind === 'literal' && typeof start.value === 'number' && start.value < 0) {
        throw ctx.mismatch(
          start,
          '`substring` requires a non-negative start; count from 0, because a negative start has no meaning here',
        );
      }
      const length = operands.nodeAt(2);
      if (length.kind === 'literal' && typeof length.value === 'number' && length.value < 0) {
        throw ctx.mismatch(length, '`substring` requires a non-negative length');
      }
      return primitiveType('string');
    }
    case 'index_of':
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      operands.requireType(1, (type) => isPrimitive(type, 'string'), 'a string');
      return primitiveType('integer');
    case 'concat': {
      // Variadic by signature (`EXPR-14.1.15`): `requireArity` has already held the call to
      // 2..32 operands, so this walks exactly the operands the signature admits. The message
      // names the position because a variadic call has no other way to point at one operand.
      for (let index = 0; index < node.args.length; index += 1) {
        const type = operands.typeAt(index);
        if (!isPrimitive(type, 'string')) {
          throw ctx.mismatch(
            operands.nodeAt(index),
            `\`concat\` argument ${String(index + 1)} requires a text operand, got ${typeName(type)}`,
          );
        }
      }
      return primitiveType('string');
    }
    case 'matches': {
      if (!ctx.allowRegex) {
        throw new ExpressionCompileError(
          'PATTERN_UNSUPPORTED',
          ctx.offsetOf(node),
          'this build disables pattern matching, so `matches` is not available; compile the document with `allowRegex: true` (the default), or test the text with `starts_with`, `ends_with` or `contains`',
        );
      }
      operands.requireType(0, (type) => isPrimitive(type, 'string'), 'a string');
      operands.requireType(1, (type) => isPrimitive(type, 'string'), 'a string pattern');
      const pattern = operands.nodeAt(1);
      const flagsNode = node.args[2];
      let flags: string | undefined;
      if (flagsNode !== undefined) {
        operands.requireType(2, (type) => isPrimitive(type, 'string'), 'a string of flags');
        if (flagsNode.kind !== 'literal') {
          // The flags decide how the pattern is compiled, so they are part of the pattern's
          // identity and must be known before evaluation; a computed flag set is not a
          // vocabulary the language admits.
          throw ctx.mismatch(flagsNode, '`matches` flags must be a literal string, such as "i"');
        }
        flags = typeof flagsNode.value === 'string' ? flagsNode.value : '';
        refuseReason(ctx, flagsNode, canonicalFlags(flags));
      }
      if (pattern.kind === 'literal' && typeof pattern.value === 'string') {
        // The literal pattern is the one the compiler can prove safe and well-formed, so both
        // refusals happen here rather than at a reader's runtime (`EXPR-14.1.13`).
        const unsafe = unsafePattern(pattern.value, flags);
        if (unsafe !== undefined) {
          throw ctx.mismatch(pattern, `\`matches\` refuses this pattern: ${unsafe}`);
        }
        const canonical = canonicalFlags(flags ?? '');
        if (canonical.kind === 'ok') {
          const compiled = compileRegex(pattern.value, canonical.flags);
          if (compiled.kind === 'invalid-pattern') {
            throw ctx.mismatch(
              pattern,
              `\`matches\` pattern is not a valid regular expression: ${compiled.detail}`,
            );
          }
        }
      }
      return primitiveType('boolean');
    }
  }
}

/** Raises the flag refusal at the flags operand, when the flag string is outside the subset. */
function refuseReason(
  ctx: CheckContext,
  node: ExprNode,
  canonical: ReturnType<typeof canonicalFlags>,
): void {
  if (canonical.kind === 'ok') return;
  throw ctx.mismatch(node, `\`matches\` ${canonical.detail}`);
}
