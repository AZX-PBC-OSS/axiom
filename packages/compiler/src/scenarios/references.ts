import {
  AxiomError,
  toContextRootKey,
  toWireValue,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema, RuleKind } from '@azx-pbc/axiom-runtime';
import type { ScenarioAssertion, ScenarioSuiteDocument } from './document.js';
import { projectionPathOf } from './evidence.js';
import type { ScenarioDiagnostic } from './report.js';

/**
 * Every reference a suite names, checked against the artifact before anything runs.
 *
 * The check is static: a rule, field, gate item or table the artifact does not declare cannot
 * become true through any record, so a suite naming one is refused rather than reported as a
 * failed assertion. A tag that states nothing about its target — a `screen` outcome on a
 * `validate` rule, a value or screen outcome on a gate item — is refused for the same reason, and a value the
 * artifact's declaration refuses is refused at its own path.
 */

/** Every way one suite names something the artifact cannot answer for. */
export function validateReferences(
  compiled: CompiledSchema,
  suite: ScenarioSuiteDocument,
): readonly ScenarioDiagnostic[] {
  const diagnostics: ScenarioDiagnostic[] = [];
  const fields = fieldIndex(compiled.fields);
  const rowAddressable = rowAddressableFields(compiled.fields);
  const rules = new Map((compiled.rules ?? []).map((rule) => [rule.ruleId, rule] as const));
  const declaredTables = new Set((compiled.datasets ?? []).map((ref) => ref.tableId));
  const contextRoots = new Map(
    (compiled.context?.roots ?? []).map((root) => [toContextRootKey(root.path), root] as const),
  );
  for (const [index, scenario] of suite.scenarios.entries()) {
    const path = `$.scenarios[${String(index)}]`;
    for (const [fieldId, value] of Object.entries(scenario.input.values)) {
      const field = fields.get(fieldId);
      if (field === undefined) {
        diagnostics.push({
          code: 'SCENARIOS_INVALID',
          path: `${path}.given.values.${fieldId}`,
          detail: `the artifact declares no field \`${fieldId}\``,
        });
        continue;
      }
      try {
        toWireValue(value, `${path}.given.values.${fieldId}`, wireDeclarationOf(field));
      } catch (cause) {
        if (!(cause instanceof AxiomError)) throw cause;
        diagnostics.push({
          code: 'SCENARIOS_INVALID',
          path: `${path}.given.values.${fieldId}`,
          detail: cause.message,
        });
      }
    }
    for (const [rootPath, value] of Object.entries(scenario.input.context ?? {})) {
      const root = contextRoots.get(rootPath);
      const valuePath = `${path}.given.context.${rootPath}`;
      if (root === undefined) {
        const stripped = toContextRootKey(rootPath);
        const prefixHint =
          stripped !== rootPath && contextRoots.has(stripped)
            ? `; key \`given.context\` entries without the leading \`context.\` prefix as \`${stripped}\``
            : '';
        diagnostics.push({
          code: 'SCENARIOS_INVALID',
          path: valuePath,
          detail: `the artifact declares no context root \`${rootPath}\`${prefixHint}`,
        });
        continue;
      }
      try {
        toWireValue(value, valuePath, {
          primitive: root.primitive,
          ...(root.items === undefined ? {} : { items: root.items }),
        });
      } catch (cause) {
        if (!(cause instanceof AxiomError)) throw cause;
        diagnostics.push({
          code: 'SCENARIOS_INVALID',
          path: valuePath,
          detail: cause.message,
        });
      }
    }
    for (const ref of [
      ...(scenario.input.redacted ?? []),
      ...(scenario.input.sessionWrites ?? []),
    ]) {
      if (fields.has(ref.fieldId)) continue;
      diagnostics.push({
        code: 'SCENARIOS_INVALID',
        path: `${path}.given`,
        detail: `the artifact declares no field \`${ref.fieldId}\``,
      });
    }
    for (const tableId of scenario.datasets) {
      if (declaredTables.has(tableId)) continue;
      diagnostics.push({
        code: 'SCENARIOS_INVALID',
        path: `${path}.given.datasets`,
        detail: `the artifact declares no dataset table \`${tableId}\``,
      });
    }
    // A table the artifact pins and no document supplies is not refused here: the evaluation
    // reports it as stale data, which is the fact the suite exists to assert.
    for (const assertion of scenario.assertions) {
      diagnostics.push(
        ...assertionDiagnostics(compiled, { fields, rowAddressable, rules }, path, assertion),
      );
    }
  }
  return diagnostics;
}

/** The declarations one assertion is checked against. */
interface ReferenceIndex {
  readonly fields: ReadonlyMap<string, CompiledField>;
  /** Every array and every member of one: the declarations that hold one value per row. */
  readonly rowAddressable: ReadonlySet<string>;
  readonly rules: ReadonlyMap<string, CompiledRule>;
}

/** Every way one assertion names something the artifact cannot answer for. */
function assertionDiagnostics(
  compiled: CompiledSchema,
  index: ReferenceIndex,
  path: string,
  assertion: ScenarioAssertion,
): readonly ScenarioDiagnostic[] {
  const { fields, rowAddressable, rules } = index;
  const refuse = (detail: string): readonly ScenarioDiagnostic[] => [
    { code: 'SCENARIOS_INVALID', path, detail },
  ];
  switch (assertion.kind) {
    case 'rule': {
      const rule = rules.get(assertion.ruleId);
      if (rule === undefined) {
        return refuse(`the artifact declares no rule \`${assertion.ruleId}\``);
      }
      if (assertion.observation.kind === 'screen' && rule.kind !== 'screen') {
        return refuse(
          `a \`${rule.kind}\` rule has no screen outcome, so the assertion states nothing about it`,
        );
      }
      if (assertion.observation.kind === 'value' && !isWriterKind(rule.kind)) {
        return refuse(`a \`${rule.kind}\` rule states an outcome, not a value`);
      }
      return [];
    }
    case 'gateItem': {
      const gate = rules.get(assertion.ruleId);
      if (gate === undefined || gate.kind !== 'gate') {
        return refuse(`the artifact declares no gate \`${assertion.ruleId}\``);
      }
      if (!(gate.gate?.items ?? []).some((item) => item.itemId === assertion.itemId)) {
        return refuse(`gate \`${assertion.ruleId}\` declares no item \`${assertion.itemId}\``);
      }
      if (assertion.observation.kind === 'value') {
        return refuse(`gate item \`${assertion.itemId}\` states an outcome, not a value`);
      }
      if (assertion.observation.kind === 'screen') {
        return refuse(`gate item \`${assertion.itemId}\` states an outcome, not a screen outcome`);
      }
      return [];
    }
    case 'gateStatus':
    case 'gateOutcome': {
      const gate = rules.get(assertion.ruleId);
      return gate !== undefined && gate.kind === 'gate'
        ? []
        : refuse(`the artifact declares no gate \`${assertion.ruleId}\``);
    }
    case 'gateUndeterminedItem': {
      const gate = rules.get(assertion.ruleId);
      if (gate === undefined || gate.kind !== 'gate') {
        return refuse(`the artifact declares no gate \`${assertion.ruleId}\``);
      }
      return (gate.gate?.items ?? []).some((item) => item.itemId === assertion.itemId)
        ? []
        : refuse(`gate \`${assertion.ruleId}\` declares no item \`${assertion.itemId}\``);
    }
    case 'screenOutcome':
    case 'screenReason': {
      const screen = rules.get(assertion.ruleId);
      return screen !== undefined && screen.kind === 'screen'
        ? []
        : refuse(`the artifact declares no screen \`${assertion.ruleId}\``);
    }
    case 'computed': {
      const writers = (compiled.rules ?? []).filter(
        (rule) =>
          rule.scope !== 'item' && rule.fieldId === assertion.fieldId && isWriterKind(rule.kind),
      );
      if (writers.length === 1) return [];
      return refuse(
        writers.length === 0
          ? `no rule writes \`${assertion.fieldId}\`, so it holds no computed value`
          : `\`${assertion.fieldId}\` is written by ${String(writers.length)} rules, so one value is not its answer`,
      );
    }
    case 'rowFact':
      return rowAddressable.has(assertion.fieldId)
        ? []
        : refuse(
            `\`${assertion.fieldId}\` addresses no rows: it is neither an array nor a member of one`,
          );
    case 'ready':
      return [];
    case 'exportIncludes':
    case 'exportExcludes':
    case 'exportValue': {
      // An export assertion names a value the submission carries, and the projection carries a
      // record member inside its container. A value a list holds once per row has no member an
      // assertion without a row key can state, so it is refused rather than reported absent —
      // which would make `excludes` pass for every row the submission carries.
      const projected = projectionPathOf(compiled, assertion.fieldId);
      switch (projected.kind) {
        case 'path':
          return [];
        case 'under_list':
          return refuse(
            `\`${assertion.fieldId}\` is carried once per row of a list, so no export assertion addresses it`,
          );
        case 'undeclared':
          return refuse(`the artifact declares no field \`${assertion.fieldId}\``);
      }
    }
    case 'fieldVisible':
    case 'fieldHidden':
    case 'fieldRequired':
    case 'fieldMissingRequired':
    case 'fieldDisabled':
      return fields.has(assertion.fieldId)
        ? []
        : refuse(`the artifact declares no field \`${assertion.fieldId}\``);
    case 'exportRefused':
      return [];
    default:
      return assertNever(assertion);
  }
}

/** Every declaration that holds one value per row: an array and each of its members. */
function rowAddressableFields(fields: readonly CompiledField[]): ReadonlySet<string> {
  const addressable = new Set<string>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const field of members) {
      if (field.primitive === 'array') {
        addressable.add(field.fieldId);
        for (const member of field.fields ?? []) addressable.add(member.fieldId);
      }
      visit(field.fields ?? []);
    }
  };
  visit(fields);
  return addressable;
}

/** Every declared field, by the id an assertion or a submitted value names it by. */
function fieldIndex(fields: readonly CompiledField[]): ReadonlyMap<string, CompiledField> {
  const index = new Map<string, CompiledField>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const field of members) {
      index.set(field.fieldId, field);
      visit(field.fields ?? []);
    }
  };
  visit(fields);
  return index;
}

function isWriterKind(kind: RuleKind): boolean {
  return kind === 'compute' || kind === 'defaultCompute';
}

function assertNever(value: never): never {
  throw new Error(`unhandled scenario assertion ${JSON.stringify(value)}`);
}
