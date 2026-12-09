import { isRuleKind, RULE_KINDS } from '@azx-pbc/axiom-runtime';
import type { CompiledMessage, ExprNode, RuleKind } from '@azx-pbc/axiom-runtime';
import { closestNames } from '../expr/suggest.js';
import { gateFoldDetail } from '../expr/typecheck/gate-folds.js';
import { boundedDiagnosticLabel, boundedDiagnosticList } from '../expr/values/code-points.js';
import { argumentsOf, selectBranches } from '../messages/compile.js';
import { messageKeyUses } from '../messages/slots.js';
import type { Compilation } from './compilation.js';
import { refuse } from './compilation.js';
import type { CompiledMessageBinding } from './expression.js';
import {
  bindsArtifactVersion,
  describeTargets,
  digestTargets,
  hashComparisons,
  sameTargets,
} from './hashes.js';
import { crossCheckOptionCodes } from './option-codes.js';
import { noBlockingKinds, ruleReferences, ruleReferenceUses, stepFoldCalls } from './references.js';
import type { CompiledRuleEntry } from './rules.js';

/** The rule kinds `rule_ok` and `no_blocking` may appear in. */
const GATE_KIND: RuleKind = 'gate';

/** One message a rule or a gate item raises, with the arguments that declaration binds. */
export interface MessageUse {
  readonly key: string;
  readonly path: string;
  /** The rule, gate item or option that binds the arguments, named in a refusal. */
  readonly owner: string;
  readonly binding: CompiledMessageBinding;
  /**
   * The member the owner binds the arguments in, as the repair spells it. Defaults to `params`,
   * which is the block a rule, gate item, screen reason and layout node carry; an option's reason
   * message is bound by `unavailableParams` instead.
   */
  readonly member?: string;
}

/** The message entries one message key declares, in every locale. */
function compiledMessages(compilation: Compilation, key: string): readonly CompiledMessage[] {
  const entry = Object.hasOwn(compilation.messages, key) ? compilation.messages[key] : undefined;
  if (entry === undefined) return [];
  return Object.values(entry).flatMap((value) => (typeof value === 'string' ? [] : [value]));
}

/**
 * A `digest(...)` that verifies a stored signature must bind the targets that signature
 * declares.
 *
 * The artifact states a signature's coverage once, on the mandatory `covers` list of the
 * `signature_capture` field, and the expression that checks a stored signature recomputes the
 * same binding. A list that names other targets would let a signature verify over values the
 * artifact does not say it covers, so a `digest` and a read of a signature's `dataHash` in
 * one slot are compared here. A signature field carries no coverage only in an artifact this
 * compiler did not produce, and that too is refused rather than skipped. A `digest` in a slot
 * that reads no signature is not a signature's coverage, and is left to its own rule.
 */
function crossCheckSignatureCoverage(compilation: Compilation, path: string, node: ExprNode): void {
  const comparisons = hashComparisons(node);
  if (comparisons.length === 0) return;
  // One refusal per signature, not per comparison: two bad comparisons for one signer state
  // one defect.
  const reported = new Set<string>();
  for (const { digest, signer } of comparisons) {
    if (reported.has(signer)) continue;
    const covers = compilation.signatureCovers.get(signer);
    if (covers === undefined) {
      // Unreachable for a document this compiler admitted: `covers` is mandatory on every
      // `signature_capture`, and a `dataHash` is only an intrinsic member of one. It is still
      // refused rather than skipped, because "no declared coverage" is exactly the state a
      // verification must not accept — a comparison against an absent declaration would pass
      // while nothing stated which targets it covered.
      reported.add(signer);
      refuse(
        compilation,
        'SIGNATURE_COVERAGE',
        path,
        `this expression compares the stored \`dataHash\` of \`${signer}\`, but no \`signature_capture\` field declares the coverage it binds; state the fields and context roots this signature binds in a \`covers\` list`,
      );
      continue;
    }
    if (digest === undefined) {
      reported.add(signer);
      refuse(
        compilation,
        'SIGNATURE_COVERAGE',
        path,
        `this expression compares the stored \`dataHash\` of signature field \`${signer}\` but recomputes no \`digest\` beside it; the binding has to be recomputed where it is compared, or nothing states which targets the compared value covers`,
      );
      continue;
    }
    const targets = digestTargets(digest);
    if (targets === undefined || !sameTargets(targets, covers)) {
      reported.add(signer);
      refuse(
        compilation,
        'SIGNATURE_COVERAGE',
        path,
        `signature field \`${signer}\` declares [${covers.map((id) => `\`${id}\``).join(', ')}], but this expression's \`digest\` binds ${
          targets === undefined ? 'no computable target list' : describeTargets([targets])
        }; coverage is declared once on the field, so the digest that verifies the signature must bind the same targets in the same order`,
      );
      continue;
    }
    // A rule reads the values the artifact evaluates, so it can only re-derive a binding at the
    // artifact's own version. A digest bound to the signature's recorded version would compare a
    // value binding computed from current values against a version other values were recorded
    // at; a stored record is verified from the values it was recorded with instead, through the
    // catalogue (`verifySignature`), not by a rule in the current artifact.
    if (bindsArtifactVersion(digest)) continue;
    reported.add(signer);
    refuse(
      compilation,
      'SIGNATURE_COVERAGE',
      path,
      `the \`digest\` that verifies signature field \`${signer}\` does not bind \`context.schema_version\`; a rule recomputes at the artifact's own version, and a binding to the signature's recorded version would accept a signature signed against another artifact version`,
    );
  }
}

/**
 * The expression-wide checks one slot earns wherever it appears: signature coverage, plus the
 * gate-only placement and referential integrity of `rule_ok` and `no_blocking`, and the step
 * ids the three step folds name. Layout passes no rule kind, so those built-ins are refused
 * there just as they are outside a gate rule.
 */
export function crossCheckExpression(
  compilation: Compilation,
  path: string,
  node: ExprNode,
  ruleKind: RuleKind | undefined,
  targetIds: ReadonlySet<string>,
): void {
  crossCheckSignatureCoverage(compilation, path, node);
  const uses = ruleReferenceUses(node);
  if (uses.length > 0 && ruleKind !== GATE_KIND) {
    refuse(compilation, 'RULE_REFERENCE', path, gateFoldDetail(uses.map((use) => use.op)));
    return;
  }
  for (const call of noBlockingKinds(node)) {
    const [kindNode] = call.kind === 'call' ? call.args : [];
    const kind =
      kindNode?.kind === 'literal' && typeof kindNode.value === 'string'
        ? kindNode.value
        : undefined;
    if (kind !== undefined && isRuleKind(kind)) continue;
    refuse(
      compilation,
      'UNKNOWN_IDENTIFIER',
      path,
      `\`no_blocking\` names \`${kind === undefined ? 'a value' : boundedDiagnosticLabel(kind)}\`, which is not a rule kind; write one of ${RULE_KINDS.join(', ')}`,
    );
  }
  for (const target of ruleReferences(node)) {
    if (compilation.ruleIds.has(target)) continue;
    refuse(
      compilation,
      'UNKNOWN_IDENTIFIER',
      path,
      `\`rule_ok\` names rule \`${boundedDiagnosticLabel(target)}\`, which this schema does not declare; name a declared \`ruleId\`, or add the rule this gate should read`,
      { suggestions: closestNames(target, [...compilation.ruleIds]) },
    );
  }
  // The step folds name a layout step, and the engine refuses an undeclared id by turning the
  // gate item `UNKNOWN` at run time. The layout is known here, so the same answer is a compile
  // diagnostic at the expression that asked.
  for (const call of stepFoldCalls(node)) {
    if (call.kind !== 'call') continue;
    const [stepNode] = call.args;
    const stepId =
      stepNode?.kind === 'literal' && typeof stepNode.value === 'string'
        ? stepNode.value
        : undefined;
    if (stepId === undefined || targetIds.has(stepId)) continue;
    refuse(
      compilation,
      'UNKNOWN_IDENTIFIER',
      path,
      `\`${call.op}\` names \`${boundedDiagnosticLabel(stepId)}\`, which this layout does not declare; name a declared \`stepId\` or layout \`sectionId\`, or add the step the fold should read`,
      { suggestions: closestNames(stepId, [...targetIds]) },
    );
  }
}

/**
 * The cross-checks between a compiled rule, the message it raises and the fields it binds:
 * `rule_ok`/`no_blocking` are admitted only inside a gate rule, every rule
 * they name exists, every message argument is bound by the rule
 * and every `select` branch of a bound option field is one of its codes.
 * A `digest(...)` that verifies a signature is also checked against the coverage that
 * signature declares.
 */
export function crossCheckRule(
  compilation: Compilation,
  entry: CompiledRuleEntry,
  messageKeys: readonly MessageUse[],
  targetIds: ReadonlySet<string>,
): void {
  const itemFieldId = entry.rule.scope === 'item' ? entry.rule.fieldId : undefined;
  for (const slot of entry.slots) {
    crossCheckExpression(compilation, slot.path, slot.node, entry.rule.kind, targetIds);
    crossCheckOptionCodes(compilation, slot.path, slot.node, itemFieldId);
  }

  for (const use of messageKeys) crossCheckMessageBinding(compilation, use);
}

/**
 * One message use against the arguments its owner binds: every interpolation is bound, and every
 * `select` branch a bound option field can take is one of its declared codes.
 *
 * Exported because a layout chrome message (`titleKey`, `textKey`) is bound by the layout node's
 * own `params` block rather than by a rule, and one authority for the check keeps the two
 * declarations reporting the same cause the same way.
 */
export function crossCheckMessageBinding(compilation: Compilation, use: MessageUse): void {
  const messages = compiledMessages(compilation, use.key);
  if (messages.length === 0) return;
  // One refusal per cause, not per locale entry: a message key carries one entry per locale and
  // every entry has to bind the same arguments, so reporting the same unbound name once per
  // locale would bury the cause in repetition.
  const unbound = new Set<string>();
  const selects = new Map<string, Set<string>>();
  for (const message of messages) {
    for (const name of argumentsOf(message.nodes)) {
      // A parameter whose own expression was refused is already reported at its slot. Calling
      // it unbound too would state a second defect the author does not have.
      if (use.binding.unparsedParams?.has(name) === true) continue;
      if (!Object.hasOwn(use.binding.nodes, name)) unbound.add(name);
    }
    for (const [name, branches] of selectBranches(message.nodes)) {
      const declared = selects.get(name) ?? new Set<string>();
      for (const branch of branches) declared.add(branch);
      selects.set(name, declared);
    }
  }
  const keyLabel = boundedDiagnosticLabel(use.key);
  const member = use.member ?? 'params';
  for (const name of unbound) {
    // The name alone leaves the shape of the block to guesswork, and a plural's argument is the
    // one an author most often assumes the runtime supplies. The block is an object whose every
    // member is one interpolated name bound to an expression, so the example spells that pair
    // with the name this message actually interpolates.
    const nameLabel = boundedDiagnosticLabel(name);
    const repair =
      nameLabel === name
        ? `bind the interpolated name there, for example \`"${name}": "f_${name}"\`, or remove \`{${name}}\` from the message`
        : 'bind the interpolated name there, or remove that placeholder from the message';
    refuse(
      compilation,
      'MESSAGE_BINDING',
      use.path,
      `message \`${keyLabel}\` interpolates \`${nameLabel}\`, which ${use.owner} does not bind; \`${member}\` holds one member per interpolated name, valued by the field path or expression that supplies it: ${repair}`,
    );
  }
  for (const [name, branches] of selects) {
    // An unbound argument is already refused above; refusing it again for being a `select`
    // would state the same defect twice.
    if (!Object.hasOwn(use.binding.nodes, name)) continue;
    const fieldId = use.binding.paramFields.get(name);
    if (fieldId === undefined) {
      // Bound to an expression or a context root: the domain is not a field's declared
      // options, and refusing it would narrow a capability the language already admits. The
      // `other` branch keeps a value outside the written branches renderable.
      continue;
    }
    const nameLabel = boundedDiagnosticLabel(name);
    const codes = compilation.options.get(fieldId);
    if (codes === undefined) {
      // A dynamic domain is real but not enumerable at compile time; a field with neither
      // static options nor a source declares no domain at all, which is the defect.
      if (compilation.dynamicOptions.has(fieldId)) continue;
      refuse(
        compilation,
        'MESSAGE_BINDING',
        use.path,
        `message \`${keyLabel}\` selects on \`${nameLabel}\`, which ${use.owner} binds to \`${fieldId}\`, and that field declares neither \`options\` nor \`optionSource\`; a \`select\` needs a closed or declared option domain`,
      );
      continue;
    }
    const unknown = [...branches].filter((branch) => !codes.includes(branch));
    if (unknown.length === 0) continue;
    refuse(
      compilation,
      'MESSAGE_BINDING',
      use.path,
      `message \`${keyLabel}\` selects on \`${nameLabel}\`, which ${use.owner} binds to \`${fieldId}\`; ${boundedDiagnosticList(unknown)} ${
        unknown.length === 1 ? 'is not a declared option' : 'are not declared options'
      } of that field`,
    );
  }
}

/**
 * The messages a params-less slot names, refused when they interpolate anything.
 *
 * A label, a help text, a placeholder, a title or a layout text is stated presentation: its
 * slot declares no `params`, so nothing binds an argument and a `{param}` (or a `plural`'s
 * count) would be a missing argument on every record — a runtime `ENGINE_ERROR` instead of a
 * publish-time answer. The slot table is the one list of which members those are.
 *
 * A slot whose owner binds arguments is not checked here: the rule or gate-item compile
 * already refuses an argument that declaration does not bind, and it can name the declaration.
 */
export function crossCheckParamslessMessages(
  compilation: Compilation,
  document: Record<string, unknown>,
): void {
  for (const use of messageKeyUses(document)) {
    if (use.params !== 'none') continue;
    crossCheckParamslessMessage(compilation, use);
  }
}

/**
 * One params-less message use: every interpolation is refused because the slot has no binding.
 *
 * Exported beside the binding check because a layout `titleKey` or `textKey` is params-bearing
 * only when its node carries a `params` block; the layout compile decides which of the two
 * checks a node earns, and both must state the cause the same way.
 */
export function crossCheckParamslessMessage(
  compilation: Compilation,
  use: { readonly key: string; readonly path: string },
): void {
  // One refusal per argument, not per locale entry: the slot has no binding whichever
  // locale states the text, and the same cause reported once per locale is noise.
  const unbound = new Set<string>();
  for (const message of compiledMessages(compilation, use.key)) {
    for (const name of argumentsOf(message.nodes)) unbound.add(name);
  }
  const keyLabel = boundedDiagnosticLabel(use.key);
  for (const name of unbound) {
    refuse(
      compilation,
      'MESSAGE_BINDING',
      use.path,
      `message \`${keyLabel}\` interpolates \`${boundedDiagnosticLabel(name)}\`, and this slot declares no \`params\` to bind it; a params-less message is rendered as authored, so declare it without arguments`,
    );
  }
}
