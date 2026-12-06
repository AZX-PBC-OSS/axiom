import type { AuthoringGateItem, AuthoringRule } from '@azx-pbc/axiom-builder';
import { parseExpr, printExpr } from '@azx-pbc/axiom-compiler';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { useStudioCopy } from '../copy.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { Input } from '../ui/Input.js';
import { Textarea } from '../ui/Textarea.js';

/**
 * One declared check, edited in place.
 *
 * A check's identity, its evidence and every place the document names it survive a correction
 * only if the author edits the declaration instead of deleting and recreating it. The two things
 * an author changes without touching the rest are the sentence readers see and the Expr v1 source
 * the check stores; the compiler's own parser judges the source here, so a mistyped condition is
 * refused in the panel rather than discovered as a build failure somewhere else.
 *
 * A gate is the one kind whose conditions are not its own expression: the rule composes
 * `gate.items`, each of which raises its own sentence, and the check list renders those items.
 * The panel therefore edits one condition and one message per item, and treats the rule's own
 * expression as the plumbing `statesMoreThanItems` describes.
 *
 * The component is mounted per check (the caller keys it by rule id), so its text starts from the
 * declaration it edits and a switch to another check cannot carry the previous one's words over.
 */
export interface CheckEditorItem {
  readonly itemId: string;
  /** The item's condition, as the author leaves it. */
  readonly source: string;
  /** The sentence the item raises in the page's language, as the author leaves it. */
  readonly message: string;
}

/** What one save carries: the check's own condition, its sentence, severity, and a gate's items. */
export interface CheckEditorEdit {
  /**
   * The rule's own condition. For a gate this is the conjunction of its items whenever an item
   * condition moved, so the two statements of one condition cannot disagree.
   */
  readonly source: string;
  readonly message: string;
  readonly severity?: AuthoringRule['severity'];
  /** A gate's items after the edit, absent for every other kind. */
  readonly items?: readonly CheckEditorItem[];
}

export interface CheckEditorProps {
  readonly rule: AuthoringRule;
  /** The sentence the check carries in the page's language, or `''` when it has none yet. */
  readonly message: string;
  /** Each gate item's sentence in the page's language, by the item's own id. */
  readonly itemMessages: ReadonlyMap<string, string>;
  readonly onSave: (edit: CheckEditorEdit) => void;
  readonly onCancel: () => void;
}

/**
 * The field id that stands for the rule's own condition, in the state that records a failure. An
 * item id is never empty, so the empty string names the rule's own condition and nothing else.
 */
const OWN_CONDITION = '';

/** Canonical Expr source, or `undefined` when the draft has no canonical form. */
function canonicalExpression(source: string): string | undefined {
  const parsed = parseExpr(source);
  if (!parsed.ok) return undefined;
  const printed = printExpr(parsed.node);
  return printed.ok ? printed.source : undefined;
}

/**
 * Whether the rule's own expression states a condition its items do not.
 *
 * A gate's verdict is the conjunction of the rule's own expression and every item's, and the check
 * list derives its sentence from the items. An expression that repeats the items, or that is the
 * neutral `true` the store's gate command writes, therefore adds no condition of its own: an item
 * edit cannot undercut it, and the panel shows the items alone. The compiler's parser and printer,
 * not a second source scanner, decide whether formatting and parentheses spell the same tree. An
 * expression that states anything else gets a field of its own rather than being overwritten.
 */
function statesMoreThanItems(own: string, items: readonly AuthoringGateItem[]): boolean {
  const source = canonicalExpression(own);
  if (source === 'true') return false;
  const joined = canonicalExpression(items.map((item) => `(${item.expr})`).join(' and '));
  return source === undefined || joined === undefined || source !== joined;
}

/**
 * The rule's own condition after a save: the author's text where it has a field, the items'
 * conjunction where a repeated one has to move with them, and the authored text otherwise.
 */
function ownConditionAfter(
  rule: AuthoringRule,
  own: string,
  ownField: boolean,
  items: readonly CheckEditorItem[],
  conditionsMoved: boolean,
): string {
  if (ownField) return own.trim();
  if (!conditionsMoved || canonicalExpression(rule.expr) === 'true') return rule.expr;
  return items.map((item) => `(${item.source.trim()})`).join(' and ');
}

export function CheckEditor(props: CheckEditorProps): ReactElement {
  const copy = useStudioCopy();
  const declaredItems = props.rule.gate?.items ?? [];
  const declaredById = new Map(declaredItems.map((item) => [item.itemId, item.expr]));
  const ownField =
    declaredItems.length === 0 || statesMoreThanItems(props.rule.expr, declaredItems);
  const [message, setMessage] = useState(props.message);
  const [own, setOwn] = useState(props.rule.expr);
  const [severity, setSeverity] = useState<NonNullable<AuthoringRule['severity']>>(
    props.rule.severity ?? 'block',
  );
  const severityLabels = copy.ruleSurfaces.list.severity;
  const [items, setItems] = useState<readonly CheckEditorItem[]>(() =>
    declaredItems.map((item) => ({
      itemId: item.itemId,
      source: item.expr,
      message: props.itemMessages.get(item.itemId) ?? '',
    })),
  );
  // The conditions whose source did not parse, by the id of the field that holds them.
  const [unparsed, setUnparsed] = useState<ReadonlySet<string>>(new Set());
  // A sentence people will see is never emptied, but a check whose text is missing in this
  // language is a translation gap the author may still edit the condition of.
  const emptied = (text: string, initial: string): boolean => text.trim() === '' && initial !== '';
  const emptyMessage = props.rule.messageKey !== undefined && emptied(message, props.message);
  const emptiedItem = (item: CheckEditorItem): boolean =>
    emptied(item.message, props.itemMessages.get(item.itemId) ?? '');
  // One condition field keeps the id the panel has always used; a panel showing several names
  // each by the item it belongs to, so a message and a condition are never announced as the same
  // field.
  const conditionFields = (ownField ? 1 : 0) + items.length;
  const conditionId = (itemId: string): string =>
    conditionFields === 1 ? 'edit-rule-condition' : `edit-rule-condition-${itemId}`;
  const mark = (id: string, failed: boolean): void => {
    setUnparsed((previous) => {
      if (previous.has(id) === failed) return previous;
      const next = new Set(previous);
      if (failed) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const editItem = (itemId: string, change: Partial<CheckEditorItem>): void => {
    setItems((previous) =>
      previous.map((item) => (item.itemId === itemId ? { ...item, ...change } : item)),
    );
  };
  const save = (): void => {
    const conditionsMoved = items.some(
      (item) => item.source.trim() !== (declaredById.get(item.itemId) ?? ''),
    );
    const ownSource = ownConditionAfter(props.rule, own, ownField, items, conditionsMoved);
    const failed = new Set<string>();
    if (ownField && !parseExpr(ownSource).ok) failed.add(OWN_CONDITION);
    for (const item of items) {
      if (!parseExpr(item.source.trim()).ok) failed.add(item.itemId);
    }
    if (failed.size > 0) {
      setUnparsed(failed);
      return;
    }
    setUnparsed(new Set());
    props.onSave({
      source: ownSource,
      message: message.trim(),
      ...(props.rule.kind === 'validate' ? { severity } : {}),
      ...(props.rule.gate === undefined
        ? {}
        : {
            items: items.map((item) => ({
              itemId: item.itemId,
              source: item.source.trim(),
              message: item.message.trim(),
            })),
          }),
    });
  };
  return (
    <div className="ax-inline-panel" data-edit-rule="">
      <h4>{copy.rules.editHeading}</h4>
      {props.rule.messageKey === undefined ? (
        <p>{copy.rules.editNoMessage}</p>
      ) : (
        <Field
          id="edit-rule-message"
          label={copy.rules.editMessage}
          error={emptyMessage ? copy.rules.editMessageRequired : undefined}
        >
          {(control) => (
            <Input
              {...control}
              autoFocus
              value={message}
              onChange={(event) => setMessage(event.currentTarget.value)}
            />
          )}
        </Field>
      )}
      {props.rule.kind === 'validate' && severityLabels !== undefined ? (
        <Field id="edit-rule-severity" label={copy.rules.editSeverity}>
          {(control) => (
            <select
              {...control}
              className="ui-input"
              value={severity}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (value === 'block' || value === 'warn' || value === 'info') {
                  setSeverity(value);
                }
              }}
            >
              <option value="block">{severityLabels.block}</option>
              <option value="warn">{severityLabels.warn}</option>
              <option value="info">{severityLabels.info}</option>
            </select>
          )}
        </Field>
      ) : null}
      {ownField ? (
        <Field
          id="edit-rule-condition"
          label={copy.rules.editCondition}
          help={copy.rules.editConditionHelp}
          error={unparsed.has(OWN_CONDITION) ? copy.rules.editConditionInvalid : undefined}
        >
          {(control) => (
            <Textarea
              {...control}
              rows={3}
              className="ui-input--mono"
              autoFocus={props.rule.messageKey === undefined}
              value={own}
              onChange={(event) => {
                setOwn(event.currentTarget.value);
                mark(OWN_CONDITION, false);
              }}
            />
          )}
        </Field>
      ) : null}
      {items.map((item) => (
        <fieldset key={item.itemId} data-edit-item={item.itemId}>
          {/* The item's own sentence is what identifies it to a reader, so the group is named by
              it; an item whose text is missing in this language is named by its id instead. */}
          <legend>{item.message === '' ? item.itemId : item.message}</legend>
          <Field
            id={`edit-rule-item-message-${item.itemId}`}
            label={copy.rules.editMessage}
            error={emptiedItem(item) === true ? copy.rules.editMessageRequired : undefined}
          >
            {(control) => (
              <Input
                {...control}
                value={item.message}
                onChange={(event) => editItem(item.itemId, { message: event.currentTarget.value })}
              />
            )}
          </Field>
          <Field
            id={conditionId(item.itemId)}
            label={copy.rules.editCondition}
            help={copy.rules.editConditionHelp}
            error={unparsed.has(item.itemId) ? copy.rules.editConditionInvalid : undefined}
          >
            {(control) => (
              <Textarea
                {...control}
                rows={3}
                className="ui-input--mono"
                value={item.source}
                onChange={(event) => {
                  editItem(item.itemId, { source: event.currentTarget.value });
                  mark(item.itemId, false);
                }}
              />
            )}
          </Field>
        </fieldset>
      ))}
      <div className="ax-actions">
        <Button variant="primary" onClick={save} disabled={emptyMessage || items.some(emptiedItem)}>
          {copy.rules.save}
        </Button>
        <Button variant="ghost" onClick={props.onCancel}>
          {copy.rules.cancel}
        </Button>
      </div>
    </div>
  );
}
