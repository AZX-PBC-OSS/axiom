/**
 * The receipt every evaluation entry checks before it reads an artifact.
 *
 * A `CompiledSchema` is closed and versioned, but the type is erased at run time: a host that
 * rehydrated a stored artifact with `JSON.parse(...) as CompiledSchema`, or that loaded one
 * compiled by a different Expr version, would otherwise be evaluated as v1 and report a verdict
 * the artifact does not mean. That is a correctness failure with a security shape: a `validate`
 * rule whose expression changed meaning between versions decides the wrong thing, and nothing in
 * the report says so. A misspelt `onHide` has the same shape one step quieter — `"exclud"` is
 * read as the `preserve` default, so a hidden value the author meant to drop is exported.
 *
 * The metaschema is the compiler's authority; the runtime cannot run it without pulling the
 * compiler onto a device. So the runtime checks the facts it depends on — the members the
 * contract requires, the shape of each member an entry walks before it decides anything, and the
 * one version this build implements. A member's *contents* stay the compiler's: a rule's
 * expression, a field's primitive and a layout node's text are evaluated against their own
 * contracts downstream, and re-validating them here would put a second copy of the metaschema on
 * every device.
 *
 * A mismatch is a violated invariant, not an expected failure: the host has to fix its storage
 * or its dependency. It throws with the member and the reason so the fix is obvious, and never
 * with a structure it read — a refusal that prints a member's payload can print a hidden value —
 * so anything that is not a scalar is named by its class.
 *
 * **The v1 retention obligation.** This is the one version check every artifact entry passes
 * through. `EXPR-1.1.4` requires a v1 evaluator to remain while v1 artifacts remain in retention,
 * so when `exprVersion: 2` lands this function must accept both versions and the caller must
 * dispatch; it must never widen the v1 path or delete it. The obligation and the evaluator it
 * protects are recorded in `spec/release/expr-retention.json`, and
 * `test/retention/expr-version-retention.test.ts` proves the v1 arm still evaluates a sealed v1
 * artifact and that this build refuses a v2 artifact with the supported version named.
 */

import { ARTIFACT_ROOT_MEMBERS } from '../model/artifact-members.js';
import { isCompositionReport } from '../model/composition.js';
import {
  contextDeclarationProblem,
  formatContextDeclarationProblem,
} from '../model/context-declaration.js';
import { isRecord } from '../model/guards.js';
import { isTier } from '../model/tier.js';
import { AXIOM_VERSION, compareVersions, isVersionText } from '../version.js';

function presentArtifact(compiled: unknown, what: string): object {
  if (typeof compiled !== 'object' || compiled === null || Array.isArray(compiled)) {
    throw new TypeError(`Axiom: the ${what} is not an object`);
  }
  return compiled;
}

/**
 * One member of an untrusted object, read as untrusted data.
 *
 * `Reflect.get` is typed `any`, which would let a member this receipt has not checked flow into
 * a branch as though it had been. Naming the read keeps the answer `unknown`, so every use
 * below narrows it first; the read stays reflective because the property name is constructed
 * from a member list rather than written in the source.
 */
function readMember(target: object, key: string): unknown {
  const value: unknown = Reflect.get(target, key);
  return value;
}

/**
 * How a refusal spells the value it read, without repeating a structure.
 *
 * `JSON.stringify` would run a `toJSON` the artifact carries and would throw on a cycle, a second
 * untrusted-code path inside the check that exists to refuse untrusted artifacts. A string is
 * spelled as JSON so `"2"` stays distinct from `2`; anything else is named by class, which is all
 * an operator needs to know the storage is wrong.
 */
function spell(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(value);
    case 'function':
    case 'symbol':
      return `a ${typeof value}`;
    case 'object':
      return value === null ? 'null' : Array.isArray(value) ? 'a list' : 'an object';
    case 'undefined':
      return 'nothing';
  }
}

/**
 * The list members an artifact states, with the noun each refusal names one entry by.
 *
 * Every entry walks these lists before it decides anything: the fields a record is read against,
 * the rules a report runs, the chrome a presentation draws, the tables a lookup is pinned to. A
 * rehydrated artifact stating `rules: "nope"` or `rules: [null]` therefore failed inside the
 * evaluator with `rules.map is not a function` — a message that names neither the member nor the
 * artifact — and a `fields` list holding a number decided a silent wrong answer, because the
 * declaration it should have carried simply vanished.
 */
const LIST_MEMBERS = [
  ['fields', 'field'],
  ['rules', 'rule'],
  ['layout', 'layout'],
  ['datasets', 'dataset'],
] as const;

function assertMemberList(artifact: object, member: string, noun: string): void {
  const list = readMember(artifact, member);
  if (list === undefined) return;
  if (!Array.isArray(list)) {
    throw new TypeError(
      `Axiom: the artifact states ${member} as ${spell(list)}; this runtime reads a list of objects`,
    );
  }
  for (const item of list) {
    if (isRecord(item)) continue;
    throw new TypeError(
      `Axiom: the artifact states a ${noun} entry that is ${spell(item)}; this runtime reads an object`,
    );
  }
}

/** Refuses an artifact this runtime cannot evaluate, naming the member that failed. */
export function assertArtifactReceipt(compiled: unknown): void {
  const artifact = presentArtifact(compiled, 'artifact');
  const version = readMember(artifact, 'exprVersion');
  if (version !== 1) {
    throw new TypeError(
      version === undefined
        ? 'Axiom: the artifact states no exprVersion; this runtime implements 1'
        : `Axiom: the artifact states exprVersion ${spell(version)}; this runtime implements 1`,
    );
  }
  if (typeof readMember(artifact, 'schemaId') !== 'string') {
    throw new TypeError('Axiom: the artifact states no schemaId');
  }
  const schemaVersion = readMember(artifact, 'schemaVersion');
  if (typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion)) {
    throw new TypeError('Axiom: the artifact states no integer schemaVersion');
  }
  // The metaschema's own lower bound. A zero or negative edition is not one any compiler can
  // emit, so a document stating one came from storage that was edited or written by another
  // producer; evaluating it would report a `schemaVersion` no authority ever issued.
  if (schemaVersion < 1) {
    throw new TypeError(
      `Axiom: the artifact states schemaVersion ${spell(schemaVersion)}; this runtime reads a positive safe integer`,
    );
  }
  // The artifact is closed, as the compiler's contract is. An unknown root member is refused
  // instead of ignored: a member this build does not read may be one a later release added to
  // change what a rule decides, and evaluating around it would answer the wrong question.
  const knownMembers = new Set(ARTIFACT_ROOT_MEMBERS);
  for (const member of Object.keys(artifact)) {
    if (knownMembers.has(member)) continue;
    throw new TypeError(
      `Axiom: the artifact carries ${spell(member)}, which exprVersion 1 does not declare`,
    );
  }
  // The producer stamp is the package-skew refusal. A runtime older than the compiler that made
  // the artifact cannot know the members or semantics that release added, so it refuses by name
  // rather than reading the members it happens to recognise.
  const producerVersion = readMember(artifact, 'producerVersion');
  if (producerVersion !== undefined) {
    if (typeof producerVersion !== 'string' || !isVersionText(producerVersion)) {
      throw new TypeError(
        `Axiom: the artifact states producerVersion ${spell(producerVersion)}; this runtime reads a release version`,
      );
    }
    // Both sides were just proven versions: `isVersionText` above, and `AXIOM_VERSION` is a
    // literal this module imports. `compareVersions` returns `undefined` only when a side does
    // not parse, so that arm is unreachable here; reading it as "not newer" would fail open on a
    // violated invariant, so it throws instead.
    const precedence = compareVersions(producerVersion, AXIOM_VERSION);
    if (precedence === undefined) {
      throw new TypeError(
        `Axiom: producerVersion ${producerVersion} or this runtime's ${AXIOM_VERSION} is not a release version; both were just checked, so this is a violated invariant`,
      );
    }
    if (precedence > 0) {
      throw new TypeError(
        `Axiom: the artifact was produced by Axiom ${producerVersion}, which is newer than this runtime's ${AXIOM_VERSION}; this runtime cannot evaluate it`,
      );
    }
  }
  // The one required list, refused by name before the shared loop reaches it.
  if (!Array.isArray(readMember(artifact, 'fields'))) {
    throw new TypeError('Axiom: the artifact states no field list');
  }
  for (const [member, noun] of LIST_MEMBERS) assertMemberList(artifact, member, noun);
  // The tier-pairing refusal reads the target to tell a device artifact from a server one, so a
  // rehydrated artifact that misspells it must be refused here rather than silently read as the
  // server default — whose server-tier rules would then be credited from stubs.
  const target = readMember(artifact, 'target');
  if (target !== undefined && !isTier(target)) {
    throw new TypeError(
      `Axiom: the artifact states a target outside the two tiers: ${spell(target)}`,
    );
  }
  // The same argument one step quieter: every hiding decision compares this member to `exclude`,
  // so a misspelling is read as `preserve` and a hidden value the author meant to drop travels
  // in the submission.
  const onHide = readMember(artifact, 'onHide');
  if (onHide !== undefined && onHide !== 'preserve' && onHide !== 'exclude') {
    throw new TypeError(
      `Axiom: the artifact states onHide ${spell(onHide)}; this runtime implements "preserve" or "exclude"`,
    );
  }
  // A composition is copied into every report verbatim. A malformed one would seal a version
  // report no configuration ever had, and assembly has no refusal arm to report it from.
  const composition = readMember(artifact, 'composition');
  if (composition !== undefined && !isCompositionReport(composition)) {
    throw new TypeError(
      'Axiom: the artifact states a composition that is not an ordered list of named overlay editions',
    );
  }
  // The declared context roots every context walker reads. A malformed one otherwise reaches
  // those walkers as an unstructured `TypeError` naming neither the member nor the artifact.
  const contextProblem = contextDeclarationProblem(artifact, 'context');
  if (contextProblem !== undefined) {
    throw new TypeError(
      `Axiom: the artifact ${formatContextDeclarationProblem(contextProblem, spell)}`,
    );
  }
}

/** The same receipt for a standalone compiled expression, which states no schema. */
export function assertExpressionReceipt(compiled: unknown): void {
  const expression = presentArtifact(compiled, 'compiled expression');
  const version = readMember(expression, 'exprVersion');
  if (version !== 1) {
    throw new TypeError(
      version === undefined
        ? 'Axiom: the expression states no exprVersion; this runtime implements 1'
        : `Axiom: the expression states exprVersion ${spell(version)}; this runtime implements 1`,
    );
  }
  // The tree is the member every evaluation starts from. A rehydrated expression that misspells
  // it otherwise reports `ENGINE_ERROR` with no path and no member named, which sends a host
  // looking for a fault in the record it evaluated.
  if (!isRecord(readMember(expression, 'expr'))) {
    throw new TypeError('Axiom: the compiled expression states no expression tree');
  }
  const declarations = readMember(expression, 'declarations');
  if (!isRecord(declarations)) {
    throw new TypeError('Axiom: the compiled expression states no declaration table');
  }
  // The members `evaluateExpr` reads off the declaration table, each walked before a decision: a
  // `fields` list is indexed, a `context` declaration supplies roots, and `schemaVersion` becomes
  // the value `context.schema_version` reads. A wrong shape decides a wrong answer rather than a
  // diagnosable failure, so each is refused by the name a host needs to fix its storage.
  const fields = readMember(declarations, 'fields');
  if (fields !== undefined && (!Array.isArray(fields) || !fields.every(isRecord))) {
    throw new TypeError(
      `Axiom: the compiled expression states declarations.fields as ${spell(fields)}; this runtime reads a list of objects`,
    );
  }
  const contextProblem = contextDeclarationProblem(declarations, 'declarations.context');
  if (contextProblem !== undefined) {
    throw new TypeError(
      `Axiom: the compiled expression ${formatContextDeclarationProblem(contextProblem, spell)}`,
    );
  }
  const schemaVersion = readMember(declarations, 'schemaVersion');
  if (
    schemaVersion !== undefined &&
    (typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion) || schemaVersion < 1)
  ) {
    throw new TypeError(
      `Axiom: the compiled expression states declarations.schemaVersion as ${spell(schemaVersion)}; this runtime reads a positive safe integer`,
    );
  }
}
