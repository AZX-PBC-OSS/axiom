import type { CompositionReport } from './composition.js';
import type { LayoutNode } from './layout.js';
import type {
  CompiledField,
  CompiledMessageEntry,
  CompiledRule,
  ContextRoot,
  OnHidePolicy,
  Tier,
} from './types.js';

/**
 * The compiled document — the artifact `@azx-pbc/axiom-runtime` evaluates — declared apart
 * from the expression and report vocabulary so the behaviour contract and the presentation
 * contract have one home each. Nothing here is re-exported by `types.ts`, so the two modules
 * do not import each other.
 */

/**
 * One declared table, the version the artifact pins it at, and the bytes it pins,
 * `schema.v1.json` `datasetRef` and `spec/semantics/datasets-v1.md` `DATA-4.1.6`.
 *
 * `sha256` is the restricted-JCS SHA-256 of the dataset document at `tableVersion` — the same
 * digest a report records as `tableSha256` (`DATA-4.1.2`), computed by the one canonicaliser the
 * store already uses. A version is a name, not bytes: without this member a republished document
 * under the same version would be admitted as the pinned one. The compiler always emits it, and
 * `admitOfflineArtifact` refuses a pin that does not carry it rather than resolving an unverified
 * table.
 */
export interface DatasetRef {
  readonly tableId: string;
  readonly tableVersion: number;
  readonly sha256: string;
}

/**
 * A compiled schema document, in the form the compiler emits.
 */
export interface CompiledSchema {
  readonly schemaId: string;
  readonly schemaVersion: number;
  readonly exprVersion: 1;
  /**
   * The Axiom release that produced this artifact, when the producer stamped it.
   *
   * The four packages publish in lockstep, so this is also the release the runtime beside the
   * compiler was built at. A runtime refuses an artifact whose producer is newer than itself:
   * evaluating it would read the members this build knows and silently ignore the behaviour a
   * later release added, which is a wrong answer rather than a diagnosable refusal. Absent on
   * artifacts compiled before the stamp existed, and those predate every runtime that reads the
   * member, so their absence is safe.
   */
  readonly producerVersion?: string;
  /**
   * The tier this artifact was built for; absent means `server`.
   *
   * The tier an artifact is compiled for is the runtime's `Tier`, so an artifact, a rule and an
   * evaluation cannot spell the pair differently. A device artifact is not publish evidence: its
   * server rules are stubs and its embedded cases do not travel (`spec/semantics/rules-v1.md`
   * `RULES-3.1.2`). The member is absent on a server artifact, because an artifact states only
   * what an author or a target chose, never the default it was built with.
   */
  readonly target?: Tier;
  readonly fields: readonly CompiledField[];
  /**
   * The locales the catalogue is complete in, and the one a renderer shows when the host states
   * none. Absent together on a single-locale document; a renderer that must
   * choose a locale reads `defaultLocale` rather than guessing one.
   */
  readonly locales?: readonly string[];
  readonly defaultLocale?: string;
  /** The document's own title message key, `schema.v1.json` `titleKey`. */
  readonly titleKey?: string;
  /** Presentation only: carried beside the behaviour, never hashed into it (`RULES-5.1.2`). */
  readonly layout?: readonly LayoutNode[];
  readonly context?: { readonly roots: readonly ContextRoot[] };
  readonly rules?: readonly CompiledRule[];
  /** Message catalogue keyed by message key, then by locale (`schema.v1.json` `messageEntry`). */
  readonly messages?: Readonly<Record<string, Readonly<Record<string, CompiledMessageEntry>>>>;
  /**
   * The tables this artifact can read, with the version and canonical digest it was compiled
   * against. Resolution refuses a store serving any other version of a declared table — older or
   * newer — rather than
   * answering from data the artifact was never checked with, and offline admission refuses a
   * same-version document whose bytes hash to anything but `DatasetRef.sha256`.
   */
  readonly datasets?: readonly DatasetRef[];
  /**
   * The gate a caller acts on when it names none, `spec/metaschema/schema.v1.json`. The
   * compiler refuses a document that declares a gate without designating one, and refuses a
   * designation that names no declared gate, so the artifact states a designation it can
   * honour or none at all.
   */
  readonly primaryGateId?: string;
  /** The designated screen, by the same contract as `primaryGateId`. */
  readonly primaryScreenId?: string;
  /**
   * The document's hiding policy. Absent means `preserve`, so the artifact states `exclude`
   * only. A field's own `onHide` overrides the document's and is emitted only where it differs
   * from that inherited policy: a field `preserve` under a document `exclude` is a real
   * override and travels, while a member repeating the document's policy does not.
   */
  readonly onHide?: OnHidePolicy;
  /**
   * The base edition and every overlay edition this artifact was composed from, in order
   * (`[EVOL-4.1.4]`). Absent on an artifact compiled from one document, including every
   * artifact compiled before overlays existed, so an existing artifact keeps its bytes and its
   * `behaviorHash`.
   *
   * The member is behaviour, not presentation: the same rules composed from a different set of
   * overlay editions is a different configuration, and a report must be able to name it. The
   * report assembly copies it into `EvaluationReport.composition`, where `reportHash` covers it.
   */
  readonly composition?: CompositionReport;
}
