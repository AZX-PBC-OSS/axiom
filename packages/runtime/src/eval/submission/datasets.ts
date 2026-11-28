import { DATASET_BUILTINS } from '../../model/types.js';
import type { ExprNode } from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';
import { declaredFieldExpressions, ruleExpressionSlots } from '../../graph/read-walk.js';
import type { SubmissionRefusal } from './refusals.js';

/**
 * The artifact's `datasets` declaration is the allow-list for every table an expression reads.
 *
 * `pinLookup` answers a *pinned* table at the version and digest the artifact states, but a
 * `tableId` the artifact never names passes through to the host's `LookupPort` unresolved: the
 * rule reads rows it was never admitted with, and the report records the provenance only after
 * the read. A rehydrated artifact has no compiler in front of it (`readArtifact` checks the root
 * shape, not the contents), so the door is the last place that can refuse the name.
 *
 * The check walks the compiled expressions rather than the store: a table name is a literal path
 * in a dataset built-in, so the artifact states every table it can reach and nothing at run time
 * is dynamic. The walk is iterative so a deeply nested hand-built tree costs heap, not stack.
 */

/** One table an expression names without the artifact declaring it. */
export interface UndeclaredDataset {
  readonly tableId: string;
  /** The rule or declaration whose expression names the table. */
  readonly expression: string;
  /** The path inside the artifact the expression lives at. */
  readonly path: string;
}

/** The first table an artifact reads without declaring, in rule order, or `undefined`. */
export function undeclaredDataset(compiled: CompiledSchema): UndeclaredDataset | undefined {
  const declared = declaredTables(compiled);
  for (const rule of compiled.rules ?? []) {
    // The one slot walk the rest of the engine uses: a gate item's expression and a screen
    // reason's condition are reads this rule performs, so a table they name is as undeclared as
    // one in `rule.expr`. A hand-written list of slots is how those two escaped this check.
    for (const slot of ruleExpressionSlots(rule)) {
      const tableId = firstUndeclaredTable(slot.node, declared);
      if (tableId !== undefined) {
        return { tableId, expression: rule.ruleId, path: slot.path };
      }
    }
  }
  // A field's own expressions are reads the artifact performs too: an array's `rowsFrom` count, a
  // declared option's availability condition and reason arguments, and the expressions its
  // alternatives carry. The same walk enumerates them, so a table one of them names is as
  // undeclared as one a rule names.
  for (const slot of declaredFieldExpressions(compiled.fields)) {
    const tableId = firstUndeclaredTable(slot.node, declared);
    if (tableId !== undefined) {
      return { tableId, expression: slot.fieldId, path: slot.path };
    }
  }
  return undefined;
}

/** Pushes every child without a spread: an argument list has a length the engine does not own. */
function pushAll(stack: ExprNode[], nodes: readonly ExprNode[]): void {
  for (const nod of nodes) stack.push(nod);
}

/** The one refusal the door states for an undeclared table. */
export function datasetRefusal(use: UndeclaredDataset): SubmissionRefusal {
  return {
    code: 'TABLE_NOT_DECLARED',
    path: use.path,
    detail: `expression ${use.expression} reads table ${use.tableId}, which the artifact does not declare in datasets`,
    cause: { kind: 'dataset', tableId: use.tableId, expression: use.expression },
  };
}

/** The table ids the artifact pins, read defensively: `readArtifact` does not validate a pin. */
function declaredTables(compiled: CompiledSchema): ReadonlySet<string> {
  const declared = new Set<string>();
  for (const pin of compiled.datasets ?? []) {
    const tableId: unknown = pin.tableId;
    if (typeof tableId === 'string' && tableId !== '') declared.add(tableId);
  }
  return declared;
}

/**
 * The first table an expression reads without a declaration, or `undefined`.
 *
 * A dataset built-in names its table as a literal path in its first operand, and the table name
 * is not a record read: the walk starts at the second operand so a table called `f_code` is not
 * mistaken for a field, and continues through every other child.
 */
function firstUndeclaredTable(root: ExprNode, declared: ReadonlySet<string>): string | undefined {
  const stack: ExprNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) break;
    switch (node.kind) {
      case 'literal':
        break;
      case 'path':
        break;
      case 'list':
        pushAll(stack, node.items);
        break;
      case 'and':
      case 'or':
      case 'coalesce':
        pushAll(stack, node.args);
        break;
      case 'not':
        stack.push(node.args[0]);
        break;
      case 'compare':
      case 'if':
        pushAll(stack, node.args);
        break;
      case 'call': {
        const table = node.args[0];
        if (!DATASET_BUILTINS.has(node.op)) {
          pushAll(stack, node.args);
          break;
        }
        if (table !== undefined && table.kind === 'path' && !declared.has(table.path)) {
          return table.path;
        }
        pushAll(stack, node.args.slice(1));
        break;
      }
      case 'comprehension':
        stack.push(node.source);
        if (node.valueExpr !== undefined) stack.push(node.valueExpr);
        if (node.predicate !== undefined) stack.push(node.predicate);
        break;
    }
  }
  return undefined;
}
