import { canonicalizeRestricted, isRecord, moneyAmountText } from '@azx-pbc/axiom-runtime';
import type { ExprNode } from '@azx-pbc/axiom-runtime';
import { parseSource, sourceOf } from './expression.js';
import type { ReadableRule, RuleContext } from './types.js';

/** The comparison word a condition sentence uses. */
type ComparisonWord =
  | 'equals'
  | 'not_equals'
  | 'greater_than'
  | 'less_than'
  | 'greater_or_equal'
  | 'less_or_equal';

/** A condition rendered as clauses; `raw` is the source of a shape the recogniser does not know. */
type ConditionSentence =
  | {
      readonly kind: 'compare';
      readonly left: string;
      readonly operator: ComparisonWord;
      readonly right: string;
    }
  | {
      readonly kind: 'text';
      readonly left: string;
      readonly operator: 'contains' | 'starts_with' | 'ends_with';
      readonly right: string;
    }
  | { readonly kind: 'empty'; readonly operand: string; readonly negated: boolean }
  | {
      readonly kind: 'between';
      readonly value: string;
      readonly lower: string;
      readonly upper: string;
    }
  | {
      readonly kind: 'membership';
      readonly value: string;
      readonly candidates: string;
      readonly negated: boolean;
    }
  | { readonly kind: 'pattern'; readonly value: string; readonly pattern: string }
  | { readonly kind: 'unique'; readonly table: string; readonly column: string }
  | { readonly kind: 'not'; readonly operand: ConditionSentence }
  | { readonly kind: 'and' | 'or'; readonly operands: readonly ConditionSentence[] }
  | { readonly kind: 'raw'; readonly source: string };

/** How a compute rule calculates its field. */
type CalculationSentence =
  | { readonly kind: 'total'; readonly column: string; readonly table: string }
  | {
      readonly kind: 'count';
      readonly table: string;
      readonly condition: ConditionSentence;
    }
  | {
      readonly kind: 'any' | 'all';
      readonly table: string;
      readonly condition: ConditionSentence;
    }
  | { readonly kind: 'formula'; readonly source: string };

/** One rule as the English sentence it means. */
export type RuleSentence =
  | {
      readonly kind: 'required';
      readonly field: string;
      readonly condition?: ConditionSentence;
    }
  | {
      readonly kind: 'visible';
      readonly fields: readonly string[];
      readonly hidden: boolean;
      readonly condition?: ConditionSentence;
    }
  | {
      readonly kind: 'compute';
      readonly field: string;
      readonly calculation: CalculationSentence;
    }
  | { readonly kind: 'check'; readonly condition: ConditionSentence }
  | { readonly kind: 'unique'; readonly table: string; readonly column: string }
  | {
      readonly kind: 'gate';
      readonly conditions: readonly ConditionSentence[];
      readonly activeWhen?: ConditionSentence;
    }
  | {
      readonly kind: 'screen';
      readonly field?: string;
      readonly condition: ConditionSentence;
    }
  | {
      readonly kind: 'enable';
      readonly field: string;
      readonly condition: ConditionSentence;
    }
  | { readonly kind: 'default'; readonly field: string; readonly source: string }
  | { readonly kind: 'advanced' };

/** The chrome and grammar the renderer uses; every member is overridable by a host. */
export interface RuleSentenceLabels {
  readonly and: string;
  readonly or: string;
  readonly not: string;
  readonly always: string;
  readonly advanced: string;
  readonly listAnd: (items: readonly string[]) => string;
  readonly operator: Readonly<
    Record<ComparisonWord | 'contains' | 'starts_with' | 'ends_with', string>
  >;
  readonly required: (field: string) => string;
  readonly requiredWhen: (field: string, condition: string) => string;
  readonly visibleAlways: (fields: string) => string;
  readonly visibleWhen: (fields: string, condition: string) => string;
  readonly hiddenWhen: (fields: string, condition: string) => string;
  readonly calculateTotal: (field: string, column: string, table: string) => string;
  readonly calculateCount: (field: string, table: string, condition: string) => string;
  readonly calculateAny: (field: string, table: string, condition: string) => string;
  readonly calculateAll: (field: string, table: string, condition: string) => string;
  readonly calculateFormula: (field: string, source: string) => string;
  readonly check: (condition: string) => string;
  readonly unique: (column: string, table: string) => string;
  readonly gate: (conditions: readonly string[]) => string;
  readonly gateWhen: (conditions: readonly string[], activeWhen: string) => string;
  readonly screen: (field: string | undefined, condition: string) => string;
  readonly enable: (field: string, condition: string) => string;
  readonly default: (field: string, source: string) => string;
  readonly isNot: (operand: string) => string;
  readonly isEmpty: (operand: string) => string;
  readonly isNotEmpty: (operand: string) => string;
  readonly isBetween: (value: string, lower: string, upper: string) => string;
  readonly isOneOf: (value: string, candidates: string) => string;
  readonly isNotOneOf: (value: string, candidates: string) => string;
  readonly matches: (value: string, pattern: string) => string;
  readonly noDuplicate: (column: string, table: string) => string;
}

/** The package's English defaults; a host passes its own object to localise every sentence. */
export const DEFAULT_RULE_SENTENCE_LABELS: RuleSentenceLabels = {
  and: 'and',
  or: 'or',
  not: 'not',
  always: 'always',
  advanced: 'A condition this editor cannot show',
  listAnd: (items: readonly string[]) => {
    if (items.length === 0) return '';
    if (items.length === 1) return items[0] ?? '';
    const head = items.slice(0, -1).join(', ');
    return `${head} and ${items[items.length - 1] ?? ''}`;
  },
  operator: {
    equals: 'equals',
    not_equals: 'does not equal',
    greater_than: 'is greater than',
    less_than: 'is less than',
    greater_or_equal: 'is greater than or equal to',
    less_or_equal: 'is less than or equal to',
    contains: 'contains',
    starts_with: 'starts with',
    ends_with: 'ends with',
  },
  required: (field: string) => `Require ${field}`,
  requiredWhen: (field: string, condition: string) => `Require ${field} when ${condition}`,
  visibleAlways: (fields: string) => `Always show ${fields}`,
  visibleWhen: (fields: string, condition: string) => `Show ${fields} when ${condition}`,
  hiddenWhen: (fields: string, condition: string) => `Hide ${fields} when ${condition}`,
  calculateTotal: (field: string, column: string, table: string) =>
    `Set ${field} to the total of ${column} in ${table}`,
  calculateCount: (field: string, table: string, condition: string) =>
    `Set ${field} to the number of rows in ${table} where ${condition}`,
  calculateAny: (field: string, table: string, condition: string) =>
    `Set ${field} to yes when any row in ${table} has ${condition}`,
  calculateAll: (field: string, table: string, condition: string) =>
    `Set ${field} to yes when every row in ${table} has ${condition}`,
  calculateFormula: (field: string, source: string) => `Calculate ${field} as ${source}`,
  check: (condition: string) => `Check ${condition}`,
  unique: (column: string, table: string) => `No duplicate ${column} in ${table}`,
  gate: (conditions: readonly string[]) =>
    conditions.length === 0
      ? 'Block submission'
      : `Block submission unless ${conditions.join(' and ')}`,
  gateWhen: (conditions: readonly string[], activeWhen: string) =>
    `Block submission unless ${conditions.join(' and ')} when ${activeWhen}`,
  screen: (field: string | undefined, condition: string) =>
    field === undefined
      ? `Show a warning when ${condition}`
      : `Show a warning on ${field} when ${condition}`,
  enable: (field: string, condition: string) => `Let people answer ${field} when ${condition}`,
  default: (field: string, source: string) => `Start ${field} at ${source}`,
  isNot: (operand: string) => `is not ${operand}`,
  isEmpty: (operand: string) => `${operand} is empty`,
  isNotEmpty: (operand: string) => `${operand} is not empty`,
  isBetween: (value: string, lower: string, upper: string) =>
    `${value} is between ${lower} and ${upper}`,
  isOneOf: (value: string, candidates: string) => `${value} is one of ${candidates}`,
  isNotOneOf: (value: string, candidates: string) => `${value} is not one of ${candidates}`,
  matches: (value: string, pattern: string) => `${value} matches the pattern ${pattern}`,
  noDuplicate: (column: string, table: string) => `No duplicate ${column} in ${table}`,
};

interface Labels {
  readonly fields: ReadonlyMap<string, string>;
  readonly tables: ReadonlyMap<string, string>;
  readonly columns: ReadonlyMap<string, string>;
}

function labelsOf(context: RuleContext): Labels {
  const fields = new Map(context.fields.map((field) => [field.fieldId, field.label]));
  const columns = new Map<string, string>();
  const tables = new Map((context.tables ?? []).map((table) => [table.tableId, table.label]));
  for (const field of context.fields) {
    for (const column of field.columns ?? []) columns.set(column.fieldId, column.label);
    // A repeating table is a field of array primitive in the authored document, so its rows are
    // named by the field's label even when no dataset table describes it.
    if (field.primitive === 'array') tables.set(field.fieldId, field.label);
  }
  for (const table of context.tables ?? []) {
    for (const column of table.columns ?? []) columns.set(column.columnId, column.label);
  }
  return { fields, tables, columns };
}

function fieldLabel(path: string, labels: Labels): string {
  const direct = labels.fields.get(path);
  if (direct !== undefined) return direct;
  const segments = path.split('.');
  const last = segments[segments.length - 1] ?? path;
  return labels.columns.get(last) ?? path;
}

function tableLabel(path: string, labels: Labels): string {
  return labels.tables.get(path) ?? path;
}

function literalText(node: Extract<ExprNode, { kind: 'literal' }>): string {
  switch (node.domain) {
    case 'string':
      // A text literal is quoted so the sentence reads `starts with "A"`. A node whose domain and
      // value disagree is a compiler defect the editor still has to render, so it is spelled as
      // the value it carries rather than as `[object Object]`.
      return typeof node.value === 'string'
        ? JSON.stringify(node.value)
        : canonicalizeRestricted(node.value);
    case 'money':
      if (isRecord(node.value)) {
        const currency = node.value['currency'];
        const minor = node.value['minor'];
        const scale = node.value['scale'];
        if (
          typeof currency === 'string' &&
          typeof minor === 'string' &&
          typeof scale === 'number'
        ) {
          // Money carries minor units and the scale they are read at, so the sentence states the
          // amount the author typed (`10.50`), never the raw integer (`1050`).
          const amount = moneyAmountText(minor, scale);
          return `${currency} ${amount ?? minor}`;
        }
      }
      return 'money';
    case 'null':
      return 'null';
    default:
      // A decimal, date, instant, time or duration literal is canonical text; every other domain
      // is a number or a boolean.
      return typeof node.value === 'string' ? node.value : canonicalizeRestricted(node.value);
  }
}

function operandText(node: ExprNode, labels: Labels): string {
  if (node.kind === 'path') return fieldLabel(node.path, labels);
  if (node.kind === 'literal') return literalText(node);
  if (node.kind === 'list') {
    return node.items.map((item) => operandText(item, labels)).join(', ');
  }
  return sourceOf(node) ?? 'the expression';
}

function comparisonWord(op: string): ComparisonWord | undefined {
  switch (op) {
    case '==':
      return 'equals';
    case '!=':
      return 'not_equals';
    case '>':
      return 'greater_than';
    case '<':
      return 'less_than';
    case '>=':
      return 'greater_or_equal';
    case '<=':
      return 'less_or_equal';
    default:
      return undefined;
  }
}

/**
 * Reads one expression as a condition sentence.
 *
 * A shape the recogniser does not know becomes `raw`, carrying the expression's own source. The
 * caller decides whether that is still a recognised rule shape (a `required` rule whose condition
 * is arithmetic) or an advanced rule (a `validate` rule whose comparison is not one this reader
 * knows), and never invents a different meaning for it.
 */
function conditionSentence(node: ExprNode, context: RuleContext): ConditionSentence {
  const labels = labelsOf(context);
  switch (node.kind) {
    case 'and':
    case 'or':
      return {
        kind: node.kind,
        operands: node.args.map((arg) => conditionSentence(arg, context)),
      };
    case 'not': {
      const [operand] = node.args;
      if (operand === undefined) return raw(node);
      return { kind: 'not', operand: conditionSentence(operand, context) };
    }
    case 'compare': {
      const [left, right] = node.args;
      if (left === undefined || right === undefined) return raw(node);
      if (node.op === 'in') {
        if (right.kind === 'list') {
          return {
            kind: 'membership',
            value: operandText(left, labels),
            candidates: right.items.map((item) => operandText(item, labels)).join(', '),
            negated: false,
          };
        }
        return {
          kind: 'membership',
          value: operandText(left, labels),
          candidates: operandText(right, labels),
          negated: false,
        };
      }
      const word = comparisonWord(node.op);
      if (word === undefined) return raw(node);
      return {
        kind: 'compare',
        left: operandText(left, labels),
        operator: word,
        right: operandText(right, labels),
      };
    }
    case 'call':
      return callSentence(node, context, labels);
    case 'literal':
    case 'path':
    case 'list':
    case 'if':
    case 'coalesce':
    case 'comprehension':
      return raw(node);
  }
}

function callSentence(
  node: Extract<ExprNode, { kind: 'call' }>,
  context: RuleContext,
  labels: Labels,
): ConditionSentence {
  switch (node.op) {
    case 'contains':
    case 'starts_with':
    case 'ends_with': {
      const [left, right] = node.args;
      if (left === undefined || right === undefined) return raw(node);
      return {
        kind: 'text',
        left: operandText(left, labels),
        operator: node.op,
        right: operandText(right, labels),
      };
    }
    case 'empty': {
      const [operand] = node.args;
      if (operand === undefined) return raw(node);
      return { kind: 'empty', operand: operandText(operand, labels), negated: false };
    }
    case 'present':
    case 'absent': {
      const [operand] = node.args;
      if (operand === undefined) return raw(node);
      return {
        kind: 'empty',
        operand: operandText(operand, labels),
        negated: node.op === 'present',
      };
    }
    case 'between': {
      const [value, lower, upper] = node.args;
      if (value === undefined || lower === undefined || upper === undefined) return raw(node);
      return {
        kind: 'between',
        value: operandText(value, labels),
        lower: operandText(lower, labels),
        upper: operandText(upper, labels),
      };
    }
    case 'ascii_match': {
      const [value, pattern] = node.args;
      if (value === undefined || pattern === undefined) return raw(node);
      return {
        kind: 'pattern',
        value: operandText(value, labels),
        pattern: operandText(pattern, labels),
      };
    }
    case 'is_unique': {
      const [table, key] = node.args;
      if (table === undefined) return raw(node);
      return {
        kind: 'unique',
        table: tableLabel(table.kind === 'path' ? table.path : operandText(table, labels), labels),
        column: key === undefined ? '' : operandText(key, labels),
      };
    }
    default:
      return raw(node);
  }
}

function raw(node: ExprNode): ConditionSentence {
  return { kind: 'raw', source: sourceOf(node) ?? 'the expression' };
}

/** Whether every clause in a condition is one this reader recognises. */
function conditionRecognized(condition: ConditionSentence): boolean {
  switch (condition.kind) {
    case 'raw':
      return false;
    case 'and':
    case 'or':
      return condition.operands.every(conditionRecognized);
    case 'not':
      return conditionRecognized(condition.operand);
    default:
      return true;
  }
}

function isTrue(node: ExprNode): boolean {
  return node.kind === 'literal' && node.domain === 'boolean' && node.value === true;
}

function calculationOf(node: ExprNode, context: RuleContext): CalculationSentence {
  if (node.kind === 'call') {
    if (node.op === 'sum' && node.args.length === 1) {
      const [comprehension] = node.args;
      if (comprehension?.kind === 'comprehension' && comprehension.valueExpr !== undefined) {
        return {
          kind: 'total',
          table: comprehension.source.kind === 'path' ? comprehension.source.path : '',
          column: comprehension.valueExpr.kind === 'path' ? comprehension.valueExpr.path : '',
        };
      }
    }
    if (
      (node.op === 'count_where' || node.op === 'any' || node.op === 'all') &&
      node.args.length === 1
    ) {
      const [comprehension] = node.args;
      if (comprehension?.kind === 'comprehension' && comprehension.predicate !== undefined) {
        return {
          kind: node.op === 'count_where' ? 'count' : node.op,
          table: comprehension.source.kind === 'path' ? comprehension.source.path : '',
          condition: conditionSentence(comprehension.predicate, context),
        };
      }
    }
  }
  return { kind: 'formula', source: sourceOf(node) ?? 'the expression' };
}

/**
 * Reads one rule as the sentence it means, or the catalogue's advanced sentence when the rule's
 * shape is not one this reader recognises.
 */
export function deriveRuleSentence(rule: ReadableRule, context: RuleContext): RuleSentence {
  const parsed = parseSource(rule.expr);
  if (!parsed.ok) return { kind: 'advanced' };
  const node = parsed.node;
  const labels = labelsOf(context);
  switch (rule.kind) {
    case 'required': {
      const field = fieldLabel(rule.fieldId ?? '', labels);
      return isTrue(node)
        ? { kind: 'required', field }
        : { kind: 'required', field, condition: conditionSentence(node, context) };
    }
    case 'visible': {
      const ids = rule.fieldIds ?? (rule.fieldId === undefined ? [] : [rule.fieldId]);
      const fields = ids.map((id) => fieldLabel(id, labels));
      if (isTrue(node)) return { kind: 'visible', fields, hidden: false };
      if (node.kind === 'not' && node.args[0] !== undefined) {
        return {
          kind: 'visible',
          fields,
          hidden: true,
          condition: conditionSentence(node.args[0], context),
        };
      }
      return {
        kind: 'visible',
        fields,
        hidden: false,
        condition: conditionSentence(node, context),
      };
    }
    case 'compute': {
      const field = fieldLabel(rule.fieldId ?? '', labels);
      const calculation = calculationOf(node, context);
      return {
        kind: 'compute',
        field,
        calculation: withLabels(calculation, labels),
      };
    }
    case 'validate': {
      if (node.kind === 'call' && node.op === 'is_unique' && node.args.length >= 1) {
        const [table, key] = node.args;
        return {
          kind: 'unique',
          table: tableLabel(table?.kind === 'path' ? table.path : '', labels),
          column: key === undefined ? '' : operandText(key, labels),
        };
      }
      const condition = conditionSentence(node, context);
      if (!conditionRecognized(condition)) return { kind: 'advanced' };
      return { kind: 'check', condition };
    }
    case 'gate': {
      const conditions: ConditionSentence[] = [];
      for (const item of rule.gate?.items ?? []) {
        const itemParsed = parseSource(item.expr);
        if (!itemParsed.ok) return { kind: 'advanced' };
        conditions.push(conditionSentence(itemParsed.node, context));
      }
      if (conditions.length === 0 && !isTrue(node)) {
        conditions.push(conditionSentence(node, context));
      }
      const activeWhen = rule.gate?.activeWhen;
      const activeParsed = activeWhen === undefined ? undefined : parseSource(activeWhen);
      if (activeParsed !== undefined && !activeParsed.ok) return { kind: 'advanced' };
      return {
        kind: 'gate',
        conditions,
        ...(activeParsed === undefined
          ? {}
          : { activeWhen: conditionSentence(activeParsed.node, context) }),
      };
    }
    case 'screen':
      return {
        kind: 'screen',
        ...(rule.fieldId === undefined ? {} : { field: fieldLabel(rule.fieldId, labels) }),
        condition: conditionSentence(node, context),
      };
    case 'enabled':
      return {
        kind: 'enable',
        field: fieldLabel(rule.fieldId ?? '', labels),
        condition: conditionSentence(node, context),
      };
    case 'defaultCompute':
      return {
        kind: 'default',
        field: fieldLabel(rule.fieldId ?? '', labels),
        source: sourceOf(node) ?? rule.expr,
      };
  }
}

function withLabels(calculation: CalculationSentence, labels: Labels): CalculationSentence {
  if (calculation.kind === 'total') {
    return {
      kind: 'total',
      table: tableLabel(calculation.table, labels),
      column: fieldLabel(calculation.column, labels),
    };
  }
  if (calculation.kind === 'count' || calculation.kind === 'any' || calculation.kind === 'all') {
    return {
      kind: calculation.kind,
      table: tableLabel(calculation.table, labels),
      condition: calculation.condition,
    };
  }
  return calculation;
}

/** Renders a condition sentence; the default labels are the package's English chrome. */
function renderConditionSentence(
  condition: ConditionSentence,
  labels: RuleSentenceLabels = DEFAULT_RULE_SENTENCE_LABELS,
): string {
  switch (condition.kind) {
    case 'compare':
      return `${condition.left} ${labels.operator[condition.operator]} ${condition.right}`;
    case 'text':
      return `${condition.left} ${labels.operator[condition.operator]} ${condition.right}`;
    case 'empty':
      return condition.negated
        ? labels.isNotEmpty(condition.operand)
        : labels.isEmpty(condition.operand);
    case 'between':
      return labels.isBetween(condition.value, condition.lower, condition.upper);
    case 'membership':
      return condition.negated
        ? labels.isNotOneOf(condition.value, condition.candidates)
        : labels.isOneOf(condition.value, condition.candidates);
    case 'pattern':
      return labels.matches(condition.value, condition.pattern);
    case 'unique':
      return labels.noDuplicate(condition.column, condition.table);
    case 'not':
      return `${labels.not} (${renderConditionSentence(condition.operand, labels)})`;
    case 'and':
    case 'or': {
      const joiner = condition.kind === 'and' ? labels.and : labels.or;
      return condition.operands
        .map((operand) => renderConditionSentence(operand, labels))
        .join(` ${joiner} `);
    }
    case 'raw':
      return condition.source;
  }
}

/** Renders one rule sentence; a host may pass its own labels to localise every phrase. */
export function renderRuleSentence(
  sentence: RuleSentence,
  labels: RuleSentenceLabels = DEFAULT_RULE_SENTENCE_LABELS,
): string {
  switch (sentence.kind) {
    case 'advanced':
      return labels.advanced;
    case 'required':
      return sentence.condition === undefined
        ? labels.required(sentence.field)
        : labels.requiredWhen(sentence.field, renderConditionSentence(sentence.condition, labels));
    case 'visible': {
      const fields = labels.listAnd(sentence.fields);
      if (sentence.condition === undefined) return labels.visibleAlways(fields);
      return sentence.hidden
        ? labels.hiddenWhen(fields, renderConditionSentence(sentence.condition, labels))
        : labels.visibleWhen(fields, renderConditionSentence(sentence.condition, labels));
    }
    case 'compute':
      return renderCalculation(sentence.field, sentence.calculation, labels);
    case 'check':
      return labels.check(renderConditionSentence(sentence.condition, labels));
    case 'unique':
      return labels.unique(sentence.column, sentence.table);
    case 'gate': {
      const conditions = sentence.conditions.map((condition) =>
        renderConditionSentence(condition, labels),
      );
      return sentence.activeWhen === undefined
        ? labels.gate(conditions)
        : labels.gateWhen(conditions, renderConditionSentence(sentence.activeWhen, labels));
    }
    case 'screen':
      return labels.screen(sentence.field, renderConditionSentence(sentence.condition, labels));
    case 'enable':
      return labels.enable(sentence.field, renderConditionSentence(sentence.condition, labels));
    case 'default':
      return labels.default(sentence.field, sentence.source);
  }
}

function renderCalculation(
  field: string,
  calculation: CalculationSentence,
  labels: RuleSentenceLabels,
): string {
  switch (calculation.kind) {
    case 'total':
      return labels.calculateTotal(field, calculation.column, calculation.table);
    case 'count':
      return labels.calculateCount(
        field,
        calculation.table,
        renderConditionSentence(calculation.condition, labels),
      );
    case 'any':
      return labels.calculateAny(
        field,
        calculation.table,
        renderConditionSentence(calculation.condition, labels),
      );
    case 'all':
      return labels.calculateAll(
        field,
        calculation.table,
        renderConditionSentence(calculation.condition, labels),
      );
    case 'formula':
      return labels.calculateFormula(field, calculation.source);
  }
}

/** The one-line sentence for a rule, with the package's default English chrome. */
export function ruleSentence(
  rule: ReadableRule,
  context: RuleContext,
  labels: RuleSentenceLabels = DEFAULT_RULE_SENTENCE_LABELS,
): string {
  return renderRuleSentence(deriveRuleSentence(rule, context), labels);
}
