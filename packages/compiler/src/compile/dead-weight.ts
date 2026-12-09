import {
  assertNever,
  declaredFieldExpressions,
  isRecord,
  ruleExpressions,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSuggestion,
  ExprNode,
  LayoutNode,
} from '@azx-pbc/axiom-runtime';
import type { CompileWarning } from './warning.js';
import { listAt, textAt } from '../document-read.js';
import type { CompiledRuleEntry } from './rules.js';
import type { RawLayoutNode } from '../layout/read.js';

/**
 * The constructs that can only be inert, reported as advice rather than as a refusal.
 *
 * The principle: a diagnostic refuses a document only when the document alone proves the
 * construct cannot mean what it appears to. An inert construct is not that proof. A constant
 * `visible: false` hides a field on purpose and a `compute: false` writes a constant; an
 * unplaced field may be rendered by a host or read by a rule; an instruction-only step is a
 * legitimate page. What remains after those are set aside is dead weight: a step that places
 * nothing at all (`EMPTY_STEP`) and a field a declared layout never places and nothing reads
 * (`UNUSED_FIELD`). A rule whose condition is literally `false` is the same kind of finding and
 * states `UNSATISFIABLE_CONDITION` through `condition-warnings`, because the expression lint
 * already proves it and one path earns one warning. The compiler names each with a warning code,
 * so a host shows it beside the artifact without refusing the author's edit.
 *
 * A message key declared and never named is deliberately **not** warned about. The catalogue is
 * part of the artifact a host may address directly, and an author may declare a key ahead of the
 * slot that names it; a warning would penalise staged authoring for a construct the document
 * cannot prove is a mistake.
 */

/** A warning that names a dead construct rather than a defect. */
export function deadWeightWarnings(
  document: Record<string, unknown>,
  entries: readonly CompiledRuleEntry[],
  declared: readonly CompiledRule[],
  layout: readonly LayoutNode[],
  rawLayout: readonly RawLayoutNode[],
  fields: readonly CompiledField[],
): readonly CompileWarning[] {
  return [
    ...emptyStepWarnings(rawLayout),
    ...unusedFieldWarnings(document, entries, declared, layout, rawLayout, fields),
  ];
}

/** One warning, with the members the compiler's warning contract states. */
function warning(
  code: CompileWarning['code'],
  path: string,
  detail: string,
  messageKey: string,
): CompileWarning {
  return { code, path, detail, messageKey, suggestions: [] };
}

/** Every step node that places nothing at all. A step holding chrome is instruction-only. */
function emptyStepWarnings(rawLayout: readonly RawLayoutNode[]): readonly CompileWarning[] {
  const warnings: CompileWarning[] = [];
  const visit = (nodes: readonly RawLayoutNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'step' && node.children.length === 0) {
        warnings.push(
          warning(
            'EMPTY_STEP',
            node.path,
            `step \`${node.stepId ?? node.path}\` places no node, so it renders an empty page; remove the step or place the fields and chrome it should show`,
            'compiler.warning.empty_step',
          ),
        );
      }
      visit(node.children);
    }
  };
  visit(rawLayout);
  return warnings;
}

/** Every field id a compiled expression reads as a path, by its first segment. */
function collectPathRoots(node: ExprNode, into: Set<string>): void {
  switch (node.kind) {
    case 'literal':
      return;
    case 'path': {
      // `$it.f_x` is a row member, not a top-level field. A nested record member
      // (`f_record.f_code`) references the container that holds it.
      const [root] = node.path.split('.');
      if (root !== undefined && !root.startsWith('$')) into.add(root);
      return;
    }
    case 'list':
      for (const item of node.items) collectPathRoots(item, into);
      return;
    case 'comprehension':
      collectPathRoots(node.source, into);
      if (node.valueExpr !== undefined) collectPathRoots(node.valueExpr, into);
      if (node.predicate !== undefined) collectPathRoots(node.predicate, into);
      return;
    default:
      for (const arg of node.args) collectPathRoots(arg, into);
  }
}

/** Every layout node's expression slots, and the read-only fields a summary card lists. */
function collectLayoutReferences(
  layout: readonly LayoutNode[],
  fields: Set<string>,
  readOnlyFields: Set<string>,
): void {
  for (const node of layout) {
    if ('visibleWhen' in node && node.visibleWhen !== undefined) {
      collectPathRoots(node.visibleWhen, fields);
    }
    if ('params' in node && node.params !== undefined) {
      for (const expression of Object.values(node.params)) collectPathRoots(expression, fields);
    }
    if (node.kind === 'summary_card') {
      for (const readout of node.readouts ?? []) collectPathRoots(readout.value, fields);
      for (const fieldId of node.fields ?? []) readOnlyFields.add(fieldId);
    }
    if ('children' in node) collectLayoutReferences(node.children, fields, readOnlyFields);
  }
}

/**
 * Every field an alternative names: the binding a write addresses, or the array whose rows it
 * changes.
 *
 * An alternative is data a host applies, so a field it writes is as declared-and-used as a
 * writer's target, whether the owner is a rule or an option.
 */
function collectSuggestionTargets(suggestion: CompiledSuggestion, into: Set<string>): void {
  for (const operation of suggestion.operations) {
    switch (operation.kind) {
      case 'value':
      case 'null':
      case 'remove':
        into.add(operation.ref.fieldId);
        break;
      case 'append':
      case 'removeRow':
        into.add(operation.fieldId);
        break;
      default:
        assertNever(operation);
    }
  }
}

/** Every field id one rule names as a target, reader or writer. */
function collectRuleTargets(rule: CompiledRule, into: Set<string>): void {
  if (rule.fieldId !== undefined) into.add(rule.fieldId);
  if (rule.targetFieldId !== undefined) into.add(rule.targetFieldId);
  if (rule.overrideFieldId !== undefined) into.add(rule.overrideFieldId);
  for (const fieldId of rule.fieldIds ?? []) into.add(fieldId);
  for (const expression of ruleExpressions(rule)) collectPathRoots(expression, into);
  for (const suggestion of rule.suggests ?? []) collectSuggestionTargets(suggestion, into);
}

/**
 * Every field a declaration outside a rule names: the expression slots a field carries, and the
 * bindings an option's alternative writes.
 *
 * A field's own expressions are reads like a rule's — an array's count, an option's availability
 * condition and its reason arguments — so the shared slot walk answers them. An alternative is
 * data a host applies, so a binding it writes keeps that field alive even though nothing reads it.
 */
function collectFieldTargets(fields: readonly CompiledField[], into: Set<string>): void {
  for (const slot of declaredFieldExpressions(fields)) collectPathRoots(slot.node, into);
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      for (const option of member.options ?? []) {
        for (const suggestion of option.suggests ?? []) {
          collectSuggestionTargets(suggestion, into);
        }
      }
      if (member.fields !== undefined) visit(member.fields);
    }
  };
  visit(fields);
}

/** Every field a declaration names outside its own body: a source, dependency or coverage. */
function collectDeclarationReferences(document: Record<string, unknown>, into: Set<string>): void {
  const visit = (fields: readonly unknown[]): void => {
    for (const field of fields) {
      if (!isRecord(field)) continue;
      const source = field['optionSource'];
      if (isRecord(source)) {
        const sourceField = textAt(source, 'fieldId');
        if (sourceField !== undefined) into.add(sourceField);
        for (const dependency of listAt(source, 'dependsOn')) {
          if (typeof dependency === 'string') into.add(dependency);
        }
      }
      const rowKey = field['rowKey'];
      if (isRecord(rowKey)) {
        const keyField = textAt(rowKey, 'fieldId');
        if (keyField !== undefined) into.add(keyField);
      }
      for (const target of listAt(field, 'covers')) {
        if (typeof target === 'string') into.add(target);
      }
      visit(listAt(field, 'fields'));
    }
  };
  visit(listAt(document, 'fields'));
}

/** Every field id a raw layout places, including a summary card's read-only list. */
function placedFieldIds(rawLayout: readonly RawLayoutNode[]): Set<string> {
  const placed = new Set<string>();
  const visit = (nodes: readonly RawLayoutNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'field' && node.fieldId !== undefined) placed.add(node.fieldId);
      if (node.kind === 'summary_card') {
        for (const fieldId of node.fields) placed.add(fieldId);
      }
      visit(node.children);
    }
  };
  visit(rawLayout);
  return placed;
}

/**
 * A top-level field a declared layout never places and nothing reads.
 *
 * The check is deliberately conservative. It runs only when a layout exists and places at least
 * one field: a headless document is a first-class artifact a host renders from `fields`, and a
 * chrome-only layout may be paired with host-rendered controls. Row members are left to the
 * array that places them, and a field named by a rule, a writer, a message argument, a layout
 * expression, a summary card or an array's row key counts as read. What remains is a declaration
 * with no consumer at all.
 */
function unusedFieldWarnings(
  document: Record<string, unknown>,
  entries: readonly CompiledRuleEntry[],
  declared: readonly CompiledRule[],
  layout: readonly LayoutNode[],
  rawLayout: readonly RawLayoutNode[],
  fields: readonly CompiledField[],
): readonly CompileWarning[] {
  if (rawLayout.length === 0) return [];
  const placed = placedFieldIds(rawLayout);
  if (placed.size === 0) return [];
  const referenced = new Set<string>();
  for (const entry of entries) collectRuleTargets(entry.rule, referenced);
  for (const rule of declared) collectRuleTargets(rule, referenced);
  collectLayoutReferences(layout, referenced, placed);
  collectFieldTargets(fields, referenced);
  collectDeclarationReferences(document, referenced);

  const warnings: CompileWarning[] = [];
  listAt(document, 'fields').forEach((field, index) => {
    if (!isRecord(field)) return;
    const fieldId = textAt(field, 'fieldId');
    if (fieldId === undefined) return;
    if (placed.has(fieldId) || referenced.has(fieldId)) return;
    warnings.push(
      warning(
        'UNUSED_FIELD',
        `$.fields[${String(index)}]`,
        `field \`${fieldId}\` is declared, but the layout never places it and no rule, message or layout expression reads it; place it in the layout, or remove the field declaration`,
        'compiler.warning.unused_field',
      ),
    );
  });
  return warnings;
}
