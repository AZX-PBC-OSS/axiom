import type { AuthoringRefusalCode } from '../refusals.js';
import type { AuthoringCommand, DatasetCommand } from './shapes.js';

/**
 * The command that writes each member of the document.
 *
 * This is the contract `metaschema-coverage.test.ts` holds the command set to: a member
 * `spec/metaschema/schema.v1.json` declares must be reachable through a command or the
 * constructor, because a document the compiler admits is one an author must be able to write.
 * The table is data rather than prose so a metaschema member that has no author fails the gate
 * instead of being discovered by a host whose form cannot express it.
 *
 * `createEmptySchema` is a member of the vocabulary for the same reason: a document's identity,
 * expression edition and starting locale are constructor arguments, not edits.
 *
 * A dataset document is a second closed contract with a second command family, so it has a second
 * table beside this one. Neither store can write the other's document, and a member of either
 * metaschema has exactly one vocabulary that reaches it.
 */
/**
 * The schema-document vocabulary, plus the two members that are not edits: `createEmptySchema`
 * states the document's identity and edition, and `compilerStamp` names a member the *compiler*
 * writes and an authored draft must not — `producerVersion` is the release that compiled an
 * artifact, so an author who could state it could claim an artifact a runtime does not admit.
 */
export type SchemaCommandAuthor = AuthoringCommand['kind'] | 'createEmptySchema' | 'compilerStamp';

/** The dataset vocabulary, whose constructor states a table's identity, clock and kind. */
export type DatasetCommandAuthor = DatasetCommand['kind'] | 'createDatasetTable';

/** Every author a member can name, across both documents. */
export type CommandAuthor = SchemaCommandAuthor | DatasetCommandAuthor;

/**
 * The commands that can author one member.
 *
 * Most members have one author. The alternative shapes are shared by two owners, and each owner
 * has its own command, so their rows name both rather than letting the rule command stand in for
 * an option's list it cannot reach.
 */
export type MemberAuthors<Author extends CommandAuthor = CommandAuthor> =
  | Author
  | readonly Author[];

/** One metaschema definition and the command that authors each of its members. */
export interface MemberCoverage<Author extends CommandAuthor = CommandAuthor> {
  /** The `$defs` key, or `document` for the root object. */
  readonly definition: string;
  readonly members: Readonly<Record<string, MemberAuthors<Author>>>;
}

export const COMMAND_COVERAGE: readonly MemberCoverage<SchemaCommandAuthor>[] = [
  {
    definition: 'document',
    members: {
      schemaId: 'createEmptySchema',
      schemaVersion: 'setSchemaVersion',
      exprVersion: 'createEmptySchema',
      producerVersion: 'compilerStamp',
      titleKey: 'setDocumentTitle',
      context: 'setContextRoot',
      fields: 'addField',
      layout: 'addLayoutNode',
      rules: 'addRule',
      primaryGateId: 'setPrimary',
      primaryScreenId: 'setPrimary',
      messages: 'setMessageText',
      locales: 'setLocales',
      defaultLocale: 'setLocales',
      datasets: 'pinDataset',
      onHide: 'setOnHide',
    },
  },
  {
    definition: 'field',
    members: {
      fieldId: 'addField',
      primitive: 'addField',
      currency: 'addField',
      scale: 'addField',
      units: 'addField',
      unit: 'addField',
      control: 'addField',
      labelKey: 'addField',
      descriptionKey: 'editField',
      placeholderKey: 'editField',
      options: 'addOption',
      optionSource: 'addField',
      rowKey: 'setRowKey',
      items: 'addField',
      fields: 'addRecordArray',
      annotations: 'editField',
      onHide: 'editField',
      covers: 'setSignatureCovers',
      required: 'setFieldDeclaration',
      requiredMessageKey: 'setFieldDeclaration',
      requiredWhen: 'setFieldDeclaration',
      visibleWhen: 'setFieldDeclaration',
      minLength: 'setFieldDeclaration',
      maxLength: 'setFieldDeclaration',
      minLengthMessageKey: 'setFieldDeclaration',
      maxLengthMessageKey: 'setFieldDeclaration',
      minItems: 'setFieldDeclaration',
      maxItems: 'setFieldDeclaration',
      maxScale: 'setFieldDeclaration',
      maxScaleMessageKey: 'setFieldDeclaration',
      minimum: 'setFieldDeclaration',
      maximum: 'setFieldDeclaration',
      minimumMessageKey: 'setFieldDeclaration',
      maximumMessageKey: 'setFieldDeclaration',
      requiredTestCases: 'setFieldDeclaration',
      visibleWhenTestCases: 'setFieldDeclaration',
      minimumTestCases: 'setFieldDeclaration',
      maximumTestCases: 'setFieldDeclaration',
      minLengthTestCases: 'setFieldDeclaration',
      maxLengthTestCases: 'setFieldDeclaration',
      step: 'setFieldDeclaration',
      accept: 'setFieldDeclaration',
      minBytes: 'setFieldDeclaration',
      maxBytes: 'setFieldDeclaration',
      rowsFrom: 'setFieldDeclaration',
      // `rowsFromSource` carries the authored `rowsFrom` text beside the AST the compiler
      // derives from it: an authored draft states the source, and the compiler writes the pair.
      rowsFromSource: 'compilerStamp',
    },
  },
  {
    definition: 'rule',
    members: {
      ruleId: 'addRule',
      kind: 'addRule',
      scope: 'addRule',
      severity: 'addRule',
      evaluateOn: 'addRule',
      expr: 'addRule',
      note: 'setRuleNote',
      fieldId: 'addRule',
      targetFieldId: 'addRule',
      fieldIds: 'addRule',
      messageKey: 'addRule',
      params: 'addRule',
      withheldMessageKey: 'addRule',
      referWhen: 'addRule',
      reasons: 'addRule',
      overrideFieldId: 'addRule',
      gate: 'addRule',
      suggests: 'setRuleSuggests',
      testCases: 'addRuleTestCase',
    },
  },
  {
    definition: 'gate',
    members: {
      items: 'addRule',
      hard: 'addRule',
      activeWhen: 'addRule',
      onReadOnlyError: 'addRule',
    },
  },
  {
    definition: 'gateItem',
    members: {
      itemId: 'addRule',
      expr: 'addRule',
      messageKey: 'addRule',
      params: 'addRule',
      withheldMessageKey: 'addRule',
    },
  },
  {
    definition: 'screenReasonDeclaration',
    members: {
      code: 'addRule',
      messageKey: 'addRule',
      params: 'addRule',
      when: 'addRule',
      withheldMessageKey: 'addRule',
    },
  },
  {
    definition: 'testCase',
    members: {
      caseId: 'addRuleTestCase',
      expected: 'addRuleTestCase',
      values: 'addRuleTestCase',
      context: 'addRuleTestCase',
      redacted: 'addRuleTestCase',
      sessionWrites: 'addRuleTestCase',
      accessOverlay: 'addRuleTestCase',
      recordDate: 'addRuleTestCase',
      capabilities: 'addRuleTestCase',
      tier: 'addRuleTestCase',
    },
  },
  {
    definition: 'contextRoot',
    members: {
      path: 'setContextRoot',
      primitive: 'setContextRoot',
      items: 'setContextRoot',
      nullability: 'setContextRoot',
      // The value domain a host fact is read against: a money root's currency and scale, a
      // quantity root's unit domain and scale, a duration root's unit.
      currency: 'setContextRoot',
      scale: 'setContextRoot',
      units: 'setContextRoot',
      unit: 'setContextRoot',
    },
  },
  {
    definition: 'datasetRef',
    members: {
      tableId: 'pinDataset',
      tableVersion: 'pinDataset',
    },
  },
  {
    definition: 'layoutNode',
    // A layout node is authored as the grammar spells it: `addLayoutNode` takes the node itself,
    // so every member is reachable through that one command and the compiler's walk judges it.
    members: {
      kind: 'addLayoutNode',
      sectionId: 'addLayoutNode',
      titleKey: 'addLayoutNode',
      descriptionKey: 'addLayoutNode',
      textKey: 'addLayoutNode',
      visibleWhen: 'addLayoutNode',
      params: 'addLayoutNode',
      readouts: 'addLayoutNode',
      fields: 'addLayoutNode',
      children: 'addLayoutNode',
      columns: 'addLayoutNode',
      collapsible: 'addLayoutNode',
      defaultExpanded: 'addLayoutNode',
      hideWhenEmpty: 'addLayoutNode',
      stepId: 'addLayoutNode',
      gateId: 'addLayoutNode',
      fieldId: 'addLayoutNode',
      colSpan: 'addLayoutNode',
      tone: 'addLayoutNode',
    },
  },
  {
    definition: 'option',
    members: {
      code: 'addOption',
      labelKey: 'addOption',
      deprecated: 'deprecateOption',
      availableWhen: 'setOptionAvailability',
      unavailableMessageKey: 'setOptionAvailability',
      unavailableParams: 'setOptionAvailability',
      unavailableWithheldMessageKey: 'setOptionAvailability',
      suggests: 'setOptionAvailability',
    },
  },
  {
    definition: 'suggestion',
    // An alternative belongs to the declaration that states it: a rule's list through
    // `setRuleSuggests`, an option's through `setOptionAvailability`, and both through the payload
    // commands (`addRule`, `editRule`). The row names both owners so neither list is answered by a
    // command that cannot find it.
    members: {
      labelKey: ['setRuleSuggests', 'setOptionAvailability'],
      operations: ['setRuleSuggests', 'setOptionAvailability'],
    },
  },
  {
    definition: 'suggestionOperation',
    // Every arm is authored by the operation list its owner states. The coverage reader folds the
    // oneOf branches, so a member that exists on only one arm is still named here.
    members: {
      kind: ['setRuleSuggests', 'setOptionAvailability'],
      ref: ['setRuleSuggests', 'setOptionAvailability'],
      value: ['setRuleSuggests', 'setOptionAvailability'],
      fieldId: ['setRuleSuggests', 'setOptionAvailability'],
      row: ['setRuleSuggests', 'setOptionAvailability'],
      rowKey: ['setRuleSuggests', 'setOptionAvailability'],
    },
  },
  {
    definition: 'suggestedRef',
    members: {
      fieldId: ['setRuleSuggests', 'setOptionAvailability'],
      rowKey: ['setRuleSuggests', 'setOptionAvailability'],
    },
  },
  {
    definition: 'annotation',
    members: {
      pii: 'editField',
      sectionId: 'editField',
      mergeClass: 'editField',
      retentionClass: 'editField',
      searchable: 'editField',
      promote: 'editField',
      deprecated: 'editField',
    },
  },
];

/**
 * Every member `spec/metaschema/dataset.v1.json` declares, and the command that writes it.
 *
 * The definitions without members — the identifier, date, integer and currency patterns and the
 * `scalar`/`outcome` enumerations — are types rather than shapes, so they have no row here; the gate
 * requires a row for every definition that states `properties`, which is the same rule the schema
 * table follows.
 */
export const DATASET_COVERAGE: readonly MemberCoverage<DatasetCommandAuthor>[] = [
  {
    definition: 'document',
    members: {
      tableId: 'createDatasetTable',
      tableVersion: 'createDatasetTable',
      binding: 'createDatasetTable',
      kind: 'createDatasetTable',
      effectiveFrom: 'setDatasetEffectiveRange',
      effectiveTo: 'setDatasetEffectiveRange',
      columns: 'setDatasetColumns',
      values: 'setDatasetValues',
      rows: 'addDatasetRow',
      hitPolicy: 'setDatasetHitPolicy',
      collectLimit: 'setDatasetHitPolicy',
    },
  },
  {
    definition: 'column',
    members: {
      columnId: 'setDatasetColumns',
      primitive: 'setDatasetColumns',
      role: 'setDatasetColumns',
      // A quantity column's unit domain and fractional scale, declared with the columns.
      units: 'setDatasetColumns',
      scale: 'setDatasetColumns',
    },
  },
  {
    definition: 'row',
    members: {
      rowId: 'addDatasetRow',
      key: 'addDatasetRow',
      outcome: 'replaceDatasetRow',
      output: 'addDatasetRow',
    },
  },
  {
    definition: 'money',
    members: {
      minor: 'setDatasetCell',
      currency: 'setDatasetCell',
      scale: 'setDatasetCell',
    },
  },
  {
    definition: 'quantity',
    // A dataset's quantity is a scalar value a `set` membership domain holds; a keyed table's
    // column primitive set does not admit one, because the dataset compiler's own reader is the
    // narrower authority there.
    members: {
      value: 'setDatasetValues',
      unit: 'setDatasetValues',
    },
  },
];

/** Which suite holds the case that proves a refusal code, and which door produces it. */
export type RefusalDoor = 'schema' | 'dataset' | 'publish';

/**
 * Every refusal code the store can answer, as a total map.
 *
 * The local `satisfies` is the compile-time proof: a new code in `AuthoringRefusalCode` is a missing
 * key here and fails typecheck, and an extra key is an excess-property error. The exported binding
 * states the same type because `isolatedDeclarations` requires an exported value's type to be
 * written. The suite then asserts that each door's codes appear in that door's case table, so a code
 * with no case is a failure rather than a paragraph in a README. `publish` is separate from
 * `dataset` because a pin mismatch is about two documents, not about one table's own edit.
 */
const refusalCoverage = {
  MALFORMED_COMMAND: 'schema',
  UNKNOWN_FIELD: 'schema',
  UNKNOWN_OPTION: 'schema',
  MISSING_OPTION_DOMAIN: 'schema',
  UNKNOWN_MESSAGE: 'schema',
  UNDECLARED_LOCALE: 'schema',
  INVALID_LOCALE: 'schema',
  UNKNOWN_RULE: 'schema',
  UNKNOWN_GATE: 'schema',
  UNKNOWN_SCREEN: 'schema',
  UNKNOWN_DATASET: 'schema',
  UNKNOWN_CONTEXT_ROOT: 'schema',
  UNREPRESENTABLE_EXPRESSION: 'schema',
  DUPLICATE_ID: 'schema',
  PUBLISHED_FIELD: 'schema',
  ALREADY_DEPRECATED: 'schema',
  UNKNOWN_LAYOUT: 'schema',
  INVALID_STRUCTURE: 'schema',
  UNKNOWN_PROPERTY: 'schema',
  C11_VIOLATION: 'schema',
  INVALID_LAYOUT: 'schema',
  COLUMN_OVERFLOW: 'schema',
  UNKNOWN_TABLE: 'dataset',
  UNKNOWN_ROW: 'dataset',
  UNKNOWN_COLUMN: 'dataset',
  INVALID_CELL: 'dataset',
  DUPLICATE_KEY: 'dataset',
  INVALID_ROW: 'dataset',
  INVALID_COLUMNS: 'dataset',
  INVALID_TABLE: 'dataset',
  DATASET_PIN_MISMATCH: 'publish',
  STALE_EDITION: 'publish',
} as const satisfies Readonly<Record<AuthoringRefusalCode, RefusalDoor>>;

/** The map above, as the exported vocabulary a suite and a host read. */
export const REFUSAL_COVERAGE: Readonly<Record<AuthoringRefusalCode, RefusalDoor>> =
  refusalCoverage;
