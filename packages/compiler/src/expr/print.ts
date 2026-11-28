import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { ExprNode } from '@azx-pbc/axiom-runtime';
import { ExpressionCompileError } from './diagnostics.js';
import { MAX_SOURCE_TOKENS, tokenize } from './lexer.js';
import type { Token } from './lexer.js';
import { checkExpressionBudget, parseTokenizedExpr } from './parser.js';
import { refusal, shapeRefusal, spell } from './print/spell.js';
import type { PrintResult } from './print/spell.js';

export type { PrintRefusal, PrintResult } from './print/spell.js';

/**
 * Prints the closed AST as canonical Expr v1 source.
 *
 * The result is verified before it is returned: the function measures the text it wrote against
 * the source budget, re-parses it and compares the tree structurally, so `ok` means the source is
 * a faithful spelling and never a near miss. A canonical spelling that would overrun the budget is
 * retried with the shortest spelling of each literal that reads back as the same value; a text
 * that still does not fit is refused as `printed_budget_exceeded`. Pure, total and browser-safe:
 * no clock, no locale, no `Intl`, no Node built-in, and an AST that has no source form returns
 * `{ ok: false, reason, detail }` rather than raising.
 *
 * The spelling walk itself is `print/spell`, which the parser and the checker read to name a
 * repair without importing this verification: a diagnostic about a tree the parser built needs the
 * source form, not a second proof that the form re-reads as the same tree.
 */
export function printExpr(node: ExprNode): PrintResult {
  // `printExpr` is an exported door, and a document or a builder can hand it a tree the AST types
  // call impossible. Validate every node's shallow shape before either walk dereferences a member:
  // the budget walk would otherwise read `undefined.kind`, and the spelling walk recurses.
  const malformed = shapeRefusal(node);
  if (malformed !== undefined) return malformed;
  try {
    // `[EXPR-3.1.4]`, measured before the spelling walk because that walk recurses: a tree deeper
    // than the budget overflows the host stack instead of being refused, which is the failure the
    // budget's own iterative walk exists to prevent. The parser measures the same budget, so a tree
    // past it has no source and the self-check would have refused it anyway — this decides the
    // order, never the answer.
    checkExpressionBudget(node);
  } catch (error) {
    // Only the budget's own refusal is a property of the tree; anything else is a defect and must
    // not be reported as though the author's AST were at fault.
    if (!(error instanceof ExpressionCompileError)) throw error;
    return refusal(
      'self_check_failed',
      `the tree is outside the expression budget: ${error.diagnostic.detail}`,
    );
  }
  const canonical = spell(node, 'typed');
  if (!('source' in canonical)) return canonical;
  const printed = verify(node, canonical.source);
  // The canonical typed spelling is what the grammar's literal section states, so it is kept
  // wherever it fits. Only a text past the source budget is re-spelled: the untyped form of a
  // decimal is one token instead of two, so a tree the parser accepted with `1.5` can be written
  // back with `1.5` rather than refused for spelling the same value more expansively.
  if (printed.ok || printed.reason !== 'printed_budget_exceeded') return printed;
  const compact = spell(node, 'untyped');
  if (!('source' in compact)) return compact;
  if (compact.source === canonical.source) return printed;
  return verify(node, compact.source);
}

function verify(node: ExprNode, source: string): PrintResult {
  let tokens: readonly Token[];
  try {
    // Measure the text the printer wrote with the same lexer that will read it back: the token
    // budget is a property of the printed source, not of the tree, and the canonical spelling of a
    // literal can be longer than the one the author used. A token overrun is reported as its own
    // refusal, before the parser can misattribute it to a parse failure.
    tokens = tokenize(source);
  } catch (error) {
    if (
      error instanceof ExpressionCompileError &&
      error.diagnostic.code === 'COST_BUDGET_EXCEEDED'
    ) {
      return refusal(
        'printed_budget_exceeded',
        `the printed source is over the ${String(MAX_SOURCE_TOKENS)}-token source budget`,
      );
    }
    return refusal(
      'self_check_failed',
      `the printed source does not re-parse: ${messageOf(error)}`,
    );
  }
  // The tokens measured above are the ones read back: the happy path lexes the printed text once.
  const reparsed = parseTokenizedExpr(tokens);
  if (!reparsed.ok) {
    const [diagnostic] = reparsed.diagnostics;
    return refusal(
      'self_check_failed',
      `the printed source does not re-parse: ${diagnostic?.detail ?? 'no diagnostic'}`,
    );
  }
  let expected: string;
  let actual: string;
  try {
    // Canonical JSON is the equality the artifact already hashes under: members compare as a set,
    // and a value outside the profile — negative zero, a float — is refused rather than written
    // back as a different value.
    expected = canonicalizeRestricted(node);
    actual = canonicalizeRestricted(reparsed.node);
  } catch (error) {
    return refusal(
      'self_check_failed',
      `the tree is outside the canonical JSON profile: ${messageOf(error)}`,
    );
  }
  if (expected !== actual) {
    return refusal(
      'self_check_failed',
      `the printed source re-parses to a different tree: ${source}`,
    );
  }
  return { ok: true, source };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown failure';
}
