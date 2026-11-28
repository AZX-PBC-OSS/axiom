/**
 * Standalone workflow guards: `compileExpr` then `evaluateExpr` against a record and a context,
 * with no form attached.
 *
 * A host's orchestration layer asks questions a form does not own — "may this service be booked
 * on this date", "what does the case table say the floor is", "is the caller trusted enough to
 * see the audit trail" — and the answer must be the same one a rule inside a schema would get.
 * The declarations travel with the compiled expression, so a guard is typed against exactly the
 * artifact it was compiled for, and a table call resolves against the host's store.
 */
import { compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  CompiledExpression,
  EvaluationEnv,
  EvaluationInput,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';
import type { Fixture } from '../artifacts.js';
import type { ClaimResult } from '../claim.js';
import { claim } from '../claim.js';

export interface GuardsProof {
  readonly claims: readonly ClaimResult[];
}

/** The declarations an artifact carries that a standalone expression is typed against. */
function declarationsOf(fixture: Fixture): ExpressionDeclarations {
  return {
    fields: fixture.artifact.fields,
    ...(fixture.artifact.context === undefined ? {} : { context: fixture.artifact.context }),
    datasets: fixture.declarations,
    schemaVersion: fixture.artifact.schemaVersion,
  };
}

/** One compiled guard, refused with its diagnostics when the expression does not compile. */
function compileGuard(fixture: Fixture, source: string): CompiledExpression {
  const compiled = compileExpr(source, declarationsOf(fixture));
  if (!compiled.ok) {
    const findings = compiled.diagnostics
      .map((diagnostic) => `${diagnostic.code} ${diagnostic.messageKey}`)
      .join('; ');
    throw new Error(`the guard \`${source}\` did not compile: ${findings}`);
  }
  return compiled.expression;
}

/** The boolean one guard answered, from an evaluation that either decided it or refused. */
function answered(
  guard: CompiledExpression,
  input: EvaluationInput,
  env: EvaluationEnv,
): boolean | 'UNDETERMINED' {
  const evaluated = evaluateExpr(guard, input, env);
  switch (evaluated.kind) {
    case 'outcome':
      return evaluated.outcome === 'PASS'
        ? true
        : evaluated.outcome === 'FAIL'
          ? false
          : 'UNDETERMINED';
    case 'value':
      return typeof evaluated.value === 'boolean' ? evaluated.value : 'UNDETERMINED';
    case 'failed':
      return 'UNDETERMINED';
  }
}

export function proveGuards(scheduling: Fixture, inspection: Fixture): GuardsProof {
  const schedulingEnv: EvaluationEnv = {
    recordDate: '2026-09-01',
    lookup: scheduling.store,
  };
  const published = compileGuard(scheduling, 'in_set(t_service_catalogue, f_service)');
  const floor = compileGuard(
    scheduling,
    'sum(r in decide_keys(t_service_floor, [f_service]): $it.floor_minor)',
  );
  const capability = compileGuard(scheduling, 'has_cap("audit")');
  // A guard that reads the reserved record date and a declared context root: no form, no
  // report — just the record, the context and the host's date.
  const visited = compileGuard(
    inspection,
    'days_between(context.last_inspected_on, context.record_date) >= 30',
  );

  const repair: EvaluationInput = { values: { f_service: 'repair' } };
  const survey: EvaluationInput = { values: { f_service: 'survey' } };
  const floorOf = (input: EvaluationInput): unknown => {
    const evaluated = evaluateExpr(floor, input, schedulingEnv);
    return evaluated.kind === 'value' || evaluated.kind === 'outcome' ? evaluated.value : undefined;
  };

  return {
    claims: [
      claim(
        'a guard resolves a published-service question through the host store exactly as a rule would',
        answered(published, repair, schedulingEnv) === true &&
          answered(published, survey, schedulingEnv) === false,
      ),
      claim(
        'a guard that cannot reach its table is undetermined rather than answering from nothing',
        answered(published, repair, {}) === 'UNDETERMINED',
      ),
      claim(
        'a guard reads a case-pinned decision row, and a key the table does not hold yields no floor at all',
        floorOf(repair) === '8900' && floorOf({ values: { f_service: 'solar' } }) === '0',
      ),
      claim(
        'a capability is a flag the host supplies and a guard reports it without inferring access',
        answered(capability, repair, { capabilities: ['audit'] }) === true &&
          answered(capability, repair, {}) === false,
      ),
      claim(
        'a guard reads the reserved record date beside a declared context root, with no form attached',
        answered(
          visited,
          { values: {}, context: { last_inspected_on: '2026-02-01' } },
          { recordDate: '2026-09-10' },
        ) === true &&
          answered(
            visited,
            { values: {}, context: { last_inspected_on: '2026-09-01' } },
            { recordDate: '2026-09-10' },
          ) === false,
      ),
    ],
  };
}
