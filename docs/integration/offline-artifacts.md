# Offline artifacts, readiness and the seven-year record

A device evaluates offline, so it must first prove the artifact it holds is the one the record was
written for, and that the data tables the evaluation needs are installed and current.
`@azx-pbc/axiom-runtime/cache` answers both as pure functions of what you hand it — it stores
nothing, signs nothing and reads no clock. The same page covers reading a stored record years
later: schema evolution, signatures and lookup provenance.

Read with [Canonical and hashing semantics](../../spec/semantics/canonical-v1.md) (hashing,
readiness, and signatures), [Dataset semantics](../../spec/semantics/datasets-v1.md) (lookup
provenance), and [Evolution semantics](../../spec/semantics/evolution-v1.md) (upcasting).

## The split, in one table

Offline is a division of labour, not a mode. The engine is pure: it decides from the bytes and the
record date you hand it. Everything that needs a device, a network or a store is yours.

| The engine guarantees                                                                                                                     | The host owns                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| It recomputes the artifact's canonical digest and refuses a mismatch.                                                                     | Shipping the artifact, pinning `expectedSha256` and keeping the admitted bytes.            |
| It checks every table pin a reachable rule names: the version, its canonical digest and — for a data-bound copy — the record-date window. | Fetching and installing the table versions, and the store behind `LookupPort`.             |
| It answers `admitted` or one of six named refusals, and stores nothing.                                                                   | Holding the refusal, showing a stale/missing state, and deciding whether to proceed.       |
| It records every resolution's table, version, digest, key and matched row.                                                                | Retaining the report and the table bytes for as long as the record is kept.                |
| It evaluates without a clock, network or `Intl`, so the same inputs produce the same report bytes and `reportHash`.                       | Supplying the record date, the environment and the archived input a replay needs.          |
| It refuses an artifact whose `exprVersion` or producer stamp it cannot serve.                                                             | Keeping every published artifact readable, and publishing the upcasters between versions.  |
| `verifySignature` recomputes the binding digest over the values the record holds now.                                                     | Signing, key custody, revocation, signer identity and the decision to rely on a signature. |
| A server-tier rule reports `DEFERRED` on the device and states that a server answer exists.                                               | Running the check on the server and acting on the server's verdict.                        |

If a capability is absent from the left column, it is not a guarantee. The rest of this page
names each one in context.

## 1. Admitting an artifact offline

`admitOfflineArtifact` answers the one question a device asks before it evaluates: may this
artifact, with the tables this device holds, evaluate a record of this date? It returns `admitted`
or one of six refusals, each naming what was refused:

| Reason                  | What the refusal carries                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `artifact_hash`         | `expected` (the digest you pinned) and `actual` (the digest the stored text hashes to), so a mismatch says which side is untrusted                |
| `no_record_date`        | `tables`: the date-dependent table ids — window-bound or data-bound pins, or a pin the device holds no copy of — when no record date was supplied |
| `table_digest_missing`  | `tables`: a reachable pin that names a version but carries no digest, so the table's bytes cannot be verified at all                              |
| `table_digest_mismatch` | `tables`: each pinned table the device holds whose canonical digest differs from the pin's, with `expected` and `actual`                          |
| `table_missing`         | `missing` (a pinned id and version the device does not hold) and `stale` (a pinned version it holds, whose window does not cover the record date) |
| `table_stale`           | `stale`: every pinned table the device holds whose effective window misses the record date                                                        |

The table requirements are the pins a rule in the artifact can reach, derived from
`artifact.datasets`: for each reachable `{ tableId, tableVersion, sha256 }` the artifact names, the
device must hold that version, that copy's restricted-JSON canonical text must hash to `sha256`,
and — when its coverage reads one — that copy must cover the record date. A pin no rule can reach is
not a device requirement: the compiler does not emit one, and admission does not refuse an older
artifact that still carries one, so an unbound pin is refused only where a rule can read its table.
An artifact that pins no reachable table is admitted on the digest alone. Both digests are over the
artifact's canonical restricted-JSON text rather than the file's bytes, because a client rehydrates
the same document through Vite, Metro or `readFile` without sharing a byte sequence — all three must
reach the same answer. The table's digest is the same `tableSha256` a report records for a
resolution, computed by the store's one canonicaliser, so a same-version republished table is
refused rather than resolved. A client artifact pins only the tables its client-tier rules can read:
a table only a server rule reads is not a device requirement, and admission does not require such a
pin on an older artifact.

A record date is required only where a pinned copy's coverage reads it. A `behavior` table pins
to the case and declares no window (`[DATA-2.1.2]`), so a device that holds only those is admitted
with `recordDate: undefined` — no date is invented for a table that would ignore it. A `data`
table, or any copy that states an effective window whatever its binding claims, needs the date to
test `[effectiveFrom, effectiveTo)`; supplying none is refused `no_record_date`, whose `tables`
names exactly those pins. A pin the device holds no copy of is in that set too: its binding lives
in the document, so with no document the gate cannot see it and does not assume the date-free
answer.

### Pin verification happens at two doors

The digest comparison runs at admission and again when an artifact is paired with a store at
evaluation time. `admitOfflineArtifact` recomputes each pinned table's canonical digest before a
session opens. `evaluate` — and every entry that constructs an evaluation — pairs the artifact's
`datasets` with the `LookupPort` in the environment, and when that port can state the canonical
digest of the version it holds, each pinned version the store holds is compared before any rule
reads a value. `MemoryLookupStore` implements that capability (`tableDigest`), and a custom port
may implement it to receive the same check. A mismatch refuses the pairing with the table's
`tableId`, `tableVersion`, `expected` and `actual` — the vocabulary `table_digest_mismatch`
already uses — as an `AxiomError` naming the table, so a tampered table cannot resolve into a
self-consistent report that records the tampered digest as if it were honest. An artifact that
declares no `datasets` pins no bytes and evaluates as before; at this door a pin that names a
version but no digest is refused, because a version is a name and a name is not the bytes.

What this cannot see: a store that holds a tampered document and never passes it through either
door. In particular, a custom `LookupPort` that does not implement `tableDigest` has its documents
outside the package's view — pairing cannot state their digest, and resolution trusts the port's
answers. Such a host must verify its own storage, or implement `tableDigest` so the pairing check
applies. The package proves the integrity of documents it is handed and of the store it ships; it
cannot prove the integrity of storage it cannot read.

```typescript
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import type { OfflineAdmission } from '@azx-pbc/axiom-runtime/cache';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

export function admitArtifact(
  artifact: CompiledSchema,
  expectedSha256: string,
  tables: readonly LookupTableDocument[],
  recordDate: string | undefined,
): OfflineAdmission {
  // The artifact states the tables it needs; the host states what this device holds and the
  // date the record is dated, when it has one. Nothing is fetched, and no clock is read.
  return admitOfflineArtifact({ artifact, expectedSha256, tables, recordDate });
}
```

A form that fails admission shows a clear stale/missing state and never evaluates. The artifact
you hand over is also receipted by the evaluation entries themselves: `exprVersion` other than `1`,
a missing `schemaId`, a non-integer `schemaVersion` or no `fields` throws rather than evaluating, so
a stored artifact written by a different release is refused instead of being read as this one.

A held table copy covers the range when it carries `binding: 'behavior'` and no window — a
behavior-bound table pins to the case, so every date covers it and admission asks for none — or
when it carries both half-open window bounds and the record date falls inside them
(`effectiveFrom <= recordDate < effectiveTo`). A copy with neither bound and no behavior binding is
`stale`, never assumed to cover everything: a data table that lost its window would otherwise admit
every record date, and a malformed bound or a range whose end precedes its start covers nothing.

`checkReadiness` is the underlying readiness fold, for a caller that holds a requirement list of its
own rather than an artifact. It puts every requirement in exactly one bucket — `available`,
`missing` (nothing held at that version and digest, or a held copy that does not verify) and
`stale` — and `verifyArtifactHash` is its byte-level primitive, comparing bytes against a digest
and answering `false` rather than throwing.

The host owns the store: which artifacts and table versions to ship or fetch, the exact
documents those versions name, and the pins it holds. The runtime decides, from the documents
you gave it, whether an evaluation may proceed — a version whose window misses the record date is
`stale`, never a neighbour's row, and a document whose digest is not the pinned one is refused
before any window is considered.

## 2. `DEFERRED` on the client, `FAIL` at the server

A rule the device cannot run — a server-tier check — reports `DEFERRED`
(`DEFERRED_SERVER_CHECK`): the report says a server-owned answer exists, without learning whether
it would pass. A close-out gate the device cannot settle stays `DEFERRED`. Your API runs the
check, re-evaluates with its own overlay, environment, record date and tier, and the verdict it
acts on is the server's — typically `FAIL` when the check does not pass. A transient transport
failure is not a rule outcome: the check stays deferred. A required context root that fails to
hydrate reads `UNKNOWN` (`CTX-2.1.4`): every rule that read it reports `UNKNOWN`, so hold the
submission rather than trusting the report's `status`, and `inspectDeps` names the roots a rule
reads when your handler needs the fact's name.

## 3. Lookup provenance: hit, miss, stale — reproduced years later

Every lookup a rule resolves records provenance: which table, which version, which row, hit or
miss, and a stale reason when no retained version covered the record date. The report carries it,
so an audit replays the resolution instead of re-deciding it.

```typescript
import { MemoryLookupStore, toProvenance } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument, LookupProvenance } from '@azx-pbc/axiom-runtime/lookup';

// A pure in-memory port for tests and offline hosts; production storage is yours,
// behind the same LookupPort.
export function provenanceOf(
  tables: readonly LookupTableDocument[],
  tableId: string,
  key: string,
  recordDate: string,
): LookupProvenance | undefined {
  const store = new MemoryLookupStore(tables);
  const resolution = store.contains(tableId, key, recordDate);
  // `undefined` only when the outcome carries no provenance; a miss is provenance too —
  // the version asked, the reason, the record date.
  return toProvenance(resolution);
}
```

## 4. Reading a seven-year record: `upcastRecord`, `verifySignature`, `selectEffectiveSchema`

A record captured under one published version is read under another by moving values between
_declarations_ — a `fieldId` is immortal, the layout is not. The host retains the published
artifacts and publishes the upcasters; the runtime refuses a version it was not given rather than
reading a record against a different version's declarations.

```typescript
import { selectEffectiveSchema, upcastRecord, verifySignature } from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationInput,
  SchemaCatalogue,
  StoredSignature,
  UpcastOutcome,
  UpcastRequest,
  Upcasters,
} from '@azx-pbc/axiom-runtime';

export function readStoredRecord(
  values: Readonly<Record<string, unknown>>,
  recordedVersion: number,
  currentVersion: number,
  catalogue: SchemaCatalogue,
  upcasters: Upcasters,
): UpcastOutcome {
  const request: UpcastRequest = {
    values,
    from: recordedVersion,
    to: currentVersion,
    catalogue,
    upcasters,
  };
  // Same version is the identity result; a missing retained version is
  // `version_not_retained`, never a best-effort read.
  return upcastRecord(request);
}

export function effectiveSchemas(
  catalogue: SchemaCatalogue,
  recordedVersion: number,
  adoptInFlight: boolean,
): readonly CompiledSchema[] {
  const selection = selectEffectiveSchema(catalogue, { recordedVersion, adoptInFlight });
  if (selection.kind !== 'selected') return [];
  // Without `adoptInFlight` the draft keeps the recorded version; with it, a draft evaluates
  // under the newest retained schema beside the one it was opened with.
  return selection.second === undefined ? [selection.first] : [selection.first, selection.second];
}

export function signatureStillHolds(
  catalogue: SchemaCatalogue,
  input: EvaluationInput,
  signatureFieldId: string,
  signature: StoredSignature,
): 'verified' | 'tampered' | 'uncovered' | 'unverifiable' {
  const answer = verifySignature(catalogue, input, signatureFieldId, signature);
  // Verification resolves the signature's *recorded* version through the catalogue, so a
  // faithful seven-year-old signature is not reported tampered because the layout moved.
  return answer.kind;
}
```

`verifySignature` recomputes the binding digest from the values the record holds _now_ and
compares every digit. `verified` answers "do the covered values still match this digest" — never
"may this signature be relied on" and never "who signed it": the digest covers the values, their
targets and the recorded schema version, not the signer's identity or the blob's authenticity.
The `status`, `signerRole`, `revocation` and EdDSA/blob policy are applied by your server with its
own trust material (`[ACCESS-7.1.5]`). A `user`-origin write can never
produce one: the write predicate refuses it, and only a `system` capture from your service signs.
Every `signature_capture` field must declare the ordered `covers` list of `fieldId`s its signature
binds; the artifact will not compile without one, because a signature that declares no coverage
binds nothing a verifier can name.

## Refusals and repairs

| Signal                                      | Where it names the cause                      | Repair                                                                                                                                   |
| ------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `artifact_hash` from `admitOfflineArtifact` | `expected` and `actual` digests               | refetch the artifact; never evaluate one you cannot vouch for                                                                            |
| `table_digest_mismatch`                     | the table, version and both digests           | refetch the version the artifact pins; do not resolve a republished document under it                                                    |
| `AxiomError` from the evaluation pairing    | the table, version and both digests           | refetch the pinned version, or implement `tableDigest` on the store so it is checked                                                     |
| `table_digest_missing`                      | the table and version                         | rebuild the artifact with a compiler that pins the digest of every table its rules can reach; never admit an unbound pin a rule can read |
| `table_stale` / `stale` in the report       | the requirement whose window misses the range | install the version the record date needs, or refuse the evaluation                                                                      |
| `version_not_retained`                      | the catalogue your call received              | retain every published version between `from` and `to` (`[EVOL-1.1.3]`)                                                                  |
| `field_unresolved` / `value_refused`        | the `fieldId` and detail                      | publish an upcaster for the moved or re-domained member; rates come from `CurrencyContext`                                               |
| `unverifiable` signature                    | the diagnostic in the outcome                 | a version the catalogue does not retain is unverifiable, never `tampered`                                                                |
| `DEFERRED_SERVER_CHECK`                     | the rule the report names                     | your backend runs the check and re-evaluates; the client cannot settle it                                                                |

## What the host owns

Blob storage, EdDSA signing, booking locks, payments, HTTP fetching, and the retention policy that
keeps every published artifact readable for as long as the records are. The runtime reads only
what you hand it, so a replay of the same inputs reproduces the same report and its
`reportHash` — that reproducibility, not a stored verdict, is what makes a seven-year answer
auditable.

The report records `behaviorHash` and, for every resolution, the table's `tableSha256`; it does
not record the artifact's own canonical digest. `report.v1.json` is a closed wire contract
(`unevaluatedProperties: false`), so adding that member is a schema change that also moves every
committed `reportHash`, not a provenance field a host can add locally. Keep the `expectedSha256`
you admitted beside the `reportHash` you store: together with `behaviorHash` and the lookup
digests, that is what answers "which artifact and table bytes decided this".

For regulated or long-retention compliance archives, store and cryptographically sign a
host-owned archive envelope with your KMS or Ed25519 signing key over this tuple:

`{ artifactSha256, schemaVersion, exprVersion, packageVersion, input, reportHash, timestamp, principalId }`

Axiom proves deterministic reproduction of `reportHash` from the retained artifact, tables, and
`input`; your host signature over that tuple proves who recorded the decision and when.
