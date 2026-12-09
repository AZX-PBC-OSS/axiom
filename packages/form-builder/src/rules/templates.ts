import type { ExprDiagnostic } from '@azx-pbc/axiom-compiler';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type {
  CallNode,
  CompareNode,
  ComprehensionNode,
  ExprNode,
  Primitive,
} from '@azx-pbc/axiom-runtime';
import { conditionExpression } from './condition.js';
import {
  compileGuardSource,
  compileSource,
  fieldById,
  fieldPath,
  literalTrue,
  parseNode,
  printNode,
  rowContext,
  tableById,
  tablePath,
} from './expression.js';
import { defaultOperatorFor } from './operators.js';
import type {
  ConditionDraft,
  ExpressionProblem,
  RuleContext,
  RuleField,
  RuleKind,
  RuleScope,
  RuleSeverity,
  RuleTable,
  RuleTableColumn,
  ValidationDraft,
} from './types.js';
import { defaultValidationDraft, validationExpression } from './validation.js';

/** Every sentence template the builder offers. */
export type RuleTemplateId =
  | 'require'
  | 'show-hide'
  | 'calculate-total'
  | 'calculate-count'
  | 'calculate-any'
  | 'calculate-all'
  | 'calculate-formula'
  | 'check'
  | 'no-duplicate'
  | 'block-submission'
  | 'choose-from-table';

/** One template's presentation. */
export interface RuleTemplateDefinition {
  readonly id: RuleTemplateId;
  readonly label: string;
  readonly description: string;
}

/** The templates, in the order a person reaches for them. */
export const RULE_TEMPLATES: readonly RuleTemplateDefinition[] = [
  {
    id: 'require',
    label: 'Make a question required',
    description: 'Always, or only when a condition holds.',
  },
  {
    id: 'show-hide',
    label: 'Show or hide a question',
    description: 'A question or a section, when a condition holds.',
  },
  {
    id: 'calculate-total',
    label: 'Add up a column',
    description: 'The total of a column across a table.',
  },
  {
    id: 'calculate-count',
    label: 'Count matching rows',
    description: 'How many rows match a condition.',
  },
  {
    id: 'calculate-any',
    label: 'At least one row matches',
    description: 'Whether any row matches.',
  },
  {
    id: 'calculate-all',
    label: 'Every row matches',
    description: 'Whether all rows match.',
  },
  {
    id: 'calculate-formula',
    label: 'Calculate from a formula',
    description: 'A calculation you write as a formula.',
  },
  {
    id: 'check',
    label: 'Check a value',
    description: 'A check and the message it shows.',
  },
  {
    id: 'no-duplicate',
    label: 'No duplicate values',
    description: 'A column in a table must be unique.',
  },
  {
    id: 'block-submission',
    label: 'Allow submission only when',
    description: 'Submission is blocked unless this condition is true.',
  },
  {
    id: 'choose-from-table',
    label: 'Choose a value from a table',
    description: 'Look up a table and require a row.',
  },
] as const satisfies readonly RuleTemplateDefinition[];

/** The target a visibility sentence names. */
type RuleTarget =
  | { readonly kind: 'field'; readonly fieldId: string }
  | { readonly kind: 'section'; readonly sectionId: string };

interface BaseRuleDraft {
  readonly ruleId?: string | undefined;
  readonly messageKey?: string | undefined;
}

interface RequireRuleDraft extends BaseRuleDraft {
  readonly template: 'require';
  readonly fieldId: string;
  readonly condition?: ConditionDraft | undefined;
}

interface ShowHideRuleDraft extends BaseRuleDraft {
  readonly template: 'show-hide';
  readonly mode: 'show' | 'hide';
  readonly target: RuleTarget;
  readonly condition: ConditionDraft;
}

interface CalculateDraft extends BaseRuleDraft {
  readonly fieldId: string;
  readonly tableFieldId: string;
}

interface CalculateTotalRuleDraft extends CalculateDraft {
  readonly template: 'calculate-total';
  readonly columnFieldId: string;
}

interface CalculatePredicateRuleDraft extends CalculateDraft {
  readonly template: 'calculate-count' | 'calculate-any' | 'calculate-all';
  readonly condition: ConditionDraft;
}

interface CalculateFormulaRuleDraft extends BaseRuleDraft {
  readonly template: 'calculate-formula';
  readonly fieldId: string;
  readonly source: string;
  /** Companion override field; when set, emits a `defaultCompute` rule instead of `compute`. */
  readonly overrideFieldId?: string | undefined;
}

interface CheckRuleDraft extends BaseRuleDraft {
  readonly template: 'check';
  readonly validation: ValidationDraft;
  /** Verdict severity when the check fails; defaults to `'block'`. */
  readonly severity?: RuleSeverity | undefined;
}

interface NoDuplicateRuleDraft extends BaseRuleDraft {
  readonly template: 'no-duplicate';
  readonly tableFieldId: string;
  readonly columnFieldId: string;
  /** Verdict severity when a duplicate is found; defaults to `'block'`. */
  readonly severity?: RuleSeverity | undefined;
}

interface BlockSubmissionRuleDraft extends BaseRuleDraft {
  readonly template: 'block-submission';
  readonly condition: ConditionDraft;
  readonly hard: boolean;
}

interface ChooseFromTableRuleDraft extends BaseRuleDraft {
  readonly template: 'choose-from-table';
  readonly fieldId: string;
  readonly tableId: string;
  readonly keyFieldIds: readonly string[];
  readonly outputColumnId?: string | undefined;
  /** Verdict severity when no row matches; defaults to `'block'`. */
  readonly severity?: RuleSeverity | undefined;
}

/** Every draft the rule builder edits. */
export type RuleTemplateDraft =
  | RequireRuleDraft
  | ShowHideRuleDraft
  | CalculateTotalRuleDraft
  | CalculatePredicateRuleDraft
  | CalculateFormulaRuleDraft
  | CheckRuleDraft
  | NoDuplicateRuleDraft
  | BlockSubmissionRuleDraft
  | ChooseFromTableRuleDraft;

/** One gate item a template emits. */
interface EmittedGateItem {
  readonly itemId: string;
  readonly expr: string;
  readonly messageKey: string;
}

/** The gate payload a block-submission draft emits. */
interface EmittedGate {
  readonly items: readonly EmittedGateItem[];
  readonly hard: boolean;
  readonly activeWhen?: string | undefined;
}

/** A rule ready for the host's add-rule command. */
export interface EmittedRule {
  readonly ruleId?: string | undefined;
  readonly kind: RuleKind;
  readonly scope: RuleScope;
  readonly evaluateOn: 'client';
  readonly expr: string;
  readonly exprNode?: ExprNode | undefined;
  readonly fieldId?: string | undefined;
  readonly fieldIds?: readonly string[] | undefined;
  readonly overrideFieldId?: string | undefined;
  readonly messageKey?: string | undefined;
  readonly severity?: RuleSeverity | undefined;
  readonly gate?: EmittedGate | undefined;
}

/** Why a draft is not ready to commit. */
export type RuleProblem =
  | { readonly code: 'missing-field'; readonly fieldId: string }
  | { readonly code: 'missing-table'; readonly tableId: string }
  | { readonly code: 'missing-column'; readonly columnId: string }
  | { readonly code: 'missing-section'; readonly sectionId: string }
  | { readonly code: 'table-columns-missing'; readonly tableId: string }
  | { readonly code: 'missing-message-key' }
  | { readonly code: 'missing-source' }
  | { readonly code: 'key-count'; readonly expected: number; readonly actual: number }
  | { readonly code: 'expression'; readonly problem: ExpressionProblem };

/** The result of reading one draft: the source as far as it was built, its diagnostics, and why. */
export interface RuleBuild {
  readonly rule: EmittedRule | undefined;
  readonly source: string | undefined;
  readonly problems: readonly RuleProblem[];
  readonly diagnostics: readonly ExprDiagnostic[];
  readonly ready: boolean;
}

interface RuleShape {
  readonly kind: RuleKind;
  readonly scope: RuleScope;
  readonly fieldId?: string | undefined;
  readonly fieldIds?: readonly string[] | undefined;
  readonly overrideFieldId?: string | undefined;
  readonly severity?: RuleSeverity | undefined;
  readonly gate?: EmittedGate | undefined;
}

/** Whether a rule kind's `expr` is a boolean guard rather than an arbitrary value expression. */
function isGuardRuleKind(kind: RuleKind): boolean {
  switch (kind) {
    case 'validate':
    case 'visible':
    case 'required':
    case 'enabled':
    case 'gate':
    case 'screen':
      return true;
    case 'compute':
    case 'defaultCompute':
      return false;
    default:
      return assertNever(kind);
  }
}

/**
 * Reads one draft into the rule it will add.
 *
 * The expression is built as a tree and printed by the compiler's printer, then compiled against
 * the draft's own fields and tables. A missing choice or a type the compiler refuses leaves the
 * source visible and `ready` false, so the author sees what is wrong instead of losing the form.
 */
export function ruleBuilderBuild(draft: RuleTemplateDraft, context: RuleContext): RuleBuild {
  switch (draft.template) {
    case 'require':
      return buildRequire(draft, context);
    case 'show-hide':
      return buildShowHide(draft, context);
    case 'calculate-total':
      return buildTotal(draft, context);
    case 'calculate-count':
    case 'calculate-any':
    case 'calculate-all':
      return buildPredicateAggregate(draft, context);
    case 'calculate-formula':
      return buildFormula(draft, context);
    case 'check':
      return buildCheck(draft, context);
    case 'no-duplicate':
      return buildNoDuplicate(draft, context);
    case 'block-submission':
      return buildGate(draft, context);
    case 'choose-from-table':
      return buildChoose(draft, context);
  }
}

function isTargetableField(field: RuleField): boolean {
  return field.deprecated !== true;
}

function targetFieldById(fields: readonly RuleField[], fieldId: string): RuleField | undefined {
  const field = fieldById(fields, fieldId);
  return field !== undefined && isTargetableField(field) ? field : undefined;
}

function buildRequire(draft: RequireRuleDraft, context: RuleContext): RuleBuild {
  const problems: RuleProblem[] = [];
  const field = targetFieldById(context.fields, draft.fieldId);
  if (field === undefined) problems.push({ code: 'missing-field', fieldId: draft.fieldId });
  const node =
    draft.condition === undefined
      ? literalTrue()
      : conditionNode(draft.condition, context, problems);
  return finish(
    {
      kind: 'required',
      scope: 'field',
      fieldId: draft.fieldId,
      ...(draft.messageKey === undefined ? {} : { messageKey: draft.messageKey }),
    },
    node,
    context,
    problems,
    draft.ruleId,
  );
}

function buildShowHide(draft: ShowHideRuleDraft, context: RuleContext): RuleBuild {
  const problems: RuleProblem[] = [];
  const condition = conditionNode(draft.condition, context, problems);
  const target = draft.target;
  let shape: RuleShape;
  if (target.kind === 'section') {
    const section = context.sections?.find((candidate) => candidate.sectionId === target.sectionId);
    if (section === undefined) {
      problems.push({ code: 'missing-section', sectionId: target.sectionId });
      shape = { kind: 'visible', scope: 'record' };
    } else if (section.fieldIds.length === 0) {
      problems.push({ code: 'missing-field', fieldId: target.sectionId });
      shape = { kind: 'visible', scope: 'record' };
    } else {
      shape = { kind: 'visible', scope: 'record', fieldIds: section.fieldIds };
    }
  } else {
    if (targetFieldById(context.fields, target.fieldId) === undefined) {
      problems.push({ code: 'missing-field', fieldId: target.fieldId });
    }
    shape = { kind: 'visible', scope: 'field', fieldId: target.fieldId };
  }
  const node =
    condition === undefined ? undefined : draft.mode === 'hide' ? printNot(condition) : condition;
  return finish(
    {
      ...shape,
      ...(draft.messageKey === undefined ? {} : { messageKey: draft.messageKey }),
    },
    node,
    context,
    problems,
    draft.ruleId,
  );
}

function buildTotal(draft: CalculateTotalRuleDraft, context: RuleContext): RuleBuild {
  const problems: RuleProblem[] = [];
  const field = targetFieldById(context.fields, draft.fieldId);
  if (field === undefined) problems.push({ code: 'missing-field', fieldId: draft.fieldId });
  const table = tableFieldOf(draft.tableFieldId, context, problems);
  if (table === undefined) return notBuilt(problems);
  if (!hasColumn(table, draft.columnFieldId)) {
    problems.push({ code: 'missing-column', columnId: draft.columnFieldId });
    return notBuilt(problems);
  }
  const comprehension: ComprehensionNode = {
    kind: 'comprehension',
    binder: { name: 'r' },
    source: fieldPath(table.fieldId, context),
    valueExpr: { kind: 'path', path: `r.${draft.columnFieldId}` },
  };
  const node: CallNode = { kind: 'call', op: 'sum', args: [comprehension] };
  return finish(
    { kind: 'compute', scope: 'field', fieldId: draft.fieldId },
    node,
    context,
    problems,
    draft.ruleId,
  );
}

function buildPredicateAggregate(
  draft: CalculatePredicateRuleDraft,
  context: RuleContext,
): RuleBuild {
  const problems: RuleProblem[] = [];
  const field = targetFieldById(context.fields, draft.fieldId);
  if (field === undefined) problems.push({ code: 'missing-field', fieldId: draft.fieldId });
  const table = tableFieldOf(draft.tableFieldId, context, problems);
  if (table === undefined) return notBuilt(problems);
  const row = rowContext(table, context.tables);
  const predicate = conditionNode(draft.condition, row, problems);
  if (predicate === undefined) return notBuilt(problems);
  const comprehension: ComprehensionNode = {
    kind: 'comprehension',
    binder: { name: 'r' },
    source: fieldPath(table.fieldId, context),
    predicate,
  };
  const op =
    draft.template === 'calculate-count'
      ? 'count_where'
      : draft.template === 'calculate-any'
        ? 'any'
        : 'all';
  const node: CallNode = { kind: 'call', op, args: [comprehension] };
  return finish(
    { kind: 'compute', scope: 'field', fieldId: draft.fieldId },
    node,
    context,
    problems,
    draft.ruleId,
  );
}

function buildFormula(draft: CalculateFormulaRuleDraft, context: RuleContext): RuleBuild {
  const problems: RuleProblem[] = [];
  if (targetFieldById(context.fields, draft.fieldId) === undefined) {
    problems.push({ code: 'missing-field', fieldId: draft.fieldId });
  }
  const overrideFieldId =
    draft.overrideFieldId !== undefined && draft.overrideFieldId.length > 0
      ? draft.overrideFieldId
      : undefined;
  if (
    overrideFieldId !== undefined &&
    targetFieldById(context.fields, overrideFieldId) === undefined
  ) {
    problems.push({ code: 'missing-field', fieldId: overrideFieldId });
  }
  if (draft.source.trim().length === 0) {
    problems.push({ code: 'missing-source' });
    return notBuilt(problems);
  }
  const parsed = parseNode(draft.source);
  if (!parsed.ok) {
    problems.push({ code: 'expression', problem: parsed.problem });
    return { ...notBuilt(problems), source: draft.source };
  }
  return finish(
    overrideFieldId === undefined
      ? { kind: 'compute', scope: 'field', fieldId: draft.fieldId }
      : { kind: 'defaultCompute', scope: 'field', fieldId: draft.fieldId, overrideFieldId },
    parsed.node,
    context,
    problems,
    draft.ruleId,
  );
}

function buildCheck(draft: CheckRuleDraft, context: RuleContext): RuleBuild {
  const problems: RuleProblem[] = [];
  if (draft.messageKey === undefined || draft.messageKey.length === 0) {
    problems.push({ code: 'missing-message-key' });
  }
  if (
    draft.validation.fieldId.length > 0 &&
    fieldById(context.fields, draft.validation.fieldId)?.deprecated === true
  ) {
    problems.push({ code: 'missing-field', fieldId: draft.validation.fieldId });
  }
  const built = validationExpression(draft.validation, context);
  if (!built.ok) {
    problems.push({ code: 'expression', problem: built.problem });
    return notBuilt(problems);
  }
  return finish(
    {
      kind: 'validate',
      scope: 'field',
      fieldId: draft.validation.fieldId,
      severity: draft.severity ?? 'block',
      ...(draft.messageKey === undefined ? {} : { messageKey: draft.messageKey }),
    },
    built.node,
    context,
    problems,
    draft.ruleId,
  );
}

function buildNoDuplicate(draft: NoDuplicateRuleDraft, context: RuleContext): RuleBuild {
  const problems: RuleProblem[] = [];
  if (draft.messageKey === undefined || draft.messageKey.length === 0) {
    problems.push({ code: 'missing-message-key' });
  }
  const table = tableFieldOf(draft.tableFieldId, context, problems, true);
  if (table === undefined) return notBuilt(problems);
  if (!hasColumn(table, draft.columnFieldId)) {
    problems.push({ code: 'missing-column', columnId: draft.columnFieldId });
    return notBuilt(problems);
  }
  const node: CallNode = {
    kind: 'call',
    op: 'is_unique',
    args: [tablePath(table.fieldId), { kind: 'path', path: draft.columnFieldId }],
  };
  return finish(
    {
      kind: 'validate',
      scope: 'field',
      fieldId: table.fieldId,
      severity: draft.severity ?? 'block',
      ...(draft.messageKey === undefined ? {} : { messageKey: draft.messageKey }),
    },
    node,
    context,
    problems,
    draft.ruleId,
  );
}

function buildGate(draft: BlockSubmissionRuleDraft, context: RuleContext): RuleBuild {
  const problems: RuleProblem[] = [];
  if (draft.messageKey === undefined || draft.messageKey.length === 0) {
    problems.push({ code: 'missing-message-key' });
  }
  const condition = conditionNode(draft.condition, context, problems);
  if (condition === undefined) return notBuilt(problems);
  const printed = printNode(condition);
  if (!printed.ok) {
    problems.push({ code: 'expression', problem: printed.problem });
    return notBuilt(problems);
  }
  const messageKey = draft.messageKey ?? '';
  const gate: EmittedGate = {
    hard: draft.hard,
    items: [{ itemId: 'i_1', expr: printed.source, messageKey }],
  };
  const itemCheck = compileGuardSource(printed.source, context);
  const ruleTrue = literalTrue();
  const built = finish(
    {
      kind: 'gate',
      scope: 'record',
      messageKey,
      gate,
    },
    ruleTrue,
    context,
    problems,
    draft.ruleId,
  );
  return itemCheck.ok
    ? built
    : { ...built, diagnostics: [...built.diagnostics, ...itemCheck.diagnostics], ready: false };
}

function buildChoose(draft: ChooseFromTableRuleDraft, context: RuleContext): RuleBuild {
  const problems: RuleProblem[] = [];
  if (targetFieldById(context.fields, draft.fieldId) === undefined) {
    problems.push({ code: 'missing-field', fieldId: draft.fieldId });
  }
  if (draft.messageKey === undefined || draft.messageKey.length === 0) {
    problems.push({ code: 'missing-message-key' });
  }
  const table = tableById(context.tables ?? [], draft.tableId);
  if (table === undefined) {
    problems.push({ code: 'missing-table', tableId: draft.tableId });
    return notBuilt(problems);
  }
  if (table.kind !== 'decision_table') {
    problems.push({ code: 'missing-table', tableId: draft.tableId });
    return notBuilt(problems);
  }
  if (table.columns === undefined) {
    problems.push({ code: 'table-columns-missing', tableId: draft.tableId });
    return notBuilt(problems);
  }
  const keyColumns = table.columns.filter((column) => column.role === 'key');
  if (keyColumns.length !== draft.keyFieldIds.length) {
    problems.push({
      code: 'key-count',
      expected: keyColumns.length,
      actual: draft.keyFieldIds.length,
    });
    return notBuilt(problems);
  }
  let missingKeyField = false;
  for (const keyFieldId of draft.keyFieldIds) {
    if (fieldById(context.fields, keyFieldId) === undefined) {
      problems.push({ code: 'missing-field', fieldId: keyFieldId });
      missingKeyField = true;
    }
  }
  if (missingKeyField) return notBuilt(problems);
  if (
    draft.outputColumnId !== undefined &&
    !table.columns.some(
      (column) => column.columnId === draft.outputColumnId && column.role === 'output',
    )
  ) {
    problems.push({ code: 'missing-column', columnId: draft.outputColumnId });
    return notBuilt(problems);
  }
  const args: ExprNode[] = [
    tablePath(table.tableId),
    { kind: 'list', items: draft.keyFieldIds.map((fieldId) => fieldPath(fieldId, context)) },
  ];
  if (table.binding === 'data') args.push({ kind: 'path', path: 'context.record_date' });
  const keys: CallNode = { kind: 'call', op: 'decide_keys', args };
  const result: ExprNode =
    draft.outputColumnId === undefined
      ? keys
      : {
          kind: 'call',
          op: 'member',
          args: [keys, { kind: 'literal', domain: 'string', value: draft.outputColumnId }],
        };
  const node: CompareNode = {
    kind: 'compare',
    op: '!=',
    args: [result, { kind: 'literal', domain: 'null', value: null }],
  };
  return finish(
    {
      kind: 'validate',
      scope: 'field',
      fieldId: draft.fieldId,
      severity: draft.severity ?? 'block',
      ...(draft.messageKey === undefined ? {} : { messageKey: draft.messageKey }),
    },
    node,
    context,
    problems,
    draft.ruleId,
  );
}

function tableFieldOf(
  fieldId: string,
  context: RuleContext,
  problems: RuleProblem[],
  requireTargetable = false,
): RuleField | undefined {
  const field = requireTargetable
    ? targetFieldById(context.fields, fieldId)
    : fieldById(context.fields, fieldId);
  if (field === undefined) {
    problems.push({ code: 'missing-field', fieldId });
    return undefined;
  }
  if (field.primitive !== 'array') {
    problems.push({ code: 'missing-column', columnId: fieldId });
    return undefined;
  }
  return field;
}

function hasColumn(table: RuleField, columnId: string): boolean {
  return table.columns?.some((column) => column.fieldId === columnId) ?? false;
}

function conditionNode(
  condition: ConditionDraft,
  context: RuleContext,
  problems: RuleProblem[],
): ExprNode | undefined {
  const built = conditionExpression(condition, context);
  if (!built.ok) {
    problems.push({ code: 'expression', problem: built.problem });
    return undefined;
  }
  return built.node;
}

function printNot(node: ExprNode): ExprNode {
  return { kind: 'not', args: [node] };
}

function notBuilt(problems: readonly RuleProblem[]): RuleBuild {
  return { rule: undefined, source: undefined, problems, diagnostics: [], ready: false };
}

function finish(
  shape: RuleShape & { readonly messageKey?: string | undefined },
  node: ExprNode | undefined,
  context: RuleContext,
  problems: readonly RuleProblem[],
  ruleId: string | undefined,
): RuleBuild {
  if (node === undefined) return notBuilt(problems);
  const printed = printNode(node);
  if (!printed.ok) {
    return {
      rule: undefined,
      source: undefined,
      problems: [...problems, { code: 'expression', problem: printed.problem }],
      diagnostics: [],
      ready: false,
    };
  }
  const check = isGuardRuleKind(shape.kind)
    ? compileGuardSource(printed.source, context)
    : compileSource(printed.source, context);
  const rule: EmittedRule = {
    ...(ruleId === undefined || ruleId.length === 0 ? {} : { ruleId }),
    kind: shape.kind,
    scope: shape.scope,
    evaluateOn: 'client',
    expr: printed.source,
    exprNode: node,
    ...(shape.fieldId === undefined ? {} : { fieldId: shape.fieldId }),
    ...(shape.fieldIds === undefined ? {} : { fieldIds: shape.fieldIds }),
    ...(shape.overrideFieldId === undefined ? {} : { overrideFieldId: shape.overrideFieldId }),
    ...(shape.messageKey === undefined ? {} : { messageKey: shape.messageKey }),
    ...(shape.severity === undefined ? {} : { severity: shape.severity }),
    ...(shape.gate === undefined ? {} : { gate: shape.gate }),
  };
  const diagnostics = check.ok ? [] : check.diagnostics;
  return {
    rule,
    source: printed.source,
    problems,
    diagnostics,
    ready: problems.length === 0 && diagnostics.length === 0,
  };
}

/** A first draft of one template, so switching templates never leaves the editor blank. */
export function defaultRuleTemplateDraft(
  template: RuleTemplateId,
  context: RuleContext,
): RuleTemplateDraft {
  const targetableFields = context.fields.filter(isTargetableField);
  const firstField = targetableFields.find((candidate) => candidate.primitive !== 'array');
  const fieldId = firstField?.fieldId ?? '';
  // A total, a count and a uniqueness test all need rows with columns. A scalar list holds
  // values rather than row fields, so a template that names it can never be completed.
  const table = firstRecordTable(context.fields);
  const targetTable = firstRecordTable(targetableFields);
  const tableFieldId = table?.fieldId ?? '';
  const targetTableFieldId = targetTable?.fieldId ?? '';
  const columnFieldId = firstNumericColumn(table) ?? table?.columns?.[0]?.fieldId ?? '';
  const targetColumnFieldId =
    firstNumericColumn(targetTable) ?? targetTable?.columns?.[0]?.fieldId ?? '';
  const condition = defaultCondition(context);
  const decisionTable = context.tables?.find((candidate) => candidate.kind === 'decision_table');
  switch (template) {
    case 'require':
      return { template, fieldId };
    case 'show-hide':
      return { template, mode: 'show', target: { kind: 'field', fieldId }, condition };
    case 'calculate-total':
      return {
        template,
        fieldId: firstNumericField(targetableFields)?.fieldId ?? fieldId,
        tableFieldId,
        columnFieldId,
      };
    case 'calculate-count':
    case 'calculate-any':
    case 'calculate-all': {
      const target = targetableFields.find((candidate) =>
        template === 'calculate-count'
          ? candidate.primitive === 'integer'
          : candidate.primitive === 'boolean',
      );
      return {
        template,
        fieldId: target?.fieldId ?? fieldId,
        tableFieldId,
        // A row condition reads the chosen table's own columns, so seeding it from the document's
        // first field would name a question the table does not have.
        condition: defaultCondition(rowContextOf(table, context)),
      };
    }
    case 'calculate-formula':
      return { template, fieldId, source: '' };
    case 'check':
      return {
        template,
        validation: defaultValidationDraft(fieldId, defaultOperatorFor(firstField)),
      };
    case 'no-duplicate':
      return { template, tableFieldId: targetTableFieldId, columnFieldId: targetColumnFieldId };
    case 'block-submission':
      return { template, condition, hard: true };
    case 'choose-from-table':
      return {
        template,
        fieldId,
        tableId: decisionTable?.tableId ?? '',
        // A decision table's columns live in the dataset's `columnId` namespace; a key names a
        // declared document field of the same primitive, because that is what the expression reads.
        keyFieldIds: defaultKeyFieldIds(decisionTable, context.fields),
      };
  }
}

/** The declared document fields that supply one decision table's keys, in column order. */
export function defaultKeyFieldIds(
  table: RuleTable | undefined,
  fields: readonly RuleField[],
): readonly string[] {
  const keyColumns = table?.columns?.filter((column) => column.role === 'key') ?? [];
  const chosen = new Set<string>();
  const assigned: (string | undefined)[] = keyColumns.map(() => undefined);
  // First pass: claim fields whose id or label matches the key column, so an earlier column with
  // no name match cannot steal the matching field of a later column of the same primitive.
  for (const [index, column] of keyColumns.entries()) {
    const match = keyFieldIdFor(fields, column, chosen, true);
    if (match !== undefined) {
      assigned[index] = match;
      chosen.add(match);
    }
  }
  // Second pass: assign remaining columns any unused field of the matching primitive, or seed
  // `''` when no distinct field remains so the builder asks the author for the missing key.
  for (const [index, column] of keyColumns.entries()) {
    if (assigned[index] !== undefined) continue;
    const match = keyFieldIdFor(fields, column, chosen, false);
    if (match !== undefined) {
      assigned[index] = match;
      chosen.add(match);
    }
  }
  return assigned.map((fieldId) => fieldId ?? '');
}

function matchesKeyColumn(field: RuleField, column: RuleTableColumn): boolean {
  const columnId = column.columnId.toLowerCase();
  const fieldId = field.fieldId.toLowerCase();
  if (fieldId === columnId || fieldId === `f_${columnId}`) return true;
  const columnLabel = column.label.trim().toLowerCase();
  return columnLabel.length > 0 && field.label.trim().toLowerCase() === columnLabel;
}

function keyFieldIdFor(
  fields: readonly RuleField[],
  column: RuleTableColumn,
  chosen: ReadonlySet<string>,
  requireNameMatch: boolean,
): string | undefined {
  return fields.find(
    (field) =>
      field.primitive === column.primitive &&
      !chosen.has(field.fieldId) &&
      (!requireNameMatch || matchesKeyColumn(field, column)),
  )?.fieldId;
}

function isNumericPrimitive(primitive: Primitive): boolean {
  return primitive === 'integer' || primitive === 'decimal' || primitive === 'money';
}

function firstNumericField(fields: readonly RuleField[]): RuleField | undefined {
  return fields.find((field) => isNumericPrimitive(field.primitive));
}

function firstNumericColumn(table: RuleField | undefined): string | undefined {
  return table?.columns?.find((column) => isNumericPrimitive(column.primitive))?.fieldId;
}

function firstRecordTable(fields: readonly RuleField[]): RuleField | undefined {
  return fields.find((field) => field.primitive === 'array' && (field.columns?.length ?? 0) > 0);
}

function rowContextOf(table: RuleField | undefined, context: RuleContext): RuleContext {
  return table === undefined ? context : rowContext(table, context.tables);
}

function defaultCondition(context: RuleContext): ConditionDraft {
  const field = context.fields.find((candidate) => candidate.primitive !== 'array');
  if (field === undefined) {
    return { kind: 'predicate', predicate: defaultValidationDraft('') };
  }
  return {
    kind: 'predicate',
    predicate: defaultValidationDraft(field.fieldId, defaultOperatorFor(field)),
  };
}

/** What a template needs from the host's message slot. */
export type RuleMessageRequirement = 'required' | 'optional' | 'none';

/**
 * What one template needs from a message.
 *
 * A `required` template raises a sentence to the respondent and cannot be committed without one;
 * an `optional` template raises one only when the author writes it; a `none` template raises no
 * message of its own. A host with its own message control reads this to decide whether to render
 * that control, whether an empty value blocks the commit, and whether a non-empty value must
 * reach the emitted rule.
 */
export function ruleTemplateMessageRequirement(template: RuleTemplateId): RuleMessageRequirement {
  switch (template) {
    case 'check':
    case 'no-duplicate':
    case 'block-submission':
    case 'choose-from-table':
      return 'required';
    case 'require':
    case 'show-hide':
      return 'optional';
    case 'calculate-total':
    case 'calculate-count':
    case 'calculate-any':
    case 'calculate-all':
    case 'calculate-formula':
      return 'none';
  }
}

/** Whether a template's rule cannot be built without a message key. */
export function ruleTemplateNeedsMessage(template: RuleTemplateId): boolean {
  return ruleTemplateMessageRequirement(template) === 'required';
}

/** The tables a template can use, with the label the editor shows. */
export function templatesForContext(context: RuleContext): readonly RuleTemplateDefinition[] {
  return RULE_TEMPLATES.filter((definition) => {
    if (definition.id === 'choose-from-table') {
      return context.tables?.some((table) => table.kind === 'decision_table') ?? false;
    }
    return true;
  });
}
