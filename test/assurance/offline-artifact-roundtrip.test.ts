import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { parse } from '@babel/parser';
import { afterEach, describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import {
  canonicalHash,
  canonicalizeRestricted,
  evaluate,
  isRecord,
  parseRestrictedJson,
  utf8BytesOf,
} from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { CompiledSchema, EvaluationInput, LookupTableDocument } from '@azx-pbc/axiom-runtime';

/**
 * The offline story an adopter has to be able to trust:
 *
 * 1. a compiled artifact and its tables are stored as bytes, read back through the runtime's own
 *    admission door, and evaluated to the same report bytes as the in-memory artifact;
 * 2. one changed byte is refused, and the refusal names the digest, version or shape that failed;
 * 3. the evaluation path reaches no DOM, no Node built-in and no `process`, and it produces the
 *    same answer inside a real worker that imports only the published runtime doors;
 * 4. the artifact and a table document are plain JSON-serialisable values, so a React Native host
 *    can keep them in SQLite or AsyncStorage without a runtime-owned database.
 *
 * Every case compiles a real document through the public compiler and reads it back through the
 * public runtime entries, so it fails if the capability — not merely a helper — is removed.
 */

const REPOSITORY = path.resolve(import.meta.dirname, '../..');

const PRICE_TABLE: LookupTableDocument = {
  tableId: 't_price',
  tableVersion: 3,
  binding: 'data',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  effectiveFrom: '2026-01-01',
  effectiveTo: '2026-07-01',
  columns: [
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'price', primitive: 'money', role: 'output' },
  ],
  rows: [
    {
      rowId: 'row_north',
      key: ['north'],
      output: { price: { minor: '1050', currency: 'AUD', scale: 2 } },
    },
  ],
};

const RECORD: EvaluationInput = {
  values: { f_region: 'north', f_record_date: '2026-03-01' },
};

/** The compiled declaration the compiler needs to pin a table's canonical bytes. */
function declarationOf(document: LookupTableDocument) {
  const compiled = compileDataset({ format: 'json', text: JSON.stringify(document) });
  if (!compiled.ok) {
    throw new Error(`the fixture table did not compile: ${compiled.diagnostics[0]?.detail}`);
  }
  return compiled.dataset.declaration;
}

/** A device artifact: client-targeted, with one client rule that resolves the stored table. */
function offlineArtifact(): CompiledSchema {
  const document = {
    schemaId: 's_offline',
    schemaVersion: 2,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_region', primitive: 'string', control: 'text' },
      { fieldId: 'f_record_date', primitive: 'date', control: 'date' },
      {
        fieldId: 'f_price',
        primitive: 'record',
        fields: [
          { fieldId: 'price', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
        ],
      },
    ],
    datasets: [{ tableId: 't_price', tableVersion: 3 }],
    rules: [
      {
        ruleId: 'r_price',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_price',
        evaluateOn: 'client',
        expr: 'lookup(t_price, [f_region], f_record_date)',
      },
    ],
  };
  const result = compile(JSON.stringify(document), {
    target: 'client',
    datasets: [declarationOf(PRICE_TABLE)],
  });
  if (!result.ok) {
    throw new Error(
      `the fixture document did not compile: ${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path} ${entry.detail}`)
        .join('; ')}`,
    );
  }
  return result.schema;
}

function storeOf(table: LookupTableDocument): MemoryLookupStore {
  return new MemoryLookupStore([table]);
}

/**
 * The receipt members `evaluate` itself requires, used to narrow bytes read back from storage
 * without pretending a parse proves the full artifact contract.
 */
function isCompiledArtifact(value: unknown): value is CompiledSchema {
  if (!isRecord(value)) return false;
  const fields = value['fields'];
  return (
    value['exprVersion'] === 1 &&
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    Array.isArray(fields) &&
    fields.every((field) => isRecord(field))
  );
}

function isTableDocument(value: unknown): value is LookupTableDocument {
  return (
    isRecord(value) &&
    typeof value['tableId'] === 'string' &&
    typeof value['tableVersion'] === 'number' &&
    Number.isSafeInteger(value['tableVersion'])
  );
}

/** A directory that holds the bytes this suite writes, removed after each case. */
const directories: string[] = [];

function storageDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'axiom-offline-'));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

/** Write canonical text to a file and read the bytes back, as a host reads a stored blob. */
function storeText(directory: string, name: string, text: string): Uint8Array {
  const file = path.join(directory, name);
  const bytes = utf8BytesOf(text);
  writeFileSync(file, bytes);
  return new Uint8Array(readFileSync(file));
}

describe('a stored artifact is the artifact', () => {
  it('evaluates bytes read back from storage to the same report as the in-memory artifact', () => {
    const schema = offlineArtifact();
    const expectedSha256 = canonicalHash(schema);
    const originalBytes = canonicalizeRestricted(
      evaluate(schema, RECORD, { lookup: storeOf(PRICE_TABLE), tier: 'client' }),
    );

    const directory = storageDirectory();
    const artifactBytes = storeText(directory, 'artifact.json', canonicalizeRestricted(schema));
    const tableBytes = storeText(directory, 't_price.json', canonicalizeRestricted(PRICE_TABLE));

    const storedArtifact = parseRestrictedJson(new TextDecoder().decode(artifactBytes));
    const storedTable = parseRestrictedJson(new TextDecoder().decode(tableBytes));
    expect(isCompiledArtifact(storedArtifact)).toBe(true);
    expect(isTableDocument(storedTable)).toBe(true);
    if (!isCompiledArtifact(storedArtifact) || !isTableDocument(storedTable)) return;

    // The runtime's own admission door is what a device opens with, so the bytes pass through it
    // rather than being trusted because this test wrote them.
    expect(
      admitOfflineArtifact({
        artifact: storedArtifact,
        expectedSha256,
        tables: [storedTable],
        recordDate: '2026-03-01',
      }),
    ).toEqual({ kind: 'admitted' });

    const storedReport = evaluate(storedArtifact, RECORD, {
      lookup: storeOf(storedTable),
      tier: 'client',
    });
    expect(canonicalizeRestricted(storedReport)).toBe(originalBytes);
    expect(storedReport.reportHash).toBe(
      evaluate(schema, RECORD, { lookup: storeOf(PRICE_TABLE), tier: 'client' }).reportHash,
    );
    // The stored table's provenance digest is the pin the artifact carries, not a digest of the
    // file that happened to hold it.
    expect(storedReport.lookups).toContainEqual(
      expect.objectContaining({ tableSha256: canonicalHash(PRICE_TABLE) }),
    );
  });

  it('refuses a stored artifact after one byte changes, naming both digests', () => {
    const schema = offlineArtifact();
    const expectedSha256 = canonicalHash(schema);
    const text = canonicalizeRestricted(schema);
    const offset = text.indexOf('s_offline');
    expect(offset).toBeGreaterThan(0);

    const bytes = utf8BytesOf(text);
    const flipped = new Uint8Array(bytes);
    const at = offset + 1;
    flipped[at] = (flipped[at] ?? 0) ^ 1;

    const stored = parseRestrictedJson(new TextDecoder().decode(flipped));
    expect(isCompiledArtifact(stored)).toBe(true);
    if (!isCompiledArtifact(stored)) return;

    const admission = admitOfflineArtifact({
      artifact: stored,
      expectedSha256,
      tables: [PRICE_TABLE],
      recordDate: '2026-03-01',
    });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused' || admission.reason !== 'artifact_hash') {
      throw new Error(`expected artifact_hash, got ${JSON.stringify(admission)}`);
    }
    expect(admission.expected).toBe(expectedSha256);
    expect(admission.actual).toBe(canonicalHash(stored));
    expect(admission.actual).not.toBe(expectedSha256);
  });

  it('refuses a stored table after one byte changes under the same version', () => {
    const schema = offlineArtifact();
    const expectedSha256 = canonicalHash(schema);
    const text = canonicalizeRestricted(PRICE_TABLE);
    const offset = text.indexOf('1050');
    expect(offset).toBeGreaterThan(0);

    const bytes = utf8BytesOf(text);
    const flipped = new Uint8Array(bytes);
    const at = offset + 1;
    flipped[at] = (flipped[at] ?? 0) ^ 1;

    const stored = parseRestrictedJson(new TextDecoder().decode(flipped));
    expect(isTableDocument(stored)).toBe(true);
    if (!isTableDocument(stored)) return;

    // A version is a name, not the bytes the decision was made on: the gate recomputes the
    // canonical digest over what the device holds, so a same-version edit is refused rather than
    // resolved. This is the case that would be the finding if it were admitted.
    const admission = admitOfflineArtifact({
      artifact: schema,
      expectedSha256,
      tables: [stored],
      recordDate: '2026-03-01',
    });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused' || admission.reason !== 'table_digest_mismatch') {
      throw new Error(`expected table_digest_mismatch, got ${JSON.stringify(admission)}`);
    }
    expect(admission.tables).toEqual([
      {
        tableId: 't_price',
        tableVersion: 3,
        expected: canonicalHash(PRICE_TABLE),
        actual: canonicalHash(stored),
      },
    ]);
  });

  it('refuses a table the device holds only at another version, naming the pinned version', () => {
    const schema = offlineArtifact();
    const admission = admitOfflineArtifact({
      artifact: schema,
      expectedSha256: canonicalHash(schema),
      tables: [{ ...PRICE_TABLE, tableVersion: 4 }],
      recordDate: '2026-03-01',
    });
    expect(admission.kind).toBe('refused');
    if (admission.kind !== 'refused' || admission.reason !== 'table_missing') {
      throw new Error(`expected table_missing, got ${JSON.stringify(admission)}`);
    }
    expect(admission.missing).toEqual([
      {
        artifactId: 't_price',
        artifactVersion: 3,
        sha256: canonicalHash(PRICE_TABLE),
      },
    ]);
  });

  it('refuses an artifact whose shape this runtime cannot evaluate, naming the version member', () => {
    const schema = offlineArtifact();
    const misshapen: unknown = { ...schema, exprVersion: 2 };
    const stored = parseRestrictedJson(canonicalizeRestricted(misshapen));
    expect(isCompiledArtifact(stored)).toBe(false);
    if (isCompiledArtifact(stored)) return;

    // Admission is a digest gate, so it admits bytes whose digest the caller vouches for. Shape
    // is enforced at the evaluation entry's receipt, which names the member that failed rather
    // than reading a v2 artifact as a v1 one.
    expect(
      admitOfflineArtifact({
        artifact: stored as CompiledSchema,
        expectedSha256: canonicalHash(misshapen),
        tables: [PRICE_TABLE],
        recordDate: '2026-03-01',
      }),
    ).toEqual({ kind: 'admitted' });
    expect(() =>
      evaluate(stored as CompiledSchema, RECORD, { lookup: storeOf(PRICE_TABLE) }),
    ).toThrow(/exprVersion 2; this runtime implements 1/);
  });
});

describe('the JSON shape a React Native host stores', () => {
  it('round-trips an artifact through JSON text unchanged and admits it identically', () => {
    const schema = offlineArtifact();
    const expectedSha256 = canonicalHash(schema);
    const stored: unknown = JSON.parse(JSON.stringify(schema));
    expect(isCompiledArtifact(stored)).toBe(true);
    if (!isCompiledArtifact(stored)) return;

    // A SQLite `TEXT` column and an AsyncStorage string both deliver this transformation. The
    // canonical text, and therefore the digest and the admission answer, must not move with it.
    expect(canonicalizeRestricted(stored)).toBe(canonicalizeRestricted(schema));
    expect(canonicalHash(stored)).toBe(expectedSha256);
    expect(
      admitOfflineArtifact({
        artifact: stored,
        expectedSha256,
        tables: [PRICE_TABLE],
        recordDate: '2026-03-01',
      }),
    ).toEqual({ kind: 'admitted' });
    expect(
      canonicalizeRestricted(
        evaluate(stored, RECORD, { lookup: storeOf(PRICE_TABLE), tier: 'client' }),
      ),
    ).toBe(
      canonicalizeRestricted(
        evaluate(schema, RECORD, { lookup: storeOf(PRICE_TABLE), tier: 'client' }),
      ),
    );
  });

  it('round-trips a table document unchanged and re-admits it under the artifact’s pin', () => {
    const schema = offlineArtifact();
    const expectedSha256 = canonicalHash(schema);
    const stored: unknown = JSON.parse(JSON.stringify(PRICE_TABLE));
    expect(isTableDocument(stored)).toBe(true);
    if (!isTableDocument(stored)) return;

    expect(canonicalizeRestricted(stored)).toBe(canonicalizeRestricted(PRICE_TABLE));
    // The compiler pins the table's canonical digest, and the device recomputes it from the
    // document it read back, so the two values below are the whole storage contract for a table.
    expect(canonicalHash(stored)).toBe(declarationOf(PRICE_TABLE).sha256);
    expect(
      admitOfflineArtifact({
        artifact: schema,
        expectedSha256,
        tables: [stored],
        recordDate: '2026-03-01',
      }),
    ).toEqual({ kind: 'admitted' });
    expect(
      canonicalizeRestricted(evaluate(schema, RECORD, { lookup: storeOf(stored), tier: 'client' })),
    ).toBe(
      canonicalizeRestricted(
        evaluate(schema, RECORD, { lookup: storeOf(PRICE_TABLE), tier: 'client' }),
      ),
    );
  });

  it('reports the pin the host must keep beside the bytes', () => {
    const schema = offlineArtifact();
    // The artifact itself carries the table identity, version and digest; the only fact the host
    // adds is the artifact digest it was told to expect, which it must store with the bytes.
    expect(schema.datasets).toEqual([
      { tableId: 't_price', tableVersion: 3, sha256: canonicalHash(PRICE_TABLE) },
    ]);
    expect(canonicalHash(schema)).toMatch(/^[0-9a-f]{64}$/);
    expect(schema.schemaVersion).toBe(2);
  });
});

/** The resolved answer the worker posts back. Narrowed at the thread boundary. */
interface OfflineWorkerTrapCheck {
  readonly armed: readonly string[];
  readonly trapWorks: boolean;
}

interface OfflineWorkerOutcome {
  readonly admission: Readonly<{ kind: string; reason?: string }>;
  readonly reportBytes: string | null;
  readonly trapCheck: OfflineWorkerTrapCheck;
}

interface OfflineWorkerInput {
  readonly artifactText: string;
  readonly expectedSha256: string;
  readonly tableText: string;
  readonly recordText: string;
}

function isTrapCheck(value: unknown): value is OfflineWorkerTrapCheck {
  return (
    isRecord(value) &&
    Array.isArray(value['armed']) &&
    value['armed'].every((name) => typeof name === 'string') &&
    typeof value['trapWorks'] === 'boolean'
  );
}

function isWorkerOutcome(value: unknown): value is OfflineWorkerOutcome {
  if (!isRecord(value) || !isRecord(value['admission'])) return false;
  const reportBytes = value['reportBytes'];
  return (
    typeof value['admission']['kind'] === 'string' &&
    (reportBytes === null || typeof reportBytes === 'string') &&
    isTrapCheck(value['trapCheck'])
  );
}

/** Run one evaluation in a real worker and settle on the message it posts back. */
function runOfflineWorker(input: OfflineWorkerInput): Promise<OfflineWorkerOutcome> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./offline-evaluation-worker.mjs', import.meta.url), {
      workerData: input,
    });
    let settled = false;
    worker.once('message', (message: unknown) => {
      settled = true;
      try {
        if (!isWorkerOutcome(message)) throw new Error('the worker posted an unexpected shape');
        resolve(message);
      } catch (error) {
        reject(error);
      }
      void worker.terminate();
    });
    worker.once('error', (error) => {
      if (!settled) reject(error);
      void worker.terminate();
    });
    worker.once('exit', (code) => {
      if (!settled) {
        reject(new Error(`the offline worker exited ${String(code)} before posting a result`));
      }
    });
  });
}

describe('the evaluation path runs in a worker with no host globals', () => {
  it('matches the main thread byte for byte inside a worker that imports only published doors', async () => {
    const schema = offlineArtifact();
    const expectedSha256 = canonicalHash(schema);
    const mainBytes = canonicalizeRestricted(
      evaluate(schema, RECORD, { lookup: storeOf(PRICE_TABLE), tier: 'client' }),
    );

    const outcome = await runOfflineWorker({
      artifactText: canonicalizeRestricted(schema),
      expectedSha256,
      tableText: canonicalizeRestricted(PRICE_TABLE),
      recordText: canonicalizeRestricted(RECORD),
    });

    expect(outcome.admission).toEqual({ kind: 'admitted' });
    expect(outcome.reportBytes).toBe(mainBytes);
    // The traps were armed before the runtime loaded and never tripped, and the deliberate check
    // after evaluation shows the trap mechanism can fail. Together they are the runtime half of
    // the claim; the module-closure check below is the static half.
    expect(outcome.trapCheck).toEqual({
      armed: ['window', 'document', 'localStorage', 'navigator', 'process'],
      trapWorks: true,
    });
  });

  it('imports only the published runtime doors from the worker fixture', () => {
    const fixture = path.join(REPOSITORY, 'test/assurance/offline-evaluation-worker.mjs');
    const specifiers = moduleSpecifiers(parseModule(readFileSync(fixture, 'utf8')));
    const unpublished = specifiers.filter(
      (specifier) =>
        specifier !== 'node:worker_threads' && !specifier.startsWith('@azx-pbc/axiom-runtime'),
    );
    expect(unpublished).toEqual([]);
    expect(specifiers).toContain('@azx-pbc/axiom-runtime');
    expect(specifiers).toContain('@azx-pbc/axiom-runtime/cache');
    expect(specifiers).toContain('@azx-pbc/axiom-runtime/lookup');
  });

  it('reaches no DOM global, no process and no node built-in in the evaluator closure', () => {
    const dist = path.join(REPOSITORY, 'packages/runtime/dist');
    const entries = ['evaluate.js', 'cache/index.js', 'lookup/index.js'].map((entry) =>
      path.join(dist, entry),
    );
    const scans = scanClosure(entries);
    // A closure that silently stopped at one entry would make the empty lists below meaningless.
    expect(scans.length).toBeGreaterThan(30);
    const scanned = new Set(scans.map((scan) => path.relative(dist, scan.file)));
    expect(scanned).toContain('evaluate.js');
    expect(scanned).toContain(`cache${path.sep}index.js`);
    expect(scanned).toContain(`lookup${path.sep}index.js`);

    const nodeImports = scans.flatMap((scan) =>
      scan.specifiers
        .filter((specifier) => specifier.startsWith('node:'))
        .map((specifier) => `${relative(scan.file)} imports ${specifier}`),
    );
    expect(nodeImports).toEqual([]);

    const globals = scans.flatMap((scan) =>
      scan.forbidden.map(
        (reference) => `${relative(scan.file)}:${String(reference.line)} reads ${reference.name}`,
      ),
    );
    expect(globals).toEqual([]);
  });

  it('flags a planted DOM global, process and node import, so the check can fail', () => {
    const planted = [
      "import { readFileSync } from 'node:fs';",
      'export function label() {',
      '  return window.document.title + String(process.pid);',
      '}',
      "export const modules = import('node:path');",
    ].join('\n');
    const scan = scanSource('planted.js', planted);
    expect(scan.specifiers).toEqual(['node:fs', 'node:path']);
    // `document` here is a property of `window`, not a global read, so the walk must not report
    // it; a token scan would, which is why this check parses the module.
    expect(scan.forbidden).toEqual([
      { name: 'window', line: 3 },
      { name: 'process', line: 3 },
    ]);
  });
});

/**
 * Static module-closure proof, over the shipped `dist` a consumer loads.
 *
 * The walk parses each `.js` with `@babel/parser` so comments, template text and member names are
 * syntax rather than text: a doc comment that says "window" is not a read of the host's `window`.
 */

const FORBIDDEN_GLOBALS: ReadonlySet<string> = new Set([
  'window',
  'document',
  'localStorage',
  'navigator',
  'process',
]);

interface ParsedNode {
  readonly type: string;
  readonly [member: string]: unknown;
}

interface ForbiddenReference {
  readonly name: string;
  readonly line: number;
}

interface ModuleScan {
  readonly file: string;
  readonly specifiers: readonly string[];
  readonly forbidden: readonly ForbiddenReference[];
}

function isNode(value: unknown): value is ParsedNode {
  return isRecord(value) && typeof value['type'] === 'string';
}

function relative(file: string): string {
  return path.relative(REPOSITORY, file);
}

function childNodes(node: ParsedNode): readonly ParsedNode[] {
  const children: ParsedNode[] = [];
  for (const [member, child] of Object.entries(node)) {
    if (member === 'loc' || member === 'extra' || member === 'comments') continue;
    if (member === 'leadingComments' || member === 'trailingComments') continue;
    for (const value of Array.isArray(child) ? child : [child]) {
      if (isNode(value)) children.push(value);
    }
  }
  return children;
}

function lineOf(node: ParsedNode): number {
  const loc = node['loc'];
  if (!isRecord(loc)) return 1;
  const start = loc['start'];
  if (!isRecord(start) || typeof start['line'] !== 'number') return 1;
  return start['line'];
}

function parseModule(source: string): ParsedNode {
  return parse(source, { sourceType: 'module', errorRecovery: false }) as unknown as ParsedNode;
}

/** Every module specifier a parsed module declares, static or dynamic. */
function moduleSpecifiers(module: ParsedNode): readonly string[] {
  const specifiers: string[] = [];
  const stringValue = (value: unknown): string | undefined =>
    isNode(value) && value['type'] === 'StringLiteral' && typeof value['value'] === 'string'
      ? value['value']
      : undefined;
  const visit = (node: ParsedNode): void => {
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration': {
        const specifier = stringValue(node['source']);
        if (specifier !== undefined) specifiers.push(specifier);
        break;
      }
      case 'ImportExpression': {
        const argument = Array.isArray(node['arguments']) ? node['arguments'][0] : node['source'];
        const specifier = stringValue(argument);
        if (specifier !== undefined) specifiers.push(specifier);
        break;
      }
      case 'CallExpression': {
        const callee = node['callee'];
        if (!isNode(callee) || callee.type !== 'Import') break;
        const argument = Array.isArray(node['arguments']) ? node['arguments'][0] : undefined;
        const specifier = stringValue(argument);
        if (specifier !== undefined) specifiers.push(specifier);
        break;
      }
      default:
        break;
    }
    for (const child of childNodes(node)) visit(child);
  };
  visit(module);
  return specifiers;
}

/** Every name a module declares, so a local `document` is not mistaken for the host's. */
function boundNames(module: ParsedNode): ReadonlySet<string> {
  const bound = new Set<string>();
  const visit = (node: ParsedNode): void => {
    switch (node.type) {
      case 'VariableDeclarator':
        collectPatternNames(node['id'], bound);
        break;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        collectPatternNames(node['id'], bound);
        collectPatternNames(node['params'], bound);
        break;
      case 'ClassDeclaration':
      case 'ClassExpression':
        collectPatternNames(node['id'], bound);
        break;
      case 'ImportSpecifier':
      case 'ImportDefaultSpecifier':
      case 'ImportNamespaceSpecifier':
        collectPatternNames(node['local'], bound);
        break;
      case 'CatchClause':
        collectPatternNames(node['param'], bound);
        break;
      default:
        break;
    }
    for (const child of childNodes(node)) visit(child);
  };
  visit(module);
  return bound;
}

function collectPatternNames(pattern: unknown, into: Set<string>): void {
  if (Array.isArray(pattern)) {
    for (const entry of pattern) collectPatternNames(entry, into);
    return;
  }
  if (!isNode(pattern)) return;
  switch (pattern.type) {
    case 'Identifier':
      if (typeof pattern['name'] === 'string') into.add(pattern['name']);
      return;
    case 'ObjectPattern': {
      const properties = pattern['properties'];
      if (!Array.isArray(properties)) return;
      for (const property of properties) {
        if (!isNode(property)) continue;
        collectPatternNames(
          property.type === 'RestElement' ? property['argument'] : property['value'],
          into,
        );
      }
      return;
    }
    case 'ArrayPattern': {
      const elements = pattern['elements'];
      if (!Array.isArray(elements)) return;
      for (const element of elements) collectPatternNames(element, into);
      return;
    }
    case 'RestElement':
      collectPatternNames(pattern['argument'], into);
      return;
    case 'AssignmentPattern':
      collectPatternNames(pattern['left'], into);
      return;
    default:
      return;
  }
}

function isNonReference(node: ParsedNode, parent: ParsedNode | undefined): boolean {
  if (parent === undefined) return false;
  const holds = (member: string): boolean => parent[member] === node;
  switch (parent.type) {
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return holds('property') && parent['computed'] !== true;
    case 'ObjectProperty':
    case 'ObjectMethod':
      // A shorthand `{ document }` reads the binding, so it stays a reference.
      return holds('key') && parent['computed'] !== true && parent['shorthand'] !== true;
    case 'ClassMethod':
    case 'ClassProperty':
    case 'ClassAccessorProperty':
      return holds('key') && parent['computed'] !== true;
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
      return holds('label');
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
      return true;
    case 'ExportSpecifier':
      return holds('exported');
    default:
      return false;
  }
}

/** Every free read of a forbidden global in a parsed module. */
function forbiddenReads(module: ParsedNode): readonly ForbiddenReference[] {
  const bound = boundNames(module);
  const found: ForbiddenReference[] = [];
  const visit = (node: ParsedNode, parent: ParsedNode | undefined): void => {
    if (
      node.type === 'Identifier' &&
      typeof node['name'] === 'string' &&
      FORBIDDEN_GLOBALS.has(node['name']) &&
      !bound.has(node['name']) &&
      !isNonReference(node, parent)
    ) {
      found.push({ name: node['name'], line: lineOf(node) });
    }
    for (const child of childNodes(node)) visit(child, node);
  };
  visit(module, undefined);
  return found;
}

function scanSource(file: string, source: string): ModuleScan {
  const module = parseModule(source);
  return { file, specifiers: moduleSpecifiers(module), forbidden: forbiddenReads(module) };
}

/** Every runtime module a published entry reaches through relative imports. */
function scanClosure(entries: readonly string[]): readonly ModuleScan[] {
  const scans = new Map<string, ModuleScan>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || scans.has(file)) continue;
    if (!existsSync(file) || !statSync(file).isFile()) {
      throw new Error(`${relative(file)} is not built; run \`pnpm typecheck\` before this suite`);
    }
    const scan = scanSource(file, readFileSync(file, 'utf8'));
    scans.set(file, scan);
    for (const specifier of scan.specifiers) {
      if (specifier.startsWith('.')) queue.push(path.resolve(path.dirname(file), specifier));
    }
  }
  return [...scans.values()];
}
