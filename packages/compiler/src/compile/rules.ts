import { assertNever, compareCodePoints, isRecord } from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  ExprNode,
  LiteralNode,
  RuleGate,
  RuleScope,
  Severity,
} from '@azx-pbc/axiom-runtime';
import type { Compilation } from './compilation.js';
import { warnConditionNeverFires } from './condition-warnings.js';
import { listAt, textAt } from '../document-read.js';
import type { CompiledMessageBinding } from './expression.js';
import { compileExpressionSlot, compileParams } from './expression.js';
import { requireBooleanCondition } from './conditions.js';
import { crossCheckWriterLiteral } from './option-codes.js';
import { rejectTargetMismatch } from './targets.js';
import { compileSuggestions } from './suggestions.js';

/** How a refused condition slot names the rule member that raised it. */
function conditionLabel(kind: string): string {
  switch (kind) {
    case 'validate':
      return 'a validate condition';
    case 'visible':
      return 'a visible condition';
    case 'required':
      return 'a required condition';
    case 'enabled':
      return 'an enabled condition';
    case 'gate':
      return 'a gate condition';
    case 'screen':
      return 'a screen condition';
    default:
      return `a \`${kind}\` condition`;
  }
}

/** One compiled rule with what the cross-checks still need from it. */
export interface CompiledRuleEntry {
  readonly rule: CompiledRule;
  readonly index: number;
  /** The field each message parameter is bound to, where the binding names a declared field. */
  readonly paramFields: ReadonlyMap<string, string>;
  /** The parameters whose own expression was refused, so the message check does not repeat it. */
  readonly paramUnparsed: ReadonlySet<string>;
  /** Each gate item's own message bindings, by the item's position in `gate.items`. */
  readonly gateItems: ReadonlyMap<number, CompiledMessageBinding>;
  /** Each declared screen reason's own message bindings, by the reason's declaration position. */
  readonly screenReasons: ReadonlyMap<number, CompiledMessageBinding>;
  /** Every expression slot the rule carries, path included, for the placement checks. */
  readonly slots: readonly { readonly path: string; readonly node: ExprNode }[];
}

/** A literal a stripped client rule keeps in place of server logic. */
const DEFERRED_STUB: LiteralNode = { kind: 'literal', domain: 'boolean', value: true };

/**
 * One rule compiled into the artifact shape. A slot whose expression was refused is left
 * out so the emitted tree stays metaschema-valid; the document already failed, so nothing
 * is emitted from it.
 */
export function compileRule(
  compilation: Compilation,
  rule: Record<string, unknown>,
  index: number,
): CompiledRuleEntry | undefined {
  const at = `$.rules[${String(index)}]`;
  const ruleId = textAt(rule, 'ruleId');
  const kind = textAt(rule, 'kind');
  const scope = textAt(rule, 'scope');
  const evaluateOn = textAt(rule, 'evaluateOn');
  if (
    ruleId === undefined ||
    kind === undefined ||
    scope === undefined ||
    evaluateOn === undefined
  ) {
    return undefined;
  }

  const slots: { path: string; node: ExprNode }[] = [];
  const itemScope = scope === 'item' ? textAt(rule, 'fieldId') : undefined;
  const fieldId = textAt(rule, 'fieldId');
  const targetFieldId = textAt(rule, 'targetFieldId');
  const slot = compileExpressionSlot(compilation, rule['expr'], `${at}.expr`, itemScope);
  if (slot === undefined) return undefined;
  const expr = slot.node;
  slots.push({ path: `${at}.expr`, node: expr });
  // Every kind but a writer states an outcome: the rule decides whether the record passes, the
  // field is shown, required or enabled, the gate is in force, or the screen refers. A value
  // expression there has no outcome at all, so it is refused where the author wrote it.
  if (kind !== 'compute' && kind !== 'defaultCompute') {
    requireBooleanCondition(compilation, slot, `${at}.expr`, conditionLabel(kind));
    warnConditionNeverFires(compilation, `${at}.expr`, expr, `this \`${kind}\` rule`);
  }
  // The value a writer produces reaches a field's control and the host's wire reader, so an
  // expression of another primitive is a miscompile rather than a runtime coercion.
  // Checked here, where both declarations are in hand. Every scope but
  // `item` names the field its value is written to — a `field`-scope writer its own field, an
  // `array`-scope writer the container it computes — while an `item`-scope
  // writer's `fieldId` names the array whose rows it addresses and `targetFieldId` the
  // member of one row its value is written to.
  if (kind === 'compute' || kind === 'defaultCompute') {
    const writeTarget = scope === 'item' ? targetFieldId : fieldId;
    if (writeTarget !== undefined) {
      rejectTargetMismatch(compilation, writeTarget, slot.type, `${at}.expr`, 'this rule');
      // A writer whose whole value is a literal is the default it states: a code the target
      // field does not declare is a value the control and the wire reader refuse, and the
      // document alone proves it, so it is refused here rather than at the host.
      crossCheckWriterLiteral(
        compilation,
        writeTarget,
        slot.node,
        `${at}.expr`,
        kind === 'defaultCompute' ? 'this `defaultCompute`' : 'this `compute`',
      );
    }
  }

  const params = compileParams(compilation, rule['params'], at, itemScope, slots);

  // Alternatives belong to a verdict, so only a `validate` rule compiles them; the member pass
  // refuses the member on every other kind, and nothing is emitted from a document that failed.
  const suggestions =
    kind === 'validate'
      ? compileSuggestions(compilation, rule['suggests'], `${at}.suggests`, {
          description: `rule \`${ruleId}\``,
          ...(itemScope === undefined ? {} : { itemFieldId: itemScope }),
        })
      : { slots: [] };
  slots.push(...suggestions.slots);

  const referWhenSlot =
    rule['referWhen'] === undefined
      ? undefined
      : compileExpressionSlot(compilation, rule['referWhen'], `${at}.referWhen`, itemScope);
  const referWhen = referWhenSlot?.node;
  if (referWhenSlot !== undefined) {
    requireBooleanCondition(compilation, referWhenSlot, `${at}.referWhen`, 'a screen referWhen');
    slots.push({ path: `${at}.referWhen`, node: referWhenSlot.node });
  }

  let gate: CompiledRule['gate'];
  // Keyed by position rather than by `itemId`: the compiler refuses two items of one gate
  // sharing an id, but a hand-built compiled document can still carry one, and a binding
  // registered against the id would then cross-check one item's message against another item's
  // arguments.
  const gateItems = new Map<number, CompiledMessageBinding>();
  const authoredGate = rule['gate'];
  if (isRecord(authoredGate)) {
    const items = listAt(authoredGate, 'items').flatMap((item, itemIndex) => {
      if (!isRecord(item)) return [];
      const itemId = textAt(item, 'itemId');
      const messageKey = textAt(item, 'messageKey');
      const withheldMessageKey = textAt(item, 'withheldMessageKey');
      const compiledExpr = compileExpressionSlot(
        compilation,
        item['expr'],
        `${at}.gate.items[${String(itemIndex)}].expr`,
        itemScope,
      );
      if (itemId === undefined || messageKey === undefined || compiledExpr === undefined) return [];
      const itemAt = `${at}.gate.items[${String(itemIndex)}]`;
      requireBooleanCondition(compilation, compiledExpr, `${itemAt}.expr`, 'a gate item condition');
      warnConditionNeverFires(compilation, `${itemAt}.expr`, compiledExpr.node, 'this gate item');
      slots.push({ path: `${itemAt}.expr`, node: compiledExpr.node });
      // An item's message arguments are its own: a gate reports one result per item, so the
      // payload of one item's message must be bound by that item.
      const itemParams = compileParams(compilation, item['params'], itemAt, itemScope, slots);
      gateItems.set(itemIndex, itemParams);
      return [
        {
          itemId,
          messageKey,
          expr: compiledExpr.node,
          ...(Object.keys(itemParams.nodes).length === 0 ? {} : { params: itemParams.nodes }),
          // The alternate stands only when the item also states the arguments it replaces: an
          // item whose every argument failed to compile already has its refusal, so adding one
          // for a missing replacement would report the same defect twice.
          ...(withheldMessageKey === undefined || Object.keys(itemParams.nodes).length === 0
            ? {}
            : { withheldMessageKey }),
        },
      ];
    });
    const policy = textAt(authoredGate, 'onReadOnlyError');
    const activeWhenSlot =
      authoredGate['activeWhen'] === undefined
        ? undefined
        : compileExpressionSlot(
            compilation,
            authoredGate['activeWhen'],
            `${at}.gate.activeWhen`,
            itemScope,
          );
    if (activeWhenSlot !== undefined) {
      requireBooleanCondition(
        compilation,
        activeWhenSlot,
        `${at}.gate.activeWhen`,
        'a gate activeWhen',
      );
      slots.push({ path: `${at}.gate.activeWhen`, node: activeWhenSlot.node });
    }
    gate = {
      hard: authoredGate['hard'] === true,
      items,
      ...(activeWhenSlot === undefined ? {} : { activeWhen: activeWhenSlot.node }),
      ...(policy === 'defer' || policy === 'warn' || policy === 'block'
        ? { onReadOnlyError: policy }
        : {}),
    };
  }

  // A screen's declared reasons bind their own message arguments and decide with their own
  // condition, so each is another expression slot of the rule.
  const screenReasons = new Map<number, CompiledMessageBinding>();
  const reasons = listAt(rule, 'reasons').flatMap((reason, reasonIndex) => {
    if (!isRecord(reason)) return [];
    const code = textAt(reason, 'code');
    const messageKey = textAt(reason, 'messageKey');
    const withheldMessageKey = textAt(reason, 'withheldMessageKey');
    const reasonAt = `${at}.reasons[${String(reasonIndex)}]`;
    const compiledWhen = compileExpressionSlot(
      compilation,
      reason['when'],
      `${reasonAt}.when`,
      itemScope,
    );
    if (code === undefined || messageKey === undefined || compiledWhen === undefined) return [];
    requireBooleanCondition(
      compilation,
      compiledWhen,
      `${reasonAt}.when`,
      'a screen reason condition',
    );
    slots.push({ path: `${reasonAt}.when`, node: compiledWhen.node });
    const reasonParams = compileParams(compilation, reason['params'], reasonAt, itemScope, slots);
    screenReasons.set(reasonIndex, reasonParams);
    return [
      {
        code,
        messageKey,
        when: compiledWhen.node,
        ...(Object.keys(reasonParams.nodes).length === 0 ? {} : { params: reasonParams.nodes }),
        ...(withheldMessageKey === undefined || Object.keys(reasonParams.nodes).length === 0
          ? {}
          : { withheldMessageKey }),
      },
    ];
  });

  const testCases = rule['testCases'];
  const severity = textAt(rule, 'severity');
  const messageKey = textAt(rule, 'messageKey');
  const withheldMessageKey = textAt(rule, 'withheldMessageKey');
  const overrideFieldId = textAt(rule, 'overrideFieldId');
  // Author-facing documentation travels with the compiled rule unchanged: it is not a decision,
  // so it stays out of the behaviour identity, but a shipped artifact remains self-describing.
  const note = textAt(rule, 'note');
  // The target list is emitted in code-point order, so two documents that differ only in the
  // order an author listed the same targets share one `ruleHash`.
  const fieldIds: readonly string[] = listAt(rule, 'fieldIds')
    .filter((target): target is string => typeof target === 'string')
    .sort(compareCodePoints);
  const compiled = {
    ruleId,
    kind,
    scope,
    evaluateOn,
    expr,
    ...(severity === undefined ? {} : { severity }),
    ...(fieldId === undefined ? {} : { fieldId }),
    ...(targetFieldId === undefined ? {} : { targetFieldId }),
    ...(fieldIds.length === 0 ? {} : { fieldIds }),
    ...(messageKey === undefined ? {} : { messageKey }),
    ...(Object.keys(params.nodes).length === 0 ? {} : { params: params.nodes }),
    ...(withheldMessageKey === undefined || Object.keys(params.nodes).length === 0
      ? {}
      : { withheldMessageKey }),
    ...(suggestions.suggestions === undefined ? {} : { suggests: suggestions.suggestions }),
    ...(referWhen === undefined ? {} : { referWhen }),
    ...(reasons.length === 0 ? {} : { reasons }),
    ...(overrideFieldId === undefined ? {} : { overrideFieldId }),
    ...(gate === undefined ? {} : { gate }),
    ...(testCases === undefined ? {} : { testCases }),
    ...(note === undefined ? {} : { note }),
  } as CompiledRule;

  return {
    rule: compiled,
    index,
    paramFields: params.paramFields,
    paramUnparsed: params.unparsedParams ?? new Set<string>(),
    gateItems,
    screenReasons,
    slots,
  };
}

/**
 * The identity a stubbed rule keeps: its id, scope, severity, targets and message, plus the
 * deferred marker in place of its expression.
 *
 * Kept apart from the per-kind arms below so a member added to the base travels here once
 * rather than being remembered in eight copies.
 */
interface StubIdentity {
  readonly ruleId: string;
  readonly scope: RuleScope;
  readonly evaluateOn: 'server';
  readonly expr: ExprNode;
  readonly severity?: Severity;
  readonly fieldId?: string;
  readonly targetFieldId?: string;
  readonly messageKey?: string;
  readonly note?: string;
}

function stubIdentity(rule: CompiledRule): StubIdentity {
  return {
    ruleId: rule.ruleId,
    scope: rule.scope,
    evaluateOn: 'server',
    expr: DEFERRED_STUB,
    ...(rule.severity === undefined ? {} : { severity: rule.severity }),
    ...(rule.fieldId === undefined ? {} : { fieldId: rule.fieldId }),
    ...(rule.targetFieldId === undefined ? {} : { targetFieldId: rule.targetFieldId }),
    ...(rule.messageKey === undefined ? {} : { messageKey: rule.messageKey }),
    // A note documents why the rule exists, not what the server checks, so a stubbed client
    // rule keeps it and the shipped artifact stays self-describing.
    ...(rule.note === undefined ? {} : { note: rule.note }),
  };
}

/**
 * The gate a stubbed gate rule keeps: its shape and each item's identity and message, with
 * every condition — the gate's own and each item's — replaced by the deferred marker. An
 * item's message parameters are expressions, so they are stripped with it.
 */
function stubGate(gate: RuleGate): RuleGate {
  return {
    hard: gate.hard,
    ...(gate.onReadOnlyError === undefined ? {} : { onReadOnlyError: gate.onReadOnlyError }),
    items: gate.items.map((item) => ({
      itemId: item.itemId,
      messageKey: item.messageKey,
      expr: DEFERRED_STUB,
    })),
  };
}

/**
 * Replaces one server-tier rule with the stub a client artifact carries.
 *
 * The stub keeps the rule's identity — id, kind, scope, severity, targets, message and the
 * author-facing `note` — and loses everything that states what the server checks: its
 * expression, its message parameters, its screen refer condition and declared reasons, its
 * gate's condition and every gate item's expression, and the alternatives a failing `validate`
 * rule offers. The note stays because it documents why the rule exists rather than what the
 * server checks, so a shipped device artifact remains self-describing; it is presentation to
 * `behaviorHash`, so keeping it changes no identity. An alternative is stripped because its
 * operations and their expressions state server-only logic: a device that carried them would
 * offer a change set the server decided, and would leak the expressions that produced it.
 *
 * Each arm builds one variant, so the compiler proves the members a kind requires and the
 * `assertNever` arm makes a new rule kind a typecheck rather than a member quietly dropped
 * from a cast object.
 */
export function clientStub(rule: CompiledRule): CompiledRule {
  const identity = stubIdentity(rule);
  switch (rule.kind) {
    case 'validate':
      return { ...identity, kind: 'validate', messageKey: rule.messageKey };
    case 'visible':
      return {
        ...identity,
        kind: 'visible',
        ...(rule.fieldIds === undefined ? {} : { fieldIds: rule.fieldIds }),
      };
    case 'enabled':
      return {
        ...identity,
        kind: 'enabled',
        ...(rule.fieldIds === undefined ? {} : { fieldIds: rule.fieldIds }),
      };
    case 'required':
      return { ...identity, kind: 'required' };
    case 'compute':
      return { ...identity, kind: 'compute' };
    case 'defaultCompute':
      return {
        ...identity,
        kind: 'defaultCompute',
        ...(rule.overrideFieldId === undefined ? {} : { overrideFieldId: rule.overrideFieldId }),
      };
    case 'gate':
      return { ...identity, kind: 'gate', gate: stubGate(rule.gate) };
    case 'screen':
      return { ...identity, kind: 'screen' };
    default:
      return assertNever(rule);
  }
}

/**
 * Whether an expression is the deferred marker `clientStub` writes, read from the same literal
 * rather than spelling `true` again: a changed marker changes both the stub and its reading.
 */
function isDeferredExpression(expr: ExprNode): boolean {
  return (
    expr.kind === 'literal' &&
    expr.domain === DEFERRED_STUB.domain &&
    expr.value === DEFERRED_STUB.value
  );
}

/**
 * Whether one rule is the deferred stub a client artifact carries in place of server logic.
 *
 * This is the one reading of the shape `clientStub` constructs, exported so a consumer that must
 * tell a stub from an authored rule — publish readiness, which must never credit a stub's
 * literal as the authored check's branch — asks the producer instead of re-deriving the marker.
 * A rule states a stub when the compiler stripped it: it evaluates on the server, its embedded
 * cases did not travel, its expression is the deferred marker, and a gate's every item is too.
 * An authored rule whose expression happens to be `true` is still an authored rule, and one that
 * kept its cases is not a device stub.
 */
export function isDeferredStub(rule: CompiledRule): boolean {
  if (rule.evaluateOn !== 'server' || rule.testCases !== undefined) return false;
  if (!isDeferredExpression(rule.expr)) return false;
  if (rule.kind !== 'gate') return true;
  return (rule.gate?.items ?? []).every((item) => isDeferredExpression(item.expr));
}
