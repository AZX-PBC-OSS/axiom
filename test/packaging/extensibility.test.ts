import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTROLS } from '@azx-pbc/axiom-runtime';
import type { Control } from '@azx-pbc/axiom-runtime';

/**
 * The extensibility matrix is the claim; this file is the gate.
 *
 * `docs/architecture/extensibility.md` states one row per host seam and one status for each:
 * open, closed by design or gap. The claims that can be mechanical are checked here rather than
 * trusted to stay true:
 *
 * - every row has a status and an executable proof, and every proof path and quoted test title
 *   resolves in the tree;
 * - every package door the matrix names is in that package's `exports` map;
 * - no published package takes a UI dependency;
 * - every package is `sideEffects: false` except a stylesheet pattern;
 * - the closed `Control` tuple and the reference adapter's slot map are the same set, every
 *   control is exercised by the served examples, and a `Readonly<Record<Control, …>>` adapter
 *   compiles into the slot map.
 *
 * The document is not generated: a renamed test is meant to fail this file until the matrix is
 * corrected, because a proof link that resolves to nothing is worse than no link.
 */

const ROOT = join(import.meta.dirname, '..', '..');
const DOC_PATH = 'docs/architecture/extensibility.md';
const SEAL_PATH = 'spec/release/expr-v1-answers.json';
const EXAMPLE_CONTROLS = 'packages/web/src/controls.tsx';
const CONTROL_CONTRACT = 'packages/web/src/__tests__/control-harness.tsx';
const CONTROL_WRITES = 'packages/web/src/__tests__/control-writes.test.tsx';

const DOC = readFileSync(join(ROOT, DOC_PATH), 'utf8');

/** One parsed row of the matrix, keyed by the column order the page states. */
interface Row {
  readonly extension: string;
  readonly contract: string;
  readonly where: string;
  readonly hostSupplies: string;
  readonly axiomKeeps: string;
  readonly status: string;
  readonly proof: string;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The matrix rows, from the header line to the first non-table line. */
function matrixRows(markdown: string): readonly Row[] {
  const lines = markdown.split('\n');
  const header = lines.findIndex(
    (line) =>
      line.trim().startsWith('|') && line.includes('Extension point') && line.includes('Proof'),
  );
  if (header < 0) throw new Error(`${DOC_PATH}: no matrix header`);
  const rows: Row[] = [];
  for (let index = header + 2; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!line.trim().startsWith('|')) break;
    const cells = line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim());
    if (cells.length !== 7) {
      throw new Error(`${DOC_PATH}: row ${String(index + 1)} has ${String(cells.length)} cells`);
    }
    const [extension, contract, where, hostSupplies, axiomKeeps, status, proof] = cells;
    if (
      extension === undefined ||
      contract === undefined ||
      where === undefined ||
      hostSupplies === undefined ||
      axiomKeeps === undefined ||
      status === undefined ||
      proof === undefined
    ) {
      throw new Error(`${DOC_PATH}: row ${String(index + 1)} is incomplete`);
    }
    rows.push({ extension, contract, where, hostSupplies, axiomKeeps, status, proof });
  }
  if (rows.length === 0) throw new Error(`${DOC_PATH}: the matrix has no rows`);
  return rows;
}

/** The status word a row states, with its emphasis and explanation stripped. */
function statusOf(row: Row): 'open' | 'closed by design' | 'gap' {
  const text = row.status.replace(/[*`]/gu, '').trim();
  for (const status of ['closed by design', 'open', 'gap'] as const) {
    if (text === status || text.startsWith(`${status} `) || text.startsWith(`${status} —`)) {
      return status;
    }
  }
  throw new Error(`${DOC_PATH}: ${row.extension} has no known status: ${row.status}`);
}

/** One proof entry: a repository path, optionally with text the file must contain. */
interface Proof {
  readonly path: string;
  readonly text: string | undefined;
  readonly executable: boolean;
}

/** The proof paths and titles in one row, read from its backticked tokens. */
function proofsOf(row: Row): readonly Proof[] {
  const proofs: Proof[] = [];
  for (const match of row.proof.matchAll(/`([^`]+)`/gu)) {
    const token = match[1];
    if (token === undefined) continue;
    const [path, ...rest] = token.split('::');
    if (path === undefined || path.trim() === '') continue;
    const text = rest.length === 0 ? undefined : rest.join('::');
    proofs.push({
      path: path.trim(),
      text,
      executable:
        path.startsWith('test/') ||
        path.startsWith('examples/') ||
        path.includes('/__tests__/') ||
        /\.(?:test|spec)\.tsx?$/u.test(path),
    });
  }
  return proofs;
}

/** Every package under `packages/`, with the manifest name and export doors. */
interface Package {
  readonly directory: string;
  readonly name: string;
  readonly manifest: Readonly<Record<string, unknown>>;
}

function publishedPackages(): readonly Package[] {
  return readdirSync(join(ROOT, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const file = join(ROOT, 'packages', entry.name, 'package.json');
      if (!existsSync(file)) return [];
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (!isRecord(parsed) || typeof parsed['name'] !== 'string') return [];
      return [{ directory: entry.name, name: parsed['name'], manifest: parsed }];
    });
}

const PACKAGES = publishedPackages();

const ROWS = matrixRows(DOC);

describe('the extensibility matrix', () => {
  it('has one known status and at least one executable proof per row', () => {
    expect(ROWS.length).toBeGreaterThanOrEqual(14);
    for (const row of ROWS) {
      expect(['open', 'closed by design', 'gap'], `${row.extension}: no status`).toContain(
        statusOf(row),
      );
      const proofs = proofsOf(row);
      expect(proofs.length, `${row.extension}: no proof`).toBeGreaterThan(0);
      expect(
        proofs.some((proof) => proof.executable),
        `${row.extension}: no test or example among its proofs`,
      ).toBe(true);
    }
  });

  it('names only proof paths and test titles that exist', () => {
    const problems: string[] = [];
    for (const row of ROWS) {
      for (const proof of proofsOf(row)) {
        const file = join(ROOT, proof.path);
        if (!existsSync(file)) {
          problems.push(`${row.extension}: ${proof.path} does not exist`);
          continue;
        }
        if (proof.text === undefined) continue;
        const content = readFileSync(file, 'utf8');
        if (!content.includes(proof.text)) {
          problems.push(`${row.extension}: ${proof.path} does not contain "${proof.text}"`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('names only published entry doors, and each resolves', () => {
    const byName = new Map(PACKAGES.map((entry) => [entry.name, entry]));
    const problems: string[] = [];
    for (const row of ROWS) {
      for (const match of row.where.matchAll(/@azx-pbc\/(axiom-[a-z-]+)(\/[A-Za-z0-9._/-]+)?/gu)) {
        const name = match[1];
        const subpath = match[2]?.slice(1) ?? '';
        if (name === undefined) continue;
        const found = byName.get(`@azx-pbc/${name}`);
        if (found === undefined) {
          problems.push(`${row.extension}: @azx-pbc/${name} is not a published package`);
          continue;
        }
        const token = subpath === '' ? `@azx-pbc/${name}` : `@azx-pbc/${name}/${subpath}`;
        const door = subpath === '' ? '.' : `./${subpath}`;
        const exports = found.manifest['exports'];
        if (!isRecord(exports) || !Object.hasOwn(exports, door)) {
          problems.push(`${row.extension}: ${token} resolves to ${door}, which is not exported`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('states the closed-language decision with its reason and its seal', () => {
    const expression = ROWS.find((row) => row.extension.includes('Expression language'));
    if (expression === undefined) {
      throw new Error(`${DOC_PATH} states no row for the expression language`);
    }

    expect(statusOf(expression)).toBe('closed by design');
    expect(expression.proof).toContain(SEAL_PATH);
    // The reason is the page's, not a reader's inference: portability, analysis and sealed
    // answers are the three facts the section states before it points at the lock.
    const lowered = DOC.toLowerCase();
    for (const reason of ['portability', 'static analysis', 'sealed answers']) {
      expect(lowered).toContain(reason);
    }
    expect(DOC).toContain(SEAL_PATH);

    const sealed: unknown = JSON.parse(readFileSync(join(ROOT, SEAL_PATH), 'utf8'));
    if (!isRecord(sealed) || !isRecord(sealed['answers'])) {
      throw new Error(`${SEAL_PATH} holds no answers object`);
    }
    expect(sealed['exprVersion']).toBe(1);
    expect(Object.keys(sealed['answers']).length).toBeGreaterThan(0);
  });
});

describe('the UI-dependency boundary', () => {
  /** The UI packages a published package may never declare, in any installing member. */
  const FORBIDDEN: readonly RegExp[] = [
    /^@radix-ui\//u,
    /^lucide-react$/u,
    /^@mantine\//u,
    /^(?:@?tailwind|tailwindcss)/u,
    /^@azx-pbc\/axiom-ui$/u,
  ];

  /**
   * Every dependency member a package can declare, including peers and optional deps.
   *
   * `devDependencies` is included on purpose: a package that tests against a UI kit has taken
   * the dependency even though its tarball does not ship it, and the boundary this gate states
   * is "no Axiom package is coupled to a design system", not only "no host installs one".
   */
  const MEMBERS = [
    'dependencies',
    'peerDependencies',
    'optionalDependencies',
    'devDependencies',
  ] as const;

  it('is empty for every package under packages/', () => {
    const findings: string[] = [];
    for (const entry of PACKAGES) {
      for (const member of MEMBERS) {
        const declared = entry.manifest[member];
        if (!isRecord(declared)) continue;
        for (const name of Object.keys(declared)) {
          if (FORBIDDEN.some((pattern) => pattern.test(name))) {
            findings.push(`packages/${entry.directory}: ${member}.${name}`);
          }
        }
      }
    }
    expect(findings).toEqual([]);
  });
});

describe('the published manifest contract', () => {
  it('is sideEffects: false, or exactly a stylesheet pattern', () => {
    for (const entry of PACKAGES) {
      const claim = entry.manifest['sideEffects'];
      const where = `packages/${entry.directory}/package.json`;
      if (claim === false) continue;
      expect(Array.isArray(claim), where).toBe(true);
      if (!Array.isArray(claim)) continue;
      expect(claim.length, where).toBeGreaterThan(0);
      for (const pattern of claim) {
        expect(typeof pattern, where).toBe('string');
        if (typeof pattern !== 'string') continue;
        expect(pattern.endsWith('.css'), `${where}: ${pattern} is not a stylesheet`).toBe(true);
      }
    }
  });
});

/*
 * The slot map the reference adapter publishes.
 *
 * `@azx-pbc/axiom-web` is a published package, but the mirror below is still the same type
 * expression with a deliberately local props type: the case beside it pins the package's own
 * declaration textually, so the two cannot drift without this file failing.
 */
type HostControlProps = { readonly controlId: string };
type HostControl = (props: HostControlProps) => null;
type HostSlotMap = Partial<Record<Control | 'signature' | 'media', HostControl>>;

/** A complete adapter, typed the way a host types its design-system mapping. */
const HOST_CONTROLS = {
  text: () => null,
  textarea: () => null,
  email: () => null,
  phone: () => null,
  url: () => null,
  password: () => null,
  barcode: () => null,
  select: () => null,
  radio: () => null,
  checkbox: () => null,
  combobox: () => null,
  switch: () => null,
  integer: () => null,
  decimal: () => null,
  money: () => null,
  quantity: () => null,
  duration: () => null,
  date: () => null,
  datetime: () => null,
  time: () => null,
  slider: () => null,
  media_capture: () => null,
  signature_capture: () => null,
  multiselect: () => null,
  rank: () => null,
  tags: () => null,
  rating: () => null,
  likert: () => null,
  percentage: () => null,
  timeslot: () => null,
  address: () => null,
  map: () => null,
} satisfies Readonly<Record<Control, HostControl>>;

/** The compile-time claim: a complete Control record is a valid slot map. */
const AS_SLOTS: HostSlotMap = HOST_CONTROLS;

/** The fixture keys a `Record<Control, …>` table declares, in source order. */
function fixtureKeys(source: string, name: string): readonly string[] {
  const start = source.indexOf(`const ${name}`);
  if (start < 0) return [];
  const end = source.indexOf('\n};', start);
  if (end < 0) return [];
  return [...source.slice(start, end).matchAll(/^ {2}([a-z_]+):/gmu)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

describe('the BYO control slot map', () => {
  it('accepts every Control in a type and in the reference adapter', () => {
    expect(Object.keys(AS_SLOTS).sort()).toEqual([...CONTROLS].sort());

    const source = readFileSync(join(ROOT, EXAMPLE_CONTROLS), 'utf8');
    // The example's contract, pinned so the mirror above is not a second opinion.
    expect(source).toContain(
      "export type ControlComponents = {\n  readonly [K in Control | 'signature' | 'media']?: ControlComponent | undefined;\n};",
    );
    expect(source).toContain('export interface ControlComponentProps');
    expect(source).toContain('export type ControlComponent =');
  });

  it('is exercised by the served examples for every control', () => {
    const contract = readFileSync(join(ROOT, CONTROL_CONTRACT), 'utf8');
    expect([...fixtureKeys(contract, 'CONTROL_FIXTURES')].sort()).toEqual([...CONTROLS].sort());

    // Two controls are deliberately read-only in the reference host; they are still mounted and
    // asserted there rather than omitted from the vocabulary.
    const writes = readFileSync(join(ROOT, CONTROL_WRITES), 'utf8');
    expect(writes).toContain("control: 'media_capture'");
    expect(writes).toContain("control: 'signature_capture'");
    expect(writes).toContain("describe('the pairs the reference host cannot write'");

    // The adapter is not a test fixture: two served examples mount it.
    expect(readFileSync(join(ROOT, 'examples/web/src/workspace.tsx'), 'utf8')).toContain(
      '<RenderedForm',
    );
    expect(readFileSync(join(ROOT, 'examples/preview/src/app.tsx'), 'utf8')).toContain(
      '<RenderedForm',
    );
  });
});
