import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import { createEngine, evaluate } from '@azx-pbc/axiom-runtime';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type {
  AccessOverlay,
  CompiledSchema,
  EngineOutcome,
  IdFactory,
  SessionRefusal,
  SuggestedOperation,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { extractFromGuide } from '../../tools/extract-doc-snippets.js';

/**
 * The host-workflow page is a contract a reviewer checks, so it is read as one.
 *
 * The page answers one form requirement per row, each naming the authored pattern and the test or
 * snippet that proves it. An adopter reads the pattern; a reviewer reads the proof. Either kind of
 * row that silently disappears is a requirement nobody is told about, so the key list lives here
 * and the page is required to answer every key exactly once.
 *
 * The citations are the other half. A named test, corpus fixture or corpus vector that has been
 * renamed is a proof a reader cannot follow, and a `?fixture=` value the Web example no longer
 * registers is a journey a reader cannot run, so both are resolved here rather than trusted.
 */

const ROOT = join(import.meta.dirname, '..', '..');
const PAGE = 'docs/integration/host-a-workflow.md';
const WEB_ENTRY = 'examples/web/src/main.tsx';

/** The requirement keys the page must answer, in the order the page states them. */
const REQUIREMENTS = [
  'Typed entry: text, long text, phone, email, URL',
  'Address and coordinate, with host geocoding',
  'Numeric bounds, units, scale and money',
  'A format that varies by program',
  'Yes/no, select, radio, checkbox group, multiselect, rank, tags, rating, likert',
  'A searchable managed catalog',
  'Repeating line items, per-row rules, cardinality, row keys',
  'Multi-file upload with a per-file note and document type',
  'Typed document completeness',
  'Signature and acknowledgment',
  'A scheduled slot',
  'Computed value and an auditable override',
  'Cross-field consistency',
  'Bounds computed from other answers',
  'Blocking error versus warn-and-proceed with acknowledgment',
  'Validation against reference data',
  'Conditional show, hide, require and disable, sections included',
  'Defaults and narrowed option lists',
  'A conditionally required explanation',
  'Review outcome with a required explanation',
  'A checklist from earlier answers',
  'Per-principal visibility of one artifact',
  'Read-back of the report and readiness',
  'Stages, queues, scheduling, roles and linked records',
] as const;

/** The sections the page states once: the division and the four patterns a host writes. */
const SECTIONS = [
  '## The division, stated once',
  "## 1. A review reads the earlier stage's own artifact",
  '## 2. Warn and continue, with the acknowledgment as data',
  '## 3. A checklist whose rows come from earlier answers',
  '## 4. One primary gate verdict per artifact',
] as const;

const text = readFileSync(join(ROOT, PAGE), 'utf8');

/**
 * The inventory table's data rows, one cell list each.
 *
 * The table is read from its heading rather than from the first pipe in the file, so a second
 * table on the page cannot supply a row the inventory is missing, and the header and separator
 * rows are dropped by position rather than by their text.
 */
function inventoryRows(markdown: string): readonly (readonly string[])[] {
  const lines = markdown.split('\n');
  const heading = lines.findIndex((line) => line.trim() === '## The requirement inventory');
  if (heading === -1) return [];
  const rows: string[][] = [];
  let pipeLines = 0;
  for (const line of lines.slice(heading + 1)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) {
      if (pipeLines > 0) break;
      continue;
    }
    pipeLines += 1;
    if (pipeLines <= 2) continue;
    rows.push(
      trimmed
        .replace(/^\|/u, '')
        .replace(/\|$/u, '')
        .split('|')
        .map((cell) => cell.trim()),
    );
  }
  return rows;
}

/** The requirement keys the table does not answer, in the key list's order. */
function missingRequirements(rows: readonly (readonly string[])[]): readonly string[] {
  const answered = new Set(rows.map((cells) => cells[0] ?? ''));
  return REQUIREMENTS.filter((key) => !answered.has(key));
}

/** Every repository-relative path the page names, in code or in a table cell. */
function citedPaths(markdown: string): readonly string[] {
  const found = new Set<string>();
  for (const match of markdown.matchAll(
    /(?:^|[^A-Za-z0-9_/.-])((?:docs|spec|packages|test|examples)\/[A-Za-z0-9_./-]*[A-Za-z0-9_-])/gmu,
  )) {
    const cited = match[1];
    if (cited !== undefined) found.add(cited);
  }
  return [...found].sort();
}

/** The cited paths a filesystem does not hold. */
function unresolvedPaths(
  paths: readonly string[],
  exists: (repositoryPath: string) => boolean,
): readonly string[] {
  return paths.filter((cited) => !exists(cited));
}

/** Every `?fixture=` view value the page names, deduplicated. */
function citedExampleViews(markdown: string): readonly string[] {
  const found = new Set<string>();
  for (const match of markdown.matchAll(/\?fixture=([a-z][a-z0-9-]*)/gu)) {
    const view = match[1];
    if (view !== undefined) found.add(view);
  }
  return [...found].sort();
}

/** The views the Web example's entry registers under `?fixture=`. */
function registeredExampleViews(entry: string): readonly string[] {
  const found = new Set<string>();
  for (const match of entry.matchAll(/fixture === '([a-z][a-z0-9-]*)'/gu)) {
    const view = match[1];
    if (view !== undefined) found.add(view);
  }
  return [...found].sort();
}

const repoExists = (repositoryPath: string): boolean => existsSync(join(ROOT, repositoryPath));

/** One example module from the page, imported rather than restated in the test. */
async function snippetFromPage<T>(marker: string, fileName: string): Promise<T> {
  const snippet = extractFromGuide(PAGE, text).find((entry) => entry.source.includes(marker));
  if (snippet === undefined) throw new Error(`the page states no example containing ${marker}`);
  const directory = mkdtempSync(join(ROOT, '.workflow-touchpoints-'));
  try {
    const file = join(directory, fileName);
    writeFileSync(file, snippet.source, 'utf8');
    return (await import(pathToFileURL(file).href)) as T;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('the host-workflow page', () => {
  it('is linked from both documentation indexes and the capability sheet', () => {
    const integration = readFileSync(join(ROOT, 'docs/integration/README.md'), 'utf8');
    const docs = readFileSync(join(ROOT, 'docs/README.md'), 'utf8');
    const capabilities = readFileSync(join(ROOT, 'docs/capabilities.md'), 'utf8');
    expect(integration).toContain('](./host-a-workflow.md)');
    expect(docs).toContain('](./integration/host-a-workflow.md)');
    expect(capabilities).toContain('](./integration/host-a-workflow.md)');
  });

  it('states the division once and the four patterns a host writes', () => {
    const missing = SECTIONS.filter((heading) => !text.includes(`\n${heading}\n`));
    expect(missing).toEqual([]);
    // The division cites the two pages that own it, rather than restating their material.
    const division = text.slice(text.indexOf(SECTIONS[0]), text.indexOf(SECTIONS[1]));
    expect(division).toContain('](../architecture/boundaries.md)');
    expect(division).toContain('](./adoption-limits.md)');
  });

  it('answers every requirement once, with a pattern and a proof', () => {
    const rows = inventoryRows(text);
    expect(rows).toHaveLength(REQUIREMENTS.length);
    expect(missingRequirements(rows)).toEqual([]);
    for (const cells of rows) {
      const pattern = cells[1];
      const proof = cells[2];
      expect(cells).toHaveLength(3);
      // A pattern is prose an author acts on, and a proof names at least one repository path.
      expect((pattern ?? '').length).toBeGreaterThan(10);
      expect(citedPaths(proof ?? '').length).toBeGreaterThan(0);
    }
    // The page states each key once; a duplicated row would answer one requirement twice while
    // dropping another, which the count above cannot see.
    expect(new Set(rows.map((cells) => cells[0])).size).toBe(REQUIREMENTS.length);
  });

  it('cites only repository paths that exist', () => {
    const cited = citedPaths(text);
    // A page that names nothing would pass the resolution below without checking a citation.
    expect(cited.length).toBeGreaterThanOrEqual(20);
    expect(unresolvedPaths(cited, repoExists)).toEqual([]);
    // The browser journeys are cited by name, so the coverage cannot rot with a renamed spec.
    expect(cited.filter((path) => path.startsWith('examples/web/e2e/')).length).toBeGreaterThan(0);
  });

  it('names only views the Web example registers', () => {
    const views = citedExampleViews(text);
    expect(views.length).toBeGreaterThan(0);
    const registered = registeredExampleViews(readFileSync(join(ROOT, WEB_ENTRY), 'utf8'));
    expect(views.filter((view) => !registered.includes(view))).toEqual([]);
  });

  it('fails a page that drops a requirement row', () => {
    // A page of its own, so the parser and the key comparison are proved without the answer
    // depending on the real page, which the case above already requires to be complete.
    const planted = [
      '| Requirement | Authored pattern | Proof |',
      '| --- | --- | --- |',
      ...REQUIREMENTS.filter((key) => key !== 'A scheduled slot').map(
        (key) => `| ${key} | a pattern the author writes | \`docs/README.md\` |`,
      ),
    ].join('\n');
    const page = `## The requirement inventory\n\n${planted}\n`;
    expect(inventoryRows(page)).toHaveLength(REQUIREMENTS.length - 1);
    expect(missingRequirements(inventoryRows(page))).toEqual(['A scheduled slot']);
  });

  it('fails a page whose requirement table never starts', () => {
    // A renamed heading would otherwise make the table empty and every row comparison vacuous,
    // and a blank line inside a table ends it, so the rows after the gap are outside the table.
    expect(inventoryRows('# Page\n\n| Requirement | Pattern | Proof |\n')).toEqual([]);
    const gapped = [
      '## The requirement inventory',
      '',
      '| Requirement | Authored pattern | Proof |',
      '| --- | --- | --- |',
      '| A scheduled slot | a pattern | `docs/README.md` |',
      '',
      '| Read-back of the report and readiness | a pattern | `docs/README.md` |',
    ].join('\n');
    expect(inventoryRows(gapped)).toHaveLength(1);
    expect(missingRequirements([])).toEqual([...REQUIREMENTS]);
  });

  it('fails a citation that names no file, and a view the example dropped', () => {
    expect(unresolvedPaths(['docs/integration/no-such-page.md'], repoExists)).toEqual([
      'docs/integration/no-such-page.md',
    ]);
    // `?fixture=catalog` is registered, so the resolver is reading the entry rather than agreeing.
    const registered = registeredExampleViews(readFileSync(join(ROOT, WEB_ENTRY), 'utf8'));
    expect(registered).toContain('catalog');
    expect(citedExampleViews('Open `?fixture=layout` and `?fixture=layout` once.')).toEqual([
      'layout',
    ]);
    const planted = citedExampleViews('Open `?fixture=dropped`.');
    expect(planted.filter((view) => !registered.includes(view))).toEqual(['dropped']);
  });

  it('compiles multi-file rows with a document type and a per-file note', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 's_workflow_documents',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_documents',
            primitive: 'array',
            rowKey: { mode: 'assigned' },
            fields: [
              { fieldId: 'f_file', primitive: 'media_ref', control: 'media_capture' },
              {
                fieldId: 'f_document_type',
                primitive: 'string',
                control: 'select',
                options: [{ code: 'invoice', labelKey: 'document.invoice' }],
              },
              { fieldId: 'f_note', primitive: 'string', control: 'textarea' },
            ],
          },
        ],
        rules: [],
        messages: { 'document.invoice': { en: 'Invoice' } },
      }),
    );
    if (!result.ok) {
      throw new Error(
        result.diagnostics.map((entry) => `${entry.path}: ${entry.detail}`).join('\n'),
      );
    }
    expect(result.schema.fields[0]).toMatchObject({
      fieldId: 'f_documents',
      primitive: 'array',
      fields: [
        { fieldId: 'f_file', primitive: 'media_ref' },
        { fieldId: 'f_document_type', control: 'select' },
        { fieldId: 'f_note', control: 'textarea' },
      ],
    });
  });

  it('compiles and evaluates the auditable override companion the pages prescribe', () => {
    const members = ['original_computed', 'reason_code', 'note', 'overridden_by'] as const;
    for (const path of ['docs/authoring/computed-fields.md', PAGE, 'spec/semantics/rules-v1.md']) {
      const prose = readFileSync(join(ROOT, path), 'utf8');
      for (const member of members) expect(prose, path).toContain(`\`${member}\``);
    }
    const result = compile(
      JSON.stringify({
        schemaId: 's_workflow_auditable_override',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_value', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_override',
            primitive: 'record',
            fields: [
              { fieldId: 'original_computed', primitive: 'string', control: 'text' },
              { fieldId: 'reason_code', primitive: 'string', control: 'text' },
              { fieldId: 'note', primitive: 'string', control: 'textarea' },
              { fieldId: 'overridden_by', primitive: 'string', control: 'text' },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_value_default',
            kind: 'defaultCompute',
            scope: 'field',
            fieldId: 'f_value',
            overrideFieldId: 'f_override',
            evaluateOn: 'client',
            expr: '"computed"',
          },
        ],
        messages: {},
      }),
    );
    if (!result.ok) {
      throw new Error(
        result.diagnostics.map((entry) => `${entry.path}: ${entry.detail}`).join('\n'),
      );
    }
    const report = evaluate(result.schema, {
      values: {
        f_value: 'kept',
        f_override: {
          original_computed: 'computed',
          reason_code: 'MANUAL',
          note: 'Measured by hand.',
          overridden_by: 'reviewer-1',
        },
      },
    });
    expect(report.rules[0]).toMatchObject({ status: 'PASS', value: 'kept' });
  });

  it('computes a complete checklist whose natural row keys remain addressable', () => {
    const table = {
      tableId: 't_checklist',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'decision_table',
      hitPolicy: 'COLLECT',
      collectLimit: 10,
      columns: [
        { columnId: 'f_kind', primitive: 'string', role: 'key' },
        { columnId: 'f_item', primitive: 'string', role: 'output' },
        { columnId: 'f_note', primitive: 'string', role: 'output' },
      ],
      rows: [
        {
          rowId: 'row_a',
          key: ['a'],
          outcome: 'PASS',
          output: { f_item: 'row-a', f_note: 'Check the earlier answer.' },
        },
      ],
    } satisfies LookupTableDocument;
    const dataset = compileDataset({ format: 'json', text: JSON.stringify(table) });
    if (!dataset.ok) throw new Error('the checklist table did not compile');
    const result = compile(
      JSON.stringify({
        schemaId: 's_workflow_computed_checklist',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_kind', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_checklist',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_item' },
            fields: [
              { fieldId: 'f_item', primitive: 'string', control: 'text' },
              { fieldId: 'f_note', primitive: 'string', control: 'textarea' },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_checklist',
            kind: 'compute',
            scope: 'array',
            fieldId: 'f_checklist',
            evaluateOn: 'client',
            expr: 'decide_keys(t_checklist, [f_kind])',
          },
        ],
        datasets: [{ tableId: 't_checklist', tableVersion: 1 }],
        messages: {},
      }),
      { datasets: [dataset.dataset.declaration] },
    );
    if (!result.ok) {
      throw new Error(
        result.diagnostics.map((entry) => `${entry.path}: ${entry.detail}`).join('\n'),
      );
    }
    const engine = createEngine(result.schema, {
      input: {
        values: { f_kind: 'a' },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      env: { lookup: new MemoryLookupStore([table]) },
    });
    expect(engine.report().rules[0]).toMatchObject({
      status: 'PASS',
      value: [{ f_item: 'row-a', f_note: 'Check the earlier answer.' }],
    });
    expect(engine.getField('f_checklist').addressableRows).toEqual(['row-a']);
  });

  it('requires a non-blank acknowledgment only while the warning fires', async () => {
    const { outcomeOf } = await snippetFromPage<{
      readonly outcomeOf: (values: Readonly<Record<string, unknown>>) => string;
    }>('export function outcomeOf(', 'warning.ts');
    const cases = [
      { values: { f_area_sqm: '0' }, expected: 'BLOCKED' },
      {
        values: { f_area_sqm: '0', f_acknowledgement: 'Measured twice, zero.' },
        expected: 'SUBMIT',
      },
      { values: { f_area_sqm: '0', f_acknowledgement: '' }, expected: 'BLOCKED' },
      { values: { f_area_sqm: '0', f_acknowledgement: '   ' }, expected: 'BLOCKED' },
      { values: { f_area_sqm: '4' }, expected: 'SUBMIT' },
      { values: { f_area_sqm: '4', f_acknowledgement: '' }, expected: 'SUBMIT' },
      { values: { f_area_sqm: '4', f_acknowledgement: '   ' }, expected: 'SUBMIT' },
    ] as const;
    for (const { values, expected } of cases) {
      expect(outcomeOf(values), JSON.stringify(values)).toBe(expected);
    }
  });

  it('applies checklist writes under the principal’s overlay without minting natural ids', async () => {
    const { applyAlternative, seedRow } = await snippetFromPage<{
      readonly applyAlternative: (
        artifact: CompiledSchema,
        values: Readonly<Record<string, WireValue>>,
        operations: readonly SuggestedOperation[],
        idFactory: IdFactory,
        overlay: AccessOverlay,
        identity: Readonly<Record<string, readonly string[]>>,
      ) => EngineOutcome | SessionRefusal;
      readonly seedRow: (
        artifact: CompiledSchema,
        values: Readonly<Record<string, WireValue>>,
        members: Readonly<Record<string, WireValue>>,
        idFactory: IdFactory,
        overlay: AccessOverlay,
        identity: Readonly<Record<string, readonly string[]>>,
      ) => EngineOutcome | SessionRefusal;
    }>('export function applyAlternative(', 'checklist.ts');
    const artifact = {
      schemaId: 's_workflow_checklist',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_checklist',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item' },
          fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }],
        },
      ],
      rules: [],
    } satisfies CompiledSchema;
    let minted = 0;
    const idFactory = (): string => {
      minted += 1;
      return `minted-${String(minted)}`;
    };
    const overlay: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };
    const seeded = seedRow(
      artifact,
      { f_checklist: [] },
      { f_item: 'row-a' },
      idFactory,
      overlay,
      {},
    );
    const applied = applyAlternative(
      artifact,
      { f_checklist: [{ f_item: 'row-a' }] },
      [{ kind: 'append', fieldId: 'f_checklist', row: { f_item: 'row-b' } }],
      idFactory,
      overlay,
      {},
    );

    for (const outcome of [seeded, applied]) {
      expect(outcome).toMatchObject({ outcome: 'committed' });
      if (outcome.outcome !== 'committed') continue;
      expect(outcome.patches).toContainEqual(
        expect.objectContaining({ kind: 'structure', fieldId: 'f_checklist' }),
      );
    }
    expect(minted).toBe(0);
  });

  it('preserves stored assigned identities when the checklist helper resumes a record', async () => {
    const { seedRow } = await snippetFromPage<{
      readonly seedRow: (
        artifact: CompiledSchema,
        values: Readonly<Record<string, WireValue>>,
        members: Readonly<Record<string, WireValue>>,
        idFactory: IdFactory,
        overlay: AccessOverlay,
        identity: Readonly<Record<string, readonly string[]>>,
      ) => EngineOutcome | SessionRefusal;
    }>('export function seedRow(', 'checklist.ts');
    const artifact = {
      schemaId: 's_workflow_assigned_checklist',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_checklist',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'f_item', primitive: 'string', control: 'text' }],
        },
      ],
      rules: [],
    } satisfies CompiledSchema;
    let minted = 0;
    const outcome = seedRow(
      artifact,
      { f_checklist: [{ f_item: 'existing' }] },
      { f_item: 'added' },
      () => {
        minted += 1;
        return `minted-${String(minted)}`;
      },
      { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      { f_checklist: ['stored-row'] },
    );

    expect(outcome).toMatchObject({ outcome: 'committed' });
    if (outcome.outcome !== 'committed') return;
    expect(outcome.patches).toContainEqual(
      expect.objectContaining({
        kind: 'structure',
        fieldId: 'f_checklist',
        rowIds: ['stored-row', 'minted-1'],
      }),
    );
    expect(minted).toBe(1);
  });

  it('ties IdFactory minting to assigned rows, not natural or value rows', () => {
    const hostDoor = text
      .split('\n')
      .find((line) => line.includes('| an `append` or `insert` engine operation'));
    expect(hostDoor).toBeDefined();
    expect(hostDoor).toContain('`assigned`');
    expect(hostDoor).toContain('natural');
    expect(hostDoor).toContain('value');
    expect(hostDoor).toContain('`IdFactory`');
  });

  it('keeps managed catalog labels in host copy', () => {
    const start = text.indexOf('## Searchable catalogs and pinned reference data');
    const end = text.indexOf('## The requirement inventory');
    const section = text.slice(start, end).replace(/\s+/g, ' ');
    expect(section).toMatch(/labels[^.]*host copy/u);
  });
});
