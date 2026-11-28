import type { AuthoringCommand } from './shapes.js';
import { COMMAND_KINDS } from './shapes.js';
import type { ParseDraft } from './readers.js';
import {
  draft,
  fail,
  narrowLocale,
  onlyMembers,
  readIdentifier,
  readInteger,
  readLocale,
  readLiteral,
  readMessageKeyValue,
  readNodePath,
  readOptionalInteger,
  readOptionCode,
  readPath,
  readRecord,
  readRowKey,
  readRuleExpression,
  readRuleNote,
  readText,
} from './readers.js';
import {
  readEditFieldSpec,
  readFieldDeclarationSpec,
  readFieldPrimitiveSpec,
  readFieldSpec,
  readMemberSpec,
  readRecordArray,
} from './field.js';
import { readEditRule, readRule, readTestCase } from './rule.js';
import { readOptionAvailability, readSuggestionList } from './suggestions.js';
import { readLayoutNodeEdit, readMoveLayoutNode, readPlaceField } from './layout.js';
import {
  readContextRootPath,
  readContextRootSpec,
  readDatasetPin,
  readDocumentTitle,
  readLocales,
  readOnHide,
  readPrimary,
  readSignatureCovers,
  readTranslations,
} from './document.js';
import { authoringRefusal } from '../refusals.js';
import type { AuthoringRefusal } from '../refusals.js';

/** The result of narrowing untrusted input into a command. */
export type CommandParse =
  | { readonly ok: true; readonly command: AuthoringCommand }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

function finish(draftIn: ParseDraft, command: AuthoringCommand | undefined): CommandParse {
  if (draftIn.refusal !== undefined) return { ok: false, refusal: draftIn.refusal };
  if (command === undefined) {
    throw new Error('a command parse produced neither a command nor a refusal');
  }
  return { ok: true, command };
}

/**
 * Narrows untrusted input into a command, or states the first reason it is not one.
 *
 * This is the store's only door: a host passes what its form state holds and the store either
 * has a total command or refuses it. Nothing downstream re-validates, so a malformed command
 * cannot reach a document.
 */
export function parseCommand(value: unknown): CommandParse {
  const draftIn = draft();
  const command = readRecord(draftIn, value, '#', 'a command');
  if (command === undefined) return finish(draftIn, undefined);
  const kind = readText(draftIn, command, 'kind', '#');
  if (kind === undefined) return finish(draftIn, undefined);
  switch (kind) {
    case 'addField': {
      onlyMembers(draftIn, command, ['kind', 'field'], '#');
      const field = readFieldSpec(draftIn, command['field'], '#.field', 0);
      return finish(draftIn, field === undefined ? undefined : { kind, field });
    }
    case 'addOption': {
      onlyMembers(draftIn, command, ['kind', 'fieldId', 'code', 'label'], '#');
      const fieldId = readIdentifier(draftIn, command, 'fieldId', '#');
      const label = readLiteral(draftIn, command, 'label', '#');
      const optionCode = readOptionCode(draftIn, command['code'], '#.code');
      if (fieldId === undefined || label === undefined || optionCode === undefined) {
        return finish(draftIn, undefined);
      }
      return finish(draftIn, { kind, fieldId, code: optionCode, label });
    }
    case 'editField': {
      onlyMembers(draftIn, command, ['kind', 'fieldId', 'field'], '#');
      const fieldId = readIdentifier(draftIn, command, 'fieldId', '#');
      const field = readEditFieldSpec(draftIn, command['field'], '#.field');
      if (fieldId === undefined || field === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, fieldId, field });
    }
    case 'setFieldDeclaration': {
      onlyMembers(draftIn, command, ['kind', 'fieldId', 'declaration'], '#');
      const fieldId = readIdentifier(draftIn, command, 'fieldId', '#');
      const declaration = readFieldDeclarationSpec(
        draftIn,
        command['declaration'],
        '#.declaration',
      );
      if (fieldId === undefined || declaration === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, fieldId, declaration });
    }
    case 'deprecateOption': {
      onlyMembers(draftIn, command, ['kind', 'fieldId', 'code'], '#');
      const fieldId = readIdentifier(draftIn, command, 'fieldId', '#');
      const code = readOptionCode(draftIn, command['code'], '#.code');
      if (fieldId === undefined || code === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, fieldId, code });
    }
    case 'setOptionAvailability': {
      onlyMembers(draftIn, command, ['kind', 'fieldId', 'code', 'availability'], '#');
      const fieldId = readIdentifier(draftIn, command, 'fieldId', '#');
      const code = readOptionCode(draftIn, command['code'], '#.code');
      // The three-state edit every spec states: absent is a refused command, `null` clears the
      // availability, and an object replaces it.
      const availability = Object.hasOwn(command, 'availability')
        ? command['availability'] === null
          ? null
          : readOptionAvailability(draftIn, command['availability'], '#.availability')
        : fail(
            draftIn,
            '#.availability',
            "`availability` states the option's condition, or `null` to clear it",
          );
      if (fieldId === undefined || code === undefined || availability === undefined) {
        return finish(draftIn, undefined);
      }
      return finish(draftIn, { kind, fieldId, code, availability });
    }
    case 'moveOption': {
      onlyMembers(draftIn, command, ['kind', 'fieldId', 'code', 'index'], '#');
      const fieldId = readIdentifier(draftIn, command, 'fieldId', '#');
      const code = readOptionCode(draftIn, command['code'], '#.code');
      const index = readOptionalInteger(draftIn, command, 'index', '#');
      if (fieldId === undefined || code === undefined || index === undefined) {
        return finish(draftIn, undefined);
      }
      if (index < 0) {
        fail(draftIn, '#.index', '`index` is a position from zero; it cannot be negative');
        return finish(draftIn, undefined);
      }
      return finish(draftIn, { kind, fieldId, code, index });
    }
    case 'addRule': {
      onlyMembers(draftIn, command, ['kind', 'rule'], '#');
      const rule = readRule(draftIn, command['rule'], '#.rule');
      return finish(draftIn, rule === undefined ? undefined : { kind, rule });
    }
    case 'addRuleTestCase': {
      onlyMembers(draftIn, command, ['kind', 'ruleId', 'testCase'], '#');
      const ruleId = readIdentifier(draftIn, command, 'ruleId', '#');
      const testCase = readTestCase(draftIn, command['testCase'], '#.testCase');
      if (ruleId === undefined || testCase === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, ruleId, testCase });
    }
    case 'setRuleExpr': {
      onlyMembers(draftIn, command, ['kind', 'ruleId', 'expression'], '#');
      const ruleId = readIdentifier(draftIn, command, 'ruleId', '#');
      const expression = readRuleExpression(draftIn, command['expression'], '#.expression');
      if (ruleId === undefined || expression === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, ruleId, expression });
    }
    case 'setRuleNote': {
      onlyMembers(draftIn, command, ['kind', 'ruleId', 'note'], '#');
      const ruleId = readIdentifier(draftIn, command, 'ruleId', '#');
      const note = readRuleNote(draftIn, command['note'], '#.note');
      if (ruleId === undefined || note === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, ruleId, note });
    }
    case 'setRuleSuggests': {
      onlyMembers(draftIn, command, ['kind', 'ruleId', 'suggests'], '#');
      const ruleId = readIdentifier(draftIn, command, 'ruleId', '#');
      const suggests = Object.hasOwn(command, 'suggests')
        ? command['suggests'] === null
          ? null
          : readSuggestionList(draftIn, command, 'suggests', '#')
        : fail(
            draftIn,
            '#.suggests',
            '`suggests` states the alternatives the rule offers, or `null` to remove the list',
          );
      if (ruleId === undefined || suggests === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, ruleId, suggests });
    }
    case 'editRule': {
      onlyMembers(draftIn, command, ['kind', 'ruleId', 'rule'], '#');
      const ruleId = readIdentifier(draftIn, command, 'ruleId', '#');
      const rule = readEditRule(draftIn, command['rule'], '#.rule');
      if (ruleId === undefined || rule === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, ruleId, rule });
    }
    case 'removeRule': {
      onlyMembers(draftIn, command, ['kind', 'ruleId'], '#');
      const ruleId = readIdentifier(draftIn, command, 'ruleId', '#');
      return finish(draftIn, ruleId === undefined ? undefined : { kind, ruleId });
    }
    case 'removeField': {
      onlyMembers(draftIn, command, ['kind', 'fieldId'], '#');
      const fieldId = readIdentifier(draftIn, command, 'fieldId', '#');
      return finish(draftIn, fieldId === undefined ? undefined : { kind, fieldId });
    }
    case 'setFieldPrimitive': {
      onlyMembers(draftIn, command, ['kind', 'fieldId', 'field'], '#');
      const fieldId = readIdentifier(draftIn, command, 'fieldId', '#');
      const field = readFieldPrimitiveSpec(draftIn, command['field'], '#.field');
      if (fieldId === undefined || field === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, fieldId, field });
    }
    case 'setMessageText': {
      onlyMembers(draftIn, command, ['kind', 'messageKey', 'locale', 'text'], '#');
      const messageKey = readMessageKeyValue(draftIn, command['messageKey'], '#.messageKey');
      const locale = readLocale(draftIn, command, 'locale', '#');
      const text = readLiteral(draftIn, command, 'text', '#');
      if (messageKey === undefined || locale === undefined || text === undefined) {
        return finish(draftIn, undefined);
      }
      return finish(draftIn, { kind, messageKey, locale, text });
    }
    case 'deprecateField': {
      onlyMembers(draftIn, command, ['kind', 'fieldId'], '#');
      const fieldId = readIdentifier(draftIn, command, 'fieldId', '#');
      return finish(draftIn, fieldId === undefined ? undefined : { kind, fieldId });
    }
    case 'addLayoutNode': {
      onlyMembers(draftIn, command, ['kind', 'node', 'parent'], '#');
      const node = readRecord(draftIn, command['node'], '#.node', 'a layout node');
      const parent = readPath(draftIn, command, 'parent', '#');
      if (node === undefined || draftIn.refusal !== undefined) return finish(draftIn, undefined);
      return finish(draftIn, {
        kind,
        node,
        ...(parent === undefined ? {} : { parent }),
      });
    }
    case 'editLayoutNode': {
      onlyMembers(draftIn, command, ['kind', 'target', 'node'], '#');
      const target = readNodePath(draftIn, command, 'target', '#');
      const node = readLayoutNodeEdit(draftIn, command['node'], '#.node');
      if (target === undefined || node === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, target, node });
    }
    case 'removeLayoutNode': {
      onlyMembers(draftIn, command, ['kind', 'target'], '#');
      const target = readNodePath(draftIn, command, 'target', '#');
      return finish(draftIn, target === undefined ? undefined : { kind, target });
    }
    case 'placeField':
      return finish(draftIn, readPlaceField(draftIn, command, '#'));
    case 'moveLayoutNode':
      return finish(draftIn, readMoveLayoutNode(draftIn, command, '#'));
    case 'setLocales': {
      onlyMembers(draftIn, command, ['kind', 'locales', 'defaultLocale'], '#');
      const locales = readLocales(draftIn, command['locales'], '#.locales');
      const defaultLocale = narrowLocale(draftIn, command['defaultLocale'], '#.defaultLocale');
      if (
        locales !== undefined &&
        defaultLocale !== undefined &&
        !locales.includes(defaultLocale)
      ) {
        fail(
          draftIn,
          '#.defaultLocale',
          `\`${defaultLocale}\` is not in the locale set ([${locales.join(', ')}]); the default is one of the declared locales`,
        );
      }
      if (locales === undefined || defaultLocale === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, locales, defaultLocale });
    }
    case 'setGroupColumns': {
      onlyMembers(draftIn, command, ['kind', 'group', 'columns'], '#');
      const group = readPath(draftIn, command, 'group', '#');
      if (group === undefined) {
        fail(draftIn, '#.group', '`group` is a list of child indexes');
      }
      const columns = readInteger(draftIn, command, 'columns', '#');
      if (columns !== undefined && (columns < 1 || columns > 4)) {
        fail(draftIn, '#.columns', `\`columns\` is 1 to 4; received ${String(columns)}`);
      }
      if (group === undefined || columns === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, group, columns });
    }
    case 'addRecordArray': {
      onlyMembers(draftIn, command, ['kind', 'array'], '#');
      const array = readRecordArray(draftIn, command['array'], '#.array');
      return finish(draftIn, array === undefined ? undefined : { kind, array });
    }
    case 'addRowMember': {
      onlyMembers(draftIn, command, ['kind', 'arrayFieldId', 'member'], '#');
      const arrayFieldId = readIdentifier(draftIn, command, 'arrayFieldId', '#');
      const member = readMemberSpec(draftIn, command['member'], '#.member', 1);
      if (arrayFieldId === undefined || member === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, arrayFieldId, member });
    }
    case 'addRecordMember': {
      onlyMembers(draftIn, command, ['kind', 'parentFieldId', 'member'], '#');
      const parentFieldId = readIdentifier(draftIn, command, 'parentFieldId', '#');
      const member = readMemberSpec(draftIn, command['member'], '#.member', 1);
      if (parentFieldId === undefined || member === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, parentFieldId, member });
    }
    case 'setRowKey': {
      onlyMembers(draftIn, command, ['kind', 'fieldId', 'rowKey'], '#');
      const fieldId = readIdentifier(draftIn, command, 'fieldId', '#');
      const rowKey = readRowKey(draftIn, command, '#');
      if (rowKey === undefined) {
        fail(draftIn, '#.rowKey', 'a record array states how its rows are identified');
      }
      if (fieldId === undefined || rowKey === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, fieldId, rowKey });
    }
    case 'setSchemaVersion': {
      onlyMembers(draftIn, command, ['kind', 'schemaVersion'], '#');
      const schemaVersion = readInteger(draftIn, command, 'schemaVersion', '#');
      if (schemaVersion !== undefined && schemaVersion < 1) {
        fail(
          draftIn,
          '#.schemaVersion',
          `\`schemaVersion\` is a positive whole number; received ${String(schemaVersion)}`,
        );
      }
      if (schemaVersion === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, schemaVersion });
    }
    case 'importTranslations': {
      onlyMembers(draftIn, command, ['kind', 'translations'], '#');
      const translations = readTranslations(draftIn, command['translations'], '#.translations');
      return finish(draftIn, translations === undefined ? undefined : { kind, translations });
    }
    case 'setPrimary':
      return finish(draftIn, readPrimary(draftIn, command, '#'));
    case 'pinDataset': {
      const pin = readDatasetPin(draftIn, command, '#');
      return finish(draftIn, pin === undefined ? undefined : { kind, ...pin });
    }
    case 'unpinDataset': {
      onlyMembers(draftIn, command, ['kind', 'tableId'], '#');
      const tableId = readIdentifier(draftIn, command, 'tableId', '#');
      return finish(draftIn, tableId === undefined ? undefined : { kind, tableId });
    }
    case 'setContextRoot': {
      onlyMembers(draftIn, command, ['kind', 'root'], '#');
      const root = readContextRootSpec(draftIn, command['root'], '#.root');
      return finish(draftIn, root === undefined ? undefined : { kind, root });
    }
    case 'removeContextRoot': {
      onlyMembers(draftIn, command, ['kind', 'path'], '#');
      const rootPath = readContextRootPath(draftIn, command['path'], '#.path');
      return finish(draftIn, rootPath === undefined ? undefined : { kind, path: rootPath });
    }
    case 'setOnHide': {
      onlyMembers(draftIn, command, ['kind', 'onHide'], '#');
      const onHide = readOnHide(draftIn, command['onHide'], '#.onHide');
      if (onHide === undefined) return finish(draftIn, undefined);
      return finish(draftIn, { kind, onHide });
    }
    case 'setDocumentTitle': {
      const text = readDocumentTitle(draftIn, command, '#');
      return finish(draftIn, text === undefined ? undefined : { kind, text });
    }
    case 'setSignatureCovers':
      return finish(draftIn, readSignatureCovers(draftIn, command, '#'));
    default:
      return {
        ok: false,
        refusal: authoringRefusal(
          'MALFORMED_COMMAND',
          '#',
          `\`kind\` is \`${kind}\`; the commands are ${COMMAND_KINDS.join(', ')}`,
        ),
      };
  }
}
