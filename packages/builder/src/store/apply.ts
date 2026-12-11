/**
 * Applying one command to one document.
 *
 * Each command is a pure rewrite: the document that comes back is a new tree that shares every
 * untouched subtree with the one before it, and the undo chain therefore shares them too. The
 * checks that decide a command's own intent live beside the rewrite (a duplicate id, a published
 * declaration, a field the document does not declare), while the checks that decide whether the
 * *result* is a document a compiler admits belong to the candidate gate beside this module.
 *
 * This module is the door and the dispatcher. The rewrites are decomposed by command group under
 * `./apply/`, so a reader looks up the family they are changing there; the exhaustive switch below
 * is what proves every command the store accepts reaches one of them.
 */

import { assertNever } from '@azx-pbc/axiom-runtime';
import type { AuthoringDocument } from '../schema/document.js';
import type { AuthoringCommand } from './commands.js';
import type { PublishedDeclarations } from './published.js';
import { unchanged } from './unchanged.js';
import type { ApplyResult } from './apply/shared.js';
import {
  importTranslationsIn,
  pinDatasetIn,
  removeContextRootIn,
  setContextRootIn,
  setDocumentTitleIn,
  setLocalesIn,
  setMessageTextIn,
  setOnHideIn,
  setPrimaryIn,
  setSchemaVersionIn,
  unpinDatasetIn,
} from './apply/document.js';
import {
  addFieldToDocument,
  addRecordArrayTo,
  addRecordMemberTo,
  addRowMemberTo,
  deprecateIn,
  editFieldIn,
  removeFieldIn,
  setFieldDeclarationIn,
  setFieldPrimitiveIn,
  setRowKeyIn,
  setSignatureCoversIn,
} from './apply/fields.js';
import {
  addLayoutNodeTo,
  editLayoutNodeIn,
  moveLayoutNodeIn,
  placeFieldIn,
  removeLayoutNodeIn,
  setGroupColumnsIn,
} from './apply/layout.js';
import {
  addOptionToDocument,
  deprecateOptionIn,
  moveOptionIn,
  setOptionAvailabilityIn,
} from './apply/options.js';
import {
  addRuleTestCaseIn,
  addRuleToDocument,
  editRuleIn,
  removeRuleIn,
  setRuleExprIn,
  setRuleNoteIn,
} from './apply/rules.js';

export type { ApplyResult, ClampedField } from './apply/shared.js';

/** Applies one validated command to one document. */
export function applyCommand(
  document: AuthoringDocument,
  command: AuthoringCommand,
  published: PublishedDeclarations,
): ApplyResult {
  const result = applyCommandToDocument(document, command, published);
  if (!result.ok || result.applied.document === document) return result;
  // A command that restates a member builds a new tree with identical content. Return the document
  // it was handed so the store's no-edit guard sees one snapshot: the commit would otherwise add an
  // undo step between two byte-identical documents. The walk stops at every untouched subtree, so
  // the cost is the path the command touched rather than a serialisation of the whole document.
  if (!unchanged(result.applied.document, document)) return result;
  return { ok: true, applied: { document, clamped: result.applied.clamped } };
}

function applyCommandToDocument(
  document: AuthoringDocument,
  command: AuthoringCommand,
  published: PublishedDeclarations,
): ApplyResult {
  switch (command.kind) {
    case 'addField':
      return addFieldToDocument(document, command.field);
    case 'addOption':
      return addOptionToDocument(document, command.fieldId, command.code, command.label, published);
    case 'editField':
      return editFieldIn(document, command.fieldId, command.field, published);
    case 'setFieldDeclaration':
      return setFieldDeclarationIn(document, command.fieldId, command.declaration, published);
    case 'deprecateOption':
      return deprecateOptionIn(document, command.fieldId, command.code, published);
    case 'moveOption':
      return moveOptionIn(document, command.fieldId, command.code, command.index, published);
    case 'setOptionAvailability':
      return setOptionAvailabilityIn(document, command, published);
    case 'addRule':
      return addRuleToDocument(document, command);
    case 'addRuleTestCase':
      return addRuleTestCaseIn(document, command);
    case 'setRuleExpr':
      return setRuleExprIn(document, command);
    case 'setRuleNote':
      return setRuleNoteIn(document, command);
    case 'setRuleSuggests':
      // One command in the union for the host and the history, one implementation of the edit:
      // `editRule` already states this member and owns the kind check, key reuse and pruning.
      return editRuleIn(document, {
        kind: 'editRule',
        ruleId: command.ruleId,
        rule: { suggests: command.suggests },
      });
    case 'editRule':
      return editRuleIn(document, command);
    case 'removeRule':
      return removeRuleIn(document, command.ruleId, published);
    case 'setMessageText':
      return setMessageTextIn(document, command.messageKey, command.locale, command.text);
    case 'deprecateField':
      return deprecateIn(document, command.fieldId);
    case 'removeField':
      return removeFieldIn(document, command, published);
    case 'setFieldPrimitive':
      return setFieldPrimitiveIn(document, command, published);
    case 'addLayoutNode':
      return addLayoutNodeTo(document, command.node, command.parent);
    case 'editLayoutNode':
      return editLayoutNodeIn(document, command.target, command.node);
    case 'removeLayoutNode':
      return removeLayoutNodeIn(document, command.target);
    case 'placeField':
      return placeFieldIn(document, command);
    case 'moveLayoutNode':
      return moveLayoutNodeIn(document, command);
    case 'setLocales':
      return setLocalesIn(document, command.locales, command.defaultLocale);
    case 'setGroupColumns':
      return setGroupColumnsIn(document, command.group, command.columns);
    case 'addRecordArray':
      return addRecordArrayTo(document, command);
    case 'addRowMember':
      return addRowMemberTo(document, command, published);
    case 'addRecordMember':
      return addRecordMemberTo(document, command, published);
    case 'setRowKey':
      return setRowKeyIn(document, command.fieldId, command.rowKey, published);
    case 'setSchemaVersion':
      return setSchemaVersionIn(document, command.schemaVersion);
    case 'importTranslations':
      return importTranslationsIn(document, command);
    case 'setPrimary':
      return setPrimaryIn(document, command);
    case 'pinDataset':
      return pinDatasetIn(document, command);
    case 'unpinDataset':
      return unpinDatasetIn(document, command.tableId);
    case 'setContextRoot':
      return setContextRootIn(document, command.root);
    case 'removeContextRoot':
      return removeContextRootIn(document, command.path);
    case 'setOnHide':
      return setOnHideIn(document, command.onHide);
    case 'setDocumentTitle':
      return setDocumentTitleIn(document, command.text);
    case 'setSignatureCovers':
      return setSignatureCoversIn(document, command, published);
    default:
      return assertNever(command);
  }
}
