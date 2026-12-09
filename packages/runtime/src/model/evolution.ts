import type { CompiledSchema } from './schema.js';
import type { DecimalString, FieldRef, WireValue } from './types.js';

/**
 * The vocabulary of schema evolution, `spec/semantics/evolution-v1.md`.
 *
 * A record captured under one published version is read, verified and edited under another by
 * moving values between *declarations*, never between paths: a `fieldId` is immortal, so an
 * upcaster and a signature both name the identifier while the layout changes underneath them
 * (`[EVOL-2.1.1]`). Everything a host supplies to that work — the retained artifacts, the
 * upcasters, the currency inputs — is declared here, so the runtime and the host agree on one
 * shape instead of each inventing its own.
 */

/**
 * The published artifacts a host retains, keyed by their own `schemaVersion`
 * (`[EVOL-1.1.3]`).
 *
 * Retention is the host's obligation: an artifact a host no longer keeps cannot be resolved,
 * and a record or signature that names it is refused rather than read against a different
 * version's declarations.
 */
export type SchemaCatalogue = ReadonlyMap<number, CompiledSchema>;

/**
 * The members of a stored `signature_ref` that verification reads.
 *
 * The signature travels with the record; these are the bytes it binds and the version it was
 * recorded under. `status`, `signerRole`, `signedAt`, `id` and `mediaRefId` are the blob's and
 * the record's claims about the signer, never bytes the signature covers.
 */
export interface StoredSignature {
  readonly coveredTargets: readonly FieldRef[];
  readonly schemaVersion: number;
  readonly dataHash: string;
}

/**
 * A host rate for one currency pair.
 *
 * The runtime never invents a rate, an as-of date or a rounding: a conversion is a recorded
 * decision the host states, because a silently converted amount is a silently changed amount
 * (`[EVOL-2.1.4]`).
 */
export interface CurrencyRate {
  readonly from: string;
  readonly to: string;
  readonly rate: DecimalString;
}

/**
 * The host's conversion input for an upcast that changes a money domain.
 *
 * `asOf` is the civil date the rates describe, so a replayed upcast reproduces the amount the
 * host decided on that day instead of reading a clock.
 */
export interface CurrencyContext {
  /** The civil date the rates are as of, spelled `YYYY-MM-DD`. */
  readonly asOf: string;
  /** The rates this context states, one per currency pair. */
  readonly rates: readonly CurrencyRate[];
}

/** The rate `context` states for one pair, or `undefined` when it states none. */
export function currencyRate(
  context: CurrencyContext | undefined,
  from: string,
  to: string,
): DecimalString | undefined {
  return context?.rates.find((rate) => rate.from === from && rate.to === to)?.rate;
}

/**
 * What one upcaster decides about one recorded value.
 *
 * A refusal carries the cause and never the value, so it is safe to log or store. It is a
 * tagged outcome rather than a thrown error because a value a host cannot convert is an
 * expected outcome of replaying history, not a violated invariant.
 */
export type UpcastDecision =
  | { readonly kind: 'value'; readonly value: WireValue }
  | { readonly kind: 'refused'; readonly detail: string };

/** The hop an upcaster runs in, and the host inputs it may read. */
export interface UpcastContext {
  /** The version the value was recorded at. */
  readonly from: number;
  /** The version the value becomes. */
  readonly to: number;
  /** The conversion input a money upcaster needs, when the host states one. */
  readonly currency?: CurrencyContext | undefined;
}

/**
 * One version transition for one field: the value recorded at `from`, and the value it becomes
 * at `to`. An upcaster never sees a path — the runtime locates the value by `fieldId` — so a
 * layout change never requires one (`[EVOL-2.1.1]`, `[EVOL-2.1.2]`).
 */
export type Upcaster = (value: unknown, context: UpcastContext) => UpcastDecision;

/**
 * Upcasters keyed by the source version of the hop, then by the immutable `fieldId`.
 *
 * A version that has no map is an identity hop — the version bump validates differently but
 * changes no recorded value — and a `fieldId` that has no upcaster carries its recorded value
 * unchanged. Declaring the map per hop is what lets a host publish a version that adds a rule
 * without also publishing a transform for every field.
 */
export type Upcasters = ReadonlyMap<number, ReadonlyMap<string, Upcaster>>;

/** Everything one upcast request states. The card a host persists is the caller's. */
export interface UpcastRequest {
  /** The stored record's values, keyed by `fieldId` as they were persisted. */
  readonly values: Readonly<Record<string, unknown>>;
  /** The version the values were recorded at. */
  readonly from: number;
  /** The version the record is wanted at. */
  readonly to: number;
  /** The retained artifacts, which must include every version between `from` and `to`. */
  readonly catalogue: SchemaCatalogue;
  /** The transitions the host publishes, keyed by source version. */
  readonly upcasters: Upcasters;
  /** The conversion input a money upcaster needs, when one runs. */
  readonly currency?: CurrencyContext | undefined;
}

/** A refusal about the versions themselves: no retained artifact, or no upward path. */
export interface VersionNotRetainedRefusal {
  readonly kind: 'version_not_retained';
  /** The version the request starts at. */
  readonly from: number;
  /** The version the transition asked for; absent when a selection names no transition. */
  readonly to?: number;
}

/** The request asks for an older version, which no upcaster expresses (`[EVOL-2.1.3]`). */
export interface NoPathRefusal {
  readonly kind: 'no_path';
  readonly from: number;
  readonly to: number;
}

/** A declaration one of the two versions does not carry, so the value cannot be placed. */
export interface FieldUnresolvedRefusal {
  readonly kind: 'field_unresolved';
  readonly fieldId: string;
  readonly from: number;
  readonly to: number;
  readonly detail: string;
}

/** An upcaster declined a recorded value, naming the cause and never the value. */
export interface ValueRefusedRefusal {
  readonly kind: 'value_refused';
  readonly fieldId: string;
  readonly from: number;
  readonly to: number;
  readonly detail: string;
}

/** Everything an upcast can refuse, each naming the versions it was working between. */
export type UpcastRefusal =
  | VersionNotRetainedRefusal
  | NoPathRefusal
  | FieldUnresolvedRefusal
  | ValueRefusedRefusal;

/** A record after an upcast, and the version its values now satisfy. */
export interface UpcastedRecord {
  readonly kind: 'upcasted';
  readonly values: Readonly<Record<string, unknown>>;
  readonly schemaVersion: number;
}

/** The upcast's answer: the record at the requested version, or why it could not be carried. */
export type UpcastOutcome = UpcastedRecord | UpcastRefusal;

/** What a caller states when asking which version a record or draft evaluates under. */
export interface SelectEffectiveSchemaRequest {
  /** The version the record or draft was created under. */
  readonly recordedVersion: number;
  /** Whether the host adopts a newly published version for in-flight drafts. */
  readonly adoptInFlight: boolean;
}

/**
 * The versions a record evaluates under, `[EVOL-5.1.1]`–`[EVOL-5.1.3]`.
 *
 * `first` is always the recorded version, because a draft is judged against the version it was
 * completed under before a host decides anything else. `second` is present only when the host
 * adopts the newest retained version, and it is reported beside the first so a transition is
 * auditable rather than a silent re-judgement.
 */
export interface EffectiveSchema {
  readonly kind: 'selected';
  readonly first: CompiledSchema;
  readonly second?: CompiledSchema;
}

/** A selection whose recorded version the catalogue does not retain. */
export type SelectionRefusal = VersionNotRetainedRefusal;

/** The selection's answer: the versions to evaluate under, or why none could be named. */
export type SchemaSelection = EffectiveSchema | SelectionRefusal;
