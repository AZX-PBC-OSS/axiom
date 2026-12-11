import { RESERVED_CONTEXT_ROOTS, memberOf, toContextRootKey } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  ContextRoot,
  DatasetDeclaration,
  ExprNode,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';
import { ExpressionCompileError } from './diagnostics.js';
import { analyseExpression } from './lint.js';
import type { LintFinding } from './lint.js';
import { closestNames } from './suggest.js';
import type { LeafCandidate } from './suggest.js';
import { recordLeafCandidates } from './typecheck/candidates.js';
import { callType } from './typecheck/calls.js';
import { compareType } from './typecheck/comparison.js';
import {
  coalesceType,
  comprehensionType,
  conditionalType,
  listType,
  logicalType,
  notType,
} from './typecheck/compound.js';
import type { CheckContext } from './typecheck/context.js';
import type { UndecidedFold } from './typecheck/fold.js';
import { gateFoldDetail, isGateFoldOperator } from './typecheck/gate-folds.js';
import { pathType } from './typecheck/paths.js';
import type { StaticType } from './typecheck/types.js';
import {
  arrayElementType,
  literalMoneyDomain,
  literalQuantityDomain,
  primitiveType,
} from './typecheck/types.js';

/**
 * Static typing of Expr v1, `spec/semantics/expr-v1.md` section 6 and the per-built-in
 * table.
 *
 * Every expression has exactly one type, resolved against the declarations it is compiled
 * for. A refusal names the offending segment with the expected and actual types, and a
 * misspelled identifier or path segment carries a bounded suggestion drawn from the
 * declarations in scope.
 *
 * This entry resolves declarations and walks the tree; the type algebra is `typecheck/types`,
 * paths `typecheck/paths`, the structural forms `typecheck/compound`, and each operator
 * family its own module under `typecheck/`.
 */

export type { StaticType } from './typecheck/types.js';
export type { UndecidedFold } from './typecheck/fold.js';
export { typeName } from './typecheck/types.js';

/**
 * The declaration maps one compilation's checkers share.
 *
 * Keyed by the declaration object the compilation owns, so the index is built once and every
 * slot reads it. Nothing here is mutated after construction: a checker only reads these maps.
 */
interface CheckerIndex {
  readonly fields: ReadonlyMap<string, CompiledField>;
  /** Every declared array by its document-wide id, including one a record holds. */
  readonly arraysById: ReadonlyMap<string, CompiledField>;
  readonly contextRoots: ReadonlyMap<string, ContextRoot>;
  readonly datasets: ReadonlyMap<string, DatasetDeclaration>;
  /**
   * The record members a bare unknown identifier could have meant, walked on first use.
   *
   * A compile whose expressions all resolve never pays for the walk, and one that refuses a
   * misspelt name pays for it once per declarations object rather than once per refusal.
   */
  readonly recordLeafCandidates: readonly LeafCandidate[];
}

const INDEX_BY_DECLARATIONS = new WeakMap<ExpressionDeclarations, CheckerIndex>();

function checkerIndex(declarations: ExpressionDeclarations): CheckerIndex {
  const cached = INDEX_BY_DECLARATIONS.get(declarations);
  if (cached !== undefined) return cached;
  const fields = new Map((declarations.fields ?? []).map((field) => [field.fieldId, field]));
  const arraysById = new Map<string, CompiledField>();
  const indexArrays = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      if (member.primitive === 'array') arraysById.set(member.fieldId, member);
      indexArrays(member.fields ?? []);
    }
  };
  indexArrays(declarations.fields ?? []);
  const contextRoots = new Map(
    (declarations.context?.roots ?? []).map((root) => [toContextRootKey(root.path), root]),
  );
  // The reserved roots are in scope for every schema, declared or not. A declaration of one is
  // refused at the document boundary, so no declared root can shadow the environment's value.
  for (const root of RESERVED_CONTEXT_ROOTS) {
    if (!contextRoots.has(root.path)) {
      contextRoots.set(root.path, { path: root.path, primitive: root.primitive });
    }
  }
  const datasets = new Map(
    (declarations.datasets ?? []).map((dataset) => [dataset.tableId, dataset]),
  );
  let leafCandidates: readonly LeafCandidate[] | undefined;
  const index: CheckerIndex = {
    fields,
    arraysById,
    contextRoots,
    datasets,
    get recordLeafCandidates() {
      // Read from the same map path resolution uses, so a suggestion always names a read the
      // checker can resolve.
      leafCandidates ??= recordLeafCandidates([...fields.values()]);
      return leafCandidates;
    },
  };
  INDEX_BY_DECLARATIONS.set(declarations, index);
  return index;
}

/** The compiler's per-expression state: declarations, binders and source offsets. */
class Checker implements CheckContext {
  private readonly offsets: WeakMap<ExprNode, number>;
  private readonly powerOperators: WeakSet<ExprNode>;
  private readonly lengthProperties: WeakSet<ExprNode>;
  private readonly inlinedNodes: WeakSet<ExprNode> | undefined;
  readonly fields: ReadonlyMap<string, CompiledField>;
  readonly contextRoots: ReadonlyMap<string, ContextRoot>;
  readonly datasets: ReadonlyMap<string, DatasetDeclaration>;
  /** The declaration index this expression's maps and suggestion candidates come from. */
  private readonly declarationIndex: CheckerIndex;
  private scopedBindings: ReadonlyMap<string, StaticType> = new Map();
  /** Where a fold that is legal but undecided on an empty list is recorded. */
  private readonly onUndecidedFold: ((finding: UndecidedFold) => void) | undefined;
  /** Whether this build admits `matches`; a build that forbids regex refuses every call. */
  readonly allowRegex: boolean;
  /**
   * Whether this expression may read the gate fold. A document compiles its gate rules with
   * the fold in force; `compileExpr` has no gate host, so it passes false and the name is
   * refused rather than compiled into a call nothing can answer.
   */
  private readonly allowGateFolds: boolean;

  constructor(
    declarations: ExpressionDeclarations,
    offsets: WeakMap<ExprNode, number>,
    scope: ExpressionScope = {},
    powerOperators: WeakSet<ExprNode> = new WeakSet(),
    lengthProperties: WeakSet<ExprNode> = new WeakSet(),
  ) {
    this.offsets = offsets;
    this.powerOperators = powerOperators;
    this.lengthProperties = lengthProperties;
    this.inlinedNodes = scope.inlinedNodes;
    this.onUndecidedFold = scope.onUndecidedFold;
    this.allowRegex = scope.allowRegex ?? true;
    this.allowGateFolds = scope.allowGateFolds ?? true;
    // The four maps are derived from the compilation's one declaration object, so they are
    // built once per compilation rather than once per expression slot: a 500-field document
    // with 500 rules otherwise rebuilds every index 500 times.
    const index = checkerIndex(declarations);
    this.declarationIndex = index;
    this.fields = index.fields;
    this.contextRoots = index.contextRoots;
    this.datasets = index.datasets;
    // An item-scoped expression reads its row through the same implicit binders a comprehension
    // offers, so they are already in scope when the expression is checked. Field ids are unique
    // across the document, and an option may belong to a row of an array a record holds.
    const itemFieldId = scope.itemFieldId;
    if (itemFieldId !== undefined) {
      const array = index.arraysById.get(itemFieldId);
      if (array === undefined) {
        throw new ExpressionCompileError(
          'UNKNOWN_IDENTIFIER',
          0,
          `an item-scoped expression addresses \`${itemFieldId}\`, which is not a declared array`,
          closestNames(itemFieldId, [...index.arraysById.keys()]),
        );
      }
      const element = arrayElementType(array);
      if (element === undefined) {
        throw new ExpressionCompileError(
          'UNKNOWN_IDENTIFIER',
          0,
          `an item-scoped expression addresses \`${itemFieldId}\`, which declares no item type`,
        );
      }
      const bindings = new Map<string, StaticType>();
      for (const name of ['$it', '$prev', '$next'] as const) bindings.set(name, element);
      bindings.set('$i', primitiveType('integer'));
      // `$row` is the owner's own row, stable across a nested comprehension: `$it` is rebound
      // by each iteration, so a body that iterates the row's own list would otherwise lose
      // the row it is deciding. A bare record member stays readable by its path.
      bindings.set('$row', element);
      this.scopedBindings = bindings;
    }
  }

  check(node: ExprNode): StaticType {
    switch (node.kind) {
      case 'literal':
        return primitiveType(
          node.domain,
          node.domain === 'money' ? literalMoneyDomain(node.value) : undefined,
          false,
          node.domain === 'quantity' ? literalQuantityDomain(node.value) : undefined,
        );
      case 'path':
        return pathType(this, node);
      case 'list':
        return listType(this, node);
      case 'and':
      case 'or':
        return logicalType(this, node);
      case 'not':
        return notType(this, node);
      case 'compare':
        return compareType(this, node);
      case 'if':
        return conditionalType(this, node);
      case 'coalesce':
        return coalesceType(this, node);
      case 'call': {
        // The type is checked first, so an ill-formed gate fold (a computed rule id, an
        // unknown arity) is refused for that cause, exactly as the document door refuses it
        // before its placement cross-check. Only then is the fold's home decided.
        const type = callType(this, node);
        if (!this.allowGateFolds && isGateFoldOperator(node.op)) {
          throw new ExpressionCompileError(
            'RULE_REFERENCE',
            this.offsetOf(node),
            gateFoldDetail([node.op]),
          );
        }
        return type;
      }
      case 'comprehension':
        return comprehensionType(this, node);
    }
  }

  bindings(): ReadonlyMap<string, StaticType> {
    return this.scopedBindings;
  }

  replaceBindings(bindings: ReadonlyMap<string, StaticType>): void {
    this.scopedBindings = bindings;
  }

  mismatch(node: ExprNode, detail: string): ExpressionCompileError {
    return new ExpressionCompileError('TYPE_MISMATCH', this.offsetOf(node), detail);
  }

  offsetOf(node: ExprNode): number {
    return this.offsets.get(node) ?? 0;
  }

  isPowerOperator(node: ExprNode): boolean {
    return this.powerOperators.has(node);
  }

  isLengthProperty(node: ExprNode): boolean {
    return this.lengthProperties.has(node);
  }

  isInlinedNode(node: ExprNode): boolean {
    return this.inlinedNodes?.has(node) ?? false;
  }

  fieldAtPath(path: string): CompiledField | undefined {
    const segments = path.split('.');
    const [head, ...rest] = segments;
    if (head === undefined) return undefined;
    if (head.startsWith('$')) {
      // `$it`, `$prev` and `$next` are rebound by every comprehension, so a declaration reached
      // through them cannot be attributed to the list a fold reads. `$row` is stable, but its
      // members are declared inside an array row, where v1 refuses `minItems`
      // (`MODEL-2.1.17`): no declaration there can prove the list non-empty, so neither
      // resolves to one.
      return undefined;
    }
    // A context root declares an item domain but no cardinality, so it proves nothing here.
    if (head === 'context') return undefined;
    const first = this.fields.get(head);
    if (first === undefined) return undefined;
    let current = first;
    for (const segment of rest) {
      // A member reached through an array is declared inside a row, where v1 refuses
      // `minItems`; the declaration exists but cannot carry the proof the fold needs.
      if (current.primitive === 'array') return undefined;
      const member = memberOf(current, segment);
      if (member === undefined) return undefined;
      current = member;
    }
    return current;
  }

  reportUndecidedFold(finding: UndecidedFold): void {
    this.onUndecidedFold?.(finding);
  }

  recordLeafCandidates(): readonly LeafCandidate[] {
    return this.declarationIndex.recordLeafCandidates;
  }
}

/** The implicit binders a rule's own scope puts in force, and where fold findings go. */
export interface ExpressionScope {
  /** The array an item-scoped expression addresses, whose item is `$it`. */
  readonly itemFieldId?: string;
  /**
   * Where a fold that is legal but undecided on an empty list is recorded, so a caller decides
   * whether the finding becomes a warning beside the artifact or is discarded with a refusal.
   */
  readonly onUndecidedFold?: (finding: UndecidedFold) => void;
  /**
   * Whether the build admits `matches`, defaulting to true. A caller that forbids regular
   * expressions in its documents sets this false, and every `matches` call is then refused at
   * compile time with a sentence naming the build rather than the pattern.
   */
  readonly allowRegex?: boolean;
  /**
   * Where a warning the static analysis proves is recorded. The compiler attaches the document
   * path, because the checker knows the expression's offsets and not where the slot lives.
   */
  readonly onLintFinding?: (finding: LintFinding) => void;
  /**
   * Whether this expression may read the gate fold (`rule_ok`, `no_blocking` and the step
   * folds). Defaults to true; the document compiler owns the gate rule that supplies the fold,
   * while `compileExpr` has no gate host and passes false.
   */
  readonly allowGateFolds?: boolean;
  /**
   * Nodes in the checked tree that originated from an inlined computed definition rather than
   * from the current expression slot, used to avoid re-reporting aggregate warnings that already
   * belong to the definition's own slot.
   */
  readonly inlinedNodes?: WeakSet<ExprNode>;
}

/** Type-checks a parsed expression against its declarations and the scope it runs in. */
export function checkExpression(
  declarations: ExpressionDeclarations,
  node: ExprNode,
  offsets: WeakMap<ExprNode, number>,
  scope: ExpressionScope = {},
  powerOperators: WeakSet<ExprNode> = new WeakSet(),
  lengthProperties: WeakSet<ExprNode> = new WeakSet(),
): StaticType {
  const checker = new Checker(declarations, offsets, scope, powerOperators, lengthProperties);
  const type = checker.check(node);
  // The constant and bound analysis runs once after typing, so a refusal it raises is the same
  // diagnostic shape a type refusal is and a warning rides beside a document that still compiles.
  // A compiled form (no `onLintFinding` callback) skips the pass: the artifact is machine-made,
  // and a fixture may deliberately carry a literal the evaluator refuses at run time.
  if (scope.onLintFinding !== undefined) {
    for (const finding of analyseExpression(checker, node)) {
      scope.onLintFinding(finding);
    }
  }
  return type;
}

/**
 * The lint pass over the analysis tree, separate from the tree the author's slot emits.
 *
 * `compileExpressionSlot` types the emitted node, where the `in`-to-`contains` lowering must
 * land, and analyses the substituted copy, where a computed definition is visible. The copy
 * brings its own offsets map, so a finding inside it keeps the position of the path it reads
 * rather than collapsing to `0`.
 */
export function lintExpression(
  declarations: ExpressionDeclarations,
  node: ExprNode,
  offsets: WeakMap<ExprNode, number>,
  onFinding: (finding: LintFinding) => void,
  scope: ExpressionScope = {},
): void {
  const checker = new Checker(declarations, offsets, scope);
  for (const finding of analyseExpression(checker, node)) onFinding(finding);
}

/**
 * Collects undecided-fold findings over the substituted analysis tree, where pure computed
 * definitions are visible (so a computed non-empty list literal proves a fold decided).
 *
 * Returns `undefined` when static typing fails on the substituted tree (for example, when a
 * compute rule widens an integer into a decimal field read by a decimal-only built-in, or when
 * the computed definition is itself ill-typed), allowing the caller to fall back to the findings
 * recorded on the emitted tree.
 */
export function undecidedFolds(
  declarations: ExpressionDeclarations,
  node: ExprNode,
  offsets: WeakMap<ExprNode, number>,
  scope: ExpressionScope = {},
): readonly UndecidedFold[] | undefined {
  const findings: UndecidedFold[] = [];
  const checker = new Checker(declarations, offsets, {
    ...scope,
    onUndecidedFold: (finding) => findings.push(finding),
  });
  try {
    checker.check(node);
    return findings;
  } catch (error) {
    if (error instanceof ExpressionCompileError) return undefined;
    throw error;
  }
}
