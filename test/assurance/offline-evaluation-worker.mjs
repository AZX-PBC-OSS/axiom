/**
 * The offline evaluation worker.
 *
 * This is the harness half of the worker proof: it imports only the published runtime doors a
 * React Native or Web host imports — the root entry, `./cache` and `./lookup` — and reaches no
 * compiler, no source path and no Node-only runtime module. The one `node:` import below is the
 * test harness itself (`worker_threads`), which is how the parent hands the bytes over and reads
 * the answer back; it is not part of the evaluation path.
 *
 * Before the runtime is loaded, every host global the evaluation path must not touch is replaced
 * with a getter that throws. A runtime that reads one fails the worker rather than returning a
 * report. After evaluation the traps are removed, and one is re-armed and tripped deliberately so
 * the parent can see the mechanism itself works.
 *
 * The worker admits the artifact exactly as a device would, then evaluates only when admitted.
 * Everything it receives is text, because that is what a host reads back from SQLite or
 * AsyncStorage, and everything it returns is either a plain data object or canonical text.
 */

import { parentPort, workerData } from 'node:worker_threads';

if (parentPort === null) throw new Error('the offline worker is not running inside a worker');

const { artifactText, expectedSha256, tableText, recordText } = workerData;

const trappedNames = ['window', 'document', 'localStorage', 'navigator', 'process'];
const descriptors = new Map(
  trappedNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
);

function armTraps() {
  for (const name of trappedNames) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        throw new Error(`the offline evaluation read globalThis.${name}`);
      },
    });
  }
}

function disarmTraps() {
  for (const name of trappedNames) {
    const descriptor = descriptors.get(name);
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, descriptor);
  }
}

armTraps();

// These imports run with the traps armed: module initialisation is part of the path under test.
const { canonicalizeRestricted, evaluate, parseRestrictedJson } = await import(
  '@azx-pbc/axiom-runtime'
);
const { admitOfflineArtifact } = await import('@azx-pbc/axiom-runtime/cache');
const { MemoryLookupStore } = await import('@azx-pbc/axiom-runtime/lookup');

const artifact = parseRestrictedJson(artifactText);
const table = parseRestrictedJson(tableText);
const record = parseRestrictedJson(recordText);
const recordDate = record.values.f_record_date;

const admission = admitOfflineArtifact({
  artifact,
  expectedSha256,
  tables: [table],
  recordDate,
});

// A refused admission is not a fallback: the worker posts the refusal and evaluates nothing,
// which is the same branch a host renders as a stale or missing screen.
let reportBytes = null;
if (admission.kind === 'admitted') {
  const report = evaluate(artifact, record, {
    lookup: new MemoryLookupStore([table]),
    tier: 'client',
  });
  reportBytes = canonicalizeRestricted(report);
}

disarmTraps();

// Prove the trap mechanism was real, not a set of getters nobody installed.
let trapWorks = false;
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  get() {
    throw new Error('trap check');
  },
});
try {
  Reflect.get(globalThis, 'window');
} catch {
  trapWorks = true;
}
Reflect.deleteProperty(globalThis, 'window');

parentPort.postMessage({
  admission,
  reportBytes,
  trapCheck: { armed: trappedNames, trapWorks },
});
