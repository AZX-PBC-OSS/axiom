import type {
  AddRuleSpec,
  EditRuleSpec,
  GateItemSpec,
  GateSpec,
  ScreenReasonSpec,
  TestCaseSpec,
} from './shapes.js';
import type { ParseDraft } from './readers.js';
import {
  EVALUATE_ON,
  GATE_POLICIES,
  RULE_KINDS,
  RULE_SCOPES,
  RULE_SEVERITIES,
  describe,
  fail,
  hasDefinedOwn,
  onlyMembers,
  readAccessOverlay,
  readBoolean,
  readCapabilities,
  readChoice,
  readDiagnosticCode,
  readEditable,
  readFieldRefs,
  readIdentifier,
  readIdentifierList,
  readLiteral,
  readMessageKey,
  readOptionalChoice,
  readOptionalIdentifier,
  readOptionalLiteral,
  readOptionalRuleExpression,
  readParams,
  readPlainDate,
  readRecord,
  readRuleExpression,
  readRuleNote,
  readWireRecord,
  readWireValue,
} from './readers.js';
import { readSuggestionList } from './suggestions.js';

function readGateItem(draftIn: ParseDraft, value: unknown, path: string): GateItemSpec | undefined {
  const item = readRecord(draftIn, value, path, 'a gate item');
  if (item === undefined) return undefined;
  onlyMembers(
    draftIn,
    item,
    ['itemId', 'expression', 'message', 'messageKey', 'params', 'withheldMessageKey'],
    path,
  );
  const itemId = readIdentifier(draftIn, item, 'itemId', path);
  const expression = readRuleExpression(draftIn, item['expression'], `${path}.expression`);
  const message = hasDefinedOwn(item, 'message')
    ? readLiteral(draftIn, item, 'message', path)
    : undefined;
  const messageKey = readMessageKey(draftIn, item, 'messageKey', path);
  const params = readParams(draftIn, item, path);
  const withheldMessageKey = readMessageKey(draftIn, item, 'withheldMessageKey', path);
  if (itemId === undefined || expression === undefined) return undefined;
  // A gate item raises a sentence of its own, so the metaschema requires a `messageKey` there:
  // the text to mint one from, or the key a host fills afterwards.
  if (message === undefined && messageKey === undefined) {
    return fail(
      draftIn,
      `${path}.message`,
      'a gate item states the text a reader sees, or the `messageKey` a host fills; the metaschema requires a `messageKey` on every item',
    );
  }
  if (draftIn.refusal !== undefined) return undefined;
  const missingParams = params === undefined || Object.keys(params).length === 0;
  if (withheldMessageKey !== undefined && missingParams) {
    return fail(
      draftIn,
      `${path}.params`,
      '`withheldMessageKey` replaces the arguments of `messageKey` when they are withheld, so the item also states the non-empty `params` it replaces',
    );
  }
  return {
    itemId,
    expression,
    ...(message === undefined ? {} : { message }),
    ...(messageKey === undefined ? {} : { messageKey }),
    ...(params === undefined ? {} : { params }),
    ...(withheldMessageKey === undefined ? {} : { withheldMessageKey }),
  };
}

function readGate(draftIn: ParseDraft, value: unknown, path: string): GateSpec | undefined {
  const gate = readRecord(draftIn, value, path, 'a gate');
  if (gate === undefined) return undefined;
  onlyMembers(draftIn, gate, ['items', 'hard', 'activeWhen', 'onReadOnlyError'], path);
  const rawItems = gate['items'];
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return fail(
      draftIn,
      `${path}.items`,
      'a gate declares at least one item in `gate.items`; the metaschema states `minItems: 1`',
    );
  }
  const items: GateItemSpec[] = [];
  const seen = new Set<string>();
  rawItems.forEach((entry, index) => {
    const at = `${path}.items[${String(index)}]`;
    const item = readGateItem(draftIn, entry, at);
    if (item === undefined) return;
    if (seen.has(item.itemId)) {
      fail(
        draftIn,
        `${at}.itemId`,
        `gate item id \`${item.itemId}\` is declared twice; an item's id is its identity in the report and in a gate override`,
      );
      return;
    }
    seen.add(item.itemId);
    items.push(item);
  });
  const hard = readBoolean(draftIn, gate, 'hard', path);
  const activeWhen = readOptionalRuleExpression(draftIn, gate, 'activeWhen', path);
  const onReadOnlyError = readOptionalChoice(draftIn, gate, 'onReadOnlyError', path, GATE_POLICIES);
  if (hard === undefined || draftIn.refusal !== undefined) return undefined;
  const [first, ...rest] = items;
  if (first === undefined) return undefined;
  return {
    items: [first, ...rest],
    hard,
    ...(activeWhen === undefined ? {} : { activeWhen }),
    ...(onReadOnlyError === undefined ? {} : { onReadOnlyError }),
  };
}

function readScreenReason(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): ScreenReasonSpec | undefined {
  const reason = readRecord(draftIn, value, path, 'a screen reason');
  if (reason === undefined) return undefined;
  onlyMembers(draftIn, reason, ['code', 'when', 'message', 'params', 'withheldMessageKey'], path);
  const code = readDiagnosticCode(draftIn, reason, 'code', path);
  const when = readRuleExpression(draftIn, reason['when'], `${path}.when`);
  const message = readLiteral(draftIn, reason, 'message', path);
  const params = readParams(draftIn, reason, path);
  const withheldMessageKey = readMessageKey(draftIn, reason, 'withheldMessageKey', path);
  if (code === undefined || when === undefined || message === undefined) return undefined;
  const missingParams = params === undefined || Object.keys(params).length === 0;
  if (withheldMessageKey !== undefined && missingParams) {
    return fail(
      draftIn,
      `${path}.params`,
      '`withheldMessageKey` replaces the arguments of the reason when they are withheld, so the reason also states the non-empty `params` it replaces',
    );
  }
  return {
    code,
    when,
    message,
    ...(params === undefined ? {} : { params }),
    ...(withheldMessageKey === undefined ? {} : { withheldMessageKey }),
  };
}

/** One screen's reason list, which the metaschema requires to state at least one reason. */
function readScreenReasons(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): readonly ScreenReasonSpec[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return fail(
      draftIn,
      path,
      'a screen declares at least one reason; the metaschema states `minItems: 1`',
    );
  }
  const reasons: ScreenReasonSpec[] = [];
  for (const [index, entry] of value.entries()) {
    const reason = readScreenReason(draftIn, entry, `${path}[${String(index)}]`);
    if (reason === undefined) return undefined;
    reasons.push(reason);
  }
  return reasons;
}

/** One embedded vector, as a command states it. */
export function readTestCase(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): TestCaseSpec | undefined {
  const testCase = readRecord(draftIn, value, path, 'a test case');
  if (testCase === undefined) return undefined;
  onlyMembers(
    draftIn,
    testCase,
    [
      'caseId',
      'expected',
      'values',
      'context',
      'redacted',
      'sessionWrites',
      'accessOverlay',
      'recordDate',
      'capabilities',
      'tier',
    ],
    path,
  );
  const caseId = readIdentifier(draftIn, testCase, 'caseId', path);
  const expected = readWireValue(draftIn, testCase['expected'], `${path}.expected`);
  // The metaschema requires `values` on every case: a case with no input decides nothing.
  const values = readWireRecord(draftIn, testCase['values'], `${path}.values`, '`values`');
  const context = hasDefinedOwn(testCase, 'context')
    ? readWireRecord(draftIn, testCase['context'], `${path}.context`, '`context`')
    : undefined;
  const redacted = hasDefinedOwn(testCase, 'redacted')
    ? readFieldRefs(draftIn, testCase['redacted'], `${path}.redacted`, '`redacted`')
    : undefined;
  const sessionWrites = hasDefinedOwn(testCase, 'sessionWrites')
    ? readFieldRefs(draftIn, testCase['sessionWrites'], `${path}.sessionWrites`, '`sessionWrites`')
    : undefined;
  const accessOverlay = hasDefinedOwn(testCase, 'accessOverlay')
    ? readAccessOverlay(draftIn, testCase['accessOverlay'], `${path}.accessOverlay`)
    : undefined;
  const recordDate = hasDefinedOwn(testCase, 'recordDate')
    ? readPlainDate(draftIn, testCase['recordDate'], `${path}.recordDate`)
    : undefined;
  const capabilities = hasDefinedOwn(testCase, 'capabilities')
    ? readCapabilities(draftIn, testCase['capabilities'], `${path}.capabilities`)
    : undefined;
  const tier = readOptionalChoice(draftIn, testCase, 'tier', path, ['client', 'server'] as const);
  if (
    caseId === undefined ||
    expected === undefined ||
    values === undefined ||
    draftIn.refusal !== undefined
  ) {
    return undefined;
  }
  return {
    caseId,
    expected,
    values,
    ...(context === undefined ? {} : { context }),
    ...(redacted === undefined ? {} : { redacted }),
    ...(sessionWrites === undefined ? {} : { sessionWrites }),
    ...(accessOverlay === undefined ? {} : { accessOverlay }),
    ...(recordDate === undefined ? {} : { recordDate }),
    ...(capabilities === undefined ? {} : { capabilities }),
    ...(tier === undefined ? {} : { tier }),
  };
}

/** The kinds whose metaschema arm requires a `messageKey`. */
function needsMessage(kind: AddRuleSpec['kind']): boolean {
  return kind === 'validate' || kind === 'gate' || kind === 'screen';
}

/**
 * One embedded case list at a named member, or `undefined` when the record states none.
 *
 * The rule's own `testCases` and a declaration's `<member>TestCases` are the same contract, so
 * one reader serves both: an empty list claims nothing and is refused, and each case is read by
 * the same `readTestCase`.
 */
export function readTestCaseList(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  path: string,
  member: string,
): readonly TestCaseSpec[] | undefined {
  if (!hasDefinedOwn(record, member)) return undefined;
  const value = record[member];
  if (!Array.isArray(value)) {
    return fail(
      draftIn,
      `${path}.${member}`,
      `\`${member}\` is a list of embedded test cases; received ${describe(value)}`,
    );
  }
  if (value.length === 0) {
    return fail(
      draftIn,
      `${path}.${member}`,
      'an embedded case list states at least one case; the metaschema states `minItems: 1`',
    );
  }
  const cases: TestCaseSpec[] = [];
  for (const [index, entry] of value.entries()) {
    const one = readTestCase(draftIn, entry, `${path}.${member}[${String(index)}]`);
    if (one === undefined) return undefined;
    cases.push(one);
  }
  return cases;
}

function readTestCases(
  draftIn: ParseDraft,
  record: Readonly<Record<string, unknown>>,
  path: string,
): readonly TestCaseSpec[] | undefined {
  return readTestCaseList(draftIn, record, path, 'testCases');
}

export function readRule(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): AddRuleSpec | undefined {
  const spec = readRecord(draftIn, value, path, 'a rule');
  if (spec === undefined) return undefined;
  onlyMembers(
    draftIn,
    spec,
    [
      'ruleId',
      'kind',
      'scope',
      'evaluateOn',
      'severity',
      'expression',
      'note',
      'fieldId',
      'fieldIds',
      'targetFieldId',
      'message',
      'messageKey',
      'params',
      'withheldMessageKey',
      'referWhen',
      'reasons',
      'overrideFieldId',
      'gate',
      'suggests',
      'testCases',
    ],
    path,
  );
  const ruleId = readIdentifier(draftIn, spec, 'ruleId', path);
  const kind = readChoice(draftIn, spec, 'kind', path, RULE_KINDS);
  const scope = readChoice(draftIn, spec, 'scope', path, RULE_SCOPES);
  const evaluateOn = readOptionalChoice(draftIn, spec, 'evaluateOn', path, EVALUATE_ON);
  const severity = readOptionalChoice(draftIn, spec, 'severity', path, RULE_SEVERITIES);
  const expression = readRuleExpression(draftIn, spec['expression'], `${path}.expression`);
  const note = hasDefinedOwn(spec, 'note')
    ? readRuleNote(draftIn, spec['note'], `${path}.note`)
    : undefined;
  const fieldId = readOptionalIdentifier(draftIn, spec, 'fieldId', path);
  const fieldIds = hasDefinedOwn(spec, 'fieldIds')
    ? readIdentifierList(draftIn, spec['fieldIds'], `${path}.fieldIds`, '`fieldIds`')
    : undefined;
  const targetFieldId = readOptionalIdentifier(draftIn, spec, 'targetFieldId', path);
  const message = readOptionalLiteral(draftIn, spec, 'message', path);
  const messageKey = readMessageKey(draftIn, spec, 'messageKey', path);
  const params = readParams(draftIn, spec, path);
  const withheldMessageKey = readMessageKey(draftIn, spec, 'withheldMessageKey', path);
  const referWhen = readOptionalRuleExpression(draftIn, spec, 'referWhen', path);
  const overrideFieldId = readOptionalIdentifier(draftIn, spec, 'overrideFieldId', path);
  const gate = hasDefinedOwn(spec, 'gate')
    ? readGate(draftIn, spec['gate'], `${path}.gate`)
    : undefined;
  const testCases = readTestCases(draftIn, spec, path);
  const suggests = readSuggestionList(draftIn, spec, 'suggests', path);

  const reasons = hasDefinedOwn(spec, 'reasons')
    ? readScreenReasons(draftIn, spec['reasons'], `${path}.reasons`)
    : undefined;

  // The metaschema's `rule.allOf` and the validate-only `suggests` clause are the authorities for
  // which kind carries which members; stating them here refuses the command at the member an
  // author would repair instead of at a compile that has to name the same fact after the store has
  // already committed it.
  if (kind !== undefined) {
    if (
      needsMessage(kind) &&
      message === undefined &&
      messageKey === undefined &&
      draftIn.refusal === undefined
    ) {
      fail(
        draftIn,
        `${path}.message`,
        `a \`${kind}\` rule states the text a reader sees; the metaschema requires a \`messageKey\` there, so state \`message\` (the store mints the key from it) or \`messageKey\` (the slot a host fills)`,
      );
    }
    if (kind === 'gate' && gate === undefined && draftIn.refusal === undefined) {
      fail(
        draftIn,
        `${path}.gate`,
        'a `gate` rule states its items and policy in `gate`; the metaschema requires it there',
      );
    }
    if (kind !== 'gate' && hasDefinedOwn(spec, 'gate')) {
      fail(draftIn, `${path}.gate`, 'only a `gate` rule states `gate`');
    }
    if (
      kind === 'defaultCompute' &&
      overrideFieldId === undefined &&
      draftIn.refusal === undefined
    ) {
      fail(
        draftIn,
        `${path}.overrideFieldId`,
        'a `defaultCompute` rule names the companion field that stores a user override in `overrideFieldId`; the metaschema requires it',
      );
    }
    if (kind !== 'defaultCompute' && hasDefinedOwn(spec, 'overrideFieldId')) {
      fail(
        draftIn,
        `${path}.overrideFieldId`,
        'only a `defaultCompute` rule states `overrideFieldId`',
      );
    }
    if (kind !== 'screen' && hasDefinedOwn(spec, 'referWhen')) {
      fail(draftIn, `${path}.referWhen`, 'only a `screen` rule states `referWhen`');
    }
    if (kind !== 'screen' && hasDefinedOwn(spec, 'reasons')) {
      fail(draftIn, `${path}.reasons`, 'only a `screen` rule states `reasons`');
    }
    if (kind !== 'validate' && hasDefinedOwn(spec, 'suggests')) {
      fail(
        draftIn,
        `${path}.suggests`,
        `a \`${kind}\` rule states a branch rather than a verdict, so it offers no alternative; \`suggests\` is stated on a \`validate\` rule`,
      );
    }
    if (kind !== 'visible' && kind !== 'enabled' && hasDefinedOwn(spec, 'fieldIds')) {
      fail(
        draftIn,
        `${path}.fieldIds`,
        'only a `visible` or `enabled` rule decides more than one field in `fieldIds`',
      );
    }
    if (fieldIds !== undefined && scope !== 'record') {
      fail(
        draftIn,
        `${path}.fieldIds`,
        'a rule that names `fieldIds` is record-scoped; set `scope` to `record`',
      );
    }
    if (fieldIds !== undefined && fieldId !== undefined) {
      fail(
        draftIn,
        `${path}.fieldIds`,
        'a rule names its targets once: `fieldIds` for several, `fieldId` for one, never both',
      );
    }
    if (
      (kind === 'visible' || kind === 'enabled') &&
      fieldId === undefined &&
      fieldIds === undefined
    ) {
      fail(
        draftIn,
        `${path}.fieldIds`,
        `a \`${kind}\` rule names the field it decides in \`fieldId\`, or several in \`fieldIds\``,
      );
    }
    if (scope !== undefined && scope !== 'record' && fieldId === undefined) {
      fail(
        draftIn,
        `${path}.fieldId`,
        `a \`${scope}\`-scoped rule names the field it addresses in \`fieldId\``,
      );
    }
    if (withheldMessageKey !== undefined && draftIn.refusal === undefined) {
      if (message === undefined && messageKey === undefined) {
        fail(
          draftIn,
          `${path}.withheldMessageKey`,
          '`withheldMessageKey` replaces the message when its arguments are withheld, so the rule also states the `message` or `messageKey` it replaces',
        );
      }
      if (params === undefined || Object.keys(params).length === 0) {
        fail(
          draftIn,
          `${path}.params`,
          '`withheldMessageKey` replaces the arguments of the message when they are withheld, so the rule also states the non-empty `params` it replaces',
        );
      }
    }
  }

  if (
    ruleId === undefined ||
    kind === undefined ||
    scope === undefined ||
    expression === undefined ||
    draftIn.refusal !== undefined
  ) {
    return undefined;
  }
  return {
    ruleId,
    kind,
    scope,
    expression,
    ...(note === undefined ? {} : { note }),
    ...(evaluateOn === undefined ? {} : { evaluateOn }),
    ...(severity === undefined ? {} : { severity }),
    ...(fieldId === undefined ? {} : { fieldId }),
    ...(fieldIds === undefined ? {} : { fieldIds }),
    ...(targetFieldId === undefined ? {} : { targetFieldId }),
    ...(message === undefined ? {} : { message }),
    ...(messageKey === undefined ? {} : { messageKey }),
    ...(params === undefined ? {} : { params }),
    ...(withheldMessageKey === undefined ? {} : { withheldMessageKey }),
    ...(referWhen === undefined ? {} : { referWhen }),
    ...(reasons === undefined ? {} : { reasons }),
    ...(overrideFieldId === undefined ? {} : { overrideFieldId }),
    ...(gate === undefined ? {} : { gate }),
    ...(suggests === undefined ? {} : { suggests }),
    ...(testCases === undefined ? {} : { testCases }),
  };
}

/**
 * One rule's edited payload, as the rule editor states it.
 *
 * Every member is the three-state edit `EditFieldSpec` states: absent leaves it, `null` removes it,
 * a value replaces it. The identity members — `ruleId`, `kind`, `scope` — are not here, so the
 * request cannot rename a rule or turn a gate into a validate under one id; a rule whose kind has
 * to change is a second rule with its own id. The wordings reuse `addRule`'s readers, so a gate
 * item or a screen reason is read by the same authority whether it is being added or edited.
 */
export function readEditRule(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): EditRuleSpec | undefined {
  const spec = readRecord(draftIn, value, path, 'a rule edit');
  if (spec === undefined) return undefined;
  onlyMembers(
    draftIn,
    spec,
    [
      'expression',
      'evaluateOn',
      'severity',
      'fieldId',
      'fieldIds',
      'targetFieldId',
      'message',
      'params',
      'withheldMessageKey',
      'referWhen',
      'reasons',
      'overrideFieldId',
      'gate',
      'suggests',
      'testCases',
    ],
    path,
  );
  const expression = hasDefinedOwn(spec, 'expression')
    ? readRuleExpression(draftIn, spec['expression'], `${path}.expression`)
    : undefined;
  const evaluateOn = readOptionalChoice(draftIn, spec, 'evaluateOn', path, EVALUATE_ON);
  const severity = readEditable(spec, 'severity', () =>
    readChoice(draftIn, spec, 'severity', path, RULE_SEVERITIES),
  );
  const fieldId = readEditable(spec, 'fieldId', () =>
    readIdentifier(draftIn, spec, 'fieldId', path),
  );
  const fieldIds = readEditable(spec, 'fieldIds', () =>
    readIdentifierList(draftIn, spec['fieldIds'], `${path}.fieldIds`, '`fieldIds`'),
  );
  const targetFieldId = readEditable(spec, 'targetFieldId', () =>
    readIdentifier(draftIn, spec, 'targetFieldId', path),
  );
  const message = readEditable(spec, 'message', () => readLiteral(draftIn, spec, 'message', path));
  const params = readEditable(spec, 'params', () => readParams(draftIn, spec, path));
  const withheldMessageKey = readEditable(spec, 'withheldMessageKey', () =>
    readMessageKey(draftIn, spec, 'withheldMessageKey', path),
  );
  const referWhen = readEditable(spec, 'referWhen', () =>
    readRuleExpression(draftIn, spec['referWhen'], `${path}.referWhen`),
  );
  const reasons = readEditable(spec, 'reasons', () =>
    readScreenReasons(draftIn, spec['reasons'], `${path}.reasons`),
  );
  const overrideFieldId = readEditable(spec, 'overrideFieldId', () =>
    readIdentifier(draftIn, spec, 'overrideFieldId', path),
  );
  const gate = readEditable(spec, 'gate', () => readGate(draftIn, spec['gate'], `${path}.gate`));
  const suggests = readEditable(spec, 'suggests', () =>
    readSuggestionList(draftIn, spec, 'suggests', path),
  );
  const testCases = readEditable(spec, 'testCases', () =>
    readTestCaseList(draftIn, spec, path, 'testCases'),
  );
  if (draftIn.refusal !== undefined) return undefined;
  const edited: EditRuleSpec = {
    ...(expression === undefined ? {} : { expression }),
    ...(evaluateOn === undefined ? {} : { evaluateOn }),
    ...(severity === undefined ? {} : { severity }),
    ...(fieldId === undefined ? {} : { fieldId }),
    ...(fieldIds === undefined ? {} : { fieldIds }),
    ...(targetFieldId === undefined ? {} : { targetFieldId }),
    ...(message === undefined ? {} : { message }),
    ...(params === undefined ? {} : { params }),
    ...(withheldMessageKey === undefined ? {} : { withheldMessageKey }),
    ...(referWhen === undefined ? {} : { referWhen }),
    ...(reasons === undefined ? {} : { reasons }),
    ...(overrideFieldId === undefined ? {} : { overrideFieldId }),
    ...(gate === undefined ? {} : { gate }),
    ...(suggests === undefined ? {} : { suggests }),
    ...(testCases === undefined ? {} : { testCases }),
  };
  if (Object.keys(edited).length === 0) {
    return fail(
      draftIn,
      path,
      'a rule edit states at least one member to change: `expression`, `evaluateOn`, `severity`, `fieldId`, `fieldIds`, `targetFieldId`, `message`, `params`, `withheldMessageKey`, `referWhen`, `reasons`, `overrideFieldId`, `gate`, `suggests` or `testCases`',
    );
  }
  return edited;
}
