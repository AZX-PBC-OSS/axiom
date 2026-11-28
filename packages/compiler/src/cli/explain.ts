/** `axiom-cli explain-deps`: print the derived dependency graph. */
import { parseArgs } from 'node:util';
import type { CompiledField, DependencyReport } from '@azx-pbc/axiom-runtime';
import { closestNames } from '../expr/suggest.js';
import {
  COMMAND_PARSE,
  DATASET_OPTIONS,
  HELP_OPTION,
  MAX_DIAGNOSTICS_OPTION,
  handleUniversalOptions,
  parsedOrUsage,
  readDiagnosticCap,
  refuseUsage,
  singlePositional,
} from './args.js';
import { counted } from './count.js';
import { declaredFieldIds } from './fields.js';
import { loadSchema } from './schema.js';
import { printLine } from './terminal.js';
import { USAGE, EXIT_OK, EXIT_USAGE } from './usage.js';

const EXPLAIN_DEPS_OPTIONS = {
  ...DATASET_OPTIONS,
  ...MAX_DIAGNOSTICS_OPTION,
  field: { type: 'string' },
  ...HELP_OPTION,
} as const;

/** One rule's place in the derived graph, as an operator reads it. */
function printRuleDependencies(deps: DependencyReport): void {
  for (const rule of deps.rules) {
    const about =
      rule.fieldIds !== undefined
        ? ` ${rule.fieldIds.join(', ')}`
        : rule.fieldId === undefined
          ? ''
          : ` ${rule.fieldId}`;
    printLine(`rule ${rule.ruleId} ${rule.kind} ${rule.scope}${about}`);
    printLine(`  reads: ${rule.reads.map((read) => read.fieldId).join(', ') || 'none'}`);
    if (rule.dependsOnRules.length > 0) {
      printLine(`  rules: ${rule.dependsOnRules.join(', ')}`);
    }
  }
  if (deps.computed.length === 0) return;
  printLine('computed order:');
  deps.computed.forEach((entry, index) => {
    const reads = entry.readsComputed.length === 0 ? 'none' : entry.readsComputed.join(', ');
    printLine(
      `  ${String(index + 1)}. ${entry.fieldId} by ${entry.ruleId} (reads computed: ${reads})`,
    );
  });
}

/** The declared field a `--field` argument names, or the misspellings worth suggesting. */
function resolveField(
  fields: readonly CompiledField[],
  name: string,
): { readonly ok: true } | { readonly ok: false; readonly detail: string } {
  const declared = declaredFieldIds(fields);
  if (declared.includes(name)) return { ok: true };
  const suggestions = closestNames(name, declared);
  return {
    ok: false,
    detail:
      suggestions.length === 0
        ? `--field \`${name}\` is not declared by this schema`
        : `--field \`${name}\` is not declared by this schema; did you mean ${suggestions.join(' or ')}?`,
  };
}

function printFieldDependencies(deps: DependencyReport, fieldId: string): void {
  const readers = deps.rules
    .filter((rule) => rule.reads.some((read) => read.fieldId === fieldId))
    .map((rule) => rule.ruleId);
  const writers = deps.rules
    .filter(
      (rule) =>
        (rule.kind === 'compute' || rule.kind === 'defaultCompute') && rule.fieldId === fieldId,
    )
    .map((rule) => rule.ruleId);
  const computed = deps.computed.find((entry) => entry.fieldId === fieldId);
  printLine(`field ${fieldId}`);
  printLine(`  read by: ${readers.join(', ') || 'none'}`);
  printLine(`  written by: ${writers.join(', ') || 'none'}`);
  if (computed !== undefined) {
    printLine(`  computed from: ${computed.readsComputed.join(', ') || 'none'}`);
  }
}

export async function runExplainDeps(args: readonly string[]): Promise<number> {
  const parsed = parsedOrUsage(
    () => parseArgs({ args, options: EXPLAIN_DEPS_OPTIONS, ...COMMAND_PARSE }),
    USAGE.explainDeps,
    EXPLAIN_DEPS_OPTIONS,
  );
  if (parsed === undefined) return EXIT_USAGE;
  const handled = handleUniversalOptions(parsed, EXPLAIN_DEPS_OPTIONS, USAGE.explainDeps);
  if (handled !== undefined) return handled;
  const target = singlePositional(parsed.positionals, USAGE.explainDeps);
  if (target === undefined) return EXIT_USAGE;
  const cap = readDiagnosticCap(parsed.values['max-diagnostics'], USAGE.explainDeps);
  if (cap === undefined) return EXIT_USAGE;
  const loaded = await loadSchema(
    target,
    parsed.values.dataset ?? [],
    parsed.values.declaration ?? [],
    USAGE.explainDeps,
    cap,
  );
  if (!loaded.ok) return loaded.exitCode;
  const requested = parsed.values.field;
  if (requested !== undefined) {
    const resolved = resolveField(loaded.compiled.schema.fields, requested);
    if (!resolved.ok) return refuseUsage(USAGE.explainDeps, resolved.detail);
    printFieldDependencies(loaded.compiled.deps, requested);
    return EXIT_OK;
  }
  const deps = loaded.compiled.deps;
  printLine(
    `${loaded.compiled.schema.schemaId}: ${counted(deps.rules.length, 'rule')}, ${counted(deps.computed.length, 'computed field')}`,
  );
  printRuleDependencies(deps);
  return EXIT_OK;
}
