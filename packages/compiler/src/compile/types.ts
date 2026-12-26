import type {
  CompiledSchema,
  Control,
  DependencyReport,
  Primitive,
  Tier,
} from '@azx-pbc/axiom-runtime';
import type { CompiledDatasetDeclaration } from '../datasets/index.js';
import type { SchemaDiagnostic } from '../schema/validate.js';
import type { DeclaredEvidence, DeclaredRuleOrigin } from '../publish/readiness.js';
import type { CompileWarning } from './warning.js';

export type { CompileWarning } from './warning.js';

/**
 * An opt-in allowlist over the capabilities a document may declare.
 *
 * Omitted policy members admit everything, so a compile without `capabilities` behaves exactly
 * as before. An empty `primitives` or `controls` list admits none. The compile validates each
 * name against the runtime `PRIMITIVES` and `CONTROLS` vocabularies before walking the
 * document, so an unknown name is a caller configuration refusal rather than a silent no-op.
 */
export interface CompileCapabilities {
  /** Primitives admitted for fields, array items, and context roots; omitted admits all. */
  readonly primitives?: readonly Primitive[] | undefined;
  /** Control hints admitted for fields; omitted admits all. */
  readonly controls?: readonly Control[] | undefined;
  /** Whether the document may declare any `optionSource`; default true. */
  readonly allowOptionSources?: boolean | undefined;
  /** Whether the document may declare top-level `datasets`; default true. */
  readonly allowDatasets?: boolean | undefined;
}

/** What the caller knows that the document does not. */
export interface CompileOptions {
  /** The tier the artifact is for; a server artifact is the default. */
  readonly target?: Tier | undefined;
  /**
   * The Axiom release to stamp on the artifact as `producerVersion`.
   *
   * A runtime refuses an artifact produced by a newer release than itself, so a stamped artifact
   * lets a device say "this came from 0.0.2, I am 0.0.1" instead of evaluating only the members
   * it recognises. The three arms are:
   *
   * - `undefined` (the default) stamps `AXIOM_VERSION`, the release this compiler was built as.
   * - a string stamps that release, after the compiler refuses a value that is not a release
   *   version. A caller doing its own coordinated release uses this to name the artifact's
   *   producer when it differs from the compiler package it links.
   * - `null` omits the member. It exists for a build whose bytes measure behaviour rather than
   *   release identity: the committed corpus fixtures and every byte gate over them, which stay
   *   comparable across the releases that regenerate nothing.
   */
  readonly producerVersion?: string | null | undefined;
  /**
   * The compiled declarations of the tables the document names, from `compileDataset`.
   * A `datasetRef` carries only a `tableId` and the version it pins, so the table's kind, columns
   * and clock binding reach the checker here; an expression that names a declared table this list
   * does not describe — or describes only at another version — is refused rather than left
   * unchecked, because the artifact would pin the version the document states.
   */
  readonly datasets?: readonly CompiledDatasetDeclaration[] | undefined;
  /**
   * Whether the document may use `matches`, defaulting to true.
   *
   * A build that forbids regular expressions — a vendor that must not run one in its client
   * tier, or a review process that will not admit a pattern — sets this false: every `matches`
   * call is then refused at compile time, naming the build rather than the pattern, and a form
   * that does not use the operator is unaffected. It is a property of the build because the
   * language has no document-level capability gate to hang it on.
   */
  readonly allowRegex?: boolean | undefined;
  /**
   * An opt-in allowlist over the primitives, controls, option sources and datasets the document
   * may declare. Omitted admits all capabilities; declared capabilities outside the policy are
   * refused with `CAPABILITY_REFUSED` before expression, message, and layout compilation.
   */
  readonly capabilities?: CompileCapabilities | undefined;
}

/**
 * The branches the artifact's embedded vectors leave unproven.
 *
 * This is not a publish verdict: a compile executes nothing, so only `verifyPublishReadiness()`
 * may state that a rule is ready. `axiom-cli test` reports the same gaps beside the executed evidence
 * the fold derives from a run.
 */
export type { DeclaredEvidence, PublishGap } from '../publish/readiness.js';

/** A document compiled into the runtime's artifact contract. */
export interface CompileSuccess {
  readonly ok: true;
  readonly schema: CompiledSchema;
  /** The derived dependency graph the artifact was checked against. */
  readonly deps: DependencyReport;
  /** The gaps the artifact's own vectors leave, never a claim that a rule is ready. */
  readonly declaredEvidence: DeclaredEvidence;
  /**
   * Where each rule a field declaration compiles to came from, so a publish gap names the
   * member the author wrote rather than the id the compiler synthesised. Authoring metadata,
   * never artifact data: it is not part of `schema`, so a declaration with evidence and the
   * hand-written rule with the same cases are still one artifact.
   */
  readonly declarationOrigins: readonly DeclaredRuleOrigin[];
  /**
   * Findings that do not refuse the document, such as a call to a deprecated built-in
   * (`EXPR-7.1.6`) or an aggregate over a list that may be empty (`EXPR-18.1.2`). Empty when
   * the document states none.
   */
  readonly warnings: readonly CompileWarning[];
}

/** A document that did not compile, with every reason found. */
export interface CompileFailure {
  readonly ok: false;
  readonly diagnostics: readonly SchemaDiagnostic[];
  /** Warning findings collected before the refusal, so a repair loop sees both. */
  readonly warnings: readonly CompileWarning[];
}

export type CompileResult = CompileSuccess | CompileFailure;
