import type {
  AuthoringCommand,
  AuthoringDocument,
  AuthoringField,
  AuthoringOption,
  FieldDeclarationSpec,
} from '@azx-pbc/axiom-builder';
import {
  authoredField,
  documentTextLocale,
  optionMessageKey,
  ruleMessageKey,
} from '@azx-pbc/axiom-builder';
import { VALUE_BOUND_KIND_BY_PRIMITIVE } from '@azx-pbc/axiom-compiler';
import type { ValueBoundKind } from '@azx-pbc/axiom-compiler';
import {
  INSTANT_PATTERN,
  INTEGER_TEXT_PATTERN,
  PLAIN_DATE_PATTERN,
  TIME_PATTERN,
  assertNever,
  tryDecimalString,
} from '@azx-pbc/axiom-runtime';
import type { InspectorChange, PaletteValidationDraft } from '../inspector.js';
import { mergeDefined } from '../merge-defined.js';
import type { DefinedPartial } from '../merge-defined.js';
import type { ExpressionProblem, ValidationDraft, ValidationOperator } from '../rules/types.js';
import { validationExpression } from '../rules/validation.js';
import { catalogueEntry, textInLocale } from './catalogue.js';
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
  readonly generatedText?: DefinedPartial<GeneratedDeclarationMessages> | undefined;
  /** Sentences returned in `outcome.note` when a change produces no commands. */
  readonly notes?: DefinedPartial<InspectorCommandNotes> | undefined;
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

/** Whether `document.messages` already holds an own entry for `key` in `locale`. */
function hasMessageInLocale(document: AuthoringDocument, key: string, locale: string): boolean {
  return textInLocale(catalogueEntry(document, key), locale) !== undefined;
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

type ValueBoundResolution =
  | { readonly ok: true; readonly value: number | string }
  | { readonly ok: false };

/**
 * Validates and normalises one `minimum` or `maximum` bound against the compiler-owned
 * `VALUE_BOUND_KIND_BY_PRIMITIVE` registry, refusing spellings the field's primitive cannot hold.
 */
function resolveValueBound(
  field: AuthoringField | undefined,
  raw: number | string,
): ValueBoundResolution {
  if (field === undefined) return { ok: true, value: raw };
  const kind: ValueBoundKind = VALUE_BOUND_KIND_BY_PRIMITIVE[field.primitive];
  switch (kind) {
    case 'none':
      return { ok: false };
    case 'integer': {
      if (typeof raw === 'number') {
        if (!Number.isSafeInteger(raw)) return { ok: false };
        return { ok: true, value: raw === 0 ? 0 : raw };
      }
      const trimmed = raw.trim();
      if (!INTEGER_TEXT_PATTERN.test(trimmed)) return { ok: false };
      const parsed = Number(trimmed);
      if (!Number.isSafeInteger(parsed)) return { ok: false };
      return { ok: true, value: parsed === 0 ? 0 : parsed };
    }
    case 'decimal': {
      if (typeof raw === 'number') {
        if (!Number.isFinite(raw)) return { ok: false };
        if (Number.isSafeInteger(raw)) return { ok: true, value: raw === 0 ? 0 : raw };
        // Restricted JSON rejects non-integer numbers; convert a finite JS float into canonical
        // decimal text when it stays within the decimal budget.
        const text = tryDecimalString(String(raw));
        return text === undefined ? { ok: false } : { ok: true, value: text };
      }
      const canonical = tryDecimalString(raw.trim());
      return canonical === undefined ? { ok: false } : { ok: true, value: canonical };
    }
    case 'date': {
      if (typeof raw !== 'string') return { ok: false };
      const trimmed = raw.trim();
      return PLAIN_DATE_PATTERN.test(trimmed) ? { ok: true, value: trimmed } : { ok: false };
    }
    case 'instant': {
      if (typeof raw !== 'string') return { ok: false };
      const trimmed = raw.trim();
      return INSTANT_PATTERN.test(trimmed) ? { ok: true, value: trimmed } : { ok: false };
    }
    case 'time': {
      if (typeof raw !== 'string') return { ok: false };
      const trimmed = raw.trim();
      // Canonical local time omits `:00` seconds (`HH:MM` when seconds are zero, `HH:MM:SS` otherwise).
      return TIME_PATTERN.test(trimmed) && (trimmed.length === 5 || !trimmed.endsWith(':00'))
        ? { ok: true, value: trimmed }
        : { ok: false };
    }
    default:
      return assertNever(kind);
  }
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

/** The commands one inspector validation becomes: the rule, then its translations. */
function validationCommands(
  document: AuthoringDocument,
  draft: PaletteValidationDraft,
  locale: string,
  notes: InspectorCommandNotes,
): InspectorOutcome {
  const build = validationExpression(validationDraftOf(draft), ruleContextOf(document, locale));
  if (!build.ok) return { commands: [], note: notes.validationProblem(build.problem) };
  const defaultLocale = documentTextLocale(document) ?? locale;
  const text = (textInLocale(draft.messageByLocale, defaultLocale) ?? '').trim();
  if (text === '') return { commands: [], note: notes.missingValidationMessage };
  const ruleId = freshRuleId(document, 'r_validation');
  const translations: AuthoringCommand[] = [];
  for (const [entryLocale, entryText] of Object.entries(draft.messageByLocale)) {
    const trimmed = entryText.trim();
    if (entryLocale === defaultLocale || trimmed === '') continue;
    translations.push({
      kind: 'setMessageText',
      messageKey: ruleMessageKey(ruleId),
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
  const field = authoredField(document, fieldId)?.field;
  let resolvedMinimum: number | string | null | undefined = bounds.minimum;
  if (bounds.minimum !== undefined && bounds.minimum !== null) {
    const resolved = resolveValueBound(field, bounds.minimum);
    if (!resolved.ok) return { commands: [], note: notes.unsupportedBound };
    resolvedMinimum = resolved.value;
  }
  let resolvedMaximum: number | string | null | undefined = bounds.maximum;
  if (bounds.maximum !== undefined && bounds.maximum !== null) {
    const resolved = resolveValueBound(field, bounds.maximum);
    if (!resolved.ok) return { commands: [], note: notes.unsupportedBound };
    resolvedMaximum = resolved.value;
  }
  const minLengthKey = field?.minLengthMessageKey || generatedKey(fieldId, 'minLength');
  const maxLengthKey = field?.maxLengthMessageKey || generatedKey(fieldId, 'maxLength');
  const minimumKey = field?.minimumMessageKey || generatedKey(fieldId, 'minimum');
  const maximumKey = field?.maximumMessageKey || generatedKey(fieldId, 'maximum');
  // `FieldDeclarationSpec` names a key for the string and value bounds, not for the two entry
  // counts: `minItems`/`maxItems` compile to a rule whose message the compiler supplies.
  const declaration: FieldDeclarationSpec = {
    ...(bounds.minLength === undefined
      ? {}
      : bounds.minLength === null
        ? { minLength: null, minLengthMessageKey: null }
        : {
            minLength: bounds.minLength,
            minLengthMessageKey: minLengthKey,
          }),
    ...(bounds.maxLength === undefined
      ? {}
      : bounds.maxLength === null
        ? { maxLength: null, maxLengthMessageKey: null }
        : {
            maxLength: bounds.maxLength,
            maxLengthMessageKey: maxLengthKey,
          }),
    ...(bounds.minItems === undefined ? {} : { minItems: bounds.minItems }),
    ...(bounds.maxItems === undefined ? {} : { maxItems: bounds.maxItems }),
    ...(resolvedMinimum === undefined
      ? {}
      : resolvedMinimum === null
        ? { minimum: null, minimumMessageKey: null }
        : {
            minimum: resolvedMinimum,
            minimumMessageKey: minimumKey,
          }),
    ...(resolvedMaximum === undefined
      ? {}
      : resolvedMaximum === null
        ? { maximum: null, maximumMessageKey: null }
        : {
            maximum: resolvedMaximum,
            maximumMessageKey: maximumKey,
          }),
  };

  const messages: AuthoringCommand[] = [];
  if (
    bounds.minLength !== undefined &&
    bounds.minLength !== null &&
    !hasMessageInLocale(document, minLengthKey, locale)
  ) {
    messages.push(setGeneratedMessage(minLengthKey, 'minLength', locale, generatedText));
  }
  if (
    bounds.maxLength !== undefined &&
    bounds.maxLength !== null &&
    !hasMessageInLocale(document, maxLengthKey, locale)
  ) {
    messages.push(setGeneratedMessage(maxLengthKey, 'maxLength', locale, generatedText));
  }
  if (
    resolvedMinimum !== undefined &&
    resolvedMinimum !== null &&
    !hasMessageInLocale(document, minimumKey, locale)
  ) {
    messages.push(setGeneratedMessage(minimumKey, 'minimum', locale, generatedText));
  }
  if (
    resolvedMaximum !== undefined &&
    resolvedMaximum !== null &&
    !hasMessageInLocale(document, maximumKey, locale)
  ) {
    messages.push(setGeneratedMessage(maximumKey, 'maximum', locale, generatedText));
  }

  const applied =
    bounds.minLength !== undefined ||
    bounds.maxLength !== undefined ||
    bounds.minItems !== undefined ||
    bounds.maxItems !== undefined ||
    resolvedMinimum !== undefined ||
    resolvedMaximum !== undefined;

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
  const generatedText: GeneratedDeclarationMessages = mergeDefined(
    DEFAULT_GENERATED_TEXT,
    options?.generatedText,
  );
  const notes: InspectorCommandNotes = mergeDefined(DEFAULT_NOTES, options?.notes);

  switch (change.kind) {
    case 'text': {
      const field = authoredField(document, change.fieldId)?.field;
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
      const field = authoredField(document, change.fieldId)?.field;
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
      const field = authoredField(document, change.fieldId)?.field;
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
      const found = authoredField(document, change.fieldId);
      if (found === undefined) {
        return { commands: [], note: notes.missingField };
      }
      const { field, trail } = found;
      const defaultLocale = documentTextLocale(document);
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
          existing.labelKey === undefined ? undefined : catalogueEntry(document, existing.labelKey);
        const current = textInLocale(entry, locale) ?? textInLocale(entry, defaultLocale) ?? '';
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
      const field = authoredField(document, change.fieldId)?.field;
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
      const field = authoredField(document, change.fieldId)?.field;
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
