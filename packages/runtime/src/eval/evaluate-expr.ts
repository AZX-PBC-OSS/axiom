import type { RuntimeValue } from '../expr/builtins.js';
import { diagnosticDoc } from '../expr/diagnostics.js';
import { liftOutcome } from '../expr/logic.js';
import { AxiomError } from '../model/errors.js';
import type {
  CompiledExpression,
  CompiledField,
  Diagnostic,
  ExpressionDeclarations,
  Outcome,
} from '../model/types.js';
import type { EvaluationEnv, EvaluationInput } from '../model/access.js';
import { isUndetermined, UNKNOWN } from '../model/types.js';
import { toEvaluationContext, toLookupPort } from '../model/wire.js';
import { assertExpressionReceipt } from './receipt.js';
import { createAccessWindow } from './access/window.js';
import { stillRedacted } from './access/projection.js';
import { contextRowCount, declaredRowCount, evaluationBudget } from './budget.js';
import { diagnosticOfEngineError } from './error-diagnostic.js';
import { ExpressionEvaluator } from './expression.js';
import { declaredColumnsOf } from './expr/host.js';
import {
  indexContextRoots,
  indexFields,
  NO_VISIBLE_RULES,
  RecordReader,
  reservedContextValues,
} from './reader.js';
import type { ContextRootDeclaration } from './reader.js';
import { freezeTree } from './seal.js';

/** The declaration index a compiled expression is read through: input-independent. */
interface DeclarationIndex {
  readonly fieldsByPath: ReadonlyMap<string, CompiledField>;
  readonly contextRoots: ReadonlyMap<string, ContextRootDeclaration>;
}

const DECLARATION_INDEXES: WeakMap<ExpressionDeclarations, DeclarationIndex> = new WeakMap();

/**
 * The field and context index of one declaration set, built once.
 *
 * A guard is evaluated once per interaction and the declaration set is the artifact's, not
 * the record's, so rebuilding a 500-field index for every call was work the input could
 * never change. The declarations are frozen when first indexed for the same reason the
 * compiled schema is: a cache keyed by object identity is only sound while the object
 * cannot change under it.
 */
function declarationIndex(declarations: ExpressionDeclarations): DeclarationIndex {
  const cached = DECLARATION_INDEXES.get(declarations);
  if (cached !== undefined) return cached;
  freezeTree(declarations);
  const index: DeclarationIndex = {
    fieldsByPath: indexFields(declarations.fields ?? []),
    contextRoots: indexContextRoots(declarations.context?.roots),
  };
  DECLARATION_INDEXES.set(declarations, index);
  return index;
}

/**
 * A standalone expression evaluation.
 *
 * The result is a tagged union rather than a value with a flag: a guard reads the
 * `outcome` member, a caller that compiled a scalar expression reads `value`, and a
 * refusal is its own variant carrying the diagnostic, so no caller can mistake a failed
 * evaluation for a decided one.
 */
export type ExprEvaluation =
  | {
      readonly kind: 'outcome';
      readonly outcome: Outcome;
      readonly value: RuntimeValue;
      readonly diagnostics: readonly Diagnostic[];
    }
  | {
      readonly kind: 'value';
      readonly value: RuntimeValue;
      readonly diagnostics: readonly Diagnostic[];
    }
  | {
      /**
       * The expression could not be decided: a construct that raised an
       * engine error decides nothing, so the guard outcome is `UNKNOWN` and the diagnostic
       * carries the cause instead of a plausible value. `diagnostics` keeps the trail the
       * expression recorded before it raised, the cause last: a guard that resolved a stale
       * table and then failed still says the table was missing.
       */
      readonly kind: 'failed';
      readonly outcome: 'UNKNOWN';
      readonly diagnostic: Diagnostic;
      readonly diagnostics: readonly Diagnostic[];
    };

function diagnosticFor(error: AxiomError): Diagnostic {
  // A guard has no rule around it, so its operation is the expression itself. The builder is the
  // same one a rule uses, so a guard and a rule report one refusal the same way.
  return diagnosticOfEngineError(error, { operation: 'expression' });
}

/**
 * Evaluates a compiled expression against `record ⊕ context` and the environment's
 * capability flags, `spec/semantics/context-v1.md`. It is a pure function of
 * its arguments: no clock, locale, randomness or mutable global is read, and the input is
 * never mutated.
 *
 * An absent top-level value is `UNKNOWN`, the same lifting gives a missing
 * reading; a boolean value carries the guard `outcome` its type promises.
 */
export function evaluateExpr(
  compiled: CompiledExpression,
  input: EvaluationInput,
  env: EvaluationEnv = {},
): ExprEvaluation {
  assertExpressionReceipt(compiled);
  // A guard reads declared datasets through the same port a schema evaluation does, and this
  // door does not construct `Evaluation` (which is where the other doors read it), so the port
  // is checked here: a partial one would otherwise fail inside the first `in_set` or `lookup`
  // call rather than at the call that supplied it.
  if (env.lookup !== undefined) toLookupPort(env.lookup, '$.lookup');
  const declarations: ExpressionDeclarations = compiled.declarations;
  // A guard reads its context through the same door a schema evaluation does: the record is
  // closed by the declared roots, so a root nested under its first segment is refused at
  // `$.context.<key>` rather than read as absent and reported `UNKNOWN` with no cause. The
  // check throws here, as `evaluate()` does for the same malformed input.
  const context = toEvaluationContext(
    declarations.context === undefined ? {} : { context: declarations.context },
    input.context,
  );
  const checkedInput: EvaluationInput = {
    ...input,
    ...(context === undefined ? {} : { context }),
    // A guard reads the same session value a form reads: the reference this session wrote is no
    // longer the server's redaction, while every sibling and enclosing payload stays withheld.
    ...(input.redacted === undefined
      ? {}
      : {
          redacted: stillRedacted(declarations.fields ?? [], input.redacted, input.sessionWrites),
        }),
  };
  const index = declarationIndex(declarations);
  const diagnostics: Diagnostic[] = [];
  const columnsOf = declaredColumnsOf(env.lookup);
  const reader = new RecordReader(
    {
      fieldsByPath: index.fieldsByPath,
      contextRoots: index.contextRoots,
      // A guard reads the reserved roots from the environment and the declarations it was
      // compiled against, exactly as a rule inside a schema does.
      reservedRoots: reservedContextValues(env.recordDate, declarations.schemaVersion),
    },
    checkedInput,
    createAccessWindow(declarations.fields ?? [], checkedInput, env),
    new Set(env.capabilities ?? []),
    (code, fieldId) => {
      const doc = diagnosticDoc(code);
      diagnostics.push({ code, severity: doc.severity, messageKey: doc.messageKey, fieldId });
    },
    // A guard is evaluated outside any schema's rules, so no `visible` rule can hide a
    // field from it.
    NO_VISIBLE_RULES,
  );
  const evaluator = new ExpressionEvaluator(
    reader,
    {
      port: env.lookup,
      ...(columnsOf === undefined ? {} : { columnsOf }),
      recordDate: env.recordDate,
      // A guard result is not an evaluation report, so a resolved hit's provenance has no
      // destination here; the caller that needs seven-year provenance evaluates the rule in
      // a report. A table the call could not resolve is still reported.
      recordProvenance: () => undefined,
      recordStaleData: (tableId, reason) => {
        const doc = diagnosticDoc('STALE_DATA');
        diagnostics.push({
          code: 'STALE_DATA',
          severity: doc.severity,
          messageKey: doc.messageKey,
          params: { tableId, reason },
        });
      },
    },
    undefined,
    evaluationBudget(
      declaredRowCount(declarations.fields, checkedInput.values) +
        contextRowCount(declarations.context?.roots, checkedInput.context),
      1,
    ),
  );
  try {
    // One standalone expression is one rule's worth of work, so its allowance is the
    // per-rule allowance and the pass ceiling is not separately reachable here.
    evaluator.beginRule();
    const evaluated = evaluator.evaluate(compiled.expr);
    if (evaluated.kind === 'absent') {
      return { kind: 'outcome', outcome: 'UNKNOWN', value: UNKNOWN, diagnostics };
    }
    if (isUndetermined(evaluated.value)) {
      return {
        kind: 'outcome',
        outcome: evaluated.value.undetermined,
        value: evaluated.value,
        diagnostics,
      };
    }
    if (typeof evaluated.value === 'boolean') {
      return {
        kind: 'outcome',
        outcome: liftOutcome(evaluated.value),
        value: evaluated.value,
        diagnostics,
      };
    }
    return { kind: 'value', value: evaluated.value, diagnostics };
  } catch (error) {
    if (!(error instanceof AxiomError)) throw error;
    const cause = diagnosticFor(error);
    return {
      kind: 'failed',
      outcome: 'UNKNOWN',
      diagnostic: cause,
      diagnostics: [...diagnostics, cause],
    };
  }
}
