import { canonicalizeRestricted } from '../canonical/jcs.js';
import { compareCodePoints } from '../expr/strings.js';
import { AxiomError } from '../model/errors.js';
import type { DatasetRef } from '../model/schema.js';
import type {
  LookupPort,
  LookupProvenance,
  LookupResolution,
  ResolvedTable,
  ScalarWireValue,
  SetResolution,
  WireRecord,
} from '../model/types.js';
import { datasetDigestMismatch, digestReaderOf, refuseDatasetDigestMismatch } from './digest.js';

/**
 * The two wrappers every evaluation pass puts around the host's lookup port, so neither the
 * expression language nor the host store has to carry them.
 *
 * `pinLookup` binds resolution to the versions an artifact was compiled against
 * `memoizeLookup` answers an identical call once per pass
 * a decision table read by three rules is one store round trip, and the
 * memo dies with the pass, so no result outlives the input it was resolved from.
 */

/** The canonical text one call is keyed by: the operation, its table, its operand and date. */
function token(...parts: readonly unknown[]): string {
  return canonicalizeRestricted(parts);
}

/**
 * The canonical token of each scalar set query already seen this pass, by table, value and
 * date. The token is still the memo's key universe; this index only means a call the pass
 * has already resolved does not canonicalise its arguments a second time. Scalars are safe
 * as map keys because `1` and `"1"` are different keys, exactly as the canonical text keeps
 * them different.
 */
type SetTokens = Map<string, Map<ScalarWireValue, Map<string | null, string>>>;

/**
 * The canonical token of each decision input already seen this pass. A decision is queried
 * by the record it names, and the reader hands the same record object back for the rest of
 * the pass, so object identity is the cheap index in front of the canonical key.
 */
type DecideTokens = WeakMap<object, Map<string, Map<string | null, string>>>;

function setToken(
  tokens: SetTokens,
  tableId: string,
  value: ScalarWireValue,
  recordDate: string | undefined,
): string {
  const date = recordDate ?? null;
  let byValue = tokens.get(tableId);
  if (byValue === undefined) {
    byValue = new Map();
    tokens.set(tableId, byValue);
  }
  let byDate = byValue.get(value);
  if (byDate === undefined) {
    byDate = new Map();
    byValue.set(value, byDate);
  }
  const known = byDate.get(date);
  if (known !== undefined) return known;
  const text = token('in_set', tableId, value, date);
  byDate.set(date, text);
  return text;
}

function decideToken(
  tokens: DecideTokens,
  tableId: string,
  inputs: WireRecord,
  asOf: string | undefined,
): string {
  let byTable = tokens.get(inputs);
  if (byTable === undefined) {
    byTable = new Map();
    tokens.set(inputs, byTable);
  }
  let byDate = byTable.get(tableId);
  if (byDate === undefined) {
    byDate = new Map();
    byTable.set(tableId, byDate);
  }
  const date = asOf ?? null;
  const known = byDate.get(date);
  if (known !== undefined) return known;
  const text = token('decide', tableId, inputs, date);
  byDate.set(date, text);
  return text;
}

/**
 * A port that answers an identical call from the store once and repeats the answer for the
 * rest of the pass.
 *
 * The memo is deliberately not a cache: it is built per evaluation pass and is released
 * with it, so it cannot serve a resolution from another record, another record date or
 * another set of table versions. A miss, an undetermined answer and a stale refusal are
 * recorded too — the store's answer is the fact being reused, not only its hits.
 */
export function memoizeLookup(port: LookupPort): LookupPort {
  const sets = new Map<string, SetResolution>();
  const resolutions = new Map<string, LookupResolution>();
  // The token indexes die with the pass, like the memos they front, so a value resolved from
  // one record can never name the resolution of another.
  const setTokens: SetTokens = new Map();
  const decideTokens: DecideTokens = new WeakMap();
  const rememberSet = (key: string, resolve: () => SetResolution): SetResolution => {
    const known = sets.get(key);
    if (known !== undefined) return known;
    const resolution = resolve();
    sets.set(key, resolution);
    return resolution;
  };
  const remember = (key: string, resolve: () => LookupResolution): LookupResolution => {
    const known = resolutions.get(key);
    if (known !== undefined) return known;
    const resolution = resolve();
    resolutions.set(key, resolution);
    return resolution;
  };
  return {
    contains(tableId: string, value: ScalarWireValue, recordDate?: string): SetResolution {
      return rememberSet(setToken(setTokens, tableId, value, recordDate), () =>
        port.contains(tableId, value, recordDate),
      );
    },
    resolve(tableId: string, keys: readonly ScalarWireValue[], asOf?: string): LookupResolution {
      return remember(token('lookup', tableId, keys, asOf ?? null), () =>
        port.resolve(tableId, keys, asOf),
      );
    },
    decide(tableId: string, inputs: WireRecord, asOf?: string): LookupResolution {
      // A `decide` is queried by the input record it names, so that record is its identity
      // for the pass: two rules reading the same inputs resolve one answer.
      return remember(decideToken(decideTokens, tableId, inputs, asOf), () =>
        port.decide(tableId, inputs, asOf),
      );
    },
    decideKeys(tableId: string, keys: readonly ScalarWireValue[], asOf?: string): LookupResolution {
      return remember(token('decide_keys', tableId, keys, asOf ?? null), () =>
        port.decideKeys(tableId, keys, asOf),
      );
    },
  };
}

/**
 * A port that refuses a table version other than the one the artifact pins, and a pairing whose
 * held document is not the document the pin names.
 *
 * The pin is the version the schema was published against, so a store serving any other
 * version — older or newer — is answering from data the artifact was never checked with: the
 * call goes `STALE` with `version_mismatch` rather than falling back to what the store holds.
 * That is what "must not fall back to the newest available version" means,
 * and it is what makes a replay seven years later resolve the rows the decision was made on.
 *
 * A version is not bytes: a table republished under the pinned version keeps its name while its
 * document changes. When the store can state the canonical digest of the version it holds
 * (`DigestBearingPort`, which `MemoryLookupStore` implements), every pin the store can answer is
 * compared before any rule reads a value, and a difference is refused with the `tableId`,
 * `tableVersion`, `expected` and `actual` offline admission also states. A pin that names no
 * digest cannot be verified at all and is refused too, rather than silently answering from
 * version alone; an artifact that declares no pins is not paired through here at all.
 */
export function pinLookup(port: LookupPort, pins: readonly DatasetRef[]): LookupPort {
  const byTable = new Map<string, DatasetRef>();
  const digestOf = digestReaderOf(port);
  for (const pin of pins) {
    if (typeof pin.sha256 !== 'string') {
      throw new AxiomError(
        'ENGINE_ERROR',
        `table ${pin.tableId} version ${String(pin.tableVersion)} pins no canonical digest, so its bytes cannot be verified`,
        pin.tableId,
      );
    }
    byTable.set(pin.tableId, pin);
    // A port that cannot state its digests has its documents outside what this package can see;
    // offline admission is then the only door that verified them.
    if (digestOf === undefined) continue;
    const actual = digestOf(pin.tableId, pin.tableVersion);
    if (actual === undefined) continue;
    const mismatch = datasetDigestMismatch(pin, actual);
    if (mismatch !== undefined) refuseDatasetDigestMismatch(mismatch);
  }
  const wrongVersion = (table: ResolvedTable): boolean => {
    const pin = byTable.get(table.tableId);
    return pin !== undefined && table.tableVersion !== pin.tableVersion;
  };
  const pinnedSet = (resolution: SetResolution): SetResolution => {
    if (resolution.outcome === 'STALE' || !wrongVersion(resolution.table)) return resolution;
    return { outcome: 'STALE', tableId: resolution.table.tableId, reason: 'version_mismatch' };
  };
  const pinnedResolution = (resolution: LookupResolution): LookupResolution => {
    if (resolution.outcome === 'STALE') return resolution;
    const table = resolution.table;
    if (table === undefined || !wrongVersion(table)) return resolution;
    return { outcome: 'STALE', tableId: table.tableId, reason: 'version_mismatch' };
  };
  return {
    contains: (tableId, value, recordDate) => pinnedSet(port.contains(tableId, value, recordDate)),
    resolve: (tableId, keys, asOf) => pinnedResolution(port.resolve(tableId, keys, asOf)),
    decide: (tableId, inputs, asOf) => pinnedResolution(port.decide(tableId, inputs, asOf)),
    decideKeys: (tableId, keys, asOf) => pinnedResolution(port.decideKeys(tableId, keys, asOf)),
  };
}

/**
 * The lookups one evaluation resolved, deduplicated and ordered.
 *
 * The list is provenance rather than a call log: two rules resolving the same row of the same
 * table version produced one fact about what the report was resolved against, so an identical
 * entry is recorded once. Entries are canonically sorted, so the order does not depend on
 * which rule happened to run first and the report hash is reproducible.
 *
 * The canonical token is derived once per distinct provenance object. The port memo hands back
 * the same resolution object for a repeated call, so a query asked once per row is
 * canonicalised once rather than once per call.
 */
export class ProvenanceLedger {
  private readonly entries = new Map<string, LookupProvenance>();
  private readonly attributed = new Map<string, Map<string, LookupProvenance>>();
  private readonly tokens = new WeakMap<LookupProvenance, string>();

  /** Records one resolution, attributed to the rule that made it when there is one. */
  record(provenance: LookupProvenance, ruleId: string | undefined): void {
    let token = this.tokens.get(provenance);
    if (token === undefined) {
      token = canonicalizeRestricted(provenance);
      this.tokens.set(provenance, token);
    }
    this.entries.set(token, provenance);
    if (ruleId === undefined) return;
    const attributed = this.attributed.get(ruleId) ?? new Map<string, LookupProvenance>();
    attributed.set(token, provenance);
    this.attributed.set(ruleId, attributed);
  }

  /** Every entry, canonically ordered. */
  all(): readonly LookupProvenance[] {
    return sortedProvenance(this.entries);
  }

  /** One rule's own entries, canonically ordered. */
  forRule(ruleId: string | undefined): readonly LookupProvenance[] {
    return ruleId === undefined ? [] : sortedProvenance(this.attributed.get(ruleId));
  }
}

function sortedProvenance(
  entries: ReadonlyMap<string, LookupProvenance> | undefined,
): readonly LookupProvenance[] {
  if (entries === undefined) return [];
  return [...entries.entries()]
    .sort(([left], [right]) => compareCodePoints(left, right))
    .map(([, provenance]) => provenance);
}
