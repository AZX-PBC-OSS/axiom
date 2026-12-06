import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringOption,
  AuthoredMessage,
  SuggestionSpec,
} from '@azx-pbc/axiom-builder';
import { layoutIndex, suggestFieldId } from '@azx-pbc/axiom-builder';
import type { IndexedLayoutNode } from '@azx-pbc/axiom-builder';
import type { InspectorChange } from '@azx-pbc/axiom-form-builder';
import { Archive, ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import type { ReactElement } from 'react';
import { useEffect, useRef } from 'react';
import type { DecimalString } from '@azx-pbc/axiom-runtime';
import { documentNames, useStudioCopy } from '../copy.js';
import {
  decimalBoundCommands,
  optionAvailabilityCommands,
  ruleSuggestsCommands,
} from '../studio/inspector-commands.js';
import type { OptionAvailabilityDraft } from '../studio/inspector-commands.js';
import type { CommandHandler } from '../studio/authoring.js';
import { authoredMessageOf, suggestionSpecsOf } from '../studio/rule-context.js';
import { documentLocales } from '../studio/translations.js';
import { Button } from '../ui/Button.js';
import { Chip } from '../ui/Chip.js';
import { Dialog } from '../ui/Dialog.js';
import { Field } from '../ui/Field.js';
import type { FieldControl } from '../ui/Field.js';
import { IconButton } from '../ui/IconButton.js';
import { InlineNote } from '../ui/InlineNote.js';
import { Input } from '../ui/Input.js';
import { Tabs } from '../ui/Tabs.js';
import { SuggestionEditor } from './SuggestionEditor.js';
import {
  canDeclareAvailability,
  containerLabel,
  containerTypeLabel,
  declaredFields,
  fieldById,
  fieldLabel,
  fieldTypeLabel,
  isContainerKind,
  messageText,
  pathKey,
  removeContainer,
  rowArrayOf,
  setContainerColumns,
  setContainerTitle,
} from './commands.js';
import { DecimalRow, NumberRow, TextAreaRow, TextRow } from './rows.js';
import type { EditorSelection } from './selection.js';
import {
  TABLE_COLUMN_TYPES,
  columnTypeOf,
  idsTaken,
  memberForColumn,
  newColumn,
  primitiveForColumn,
} from './table-columns.js';

/**
 * The 340px rail: the selected row's label, its type read-only, and Field / Translations / Checks.
 *
 * The rail is a scroll container of its own, never a sticky panel over the canvas, and it is only
 * mounted while a row is selected — the canvas takes the full width otherwise. Every text row
 * writes on blur or Enter, not on each keystroke, so one sentence is one history step; Escape
 * restores the value the document holds.
 */

/** The text stored under one key in exactly one locale; no fallback. */
function exactText(document: AuthoringDocument, key: string, locale: string): string {
  return document.messages[key]?.[locale] ?? '';
}

/**
 * Every command in one edit, all accepted, with the edit's sentence carried to each.
 *
 * The handler announces the sentence only when its own command was accepted, and repeats are
 * deduplicated by the one live region, so a two-command declaration is heard once.
 */
function dispatchAll(
  commands: readonly AuthoringCommand[],
  onCommand: CommandHandler,
  announcement?: string,
): boolean {
  return commands.every((command) => onCommand(command, announcement).accepted);
}

/** A required switch. The kit publishes no checkbox, so the studio's existing switch is used. */
function RequiredRow(props: {
  readonly field: AuthoringField;
  readonly onChange: (change: InspectorChange) => void;
}): ReactElement {
  const copy = useStudioCopy();
  return (
    <label className="ax-switch studio-rail__switch">
      <input
        className="ax-switch__input"
        type="checkbox"
        checked={props.field.required === true}
        onChange={(event) =>
          props.onChange({
            kind: 'required',
            fieldId: props.field.fieldId,
            required: event.currentTarget.checked,
            messageKey: props.field.requiredMessageKey ?? `${props.field.fieldId}.required`,
          })
        }
      />
      <span>{copy.rail.required}</span>
    </label>
  );
}

/** The bounds a field can carry, by the shape its values take. */
function BoundsRows(props: {
  readonly document: AuthoringDocument;
  readonly field: AuthoringField;
  readonly locale: string;
  readonly onChange: (change: InspectorChange) => void;
  readonly onCommand: CommandHandler;
}): ReactElement {
  const copy = useStudioCopy();
  const { document, field, locale, onCommand } = props;
  const bounds = (values: {
    readonly minLength?: number | null;
    readonly maxLength?: number | null;
    readonly minItems?: number | null;
    readonly maxItems?: number | null;
    readonly minimum?: number | null;
    readonly maximum?: number | null;
  }): void => {
    props.onChange({ kind: 'bounds', fieldId: field.fieldId, bounds: values });
  };
  const commitDecimalBound = (
    member: 'minimum' | 'maximum' | 'step',
    value: DecimalString | null,
  ): void => {
    dispatchAll(decimalBoundCommands(document, field, member, value, locale).commands, onCommand);
  };
  if (field.primitive === 'array') {
    return (
      <>
        <NumberRow
          label={copy.rail.minEntries}
          help={copy.rail.rowsUnit}
          placeholder={copy.rail.noMinimum}
          min={0}
          value={field.minItems}
          onCommit={(value) => bounds({ minItems: value })}
          onClear={() => bounds({ minItems: null })}
        />
        <NumberRow
          label={copy.rail.maxEntries}
          help={copy.rail.rowsUnit}
          placeholder={copy.rail.noMaximum}
          min={0}
          value={field.maxItems}
          onCommit={(value) => bounds({ maxItems: value })}
          onClear={() => bounds({ maxItems: null })}
        />
      </>
    );
  }
  if (field.primitive === 'string') {
    return (
      <>
        <NumberRow
          label={copy.rail.minLength}
          help={copy.rail.charactersUnit}
          placeholder={copy.rail.noMinimum}
          min={0}
          value={field.minLength}
          onCommit={(value) => bounds({ minLength: value })}
          onClear={() => bounds({ minLength: null })}
        />
        <NumberRow
          label={copy.rail.maxLength}
          help={copy.rail.charactersUnit}
          placeholder={copy.rail.noMaximum}
          min={0}
          value={field.maxLength}
          onCommit={(value) => bounds({ maxLength: value })}
          onClear={() => bounds({ maxLength: null })}
        />
      </>
    );
  }
  if (field.primitive === 'integer') {
    return (
      <>
        <NumberRow
          label={copy.rail.minValue}
          help={copy.rail.minValueHelp}
          placeholder={copy.rail.noMinimum}
          value={typeof field.minimum === 'number' ? field.minimum : undefined}
          onCommit={(value) => bounds({ minimum: value })}
          onClear={() => bounds({ minimum: null })}
        />
        <NumberRow
          label={copy.rail.maxValue}
          help={copy.rail.maxValueHelp}
          placeholder={copy.rail.noMaximum}
          value={typeof field.maximum === 'number' ? field.maximum : undefined}
          onCommit={(value) => bounds({ maximum: value })}
          onClear={() => bounds({ maximum: null })}
        />
      </>
    );
  }
  if (field.primitive === 'decimal') {
    return (
      <>
        <DecimalRow
          label={copy.rail.minValue}
          help={copy.rail.minValueHelp}
          placeholder={copy.rail.noMinimum}
          value={field.minimum}
          onCommit={(value) => commitDecimalBound('minimum', value)}
          onClear={() => commitDecimalBound('minimum', null)}
        />
        <DecimalRow
          label={copy.rail.maxValue}
          help={copy.rail.maxValueHelp}
          placeholder={copy.rail.noMaximum}
          value={field.maximum}
          onCommit={(value) => commitDecimalBound('maximum', value)}
          onClear={() => commitDecimalBound('maximum', null)}
        />
        <DecimalRow
          label={copy.rail.step}
          help={copy.rail.stepHelp}
          placeholder={copy.rail.anyAmount}
          positiveOnly
          value={field.step}
          onCommit={(value) => commitDecimalBound('step', value)}
          onClear={() => commitDecimalBound('step', null)}
        />
      </>
    );
  }
  return <></>;
}

/** One choice as the rail holds it: the code a record stores and the label in this language. */
interface ChoiceLine {
  readonly code: string | number;
  readonly label: string;
}

/**
 * The codes a rewritten choices list represents.
 *
 * A code is an identity: a stored record, a signature or a rule names it, so a line pairs with the
 * choice whose label it already equals before any position is considered. Only a line that matches
 * no declared label is new, and it gets a code nothing in the domain holds. The remainders pair in
 * order, which is a rename in place: the code survives and only its label changes. That keeps a
 * typo fix from minting a code (and leaving the old one unretired, which the store refuses), while
 * prepending a line no longer shifts every code beneath it onto a different label.
 */
function choiceLines(
  lines: readonly string[],
  declared: readonly ChoiceLine[],
  numericDomain: boolean,
): readonly ChoiceLine[] {
  const claimed = new Set<string>();
  const assigned: (ChoiceLine | undefined)[] = lines.map((label) => {
    const match = declared.find(
      (option) => option.label === label && !claimed.has(String(option.code)),
    );
    if (match === undefined) return undefined;
    claimed.add(String(match.code));
    return { code: match.code, label };
  });
  const unmatched = lines.flatMap((label, index) =>
    assigned[index] === undefined ? [{ label, index }] : [],
  );
  const unclaimed = declared.filter((option) => !claimed.has(String(option.code)));
  const renamed = new Map<number, string | number>();
  const paired = Math.min(unmatched.length, unclaimed.length);
  for (let offset = 0; offset < paired; offset += 1) {
    const entry = unmatched[offset];
    const option = unclaimed[offset];
    if (entry !== undefined && option !== undefined) renamed.set(entry.index, option.code);
  }
  // A minted code must be absent from the whole declared domain, not merely from the codes this
  // edit already assigned: an unclaimed code can still be matched by a later line.
  const declaredKeys = new Set(declared.map((option) => String(option.code)));
  const minted = new Set<string>();
  const highest = declared.reduce(
    (max, option) => (typeof option.code === 'number' && option.code > max ? option.code : max),
    0,
  );
  let nextNumber = highest;
  const mint = (): string | number => {
    if (numericDomain) {
      nextNumber += 1;
      while (declaredKeys.has(String(nextNumber)) || minted.has(String(nextNumber))) {
        nextNumber += 1;
      }
      minted.add(String(nextNumber));
      return nextNumber;
    }
    let ordinal = 1;
    while (
      declaredKeys.has(`option_${String(ordinal)}`) ||
      minted.has(`option_${String(ordinal)}`)
    ) {
      ordinal += 1;
    }
    const code = `option_${String(ordinal)}`;
    minted.add(code);
    return code;
  };
  return lines.map((label, index) => {
    const match = assigned[index];
    if (match !== undefined) return match;
    const existing = renamed.get(index);
    return existing === undefined ? { code: mint(), label } : { code: existing, label };
  });
}

/**
 * One choice's availability: when it may be picked, the sentence that says why not, and the
 * alternatives a person may accept instead, `RULES-7.1.1`.
 *
 * The three members are one declaration in the store, so every edit restates the availability as a
 * whole: a condition with no sentence and a sentence with no condition cannot drift apart here.
 * The rows read and write the document's own default language because the command files a minted
 * sentence there, exactly as a table column's name is filed.
 */
function OptionAvailabilityPanel(props: {
  readonly document: AuthoringDocument;
  readonly field: AuthoringField;
  readonly onCommand: CommandHandler;
}): ReactElement | null {
  const copy = useStudioCopy();
  const options = props.field.options ?? [];
  const locale = props.document.defaultLocale ?? documentLocales(props.document)[0] ?? 'en';
  // A host-loaded domain answers its own availability: there is no declaration to edit, and the
  // compiler refuses a condition on a field whose codes arrive at run time. A declaration that
  // sits inside another table's row is refused for a different reason and offers none here either.
  if (options.length === 0) return null;
  if (props.field.optionSource !== undefined) return null;
  if (!canDeclareAvailability(props.document, props.field.fieldId)) return null;
  const itemFieldId = rowArrayOf(props.document, props.field.fieldId);
  return (
    <fieldset className="studio-availability">
      <legend>{copy.rail.availabilityLegend}</legend>
      <p className="studio-rail__hint">{copy.rail.availabilityHint}</p>
      {options.map((option) => (
        <details
          key={String(option.code)}
          className="studio-availability__option"
          data-availability={String(option.code)}
        >
          <summary>{messageText(props.document, option.labelKey, locale)}</summary>
          <div className="studio-availability__body">
            {/* The comparison is engine source. It sits behind the developer disclosure so the
                ordinary row reads as a decision, and the sentence above states what leaving it
                empty means without asking an administrator to write code. */}
            <details className="ax-advanced" data-developer-surface="">
              <summary>{copy.rail.availabilityWriteSummary}</summary>
              <TextRow
                label={copy.rail.pickedOnlyWhen}
                value={option.availableWhen ?? ''}
                help={copy.rail.pickedOnlyWhenHelp}
                onCommit={(availableWhen) =>
                  dispatchAll(
                    optionAvailabilityCommands(
                      props.field.fieldId,
                      option.code,
                      availabilityDraftOf(props.document, locale, option, { availableWhen }),
                    ).commands,
                    props.onCommand,
                  )
                }
              />
            </details>
            <TextRow
              label={copy.rail.whyUnavailable}
              value={messageText(props.document, option.unavailableMessageKey, locale)}
              readOnly={option.availableWhen === undefined}
              help={
                option.availableWhen === undefined
                  ? copy.rail.whyUnavailableDisabledHelp
                  : copy.rail.whyUnavailableHelp
              }
              onCommit={(reason) =>
                dispatchAll(
                  optionAvailabilityCommands(
                    props.field.fieldId,
                    option.code,
                    availabilityDraftOf(props.document, locale, option, {
                      reason: { text: reason },
                    }),
                  ).commands,
                  props.onCommand,
                )
              }
            />
            {/* An alternative answers a condition: the store refuses one without it, because an
                option that is always offered is never unavailable to be replaced. */}
            {option.availableWhen === undefined ? (
              <InlineNote tone="info">{copy.rail.availabilityAlternativesHint}</InlineNote>
            ) : (
              <SuggestionEditor
                document={props.document}
                locale={locale}
                owner={option.labelKey}
                itemFieldId={itemFieldId}
                suggestions={suggestionSpecsOf(props.document, option.suggests ?? [], locale)}
                onCommit={(suggests, announcement) =>
                  dispatchAll(
                    optionAvailabilityCommands(
                      props.field.fieldId,
                      option.code,
                      availabilityDraftOf(props.document, locale, option, { suggests }),
                    ).commands,
                    props.onCommand,
                    announcement,
                  )
                }
              />
            )}
          </div>
        </details>
      ))}
    </fieldset>
  );
}

/**
 * The availability one choice states, with the member this edit moves replaced.
 *
 * The arguments a reason interpolates are carried through untouched: this panel edits the
 * sentence, and a document that already names them keeps them. A reason or an alternative whose
 * text this language has not written is carried as the key that holds it, so an edit of the
 * condition cannot file the key itself as the sentence.
 */
function availabilityDraftOf(
  document: AuthoringDocument,
  locale: string,
  option: AuthoringOption,
  edit: {
    readonly availableWhen?: string;
    readonly reason?: AuthoredMessage;
    readonly suggests?: readonly SuggestionSpec[];
  },
): OptionAvailabilityDraft {
  return {
    availableWhen: edit.availableWhen ?? option.availableWhen ?? '',
    reason: edit.reason ?? authoredMessageOf(document, option.unavailableMessageKey, locale),
    ...(option.unavailableParams === undefined ? {} : { params: option.unavailableParams }),
    suggests: edit.suggests ?? suggestionSpecsOf(document, option.suggests ?? [], locale),
  };
}

/** Whether the published web control for `field` renders `node.placeholder`. */
function supportsPlaceholder(field: AuthoringField): boolean {
  if (field.placeholderKey !== undefined) return true;
  if (field.options !== undefined && field.options.length > 0) return false;
  if (field.control === 'slider') return false;
  return (
    field.primitive === 'string' ||
    field.primitive === 'integer' ||
    field.primitive === 'decimal' ||
    field.primitive === 'money' ||
    field.primitive === 'quantity' ||
    field.primitive === 'duration'
  );
}

/** The option domain as one line per choice. */
function OptionsRow(props: {
  readonly field: AuthoringField;
  readonly locale: string;
  readonly document: AuthoringDocument;
  readonly onChange: (change: InspectorChange) => void;
  readonly onCommand: CommandHandler;
  readonly onFocusHeading: () => void;
}): ReactElement | null {
  const copy = useStudioCopy();
  const options = props.field.options ?? [];
  const labels: readonly ChoiceLine[] = options.map((option) => ({
    code: option.code,
    label: messageText(props.document, option.labelKey, props.locale),
  }));
  if (labels.length === 0) return null;
  return (
    <>
      <TextAreaRow
        label={copy.fields.options}
        rows={Math.min(8, Math.max(3, labels.length))}
        value={labels.map((option) => option.label).join('\n')}
        onCommit={(text) => {
          const lines = text
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line !== '');
          props.onChange({
            kind: 'options',
            fieldId: props.field.fieldId,
            options: choiceLines(lines, labels, props.field.primitive === 'integer'),
          });
        }}
      />
      {/* The order is part of what a respondent reads, so it is editable as rows rather than only
          by rewriting the whole list: each control is a button with the option's own name. */}
      <ol className="studio-option-order" aria-label={copy.rail.choiceOrder}>
        {labels.map((option, index) => {
          const declared = options[index];
          const deprecated = declared?.deprecated === true;
          return (
            <li
              key={String(option.code)}
              className="studio-option-order__row"
              data-option-code={String(option.code)}
              data-option-deprecated={deprecated ? 'true' : undefined}
            >
              <span className="studio-option-order__label">{option.label}</span>
              {deprecated ? <Chip>{copy.rail.retiredBadge}</Chip> : null}
              <IconButton
                label={copy.rail.moveChoiceUp(option.label)}
                icon={ArrowUp}
                variant="ghost"
                disabled={index === 0}
                onClick={() =>
                  props.onChange({
                    kind: 'optionMove',
                    fieldId: props.field.fieldId,
                    code: option.code,
                    direction: 'up',
                  })
                }
              />
              <IconButton
                label={copy.rail.moveChoiceDown(option.label)}
                icon={ArrowDown}
                variant="ghost"
                disabled={index === labels.length - 1}
                onClick={() =>
                  props.onChange({
                    kind: 'optionMove',
                    fieldId: props.field.fieldId,
                    code: option.code,
                    direction: 'down',
                  })
                }
              />
              {deprecated ? null : (
                <IconButton
                  label={copy.rail.retireChoice(option.label)}
                  icon={Archive}
                  variant="ghost"
                  data-retire-option={String(option.code)}
                  onClick={(event) => {
                    const row = event.currentTarget.closest<HTMLElement>('[data-option-code]');
                    const result = props.onCommand({
                      kind: 'deprecateOption',
                      fieldId: props.field.fieldId,
                      code: option.code,
                    });
                    if (!result.accepted) return;
                    const survivingInRow = row?.querySelector<HTMLButtonElement>(
                      'button:not([disabled]):not([data-retire-option])',
                    );
                    if (survivingInRow !== null && survivingInRow !== undefined) {
                      survivingInRow.focus();
                      return;
                    }
                    const siblingRow = row?.nextElementSibling ?? row?.previousElementSibling;
                    const siblingButton =
                      siblingRow?.querySelector<HTMLButtonElement>('button:not([disabled])');
                    if (siblingButton !== null && siblingButton !== undefined) {
                      siblingButton.focus();
                      return;
                    }
                    props.onFocusHeading();
                  }}
                />
              )}
            </li>
          );
        })}
      </ol>
      <OptionAvailabilityPanel
        document={props.document}
        field={props.field}
        onCommand={props.onCommand}
      />
    </>
  );
}

/**
 * The columns editor for a table of rows.
 *
 * A table's columns are its members, and the builder edits them one at a time: `addRowMember`
 * appends, `setMessageText` renames the member's label key, `setFieldPrimitive` replaces its
 * value domain and `removeField` retires it. Renaming writes the catalogue rather than the
 * declaration because a label is a message key, exactly as it is for a top-level question.
 *
 * A removal is offered even when a rule reads the column: the store is the authority on whether
 * the field is still referenced, and its refusal names the rule and the path. Disabling the
 * button here would be a second, weaker answer that the page would have to keep in step.
 */
function TableColumnsPanel(props: {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly field: AuthoringField;
  readonly onCommand: CommandHandler;
}): ReactElement | null {
  const copy = useStudioCopy();
  const members = props.field.fields ?? [];
  if (props.field.primitive !== 'array' || members.length === 0) return null;
  const taken = idsTaken(
    props.document,
    declaredFields(props.document.fields).map((entry) => entry.fieldId),
    [props.field.fieldId],
  );
  const addColumn = (): void => {
    const column = newColumn(members.length + 1, documentNames(props.document));
    const fieldId = suggestFieldId(column.name, taken);
    props.onCommand({
      kind: 'addRowMember',
      arrayFieldId: props.field.fieldId,
      member: {
        kind: 'field',
        field: memberForColumn(column.type, fieldId, column.name),
      },
    });
  };
  return (
    <fieldset className="studio-columns" data-columns-for={props.field.fieldId}>
      <legend>{copy.editor.table.legend}</legend>
      <p className="studio-rail__hint">{copy.rail.columnSummary(members.length)}</p>
      <ol className="studio-columns__list">
        {members.map((member, index) => (
          <li className="studio-columns__row" key={member.fieldId} data-column={member.fieldId}>
            <TextRow
              label={copy.editor.table.columnName(index + 1)}
              value={messageText(props.document, member.labelKey, props.locale)}
              onCommit={(text) => {
                if (member.labelKey === undefined) return;
                props.onCommand({
                  kind: 'setMessageText',
                  messageKey: member.labelKey,
                  locale: props.locale,
                  text,
                });
              }}
            />
            <Field label={copy.editor.table.columnType(index + 1)}>
              {(control: FieldControl) => (
                <select
                  {...control}
                  className="ui-input"
                  value={columnTypeOf(member)}
                  onChange={(event) => {
                    const type = TABLE_COLUMN_TYPES.find(
                      (entry) => entry === event.currentTarget.value,
                    );
                    if (type === undefined) return;
                    props.onCommand({
                      kind: 'setFieldPrimitive',
                      fieldId: member.fieldId,
                      field: primitiveForColumn(type),
                    });
                  }}
                >
                  {TABLE_COLUMN_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {copy.editor.table.columnTypes[type]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <IconButton
              label={copy.editor.table.remove(index + 1)}
              icon={Trash2}
              variant="ghost"
              disabled={members.length === 1}
              onClick={() => props.onCommand({ kind: 'removeField', fieldId: member.fieldId })}
            />
          </li>
        ))}
      </ol>
      <Button variant="ghost" leadingIcon={Plus} onClick={addColumn}>
        {copy.editor.table.add}
      </Button>
    </fieldset>
  );
}

/** The Field pane: the question's own words and the limits on its answer. */
function FieldPane(props: {
  readonly document: AuthoringDocument;
  /** The language the page is showing: the choices list edits and reads this one. */
  readonly locale: string;
  readonly field: AuthoringField;
  readonly onChange: (change: InspectorChange) => void;
  readonly onCommand: CommandHandler;
  readonly onFocusHeading: () => void;
}): ReactElement {
  const copy = useStudioCopy();
  const { document, field } = props;
  const defaultLocale = document.defaultLocale ?? documentLocales(document)[0] ?? 'en';
  const labelKey = field.labelKey;
  return (
    <div className="studio-rail__pane">
      <Field label={copy.rail.type}>
        {(control: FieldControl) => (
          <Input
            {...control}
            readOnly
            value={fieldTypeLabel(field, copy.editor.canvas.fieldTypes)}
          />
        )}
      </Field>
      {labelKey === undefined ? null : (
        // No asterisk here. This label always needs a value for the form to build, while the
        // Required switch below is about the answer. Adjacent, an asterisk reads as the latter.
        <TextRow
          label={copy.rail.question}
          value={messageText(document, labelKey, defaultLocale)}
          onCommit={(text) =>
            props.onChange({
              kind: 'text',
              fieldId: field.fieldId,
              member: 'label',
              locale: defaultLocale,
              text,
              messageKey: labelKey,
            })
          }
        />
      )}
      <RequiredRow field={field} onChange={props.onChange} />
      <TextRow
        label={copy.rail.helpText}
        value={
          field.descriptionKey === undefined
            ? ''
            : messageText(document, field.descriptionKey, defaultLocale)
        }
        onCommit={(text) => {
          const trimmed = text.trim();
          if (trimmed === '') {
            if (field.descriptionKey !== undefined) {
              props.onCommand({
                kind: 'editField',
                fieldId: field.fieldId,
                field: { descriptionKey: null },
              });
            }
            return;
          }
          const key = field.descriptionKey ?? `${field.fieldId}.description`;
          props.onChange({
            kind: 'text',
            fieldId: field.fieldId,
            member: 'help',
            locale: defaultLocale,
            text: trimmed,
            messageKey: key,
          });
        }}
      />
      {supportsPlaceholder(field) ? (
        <TextRow
          label={copy.rail.placeholder}
          value={
            field.placeholderKey === undefined
              ? ''
              : messageText(document, field.placeholderKey, defaultLocale)
          }
          onCommit={(text) => {
            const trimmed = text.trim();
            if (trimmed === '') {
              if (field.placeholderKey !== undefined) {
                props.onCommand({
                  kind: 'editField',
                  fieldId: field.fieldId,
                  field: { placeholderKey: null },
                });
              }
              return;
            }
            const key = field.placeholderKey ?? `${field.fieldId}.placeholder`;
            props.onChange({
              kind: 'text',
              fieldId: field.fieldId,
              member: 'placeholder',
              locale: defaultLocale,
              text: trimmed,
              messageKey: key,
            });
          }}
        />
      ) : null}
      {/* A choice's labels have no row in the Translations pane, so the choices list is their
          one editor: it reads and writes the language the page is showing, as every field in
          this pane states. */}
      <OptionsRow
        field={field}
        locale={props.locale}
        document={document}
        onChange={props.onChange}
        onCommand={props.onCommand}
        onFocusHeading={props.onFocusHeading}
      />
      <TableColumnsPanel
        document={document}
        locale={defaultLocale}
        field={field}
        onCommand={props.onCommand}
      />
      <BoundsRows
        document={document}
        field={field}
        locale={props.locale}
        onChange={props.onChange}
        onCommand={props.onCommand}
      />
      {field.primitive === 'money' ? (
        <>
          <TextRow
            label={copy.rail.currency}
            value={field.currency ?? ''}
            onCommit={(currency) =>
              props.onChange({
                kind: 'money',
                fieldId: field.fieldId,
                currency: currency.trim().toUpperCase(),
                scale: field.scale ?? 2,
              })
            }
          />
          <NumberRow
            label={copy.rail.decimalPlaces}
            min={0}
            max={6}
            value={field.scale}
            onCommit={(scale) =>
              props.onChange({
                kind: 'money',
                fieldId: field.fieldId,
                currency: field.currency ?? 'AUD',
                scale,
              })
            }
          />
        </>
      ) : null}
      {field.annotations?.['deprecated'] === true ? (
        <div data-field-deprecated="true">
          <Chip>{copy.rail.retiredBadge}</Chip>
        </div>
      ) : (
        <Button
          variant="ghost"
          leadingIcon={Archive}
          data-retire-field={field.fieldId}
          onClick={() => {
            const result = props.onCommand({ kind: 'deprecateField', fieldId: field.fieldId });
            if (result.accepted) props.onFocusHeading();
          }}
        >
          {copy.rail.retireQuestion(fieldLabel(document, field, defaultLocale))}
        </Button>
      )}
    </div>
  );
}

/** The Translations pane: the label in every declared language. */
function TranslationsPane(props: {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly field: AuthoringField;
  readonly onChange: (change: InspectorChange) => void;
}): ReactElement {
  const copy = useStudioCopy();
  const { document, field } = props;
  const locales = documentLocales(document);
  const labelKey = field.labelKey;
  const missing = locales.filter(
    (locale) => labelKey !== undefined && exactText(document, labelKey, locale) === '',
  );
  return (
    <div className="studio-rail__pane">
      {missing.length === 0 ? null : (
        <InlineNote tone="warn" title={copy.rail.missingTextTitle}>
          {copy.rail.missingLabel(missing.map((locale) => locale.toUpperCase()).join(', '))}
        </InlineNote>
      )}
      {labelKey === undefined ? (
        <InlineNote tone="info">{copy.rail.noLabelKey}</InlineNote>
      ) : (
        locales.map((locale) => (
          <TextRow
            key={locale}
            label={copy.rail.labelIn(locale)}
            value={exactText(document, labelKey, locale)}
            onCommit={(text) =>
              props.onChange({
                kind: 'text',
                fieldId: field.fieldId,
                member: 'label',
                locale,
                text,
                messageKey: labelKey,
              })
            }
          />
        ))
      )}
    </div>
  );
}

/** The Checks pane: checks naming this question or judging the whole form, with a door to the full editor. */
function ChecksPane(props: {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly field: AuthoringField;
  readonly onCommand: CommandHandler;
  readonly onOpenChecks: () => void;
}): ReactElement {
  const copy = useStudioCopy();
  const rules = (props.document.rules ?? []).filter(
    (rule) =>
      rule.fieldId === props.field.fieldId ||
      (rule.fieldIds ?? []).includes(props.field.fieldId) ||
      (rule.kind === 'validate' && rule.scope === 'record' && rule.fieldId === undefined),
  );
  const defaultLocale = props.document.defaultLocale ?? documentLocales(props.document)[0] ?? 'en';
  return (
    <div className="studio-rail__pane">
      {rules.length === 0 ? (
        <InlineNote tone="info">{copy.rail.noChecks}</InlineNote>
      ) : (
        <ul className="studio-rail__rules">
          {/* `data-check` is the publish checklist's hook, so a check in this pane states its own. */}
          {rules.map((rule) => {
            // A check is the sentence a person reads when it fails, so that sentence names the
            // row. The rule's kind is the engine's word for it and never reaches the author.
            const sentence =
              messageText(props.document, rule.messageKey, props.locale) ||
              copy.rail.checkNoMessage;
            return (
              <li key={rule.ruleId} className="studio-rail__rule" data-rail-check={rule.ruleId}>
                <div className="studio-rail__rule-head">
                  <span className="studio-rail__rule-text">{sentence}</span>
                  <IconButton
                    label={copy.rail.removeCheck(sentence)}
                    icon={Trash2}
                    variant="ghost"
                    onClick={() => props.onCommand({ kind: 'removeRule', ruleId: rule.ruleId })}
                  />
                </div>
                {/* Only a check that states a verdict can offer a way past it. The condition, the
                    scope and the wording belong to the Checks tab; what an author edits here is
                    what the person filling the form may accept instead. */}
                {rule.kind === 'validate' ? (
                  <details className="studio-rail__alternatives">
                    <summary>{copy.suggestions.region}</summary>
                    <SuggestionEditor
                      document={props.document}
                      locale={defaultLocale}
                      owner={`rule.${rule.ruleId}`}
                      itemFieldId={rule.scope === 'item' ? rule.fieldId : undefined}
                      suggestions={suggestionSpecsOf(
                        props.document,
                        rule.suggests ?? [],
                        defaultLocale,
                      )}
                      onCommit={(suggests, announcement) =>
                        dispatchAll(
                          ruleSuggestsCommands(rule.ruleId, suggests).commands,
                          props.onCommand,
                          announcement,
                        )
                      }
                    />
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <Button variant="ghost" onClick={props.onOpenChecks}>
        {copy.rail.openChecksTab}
      </Button>
    </div>
  );
}

/** The rail for one question. */
function QuestionRail(props: {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly field: AuthoringField;
  readonly onChange: (change: InspectorChange) => void;
  readonly onCommand: CommandHandler;
  readonly onOpenChecks: () => void;
  readonly onFocusHeading: () => void;
}): ReactElement {
  const copy = useStudioCopy();
  const { document, locale, field } = props;
  return (
    <>
      <Tabs
        label={copy.rail.questionDetails}
        defaultValue="field"
        items={[
          {
            value: 'field',
            label: copy.rail.tabField,
            // The pane is keyed by the question it edits: a pending, uncommitted value is that
            // question's, and selecting another one must not carry it across (the row state is
            // the edit in progress, not a copy of the label).
            content: (
              <FieldPane
                key={field.fieldId}
                document={document}
                locale={locale}
                field={field}
                onChange={props.onChange}
                onCommand={props.onCommand}
                onFocusHeading={props.onFocusHeading}
              />
            ),
          },
          {
            value: 'translations',
            label: copy.section.translations,
            content: (
              <TranslationsPane
                key={field.fieldId}
                document={document}
                locale={locale}
                field={field}
                onChange={props.onChange}
              />
            ),
          },
          {
            value: 'checks',
            label: copy.section.rules,
            content: (
              <ChecksPane
                key={field.fieldId}
                document={document}
                locale={locale}
                field={field}
                onCommand={props.onCommand}
                onOpenChecks={props.onOpenChecks}
              />
            ),
          },
        ]}
      />
    </>
  );
}

/** The rail for one selected layout container or layout leaf (`heading`, `callout`, `divider`). */
function ContainerRail(props: {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly node: IndexedLayoutNode;
  readonly onCommand: CommandHandler;
}): ReactElement {
  const copy = useStudioCopy();
  const { document, locale, node } = props;
  const label = containerLabel(document, node, locale, copy.editor.canvas);
  const textKey = node.titleKey ?? node.textKey;
  const name = textKey === undefined ? undefined : messageText(document, textKey, locale);
  // Only a group states a column count the store's command can change; a section and a step
  // are laid out by their own grammar and are not edited here.
  const columns = node.kind === 'group';
  return (
    <div className="studio-rail__pane">
      <p className="studio-rail__type">{containerTypeLabel(node, copy.editor.canvas)}</p>
      {textKey === undefined ? null : (
        <TextRow
          label={copy.rail.name}
          value={name ?? ''}
          onCommit={(text) => {
            const command = setContainerTitle(node, text, locale);
            if (command !== undefined) props.onCommand(command);
          }}
        />
      )}
      {columns ? (
        <NumberRow
          label={copy.rail.columns}
          min={1}
          max={4}
          value={node.columns}
          onCommit={(value) => props.onCommand(setContainerColumns(node, value))}
        />
      ) : null}
      {isContainerKind(node.kind) ? (
        <p className="studio-rail__hint">{copy.rail.itemsInside(node.children.length)}</p>
      ) : null}
      <Dialog
        trigger={
          <Button variant="danger" leadingIcon={Trash2}>
            {copy.rail.removeContainer(label)}
          </Button>
        }
        title={copy.rail.removeContainerTitle(label)}
        description={copy.rail.removeContainerDescription}
        confirmLabel={copy.rail.removeConfirm}
        tone="danger"
        onConfirm={() => props.onCommand(removeContainer(node))}
      >
        <p>{copy.rail.removeContainerBody}</p>
      </Dialog>
    </div>
  );
}

export interface RailProps {
  readonly document: AuthoringDocument;
  readonly locale: string;
  readonly selection: EditorSelection;
  readonly onSelect: (selection: EditorSelection | undefined) => void;
  readonly onChange: (change: InspectorChange) => void;
  readonly onCommand: CommandHandler;
  readonly onOpenChecks: () => void;
}

/** The rail column, mounted only while something is selected. */
export function Rail(props: RailProps): ReactElement | null {
  const copy = useStudioCopy();
  const field =
    props.selection.kind === 'field'
      ? fieldById(props.document, props.selection.fieldId)
      : undefined;
  const node =
    props.selection.kind === 'container'
      ? layoutIndex(props.document).nodeAt(props.selection.path)
      : undefined;
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // The open rail takes focus, so a keyboard author lands on the details the row opened. The key
  // is the selected row's identity rather than its render, so moving focus follows selection.
  const openKey =
    field !== undefined
      ? `field:${field.fieldId}`
      : node !== undefined
        ? `container:${pathKey(node.path)}`
        : 'missing';
  useEffect(() => {
    if (openKey === 'missing') return;
    headingRef.current?.focus({ preventScroll: true });
  }, [openKey]);
  if (props.selection.kind === 'field' && field === undefined) return null;
  if (props.selection.kind === 'container' && node === undefined) return null;
  const label =
    field !== undefined
      ? fieldLabel(props.document, field, props.locale)
      : node !== undefined
        ? containerLabel(props.document, node, props.locale, copy.editor.canvas)
        : '';
  // Closing returns focus to the canvas row that opened the rail, following the same pattern as
  // the workspace jump: the row's label is natively focusable, so no temporary tab stop is set.
  const closeToRow = (): void => {
    const selector =
      field !== undefined
        ? `[data-question-row="${field.fieldId}"] .studio-row__label`
        : node !== undefined
          ? `[data-path="${pathKey(node.path)}"] .studio-row__label`
          : undefined;
    if (selector !== undefined) {
      const row = globalThis.document.querySelector<HTMLElement>(selector);
      if (row !== null) row.focus();
    }
    props.onSelect(undefined);
  };
  return (
    <aside
      className="studio-rail"
      data-region="rail"
      aria-label={field !== undefined ? copy.rail.selectedQuestion : copy.rail.selectedContainer}
    >
      <div className="studio-rail__scroll" data-scroll-container>
        <header className="studio-rail__head">
          <h2 ref={headingRef} tabIndex={-1} className="studio-rail__title" title={label}>
            {label}
          </h2>
          <IconButton
            label={copy.rail.closeDetails}
            icon={X}
            variant="ghost"
            onClick={closeToRow}
          />
        </header>
        {field !== undefined ? (
          <QuestionRail
            document={props.document}
            locale={props.locale}
            field={field}
            onChange={props.onChange}
            onCommand={props.onCommand}
            onOpenChecks={props.onOpenChecks}
            onFocusHeading={() => headingRef.current?.focus({ preventScroll: true })}
          />
        ) : node !== undefined ? (
          <ContainerRail
            key={node.path.join('.')}
            document={props.document}
            locale={props.locale}
            node={node}
            onCommand={props.onCommand}
          />
        ) : (
          <InlineNote tone="error" title={copy.rail.notHereTitle}>
            {copy.rail.notHereBody}
          </InlineNote>
        )}
      </div>
    </aside>
  );
}
