import type {
  AuthoringDocument,
  AuthoringRefusal,
  AuthoringRule,
  DispatchOutcome,
} from '@azx-pbc/axiom-builder';
import {
  RuleBuilder,
  RuleList,
  defaultRuleTemplateDraft,
  ruleTemplateMessageRequirement,
} from '@azx-pbc/axiom-form-builder';
import type {
  ConditionDraft,
  EmittedRule,
  RuleContext,
  RuleField,
  RuleStatus,
  RuleTemplateDraft,
  ValidationDraft,
} from '@azx-pbc/axiom-form-builder';
import { assertNever, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useMemo, useRef, useState } from 'react';
import { useStudioCopy } from '../copy.js';
import { CheckEditor } from '../editor/CheckEditor.js';
import type { CheckEditorEdit } from '../editor/CheckEditor.js';
import { PageFrame } from '../editor/PageFrame.js';
import { STUDIO_LOOKUP } from '../fixtures/tables.js';
import { RefusalNotice } from '../refusal-view.js';
import type { CommandOutcome } from '../studio/authoring.js';
import {
  capabilityRuleId,
  commandForEmittedRule,
  freshRuleId,
  readableRulesOf,
  ruleContextOf,
} from '../studio/rule-context.js';
import type { DraftSession } from '../studio/session.js';
import { documentLocales } from '../studio/translations.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { Input } from '../ui/Input.js';

/** Every declared field a wizard step places beneath it, by its own step id. */
function stepFieldIds(document: AuthoringDocument, stepId: string): readonly string[] {
  const found: string[] = [];
  const visit = (nodes: readonly unknown[]): void => {
    for (const entry of nodes) {
      if (typeof entry !== 'object' || entry === null) continue;
      const node = entry as Readonly<Record<string, unknown>>;
      const children = Array.isArray(node['children']) ? node['children'] : [];
      if (node['kind'] === 'step' && node['stepId'] === stepId) {
        const collect = (items: readonly unknown[]): void => {
          for (const item of items) {
            if (typeof item !== 'object' || item === null) continue;
            const child = item as Readonly<Record<string, unknown>>;
            if (typeof child['fieldId'] === 'string') found.push(child['fieldId']);
            if (Array.isArray(child['children'])) collect(child['children']);
          }
        };
        collect(children);
      }
      visit(children);
    }
  };
  visit(document.layout);
  const declared = new Set(document.fields.map((field) => field.fieldId));
  return found.filter((id) => declared.has(id));
}

export interface RulesPanelProps {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly compiledSchema: CompiledSchema | undefined;
  readonly previewValues: Readonly<Record<string, WireValue>>;
  readonly refusal: AuthoringRefusal | undefined;
  readonly session: DraftSession;
  readonly onApplyOutcome: (outcome: DispatchOutcome, announcement?: string) => CommandOutcome;
  readonly onAnnounce: (text: string) => void;
  readonly onAnnounceAction: (text: string) => void;
  readonly onInspectorNote: (note: string | undefined) => void;
  readonly onOpenSource: () => void;
}

/** Whether one validation predicate names an empty, removed, or invalid field or table. */
function validationNeedsRepair(
  validation: ValidationDraft,
  validFieldIds: ReadonlySet<string>,
  validDatasetIds: ReadonlySet<string>,
  subjectFieldIds: ReadonlySet<string> = validFieldIds,
): boolean {
  if (validation.fieldId === '' || !subjectFieldIds.has(validation.fieldId)) return true;
  switch (validation.operator) {
    case 'is_empty':
    case 'is_not_empty':
    case 'matches_pattern':
      return false;
    case 'equals':
    case 'not_equals':
    case 'greater_than':
    case 'less_than':
    case 'greater_or_equal':
    case 'less_or_equal':
    case 'contains':
    case 'starts_with':
    case 'ends_with':
      return validation.operand.kind === 'field' && !validFieldIds.has(validation.operand.fieldId);
    case 'one_of':
    case 'not_one_of':
      if (validation.operand.kind === 'field') {
        return !validFieldIds.has(validation.operand.fieldId);
      }
      if (validation.operand.kind === 'table') {
        return !validDatasetIds.has(validation.operand.tableId);
      }
      return false;
    case 'between':
      return (
        (validation.lower.kind === 'field' && !validFieldIds.has(validation.lower.fieldId)) ||
        (validation.upper.kind === 'field' && !validFieldIds.has(validation.upper.fieldId))
      );
    default:
      return assertNever(validation);
  }
}

/** Whether a condition tree names an empty or removed field or table. */
function conditionNeedsRepair(
  condition: ConditionDraft,
  validFieldIds: ReadonlySet<string>,
  validDatasetIds: ReadonlySet<string>,
): boolean {
  switch (condition.kind) {
    case 'predicate':
      return validationNeedsRepair(condition.predicate, validFieldIds, validDatasetIds);
    case 'and':
    case 'or':
      return (
        conditionNeedsRepair(condition.operands[0], validFieldIds, validDatasetIds) ||
        conditionNeedsRepair(condition.operands[1], validFieldIds, validDatasetIds)
      );
    case 'not':
      return conditionNeedsRepair(condition.operand, validFieldIds, validDatasetIds);
    default:
      return assertNever(condition);
  }
}

/** First column of a table field, preferring a numeric column when requested. */
function firstColumnOf(table: RuleField | undefined, preferNumeric: boolean): string {
  const columns = table?.columns ?? [];
  if (preferNumeric) {
    const numeric = columns.find(
      (col) =>
        col.primitive === 'integer' || col.primitive === 'decimal' || col.primitive === 'money',
    );
    if (numeric !== undefined) return numeric.fieldId;
  }
  return columns[0]?.fieldId ?? '';
}

/**
 * Reconciles a retained rule-builder draft against the live document context.
 *
 * `RulesPanel` stays mounted while an author adds questions to a blank form, deletes a field, or
 * retires a target that the draft was pointing at. Without reconciliation, a draft seeded with
 * `fieldId: ''` (or a deleted/retired id) leaves native `<select>` elements showing a different
 * option while state stays stale and disables `Add check`.
 */
export function reconcileRuleDraft(
  draft: RuleTemplateDraft,
  context: RuleContext,
): RuleTemplateDraft {
  const allFieldIds = new Set(context.fields.map((field) => field.fieldId));
  const targetFieldIds = new Set(
    context.fields.filter((field) => field.deprecated !== true).map((field) => field.fieldId),
  );
  const tableById = new Map(
    context.fields
      .filter((field) => field.primitive === 'array')
      .map((field) => [field.fieldId, field]),
  );
  const usableSections = (context.sections ?? []).filter((section) => section.fieldIds.length > 0);
  const usableSectionIds = new Set(usableSections.map((section) => section.sectionId));
  const datasetIds = new Set((context.tables ?? []).map((table) => table.tableId));
  const decisionTableById = new Map(
    (context.tables ?? [])
      .filter((table) => table.kind === 'decision_table')
      .map((table) => [table.tableId, table]),
  );
  const fresh = (): RuleTemplateDraft => defaultRuleTemplateDraft(draft.template, context);

  switch (draft.template) {
    case 'require': {
      const hasField = draft.fieldId !== '' && targetFieldIds.has(draft.fieldId);
      const conditionBroken =
        draft.condition !== undefined &&
        conditionNeedsRepair(draft.condition, allFieldIds, datasetIds);
      if (hasField && !conditionBroken) return draft;
      const seeded = fresh();
      if (seeded.template !== 'require') return draft;
      const nextFieldId = hasField ? draft.fieldId : seeded.fieldId || draft.fieldId;
      if (!conditionBroken) {
        return nextFieldId === draft.fieldId ? draft : { ...draft, fieldId: nextFieldId };
      }
      const { condition: _stale, ...withoutCondition } = draft;
      return { ...withoutCondition, fieldId: nextFieldId };
    }
    case 'show-hide': {
      const targetOk =
        draft.target.kind === 'field'
          ? draft.target.fieldId !== '' && targetFieldIds.has(draft.target.fieldId)
          : draft.target.sectionId !== '' && usableSectionIds.has(draft.target.sectionId);
      const conditionBroken = conditionNeedsRepair(draft.condition, allFieldIds, datasetIds);
      if (targetOk && !conditionBroken) return draft;
      const seeded = fresh();
      if (seeded.template !== 'show-hide') return draft;
      const repairedTarget = targetOk
        ? draft.target
        : draft.target.kind === 'section' && usableSections[0] !== undefined
          ? { kind: 'section' as const, sectionId: usableSections[0].sectionId }
          : seeded.target;
      return {
        ...draft,
        target: repairedTarget,
        condition: conditionBroken ? seeded.condition : draft.condition,
      };
    }
    case 'calculate-total': {
      const hasField = draft.fieldId !== '' && targetFieldIds.has(draft.fieldId);
      const table = tableById.get(draft.tableFieldId);
      const hasTable = table !== undefined;
      const hasColumn =
        hasTable &&
        draft.columnFieldId !== '' &&
        (table.columns ?? []).some((col) => col.fieldId === draft.columnFieldId);
      if (hasField && hasTable && hasColumn) return draft;
      const seeded = fresh();
      if (seeded.template !== 'calculate-total') return draft;
      return {
        ...draft,
        fieldId: hasField ? draft.fieldId : seeded.fieldId,
        tableFieldId: hasTable ? draft.tableFieldId : seeded.tableFieldId,
        columnFieldId: hasColumn
          ? draft.columnFieldId
          : hasTable
            ? firstColumnOf(table, true)
            : seeded.columnFieldId,
      };
    }
    case 'calculate-count':
    case 'calculate-any':
    case 'calculate-all': {
      const hasField = draft.fieldId !== '' && targetFieldIds.has(draft.fieldId);
      const table = tableById.get(draft.tableFieldId);
      const hasTable = table !== undefined;
      const columnIds = new Set((table?.columns ?? []).map((col) => col.fieldId));
      const conditionBroken =
        !hasTable || conditionNeedsRepair(draft.condition, columnIds, datasetIds);
      if (hasField && hasTable && !conditionBroken) return draft;
      const seeded = fresh();
      if (seeded.template !== draft.template) return draft;
      return {
        ...draft,
        fieldId: hasField ? draft.fieldId : seeded.fieldId,
        tableFieldId: hasTable ? draft.tableFieldId : seeded.tableFieldId,
        condition: conditionBroken ? seeded.condition : draft.condition,
      };
    }
    case 'calculate-formula': {
      const hasField = draft.fieldId !== '' && targetFieldIds.has(draft.fieldId);
      const seeded = hasField ? undefined : fresh();
      const nextFieldId = hasField
        ? draft.fieldId
        : seeded !== undefined && seeded.template === 'calculate-formula'
          ? seeded.fieldId || draft.fieldId
          : draft.fieldId;
      const overrideBroken =
        draft.overrideFieldId !== undefined &&
        (!targetFieldIds.has(draft.overrideFieldId) || draft.overrideFieldId === nextFieldId);
      if (hasField && !overrideBroken) return draft;
      if (overrideBroken) {
        const { overrideFieldId: _stale, ...withoutOverride } = draft;
        return { ...withoutOverride, fieldId: nextFieldId };
      }
      return nextFieldId === draft.fieldId ? draft : { ...draft, fieldId: nextFieldId };
    }
    case 'check': {
      if (!validationNeedsRepair(draft.validation, allFieldIds, datasetIds, targetFieldIds)) {
        return draft;
      }
      const seeded = fresh();
      return seeded.template === 'check' && seeded.validation.fieldId !== ''
        ? { ...draft, validation: seeded.validation }
        : draft;
    }
    case 'no-duplicate': {
      const table = tableById.get(draft.tableFieldId);
      const hasTable = table !== undefined && targetFieldIds.has(draft.tableFieldId);
      const hasColumn =
        hasTable &&
        draft.columnFieldId !== '' &&
        (table.columns ?? []).some((col) => col.fieldId === draft.columnFieldId);
      if (hasTable && hasColumn) return draft;
      const seeded = fresh();
      if (seeded.template !== 'no-duplicate') return draft;
      return {
        ...draft,
        tableFieldId: hasTable ? draft.tableFieldId : seeded.tableFieldId,
        columnFieldId: hasColumn
          ? draft.columnFieldId
          : hasTable
            ? firstColumnOf(table, false)
            : seeded.columnFieldId,
      };
    }
    case 'block-submission': {
      if (!conditionNeedsRepair(draft.condition, allFieldIds, datasetIds)) return draft;
      const seeded = fresh();
      return seeded.template === 'block-submission'
        ? { ...draft, condition: seeded.condition }
        : draft;
    }
    case 'choose-from-table': {
      const hasField = draft.fieldId !== '' && targetFieldIds.has(draft.fieldId);
      const table = decisionTableById.get(draft.tableId);
      const hasTable = table !== undefined;
      const keyColumns = (table?.columns ?? []).filter((col) => col.role === 'key');
      const keysValid =
        hasTable &&
        draft.keyFieldIds.length === keyColumns.length &&
        draft.keyFieldIds.every((id) => id !== '' && allFieldIds.has(id));
      const outputValid =
        draft.outputColumnId === undefined ||
        (hasTable &&
          (table.columns ?? []).some(
            (col) => col.columnId === draft.outputColumnId && col.role === 'output',
          ));
      if (hasField && hasTable && keysValid && outputValid) return draft;
      const seeded = fresh();
      if (seeded.template !== 'choose-from-table') return draft;
      const { outputColumnId: priorOutput, ...withoutOutput } = draft;
      return {
        ...withoutOutput,
        fieldId: hasField ? draft.fieldId : seeded.fieldId,
        tableId: hasTable ? draft.tableId : seeded.tableId,
        keyFieldIds: hasTable && keysValid ? draft.keyFieldIds : seeded.keyFieldIds,
        ...(hasTable && outputValid && priorOutput !== undefined
          ? { outputColumnId: priorOutput }
          : {}),
      };
    }
    default:
      return assertNever(draft);
  }
}

/**
 * The Rules tab: live rule list with evaluation statuses, inline check editor, template rule
 * builder, and page-capability visibility restriction.
 */
export function RulesPanel(props: RulesPanelProps): ReactElement {
  const copy = useStudioCopy();
  const { document, locale, compiledSchema, previewValues, session } = props;

  const ruleContext = useMemo(() => ruleContextOf(document, locale), [document, locale]);
  const readableRules = useMemo(() => readableRulesOf(document), [document]);
  // The rule list names a rule's message in the author's language, not by its catalogue key.
  const ruleCopy = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(document.messages).map(([key, entry]) => [
          key,
          entry[locale] ??
            entry[document.defaultLocale ?? documentLocales(document)[0] ?? 'en'] ??
            '',
        ]),
      ),
    [document, locale],
  );
  // The live verdict of every rule against the record the preview holds: the badge an author
  // reads beside a sentence is the evaluation's own status, not a second guess.
  const ruleStatuses = useMemo<Readonly<Record<string, RuleStatus>>>(() => {
    if (compiledSchema === undefined) return {};
    const report = evaluate(
      compiledSchema,
      { values: previewValues },
      { tier: 'client', lookup: STUDIO_LOOKUP },
    );
    const statuses: Record<string, RuleStatus> = {};
    for (const result of report.rules) {
      statuses[result.ruleId] =
        result.status === 'PASS' ? 'pass' : result.status === 'FAIL' ? 'fail' : 'not-answered';
    }
    return statuses;
  }, [compiledSchema, previewValues]);

  const [ruleDraft, setRuleDraft] = useState<RuleTemplateDraft>(() =>
    defaultRuleTemplateDraft('require', ruleContext),
  );
  const effectiveRuleDraft = useMemo(
    () => reconcileRuleDraft(ruleDraft, ruleContext),
    [ruleDraft, ruleContext],
  );
  const [ruleMessage, setRuleMessage] = useState('');
  // The check the Checks tab is editing; the panel itself owns the text being typed.
  const [editingRuleId, setEditingRuleId] = useState<string | undefined>(undefined);
  const ruleList = useRef<HTMLDivElement | null>(null);

  const [capabilitySection, setCapabilitySection] = useState('');
  const [capabilityId, setCapabilityId] = useState('supervisor');
  const [capabilityInvalid, setCapabilityInvalid] = useState(false);
  // The page the card shows is the stored choice while it still exists, and the first page
  // otherwise: a select whose value matches no option paints one page while the action writes
  // another, and a page removed under the card would keep that split alive.
  const capabilitySections = ruleContext.sections ?? [];
  const shownSection =
    capabilitySections.find((candidate) => candidate.sectionId === capabilitySection) ??
    capabilitySections[0];

  /**
   * Restricts one page to one capability.
   *
   * A page is a wizard step, and "visible to supervisors" is a `visible` rule over every field the
   * page holds: the builder admits a record-scoped `visible` rule with `fieldIds`, so the control
   * writes one rule and the source it stores is the expression the runtime already reads. There
   * is no capability registry in the document — `has_cap` takes the id the host's principal
   * carries — so the control asks for the id rather than inventing a list.
   */
  const restrictPage = (): void => {
    const section = shownSection;
    const capability = capabilityId.trim();
    // The context walk and the layout walk can disagree about a field the host just moved into
    // a step; read the step's own children before believing the page is empty. A control that
    // announces nowhere and writes nothing is the failure this fallback removes.
    const fieldIds =
      section === undefined
        ? []
        : section.fieldIds.length > 0
          ? section.fieldIds
          : stepFieldIds(document, section.sectionId);
    if (capability === '') {
      // The field's own error is a `role="alert"` and is already spoken; announcing the same
      // sentence into the page's polite region as well would read it twice.
      setCapabilityInvalid(true);
      return;
    }
    if (section === undefined || fieldIds.length === 0) {
      setCapabilityInvalid(false);
      props.onInspectorNote(copy.templates.pageNoQuestions);
      props.onAnnounce(copy.templates.pageNoQuestions);
      return;
    }
    setCapabilityInvalid(false);
    props.onInspectorNote(undefined);
    const baseRuleId = capabilityRuleId(section.sectionId);
    const source = `has_cap('${capability.replaceAll("'", '')}')`;
    const existing = (document.rules ?? []).find((rule) => rule.ruleId === baseRuleId);
    if (existing !== undefined && existing.kind === 'visible' && existing.scope === 'record') {
      props.onApplyOutcome(
        session.dispatch({
          kind: 'editRule',
          ruleId: existing.ruleId,
          rule: {
            fieldIds,
            expression: { mode: 'advanced', source },
          },
        }),
      );
      return;
    }
    const ruleId = existing === undefined ? baseRuleId : freshRuleId(document, baseRuleId);
    props.onApplyOutcome(
      session.dispatch({
        kind: 'addRule',
        rule: {
          ruleId,
          kind: 'visible',
          scope: 'record',
          fieldIds,
          expression: { mode: 'advanced', source },
        },
      }),
    );
  };

  const commitRule = (rule: EmittedRule): void => {
    // An unnamed check still needs its own identity: two required questions must not compete for
    // the builder's fallback id. A name the author typed stays exact, including a duplicate the
    // store must refuse rather than silently rename.
    const identified = {
      ...rule,
      ruleId:
        rule.ruleId ??
        freshRuleId(
          document,
          rule.kind === 'defaultCompute' ? 'r_default_compute' : `r_${rule.kind}`,
        ),
    };
    // Optional messages are genuinely optional, and a required one is never defaulted here: the
    // builder allows no commit without the text it needs, so a fallback sentence would be content
    // the author never wrote, in a language chosen by the page rather than by the document.
    const message = ruleMessage.trim();
    const outcome = props.onApplyOutcome(
      session.dispatch(commandForEmittedRule(identified, message)),
    );
    // A refusal leaves the author's draft in place so its duplicate name or stale reference can
    // be repaired without retyping the rest of the check.
    if (!outcome.accepted) return;
    // Each discrete commit is a new event, even when it repeats the previous sentence. The
    // action-specific result replaces apply's generic verdict in the same React batch.
    props.onAnnounceAction(copy.changes.ruleAdded(identified.ruleId));
    setRuleDraft(defaultRuleTemplateDraft(ruleDraft.template, ruleContext));
    setRuleMessage('');
    globalThis.document.getElementById('new-rule-template')?.focus();
  };

  /** The check being edited, while it is still declared, so the panel names its own message key. */
  const editedRule = (document.rules ?? []).find((rule) => rule.ruleId === editingRuleId);

  /** Opens one declared check in the edit panel. */
  const startRuleEdit = (ruleId: string): void => {
    setEditingRuleId(ruleId);
  };

  /** Closes the edit panel and returns focus to the check list that asked for it. */
  const endRuleEdit = (): void => {
    setEditingRuleId(undefined);
    ruleList.current?.focus();
  };

  /**
   * Writes the edited check: its condition, its message, and a gate's items.
   *
   * The panel has already validated every expression against the compiler's parser, so this only
   * dispatches what moved. A refusal leaves the panel open so the author can repair it without
   * retyping.
   *
   * A gate is restated as a whole whenever one of its item conditions moves, because the store
   * replaces every member an edit states and keeps the rest as they were: the command states the
   * items with their keys and message arguments, the read-only policy, and the condition that
   * takes the gate out of force, so a correction of a condition cannot quietly erase the plumbing
   * around it. Each item's sentence is then filed in the page's language, exactly as the check's
   * own is, and only after the item that names that slot exists.
   */
  const saveRuleEdit = (rule: AuthoringRule, edit: CheckEditorEdit): void => {
    let changed = false;
    const declaredItems = rule.gate?.items ?? [];
    const declaredById = new Map(declaredItems.map((item) => [item.itemId, item]));
    const editedItems = edit.items;
    if (editedItems !== undefined && rule.gate !== undefined) {
      const gate = rule.gate;
      const conditionsMoved = editedItems.some(
        (item) => item.source !== (declaredById.get(item.itemId)?.expr ?? ''),
      );
      if (conditionsMoved || edit.source !== rule.expr) {
        const stated = editedItems.map((item) => {
          const declared = declaredById.get(item.itemId);
          return {
            itemId: item.itemId,
            expression: { mode: 'advanced' as const, source: item.source },
            ...(declared === undefined ? {} : { messageKey: declared.messageKey }),
            ...(declared?.params === undefined ? {} : { params: declared.params }),
          };
        });
        const [firstItem, ...restItems] = stated;
        if (firstItem === undefined) return;
        const outcome = props.onApplyOutcome(
          session.dispatch({
            kind: 'editRule',
            ruleId: rule.ruleId,
            rule: {
              expression: { mode: 'advanced', source: edit.source },
              gate: {
                items: [firstItem, ...restItems],
                hard: gate.hard,
                ...(gate.activeWhen === undefined
                  ? {}
                  : { activeWhen: { mode: 'advanced', source: gate.activeWhen } }),
                ...(gate.onReadOnlyError === undefined
                  ? {}
                  : { onReadOnlyError: gate.onReadOnlyError }),
              },
            },
          }),
        );
        if (!outcome.accepted) return;
        changed = true;
      }
    } else if (
      edit.source !== rule.expr ||
      (rule.kind === 'validate' &&
        edit.severity !== undefined &&
        edit.severity !== (rule.severity ?? 'block'))
    ) {
      const outcome = props.onApplyOutcome(
        session.dispatch({
          kind: 'editRule',
          ruleId: rule.ruleId,
          rule: {
            ...(edit.source === rule.expr
              ? {}
              : { expression: { mode: 'advanced', source: edit.source } }),
            ...(rule.kind === 'validate' &&
            edit.severity !== undefined &&
            edit.severity !== (rule.severity ?? 'block')
              ? { severity: edit.severity }
              : {}),
          },
        }),
      );
      if (!outcome.accepted) return;
      changed = true;
    }
    for (const item of editedItems ?? []) {
      const messageKey = declaredById.get(item.itemId)?.messageKey;
      if (messageKey === undefined || item.message === (ruleCopy[messageKey] ?? '')) continue;
      const outcome = props.onApplyOutcome(
        session.dispatch({ kind: 'setMessageText', messageKey, locale, text: item.message }),
      );
      if (!outcome.accepted) return;
      changed = true;
    }
    if (rule.messageKey !== undefined && edit.message !== (ruleCopy[rule.messageKey] ?? '')) {
      const outcome = props.onApplyOutcome(
        session.dispatch({
          kind: 'setMessageText',
          messageKey: rule.messageKey,
          locale,
          text: edit.message,
        }),
      );
      if (!outcome.accepted) return;
      changed = true;
    }
    // A save that moved nothing closes the panel without claiming an edit the store never made.
    if (!changed) {
      endRuleEdit();
      return;
    }
    session.seal();
    props.onAnnounceAction(copy.changes.ruleChanged(rule.ruleId));
    endRuleEdit();
  };

  return (
    <PageFrame
      section="rules"
      title={copy.section.rules}
      notice={<RefusalNotice name="draft" refusal={props.refusal} />}
      actions={
        <Button variant="ghost" data-edit-rules-source="" onClick={props.onOpenSource}>
          {copy.section.source}
        </Button>
      }
    >
      <div data-rule-list="" ref={ruleList} tabIndex={-1}>
        <RuleList
          rules={readableRules}
          context={ruleContext}
          messages={ruleCopy}
          statuses={ruleStatuses}
          labels={copy.ruleSurfaces.list}
          sentenceLabels={copy.ruleSurfaces.sentence}
          onEdit={startRuleEdit}
          onRemove={(ruleId) => {
            const outcome = props.onApplyOutcome(session.dispatch({ kind: 'removeRule', ruleId }));
            // A refused removal leaves both the declaration and its in-progress edit intact.
            if (outcome.accepted && ruleId === editingRuleId) endRuleEdit();
          }}
        />
      </div>
      {editedRule === undefined ? null : (
        <CheckEditor
          key={editedRule.ruleId}
          rule={editedRule}
          message={
            editedRule.messageKey === undefined ? '' : (ruleCopy[editedRule.messageKey] ?? '')
          }
          itemMessages={
            new Map(
              (editedRule.gate?.items ?? []).map((item) => [
                item.itemId,
                ruleCopy[item.messageKey] ?? '',
              ]),
            )
          }
          onSave={(edit) => saveRuleEdit(editedRule, edit)}
          onCancel={endRuleEdit}
        />
      )}
      <div className="ax-inline-panel" data-new-rule>
        <h4>{copy.rules.newRule}</h4>
        <div data-rule-builder="">
          <RuleBuilder
            id="new-rule"
            value={effectiveRuleDraft}
            context={ruleContext}
            messageValue={ruleMessage}
            onMessageChange={setRuleMessage}
            onChange={(draft) => {
              setRuleDraft(draft);
              // A template that raises no message renders no message field, so the words
              // must not survive the switch into a check that never shows them.
              if (ruleTemplateMessageRequirement(draft.template) === 'none') {
                setRuleMessage('');
              }
            }}
            onCommit={commitRule}
            labels={copy.ruleSurfaces.builder}
            conditionLabels={copy.ruleSurfaces.condition}
            validationLabels={copy.ruleSurfaces.validation}
            referencePickerLabels={copy.ruleSurfaces.referencePicker}
            sentenceLabels={copy.ruleSurfaces.sentence}
          />
        </div>
      </div>
      <div className="ax-inline-panel" data-capability-rule="">
        <h4>{copy.rules.restrictPageHeading}</h4>
        <div className="studio-capability">
          <Field id="capability-section" label={copy.rules.restrictPage}>
            {(control) => (
              <select
                {...control}
                value={shownSection?.sectionId ?? ''}
                onChange={(event) => setCapabilitySection(event.currentTarget.value)}
              >
                {capabilitySections.map((section) => (
                  <option key={section.sectionId} value={section.sectionId}>
                    {section.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            id="capability-id"
            label={copy.rules.restrictPermission}
            error={capabilityInvalid ? copy.rules.restrictPermissionRequired : undefined}
          >
            {(control) => (
              <Input
                {...control}
                value={capabilityId}
                aria-required="true"
                onChange={(event) => {
                  setCapabilityId(event.currentTarget.value);
                  setCapabilityInvalid(false);
                }}
              />
            )}
          </Field>
          <Button onClick={restrictPage}>{copy.rules.applyPermission}</Button>
        </div>
      </div>
    </PageFrame>
  );
}
