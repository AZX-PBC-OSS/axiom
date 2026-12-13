import type { CallNode, ExprNode } from '@azx-pbc/axiom-runtime';
import { withArticle } from '../../article.js';
import type { CheckContext } from './context.js';
import { noteUndecidedFold } from './fold.js';
import type { Operands } from './operands.js';
import { descendType } from './paths.js';
import type { StaticType } from './types.js';
import {
  ORDERABLE,
  isBoolean,
  isNumeric,
  isPrimitive,
  primitiveType,
  typeName,
  withNullability,
} from './types.js';

/** List aggregates, uniqueness and the ordered extrema. */
export type AggregateOperator =
  | 'is_unique'
  | 'all'
  | 'any'
  | 'sum'
  | 'count_where'
  | 'count_distinct'
  | 'min'
  | 'max'
  | 'avg'
  | 'median'
  | 'first'
  | 'last'
  | 'mode'
  | 'map'
  | 'filter';

/** The element domains `mode` orders for its tie-break. */
const MODE_DOMAINS: ReadonlySet<string> = new Set([
  'integer',
  'decimal',
  'string',
  'date',
  'instant',
  'boolean',
]);

/**
 * How a key argument reads in a repair: one member path, or the composite list of them.
 * `undefined` when the argument is not a path shape, so a refusal never invents a form.
 */
function keyRepair(node: ExprNode | undefined): string | undefined {
  if (node === undefined) return undefined;
  if (node.kind === 'path') return node.path;
  if (node.kind !== 'list') return undefined;
  const paths: string[] = [];
  for (const item of node.items) {
    if (item.kind !== 'path') return undefined;
    paths.push(item.path);
  }
  return paths.length === 0 ? undefined : `[${paths.join(', ')}]`;
}

/**
 * The repair for a list that holds another list, `is_unique([f_rows], key)`.
 *
 * The two-argument form compares members of the rows the first argument names, so that
 * argument is the list itself. Wrapping it in a list literal produces a list of lists, whose
 * elements are not records: the runtime can only answer `UNKNOWN` for it (`EXPR-10.2.5`), and
 * the checker must not accept a form that can never be decided. The repair names the form the
 * author already has, with one bracket removed; an operand that is not the one-element literal
 * is described by its type instead of inventing a spelling.
 */
function wrappedListRepair(node: CallNode, operand: StaticType): string {
  const [listNode, keyNode] = node.args;
  const key = keyRepair(keyNode);
  const keyed = key === undefined ? '' : `, ${key}`;
  const inner =
    listNode?.kind === 'list' && listNode.items.length === 1 && listNode.items[0]?.kind === 'path'
      ? listNode.items[0].path
      : undefined;
  if (inner === undefined) {
    return `\`is_unique\` compares members of one list of rows, but this operand is ${typeName(operand)}; pass the list itself, or project the key with \`is_unique(r in xs: r.key)\``;
  }
  return `\`is_unique\` compares members of one list of rows, but \`[${inner}]\` wraps that list in another; write \`is_unique(${inner}${keyed})\`, or project the key with \`is_unique(r in xs: r.key)\``;
}

export function aggregateType(
  ctx: CheckContext,
  op: AggregateOperator,
  node: CallNode,
  operands: Operands,
): StaticType {
  switch (op) {
    case 'is_unique': {
      const first = node.args[0];
      // A comprehension projects the comparison key per element: `is_unique(x in xs: key)`.
      // It is the keyed form a path cannot express, because the key is an expression rather
      // than one member, and it takes no second argument — the projection is the key.
      if (first?.kind === 'comprehension') {
        if (node.args.length > 1) {
          throw ctx.mismatch(
            node,
            '`is_unique` takes one comprehension, whose value projection is the key; remove the second argument',
          );
        }
        if (first.valueExpr === undefined) {
          throw ctx.mismatch(
            first,
            '`is_unique` requires a value projection to compare as its key',
          );
        }
        const operand = operands.requireList(0);
        const element = operand.element;
        // A key is compared under the equality rule, so it has to be a value of one domain:
        // a record or a list has none, and uniqueness would otherwise answer from a
        // canonical spelling rather than from the language's equality.
        if (element === undefined || element.kind !== 'primitive') {
          throw ctx.mismatch(
            first.valueExpr,
            `\`is_unique\` compares each computed key, and ${withArticle(typeName(element ?? primitiveType('null')))} key has no domain to compare in; project a primitive value`,
          );
        }
        return primitiveType('boolean');
      }
      const operand = operands.requireList(0);
      // A list of lists is not a list of rows: `[f_rows]` holds one element, and that element
      // is itself a list, so a key path relative to "each element" names a member of a list
      // and the runtime can only answer `UNKNOWN` (`EXPR-10.2.5`). Refuse it with the form
      // that states the list itself.
      if (operand.element?.kind === 'list') {
        throw ctx.mismatch(operands.nodeAt(0), wrappedListRepair(node, operand));
      }
      // One argument covers the elements themselves, so an element must be
      // a value the equality rule defines: a record has no domain to compare in, and the
      // absence of one would leave uniqueness answered from a canonical spelling.
      if (node.args.length === 1) {
        const element = operand.element;
        if (element === undefined && operand.open) {
          // An open list states no element domain, so uniqueness would have to guess whether
          // `"7"` is an amount: refuse rather than answer from a canonical spelling.
          throw ctx.mismatch(
            operands.nodeAt(0),
            '`is_unique` compares the elements themselves, and this list declares no element type; name the member with a second argument',
          );
        }
        if (element !== undefined && element.kind !== 'primitive') {
          throw ctx.mismatch(
            operands.nodeAt(0),
            `\`is_unique\` compares the elements themselves, and ${withArticle(typeName(element))} has no domain to compare in; name the member with a second argument`,
          );
        }
        return primitiveType('boolean');
      }
      // The key is a member path of the element, or a list of paths for a composite key.
      // Either way a misspelt segment is a compile error naming the element's fields rather
      // than a runtime `ENGINE_ERROR`.
      const element = operand.element;
      // A two-argument key is relative to each element, so an open list states no element to
      // read it from; the form to write is the comprehension projection below.
      if (element === undefined && operand.open) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`is_unique\` requires a list with a declared element type to read a key from, got ${typeName(operand)}`,
        );
      }
      const key = operands.nodeAt(1);
      const keyNodes = key.kind === 'list' ? key.items : [key];
      if (key.kind === 'list' && key.items.length === 0) {
        throw ctx.mismatch(key, '`is_unique` requires at least one member path in a composite key');
      }
      for (const keyNode of keyNodes) {
        if (keyNode.kind !== 'path') {
          throw ctx.mismatch(
            keyNode,
            '`is_unique` compares member paths, so its second argument is a path or a list of paths relative to each element',
          );
        }
        if (element !== undefined) {
          // A key is compared under the equality rule, so it must be a value of one domain:
          // a record or a list has none, and uniqueness would otherwise answer from a
          // canonical spelling. Money is primitive and keeps its declared equality by
          // currency and scale, so it stays admitted (`EXPR-10.2.5`).
          const keyType = descendType(element, keyNode.path.split('.'), ctx.offsetOf(keyNode));
          if (keyType.kind !== 'primitive') {
            throw ctx.mismatch(
              keyNode,
              `\`is_unique\` compares each key, and ${withArticle(typeName(keyType))} key has no domain to compare in; compare a primitive value; project the key with \`is_unique(r in xs: r.key)\``,
            );
          }
        }
      }
      return primitiveType('boolean');
    }
    case 'all':
    case 'any': {
      const operand = operands.typeAt(0);
      if (operand.kind !== 'list') {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`${op}\` requires a list of booleans, got ${typeName(operand)}`,
        );
      }
      // An open list states no element type, so the fold would have to decide each element's
      // outcome from its runtime value; an untyped element then raised `ENGINE_ERROR` instead
      // of the expression being refused. The closed empty literal is still the documented
      // `PASS`/`FAIL` identity (`EXPR-10.2.1`).
      if (operand.element === undefined && operand.open) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`${op}\` requires a list with a declared boolean element type, got ${typeName(operand)}`,
        );
      }
      if (operand.element !== undefined && !isBoolean(operand.element)) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`${op}\` requires a list of booleans, got ${typeName(operand)}`,
        );
      }
      return primitiveType('boolean');
    }
    case 'sum': {
      const operand = operands.requireList(0);
      const element = operand.element;
      // An open list states no element domain, so a populated `sum` could only be `UNKNOWN`
      // while an empty one answered decimal `0` — the same expression disagreeing with itself.
      // Refusing is the rule `min`/`avg`/`first` already state (`EXPR-10.2.2`).
      if (element === undefined && operand.open) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`${op}\` requires a list with a declared element type, got ${typeName(operand)}`,
        );
      }
      // The element type decides the result: money stays money with the spelling its
      // elements carry (`list<money<C,S>> -> money<C,S>`), and a numeric list answers
      // canonical decimal text whatever the elements are (`list<decimal|integer> -> decimal`,
      // `EXPR-6.1.9`). An empty list states no element, and `sum([])` is decimal `0`.
      if (element !== undefined && isPrimitive(element, 'quantity')) {
        // A quantity list totals only within one unit; v1 defines no unit conversion, so an
        // empty list names no unit and `sum` is undecided on it.
        noteUndecidedFold(ctx, node, op, operands.nodeAt(0), 'quantity');
        return element;
      }
      if (element !== undefined && isPrimitive(element, 'duration')) {
        // `MODEL-2.1.24`: `sum` folds a duration list of one unit. An empty list names
        // no unit, so it is undecided there exactly as over a quantity list.
        noteUndecidedFold(ctx, node, op, operands.nodeAt(0), 'duration');
        return element;
      }
      if (element !== undefined && isPrimitive(element, 'money')) {
        noteUndecidedFold(ctx, node, 'sum', operands.nodeAt(0));
        return element;
      }
      if (element !== undefined && !isNumeric(element)) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`${op}\` requires a list of numbers, got ${typeName(operand)}`,
        );
      }
      return primitiveType('decimal');
    }
    case 'count_distinct': {
      const operand = operands.requireList(0);
      // A comprehension projects the value whose equality classes are counted: the key is
      // the body (`count_distinct(r in f_rows: r.f_code)`), so the fold and the list form
      // compare exactly one domain per element (`EXPR-3.1.2`, `EXPR-10.2.5`).
      const projection = node.args[0]?.kind === 'comprehension';
      // Distinctness compares under the equality rule, so an element must be a value of one
      // domain; a record or a list has none, and an open list would have to guess.
      if (operand.open && operand.element === undefined) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          '`count_distinct` compares the elements themselves, and this list declares no element type',
        );
      }
      if (operand.element !== undefined && operand.element.kind !== 'primitive') {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`count_distinct\` ${projection ? 'compares the projected key' : 'compares the elements themselves'}, and ${withArticle(typeName(operand.element))} has no domain to compare in; project a primitive value, such as \`count_distinct(r in xs: r.code)\``,
        );
      }
      return primitiveType('integer');
    }
    case 'count_where': {
      // The predicate form folds the body's outcome per element; the list form is `len`.
      const operand = node.args[0];
      if (operand === undefined || operand.kind !== 'comprehension') {
        throw ctx.mismatch(
          node,
          '`count_where` takes a comprehension, such as `count_where(r in xs: r.ok)`; use `len(xs)` for the number of entries',
        );
      }
      if (node.args.length !== 1) {
        throw ctx.mismatch(node, '`count_where` takes one comprehension');
      }
      return primitiveType('integer');
    }
    case 'min':
    case 'max': {
      const operand = operands.requireList(0);
      const element = operand.element;
      if (element === undefined && operand.open) {
        // An open list states no element domain, so the aggregate's result has no declared
        // domain to carry. Refusing keeps a downstream `+` from treating the result as a
        // number the artifact never stated.
        throw ctx.mismatch(
          node,
          `\`${op}\` requires a list with a declared element type, got ${typeName(operand)}`,
        );
      }
      if (
        element !== undefined &&
        (element.kind !== 'primitive' || !ORDERABLE.has(element.primitive))
      ) {
        // A row has members, so the repair is a projection. A list of booleans or of
        // composites has no projection into a record, so the refusal states the domains the
        // aggregate accepts instead of inventing a member that does not exist.
        const repair =
          element.kind === 'record'
            ? `; project an orderable member, such as \`${op}(r in xs: r.amount)\``
            : `; \`${op}\` accepts a list of integers, decimals, strings, dates, instants, times, money, quantities or durations`;
        throw ctx.mismatch(
          node,
          `\`${op}\` requires orderable elements, got ${typeName(element)}${repair}`,
        );
      }
      if (element === undefined) {
        // Only an empty closed list reaches here; an open list was refused above. It has no
        // element to order, so the aggregate can only be undetermined, and the declared
        // type is the numeric placeholder every empty aggregate carries.
        noteUndecidedFold(ctx, node, op, operands.nodeAt(0));
        return primitiveType('decimal');
      }
      noteUndecidedFold(ctx, node, op, operands.nodeAt(0));
      return element;
    }
    case 'avg':
    case 'median': {
      const operand = operands.requireList(0);
      const element = operand.element;
      if (element === undefined && operand.open) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`${op}\` requires a list with a declared numeric element type, got ${typeName(operand)}`,
        );
      }
      if (element !== undefined && isPrimitive(element, 'money')) {
        // A currency amount divided by a count need not land on a minor unit, and the language
        // has no half-cent: the exact answer would be unrepresentable rather than merely
        // unrounded, so money is refused here and the repair names the numeric spelling.
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`${op}\` requires numeric elements, and an exact ${op === 'avg' ? 'average' : 'median'} of money can fall between two minor units; take \`${op}(money_minor(x) in xs: x)\` and convert back with \`money_from_minor\` if the rounded amount is what you want`,
        );
      }
      if (element !== undefined && !isNumeric(element)) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`${op}\` requires numeric elements, got ${typeName(element)}`,
        );
      }
      // An empty list has no count to divide by (`avg`) and no element to choose (`median`), so
      // a rule over a list that may be empty decides nothing there (`EXPR-10.2.2`).
      noteUndecidedFold(ctx, node, op, operands.nodeAt(0));
      return primitiveType('decimal');
    }
    case 'first':
    case 'last': {
      const operand = operands.requireList(0);
      const element = operand.element;
      if (element === undefined) {
        if (operand.open) {
          // An open list states no element type, so the `T | null` result has no `T` to state.
          throw ctx.mismatch(
            operands.nodeAt(0),
            `\`${op}\` requires a list with a declared element type, got ${typeName(operand)}`,
          );
        }
        // Only an empty list literal reaches here; its one possible value is the empty value.
        return primitiveType('null');
      }
      if (element.kind !== 'primitive') {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`${op}\` requires a list of primitive values, and ${withArticle(typeName(element))} has no null form to return for an empty list; project a primitive member, such as \`${op}(r in xs: r.code)\``,
        );
      }
      // `T | null` is the binder's own convention for an edge with no neighbour (`EXPR-10.1.2`),
      // and `nullable` is how the type states it without widening the element domain.
      return withNullability(element, true);
    }
    case 'mode': {
      const operand = operands.requireList(0);
      const element = operand.element;
      if (element === undefined && operand.open) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`mode\` requires a list with a declared element type, got ${typeName(operand)}`,
        );
      }
      if (
        element !== undefined &&
        (element.kind !== 'primitive' || !MODE_DOMAINS.has(element.primitive))
      ) {
        // Money and quantity name an order only through a currency or a unit the element does
        // not carry, and a record has no order at all, so the tie-break could not be stated.
        throw ctx.mismatch(
          operands.nodeAt(0),
          `\`mode\` requires a list of integers, decimals, strings, dates, instants or booleans, got ${typeName(element)}${isPrimitive(element, 'money') ? '; money has no single canonical order, so the tie-break would be undefined' : ''}`,
        );
      }
      // An empty list has no element to choose, so the answer is the empty value, never a
      // value the document did not state (`EXPR-10.2.13`).
      if (element === undefined) return primitiveType('null');
      return withNullability(element, true);
    }
    case 'map': {
      const operandNode = operands.nodeAt(0);
      if (operandNode.kind !== 'comprehension') {
        throw ctx.mismatch(
          operandNode,
          '`map` takes a comprehension, such as `map(x in xs: x.amount)`; pass a list unchanged by naming it directly',
        );
      }
      const projected = operands.requireList(0);
      if (projected.element === undefined) {
        throw ctx.mismatch(
          operands.nodeAt(0),
          '`map` requires a value projection, such as `map(x in xs: x.amount)`',
        );
      }
      // The comprehension's own type is `list<type of the projection>`, which is exactly the
      // produced list: no widening and no cast (`EXPR-10.2.11`).
      return projected;
    }
    case 'filter': {
      const operandNode = operands.nodeAt(0);
      if (operandNode.kind !== 'comprehension') {
        throw ctx.mismatch(
          operandNode,
          '`filter` takes a comprehension, such as `filter(x in xs: x.ok)`; pass the list itself when every element is wanted',
        );
      }
      if (operandNode.valueExpr !== undefined) {
        throw ctx.mismatch(
          operandNode,
          '`filter` keeps the elements themselves, so its comprehension takes a predicate and no value projection; write `map(x in xs: expr if pred)` to project kept elements',
        );
      }
      // The source's list type is the result: `filter` copies elements, so it never changes the
      // element domain (`EXPR-10.2.12`).
      const source = ctx.check(operandNode.source);
      if (source.kind !== 'list' || source.element === undefined) {
        throw ctx.mismatch(
          operandNode.source,
          `\`filter\` iterates a list with a declared element type, got ${typeName(source)}`,
        );
      }
      // Checking the comprehension binds the binder and validates the predicate; its own list
      // type is the body's (boolean), which is not the result.
      operands.typeAt(0);
      return source;
    }
  }
}
