import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { Socket } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  canonicalizeRestricted,
  describeFormState,
  evaluate,
  evaluateSubmission,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { DOCUMENT, DOCUMENT_TEXT, INPUT } from './fixtures.js';

/**
 * Offline behaviour: an evaluation reaches no network.
 *
 * The claim is proved twice, because either proof alone is weak. The dynamic half installs a
 * trap on every network entry point the host can offer and runs the whole public path — compile,
 * evaluate, describe, export, admit — so a call fails the test by name rather than by timing out.
 * The static half reads the shipped `dist` the way a bundler does, so a path the test did not
 * happen to take cannot hide an import.
 */

const repoRoot = path.resolve(import.meta.dirname, '../..');

/** Every network entry point a Node or browser host exposes, trapped for the duration of one test. */
interface NetworkTrap {
  readonly calls: string[];
  release: () => void;
}

function trapNetwork(): NetworkTrap {
  const calls: string[] = [];
  const restore: (() => void)[] = [];
  const trip = (name: string): never => {
    calls.push(name);
    throw new Error(`network access attempted: ${name}`);
  };

  const define = (target: object, key: string, value: unknown): void => {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
    restore.push(() => {
      if (descriptor === undefined) {
        Reflect.deleteProperty(target, key);
      } else {
        Object.defineProperty(target, key, descriptor);
      }
    });
  };

  define(globalThis, 'fetch', () => Promise.reject(new Error('network access attempted: fetch')));
  define(globalThis, 'XMLHttpRequest', function Trapped(): never {
    return trip('XMLHttpRequest');
  });
  define(globalThis, 'WebSocket', function Trapped(): never {
    return trip('WebSocket');
  });
  define(globalThis, 'EventSource', function Trapped(): never {
    return trip('EventSource');
  });

  const originalConnect = Socket.prototype.connect;
  Socket.prototype.connect = function trappedConnect(): never {
    return trip('net.Socket.connect');
  };
  restore.push(() => {
    Socket.prototype.connect = originalConnect;
  });

  const originalLookup = dns.lookup;
  // `Reflect.set` writes the trap without restating a host signature the stub does not honour;
  // the point of the case is that any call trips, so no argument shape is modelled.
  Reflect.set(dns, 'lookup', () => trip('dns.lookup'));
  restore.push(() => {
    Reflect.set(dns, 'lookup', originalLookup);
  });

  for (const [name, module_] of [
    ['http', http],
    ['https', https],
  ] as const) {
    for (const method of ['request', 'get'] as const) {
      const original = module_[method];
      (module_ as unknown as Record<string, unknown>)[method] = (): never =>
        trip(`${name}.${method}`);
      restore.push(() => {
        (module_ as unknown as Record<string, unknown>)[method] = original;
      });
    }
  }

  return {
    calls,
    release: () => {
      while (restore.length > 0) restore.pop()?.();
    },
  };
}

/** The built entry a static claim reads; a clean tree is that claim's precondition, not a skip. */
function requireBuilt(relative: string): string {
  const root = path.join(repoRoot, relative);
  if (!existsSync(root)) {
    throw new Error(`${relative} is not built; run \`pnpm typecheck\` before this suite`);
  }
  return root;
}

/** Every `.js` file under `root`, recursively. */
/** Every JavaScript file under a built directory; a source map or declaration is not shipped code. */
function javascriptFiles(root: string): readonly string[] {
  const stat = statSync(root);
  if (stat.isFile()) return /\.(?:js|mjs|cjs)$/u.test(root) ? [root] : [];
  return readdirSync(root).flatMap((entry) => javascriptFiles(path.join(root, entry)));
}

/** A Node built-in of any kind, then the network APIs a bundle could reach directly. */
const NODE_BUILTIN_TOKENS: readonly string[] = ["from 'node:", 'from "node:'];

const NETWORK_TOKENS: readonly string[] = [
  "from 'node:http'",
  'from "node:http"',
  "from 'node:https'",
  'from "node:https"',
  "from 'node:net'",
  'from "node:net"',
  "from 'node:dns'",
  'from "node:dns"',
  'fetch(',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
];

describe('a network-free evaluation', () => {
  let trap: NetworkTrap;

  beforeEach(() => {
    trap = trapNetwork();
  });

  afterEach(() => {
    trap.release();
  });

  it('trips on the entry points it traps, so an empty call list is evidence of no call', async () => {
    // Without this case the two cases below could pass on a trap that silently installed
    // nothing, which would make them prose rather than proof.
    expect(
      () => new (globalThis as unknown as { XMLHttpRequest: new () => unknown }).XMLHttpRequest(),
    ).toThrow(/network access attempted: XMLHttpRequest/);
    expect(
      () =>
        new (globalThis as unknown as { WebSocket: new (url: string) => unknown }).WebSocket(
          'ws://127.0.0.1:9',
        ),
    ).toThrow(/network access attempted: WebSocket/);
    expect(() => (http.get as unknown as (url: string) => unknown)('http://127.0.0.1:9')).toThrow(
      /network access attempted: http\.get/,
    );
    expect(() =>
      (dns.lookup as unknown as (host: string, callback: () => void) => unknown)(
        'example.invalid',
        () => {},
      ),
    ).toThrow(/network access attempted: dns\.lookup/);
    expect(trap.calls).toEqual(['XMLHttpRequest', 'WebSocket', 'http.get', 'dns.lookup']);

    // `fetch` is trapped as a rejected promise rather than a throw, so it is checked for its
    // refusal alone: a resolved fetch would be a hole in the trap.
    await expect(
      (globalThis as unknown as { fetch: (url: string) => Promise<unknown> }).fetch(
        'http://127.0.0.1:9',
      ),
    ).rejects.toThrow(/network access attempted: fetch/);
  });

  it('compiles, evaluates and describes a record with every network entry point trapped', () => {
    const result = compile(DOCUMENT_TEXT);
    expect(result.ok, result.ok ? '' : JSON.stringify(result.diagnostics)).toBe(true);
    if (!result.ok) return;
    const compiled = result.schema;

    const report = evaluate(compiled, INPUT, { tier: 'client' });
    expect(report.reportHash).toMatch(/^[0-9a-f]{64}$/);

    // The other public reads a host makes in the same offline session.
    expect(describeFormState(compiled, INPUT).fields).toHaveLength(DOCUMENT.fields.length);
    expect(canonicalizeRestricted(exportSubmission(compiled, INPUT, { tier: 'client' }))).toContain(
      'on-screen',
    );

    const admission = admitOfflineArtifact({
      artifact: compiled,
      expectedSha256: canonicalHash(compiled),
      tables: [],
      recordDate: '2026-03-01',
    });
    expect(admission.kind).toBe('admitted');

    // A wrong pin is a refusal, not a fetch: the point is that neither arm reaches the network.
    const refused = admitOfflineArtifact({
      artifact: compiled,
      expectedSha256: report.reportHash,
      tables: [],
      recordDate: '2026-03-01',
    });
    expect(refused.kind === 'refused' ? refused.reason : undefined).toBe('artifact_hash');

    expect(trap.calls).toEqual([]);
  });

  it('judges an untrusted submission body offline', () => {
    const result = compile(DOCUMENT_TEXT);
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const compiled: CompiledSchema = result.schema;
    const body: unknown = JSON.parse(canonicalizeRestricted({ values: INPUT.values }));

    const outcome = evaluateSubmission(
      compiled,
      body,
      { tier: 'server' },
      { overlay: INPUT.overlay, redacted: INPUT.redacted },
    );
    expect(outcome.outcome).toBe('evaluated');
    expect(trap.calls).toEqual([]);

    // The same host facts stated in the body are refused at the member path, before any
    // evaluation can reach a network seam.
    const returned = evaluateSubmission(
      compiled,
      JSON.parse(canonicalizeRestricted({ values: INPUT.values, overlay: INPUT.overlay })),
      { tier: 'server' },
    );
    expect(
      returned.outcome === 'evaluated'
        ? undefined
        : { code: returned.refusal.code, path: returned.refusal.path },
    ).toEqual({ code: 'ENGINE_ERROR', path: '$.overlay' });
  });

  it('ships a runtime graph with no Node built-in and no network API', () => {
    // A missing build is a failure, not a skip: the static claim is about the shipped bytes.
    const runtimeDist = requireBuilt('packages/runtime/dist');
    const offenders = javascriptFiles(runtimeDist).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      const found = [...NODE_BUILTIN_TOKENS, ...NETWORK_TOKENS].filter((token) =>
        text.includes(token),
      );
      return found.length === 0 ? [] : [`${path.relative(repoRoot, file)}: ${found.join(', ')}`];
    });
    expect(offenders).toEqual([]);
  });

  it('keeps the compiler library entry free of Node built-ins, leaving them to the CLI', () => {
    const compilerDist = requireBuilt('packages/compiler/dist');
    const libraryFiles = javascriptFiles(compilerDist).filter((file) => {
      const relative = path.relative(compilerDist, file);
      // The CLI is the one documented I/O path (`docs/architecture/boundaries.md`); the
      // browser-safe entry and everything it reaches must not carry a Node built-in.
      return relative !== 'cli.js' && !relative.startsWith(`cli${path.sep}`);
    });
    const offenders = libraryFiles.filter((file) => {
      const text = readFileSync(file, 'utf8');
      return text.includes("from 'node:") || text.includes('from "node:');
    });
    expect(offenders.map((file) => path.relative(repoRoot, file))).toEqual([]);
  });
});
