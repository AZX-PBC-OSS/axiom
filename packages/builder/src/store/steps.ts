import { assertNever } from '@azx-pbc/axiom-runtime';
import type { AuthoringCommand, DatasetCommand } from './commands.js';

/**
 * One short sentence describing what a command changed, for the retained audit trail.
 *
 * The trail is the host's evidence of "who changed what", not an operation log a renderer reads
 * to redraw: the strings are deterministic and carry the declaration the command addressed, so a
 * reviewer can tell an edit of `r_gate` from an edit of `r_photo` without holding the command
 * payload. They are not localisable UI copy and no test should treat their exact wording as a
 * contract beyond naming the declaration.
 */
export function describeCommand(command: AuthoringCommand): string {
  switch (command.kind) {
    case 'addField':
      return `add field \`${command.field.fieldId}\``;
    case 'addOption':
      return `add option \`${String(command.code)}\` to \`${command.fieldId}\``;
    case 'editField':
      return `edit field \`${command.fieldId}\``;
    case 'setFieldDeclaration':
      return `edit declaration of \`${command.fieldId}\``;
    case 'setFieldPrimitive':
      return `change the value domain of \`${command.fieldId}\` to \`${command.field.primitive}\``;
    case 'deprecateOption':
      return `retire option \`${String(command.code)}\` of \`${command.fieldId}\``;
    case 'setOptionAvailability':
      return command.availability === null
        ? `make option \`${String(command.code)}\` of \`${command.fieldId}\` always available`
        : `state when option \`${String(command.code)}\` of \`${command.fieldId}\` is available`;
    case 'moveOption':
      return `move option \`${String(command.code)}\` of \`${command.fieldId}\``;
    case 'addRule':
      return `add \`${command.rule.kind}\` rule \`${command.rule.ruleId}\``;
    case 'addRuleTestCase':
      return `add case \`${command.testCase.caseId}\` to rule \`${command.ruleId}\``;
    case 'setRuleExpr':
      return `edit the expression of rule \`${command.ruleId}\``;
    case 'setRuleNote':
      return `edit the note of rule \`${command.ruleId}\``;
    case 'setRuleSuggests':
      return command.suggests === null
        ? `remove the alternatives of rule \`${command.ruleId}\``
        : `state ${String(command.suggests.length)} alternative${command.suggests.length === 1 ? '' : 's'} for rule \`${command.ruleId}\``;
    case 'editRule':
      return `edit rule \`${command.ruleId}\``;
    case 'removeRule':
      return `remove rule \`${command.ruleId}\``;
    case 'setMessageText':
      return `set message \`${command.messageKey}\` in \`${command.locale}\``;
    case 'deprecateField':
      return `retire field \`${command.fieldId}\``;
    case 'removeField':
      return `remove field \`${command.fieldId}\``;
    case 'addLayoutNode':
      return `add a \`${String(command.node['kind'])}\` layout node`;
    case 'editLayoutNode':
      return `edit layout node at ${JSON.stringify(command.target)}`;
    case 'removeLayoutNode':
      return `remove layout node at ${JSON.stringify(command.target)}`;
    case 'setGroupColumns':
      return `set ${JSON.stringify(command.group)} to ${String(command.columns)} columns`;
    case 'placeField':
      return `place field \`${command.fieldId}\``;
    case 'moveLayoutNode':
      return `move layout node from ${JSON.stringify(command.target)}`;
    case 'addRecordArray':
      return `add repeating record \`${command.array.fieldId}\``;
    case 'addRowMember':
      return `add a member to \`${command.arrayFieldId}\``;
    case 'addRecordMember':
      return `add a member to record \`${command.parentFieldId}\``;
    case 'setRowKey':
      return `set the row identity of \`${command.fieldId}\``;
    case 'setLocales':
      return `set the locales to ${command.locales.join(', ')}`;
    case 'setSchemaVersion':
      return `advance the edition to ${String(command.schemaVersion)}`;
    case 'importTranslations':
      return `import ${String(command.translations.length)} translation${command.translations.length === 1 ? '' : 's'}`;
    case 'setPrimary':
      return `designate \`${command.ruleId}\` as the primary ${command.ruleKind}`;
    case 'pinDataset':
      return `pin table \`${command.tableId}\` at version ${String(command.tableVersion)}`;
    case 'unpinDataset':
      return `unpin table \`${command.tableId}\``;
    case 'setContextRoot':
      return `declare context root \`${command.root.path}\``;
    case 'removeContextRoot':
      return `remove context root \`${command.path}\``;
    case 'setOnHide':
      return command.onHide === null
        ? 'clear the hiding policy'
        : `set the hiding policy to \`${command.onHide}\``;
    case 'setDocumentTitle':
      return 'set the document title';
    case 'setSignatureCovers':
      return `set the coverage of signature \`${command.fieldId}\``;
    default:
      return assertNever(command);
  }
}

/** One short sentence describing what a table command changed. */
export function describeDatasetCommand(command: DatasetCommand): string {
  switch (command.kind) {
    case 'addDatasetRow':
      return `add row \`${command.row.rowId}\` to \`${command.tableId}\``;
    case 'replaceDatasetRow':
      return `replace row \`${command.rowId}\` of \`${command.tableId}\``;
    case 'removeDatasetRow':
      return `remove row \`${command.rowId}\` of \`${command.tableId}\``;
    case 'setDatasetCell':
      return `set \`${command.columnId}\` of row \`${command.rowId}\` in \`${command.tableId}\``;
    case 'setDatasetColumns':
      return `declare ${String(command.columns.length)} column${command.columns.length === 1 ? '' : 's'} of \`${command.tableId}\``;
    case 'setDatasetValues':
      return `set the membership of \`${command.tableId}\``;
    case 'setDatasetHitPolicy':
      return `set the hit policy of \`${command.tableId}\` to \`${command.policy.hitPolicy}\``;
    case 'setDatasetEffectiveRange':
      return `set the effective range of \`${command.tableId}\``;
    default:
      return assertNever(command);
  }
}
