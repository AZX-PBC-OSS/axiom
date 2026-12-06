import {
  createEngine,
  evaluatePresentation,
  inspectDeps,
  resolveSchemaLocale,
  ruleTargets,
} from '@azx-pbc/axiom-runtime';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import type { MessageParam } from '@azx-pbc/axiom-runtime/messages';
import type {
  CompiledField,
  CompiledSchema,
  ContextRoot,
  EvaluationEnv,
  EvaluationInput,
  FieldRef,
  LayoutNodeView,
  SchemaLocaleResolution,
  CompiledRule,
} from '@azx-pbc/axiom-runtime';
import type { PreviewFormSource } from './preview.js';
import type { SessionEngine, SessionEngineConfig } from './session-engine.js';

/**
 * The catalogue, chrome and rule targets one session paints and links with.
 *
 * This is the half of a session a recompiled mount may legitimately replace without touching the
 * record: a draft recompiled for another locale holds different words and a different layout
 * apology, but the same behaviour, so the session keeps its engine, its values, its wizard step
 * and its row keys while these delegates move. Behaviour lives on `SessionSource` instead, and a
 * mount whose behaviour moved is refused rather than refreshed.
 */
export interface SessionPresentation {
  /** The locales this session paints text in, and the one it paints by default. */
  readonly locales: readonly string[] | undefined;
  readonly defaultLocale: string | undefined;
  /** Every rule's declared target field, by rule id. */
  readonly ruleTargets: ReadonlyMap<string, string>;
  /** Whether the catalogue declares one message key. */
  declaresMessage(key: string): boolean;
  /** Renders one catalogue message at one requested locale. */
  formatMessage(
    key: string,
    locale: string | undefined,
    params: Readonly<Record<string, MessageParam>>,
  ): string;
  /** The locale a request selects, resolved through this source's own catalogue. */
  resolveLocale(requested: string | undefined): SchemaLocaleResolution;
  /** The layout chrome one record evaluates to. */
  evaluateLayout(input: EvaluationInput, env: EvaluationEnv): readonly LayoutNodeView[];
}

/**
 * The artifact-or-draft facts one form session is derived from.
 *
 * The store and the hooks read this instead of a `CompiledSchema`, so a session opened over an
 * opaque preview handle runs the same derivations as a compiled one: one binding index, one
 * message path, one presentation pass, one engine door. It is the seam that keeps preview opacity
 * a property of the source rather than a branch in every consumer.
 */
export interface SessionSource {
  /** The draft identity a preview session opened over; absent on a compiled artifact. */
  readonly sourceHash: string | undefined;
  /**
   * The compilation identity of the datasets a preview session opened over; absent on an artifact.
   *
   * A draft's datasets are compiled into its rules and options, so moving them is a behaviour
   * change for a session that already holds entered values.
   */
  readonly datasetHash: string | undefined;
  /**
   * The compiled artifact this session evaluates, or `undefined` for a preview session.
   *
   * This is the one place an artifact could be reached from, so `useSchema` and the typed
   * binding door read it and fail closed when it is absent.
   */
  readonly compiledArtifact: CompiledSchema | undefined;
  readonly schemaId: string;
  readonly fields: readonly CompiledField[];
  readonly primaryGateId: string | undefined;
  readonly contextRoots: readonly ContextRoot[] | undefined;
  /** Every rule's declared reads; empty when the source states none. */
  readonly ruleReads: ReadonlyMap<string, readonly FieldRef[]>;
  /** Opens the one engine a session's resolved inputs describe. */
  openEngine(config: SessionEngineConfig): SessionEngine;
}

/** What a session opens over: a compiled artifact, or an opaque preview handle. */
export type SessionMount =
  | { readonly compiled: CompiledSchema }
  | { readonly preview: PreviewFormSource };

/** The shared empty read map of an artifact or draft that states no rule reads. */
const NO_RULE_READS: ReadonlyMap<string, readonly FieldRef[]> = new Map();

/** The shared empty target map of an artifact or draft whose rules target no single binding. */
const NO_RULE_TARGETS: ReadonlyMap<string, string> = new Map();

/** The behaviour one mount opens over. */
export function sessionSourceOf(mount: SessionMount): SessionSource {
  return 'preview' in mount
    ? previewSessionSource(mount.preview)
    : compiledSessionSource(mount.compiled);
}

/**
 * The artifact a session evaluates, refusing a preview session by name.
 *
 * A preview withholds the artifact deliberately, so a caller that needs one (`useSchema`, or a
 * typed binding that narrows its ids from a definition) is stopped here rather than handed
 * `undefined` and failed later at `undefined.schemaId`.
 */
export function compiledArtifactOf(source: SessionSource, hook: string): CompiledSchema {
  const compiled = source.compiledArtifact;
  if (compiled === undefined) {
    throw new Error(
      `@azx-pbc/axiom-react: ${hook} needs a compiled artifact, which a preview session withholds; read the declarations with useFields() and the chrome with useLayout()`,
    );
  }
  return compiled;
}

/**
 * Every rule's declared reads, from the artifact's own dependency inspection.
 *
 * `inspectDeps` caches its answer against the compiled object, so this map is built once per
 * artifact and the incomplete-operand question never walks an expression again. An artifact the
 * inspection refuses has no order to derive reads from; the empty map then makes every rule's
 * operands "complete", which can only paint a failure, never hide one the engine decided.
 */
function ruleReadsOf(compiled: CompiledSchema): ReadonlyMap<string, readonly FieldRef[]> {
  const inspection = inspectDeps(compiled);
  if (!inspection.ok) return NO_RULE_READS;
  const reads = new Map<string, readonly FieldRef[]>();
  for (const rule of inspection.report.rules) reads.set(rule.ruleId, rule.reads);
  return reads;
}

/**
 * Every rule's declared target field, by rule id.
 *
 * Only a rule that decides exactly one binding has an entry: an `item`-scoped rule with a
 * `targetFieldId` targets that row member rather than its enclosing array container, while
 * every other rule reads `ruleTargets`, so a rule targeting several bindings (or none) maps to
 * no single control.
 */
function ruleTargetMapOf(rules: readonly CompiledRule[]): ReadonlyMap<string, string> {
  const targets = new Map<string, string>();
  for (const rule of rules) {
    if (rule.scope === 'item' && rule.targetFieldId !== undefined) {
      targets.set(rule.ruleId, rule.targetFieldId);
      continue;
    }
    const [only, ...rest] = ruleTargets(rule);
    if (only === undefined || rest.length > 0) continue;
    targets.set(rule.ruleId, only);
  }
  return targets;
}

/** The behaviour of a session opened over a compiled artifact. */
function compiledSessionSource(compiled: CompiledSchema): SessionSource {
  return {
    sourceHash: undefined,
    datasetHash: undefined,
    compiledArtifact: compiled,
    schemaId: compiled.schemaId,
    fields: compiled.fields,
    primaryGateId: compiled.primaryGateId,
    contextRoots: compiled.context?.roots,
    ruleReads: ruleReadsOf(compiled),
    openEngine: (config) => createEngine(compiled, config),
  };
}

/** The presentation of a session opened over a compiled artifact. */
export function compiledPresentation(compiled: CompiledSchema): SessionPresentation {
  return {
    locales: compiled.locales,
    defaultLocale: compiled.defaultLocale,
    ruleTargets: ruleTargetMapOf(compiled.rules ?? []),
    declaresMessage: (key) =>
      compiled.messages !== undefined && Object.hasOwn(compiled.messages, key),
    formatMessage: (key, locale, params) => formatCatalogueMessage(compiled, key, locale, params),
    resolveLocale: (requested) => resolveSchemaLocale(compiled, requested),
    evaluateLayout: (input, env) => evaluatePresentation(compiled, input, env),
  };
}

/** Whether a preview identity digest is a non-empty string. */
export function isPreviewIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** Requires a non-empty string identity on a preview handle so two drafts cannot share an empty key. */
function requirePreviewIdentity(value: unknown, field: 'sourceHash' | 'datasetHash'): string {
  if (!isPreviewIdentity(value)) {
    throw new Error(
      `@azx-pbc/axiom-react: PreviewFormProvider requires a non-empty string ${field} on the preview source`,
    );
  }
  return value;
}

/** The source of a session opened over an opaque preview handle. */
function previewSessionSource(preview: PreviewFormSource): SessionSource {
  const sourceHash = requirePreviewIdentity(preview.sourceHash, 'sourceHash');
  const datasetHash = requirePreviewIdentity(preview.datasetHash, 'datasetHash');
  return {
    sourceHash,
    datasetHash,
    compiledArtifact: undefined,
    schemaId: preview.schemaId,
    fields: preview.fields,
    primaryGateId: preview.primaryGateId,
    contextRoots: preview.contextRoots,
    ruleReads: preview.ruleReads ?? NO_RULE_READS,
    openEngine: (config) => preview.createPreviewEngine(config),
  };
}

/**
 * The presentation one preview handle states.
 *
 * A recompiled handle states this half fresh; the provider hands it to the store and the store
 * adopts it at commit, so a locale switch repaints without replacing the engine or the record.
 */
export function previewPresentation(preview: PreviewFormSource): SessionPresentation {
  return {
    locales: preview.locales,
    defaultLocale: preview.defaultLocale,
    ruleTargets: preview.ruleTargets ?? NO_RULE_TARGETS,
    declaresMessage: (key) => preview.hasMessage?.(key) ?? true,
    formatMessage: (key, locale, params) => preview.formatMessage(key, locale, params),
    resolveLocale: (requested) => preview.resolveLocale(requested),
    evaluateLayout: (input, env) => preview.evaluateLayout(input, env),
  };
}
