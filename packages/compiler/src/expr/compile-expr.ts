import type {
  CompiledExpression,
  CompiledField,
  ContextRoot,
  DatasetColumn,
  DatasetDeclaration,
  ExpressionDeclarations,
  FieldItem,
  FieldOption,
  OptionSource,
} from '@azx-pbc/axiom-runtime';
import type { CompileWarning } from '../compile/warning.js';
import { normalizeInput } from '../input-types.js';
import type { AllowUndefinedOptionals, AllowUndefinedOptionalsUnion } from '../input-types.js';
import { deprecationWarnings } from './deprecation.js';
import { ExpressionCompileError } from './diagnostics.js';
import type { ExprDiagnostic } from './diagnostics.js';
import { lintWarnings } from './lint-warnings.js';
import type { LintFinding } from './lint.js';
import { parseExpression } from './parser.js';
import { checkExpression } from './typecheck.js';
import type { UndecidedFold } from './typecheck.js';
import { booleanOutcomeMismatchDetail, isBooleanOutcome } from './typecheck/types.js';
import { undecidedWarnings } from './undecided.js';

/** Caller-supplied item declaration admitting explicit `undefined` optionals. */
type FieldItemInput = AllowUndefinedOptionals<FieldItem>;

/** Caller-supplied field option admitting explicit `undefined` optionals. */
type FieldOptionInput = AllowUndefinedOptionals<FieldOption>;

/** Caller-supplied option source admitting explicit `undefined` optionals. */
type OptionSourceInput = AllowUndefinedOptionalsUnion<OptionSource>;

/** Caller-supplied context root admitting explicit `undefined` optionals. */
interface ContextRootInput extends Omit<AllowUndefinedOptionals<ContextRoot>, 'items'> {
  readonly items?: FieldItemInput | undefined;
}

/** Caller-supplied dataset declaration admitting explicit `undefined` optionals. */
interface DatasetDeclarationInput
  extends Omit<AllowUndefinedOptionals<DatasetDeclaration>, 'columns'> {
  readonly columns?: readonly AllowUndefinedOptionals<DatasetColumn>[] | undefined;
}

/** Caller-supplied compiled field declaration admitting explicit `undefined` optionals. */
interface CompiledFieldInput
  extends Omit<
    AllowUndefinedOptionals<CompiledField>,
    'fields' | 'items' | 'options' | 'optionSource' | 'rowKey'
  > {
  readonly options?: readonly FieldOptionInput[] | undefined;
  readonly optionSource?: OptionSourceInput | undefined;
  readonly items?: FieldItemInput | undefined;
  readonly fields?: readonly CompiledFieldInput[] | undefined;
  readonly rowKey?:
    | {
        readonly mode: 'natural' | 'assigned';
        readonly fieldId?: string | undefined;
      }
    | undefined;
}

/**
 * Caller-supplied expression declarations under `exactOptionalPropertyTypes: true`.
 *
 * Every declared optional property on `ExpressionDeclarations` (and its nested field, item,
 * context root, dataset declaration and column shapes) admits `| undefined`, while index
 * signatures such as `annotations` remain untouched. `compileExpr` strips explicit `undefined`
 * members recursively into canonical `ExpressionDeclarations` before static checking and before
 * placing them onto `CompiledExpression.declarations`, so `canonicalizeRestricted` always succeeds.
 */
export interface ExpressionDeclarationsInput {
  readonly fields?: readonly CompiledFieldInput[] | undefined;
  readonly context?: { readonly roots: readonly ContextRootInput[] } | undefined;
  readonly datasets?: readonly DatasetDeclarationInput[] | undefined;
  readonly schemaVersion?: number | undefined;
}

/** Options accepted by `compileExpr`. */
export interface CompileExprOptions {
  /** Whether the expression may call `matches`; defaults to `true`. */
  readonly allowRegex?: boolean | undefined;
  /**
   * When `'boolean'`, enforces that the compiled expression produces a boolean outcome
   * (`boolean` or `null`), sharing `isBooleanOutcome` and the same structured `TYPE_MISMATCH`
   * diagnostic with schema condition slots.
   */
  readonly expectedType?: 'boolean' | undefined;
}

/**
 * The outcome of compiling one standalone expression: the artifact a runtime evaluates, or
 * the refusal that stopped it. A refusal is data, not a thrown error, so a backend guard
 * compiler can report it the same way `compile()` reports a document problem. Parsing and
 * static typing stop at the first refusal, so `diagnostics` carries one entry today and the
 * list shape leaves room for a later pass that reports several without a breaking change.
 */
export type CompileExprResult =
  | {
      readonly ok: true;
      readonly expression: CompiledExpression;
      /**
       * Advice about the source — a deprecated built-in or a fold that may decide nothing —
       * never a reason the expression was refused.
       */
      readonly warnings: readonly CompileWarning[];
    }
  | { readonly ok: false; readonly diagnostics: readonly ExprDiagnostic[] };

/**
 * Compiles authored Expr v1 source into the closed AST.
 *
 * The declarations are the record and context the expression will be evaluated against;
 * they travel with the artifact, so the static check that accepted the expression and the
 * runtime that evaluates it read one set of declarations. Parsing and static typing both
 * refuse before anything is returned, because a construct that can be proved invalid must
 * never reach evaluation.
 */
export function compileExpr(
  source: string,
  declarations: ExpressionDeclarationsInput,
  options: CompileExprOptions = {},
): CompileExprResult {
  // The declared type is text, but a JavaScript caller can hand over anything (a request body,
  // a value a form store held). This entry's contract is that a refusal is data, so a non-text
  // source is answered as an unreadable expression instead of a `TypeError` from the lexer.
  if (typeof source !== 'string') {
    return {
      ok: false,
      diagnostics: [
        new ExpressionCompileError(
          'EXPR_PARSE_ERROR',
          0,
          `the expression must be supplied as text; received ${describeExprSource(source)}`,
        ).diagnostic,
      ],
    };
  }
  const normalizedDeclarations = normalizeInput<ExpressionDeclarations>(declarations);
  try {
    const { node, offsets, powerOperators, lengthProperties, deprecations } =
      parseExpression(source);
    const findings: UndecidedFold[] = [];
    const lint: LintFinding[] = [];
    const type = checkExpression(
      normalizedDeclarations,
      node,
      offsets,
      {
        onUndecidedFold: (finding) => findings.push(finding),
        onLintFinding: (finding) => lint.push(finding),
        allowRegex: options.allowRegex ?? true,
        // The standalone door has no rule set and no gate: a fold would name state the
        // evaluator's host does not carry, so the name is refused here rather than returned
        // as an expression no caller can evaluate.
        allowGateFolds: false,
      },
      powerOperators,
      lengthProperties,
    );
    if (options.expectedType === 'boolean' && !isBooleanOutcome(type)) {
      throw new ExpressionCompileError(
        'TYPE_MISMATCH',
        offsets.get(node) ?? 0,
        booleanOutcomeMismatchDetail('this expression', type),
        [],
        'boolean',
      );
    }
    return {
      ok: true,
      expression: { exprVersion: 1, expr: node, declarations: normalizedDeclarations },
      warnings: [
        ...deprecationWarnings(deprecations, '$'),
        ...undecidedWarnings(findings, '$'),
        ...lintWarnings(lint, '$'),
      ],
    };
  } catch (error) {
    if (error instanceof ExpressionCompileError) {
      return { ok: false, diagnostics: [error.diagnostic] };
    }
    throw error;
  }
}

/** What a caller supplied instead of expression text, named without reading into it. */
function describeExprSource(source: unknown): string {
  if (source === null) return 'null';
  if (Array.isArray(source)) return 'an array';
  return `a value of type ${typeof source}`;
}
