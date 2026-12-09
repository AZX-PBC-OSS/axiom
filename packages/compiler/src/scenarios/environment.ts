import {
  canonicalHash,
  canonicalizeRestricted,
  compareCodePoints,
  DEFAULT_EVIDENCE_TIER,
  isTier,
} from '@azx-pbc/axiom-runtime';
import { AxiomError } from '@azx-pbc/axiom-runtime';
import type { Tier } from '@azx-pbc/axiom-runtime';
import type { AllowUndefinedOptionals } from '../input-types.js';
import type { DeclaredEnvironment } from './document.js';

/** Caller-supplied run environment baseline under `exactOptionalPropertyTypes: true`. */
export type DeclaredEnvironmentInput = AllowUndefinedOptionals<DeclaredEnvironment>;

/**
 * The environment a scenario, a vector or a run actually judged under.
 *
 * A publish report states a run-level environment, but a scenario's own `given` may override any
 * member of it. The suite report therefore commits the baseline it started from and each
 * scenario commits the environment its evaluation used, so no report claims a tier, record date
 * or capability set the run did not judge. The three members are exactly what an evaluation can
 * read (`tier` decides whether a server rule defers, `recordDate` is the host's date,
 * `capabilities` answers `has_cap`); the access version travels through the resolved overlay and
 * the table pins through `lookups`.
 *
 * `tier` always has an effective value — a caller that names none gets `DEFAULT_EVIDENCE_TIER` — while
 * `recordDate` and `capabilities` are omitted when no declaration named them. `capabilities` is
 * a set, so it is committed sorted and duplicate-free: two callers that list the same flags in
 * another order state the same environment.
 */
export interface CommittedEnvironment {
  /** The tier the evaluation judged at; a server rule defers on a device. */
  readonly tier: Tier;
  /** The host's local record date, present exactly when the evaluation declared one. */
  readonly recordDate?: string;
  /** The declared capability flags, sorted and duplicate-free, present exactly when declared. */
  readonly capabilities?: readonly string[];
}

/** The canonical capabilities of one declaration: the set, in code-point order. */
function canonicalCapabilities(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort(compareCodePoints);
}

/** The normalized environment one declaration states, with absent members omitted. */
export function normalizeEnvironment(declared: DeclaredEnvironmentInput): CommittedEnvironment {
  const { capabilities } = declared;
  // Every door that accepts a declaration resolves it first, so a value outside the pair here is
  // a violated invariant rather than something to rewrite: a report that quietly answered a tier
  // the declaration did not state would name an environment the run never judged.
  const tier = declared.tier ?? DEFAULT_EVIDENCE_TIER;
  if (!isTier(tier)) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `\`${String(tier)}\` is not a tier: a run judges at \`server\` or \`client\``,
      '$.tier',
    );
  }
  return {
    tier,
    ...(declared.recordDate === undefined ? {} : { recordDate: declared.recordDate }),
    ...(capabilities === undefined ? {} : { capabilities: canonicalCapabilities(capabilities) }),
  };
}

/**
 * The digest of one committed environment.
 *
 * A stored run can hand its environment to a replay, and an environment edited beside a stored
 * digest no longer matches it. Two runs that differ only in an environment member nobody read
 * are two decisions taken in two environments, and say so.
 */
export function environmentHashOf(environment: CommittedEnvironment): string {
  return canonicalHash(environment);
}

/** The run-level environment, or the one declaration that stops it being stated. */
export type RunEnvironment =
  | { readonly ok: true; readonly environment: CommittedEnvironment }
  | {
      readonly ok: false;
      /** The document location to report; the caller's baseline when no suite stated it. */
      readonly path?: string;
      readonly detail: string;
    };

/**
 * The environment one run judges under: the caller's declaration, completed by the suites'.
 *
 * A verification runs several suites beside one artifact, and one report states one
 * environment, so every declaration a run carries must agree about each member it names. A
 * member declared twice with two values is a contradiction rather than a precedence question:
 * the run cannot state which record date it judged, and preferring one suite's would bind the
 * report to an environment the other suite's evidence was not executed under.
 *
 * The caller's environment is the baseline; a suite that states nothing contributes nothing, and
 * the run tier defaults to `DEFAULT_EVIDENCE_TIER` because that is the artifact the evidence is executed
 * against (`RULES-3.1.2`). A scenario may still override a member for its own evaluation; the
 * suite report commits that per-scenario environment rather than letting the run claim it.
 */
export function resolveRunEnvironment(
  declared: DeclaredEnvironmentInput | undefined,
  suites: readonly { readonly defaults: DeclaredEnvironment }[],
): RunEnvironment {
  const declarations: readonly {
    readonly entry: DeclaredEnvironmentInput;
    readonly path: string;
  }[] = [
    ...(declared === undefined ? [] : [{ entry: declared, path: '$.environment' }]),
    ...suites.flatMap((suite, index) =>
      suite.defaults === undefined
        ? []
        : [{ entry: suite.defaults, path: `$.suites[${String(index)}].defaults` }],
    ),
  ];
  // A tier is a closed pair even when a JavaScript caller bypassed the type. Refusing it
  // before it can be committed keeps a report from naming a tier no evaluation knows.
  for (const { entry, path } of declarations) {
    if (entry.tier !== undefined && !isTier(entry.tier)) {
      return {
        ok: false,
        path: `${path}.tier`,
        detail: `\`${String(entry.tier)}\` is not a tier: a run judges at \`server\` or \`client\``,
      };
    }
  }
  const tiers = distinct(
    declarations.flatMap(({ entry }) => (entry.tier === undefined ? [] : [entry.tier])),
  );
  if (tiers.length > 1) return contradiction('tier', tiers);
  const dates = distinct(
    declarations.flatMap(({ entry }) => (entry.recordDate === undefined ? [] : [entry.recordDate])),
  );
  if (dates.length > 1) return contradiction('record date', dates);
  const capabilitySets = distinct(
    declarations.flatMap(({ entry }) =>
      entry.capabilities === undefined
        ? []
        : [canonicalizeRestricted(canonicalCapabilities(entry.capabilities))],
    ),
  );
  if (capabilitySets.length > 1) {
    return {
      ok: false,
      detail: `the run and its suites declare different capability sets (${capabilitySets.join(
        ', ',
      )}), so one report cannot state the environment it judged`,
    };
  }
  const [tier] = tiers;
  const [date] = dates;
  const capabilities = declarations.find(({ entry }) => entry.capabilities !== undefined)?.entry
    .capabilities;
  return {
    ok: true,
    environment: normalizeEnvironment({
      ...(tier === undefined ? {} : { tier }),
      ...(date === undefined ? {} : { recordDate: date }),
      ...(capabilities === undefined ? {} : { capabilities }),
    }),
  };
}

/** The distinct texts of a member's declarations, in code-point order. */
function distinct<T extends string>(values: readonly T[]): readonly T[] {
  return [...new Set(values)].sort(compareCodePoints);
}

/** The refusal one member's contradictory declarations state. */
function contradiction(member: string, values: readonly string[]): RunEnvironment {
  return {
    ok: false,
    detail: `the run and its suites declare different ${member}s (${values
      .map((value) => `\`${value}\``)
      .join(', ')}), so one report cannot state the environment it judged`,
  };
}
