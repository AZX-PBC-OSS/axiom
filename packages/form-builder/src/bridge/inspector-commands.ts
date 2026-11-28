import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringOption,
  FieldDeclarationSpec,
} from '@azx-pbc/axiom-builder';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type { InspectorChange, PaletteValidationDraft } from '../inspector.js';
import type { ExpressionProblem, ValidationDraft, ValidationOperator } from '../rules/types.js';
import { validationExpression } from '../rules/validation.js';
import { freshRuleId, ruleContextOf } from './rule-context.js';

/**
 * Pure, stateless mapping from `InspectorChange` intents to `@azx-pbc/axiom-builder` commands.
 *
 * The inspector vocabulary keeps no store: every edit reports an `InspectorChange`, and this
 * bridge turns it into an ordered list of `AuthoringCommand` values (or an explanatory `note`
 * when the intent cannot map to a command). Hosts targeting non-English authoring UIs pass
 * `options.generatedText` and `options.notes` so no English sentence leaks into documents or UI.
 */

/** One mapping outcome: the commands to dispatch, or the sentence saying why there are none. */
export interface InspectorOutcome {
  readonly commands: readonly AuthoringCommand[];
  /** A sentence the host announces when the edit has no command behind it. */
  readonly note?: string;
}

/** Default catalogue sentences minted for newly declared field constraints. */
export interface GeneratedDeclarationMessages {
  readonly required: string;
  readonly minLength: string;
  readonly maxLength: string;
  readonly minimum: string;
  readonly maximum: string;
}

/** Overridable host notes returned when an inspector change maps to no command. */
export interface InspectorCommandNotes {
  readonly missingField: string;
  readonly missingChoice: string;
  readonly choiceAtBoundary: string;
  readonly choiceRemovalRefused: string;
  readonly choiceLabelKeyMissing: string;
  readonly choicesUnchanged: string;
  readonly unsupportedBound: string;
  readonly columnsReadOnly: string;
  readonly missingValidationMessage: string;
  readonly validationProblem: (problem: ExpressionProblem) => string;
}

/** Optional localisation overrides for `commandsForInspectorChange`. */
export interface InspectorCommandOptions {
  /** Default sentences minted for newly declared `required`, length, or value bounds. */
  readonly generatedText?: Partial<GeneratedDeclarationMessages> | undefined;
  /** Sentences returned in `outcome.note` when a change produces no commands. */
  readonly notes?: Partial<InspectorCommandNotes> | undefined;
}

const DEFAULT_GENERATED_TEXT: GeneratedDeclarationMessages = {
  required: 'This field is required.',
  minLength: 'This value is too short.',
  maxLength: 'This value is too long.',
  minimum: 'This value is too small.',
  maximum: 'This value is too large.',
};

/** The default sentence an author reads when a validation draft cannot become a check. */
function defaultValidationProblem(problem: ExpressionProblem): string {
  switch (problem.code) {
    case 'missing-field':
      return 'That question is no longer in the form.';
    case 'missing-table':
      return 'That table is not in this form.';
    case 'missing-operand':
      return 'Give the check a value to compare against.';
    case 'empty-list':
      return 'Give at least one value.';
    case 'invalid-literal':
      return 'That value is not the kind of answer this question takes.';
    case 'unsupported-primitive':
      return 'This kind of question cannot take that comparison.';
    case 'unprintable':
      return 'This comparison cannot be written for that question.';
    default:
      return assertNever(problem);
  }
}

const DEFAULT_NOTES: InspectorCommandNotes = {
  missingField: 'That question is no longer in the form.',
  missingChoice: 'That choice is no longer in this list.',
  choiceAtBoundary: 'That choice is already at the end of the list.',
  choiceRemovalRefused:
    'A choice a record may already hold cannot be removed here. Retire it instead.',
  choiceLabelKeyMissing: 'This choice has no label key to write, so it cannot be renamed here.',
  choicesUnchanged: 'Nothing in this list changed.',
  unsupportedBound: 'This question cannot use that limit.',
  columnsReadOnly: 'You set a table’s columns when you add it. Add a new table to change them.',
  missingValidationMessage: 'Write the message a respondent sees.',
  validationProblem: defaultValidationProblem,
};

/** The message key a generated declaration message is minted under. */
function generatedKey(fieldId: string, member: keyof GeneratedDeclarationMessages): string {
  // A message key is a dotted lower-case identifier; `minLength` as a member is camelCase,
  // so the key states its lower-case slug rather than the member's spelling.
  return `${fieldId}.${member.toLowerCase()}`;
}

/** The document's fallback locale when the requested locale has no entry. */
function fallbackLocaleOf(document: AuthoringDocument): string | undefined {
  return document.defaultLocale ?? document.locales?.[0];
}

/** One catalogue entry looked up as an own property so prototype names never resolve. */
function messageEntryOf(
  document: AuthoringDocument,
  key: string,
): Readonly<Record<string, string>> | undefined {
  return Object.hasOwn(document.messages, key) ? document.messages[key] : undefined;
}

/** One locale text looked up as an own property of a catalogue entry. */
function localeTextOf(
  entry: Readonly<Record<string, string>> | undefined,
  locale: string | undefined,
): string | undefined {
  if (entry === undefined || locale === undefined) return undefined;
  return Object.hasOwn(entry, locale) ? entry[locale] : undefined;
}

/** Whether `document.messages` already holds an own entry for `key` in `locale`. */
function hasMessageInLocale(document: AuthoringDocument, key: string, locale: string): boolean {
  return localeTextOf(messageEntryOf(document, key), locale) !== undefined;
}

/** The command that writes one generated message under `messageKey`. */
function setGeneratedMessage(
  messageKey: string,
  member: keyof GeneratedDeclarationMessages,
  locale: string,
  generatedText: GeneratedDeclarationMessages,
): AuthoringCommand {
  return {
    kind: 'setMessageText',
    messageKey,
    locale,
    text: generatedText[member],
  };
}

/** The ASCII slug an option code becomes, matching `@azx-pbc/axiom-builder`'s `optionMessageKey`. */
function optionCodeSegment(code: string | number): string {
  const slug = String(code)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '');
  if (slug === '') return 'value';
  return /^[a-z]/u.test(slug) ? slug : `code_${slug}`;
}

/** The message key `addOption` mints for `code` on the field at `fieldTrail`. */
function optionMessageKey(fieldTrail: readonly string[], code: string | number): string {
  return ['option', ...fieldTrail, optionCodeSegment(code)].join('.');
}

/** Every declared field, at any depth, with its ancestor trail for minted message keys. */
function findFieldWithTrail(
  fields: readonly AuthoringField[],
  fieldId: string,
  prefix: readonly string[] = [],
): { readonly field: AuthoringField; readonly trail: readonly string[] } | undefined {
  for (const field of fields) {
    const trail = [...prefix, field.fieldId];
    if (field.fieldId === fieldId) return { field, trail };
    const nested =
      field.fields === undefined ? undefined : findFieldWithTrail(field.fields, fieldId, trail);
    if (nested !== undefined) return nested;
  }
  return undefined;
}

/** Every declared field, at any depth. */
function findField(fields: readonly AuthoringField[], fieldId: string): AuthoringField | undefined {
  return findFieldWithTrail(fields, fieldId)?.field;
}

/** The rule editor's draft for one inspector validation. */
function validationDraftOf(draft: PaletteValidationDraft): ValidationDraft {
  const fieldId = draft.fieldId;
  const operator: ValidationOperator = draft.operator;
  switch (operator) {
    case 'is_empty':
    case 'is_not_empty':
      return { fieldId, operator };
    case 'equals':
    case 'not_equals':
    case 'greater_than':
    case 'less_than':
    case 'greater_or_equal':
    case 'less_or_equal':
    case 'contains':
    case 'starts_with':
    case 'ends_with':
      return { fieldId, operator, operand: { kind: 'value', text: draft.value } };
    case 'one_of':
    case 'not_one_of':
      return {
        fieldId,
        operator,
        operand: {
          kind: 'list',
          items: draft.values
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line !== ''),
        },
      };
    case 'between':
      return {
        fieldId,
        operator,
        lower: { kind: 'value', text: draft.value },
        upper: { kind: 'value', text: draft.secondValue },
      };
    case 'matches_pattern':
      return { fieldId, operator, pattern: draft.pattern };
    default:
      return assertNever(operator);
  }
}

/** The message key a rule's own sentence is filed under, as the store mints it. */
function ruleTextKey(ruleId: string): string {
  return `rule.${ruleId}`;
}

/** The commands one inspector validation becomes: the rule, then its translations. */
function validationCommands(
  document: AuthoringDocument,
  draft: PaletteValidationDraft,
  locale: string,
  notes: InspectorCommandNotes,
): InspectorOutcome {
  const build = validationExpression(validationDraftOf(draft), ruleContextOf(document, locale));
  if (!build.ok) return { commands: [], note: notes.validationProblem(build.problem) };
  const defaultLocale = document.defaultLocale ?? document.locales?.[0] ?? locale;
  const text = (localeTextOf(draft.messageByLocale, defaultLocale) ?? '').trim();
  if (text === '') return { commands: [], note: notes.missingValidationMessage };
  const ruleId = freshRuleId(document, 'r_validation');
  const translations: AuthoringCommand[] = [];
  for (const [entryLocale, entryText] of Object.entries(draft.messageByLocale)) {
    const trimmed = entryText.trim();
    if (entryLocale === defaultLocale || trimmed === '') continue;
    translations.push({
      kind: 'setMessageText',
      messageKey: ruleTextKey(ruleId),
      locale: entryLocale,
      text: trimmed,
    });
  }
  return {
    commands: [
      {
        kind: 'addRule',
        rule: {
          ruleId,
          kind: 'validate',
          scope: 'field',
          fieldId: draft.fieldId,
          severity: draft.severity,
          expression: { mode: 'advanced', source: build.source },
          message: text,
        },
      },
      // The rule lands first: it names the key the translations are filed under, and the store
      // refuses a text whose key nothing declares yet.
      ...translations,
    ],
  };
}

/** The bounds a number, string or array declares, as `setFieldDeclaration` states them. */
function boundCommands(
  document: AuthoringDocument,
  change: Extract<InspectorChange, { readonly kind: 'bounds' }>,
  locale: string,
  generatedText: GeneratedDeclarationMessages,
  notes: InspectorCommandNotes,
): InspectorOutcome {
  const { fieldId, bounds } = change;
  const field = findField(document.fields, fieldId);
  const minLengthKey = field?.minLengthMessageKey || generatedKey(fieldId, 'minLength');
  const maxLengthKey = field?.maxLengthMessageKey || generatedKey(fieldId, 'maxLength');
  const minimumKey = field?.minimumMessageKey || generatedKey(fieldId, 'minimum');
  const maximumKey = field?.maximumMessageKey || generatedKey(fieldId, 'maximum');
  // `FieldDeclarationSpec` names a key for the string and value bounds, not for the two entry
  // counts: `minItems`/`maxItems` compile to a rule whose message the compiler supplies.
  const declaration: FieldDeclarationSpec = {
    ...(bounds.minLength === undefined
      ? {}
      : {
          minLength: bounds.minLength,
          minLengthMessageKey: minLengthKey,
        }),
    ...(bounds.maxLength === undefined
      ? {}
      : {
          maxLength: bounds.maxLength,
          maxLengthMessageKey: maxLengthKey,
        }),
    ...(bounds.minItems === undefined ? {} : { minItems: bounds.minItems }),
    ...(bounds.maxItems === undefined ? {} : { maxItems: bounds.maxItems }),
    ...(bounds.minimum === undefined
      ? {}
      : {
          minimum: bounds.minimum,
          minimumMessageKey: minimumKey,
        }),
    ...(bounds.maximum === undefined
      ? {}
      : {
          maximum: bounds.maximum,
          maximumMessageKey: maximumKey,
        }),
  };

  const messages: AuthoringCommand[] = [];
  if (bounds.minLength !== undefined && !hasMessageInLocale(document, minLengthKey, locale)) {
    messages.push(setGeneratedMessage(minLengthKey, 'minLength', locale, generatedText));
  }
  if (bounds.maxLength !== undefined && !hasMessageInLocale(document, maxLengthKey, locale)) {
    messages.push(setGeneratedMessage(maxLengthKey, 'maxLength', locale, generatedText));
  }
  if (bounds.minimum !== undefined && !hasMessageInLocale(document, minimumKey, locale)) {
    messages.push(setGeneratedMessage(minimumKey, 'minimum', locale, generatedText));
  }
  if (bounds.maximum !== undefined && !hasMessageInLocale(document, maximumKey, locale)) {
    messages.push(setGeneratedMessage(maximumKey, 'maximum', locale, generatedText));
  }

  const applied =
    bounds.minLength !== undefined ||
    bounds.maxLength !== undefined ||
    bounds.minItems !== undefined ||
    bounds.maxItems !== undefined ||
    bounds.minimum !== undefined ||
    bounds.maximum !== undefined;

  if (!applied) {
    return { commands: [], note: notes.unsupportedBound };
  }
  // The declaration names the message key, so it must land before the text filed under that key:
  // the store refuses a text whose key no declaration, rule or layout node names yet.
  return {
    commands: [{ kind: 'setFieldDeclaration', fieldId, declaration }, ...messages],
  };
}

/**
 * Maps one `InspectorChange` into the ordered `AuthoringCommand` list that applies it.
 *
 * `document` is read for edits relative to what the field already declares (options, moves, money
 * control, and validation rule id allocation); `locale` is the language generated declaration
 * messages and option label edits are written in. Supply `options.generatedText` and
 * `options.notes` to localise generated messages and explanatory refusal notes.
 */
export function commandsForInspectorChange(
  document: AuthoringDocument,
  change: InspectorChange,
  locale: string,
  options?: InspectorCommandOptions,
): InspectorOutcome {
  const generatedText: GeneratedDeclarationMessages = {
    ...DEFAULT_GENERATED_TEXT,
    ...options?.generatedText,
  };
  const notes: InspectorCommandNotes = {
    ...DEFAULT_NOTES,
    ...options?.notes,
  };

  switch (change.kind) {
    case 'text': {
      const field = findField(document.fields, change.fieldId);
      const commands: AuthoringCommand[] = [];
      if (field !== undefined) {
        if (change.member === 'help' && field.descriptionKey !== change.messageKey) {
          commands.push({
            kind: 'editField',
            fieldId: change.fieldId,
            field: { descriptionKey: change.messageKey },
          });
        } else if (change.member === 'placeholder' && field.placeholderKey !== change.messageKey) {
          commands.push({
            kind: 'editField',
            fieldId: change.fieldId,
            field: { placeholderKey: change.messageKey },
          });
        }
      }
      commands.push({
        kind: 'setMessageText',
        messageKey: change.messageKey,
        locale: change.locale,
        text: change.text,
      });
      return { commands };
    }
    case 'translations': {
      const field = findField(document.fields, change.fieldId);
      const commands: AuthoringCommand[] = [];
      let descriptionKey = field?.descriptionKey;
      let placeholderKey = field?.placeholderKey;
      if (field !== undefined) {
        const initialEdit: { descriptionKey?: string; placeholderKey?: string } = {};
        for (const entry of change.entries) {
          if (
            entry.member === 'help' &&
            descriptionKey !== entry.messageKey &&
            initialEdit.descriptionKey === undefined
          ) {
            initialEdit.descriptionKey = entry.messageKey;
            descriptionKey = entry.messageKey;
          } else if (
            entry.member === 'placeholder' &&
            placeholderKey !== entry.messageKey &&
            initialEdit.placeholderKey === undefined
          ) {
            initialEdit.placeholderKey = entry.messageKey;
            placeholderKey = entry.messageKey;
          }
        }
        if (initialEdit.descriptionKey !== undefined || initialEdit.placeholderKey !== undefined) {
          commands.push({
            kind: 'editField',
            fieldId: change.fieldId,
            field: initialEdit,
          });
        }
      }
      for (const entry of change.entries) {
        if (field !== undefined) {
          if (entry.member === 'help' && descriptionKey !== entry.messageKey) {
            descriptionKey = entry.messageKey;
            commands.push({
              kind: 'editField',
              fieldId: change.fieldId,
              field: { descriptionKey },
            });
          } else if (entry.member === 'placeholder' && placeholderKey !== entry.messageKey) {
            placeholderKey = entry.messageKey;
            commands.push({
              kind: 'editField',
              fieldId: change.fieldId,
              field: { placeholderKey },
            });
          }
        }
        commands.push({
          kind: 'setMessageText',
          messageKey: entry.messageKey,
          locale: entry.locale,
          text: entry.text,
        });
      }
      return { commands };
    }
    case 'message':
      return {
        commands: [
          {
            kind: 'setMessageText',
            messageKey: change.messageKey,
            locale: change.locale,
            text: change.text,
          },
        ],
      };
    case 'required': {
      if (!change.required) {
        return {
          commands: [
            {
              kind: 'setFieldDeclaration',
              fieldId: change.fieldId,
              declaration: { required: null, requiredMessageKey: null },
            },
          ],
        };
      }
      const field = findField(document.fields, change.fieldId);
      const key =
        change.messageKey || field?.requiredMessageKey || generatedKey(change.fieldId, 'required');
      const commands: AuthoringCommand[] = [
        {
          kind: 'setFieldDeclaration',
          fieldId: change.fieldId,
          declaration: { required: true, requiredMessageKey: key },
        },
      ];
      if (!hasMessageInLocale(document, key, locale)) {
        commands.push(setGeneratedMessage(key, 'required', locale, generatedText));
      }
      return { commands };
    }
    case 'options': {
      const found = findFieldWithTrail(document.fields, change.fieldId);
      if (found === undefined) {
        return { commands: [], note: notes.missingField };
      }
      const { field, trail } = found;
      const defaultLocale = fallbackLocaleOf(document);
      const declared = new Map<string, AuthoringOption>();
      for (const option of field.options ?? []) {
        declared.set(String(option.code), option);
      }
      const next = new Set(change.options.map((option) => String(option.code)));
      const retired = [...declared.keys()].filter((code) => !next.has(code));
      if (retired.length > 0) {
        return { commands: [], note: notes.choiceRemovalRefused };
      }
      const commands: AuthoringCommand[] = [];
      for (const option of change.options) {
        const existing = declared.get(String(option.code));
        if (existing === undefined) {
          commands.push({
            kind: 'addOption',
            fieldId: change.fieldId,
            code: option.code,
            label: option.label,
          });
          if (defaultLocale !== undefined && locale !== defaultLocale) {
            commands.push({
              kind: 'setMessageText',
              messageKey: optionMessageKey(trail, option.code),
              locale,
              text: option.label,
            });
          }
          continue;
        }
        // A code is the option's identity; its label is a catalogue entry. The label is written in
        // `locale` and compared with the same fallback the row displayed: a locale with no text yet
        // shows the default language's label, so leaving that line alone writes nothing.
        const entry =
          existing.labelKey === undefined ? undefined : messageEntryOf(document, existing.labelKey);
        const current = localeTextOf(entry, locale) ?? localeTextOf(entry, defaultLocale) ?? '';
        if (option.label !== current) {
          if (existing.labelKey === undefined) {
            return { commands: [], note: notes.choiceLabelKeyMissing };
          }
          commands.push({
            kind: 'setMessageText',
            messageKey: existing.labelKey,
            locale,
            text: option.label,
          });
        }
      }
      if (commands.length === 0) {
        return { commands: [], note: notes.choicesUnchanged };
      }
      return { commands };
    }
    case 'optionMove': {
      const field = findField(document.fields, change.fieldId);
      if (field === undefined) {
        return { commands: [], note: notes.missingField };
      }
      const optionsList = field.options ?? [];
      const from = optionsList.findIndex((option) => String(option.code) === String(change.code));
      if (from === -1) {
        return { commands: [], note: notes.missingChoice };
      }
      const target = change.direction === 'up' ? from - 1 : from + 1;
      if (target < 0 || target >= optionsList.length) {
        return { commands: [], note: notes.choiceAtBoundary };
      }
      return {
        commands: [
          {
            kind: 'moveOption',
            fieldId: change.fieldId,
            code: change.code,
            index: target,
          },
        ],
      };
    }
    case 'covers':
      return {
        commands: [{ kind: 'setSignatureCovers', fieldId: change.fieldId, covers: change.covers }],
      };
    case 'money': {
      const field = findField(document.fields, change.fieldId);
      if (field === undefined) return { commands: [], note: notes.missingField };
      return {
        commands: [
          {
            kind: 'setFieldPrimitive',
            fieldId: change.fieldId,
            field: {
              primitive: 'money',
              control: field.control ?? 'money',
              currency: change.currency,
              scale: change.scale,
            },
          },
        ],
      };
    }
    case 'primitive':
      return {
        commands: [{ kind: 'setFieldPrimitive', fieldId: change.fieldId, field: change.primitive }],
      };
    case 'locales':
      return {
        commands: [
          {
            kind: 'setLocales',
            locales: change.locales,
            defaultLocale: change.defaultLocale,
          },
        ],
      };
    case 'bounds':
      return boundCommands(document, change, locale, generatedText, notes);
    case 'columns':
      return { commands: [], note: notes.columnsReadOnly };
    case 'validation':
      return validationCommands(document, change.draft, locale, notes);
    default:
      return assertNever(change);
  }
}
