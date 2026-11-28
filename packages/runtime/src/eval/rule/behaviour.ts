import { canonicalHash } from '../../canonical/jcs.js';
import { compareCodePoints } from '../../expr/strings.js';
import { AxiomError } from '../../model/errors.js';
import type {
  CompiledField,
  CompiledRule,
  CompiledSuggestion,
  FieldOption,
  GateItemDeclaration,
  RuleGate,
  ScreenReasonDeclaration,
} from '../../model/types.js';
import type { CompiledSchema } from '../../model/schema.js';

/**
 * The members each declaration site states as presentation, never what it decides.
 *
 * The projection is by inclusion: every member of a compiled artifact is behaviour unless its
 * own declaration site names it here. That direction is deliberate — forgetting to exclude a
 * presentation member is visible and caught by the totality test, while forgetting to include a
 * behavioural one would silently weaken the pin, and a revision taken last year has to stay
 * reproducible next year.
 *
 * A list belongs to a *site*, not to a name. The same spelling is presentation at one
 * declaration and data at another: `titleKey` names a message a document shows, but it is also a
 * legal message argument name, and a record value may carry any member at all. Matching by name
 * at every depth dropped those, so two artifacts that interpolated different fields into one
 * message shared a `behaviorHash` — the invisible weakening this projection exists to prevent
 * (`CANON-3.1.2`).
 */
const SCHEMA_PRESENTATION = [
  'layout',
  'messages',
  'locales',
  'defaultLocale',
  'titleKey',
  // The root designation says which section a caller acts on when it names none, and the rule
  // clauses call that a presentation decision: re-designating the primary changes the report
  // and leaves every recorded approval valid (`RULES-2.1.13`, `RULES-5.1.2`).
  'primaryGateId',
  'primaryScreenId',
] as const satisfies readonly (keyof CompiledSchema)[];

/**
 * A rule's embedded vectors are authoring evidence and its `note` is author-facing
 * documentation; neither is a decision the artifact makes. Excluding the note here is what lets
 * an author annotate a rule without moving a decision, a report or a seal.
 */
const RULE_PRESENTATION = ['testCases', 'note'] as const satisfies readonly (keyof CompiledRule)[];

const FIELD_PRESENTATION = [
  'labelKey',
  'descriptionKey',
  'placeholderKey',
  // The authored `rowsFrom` text names the expression in a blocker; the AST decides the count.
  'rowsFromSource',
  // A bound reaches the renderer as a hint; the decision is the generated `validate` rule, so
  // carrying the number on the field must not move `behaviorHash` (`MODEL-2.1.16`).
  'minimum',
  'maximum',
  'step',
] as const satisfies readonly (keyof CompiledField)[];

/** An option's label is presentation; its code and deprecation are not. */
const OPTION_PRESENTATION = ['labelKey'] as const satisfies readonly (keyof FieldOption)[];

/**
 * An alternative's label names it for a reader; the operations are what applying it does.
 *
 * The label is presentation at both sites that state an alternative, so rewriting a
 * suggestion's sentence moves neither `behaviorHash` nor `ruleHash`, exactly as relabelling an
 * option does not move the domain it offers.
 */
const SUGGESTION_PRESENTATION = [
  'labelKey',
] as const satisfies readonly (keyof CompiledSuggestion)[];

/** The members no declaration site states as presentation. */
const NO_PRESENTATION: ReadonlySet<string> = new Set<string>();

const RULE_PRESENTATION_SET: ReadonlySet<string> = new Set<string>(RULE_PRESENTATION);
const FIELD_PRESENTATION_SET: ReadonlySet<string> = new Set<string>(FIELD_PRESENTATION);
const OPTION_PRESENTATION_SET: ReadonlySet<string> = new Set<string>(OPTION_PRESENTATION);
const SUGGESTION_PRESENTATION_SET: ReadonlySet<string> = new Set<string>(SUGGESTION_PRESENTATION);

/** The artifact members the payload states separately or not at all. */
const ARTIFACT_EXCLUSIONS: ReadonlySet<string> = new Set<string>([
  ...SCHEMA_PRESENTATION,
  // The rules are stated by the sorted `(ruleId, ruleHash)` pairs, not twice.
  'rules',
  // The target names the tier the artifact was packaged for, not a decision it makes. Two
  // artifacts that decide the same record the same way share a `behaviorHash` whether they run
  // on a device or a server; where a target changes what the artifact carries (a stub in place
  // of a server rule, a stripped case payload), the rules themselves already hash differently.
  'target',
  // The producer stamp names the release that wrote the bytes, not what they decide. Hashing it
  // would move every artifact's behaviour identity on a patch release that changed no rule, and
  // a seven-year-old report could no longer be reproduced from the artifact it names.
  'producerVersion',
]);

/**
 * One declaration's own members, with the members its site states as presentation left out.
 *
 * Nested declarations are copied as they are; a caller whose member is itself a declaration
 * replaces it with that declaration's own projection. Everything not named is behaviour by
 * default, and `ownMember` reads a member without an index signature so no cast carries the
 * tree into the projection.
 */
function declaration(value: object, presentation: ReadonlySet<string>): Record<string, unknown> {
  const projected: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (presentation.has(key)) continue;
    projected[key] = ownMember(value, key);
  }
  return projected;
}

/** One own member of a declaration, read by descriptor so the type needs no index signature. */
function ownMember(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor === undefined ? undefined : descriptor.value;
}

/** A declaration list of fields, in `fieldId` order, so where a declaration sits is not behaviour. */
function projectFieldList(fields: readonly CompiledField[]): readonly Record<string, unknown>[] {
  return [...fields]
    .sort((left, right) => compareCodePoints(left.fieldId, right.fieldId))
    .map(projectField);
}

function projectField(field: CompiledField): Record<string, unknown> {
  const projected = declaration(field, FIELD_PRESENTATION_SET);
  if (field.fields !== undefined) projected['fields'] = projectFieldList(field.fields);
  if (field.options !== undefined) projected['options'] = field.options.map(projectOption);
  return projected;
}

function projectOption(option: FieldOption): Record<string, unknown> {
  const projected = declaration(option, OPTION_PRESENTATION_SET);
  // An alternative's operations are behaviour and its label is presentation, so the list is
  // projected at its own site rather than carried as opaque data.
  if (option.suggests !== undefined) projected['suggests'] = option.suggests.map(projectSuggestion);
  return projected;
}

function projectSuggestion(suggestion: CompiledSuggestion): Record<string, unknown> {
  return declaration(suggestion, SUGGESTION_PRESENTATION_SET);
}

function projectRule(rule: CompiledRule): Record<string, unknown> {
  const projected = declaration(rule, RULE_PRESENTATION_SET);
  if (rule.gate !== undefined) projected['gate'] = projectGate(rule.gate);
  if (rule.kind === 'screen' && rule.reasons !== undefined) {
    projected['reasons'] = rule.reasons.map(projectReason);
  }
  if (rule.suggests !== undefined) projected['suggests'] = rule.suggests.map(projectSuggestion);
  // `params` is a message's argument binding: its member names are the message's argument
  // names, so it stays opaque data and is never read as a member of a declaration.
  return projected;
}

function projectGate(gate: RuleGate): Record<string, unknown> {
  const projected = declaration(gate, NO_PRESENTATION);
  // A hand-built artifact may state no item list; the member is then absent rather than an
  // empty list hashed in its place, which is what the projection of a missing member means.
  if (Array.isArray(gate.items)) projected['items'] = gate.items.map(projectGateItem);
  return projected;
}

function projectGateItem(item: GateItemDeclaration): Record<string, unknown> {
  return declaration(item, NO_PRESENTATION);
}

function projectReason(reason: ScreenReasonDeclaration): Record<string, unknown> {
  return declaration(reason, NO_PRESENTATION);
}

/** The artifact's behaviour members, with `rules` left to the hashed pairs beside them. */
function projectArtifact(compiled: CompiledSchema): Record<string, unknown> {
  const projected = declaration(compiled, ARTIFACT_EXCLUSIONS);
  // A record's member list is projected at its own site. An artifact that states none keeps the
  // member absent rather than hashing an empty list in its place.
  if (Array.isArray(compiled.fields)) projected['fields'] = projectFieldList(compiled.fields);
  return projected;
}

/** One rule's behaviour identity. */
export interface RuleBehaviour {
  readonly ruleId: string;
  readonly ruleHash: string;
}

/** A compiled artifact's behaviour identity. */
export interface ArtifactBehaviour {
  /** What the artifact does, independent of how it presents itself. */
  readonly behaviorHash: string;
  /** Every rule's hash in declaration order, so a caller names the rules that differ. */
  readonly rules: readonly RuleBehaviour[];
}

/** Every rule's rule hash, keyed by the rule object the caller holds. */
export function ruleHashesOf(compiled: CompiledSchema): Map<CompiledRule, string> {
  const hashes = new Map<CompiledRule, string>();
  for (const rule of compiled.rules ?? []) {
    hashes.set(rule, canonicalHash(projectRule(rule)));
  }
  return hashes;
}

/**
 * The behaviour identity built from hashes a caller already derived. Hashing a rule is a
 * defensive walk plus SHA-256, so a caller that needs both the per-rule hashes and the
 * artifact's own passes its map in rather than deriving the same hashes a second time.
 *
 * The payload is the artifact's non-presentation members plus the sorted `(ruleId, ruleHash)`
 * pairs. Keeping the pairs means a revision diff names the rules that moved instead of
 * reporting one opaque digest, and every other member — fields, their options and row keys,
 * context roots, datasets, money domains, hiding policy, signature coverage, a rule's message
 * bindings — participates because it is not presentation, not because a list here remembered to
 * say so.
 */
export function behaviourOf(
  compiled: CompiledSchema,
  ruleHashes: ReadonlyMap<CompiledRule, string>,
): ArtifactBehaviour {
  const rules = compiled.rules ?? [];
  const hashOf = (rule: CompiledRule): string => {
    const hash = ruleHashes.get(rule);
    if (hash === undefined) {
      throw new AxiomError('ENGINE_ERROR', `rule ${rule.ruleId} has no recorded hash`, rule.ruleId);
    }
    return hash;
  };
  const artifact = projectArtifact(compiled);
  const hashedRules = rules
    .map((rule) => ({ ruleId: rule.ruleId, ruleHash: hashOf(rule) }))
    .sort((a, b) => compareCodePoints(a.ruleId, b.ruleId));
  return {
    behaviorHash: canonicalHash({ artifact, rules: hashedRules }),
    rules: rules.map((rule) => ({ ruleId: rule.ruleId, ruleHash: hashOf(rule) })),
  };
}

/** The artifact each public identity was derived from, for callers that thread it back. */
const ARTIFACTS_BY_BEHAVIOUR = new WeakMap<ArtifactBehaviour, CompiledSchema>();

/** Whether `behaviour` is the immutable identity `artifactBehaviour` derived for `compiled`. */
export function isArtifactBehaviourOf(
  compiled: CompiledSchema,
  behaviour: ArtifactBehaviour,
): boolean {
  return ARTIFACTS_BY_BEHAVIOUR.get(behaviour) === compiled;
}

/**
 * The behaviour identities this process has derived.
 *
 * A measurement hook, never an input: no decision reads it. A derivation hashes every rule and
 * the artifact around them, so a compile that derives it twice pays that walk twice; a counted
 * test states the one-derivation budget instead of asserting a wall-clock duration, in the
 * spelling `wireValidations` uses. Its reader is published on
 * `@azx-pbc/axiom-runtime/testing`, not on a host door.
 */
let derivationCount = 0;

/** The number of artifact behaviour identities derived since the process started. */
export function artifactBehaviourDerivations(): number {
  return derivationCount;
}

/**
 * The behaviour identity of a compiled artifact.
 *
 * Evaluation binds these hashes into every report and gate override, and an operator comparing
 * two versions of a schema needs the same answer the report would carry, so the definition lives
 * here instead of in either caller: a second derivation would let the two disagree about whether
 * a schema's behaviour changed.
 *
 * A caller that needs the identity beside other work on the same artifact derives it once and
 * threads the value — `readinessGaps`, `embeddedEvidence`, `runScenarioSuite` and
 * `classifyArtifactDiff` all accept one — because each derivation re-hashes every rule.
 */
export function artifactBehaviour(compiled: CompiledSchema): ArtifactBehaviour {
  derivationCount += 1;
  const behaviour = behaviourOf(compiled, ruleHashesOf(compiled));
  // A caller threads this value into reports and revision diffs. Freezing the hash and every rule
  // pair keeps that binding from being edited after derivation; the weak provenance check then
  // rejects the same identity paired with another artifact without hashing the artifact again.
  for (const rule of behaviour.rules) Object.freeze(rule);
  Object.freeze(behaviour.rules);
  Object.freeze(behaviour);
  ARTIFACTS_BY_BEHAVIOUR.set(behaviour, compiled);
  return behaviour;
}
