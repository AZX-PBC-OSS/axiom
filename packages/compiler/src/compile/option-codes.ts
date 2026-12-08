import type { CompareNode, CompiledField, ExprNode, LiteralNode } from '@azx-pbc/axiom-runtime';
import { closestNames } from '../expr/suggest.js';
import { boundedDiagnosticLabel } from '../expr/values/code-points.js';
import type { Compilation } from './compilation.js';
import { refuse } from './compilation.js';

/**
 * Closed option domains, checked wherever an expression can name one of their codes.
 *
 * A field that declares `options` is the authority for those codes (`MODEL-3.1.8`). An
 * expression that compares the field against a literal, lists literals beside it, or writes a
 * literal into it is a second statement of the same domain, and a code the field does not
 * declare makes that statement impossible: `f_plan == "goldn"` can never hold, `f_plan !=
 * "goldn"` always holds, an `in` list can never match, and a writer can only produce a value the
 * control and the wire reader refuse. The document alone proves all four, so the compiler names
 * the field, the code and the nearest declared code instead of shipping an artifact whose
 * behaviour contradicts its own declaration.
 *
 * A field whose domain is dynamic (`optionSource`) declares no enumerable list, so its
 * comparisons and writers are admitted: the compiler cannot prove the code wrong, and refusing
 * one would refuse a legitimate document.
 */

/** The codes one literal states, in the wire spelling the option list uses. */
function literalCode(node: ExprNode): string | undefined {
  if (node.kind !== 'literal') return undefined;
  const value = node.value;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  // A boolean field's two codes are the strings `true` and `false` (`MODEL-3.1.5`).
  if (typeof value === 'boolean') return String(value);
  return undefined;
}

/** The declared option codes of the field a path reads, or `undefined` when it declares none. */
function codesOfPath(
  compilation: Compilation,
  itemFieldId: string | undefined,
  boundNames: ReadonlySet<string>,
  node: ExprNode,
): { readonly field: CompiledField; readonly codes: readonly string[] } | undefined {
  if (node.kind !== 'path') return undefined;
  const field = fieldAtPath(compilation, itemFieldId, boundNames, node.path);
  if (field === undefined) return undefined;
  const codes = compilation.options.get(field.fieldId);
  return codes === undefined ? undefined : { field, codes };
}

/**
 * The declared field one path reads, resolving the owning item scope's row binders.
 *
 * `$row` is the owner's own row, stable across a nested comprehension, so it addresses the same
 * member as `$it` here. A bare binder on a scalar array names that array's item domain. A
 * comprehension's own binder is not a declared path and answers `undefined`, which leaves the
 * comparison to the runtime rather than inventing a domain.
 */
function fieldAtPath(
  compilation: Compilation,
  itemFieldId: string | undefined,
  boundNames: ReadonlySet<string>,
  path: string,
): CompiledField | undefined {
  const [head = '', ...rest] = path.split('.');
  if (boundNames.has(head)) return undefined;
  if (!path.startsWith('$')) return compilation.declaredFieldPaths.get(path);
  if (itemFieldId === undefined) return undefined;
  if (head !== '$it' && head !== '$prev' && head !== '$next' && head !== '$row') return undefined;
  if (rest.length === 0) return compilation.fieldsById.get(itemFieldId);
  const itemPath = compilation.declaredPathsById.get(itemFieldId);
  if (itemPath === undefined) return undefined;
  return compilation.declaredFieldPaths.get(`${itemPath}.${rest.join('.')}`);
}

/** The literal spelling a refusal quotes: text in backticks, other scalars as authored. */
function spelling(node: LiteralNode): string {
  return typeof node.value === 'string'
    ? `\`${boundedDiagnosticLabel(node.value)}\``
    : String(node.value);
}

/** The nearest declared code, as prose, or `undefined` when none is close enough to offer. */
function nearestPhrase(code: string, codes: readonly string[]): string | undefined {
  const closest = closestNames(code, codes);
  if (closest.length === 0) return undefined;
  return `nearest ${closest.map((candidate) => `\`${boundedDiagnosticLabel(candidate)}\``).join(' or ')}`;
}

/** The candidates a repair loop offers for one undeclared code. */
function suggestionsFor(code: string, codes: readonly string[]): readonly string[] {
  const closest = closestNames(code, codes);
  return closest.length === 0 ? codes.slice(0, 3) : closest;
}

/** The message one undeclared code earns at the slot that names it. */
function undeclaredDetail(cause: string, code: string, codes: readonly string[]): string {
  const codeLabel = boundedDiagnosticLabel(code);
  const nearest = nearestPhrase(code, codes);
  const declared = codes.map((entry) => `\`${boundedDiagnosticLabel(entry)}\``).join(', ');
  const repairCode = codeLabel === code ? `\`${code}\`` : 'the code';
  return `${cause} \`${codeLabel}\`, which its \`options\` do not declare; the field declares [${declared}]${
    nearest === undefined ? '' : `, ${nearest}`
  }, so spell a declared code or add ${repairCode} to the field's \`options\``;
}

/**
 * Every comparison and membership list in one expression slot, checked against the closed
 * domains its operands name.
 *
 * One slot is one authored expression, so a code named twice in the same expression is one
 * mistake repeated rather than two defects: the report is deduplicated by field and code.
 */
export function crossCheckOptionCodes(
  compilation: Compilation,
  path: string,
  node: ExprNode,
  itemFieldId: string | undefined,
): void {
  const reported = new Set<string>();

  const report = (
    field: CompiledField,
    code: string,
    codes: readonly string[],
    cause: string,
  ): void => {
    const identity = `${field.fieldId}\u0000${code}`;
    if (reported.has(identity)) return;
    reported.add(identity);
    refuse(compilation, 'UNKNOWN_OPTION', path, undeclaredDetail(cause, code, codes), {
      suggestions: suggestionsFor(code, codes),
    });
  };

  const checkComparison = (comparison: CompareNode, boundNames: ReadonlySet<string>): void => {
    const [left, right] = comparison.args;
    if (comparison.op === '==' || comparison.op === '!=') {
      for (const [operand, literal] of [
        [left, right],
        [right, left],
      ] as const) {
        const codes = codesOfPath(compilation, itemFieldId, boundNames, operand);
        const code = literalCode(literal);
        if (codes === undefined || code === undefined) continue;
        if (codes.codes.includes(code)) continue;
        report(
          codes.field,
          code,
          codes.codes,
          `\`${comparison.op}\` compares field \`${codes.field.fieldId}\` against`,
        );
      }
      return;
    }
    if (comparison.op !== 'in') return;
    if (right.kind !== 'list') return;
    const codes = codesOfPath(compilation, itemFieldId, boundNames, left);
    if (codes === undefined) return;
    for (const item of right.items) {
      const code = literalCode(item);
      if (code === undefined || codes.codes.includes(code)) continue;
      report(
        codes.field,
        code,
        codes.codes,
        `this \`in\` list names a value for field \`${codes.field.fieldId}\`:`,
      );
    }
  };

  const visit = (current: ExprNode, boundNames: ReadonlySet<string>): void => {
    switch (current.kind) {
      case 'literal':
      case 'path':
        return;
      case 'list':
        for (const item of current.items) visit(item, boundNames);
        return;
      case 'comprehension': {
        visit(current.source, boundNames);
        // The named and implicit binders iterate this comprehension's source in its body. `$row`
        // is deliberately absent: it remains the enclosing item rule's row.
        const inner = new Set(boundNames);
        inner.add(current.binder.name);
        inner.add('$it').add('$prev').add('$next');
        if (current.valueExpr !== undefined) visit(current.valueExpr, inner);
        if (current.predicate !== undefined) visit(current.predicate, inner);
        return;
      }
      case 'compare':
        checkComparison(current, boundNames);
        for (const arg of current.args) visit(arg, boundNames);
        return;
      default:
        for (const arg of current.args) visit(arg, boundNames);
    }
  };

  visit(node, new Set<string>());
}

/**
 * A writer's literal checked against the target field's closed domain.
 *
 * The writer's value reaches the control and the wire reader without conversion, so a literal
 * the target field does not declare is a value the artifact promises and then refuses. The
 * check is here rather than in `rejectTargetMismatch` because it needs the authored node, not
 * only its static type: a string literal and a dynamic string expression share one type but
 * only the literal states a code.
 *
 * `subject` names who writes, because a rule's own writer and an alternative that suggests a
 * value reach the same domain and the refusal has to name the declaration to repair.
 *
 * @returns whether a refusal was reported, so a caller that must omit the whole construct it is
 * building knows the slot did not compile.
 */
export function crossCheckWriterLiteral(
  compilation: Compilation,
  fieldId: string,
  node: ExprNode,
  path: string,
  subject: string,
): boolean {
  const field = compilation.fieldsById.get(fieldId);
  if (field === undefined) return false;
  const codes = compilation.options.get(fieldId);
  if (codes === undefined) return false;
  const literals =
    node.kind === 'literal'
      ? [node]
      : field.primitive === 'array' && node.kind === 'list'
        ? node.items.filter((item): item is LiteralNode => item.kind === 'literal')
        : [];
  const reported = new Set<string>();
  for (const literal of literals) {
    const code = literalCode(literal);
    if (code === undefined || codes.includes(code) || reported.has(code)) continue;
    reported.add(code);
    const codeLabel = boundedDiagnosticLabel(code);
    const nearest = nearestPhrase(code, codes);
    const declared = codes.map((entry) => `\`${boundedDiagnosticLabel(entry)}\``).join(', ');
    const repairCode = codeLabel === code ? `\`${code}\`` : 'the code';
    refuse(
      compilation,
      'UNKNOWN_OPTION',
      path,
      `${subject} writes ${spelling(literal)} into field \`${fieldId}\`, which its \`options\` do not declare; the field declares [${declared}]${
        nearest === undefined ? '' : `, ${nearest}`
      }, so write a declared code or add ${repairCode} to the field's \`options\``,
      { suggestions: suggestionsFor(code, codes) },
    );
  }
  return reported.size > 0;
}
