import type { Diagnostic, EvaluationReport } from '../../model/types.js';
import type { EvaluationEnv, EvaluationInput } from '../../model/access.js';
import type { CompiledSchema } from '../../model/schema.js';
import { computedOverlay } from '../computed.js';
import type { RuleContribution } from '../report/assemble.js';
import { Evaluation } from '../rule/runner.js';
import { prepareSchema } from '../rule/prepare.js';
import { assertArtifactReceipt } from '../receipt.js';

/**
 * A deliberately separate report assembler, `[ENGINE-7.1.4]`.
 *
 * Every rule is evaluated once in declaration order, each in its own `Evaluation` with a fresh
 * reader and no contribution reuse; only the computed overlay and the writer order are shared,
 * because a writer's value is what a later rule reads. Comparing this report to a session's
 * therefore proves that the session's cached contributions and its dependency closure are
 * complete: a missed edge or a stale contribution shows up as different report bytes.
 *
 * It is not an independent oracle for stateless semantics. This assembler shares the rule
 * executor, the reader and every expression rule with `evaluate()`; what it does not share is
 * the session's incremental machinery. The independent oracle for the language is the Python
 * corpus, whose hashes are computed outside this implementation.
 */
export function evaluateAllNaive(
  compiled: CompiledSchema,
  input: EvaluationInput,
  env: EvaluationEnv = {},
  // An assigned array's rows are named by the manifest the session minted, so a comparison
  // against a session over one supplies the same ids rather than letting the naive run
  // identify rows some other way.
  assignedRowKeys?: (fieldId: string) => readonly (string | number)[] | undefined,
): EvaluationReport {
  assertArtifactReceipt(compiled);
  const prepared = prepareSchema(compiled);
  const computed = computedOverlay(prepared.writerIds);
  const contributions = new Map<string, RuleContribution>();
  const unattributed: Diagnostic[] = [];
  const run = (ruleId: string): void => {
    const rule = prepared.ruleById.get(ruleId);
    if (rule === undefined) return;
    const evaluation = new Evaluation(compiled, input, env, {
      computed,
      ...(assignedRowKeys === undefined ? {} : { assignedRowKeys }),
    });
    for (const contribution of evaluation.evaluateRules([rule])) {
      // A rule pulled in by `rule_ok` may be reached from several evaluations. The first
      // evaluation is the declaration-order one this assembler promises, so later duplicates
      // are discarded rather than reported twice.
      if (!contributions.has(contribution.ruleId)) {
        contributions.set(contribution.ruleId, contribution);
      }
    }
    unattributed.push(...evaluation.unattributedDiagnostics());
  };
  for (const rule of prepared.computedOrder ?? []) run(rule.ruleId);
  for (const rule of compiled.rules ?? []) run(rule.ruleId);
  // The last evaluation is the assembler: every evaluation resolved the same access window and
  // the same artifact-derived index, so any of them states the same report facts.
  const assembler = new Evaluation(compiled, input, env, {
    computed,
    ...(assignedRowKeys === undefined ? {} : { assignedRowKeys }),
  });
  return assembler.assemble([...contributions.values()], unattributed);
}
