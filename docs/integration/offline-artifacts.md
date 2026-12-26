# Offline artifacts, readiness, and long-term records

Before evaluating offline, a client device must verify two things: that its cached artifact matches
the expected version, and that all required lookup tables are installed and valid for the record's
date. `@azx-pbc/axiom-runtime/cache` provides pure verification functions for both checks without
touching storage, signing keys, or the system clock. This guide also covers reading and verifying
archived records years later using schema upcasting, signature checks, and lookup provenance.

Read alongside [Canonical and hashing semantics](../../spec/semantics/canonical-v1.md) (hashing,
readiness, and signatures), [Dataset semantics](../../spec/semantics/datasets-v1.md) (lookup
provenance), and [Evolution semantics](../../spec/semantics/evolution-v1.md) (upcasting).

## Division of responsibility

Offline evaluation splits pure verification from device storage and networking:

| Axiom guarantees                                                                                                                        | Your application owns                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Recomputes the artifact's canonical SHA-256 digest and rejects mismatches.                                                              | Distributing artifacts, pinning `expectedSha256`, and persisting admitted bytes.           |
| Checks every dataset pin referenced by a reachable rule: version, canonical digest, and (for data-bound tables) the record-date window. | Fetching and storing dataset versions, and implementing `LookupPort`.                      |
| Returns `admitted` or one of six structured failure reasons without mutating state.                                                     | Storing failure state, displaying stale/missing UI, and deciding whether to block or sync. |
| Records table ID, version, digest, lookup key, and matched row for every lookup resolution.                                             | Retaining evaluation reports and dataset bytes for the full retention period.              |
| Evaluates without a clock, network, or `Intl`, producing identical canonical report bytes and `reportHash` across runtimes.             | Supplying `recordDate`, evaluation environment, and archived inputs for replay.            |
| Rejects artifacts with unsupported `exprVersion` or newer `producerVersion` stamps.                                                     | Retaining every published schema version and publishing upcasters between versions.        |
| `verifySignature()` recomputes the binding digest over current record values.                                                           | Signing, key custody, revocation, signer identity, and trust policy.                       |
| Marks server-tier rules as `DEFERRED` on the device so you know server checks remain pending.                                           | Running server-tier checks on your backend and acting on the server verdict.               |

The table stops at verification, because that is where this door stops. Where the admitted bytes,
the device's drafts, its sealed reports and its queued submissions are kept is the `OfflineStore`
contract, also on `@azx-pbc/axiom-runtime/cache`. Two durable implementations of it ship from this
repository: `@azx-pbc/axiom-runtime/offline-sqlite` for Expo devices and Node services, and
`@azx-pbc/axiom-web/offline` for browsers. See [Offline SQL device store](./offline-sql.md) for
the SQLite schema, the two atomic operations and the adapters that connect `node:sqlite` or
`expo-sqlite`, and [Offline IndexedDB store](./offline-indexeddb.md) for the browser schema,
transaction model and connection lifecycle.

## 1. Admitting an artifact offline

Call `admitOfflineArtifact()` before opening a form session offline. It checks whether the cached
artifact and installed tables are valid for a given `recordDate`, returning `admitted` or one of six
structured failure reasons:

| Reason                  | Failure payload                                                                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `artifact_hash`         | `expected` (your pinned SHA-256) and `actual` (the digest computed from the cached artifact), showing which side does not match.                   |
| `no_record_date`        | `tables`: dataset IDs that require a `recordDate` (window-bound or data-bound pins, or pins missing from the device) when `recordDate` is omitted. |
| `table_digest_missing`  | `tables`: reachable pins specifying a version without a SHA-256 digest, making byte verification impossible.                                       |
| `table_digest_mismatch` | `tables`: installed tables whose canonical digest differs from the artifact's pin, with `expected` and `actual` digests.                           |
| `table_missing`         | `missing` (pinned `(tableId, tableVersion)` pairs not installed on the device) and `stale` (installed versions whose date window misses the date). |
| `table_stale`           | `stale`: installed pinned tables whose effective date window does not cover `recordDate`.                                                          |

### Reachable pins and canonical digests

Table requirements come from the reachable entries in `artifact.datasets`. For every
`{ tableId, tableVersion, sha256 }` referenced by a reachable rule:

1. The device must hold that exact `tableVersion`.
2. The canonical restricted-JSON text of that table must hash to `sha256`.
3. If the table is date-scoped, its effective window must cover `recordDate`.

Unreachable pins are ignored: the compiler omits unused pins, and admission allows older artifacts
that contain unreferenced pins. Client-targeted artifacts pin only the tables read by client-tier
rules, so devices never download tables used exclusively on the server. Artifacts with no reachable
table pins are admitted based on the artifact digest alone.

Both artifact and table digests are computed over canonical restricted-JSON text instead of raw file
bytes. This ensures bundles loaded through Vite, Metro, or Node's `readFile` hash identically. Each
table digest matches the `tableSha256` recorded in evaluation reports, preventing a republished
table with the same version number from silently replacing the pinned copy.

### When `recordDate` is required

- **Behavior-bound tables (`binding: 'behavior'`) without an effective window** are pinned to the
  case itself (`[DATA-2.1.2]`). If all reachable tables are behavior-bound with no window, admission
  succeeds with `recordDate: undefined`.
- **Data-bound tables (`binding: 'data'`) or any table declaring an effective window** require a
  `recordDate` to verify `[effectiveFrom, effectiveTo)`. Passing `undefined` fails with
  `no_record_date`.
- **Missing tables** are also included in `no_record_date` when `recordDate` is omitted, because
  admission cannot inspect a missing table's binding mode.

### Two-stage pin verification

Dataset digest verification runs in two places:

1. **At offline admission (`admitOfflineArtifact`):** Recomputes canonical digests for all reachable
   pinned tables before opening a session.
2. **At evaluation time (`evaluate` and related entry points):** Pairs `artifact.datasets` against
   the `LookupPort` in `env`. When the store implements `tableDigest`, every pinned table present in
   the store is verified before any rule executes. `MemoryLookupStore` implements `tableDigest`, and
   custom `LookupPort` implementations can add it to opt into the same check. A mismatch throws an
   `AxiomError` reporting `tableId`, `tableVersion`, `expected`, and `actual`. At evaluation time, a
   pin with a version but no digest is also rejected.

**Boundary of this check:** If a custom `LookupPort` does not implement `tableDigest` and bypasses
`admitOfflineArtifact`, the runtime cannot inspect its stored bytes and trusts the port's responses.
Implement `tableDigest` or verify storage integrity before constructing the port.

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

When admission fails, display a clear stale or missing-data UI and do not run evaluation. Evaluation
entry points also validate the artifact header: an unsupported `exprVersion` (anything other than
`1`), missing `schemaId`, non-integer `schemaVersion`, or missing `fields` throws immediately.

### Date-window coverage and lower-level helpers

An installed table covers `recordDate` in two cases:

- It has `binding: 'behavior'` and declares no window.
- It declares both window bounds and `effectiveFrom <= recordDate < effectiveTo`.

A data-bound table missing window bounds, or any table with malformed or inverted bounds, is marked
`stale` instead of open-ended.

Two lower-level helpers are exported alongside `admitOfflineArtifact`:

- `checkReadiness()` partitions a custom list of dataset requirements into `available`, `missing`,
  and `stale` buckets.
- `verifyArtifactHash()` compares canonical bytes against a SHA-256 digest and returns `false` on
  mismatch without throwing.

For a server host or a signed contract that must admit every table pin, including server-only pins
`admitOfflineArtifact` ignores on a client artifact, call
`admitPinnedDatasets({ pins, tables, recordDate })` from `@azx-pbc/axiom-runtime/cache`. It runs
the same table checks in the same order and returns `{ kind: 'admitted' }` or a `DatasetRefusal`
(`no_record_date`, `table_digest_missing`, `table_digest_mismatch`, `table_missing`, or
`table_stale`). A pin without `sha256` refuses `table_digest_missing` at digest verification;
an earlier `no_record_date` refusal takes precedence.

To compare one pin with a held document's canonical digest directly, use `datasetDigestMismatch()`
from `@azx-pbc/axiom-runtime/lookup`. It returns `undefined` when the digests agree and a
`DatasetDigestMismatch` naming `tableId`, `tableVersion`, `expected`, and `actual` when they
differ.

```typescript
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { admitPinnedDatasets } from '@azx-pbc/axiom-runtime/cache';
import type { DatasetAdmission, PinnedDatasetPin } from '@azx-pbc/axiom-runtime/cache';
import { datasetDigestMismatch } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

export function admitAllPins(
  pins: readonly PinnedDatasetPin[],
  tables: readonly LookupTableDocument[],
  recordDate: string | undefined,
): DatasetAdmission {
  return admitPinnedDatasets({ pins, tables, recordDate });
}

export function pinMatchesHeldTable(
  pin: { readonly tableId: string; readonly tableVersion: number; readonly sha256: string },
  held: LookupTableDocument,
): boolean {
  return datasetDigestMismatch(pin, canonicalHash(held)) === undefined;
}
```

## 2. `DEFERRED` on the device, resolved on the server

Server-tier rules cannot execute on client devices and report `DEFERRED` (`DEFERRED_SERVER_CHECK`).
Close-out gates that depend on server-tier checks also stay `DEFERRED` offline. When the device
syncs, your backend runs the server-tier checks and re-evaluates with its authoritative overlay,
environment, `recordDate`, and `tier: 'server'`, settling the rule (typically to `PASS` or `FAIL`).

Do not turn a network outage into a synthetic rule failure; leave the check `DEFERRED` until your
backend can run it. If a required context root is missing, any rule reading it reports `UNKNOWN`
(`CTX-2.1.4`). Hold the submission when any rule reports `UNKNOWN`, and call `inspectDeps()` to
find which context roots that rule requires.

## 3. Lookup provenance for audits

Every lookup resolved during evaluation records provenance in the report: table ID, version,
`tableSha256`, key, hit or miss, matched row, and stale reason when no version covered `recordDate`.
Auditors can inspect or replay the exact resolution years later.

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
  // `undefined` only when the outcome carries no provenance; a miss is provenance too:
  // the version asked, the reason, the record date.
  return toProvenance(resolution);
}
```

## 4. Reading archived records: `upcastRecord`, `selectEffectiveSchema`, and `verifySignature`

Field IDs are permanent across schema versions, while layouts and rules evolve. To read a record
captured under an older `schemaVersion`, retain every published schema in a `SchemaCatalogue` and
supply upcasters between versions. If a required intermediate version is missing from the catalogue,
`upcastRecord()` fails with `version_not_retained` instead of guessing.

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

`verifySignature()` recomputes the binding digest over the record's current values, the declared
`covers` target list, and the recorded `schemaVersion`, comparing every byte against the stored
digest. A `verified` result confirms data integrity only. It does not prove signer identity,
certificate validity, or whether the signature should be relied on. Enforce `status`, `signerRole`,
revocation, and EdDSA/blob trust policies in your backend (`[ACCESS-7.1.5]`).

Users cannot write `signature_ref` values directly: `checkWrite()` rejects `user`-origin writes to
signature fields, permitting only `system`-origin captures from your backend. Every
`signature_capture` field must also declare an explicit ordered `covers` list of field IDs at
compile time.

## Errors and fixes

| Signal                                        | Where to find the cause                    | How to fix                                                                                                                |
| --------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `artifact_hash` from `admitOfflineArtifact()` | `expected` and `actual` digests            | Refetch the artifact and verify its digest before evaluating.                                                             |
| `table_digest_mismatch`                       | `tableId`, `tableVersion`, and both hashes | Refetch the exact table version pinned by the artifact; do not reuse a modified copy under the same version.              |
| `AxiomError` during evaluation pairing        | `tableId`, `tableVersion`, and both hashes | Refetch the pinned table version, or implement `tableDigest` on custom `LookupPort` implementations for early detection.  |
| `table_digest_missing`                        | `tableId` and `tableVersion`               | Add the pinned SHA-256 digest to the artifact or pin set so every table pin includes it.                                  |
| `table_stale` / `out_of_range` lookup         | Pinned table window misses `recordDate`    | Install the dataset version whose window covers `recordDate`, or block evaluation.                                        |
| `version_not_retained`                        | `SchemaCatalogue` passed to `upcastRecord` | Retain every published schema version between `from` and `to` (`[EVOL-1.1.3]`).                                           |
| `field_unresolved` / `value_refused`          | `fieldId` and detail message               | Add an upcaster for the moved or re-typed field; pass exchange rates via `CurrencyContext`.                               |
| `unverifiable` signature                      | Diagnostic in verification outcome         | Retain the signature's recorded schema version in the catalogue (a missing version returns `unverifiable`, not tampered). |
| `DEFERRED_SERVER_CHECK`                       | Rule ID in report                          | Execute the server-tier rule on your backend and re-evaluate.                                                             |

## Compliance archiving and host responsibilities

Your infrastructure owns blob storage, EdDSA signing, booking locks, payment workflows, HTTP
transport, and artifact retention policies.

Note that `report.v1.json` is a closed schema (`unevaluatedProperties: false`) that records
`behaviorHash` and per-lookup `tableSha256` values, and intentionally omits the artifact's own
canonical SHA-256 (adding new top-level fields would change every existing `reportHash`). Store the
admitted `expectedSha256` alongside `reportHash` so audits can tie the report back to exact artifact
and table bytes.

For regulated or multi-year compliance archives, persist and cryptographically sign a host-owned
envelope with your KMS or Ed25519 key over this tuple:

```text
{ artifactSha256, schemaVersion, exprVersion, packageVersion, input, reportHash, timestamp, principalId }
```

Axiom proves deterministic reproduction of `reportHash` from the retained artifact, tables, and
`input`; your server signature over that tuple proves who recorded the decision and when.
