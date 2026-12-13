/**
 * The rule commands: declaring a rule with its gate, screen reasons and alternatives, editing one
 * member at a time, storing an expression as the compiler reads it, and removing a rule with the
 * primary designation and the catalogue text it held.
 */

import type { DeclaredRuleOrigin } from '@azx-pbc/axiom-compiler';
import { declaredRuleOrigins } from '@azx-pbc/axiom-compiler';
import type { RuleKind } from '@azx-pbc/axiom-runtime';
import { namedMessageKeys } from '../../i18n/message-slots.js';
import { documentIndex } from '../../schema/declarations.js';
import type {
  AuthoringDocument,
  AuthoringGate,
  AuthoringGateItem,
  AuthoringRule,
  AuthoringScreenReason,
  AuthoringSuggestion,
} from '../../schema/document.js';
import {
  authoredField,
  gateItemMessageKey,
  ruleMessageKey,
  screenReasonMessageKey,
} from '../../schema/document.js';
import { representVisual } from '../../visual/represent.js';
import type { RuleExpression } from '../../visual/vocabulary.js';
import type {
  AddRuleCommand,
  AddRuleTestCaseCommand,
  EditRuleCommand,
  EditRuleSpec,
  GateEditSpec,
  SetRuleExprCommand,
  SetRuleNoteCommand,
} from '../commands.js';
import type { PublishedDeclarations } from '../published.js';
import type { AuthoringRefusal } from '../refusals.js';
import { authoringRefusal } from '../refusals.js';
import { buildSuggestions } from './options.js';
import type { ApplyResult, MintedMessage } from './shared.js';
import {
  collidingKey,
  foreignKeyCollision,
  foreignMessageKey,
  refuseAdoptedMessageKey,
  refuseCollision,
  ruleOwnedMessageKeys,
  sameCommandMessageKeyCollision,
  withMintedText,
  withoutUnnamedMessages,
} from './message-keys.js';
import {
  applied,
  editedMember,
  refuse,
  toAuthoringTestCase,
  toAuthoringTestCases,
  withUpdatedField,
} from './shared.js';

export function addRuleToDocument(document: AuthoringDocument, rule: AddRuleCommand): ApplyResult {
  const spec = rule.rule;
  const targets = [
    spec.fieldId,
    spec.targetFieldId,
    spec.overrideFieldId,
    ...(spec.fieldIds ?? []),
  ];
  for (const fieldId of targets) {
    if (fieldId === undefined) continue;
    const target = authoredField(document, fieldId);
    if (target?.field.annotations?.['deprecated'] === true) {
      return refuse(
        'INVALID_STRUCTURE',
        '$.rules',
        `field \`${fieldId}\` is deprecated; a retired field cannot acquire a new rule`,
      );
    }
  }
  if ((document.rules ?? []).some((declared) => declared.ruleId === spec.ruleId)) {
    return refuse(
      'DUPLICATE_ID',
      `$.rules`,
      `rule \`${spec.ruleId}\` is already declared; a rule id is unique across the document`,
    );
  }
  const target = { kind: spec.kind, scope: spec.scope, fieldId: spec.fieldId };
  const stored = storeExpression(document, spec.expression, target);
  if (!stored.ok) return stored;

  const minted: MintedMessage[] = [];
  const textless: string[] = [];
  const withheldClaims: string[] = [];
  // The rule's own slot: the author's when they named one, otherwise the key literal text is
  // minted under. A rule that states neither member stays keyless unless its kind needs a
  // message, which the command parse has already refused.
  const messageKey =
    spec.messageKey ?? (spec.message === undefined ? undefined : ruleMessageKey(spec.ruleId));
  if (messageKey !== undefined) {
    if (spec.message === undefined) textless.push(messageKey);
    else minted.push([messageKey, spec.message]);
  }
  // The withheld alternate is key-only: nothing is written, but the key is a claim like any other
  // slot's. It replaces the arguments above when they are withheld, so the command parse already
  // refused it unless the rule states that message and a non-empty `params` block.
  if (spec.withheldMessageKey !== undefined) withheldClaims.push(spec.withheldMessageKey);

  let gate: AuthoringGate | undefined;
  if (spec.gate !== undefined) {
    const items: AuthoringGateItem[] = [];
    for (const item of spec.gate.items) {
      const itemSource = storeExpression(document, item.expression, target);
      if (!itemSource.ok) return itemSource;
      const itemKey = item.messageKey ?? gateItemMessageKey(spec.ruleId, item.itemId);
      if (item.message === undefined) textless.push(itemKey);
      else minted.push([itemKey, item.message]);
      if (item.withheldMessageKey !== undefined) withheldClaims.push(item.withheldMessageKey);
      items.push({
        itemId: item.itemId,
        expr: itemSource.source,
        messageKey: itemKey,
        ...(item.params === undefined ? {} : { params: item.params }),
        ...(item.withheldMessageKey === undefined
          ? {}
          : { withheldMessageKey: item.withheldMessageKey }),
      });
    }
    const activeWhen =
      spec.gate.activeWhen === undefined
        ? undefined
        : storeExpression(document, spec.gate.activeWhen, target);
    if (activeWhen !== undefined && !activeWhen.ok) return activeWhen;
    gate = {
      items,
      hard: spec.gate.hard,
      ...(activeWhen === undefined || !activeWhen.ok ? {} : { activeWhen: activeWhen.source }),
      ...(spec.gate.onReadOnlyError === undefined
        ? {}
        : { onReadOnlyError: spec.gate.onReadOnlyError }),
    };
  }

  const referWhen =
    spec.referWhen === undefined
      ? undefined
      : storeExpression(document, spec.referWhen, { ...target, kind: 'screen' });
  if (referWhen !== undefined && !referWhen.ok) return referWhen;

  const reasons: AuthoringScreenReason[] = [];
  for (const reason of spec.reasons ?? []) {
    const when = storeExpression(document, reason.when, { ...target, kind: 'screen' });
    if (!when.ok) return when;
    const reasonKey = screenReasonMessageKey(spec.ruleId, reason.code);
    minted.push([reasonKey, reason.message]);
    if (reason.withheldMessageKey !== undefined) withheldClaims.push(reason.withheldMessageKey);
    reasons.push({
      code: reason.code,
      messageKey: reasonKey,
      when: when.source,
      ...(reason.params === undefined ? {} : { params: reason.params }),
      ...(reason.withheldMessageKey === undefined
        ? {}
        : { withheldMessageKey: reason.withheldMessageKey }),
    });
  }

  const builtSuggestions =
    spec.suggests === undefined
      ? undefined
      : buildSuggestions(document, spec.suggests, ruleMessageKey(spec.ruleId), []);
  if (builtSuggestions !== undefined) {
    minted.push(...builtSuggestions.written);
    const sameCommand = sameCommandMessageKeyCollision(minted, builtSuggestions.claimed, textless);
    if (sameCommand !== undefined) return refuseCollision(sameCommand, '$.rules');
    textless.push(...builtSuggestions.claimed);
  }
  // Key-only primaries may deliberately share one sentence, as a gate rule and its item do. An
  // alternate is different: it must not borrow any sibling slot's key, including another
  // alternate's, because its params-less sentence is selected independently of that sibling.
  const mintedKeys = new Set(minted.map(([key]) => key));
  const textlessKeys = new Set(textless);
  const seenWithheld = new Set<string>();
  let withheldCollision: string | undefined;
  for (const key of withheldClaims) {
    if (mintedKeys.has(key) || textlessKeys.has(key) || seenWithheld.has(key)) {
      withheldCollision = key;
      break;
    }
    seenWithheld.add(key);
  }
  if (withheldCollision !== undefined) {
    return refuseCollision({ key: withheldCollision, scope: 'command' }, '$.rules');
  }

  const collision = collidingKey(document, minted);
  if (collision !== undefined) return refuseCollision(collision, '$.rules');
  // A key-only slot has no minted entry for the collision check above. Its name is still a claim:
  // adopting another member's slot would show that member's sentence here and let an edit rewrite it.
  const keyOnlyClaims = [...textless, ...withheldClaims];
  if (keyOnlyClaims.length > 0) {
    const owned = namedMessageKeys(document);
    const adopted = keyOnlyClaims.find(
      (key) => Object.hasOwn(document.messages, key) || owned.has(key),
    );
    if (adopted !== undefined) return refuseAdoptedMessageKey(document, adopted, '$.rules');
  }
  // A validate rule defaults to `block`: the metaschema requires it to state a severity, and a
  // validation that only warns is a deliberate downgrade the author states.
  const severity = spec.severity ?? (spec.kind === 'validate' ? 'block' : undefined);
  const compiled: AuthoringRule = {
    ruleId: spec.ruleId,
    kind: spec.kind,
    scope: spec.scope,
    evaluateOn: spec.evaluateOn ?? 'client',
    expr: stored.source,
    ...(spec.note === undefined ? {} : { note: spec.note }),
    ...(severity === undefined ? {} : { severity }),
    ...(spec.fieldId === undefined ? {} : { fieldId: spec.fieldId }),
    ...(spec.fieldIds === undefined ? {} : { fieldIds: spec.fieldIds }),
    ...(spec.targetFieldId === undefined ? {} : { targetFieldId: spec.targetFieldId }),
    ...(messageKey === undefined ? {} : { messageKey }),
    ...(spec.params === undefined ? {} : { params: spec.params }),
    ...(spec.withheldMessageKey === undefined
      ? {}
      : { withheldMessageKey: spec.withheldMessageKey }),
    ...(referWhen === undefined || !referWhen.ok ? {} : { referWhen: referWhen.source }),
    ...(reasons.length === 0 ? {} : { reasons }),
    ...(spec.overrideFieldId === undefined ? {} : { overrideFieldId: spec.overrideFieldId }),
    ...(gate === undefined ? {} : { gate }),
    ...(builtSuggestions === undefined ? {} : { suggests: builtSuggestions.suggestions }),
    ...(spec.testCases === undefined ? {} : { testCases: toAuthoringTestCases(spec.testCases) }),
  };
  const messages = withMintedText(document, minted);
  if (!messages.ok) return messages;
  return applied({
    ...document,
    rules: [...(document.rules ?? []), compiled],
    messages: messages.messages,
    // A document that declares a gate or a screen designates exactly one; the first one an
    // author adds is the primary until `setPrimary` says otherwise.
    ...(spec.kind === 'gate' && document.primaryGateId === undefined
      ? { primaryGateId: spec.ruleId }
      : {}),
    ...(spec.kind === 'screen' && document.primaryScreenId === undefined
      ? { primaryScreenId: spec.ruleId }
      : {}),
  });
}

/** A new rules list with one rule replaced by id. */
function withUpdatedRule(
  document: AuthoringDocument,
  ruleId: string,
  update: (rule: AuthoringRule) => AuthoringRule,
): readonly AuthoringRule[] | undefined {
  const rules = document.rules ?? [];
  const index = rules.findIndex((rule) => rule.ruleId === ruleId);
  if (index < 0) return undefined;
  return rules.map((rule, at) => (at === index ? update(rule) : rule));
}

export function addRuleTestCaseIn(
  document: AuthoringDocument,
  command: AddRuleTestCaseCommand,
): ApplyResult {
  const rule = (document.rules ?? []).find((declared) => declared.ruleId === command.ruleId);
  if (rule === undefined) {
    // A declaration compiles to a rule the document does not list, but the rule is in the
    // artifact and the author may address it by id: the compiler says which declaration produced
    // it, so the case lands in that declaration's evidence member instead of a rule entry.
    const origin = declaredRuleOrigins(document).find(
      (candidate) => candidate.ruleId === command.ruleId,
    );
    if (origin !== undefined) return addDeclarationTestCaseIn(document, origin, command);
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  if ((rule.testCases ?? []).some((testCase) => testCase.caseId === command.testCase.caseId)) {
    return refuse(
      'DUPLICATE_ID',
      '$.rules',
      `rule \`${command.ruleId}\` already embeds a case \`${command.testCase.caseId}\`; a case id identifies one vector`,
    );
  }
  const rules = withUpdatedRule(document, command.ruleId, (declared) => ({
    ...declared,
    testCases: [...(declared.testCases ?? []), toAuthoringTestCase(command.testCase)],
  }));
  if (rules === undefined) {
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  return applied({ ...document, rules });
}

/**
 * One case appended to the evidence of a declaration-generated rule.
 *
 * The rule has no entry under `rules`, so its evidence lives on the declaration that produced
 * it — the same member the compiler copies onto the rule. The origin is the compiler's, so the
 * store cannot invent a generated rule or guess which member carries its cases.
 */
function addDeclarationTestCaseIn(
  document: AuthoringDocument,
  origin: DeclaredRuleOrigin,
  command: AddRuleTestCaseCommand,
): ApplyResult {
  const authored = authoredField(document, origin.fieldId);
  if (authored === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${origin.fieldId}\` is not declared`);
  }
  const member = origin.evidenceMember;
  const evidence = authored.field[member] ?? [];
  if (evidence.some((testCase) => testCase.caseId === command.testCase.caseId)) {
    return refuse(
      'DUPLICATE_ID',
      origin.path,
      `field \`${origin.fieldId}\` already embeds a case \`${command.testCase.caseId}\` in \`${member}\`; a case id identifies one vector`,
    );
  }
  const fields = withUpdatedField(document, origin.fieldId, (field) => ({
    ...field,
    [member]: [...(field[member] ?? []), toAuthoringTestCase(command.testCase)],
  }));
  if (fields === undefined) {
    return refuse('UNKNOWN_FIELD', '$.fields', `field \`${origin.fieldId}\` is not declared`);
  }
  return applied({ ...document, fields });
}

/** The rule shape a stored expression is read against: which parser reading applies to it. */
interface ExpressionTarget {
  readonly kind: RuleKind;
  readonly scope: 'field' | 'record' | 'array' | 'item';
  /** The array an `item`-scoped rule addresses; absent for every other scope. */
  readonly fieldId?: string | undefined;
}

/** One expression's stored source, or the reason the store declines to store it. */
type StoredExpression =
  | { readonly ok: true; readonly source: string }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

function expressionRefusal(code: AuthoringRefusal['code'], detail: string): StoredExpression {
  return { ok: false, refusal: authoringRefusal(code, '$.rules', detail) };
}

/**
 * The source text one rule expression stores.
 *
 * The source arm stores the bytes it was given, so an advanced formula is never reprinted and a
 * half-typed one is a draft as before. The visual arm is the vocabulary's: the form has to read
 * back from this document at this rule's scope, and its text is the printer's canonical output,
 * which is why the builder owns no second emitter. A `defaultCompute` expression is outside the
 * vocabulary by definition — an author overrides a computed value — so it stores source only.
 */
function storeExpression(
  document: AuthoringDocument,
  expression: RuleExpression,
  target: ExpressionTarget,
): StoredExpression {
  if (expression.mode === 'advanced') return { ok: true, source: expression.source };
  if (target.kind === 'defaultCompute') {
    return expressionRefusal(
      'UNREPRESENTABLE_EXPRESSION',
      'a `defaultCompute` rule states its writer as source; the visual vocabulary has no form for a default writer',
    );
  }
  const represented = representVisual(
    expression.visual,
    documentIndex(document),
    target.scope === 'item' ? target.fieldId : undefined,
  );
  return represented.ok
    ? { ok: true, source: represented.source }
    : expressionRefusal('UNREPRESENTABLE_EXPRESSION', represented.refusal.detail);
}

export function setRuleExprIn(
  document: AuthoringDocument,
  command: SetRuleExprCommand,
): ApplyResult {
  const rules = document.rules ?? [];
  const index = rules.findIndex((rule) => rule.ruleId === command.ruleId);
  const rule = rules[index];
  if (rule === undefined) {
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  const stored = storeExpression(document, command.expression, rule);
  if (!stored.ok) return stored;
  return applied({
    ...document,
    rules: rules.map((declared, at) =>
      at === index ? { ...declared, expr: stored.source } : declared,
    ),
  });
}

export function setRuleNoteIn(
  document: AuthoringDocument,
  command: SetRuleNoteCommand,
): ApplyResult {
  const rules = document.rules ?? [];
  const index = rules.findIndex((rule) => rule.ruleId === command.ruleId);
  if (index < 0) {
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  return applied({
    ...document,
    rules: rules.map((declared, at) =>
      at === index ? { ...declared, note: command.note } : declared,
    ),
  });
}

/** One gate edit's built items, its written texts, and the refusal that stopped it. */
type BuiltGate =
  | {
      readonly ok: true;
      readonly gate: AuthoringGate;
      readonly written: readonly MintedMessage[];
    }
  | { readonly ok: false; readonly refusal: AuthoringRefusal };

function buildGate(
  document: AuthoringDocument,
  rule: AuthoringRule,
  spec: GateEditSpec,
  target: ExpressionTarget,
): BuiltGate {
  const prior = new Map((rule.gate?.items ?? []).map((item) => [item.itemId, item.messageKey]));
  const items: AuthoringGateItem[] = [];
  const written: MintedMessage[] = [];
  for (const item of spec.items) {
    const itemSource = storeExpression(document, item.expression, target);
    if (!itemSource.ok) return itemSource;
    // A stated `messageKey` moves the item to that slot; when omitted, an existing item keeps the
    // key it already files text under, and a new item mints its canonical key from its id.
    const itemKey =
      item.messageKey ?? prior.get(item.itemId) ?? gateItemMessageKey(rule.ruleId, item.itemId);
    if (item.message !== undefined) written.push([itemKey, item.message]);
    items.push({
      itemId: item.itemId,
      expr: itemSource.source,
      messageKey: itemKey,
      ...(item.params === undefined ? {} : { params: item.params }),
      ...(item.withheldMessageKey === undefined
        ? {}
        : { withheldMessageKey: item.withheldMessageKey }),
    });
  }
  let activeWhenSource: string | undefined;
  if (spec.activeWhen !== undefined && spec.activeWhen !== null) {
    const stored = storeExpression(document, spec.activeWhen, target);
    if (!stored.ok) return stored;
    activeWhenSource = stored.source;
  }
  return {
    ok: true,
    gate: {
      items,
      hard: spec.hard,
      ...(activeWhenSource === undefined ? {} : { activeWhen: activeWhenSource }),
      ...(spec.onReadOnlyError === undefined || spec.onReadOnlyError === null
        ? {}
        : { onReadOnlyError: spec.onReadOnlyError }),
    },
    written,
  };
}

/** The target fields an edit states, checked the way `addRule` checks them. */
function retiredTarget(document: AuthoringDocument, rule: EditRuleSpec): string | undefined {
  const targets = [
    rule.fieldId,
    rule.targetFieldId,
    rule.overrideFieldId,
    ...(rule.fieldIds ?? []),
  ];
  for (const fieldId of targets) {
    if (typeof fieldId !== 'string') continue;
    if (authoredField(document, fieldId)?.field.annotations?.['deprecated'] === true)
      return fieldId;
  }
  return undefined;
}

/**
 * One rule after an edit: identity kept, each stated member replaced, `null` removed.
 *
 * A rule's kind, scope and id are not editable — a rule whose behaviour belongs to another kind is
 * a second rule with its own id — so the edit cannot make two rules share an id. The result is
 * still checked for uniqueness: that invariant is what a case, a gate override and a layout step
 * rely on when they name the rule, and a command that could break it must not commit.
 */
export function editRuleIn(document: AuthoringDocument, command: EditRuleCommand): ApplyResult {
  const rules = document.rules ?? [];
  const index = rules.findIndex((rule) => rule.ruleId === command.ruleId);
  const rule = rules[index];
  if (rule === undefined) {
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${command.ruleId}\` is not declared`);
  }
  const spec = command.rule;
  const retired = retiredTarget(document, spec);
  if (retired !== undefined) {
    return refuse(
      'INVALID_STRUCTURE',
      '$.rules',
      `field \`${retired}\` is deprecated; a retired field cannot acquire or change a rule`,
    );
  }
  if (spec.gate !== undefined && rule.kind !== 'gate') {
    return refuse(
      'MALFORMED_COMMAND',
      '$.rules',
      `rule \`${rule.ruleId}\` is a \`${rule.kind}\`; only a \`gate\` rule states \`gate\``,
    );
  }
  if (rule.kind === 'gate' && spec.gate === null) {
    return refuse(
      'MALFORMED_COMMAND',
      '$.rules',
      `rule \`${rule.ruleId}\` is a gate and states its items in \`gate\`; state the gate rather than removing it`,
    );
  }
  if ((spec.reasons !== undefined || spec.referWhen !== undefined) && rule.kind !== 'screen') {
    return refuse(
      'MALFORMED_COMMAND',
      '$.rules',
      `rule \`${rule.ruleId}\` is a \`${rule.kind}\`; only a \`screen\` rule states \`reasons\` or \`referWhen\``,
    );
  }
  if (spec.overrideFieldId !== undefined && rule.kind !== 'defaultCompute') {
    return refuse(
      'MALFORMED_COMMAND',
      '$.rules',
      `rule \`${rule.ruleId}\` is a \`${rule.kind}\`; only a \`defaultCompute\` rule states \`overrideFieldId\``,
    );
  }
  if (spec.fieldIds !== undefined && spec.fieldIds !== null) {
    if (rule.kind !== 'visible' && rule.kind !== 'enabled') {
      return refuse(
        'MALFORMED_COMMAND',
        '$.rules',
        `rule \`${rule.ruleId}\` is a \`${rule.kind}\`; only a \`visible\` or \`enabled\` rule decides \`fieldIds\``,
      );
    }
    if (rule.scope !== 'record') {
      return refuse(
        'MALFORMED_COMMAND',
        '$.rules',
        'a rule that names `fieldIds` is record-scoped; this rule is field-scoped',
      );
    }
  }
  const fieldId = editedMember(rule.fieldId, spec.fieldId);
  const target: ExpressionTarget = { kind: rule.kind, scope: rule.scope, fieldId };
  const expr: StoredExpression =
    spec.expression === undefined
      ? { ok: true, source: rule.expr }
      : storeExpression(document, spec.expression, target);
  if (!expr.ok) return expr;

  const written: MintedMessage[] = [];
  const claimedWithheld: string[] = [];
  const retainedWithheld = new Set<string>();
  const withheldMessageKey = editedMember(rule.withheldMessageKey, spec.withheldMessageKey);
  if (
    rule.withheldMessageKey !== undefined &&
    (spec.withheldMessageKey === undefined || spec.withheldMessageKey === rule.withheldMessageKey)
  ) {
    // Restating the same key leaves the slot retained too: another slot in this edit may not
    // claim it merely because the caller included the unchanged value in the payload.
    retainedWithheld.add(rule.withheldMessageKey);
  }
  if (
    spec.withheldMessageKey !== undefined &&
    spec.withheldMessageKey !== null &&
    spec.withheldMessageKey !== rule.withheldMessageKey
  ) {
    claimedWithheld.push(spec.withheldMessageKey);
  }
  let messageKey = rule.messageKey;
  if (spec.message !== undefined) {
    if (spec.message === null) {
      if (rule.kind === 'validate' || rule.kind === 'gate' || rule.kind === 'screen') {
        return refuse(
          'INVALID_STRUCTURE',
          '$.rules',
          `rule \`${rule.ruleId}\` is a \`${rule.kind}\` and states the text a reader sees; a rule that needs a message keeps its \`messageKey\``,
        );
      }
      messageKey = undefined;
    } else {
      messageKey ??= ruleMessageKey(rule.ruleId);
      written.push([messageKey, spec.message]);
    }
  }

  let gate: AuthoringGate | undefined;
  if (spec.gate !== undefined && spec.gate !== null) {
    const built = buildGate(document, rule, spec.gate, target);
    if (!built.ok) return built;
    gate = built.gate;
    written.push(...built.written);
    const priorItemWithheld = new Map(
      (rule.gate?.items ?? []).map((item) => [item.itemId, item.withheldMessageKey]),
    );
    for (const item of gate.items) {
      if (item.withheldMessageKey === undefined) continue;
      if (item.withheldMessageKey !== priorItemWithheld.get(item.itemId)) {
        claimedWithheld.push(item.withheldMessageKey);
      } else {
        retainedWithheld.add(item.withheldMessageKey);
      }
    }
  } else if (spec.gate === undefined) {
    gate = rule.gate;
    for (const item of gate?.items ?? []) {
      if (item.withheldMessageKey !== undefined) retainedWithheld.add(item.withheldMessageKey);
    }
  }

  const priorReasonKeys = new Map(
    (rule.reasons ?? []).map((reason) => [reason.code, reason.messageKey]),
  );
  let reasons: readonly AuthoringScreenReason[] | undefined;
  if (spec.reasons !== undefined) {
    if (spec.reasons === null) {
      reasons = undefined;
    } else {
      const built: AuthoringScreenReason[] = [];
      const priorReasonWithheld = new Map(
        (rule.reasons ?? []).map((reason) => [reason.code, reason.withheldMessageKey]),
      );
      for (const reason of spec.reasons) {
        const when = storeExpression(document, reason.when, { ...target, kind: 'screen' });
        if (!when.ok) return when;
        const reasonKey =
          priorReasonKeys.get(reason.code) ?? screenReasonMessageKey(rule.ruleId, reason.code);
        written.push([reasonKey, reason.message]);
        if (reason.withheldMessageKey !== undefined) {
          if (reason.withheldMessageKey !== priorReasonWithheld.get(reason.code)) {
            claimedWithheld.push(reason.withheldMessageKey);
          } else {
            retainedWithheld.add(reason.withheldMessageKey);
          }
        }
        built.push({
          code: reason.code,
          messageKey: reasonKey,
          when: when.source,
          ...(reason.params === undefined ? {} : { params: reason.params }),
          ...(reason.withheldMessageKey === undefined
            ? {}
            : { withheldMessageKey: reason.withheldMessageKey }),
        });
      }
      reasons = built;
    }
  } else {
    reasons = rule.reasons;
    for (const reason of reasons ?? []) {
      if (reason.withheldMessageKey !== undefined) retainedWithheld.add(reason.withheldMessageKey);
    }
  }

  let suggests: readonly AuthoringSuggestion[] | undefined;
  const claimedSuggestions: string[] = [];
  if (spec.suggests === undefined) {
    suggests = rule.suggests;
  } else {
    // Both arms are the same malformed command on a rule that can never state a verdict:
    // clearing a list that cannot exist is no more meaningful than stating one.
    if (rule.kind !== 'validate') {
      return refuse(
        'MALFORMED_COMMAND',
        '$.rules',
        `rule \`${rule.ruleId}\` is a \`${rule.kind}\`; only a \`validate\` rule offers alternatives, because the other kinds state a branch rather than a verdict`,
      );
    }
    if (spec.suggests === null) {
      suggests = undefined;
    } else {
      const built = buildSuggestions(
        document,
        spec.suggests,
        ruleMessageKey(rule.ruleId),
        rule.suggests ?? [],
      );
      written.push(...built.written);
      claimedSuggestions.push(...built.claimed);
      suggests = built.suggestions;
    }
  }

  let referWhen = rule.referWhen;
  if (spec.referWhen !== undefined) {
    if (spec.referWhen === null) {
      referWhen = undefined;
    } else {
      const stored = storeExpression(document, spec.referWhen, { ...target, kind: 'screen' });
      if (!stored.ok) return stored;
      referWhen = stored.source;
    }
  }

  // A prior key is reusable only by a slot this edit replaces. Keys belonging to an unchanged
  // slot stay foreign, including a key shared with the slot being edited, so no text is overwritten
  // by accident.
  const protectedKeys = new Set<string>();
  if (spec.message === undefined && rule.messageKey !== undefined) {
    protectedKeys.add(rule.messageKey);
  }
  if (spec.gate === undefined) {
    for (const item of rule.gate?.items ?? []) protectedKeys.add(item.messageKey);
  }
  if (spec.reasons === undefined) {
    for (const reason of rule.reasons ?? []) protectedKeys.add(reason.messageKey);
  }
  // A retained withheld alternate is a slot this edit does not touch, so no text another member
  // writes may take its key.
  for (const key of retainedWithheld) protectedKeys.add(key);
  if (spec.suggests === undefined) {
    for (const suggestion of rule.suggests ?? []) protectedKeys.add(suggestion.labelKey);
  }
  // A slot the edit restates under the key it already held is that slot's own, even when the
  // rule's own message shares it: a key-only rule and its gate item name one sentence, and the
  // edit rewrites the sentence rather than another member's. An item that names a different
  // `messageKey` moves to that new slot instead of restating the prior shared one.
  const priorGateKeys = new Map(
    (rule.gate?.items ?? []).map((item) => [item.itemId, item.messageKey]),
  );
  const restated = new Set<string>();
  for (const item of spec.gate?.items ?? []) {
    const priorKey = priorGateKeys.get(item.itemId);
    if (priorKey !== undefined && (item.messageKey === undefined || item.messageKey === priorKey)) {
      restated.add(priorKey);
    }
  }
  const allowed = new Set(
    ruleOwnedMessageKeys(rule).filter((key) => !protectedKeys.has(key) || restated.has(key)),
  );
  const claimedItems: string[] = [];
  // A gate item may state text and its key together. Only its textless arm is a second claim for
  // the same-command check; the literal arm is already represented in `written`. Both explicitly
  // moved keys and newly minted keys for added items are checked so a new item cannot silently
  // collide with a restated item's existing key or adopt a foreign slot.
  const textlessItems: string[] = [];
  if (spec.gate !== undefined && spec.gate !== null && gate !== undefined) {
    for (const [at, item] of gate.items.entries()) {
      if (item.messageKey === priorGateKeys.get(item.itemId)) continue;
      claimedItems.push(item.messageKey);
      if (spec.gate.items[at]?.message === undefined) textlessItems.push(item.messageKey);
    }
  }
  const priorGateItemKeys = (rule.gate?.items ?? []).map((item) => item.messageKey);
  const adoptedItem = foreignMessageKey(document, priorGateItemKeys, claimedItems);
  if (adoptedItem !== undefined) {
    return refuseAdoptedMessageKey(document, adoptedItem, '$.rules');
  }
  // A newly stated withheld alternate may move a key another alternate slot releases in this
  // edit, but it may not adopt a primary message or alternative label that stays behind.
  const priorWithheldKeys = [
    ...(rule.withheldMessageKey === undefined ? [] : [rule.withheldMessageKey]),
    ...(rule.gate?.items ?? []).flatMap((item) =>
      item.withheldMessageKey === undefined ? [] : [item.withheldMessageKey],
    ),
    ...(rule.reasons ?? []).flatMap((reason) =>
      reason.withheldMessageKey === undefined ? [] : [reason.withheldMessageKey],
    ),
  ];
  const adoptedWithheld = foreignMessageKey(
    document,
    priorWithheldKeys.filter((key) => !retainedWithheld.has(key)),
    claimedWithheld,
  );
  if (adoptedWithheld !== undefined) {
    return refuseAdoptedMessageKey(document, adoptedWithheld, '$.rules');
  }
  if (claimedItems.length > 0 && gate !== undefined) {
    const claimedSet = new Set(claimedItems);
    const seenGateKeys = new Set<string>();
    for (const item of gate.items) {
      if (seenGateKeys.has(item.messageKey) && claimedSet.has(item.messageKey)) {
        return refuseCollision({ key: item.messageKey, scope: 'command' }, '$.rules');
      }
      seenGateKeys.add(item.messageKey);
    }
  }
  // An alternative's slot is the one it already held: a new one may state a free key or a sentence,
  // never the key of another member, even the rule's own message.
  const priorSuggestionKeys = (rule.suggests ?? []).map((suggestion) => suggestion.labelKey);
  const adoptedSuggestion = foreignMessageKey(document, priorSuggestionKeys, claimedSuggestions);
  if (adoptedSuggestion !== undefined) {
    return refuseAdoptedMessageKey(document, adoptedSuggestion, '$.rules');
  }
  const sameCommand = sameCommandMessageKeyCollision(written, claimedSuggestions, [
    ...textlessItems,
    ...claimedWithheld,
  ]);
  if (sameCommand !== undefined) return refuseCollision(sameCommand, '$.rules');
  const collision = foreignKeyCollision(document, written, allowed);
  if (collision !== undefined) return refuseCollision(collision, '$.rules');

  const severity = editedMember(rule.severity, spec.severity);
  if (severity === undefined && rule.kind === 'validate') {
    return refuse(
      'INVALID_STRUCTURE',
      '$.rules',
      `rule \`${rule.ruleId}\` is a \`validate\` rule and states the severity of its verdict; the closed metaschema requires one`,
    );
  }
  const fieldIds = spec.fieldIds === undefined ? rule.fieldIds : (spec.fieldIds ?? undefined);
  const targetFieldId = editedMember(rule.targetFieldId, spec.targetFieldId);
  const params = spec.params === undefined ? rule.params : (spec.params ?? undefined);
  if (withheldMessageKey !== undefined) {
    // The alternate replaces a sentence that has arguments to withhold. A rule whose message or
    // `params` the edit removed cannot keep one.
    if (messageKey === undefined) {
      return refuse(
        'INVALID_STRUCTURE',
        '$.rules',
        `rule \`${rule.ruleId}\` states \`withheldMessageKey\`, which replaces a message when its arguments are withheld; the rule also needs the \`messageKey\` it replaces`,
      );
    }
    if (params === undefined || Object.keys(params).length === 0) {
      return refuse(
        'INVALID_STRUCTURE',
        '$.rules',
        `rule \`${rule.ruleId}\` states \`withheldMessageKey\`, which replaces a message when its arguments are withheld; the rule also needs the non-empty \`params\` it replaces`,
      );
    }
  }
  const overrideFieldId = editedMember(rule.overrideFieldId, spec.overrideFieldId);
  const testCases =
    spec.testCases === undefined
      ? rule.testCases
      : spec.testCases === null
        ? undefined
        : toAuthoringTestCases(spec.testCases);
  const edited: AuthoringRule = {
    ruleId: rule.ruleId,
    kind: rule.kind,
    scope: rule.scope,
    evaluateOn: spec.evaluateOn ?? rule.evaluateOn,
    expr: expr.source,
    // A note documents why the rule exists, so an edit of any other member keeps it.
    ...(rule.note === undefined ? {} : { note: rule.note }),
    ...(severity === undefined ? {} : { severity }),
    ...(fieldId === undefined ? {} : { fieldId }),
    ...(fieldIds === undefined ? {} : { fieldIds }),
    ...(targetFieldId === undefined ? {} : { targetFieldId }),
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
  const nextRules = rules.map((declared, at) => (at === index ? edited : declared));
  const ids = nextRules.map((declared) => declared.ruleId);
  if (new Set(ids).size !== ids.length) {
    return refuse('DUPLICATE_ID', '$.rules', 'the edit would declare two rules under one id');
  }
  const messages = withMintedText(document, written);
  if (!messages.ok) return messages;
  const nextDocument: AuthoringDocument = {
    ...document,
    rules: nextRules,
    messages: messages.messages,
  };
  // A key another declaration or rule still names is not this edit's to remove, even when the
  // rule owned it too: two slots may share one catalogue entry in a hand-authored document.
  return applied({
    ...nextDocument,
    messages: withoutUnnamedMessages(nextDocument, ruleOwnedMessageKeys(rule)),
  });
}

/** One rule removed, with its own texts and the primary designation it held. */
export function removeRuleIn(
  document: AuthoringDocument,
  ruleId: string,
  published: PublishedDeclarations,
): ApplyResult {
  const rules = document.rules ?? [];
  const rule = rules.find((declared) => declared.ruleId === ruleId);
  if (rule === undefined) {
    return refuse('UNKNOWN_RULE', '$.rules', `rule \`${ruleId}\` is not declared`);
  }
  if (published.rules.has(ruleId)) {
    return refuse(
      'PUBLISHED_FIELD',
      '$.rules',
      `rule \`${ruleId}\` is published; a rule id is permanent, so a published rule is edited rather than removed`,
    );
  }
  const nextRules = rules.filter((declared) => declared.ruleId !== ruleId);
  const nextOfKind = (kind: 'gate' | 'screen'): string | undefined =>
    nextRules.find((declared) => declared.kind === kind)?.ruleId;
  const {
    primaryGateId: priorGate,
    primaryScreenId: priorScreen,
    rules: _priorRules,
    ...rest
  } = document;
  const primaryGateId = priorGate === ruleId ? nextOfKind('gate') : priorGate;
  const primaryScreenId = priorScreen === ruleId ? nextOfKind('screen') : priorScreen;
  const nextDocument: AuthoringDocument = {
    ...rest,
    ...(nextRules.length === 0 ? {} : { rules: nextRules }),
    ...(primaryGateId === undefined ? {} : { primaryGateId }),
    ...(primaryScreenId === undefined ? {} : { primaryScreenId }),
  };
  return applied({
    ...nextDocument,
    messages: withoutUnnamedMessages(nextDocument, ruleOwnedMessageKeys(rule)),
  });
}
