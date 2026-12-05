import type {
  AuthoringDocument,
  AuthoringSuggestionOperation,
  AuthoredMessage,
  SuggestionOperationSpec,
  SuggestionSpec,
} from '@azx-pbc/axiom-builder';
import { Plus, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { useEffect, useRef } from 'react';
import { assertNever } from '@azx-pbc/axiom-runtime';
import { documentNames, useStudioCopy } from '../copy.js';
import { documentLocales } from '../studio/translations.js';
import type { StudioCopy } from '../copy.js';
import { fieldById, fieldLabel, messageText } from './commands.js';
import { TextRow } from './rows.js';
import { suggestionTargetsOf } from '../studio/rule-context.js';
import type { SuggestionTarget } from '../studio/rule-context.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import type { FieldControl } from '../ui/Field.js';
import { IconButton } from '../ui/IconButton.js';
import { InlineNote } from '../ui/InlineNote.js';

/**
 * The alternatives one declaration offers, as the rail edits them.
 *
 * An alternative is a sentence a person reads and an ordered list of answers it writes. The rail
 * authors the three writes that name an answer: set it, clear it, remove it. An operation that
 * adds or removes a table row names a row the author has to know the key of, and a key that names
 * a row no record holds is a write the host can only refuse, so those operations are shown as what
 * they do and carried through untouched for the source door to edit. Nothing here restates what an
 * expression means: the text an author writes is passed to the store as written, and the compiler
 * is the authority that reads it.
 *
 * `owner` names the declaration the list belongs to, so two editors on one page do not share a
 * hook and a test can address one alternative's controls.
 */

/** One alternative's label as the editor shows it: the sentence this language holds, or its key. */
function displayLabel(document: AuthoringDocument, locale: string, label: AuthoredMessage): string {
  if (typeof label === 'string') return label;
  return 'text' in label ? label.text : messageText(document, label.key, locale);
}

/** The three writes that name one declaration: set an answer, clear it, or remove it. */
type FieldWrite = Extract<
  AuthoringSuggestionOperation,
  { readonly kind: 'value' | 'null' | 'remove' }
>;

/** The three kinds the rail authors, in the order the menu offers them. */
const WRITE_KINDS = ['value', 'null', 'remove'] as const;

type WriteKind = (typeof WRITE_KINDS)[number];

/** Whether an operation is one this editor states. */
function isFieldWrite(operation: SuggestionOperationSpec): operation is FieldWrite {
  return operation.kind === 'value' || operation.kind === 'null' || operation.kind === 'remove';
}

/**
 * One operation's identity across an edit.
 *
 * A write's identity is the kind and the binding it writes: the store refuses two operations that
 * write one binding, so that pair names one row. An append or a removeRow is identified by its
 * target and row key. An index is not an identity, so a removal must not key the survivors by the
 * position the removal shifted them to.
 */
function operationIdentity(operation: SuggestionOperationSpec): string {
  switch (operation.kind) {
    case 'value':
    case 'null':
    case 'remove':
      return `${operation.kind}:${operation.ref.fieldId}:${String(operation.ref.rowKey ?? '')}`;
    case 'append':
      return `append:${operation.fieldId}`;
    case 'removeRow':
      return `removeRow:${operation.fieldId}:${String(operation.rowKey)}`;
    default:
      return assertNever(operation);
  }
}

/**
 * The key each operation carries, with a suffix only where a malformed document repeats one.
 *
 * A repeated identity keeps its first row's plain key, and later repetitions are told apart by
 * their position among that identity's duplicates. Removing one duplicate can then renumber a
 * later duplicate, which is the best a row with no identity of its own can do.
 */
function operationKeys(operations: readonly SuggestionOperationSpec[]): readonly string[] {
  const seen = new Map<string, number>();
  return operations.map((operation) => {
    const identity = operationIdentity(operation);
    const count = seen.get(identity) ?? 0;
    seen.set(identity, count + 1);
    return count === 0 ? identity : `${identity}#${String(count)}`;
  });
}

/** Where focus goes after the store accepts a list change. */
type PendingFocus =
  | { readonly kind: 'alternative-name'; readonly index: number }
  | { readonly kind: 'write-remove'; readonly alternative: number; readonly index: number }
  | { readonly kind: 'alternative-remove'; readonly index: number };

function isButton(element: Element): element is HTMLButtonElement {
  return element instanceof HTMLButtonElement;
}

function isFieldset(element: Element): element is HTMLFieldSetElement {
  return element instanceof HTMLFieldSetElement;
}

/** Every button below one element, in document order. */
function buttonsBelow(root: ParentNode): readonly HTMLButtonElement[] {
  return [...root.querySelectorAll('button')].filter(isButton);
}

/**
 * One alternative's group, by the position the list renders it in.
 *
 * The handles below address a row by the identity its markup states, never by the words it shows:
 * a translated label is data the author reads, so looking a control up by its text would make
 * keyboard focus restoration depend on the language the page happens to speak.
 */
function alternativeGroup(root: ParentNode, index: number): HTMLFieldSetElement | undefined {
  return [...root.querySelectorAll('fieldset[data-suggestion]')]
    .filter(isFieldset)
    .find((group) => group.getAttribute('data-suggestion') === String(index));
}

/** The button one structural handle marks, in document order. */
function handleBelow(root: ParentNode, handle: string): HTMLButtonElement | undefined {
  return buttonsBelow(root).find((button) => button.hasAttribute(handle));
}

/** Every enabled control that removes one write of one alternative. */
function writeRemoveButtons(root: ParentNode): readonly HTMLButtonElement[] {
  return buttonsBelow(root).filter(
    (button) => !button.disabled && button.hasAttribute('data-suggestion-write-remove'),
  );
}

/** Every control that removes one alternative. */
function alternativeRemoveButtons(root: ParentNode): readonly HTMLButtonElement[] {
  return buttonsBelow(root).filter((button) =>
    button.hasAttribute('data-suggestion-alternative-remove'),
  );
}

/**
 * The control that takes focus once the list has changed.
 *
 * A removal deletes the control that was pressed, so the next remove control in the same list
 * carries the author forward; when the list is empty the action that adds the next row is the
 * remaining place. A newly added alternative focuses its own name, so the next keystroke is the
 * sentence a person will read. The editor root is the last answer: a list whose targets have all
 * gone still has to leave focus somewhere a keyboard author can continue from, and a focus on
 * `<body>` is a lost cursor rather than a decision.
 */
function resolveFocus(root: HTMLElement, pending: PendingFocus): HTMLElement {
  const add = (): HTMLElement | undefined => handleBelow(root, 'data-suggestion-add-alternative');
  if (pending.kind === 'alternative-name') {
    const group = alternativeGroup(root, pending.index);
    const name = group?.querySelector('input');
    return name instanceof HTMLInputElement ? name : (add() ?? root);
  }
  if (pending.kind === 'write-remove') {
    const group = alternativeGroup(root, pending.alternative);
    if (group === undefined) return root;
    const removes = writeRemoveButtons(group);
    return (
      removes[pending.index] ??
      removes[pending.index - 1] ??
      handleBelow(group, 'data-suggestion-add-write') ??
      root
    );
  }
  const removes = alternativeRemoveButtons(root);
  return removes[pending.index] ?? removes[pending.index - 1] ?? add() ?? root;
}

/** The ref one write states: the declaration, and the row when the declaration sits in a table. */
function refFor(target: SuggestionTarget, rowKey: string | number | undefined): FieldWrite['ref'] {
  const address = target.address;
  if (address.kind === 'whole') return { fieldId: target.fieldId };
  const key = rowKey ?? (address.allowsCurrentRow ? 'current' : undefined);
  return key === undefined ? { fieldId: target.fieldId } : { fieldId: target.fieldId, rowKey: key };
}

/** Whether this operation kind can preserve the binding and its row's identity. */
function allowsKind(target: SuggestionTarget, kind: WriteKind): boolean {
  const address = target.address;
  switch (address.kind) {
    case 'whole':
      return true;
    case 'row':
      return kind === 'value' || !address.rowIdentity;
    case 'arrayElement':
      return kind === 'value' || (kind === 'null' && !address.rowIdentity);
    default:
      return assertNever(address);
  }
}

/** A prior row key carried only where the new target can state it. */
function retainedRowKey(
  target: SuggestionTarget,
  rowKey: string | number | undefined,
  sameRow: boolean,
): string | number | undefined {
  const address = target.address;
  if (!sameRow || address.kind === 'whole') return undefined;
  if (rowKey === 'current') return address.allowsCurrentRow ? rowKey : undefined;
  return address.allowsLiteralRowKey ? rowKey : undefined;
}

/**
 * The row key an author typed, as the wire states it.
 *
 * A table whose rows are identified by a whole number holds the key `7`, and the text `"7"` is a
 * different key that names no row; a table identified by text keeps whatever was typed.
 */
function rowKeyOf(target: SuggestionTarget, text: string): string | number {
  const trimmed = text.trim();
  const address = target.address;
  if (address.kind !== 'whole' && address.numericRowKey && /^-?\d+$/u.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
}

/** The same write stated as another kind: only an answer differs, and only `value` states one. */
function withKind(
  operation: FieldWrite,
  kind: WriteKind,
  target: SuggestionTarget,
): SuggestionOperationSpec {
  const ref = refFor(target, retainedRowKey(target, operation.ref.rowKey, true));
  if (kind === 'value') {
    // A kind the author switches to starts from the target's first code, because the operation
    // it replaced stated no answer: clearing or removing an answer carries no expression, so
    // there is nothing to keep and the document stays what the author sees.
    const value = operation.kind === 'value' ? operation.value : target.defaultExpression;
    return { kind, ref, value };
  }
  return { kind, ref };
}

/** The operation a write to another declaration becomes, keeping its kind and a row of one table. */
function withTarget(
  operation: FieldWrite,
  target: SuggestionTarget,
  previous: SuggestionTarget,
): SuggestionOperationSpec {
  const address = target.address;
  const previousAddress = previous.address;
  const sameRow =
    address.kind !== 'whole' &&
    previousAddress.kind !== 'whole' &&
    address.container.fieldId === previousAddress.container.fieldId;
  const ref = refFor(target, retainedRowKey(target, operation.ref.rowKey, sameRow));
  const kind = allowsKind(target, operation.kind) ? operation.kind : 'value';
  if (kind !== 'value') return { kind, ref };
  const value =
    operation.kind === 'value' &&
    previous.primitive === target.primitive &&
    (address.kind === 'whole' || !address.rowIdentity)
      ? operation.value
      : target.defaultExpression;
  return { kind, ref, value };
}

/** The visible name that distinguishes a whole value, a row member and one scalar element. */
function targetOptionLabel(target: SuggestionTarget, words: StudioCopy['suggestions']): string {
  const address = target.address;
  switch (address.kind) {
    case 'whole':
      return target.label;
    case 'row':
      return `${address.container.label} · ${target.label}`;
    case 'arrayElement':
      return `${target.label} · ${words.oneEntry}`;
    default:
      return assertNever(address);
  }
}

/** What a write the rail does not author does, in the words a person reads. */
function describeUneditable(
  document: AuthoringDocument,
  locale: string,
  words: StudioCopy['suggestions'],
  operation: SuggestionOperationSpec,
): string {
  const label = (fieldId: string): string => {
    const field = fieldById(document, fieldId);
    return field === undefined ? words.unlabelledField : fieldLabel(document, field, locale);
  };
  switch (operation.kind) {
    case 'append':
      return words.appendsRow(label(operation.fieldId));
    case 'removeRow':
      return words.removesRow(String(operation.rowKey), label(operation.fieldId));
    case 'value':
    case 'null':
    case 'remove':
      return words.uneditedWrite;
    default:
      return assertNever(operation);
  }
}

/** One alternative's label and its writes. */
function AlternativeRow(props: {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly owner: string;
  readonly index: number;
  readonly alternative: SuggestionSpec;
  readonly targets: readonly SuggestionTarget[];
  readonly onChange: (alternative: SuggestionSpec, announcement?: string) => boolean;
  readonly onRemove: () => void;
  /** The remove control to confirm once the store accepts the write's removal. */
  readonly onFocusAfterRemoval: (alternative: number, index: number) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const { alternative, targets } = props;
  const operations = alternative.operations;
  const labelText = displayLabel(props.document, props.locale, alternative.label);
  const keys = operationKeys(operations);
  const replaceOperation = (index: number, operation: SuggestionOperationSpec): void => {
    props.onChange({
      ...alternative,
      operations: operations.map((entry, at) => (at === index ? operation : entry)),
    });
  };
  const removeOperation = (index: number): void => {
    const remaining = operations.length - 1;
    const accepted = props.onChange(
      {
        ...alternative,
        operations: operations.filter((_entry, at) => at !== index),
      },
      copy.suggestions.writeRemoved(index + 1, remaining),
    );
    if (accepted) props.onFocusAfterRemoval(props.index, index);
  };
  // A write the editor can state only when it names a declaration it offers; one that names a
  // computed answer or a signature is left as it was written.
  const targetOf = (operation: SuggestionOperationSpec): SuggestionTarget | undefined => {
    if (!isFieldWrite(operation)) return undefined;
    const candidates = targets.filter((target) => target.fieldId === operation.ref.fieldId);
    return (
      candidates.find((target) =>
        operation.ref.rowKey === undefined
          ? target.address.kind !== 'arrayElement'
          : target.address.kind === 'arrayElement',
      ) ?? candidates[0]
    );
  };
  const nextTarget = targets.find((target) => {
    const ref = refFor(target, undefined);
    return !operations.some(
      (operation) =>
        isFieldWrite(operation) &&
        operation.ref.fieldId === ref.fieldId &&
        operation.ref.rowKey === ref.rowKey,
    );
  });
  return (
    <fieldset className="studio-suggestion" data-suggestion={String(props.index)}>
      <legend>{copy.suggestions.name(props.index + 1)}</legend>
      <TextRow
        label={copy.suggestions.nameLabel}
        value={labelText}
        help={copy.suggestions.nameHelp}
        onCommit={(label) => props.onChange({ label: { text: label }, operations })}
      />
      {operations.length === 0 ? null : (
        <ol className="studio-suggestion__operations">
          {operations.map((operation, index) => {
            const target = targetOf(operation);
            if (!isFieldWrite(operation) || target === undefined) {
              return (
                <li
                  key={keys[index] ?? operationIdentity(operation)}
                  className="studio-suggestion__operation"
                  data-suggestion-operation=""
                >
                  <InlineNote tone="info">
                    {describeUneditable(props.document, props.locale, copy.suggestions, operation)}
                  </InlineNote>
                  <IconButton
                    label={copy.suggestions.removeItem(index + 1, props.index + 1)}
                    icon={Trash2}
                    variant="ghost"
                    disabled={operations.length === 1}
                    data-suggestion-write-remove=""
                    onClick={() => removeOperation(index)}
                  />
                </li>
              );
            }
            const rowKey = operation.ref.rowKey;
            const address = target.address;
            return (
              <li
                key={keys[index] ?? operationIdentity(operation)}
                className="studio-suggestion__operation"
                data-suggestion-operation=""
              >
                <div className="studio-suggestion__row">
                  <Field label={copy.suggestions.writeLabel}>
                    {(control: FieldControl) => (
                      <select
                        {...control}
                        className="ui-input"
                        value={operation.kind}
                        onChange={(event) => {
                          const kind = WRITE_KINDS.find(
                            (entry) => entry === event.currentTarget.value,
                          );
                          if (kind === undefined) return;
                          replaceOperation(index, withKind(operation, kind, target));
                        }}
                      >
                        {WRITE_KINDS.map((kind) => (
                          <option key={kind} value={kind} disabled={!allowsKind(target, kind)}>
                            {copy.suggestions.writeKind[kind]}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <Field label={copy.suggestions.answerLabel}>
                    {(control: FieldControl) => (
                      <select
                        {...control}
                        className="ui-input"
                        value={target.targetId}
                        onChange={(event) => {
                          const next = targets.find(
                            (entry) => entry.targetId === event.currentTarget.value,
                          );
                          if (next === undefined) return;
                          replaceOperation(index, withTarget(operation, next, target));
                        }}
                      >
                        {targets.map((entry) => (
                          <option key={entry.targetId} value={entry.targetId}>
                            {targetOptionLabel(entry, copy.suggestions)}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <IconButton
                    label={copy.suggestions.removeItem(index + 1, props.index + 1)}
                    icon={Trash2}
                    variant="ghost"
                    disabled={operations.length === 1}
                    data-suggestion-write-remove=""
                    onClick={() => removeOperation(index)}
                  />
                </div>
                {address.kind === 'whole' ? null : (
                  <TextRow
                    label={copy.suggestions.rowLabel}
                    value={rowKey === undefined ? '' : String(rowKey)}
                    help={copy.suggestions.rowHelp(address.container.label)}
                    readOnly={!address.allowsLiteralRowKey}
                    onCommit={(text) =>
                      replaceOperation(index, {
                        ...operation,
                        ref:
                          text.trim() === ''
                            ? { fieldId: target.fieldId }
                            : refFor(target, rowKeyOf(target, text)),
                      })
                    }
                  />
                )}
                {operation.kind === 'value' ? (
                  <TextRow
                    label={copy.suggestions.valueLabel}
                    value={operation.value}
                    help={copy.suggestions.valueHelp}
                    onCommit={(value) => replaceOperation(index, { ...operation, value })}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      <span className="studio-suggestion__actions">
        {nextTarget === undefined ? null : (
          <Button
            variant="ghost"
            leadingIcon={Plus}
            data-suggestion-add-write=""
            onClick={() =>
              props.onChange({
                ...alternative,
                operations: [
                  ...operations,
                  {
                    kind: 'value',
                    ref: refFor(nextTarget, undefined),
                    value: nextTarget.defaultExpression,
                  },
                ],
              })
            }
          >
            {copy.suggestions.addWrite}
          </Button>
        )}
        <Button
          variant="danger"
          leadingIcon={Trash2}
          data-suggestion-alternative-remove=""
          onClick={props.onRemove}
        >
          {copy.suggestions.remove(props.index + 1)}
        </Button>
      </span>
    </fieldset>
  );
}

export interface SuggestionEditorProps {
  readonly document: AuthoringDocument;
  /** The language the sentences are written in: the document's own default. */
  readonly locale: string;
  readonly suggestions: readonly SuggestionSpec[];
  /** The declaration the list belongs to, for the alternative keys and the test hooks. */
  readonly owner: string;
  /** The array whose row this owner judges, when it is item-scoped. */
  readonly itemFieldId?: string | undefined;
  /**
   * Whether the store accepted the edit. The second argument is the one sentence this edit wants
   * announced; the handler announces it only when the store accepted, and a caller with no
   * sentence uses the host's generic line.
   */
  readonly onCommit: (suggestions: readonly SuggestionSpec[], announcement?: string) => boolean;
}

/** The alternatives of one declaration, editable in place. */
export function SuggestionEditor(props: SuggestionEditorProps): ReactElement {
  const copy = useStudioCopy();
  const targets = suggestionTargetsOf(props.document, props.locale, props.itemFieldId);
  const first = targets[0];
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pendingFocus = useRef<PendingFocus | undefined>(undefined);
  // Focus follows the accepted command's render. The request lives in a ref because it does not
  // drive output; the accepted command has already supplied the announcement and the new list.
  useEffect(() => {
    const pending = pendingFocus.current;
    if (pending === undefined) return;
    const root = rootRef.current;
    if (root !== null) resolveFocus(root, pending).focus({ preventScroll: true });
    pendingFocus.current = undefined;
  });
  const commit = (index: number, alternative: SuggestionSpec, announcement?: string): boolean =>
    props.onCommit(
      props.suggestions.map((entry, at) => (at === index ? alternative : entry)),
      announcement,
    );
  const removeAlternative = (index: number): void => {
    const remaining = props.suggestions.length - 1;
    const accepted = props.onCommit(
      props.suggestions.filter((_entry, at) => at !== index),
      copy.suggestions.removed(index + 1, remaining),
    );
    if (!accepted) return;
    pendingFocus.current = {
      kind: 'alternative-remove',
      index,
    };
  };
  const addAlternative = (): void => {
    if (first === undefined) return;
    const index = props.suggestions.length;
    // The author sees one language while the store files the new name under the document's
    // default. Check both so a translation cannot hide a collision with the name being written.
    const documentLocale =
      props.document.defaultLocale ?? documentLocales(props.document)[0] ?? 'en';
    const labelLocales = new Set([props.locale, documentLocale]);
    const labels = new Set(
      props.suggestions.flatMap((suggestion) =>
        [...labelLocales].map((locale) => displayLabel(props.document, locale, suggestion.label)),
      ),
    );
    const generated = documentNames(props.document);
    let labelIndex = index + 1;
    let label = generated.alternative(labelIndex);
    while (labels.has(label)) {
      labelIndex += 1;
      label = generated.alternative(labelIndex);
    }
    const accepted = props.onCommit(
      [
        ...props.suggestions,
        {
          label: { text: label },
          operations: [
            { kind: 'value', ref: refFor(first, undefined), value: first.defaultExpression },
          ],
        },
      ],
      copy.suggestions.added(index + 1),
    );
    if (!accepted) return;
    pendingFocus.current = { kind: 'alternative-name', index };
  };
  return (
    <div
      ref={rootRef}
      className="studio-suggestions"
      data-suggestions={props.owner}
      role="group"
      aria-label={copy.suggestions.region}
      tabIndex={-1}
    >
      {first === undefined ? (
        <InlineNote tone="info">{copy.suggestions.noTargets}</InlineNote>
      ) : null}
      {props.suggestions.map((alternative, index) => (
        <AlternativeRow
          key={`${props.owner}.${String(index)}`}
          document={props.document}
          locale={props.locale}
          owner={props.owner}
          index={index}
          alternative={alternative}
          targets={targets}
          onChange={(next, announcement) => commit(index, next, announcement)}
          onRemove={() => removeAlternative(index)}
          onFocusAfterRemoval={(alternativeIndex, writeIndex) => {
            pendingFocus.current = {
              kind: 'write-remove',
              alternative: alternativeIndex,
              index: writeIndex,
            };
          }}
        />
      ))}
      {first === undefined ? null : (
        <Button
          variant="ghost"
          leadingIcon={Plus}
          data-suggestion-add-alternative=""
          onClick={addAlternative}
        >
          {copy.suggestions.addAlternative}
        </Button>
      )}
    </div>
  );
}
