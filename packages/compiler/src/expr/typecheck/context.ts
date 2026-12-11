import type {
  CompiledField,
  ContextRoot,
  DatasetDeclaration,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import type { ExpressionCompileError } from '../diagnostics.js';
import type { LeafCandidate } from '../suggest.js';
import type { StaticType } from './types.js';
import type { UndecidedFold } from './undecided-fold.js';

/**
 * The declarations and state one type-checking pass holds, as every operator family reads it.
 *
 * The checker owns the declarations, the implicit binders and the source offsets; a family
 * reads a declaration, recurses into an operand and raises a refusal through this surface
 * rather than reaching into the walk.
 */
export interface CheckContext {
  readonly fields: ReadonlyMap<string, CompiledField>;
  readonly contextRoots: ReadonlyMap<string, ContextRoot>;
  readonly datasets: ReadonlyMap<string, DatasetDeclaration>;
  /** The implicit binders in scope (`$it`, `$prev`, `$next`, `$i`, comprehension binders). */
  bindings(): ReadonlyMap<string, StaticType>;
  replaceBindings(bindings: ReadonlyMap<string, StaticType>): void;
  check(node: ExprNode): StaticType;
  offsetOf(node: ExprNode): number;
  mismatch(node: ExprNode, detail: string): ExpressionCompileError;
  /**
   * The declaration a path names, when it names a declared field.
   *
   * A context root, a rule's implicit binder or a member a value carries intrinsically states no
   * field declaration here; the checker answers `undefined` rather than inventing one, so a
   * cardinality proof is only made from a declaration the document actually states.
   */
  fieldAtPath(path: string): CompiledField | undefined;
  /** Record a fold that compiles but decides nothing when its list is empty. */
  reportUndecidedFold(finding: UndecidedFold): void;
  /**
   * Every record member a bare unknown identifier could have meant, read through the declared
   * records.
   *
   * The walk is a read of the declarations the checker already holds, so it answers the same
   * paths for every expression of one compilation and is computed once for them.
   */
  recordLeafCandidates(): readonly LeafCandidate[];
  /**
   * Whether this build admits `matches`. A false value refuses every call rather than only the
   * literal-pattern forms, because the operator itself is what the build disables.
   */
  readonly allowRegex: boolean;
  /** Whether this `pow` node was the authored `**`/`^` spelling. */
  isPowerOperator(node: ExprNode): boolean;
  /** Whether this `member` call was parsed from postfix `.length` syntax. */
  isLengthProperty(node: ExprNode): boolean;
  /** Whether this node came from an inlined computed definition rather than the current slot. */
  isInlinedNode(node: ExprNode): boolean;
}
