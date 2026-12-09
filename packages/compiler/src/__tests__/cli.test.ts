import { spawn, spawnSync } from 'node:child_process';
import { chmod, readFile, readdir, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compile, schemaDiagnosticRepair, verifyPublishReadiness } from '@azx-pbc/axiom-compiler';
import { MAX_INPUT_BYTES } from '../csv/limits.js';
import { MAX_DATASET_CELL_BYTES, MAX_DATASET_INPUT_BYTES } from '../datasets/limits.js';
import {
  CHILD_TIMEOUT_MS,
  cliPath,
  removeScratchDirs,
  runAxiom,
  scratchDir,
  scratchDocument,
  scratchFile,
} from './cli-harness.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const corpusSchema = path.join(repoRoot, 'spec/corpus/walking-skeleton/basic.schema.json');

/**
 * Per-case accumulated-overrun guard for CLI cases in this file, distinct from `runAxiom`'s
 * per-child `CHILD_TIMEOUT_MS` ceiling in `cli-harness.ts`.
 *
 * Every case spawns `node dist/cli.js` over a real document: process start plus a compile is
 * O(compile) work per spawn, and multi-spawn cases under a loaded pool crossed Vitest's default
 * timeout. `spawnSync`'s `timeout` terminates a hung child and rethrowing `result.error` supplies
 * `ETIMEDOUT`; keeping `CHILD_TIMEOUT_MS` below `HANG_GUARD_MS` lowers hang latency and improves
 * multi-spawn attribution, while Vitest's `testTimeout` (`HANG_GUARD_MS`) is a post-hoc
 * accumulated-overrun guard checked only after the synchronous body returns. Tests here assert
 * exit codes and printed bytes, never elapsed time.
 */
const HANG_GUARD_MS = CHILD_TIMEOUT_MS * 2;
vi.setConfig({ testTimeout: HANG_GUARD_MS });

afterEach(removeScratchDirs);

/**
 * A scratch document built from the corpus schema, so a test states the declaration it
 * means to add rather than depending on the corpus's exact whitespace.
 */
async function scratchSchema(
  name: string,
  mutate: (document: Record<string, unknown>) => void,
): Promise<string> {
  const source = await readFile(corpusSchema, 'utf8');
  const document = JSON.parse(source) as Record<string, unknown>;
  mutate(document);
  return scratchDocument(name, document);
}

function fields(document: Record<string, unknown>): Record<string, unknown>[] {
  const value = document['fields'];
  if (!Array.isArray(value)) throw new Error('the corpus schema lost its fields');
  return value as Record<string, unknown>[];
}

function fieldById(document: Record<string, unknown>, fieldId: string): Record<string, unknown> {
  const found = fields(document).find((field) => field['fieldId'] === fieldId);
  if (found === undefined) throw new Error(`the corpus schema has no ${fieldId}`);
  return found;
}

/**
 * A path whose stat already proves it over `limit`, with no permission to read it.
 *
 * The file is sparse, so the test writes no megabytes, and unreadable, so a reader that opened it
 * before deciding would report EACCES instead of the bound. The size refusal is therefore the
 * only outcome the boundary can produce.
 */
async function oversizedPath(name: string, limit: number): Promise<string> {
  const file = path.join(await scratchDir(), name);
  await writeFile(file, '');
  await truncate(file, limit + 1);
  await chmod(file, 0o000);
  return file;
}

/**
 * A dataset CSV of exactly the 16 MiB dataset input bound, with every other bound satisfied.
 *
 * The padding sits in one declared output cell so the only boundary this fixture crosses is the
 * input size: 1,000 data rows, four columns and a last cell well under 64 KiB. The text is ASCII,
 * so a code-unit count is its UTF-8 byte count.
 */
function exactLimitCsv(): string {
  const header = 'rowId,code,band,note\n';
  const rows: string[] = [];
  for (let index = 0; index < 999; index += 1) {
    const label = String(index).padStart(4, '0');
    rows.push(`row_${label},CODE_${String(index)},BAND,${'x'.repeat(16_750)}\n`);
  }
  const prefix = 'row_0999,CODE_999,BAND,';
  const used = header.length + rows.reduce((total, row) => total + row.length, 0);
  const lastPadding = MAX_DATASET_INPUT_BYTES - used - prefix.length - 1;
  if (lastPadding <= 0 || lastPadding > MAX_DATASET_CELL_BYTES) {
    throw new Error('the exact-limit fixture no longer fits the cell bound');
  }
  rows.push(`${prefix}${'x'.repeat(lastPadding)}\n`);
  const text = header + rows.join('');
  if (text.length !== MAX_DATASET_INPUT_BYTES) {
    throw new Error('the exact-limit fixture is not exactly at the bound');
  }
  return text;
}

/** An authored schema with one decimal field and a `validate` rule carrying both vectors. */
function amountDocument(): Record<string, unknown> {
  return {
    schemaId: 'demo_cli',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
    messages: { 'validate.amount': { en: 'Amount must be at least zero.' } },
    rules: [
      {
        ruleId: 'r_amount',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.amount',
        expr: 'f_amount >= 0',
        testCases: [
          { caseId: 'c_negative', values: { f_amount: '-1' }, expected: 'FAIL' },
          { caseId: 'c_positive', values: { f_amount: '1' }, expected: 'PASS' },
        ],
      },
    ],
  };
}

/** A behaviour-bound set table, the smallest catalog a schema can declare a reference to. */
function regionTable(): Record<string, unknown> {
  return {
    tableId: 't_regions',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'set',
    values: ['METRO', 'REGIONAL'],
  };
}

/** A schema whose one rule reads a declared set table, so it needs a compiled declaration. */
function regionDocument(expr: string): Record<string, unknown> {
  return {
    schemaId: 'demo_dataset_ref',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_region', primitive: 'string', control: 'text' }],
    datasets: [{ tableId: 't_regions', tableVersion: 1 }],
    messages: { 'validate.region': { en: 'The region is not supported.' } },
    rules: [
      {
        ruleId: 'r_region',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_region',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.region',
        expr,
      },
    ],
  };
}

/** One version of a two-column lookup table, so a catalog can be built from documents. */
function priceDocument(
  tableVersion: number,
  effectiveFrom: string,
  effectiveTo: string,
  rate = '1250',
): Record<string, unknown> {
  return {
    tableId: 't_prices',
    tableVersion,
    binding: 'data',
    kind: 'lookup',
    effectiveFrom,
    effectiveTo,
    hitPolicy: 'UNIQUE',
    columns: [
      { columnId: 'region', primitive: 'string', role: 'key' },
      { columnId: 'unit_rate', primitive: 'money', role: 'output' },
    ],
    rows: [
      {
        rowId: 'row_metro',
        key: ['METRO'],
        output: { unit_rate: { minor: rate, currency: 'AUD', scale: 2 } },
      },
    ],
  };
}

function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rulesOf(artifact: unknown): Record<string, unknown>[] {
  if (!isRecord(artifact)) throw new Error('the artifact is not an object');
  const rules = artifact['rules'];
  if (!Array.isArray(rules)) throw new Error('the artifact declares no rules');
  return rules as Record<string, unknown>[];
}

describe('axiom-cli check', () => {
  it('exits 0 and names the document it accepted', () => {
    const run = runAxiom(['check', corpusSchema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('valid');
    expect(run.stdout).toContain('demo_walking_skeleton');
  });

  it('accepts an authored document that compiles', async () => {
    const schema = await scratchFile(
      'authored.schema.json',
      `${JSON.stringify(
        {
          schemaId: 'demo_authored_cli',
          schemaVersion: 1,
          exprVersion: 1,
          fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
          messages: { 'validate.amount': { en: 'Amount must be at least {limit}.' } },
          rules: [
            {
              ruleId: 'r_amount',
              kind: 'validate',
              scope: 'field',
              fieldId: 'f_amount',
              severity: 'block',
              evaluateOn: 'client',
              messageKey: 'validate.amount',
              params: { limit: '0' },
              expr: 'f_amount >= 0',
            },
          ],
        },
        null,
        2,
      )}\n`,
    );
    const run = runAxiom(['check', schema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('demo_authored_cli');
  });

  it('exits 1 and names the slot of an authored expression that does not type', async () => {
    // `check` runs the compiler, so an authored expression the language refuses is a
    // failure here rather than a document that only looks valid. This is the authored
    // spelling of the slot; the case below is the compiled one the metaschema also admits.
    const schema = await scratchSchema('untyped.schema.json', (document) => {
      const rules = document['rules'];
      if (!Array.isArray(rules) || rules.length === 0) throw new Error('the corpus lost its rules');
      const first = rules[0] as Record<string, unknown>;
      first['expr'] = 'not "hello"';
    });
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('TYPE_MISMATCH');
    expect(run.stderr).toContain('$.rules[0].expr');
  });

  it('exits 1 when a compiled expression is statically invalid', async () => {
    // The metaschema proves the node's shape, not its type. `axiom-cli check` runs the same
    // compiler a caller uses, so a well-shaped `not "hello"` is refused here too.
    const schema = await scratchSchema('bad-expression.schema.json', (document) => {
      const rules = document['rules'];
      if (!Array.isArray(rules) || rules.length === 0) throw new Error('the corpus lost its rules');
      const first = rules[0] as Record<string, unknown>;
      first['expr'] = {
        kind: 'not',
        args: [{ kind: 'literal', domain: 'string', value: 'hello' }],
      };
    });
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('TYPE_MISMATCH');
    expect(run.stderr).toContain('$.rules[0].expr');
  });

  it('exits 1 and names the path when the document is not a valid schema', async () => {
    const source = await readFile(corpusSchema, 'utf8');
    const schema = await scratchFile(
      'unknown-keyword.schema.json',
      source.replace(
        '"schemaId": "demo_walking_skeleton",',
        '"schemaId": "demo_walking_skeleton",\n  "surprise": true,',
      ),
    );
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('SCHEMA_INVALID');
    expect(run.stderr).toContain('$.surprise');
    expect(run.stdout).toBe('');
  });

  it('exits 1 on a duplicate JSON member', async () => {
    const source = await readFile(corpusSchema, 'utf8');
    const schema = await scratchFile(
      'duplicate-member.schema.json',
      source.replace(
        '"schemaId": "demo_walking_skeleton",',
        '"schemaId": "demo_walking_skeleton",\n  "schemaId": "shadowed",',
      ),
    );
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('JSON_INGEST_ERROR');
    expect(run.stderr).toContain('schemaId');
  });

  it('exits 2 when the file cannot be read, keeping the operating-system cause', () => {
    const run = runAxiom(['check', path.join(tmpdir(), 'axiom-missing-schema.json')]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('cannot read');
    expect(run.stderr).toContain('ENOENT');
  });

  it('exits 1 with a structured ingest failure on malformed JSON', async () => {
    const schema = await scratchFile('malformed.schema.json', '{ "schemaId": ');
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('JSON_INGEST_ERROR');
    expect(run.stderr).toContain('malformed.schema.json');
  });

  it('reports an empty document as empty rather than as a bad number', async () => {
    // A whitespace-only file has no token at all; reading it as a malformed number would send
    // an author looking for decimal advice in a document that contains nothing.
    const schema = await scratchFile('empty.schema.json', '  \n\t\n');
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('JSON_INGEST_ERROR');
    expect(run.stderr).toContain('the document is empty');
    // The defect is a *number* refusal, not the word "number": the shared repair sentence ends
    // with advice about JSON numbers for every ingest refusal, and banning the word would fail
    // on that boilerplate rather than on the empty document being misread.
    expect(run.stderr).not.toMatch(/not a canonical JSON integer|unsafe integer/u);
  });

  it('exits 1 with a structured ingest failure on a deeply nested document', async () => {
    const schema = await scratchFile(
      'deep.schema.json',
      `${'['.repeat(100_000)}1${']'.repeat(100_000)}`,
    );
    const run = runAxiom(['check', schema]);
    // The depth bound is what turns hostile input into a diagnostic an operator can read;
    // a `RangeError` here would mean the reader hit the stack before the bound did.
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('JSON_INGEST_ERROR');
    expect(run.stderr).toMatch(/nesting deeper than \d+ levels/);
    expect(run.stderr).not.toContain('RangeError');
    expect(run.stderr).not.toContain('Maximum call stack');
  });

  it('names the reason when a wide vector exhausts the metaschema walk', async () => {
    // The depth bound above is an ingestion bound, and it does not reach this document: it is
    // three levels deep and parses cleanly. What ends the walk is breadth. One systematic typo in
    // a wide vector — camelCase members where the closed `wireValue` union wants declared fieldIds
    // — fails every branch of that union for every element, so the validator accumulates six
    // figures of reasons and raises `RangeError` from inside `validate()` rather than returning
    // them. Walking again with the walk stopped at the first failing keyword names the one reason
    // to fix, and the volume of what it prints no longer depends on the width of the vector.
    const records = Array.from({ length: 6000 }, (_, index) => ({
      lineId: `l${String(index)}`,
      points: 1,
    }));
    const schema = await scratchSchema('wide-vector.schema.json', (document) => {
      document['fields'] = [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'line_id' },
          fields: [
            { fieldId: 'line_id', primitive: 'string', control: 'text' },
            { fieldId: 'points', primitive: 'integer', control: 'integer' },
          ],
        },
      ];
      document['messages'] = { 'validate.wide': { en: 'A recorded line is not counted.' } };
      document['rules'] = [
        {
          ruleId: 'r_wide',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_lines',
          severity: 'block',
          evaluateOn: 'server',
          messageKey: 'validate.wide',
          expr: 'count_where(line in f_lines: line.points > 0) > 0',
          testCases: [
            {
              caseId: 'c_narrow',
              values: { f_lines: [{ line_id: 'l0', points: 1 }] },
              expected: 'PASS',
            },
            { caseId: 'c_wide', values: { f_lines: records }, expected: 'PASS' },
          ],
        },
      ];
    });

    const run = runAxiom(['check', schema]);
    const lines = run.stderr.split('\n').filter((line) => line !== '');

    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    // The cause, at the slot that carries it — not the generic "could not complete" line, and
    // not the ~250 000 restatements the exhaustive walk would have produced at this width.
    expect(run.stderr).toContain('SCHEMA_INVALID: propertyNames: Property name "lineId"');
    expect(run.stderr).toContain('$.rules[0].testCases[1].values.f_lines[0]');
    // One systematic typo is one reason however wide the vector repeats it: the printed volume
    // is a property of the mistake, not of the 6000 elements that share it.
    expect(lines).toHaveLength(1);
    expect(run.stderr).not.toContain('\n    at ');
    expect(run.stderr).not.toContain('Node.js v');
  });

  it('refuses bytes that are not valid UTF-8 instead of repairing them', async () => {
    // `readFile(path, 'utf8')` replaces every malformed sequence with U+FFFD, which would
    // let a corrupted document pass as valid. The verdict must bind the bytes on disk.
    const directory = await scratchDir();
    const schema = path.join(directory, 'invalid.schema.json');
    const valid = await readFile(corpusSchema);
    const bytes = new Uint8Array(valid);
    const firstQuote = bytes.indexOf(0x22);
    bytes[firstQuote + 1] = 0xff;
    await writeFile(schema, bytes);
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('not valid UTF-8');
  });

  it('ignores exactly one leading byte-order mark and reports the document as valid', async () => {
    // RFC 8259 section 8.1 permits ignoring a BOM. A Windows-authored schema is common
    // enough that the alternative — a misleading number-token error — is not useful.
    const source = await readFile(corpusSchema, 'utf8');
    const schema = await scratchFile('bom.schema.json', `\uFEFF${source}`);
    const run = runAxiom(['check', schema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('valid');
  });

  it('exits 2 with the operating-system cause for a directory argument', async () => {
    const directory = await scratchDir();
    const run = runAxiom(['check', directory]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('cannot read');
    expect(run.stderr).toContain('EISDIR');
  });

  it('spells out bidi control characters so a diagnostic cannot be reordered', async () => {
    // Every Unicode `Bidi_Control` code point reorders or marks the rest of the line
    // (U+202A-U+202E embed/override, U+2066-U+2069 isolate, U+200E/U+200F the implicit
    // marks and U+061C the Arabic letter mark), so a document could otherwise disguise
    // which path a refusal names while the bytes stay invisible.
    const bidiCodes = [
      '61c',
      '200e',
      '200f',
      '202a',
      '202b',
      '202c',
      '202d',
      '202e',
      '2066',
      '2067',
      '2068',
      '2069',
    ];
    const bidiCharacters = bidiCodes.map((code) => String.fromCodePoint(Number.parseInt(code, 16)));
    const schema = await scratchSchema('bidi-key.schema.json', (document) => {
      document[`${bidiCharacters.join('')}shadow`] = true;
    });
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('SCHEMA_INVALID');
    for (const code of bidiCodes) {
      expect(run.stderr).toContain(`<${code}>`);
    }
    for (const character of bidiCharacters) {
      expect(run.stderr).not.toContain(character);
    }
  });

  it('never writes terminal control sequences from the document to the operator', async () => {
    // A diagnostic interpolates what the document declared, and not all of it is
    // constrained: the validator quotes an offending property name back, and `option.code`
    // is any non-empty string. Emitting those bytes raw would let a schema drive the
    // terminal (OSC 8 injects a clickable link into a log), so they are spelled instead.
    const unknownMember = await scratchSchema('escape-key.schema.json', (document) => {
      document['\u001b[31mroot\u001b[0m'] = true;
    });
    const keyRun = runAxiom(['check', unknownMember]);
    expect(keyRun.status).toBe(1);
    expect(keyRun.stderr).toContain('SCHEMA_INVALID');
    expect(keyRun.stderr).toContain('<1b>');
    expect(keyRun.stderr).not.toContain('\u001b');

    const duplicateOption = await scratchSchema('escape-option.schema.json', (document) => {
      fieldById(document, 'f_note')['options'] = [
        {
          code: '\u001b]8;;http://evil\u0007click\u001b]8;;\u0007',
          labelKey: 'validate.measure_sum',
        },
        {
          code: '\u001b]8;;http://evil\u0007click\u001b]8;;\u0007',
          labelKey: 'validate.fee_total',
        },
      ];
    });
    const optionRun = runAxiom(['check', duplicateOption]);
    expect(optionRun.status).toBe(1);
    // The refusal is still legible, and still names the code that was declared twice.
    expect(optionRun.stderr).toContain('DUPLICATE_IDENTIFIER');
    expect(optionRun.stderr).toContain('<1b>');
    expect(optionRun.stderr).toContain('<07>');
    expect(optionRun.stderr).not.toContain('\u001b');
    expect(optionRun.stderr).not.toContain('\u0007');
  });

  it('type-checks an expression against the tables --dataset compiles', async () => {
    // A `datasetRef` names only a table id, so the checker needs the compiled declaration;
    // `--dataset` is the CLI's way of supplying it, and without it the expression is
    // refused rather than silently left unchecked.
    const schema = await scratchDocument(
      'dataset-ref.schema.json',
      regionDocument('in_set(t_regions, f_region)'),
    );
    const table = await scratchDocument('regions.json', regionTable());

    const withoutTable = runAxiom(['check', schema]);
    expect(withoutTable.status).toBe(1);
    expect(withoutTable.stderr).toContain('DATASET_DECLARATION_MISSING');
    // An author reads the document member that pins the table and the flag that supplies it;
    // `options.datasets` alone names an API the command line never asks them to write.
    expect(withoutTable.stderr).toContain('`datasets` member');
    expect(withoutTable.stderr).toContain('--dataset');
    expect(withoutTable.stderr).toContain('`check`, `compile` or `test`');

    const withTable = runAxiom(['check', schema, '--dataset', table]);
    expect(withTable.stderr).toBe('');
    expect(withTable.status).toBe(0);
  });

  it('bounds an over-long astral root member path at 256 code points in SCHEMA_INVALID CLI output', async () => {
    // Non-identifier root members render as `$["..."]` (3 leading code points before the name),
    // so 252 ASCII chars place U+1F600 at code point 256 to pin surrogate-safe path truncation.
    const pathPrefix = `${'u'.repeat(252)}\u{1F600}`;
    const longMember = `${pathPrefix}${'z'.repeat(200)}`;
    const schema = await scratchDocument('overlong-root-member.schema.json', {
      schemaId: 'overlong_root',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
      rules: [],
      [longMember]: true,
    });
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('SCHEMA_INVALID');
    expect(run.stderr).toContain(`$["${pathPrefix}...: SCHEMA_INVALID`);
    expect(run.stderr).toContain(`\`${'u'.repeat(64)}...\``);
    expect(run.stderr).not.toContain('z'.repeat(20));
  });

  it('preserves a legal long dotted messageKey path intact in SCHEMA_INVALID CLI output', async () => {
    // A legal dotted `messageKey` with a segment longer than 64 chars stays under the 256-code-point
    // schema display cap and must not be `.`-split or segment-truncated.
    const dottedKey = `section_one.${'segment_'.repeat(10)}leaf`;
    const schema = await scratchDocument('long-dotted-message-key.schema.json', {
      schemaId: 'long_dotted_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
      messages: { [dottedKey]: {} },
      rules: [],
    });
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('SCHEMA_INVALID');
    expect(run.stderr).toContain(`$.messages["${dottedKey}"]: SCHEMA_INVALID`);
  });

  it('bounds an over-long astral enum value at 64 code points while preserving the admitted list in SCHEMA_INVALID CLI output', async () => {
    const prefix = `${'v'.repeat(63)}\u{1F600}`;
    const longControl = `${prefix}${'z'.repeat(2000)}`;
    const schema = await scratchDocument('overlong-enum-control.schema.json', {
      schemaId: 'overlong_enum_control',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_ok', primitive: 'string', control: longControl }],
      rules: [],
    });
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    const lines = run.stderr.trim().split('\n');
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(line).toContain(
      `$.fields[0].control: SCHEMA_INVALID: \`${prefix}...\` is not one of the values this member admits; it admits \`text\``,
    );
    expect(line).toContain('`timeslot`');
    expect(line).toContain('Change the member the detail names');
    expect(line).not.toContain('z'.repeat(20));
  });

  it('preserves the complete admitted operator list for a mistyped structured callOperator in SCHEMA_INVALID CLI output', async () => {
    const schema = await scratchDocument('mistyped-call-operator.schema.json', {
      schemaId: 'mistyped_call_operator',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_ok',
          primitive: 'string',
          control: 'text',
          visibleWhen: {
            kind: 'call',
            op: 'zzz_not_an_op',
            args: [{ kind: 'path', path: 'f_ok' }],
          },
        },
      ],
      rules: [],
    });
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    const lines = run.stderr.trim().split('\n');
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(line).toContain('$.fields[0].visibleWhen.op: SCHEMA_INVALID:');
    expect(line).not.toContain('visibleWhen.args');
    expect(line).toContain('`+`');
    expect(line).toContain('`filter`');
    expect(line).toContain('`mode`');
    expect(line).toContain('`concat`');
    expect(line).toContain('`reverse`');
    expect(line).toContain('Change the member the detail names');
  });

  it('bounds over-long message keys in UNRESOLVED_MESSAGE_KEY, MESSAGE_LOCALE, and MESSAGE_BINDING CLI output while preserving repair prose', async () => {
    const longKey = `msg.${'a'.repeat(80)}.tail`;
    const unresolvedSchema = await scratchDocument('overlong-unresolved-msg-key.schema.json', {
      schemaId: 'overlong_unresolved_msg_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_ok',
          primitive: 'string',
          control: 'text',
          required: true,
          requiredMessageKey: longKey,
        },
      ],
      rules: [],
    });
    const unresolvedRun = runAxiom(['check', unresolvedSchema]);
    expect(unresolvedRun.status).toBe(1);
    const unresolvedLines = unresolvedRun.stderr.trim().split('\n');
    expect(unresolvedLines).toHaveLength(1);
    const unresolvedLine = unresolvedLines[0] ?? '';
    expect(unresolvedLine).toContain(
      `$.fields[0].requiredMessageKey: UNRESOLVED_MESSAGE_KEY: message key \`msg.${'a'.repeat(60)}...\` is not declared in \`messages\`; declare the key in \`messages\`, or point \`messageKey\` at a declared key`,
    );
    expect(unresolvedLine).not.toContain('tail');

    const localeSchema = await scratchDocument('overlong-locale-msg-key.schema.json', {
      schemaId: 'overlong_locale_msg_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
      locales: ['en', 'fr'],
      defaultLocale: 'en',
      messages: { [longKey]: { en: 'hello' } },
      rules: [],
    });
    const localeRun = runAxiom(['check', localeSchema]);
    expect(localeRun.status).toBe(1);
    const localeLines = localeRun.stderr.trim().split('\n');
    expect(localeLines).toHaveLength(1);
    const localeLine = localeLines[0] ?? '';
    expect(localeLine).toContain(
      `MESSAGE_LOCALE: message \`msg.${'a'.repeat(60)}...\` has no \`fr\` entry, and the document declares \`locales\` [en, fr]; write the missing entry under each declared locale`,
    );
    expect(localeLine).not.toContain(`message \`${longKey}\``);

    const bindingSchema = await scratchDocument('overlong-binding-msg-key.schema.json', {
      schemaId: 'overlong_binding_msg_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
      messages: { [longKey]: { en: 'Missing {missing_arg}' } },
      rules: [
        {
          ruleId: 'r_ok',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_ok',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: longKey,
          expr: 'present(f_ok)',
        },
      ],
    });
    const bindingRun = runAxiom(['check', bindingSchema]);
    expect(bindingRun.status).toBe(1);
    const bindingLines = bindingRun.stderr.trim().split('\n');
    expect(bindingLines).toHaveLength(1);
    const bindingLine = bindingLines[0] ?? '';
    expect(bindingLine).toContain(
      `$.rules[0].messageKey: MESSAGE_BINDING: message \`msg.${'a'.repeat(60)}...\` interpolates \`missing_arg\``,
    );
    expect(bindingLine).not.toContain('tail');
  });

  it('bounds an over-long duplicate context root path in DUPLICATE_IDENTIFIER CLI output', async () => {
    const longRoot = `ctx.${'r'.repeat(80)}.tail`;
    const schema = await scratchDocument('overlong-duplicate-root.schema.json', {
      schemaId: 'overlong_duplicate_root',
      schemaVersion: 1,
      exprVersion: 1,
      context: {
        roots: [
          { path: longRoot, primitive: 'string' },
          { path: longRoot, primitive: 'integer' },
        ],
      },
      fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
      rules: [],
    });
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    const lines = run.stderr.trim().split('\n');
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? '';
    expect(line).toContain(
      `$.context.roots[1].path: DUPLICATE_IDENTIFIER: context root path \`ctx.${'r'.repeat(60)}...\` is declared more than once; list each root \`path\` once`,
    );
    expect(line).not.toContain('tail');
  });

  it('bounds over-long labels in curated pre-metaschema and expression UNKNOWN_IDENTIFIER CLI output while preserving repair prose', async () => {
    const longFieldId = `f_${'a'.repeat(80)}_tail`;
    const curatedSchema = await scratchDocument('overlong-curated-field.schema.json', {
      schemaId: 'overlong_curated_field',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: longFieldId, primitive: 'string', control: 'text', minItems: 1 }],
      rules: [],
    });
    const curatedRun = runAxiom(['check', curatedSchema]);
    expect(curatedRun.status).toBe(1);
    const minItemsLine = curatedRun.stderr
      .trim()
      .split('\n')
      .find((line) => line.includes('$.fields[0].minItems:'));
    expect(minItemsLine).toBeDefined();
    expect(minItemsLine).toContain(`\`f_${'a'.repeat(62)}...\``);
    expect(minItemsLine).not.toContain('_tail');
    expect(minItemsLine).toContain('did you mean `minLength`?');

    const longIdent = `${'x'.repeat(100)}tail`;
    const exprSchema = await scratchDocument('overlong-expr-ident.schema.json', {
      schemaId: 'overlong_expr_ident',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
      messages: { m_ok: { en: 'ok' } },
      rules: [
        {
          ruleId: 'r_ok',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_ok',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_ok',
          expr: `present(${longIdent})`,
        },
      ],
    });
    const exprRun = runAxiom(['check', exprSchema]);
    expect(exprRun.status).toBe(1);
    const exprLine = exprRun.stderr
      .trim()
      .split('\n')
      .find((line) => line.includes('$.rules[0].expr:'));
    expect(exprLine).toBeDefined();
    expect(exprLine).toContain('$.rules[0].expr: UNKNOWN_IDENTIFIER:');
    expect(exprLine).toContain(`\`${'x'.repeat(64)}...\``);
    expect(exprLine).not.toContain('tail');
    expect(exprLine).toContain('Use a declared field, context root, table or rule id');
  });
});

describe('axiom-cli compile', () => {
  it('emits the compiled artifact on stdout', () => {
    const run = runAxiom(['compile', corpusSchema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const artifact = parseJson(run.stdout);
    expect(artifact).toMatchObject({ schemaId: 'demo_walking_skeleton', schemaVersion: 1 });
    // The authored expression is parsed into a node tree, never carried as source.
    const [first] = rulesOf(artifact);
    expect(first?.['expr']).toMatchObject({ kind: 'compare', op: '>=' });
  });

  it('writes the artifact to --out and says where it went', async () => {
    const out = path.join(await scratchDir(), 'artifact.json');
    const run = runAxiom(['compile', corpusSchema, '--out', out]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(`wrote ${out}`);
    const written = parseJson(await readFile(out, 'utf8'));
    expect(written).toMatchObject({ schemaId: 'demo_walking_skeleton' });
  });

  it('refuses an --out that names the input document', async () => {
    const schema = await scratchDocument('same.schema.json', amountDocument());
    const before = await readFile(schema, 'utf8');
    const run = runAxiom(['compile', schema, '--out', schema]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('would replace an input document');
    expect(await readFile(schema, 'utf8')).toBe(before);
  });

  it('leaves an existing artifact untouched when the document is refused', async () => {
    // A script that regenerates an artifact in place must not lose the last good one because
    // the draft it named stopped compiling. The write is staged beside the destination and
    // renamed only after the compile succeeds, so a refusal never opens the destination.
    const directory = await scratchDir();
    const out = path.join(directory, 'artifact.json');
    await writeFile(out, 'PREVIOUS ARTIFACT\n', 'utf8');
    const schema = await scratchFile('refused.schema.json', '{"schemaId":"demo_refused"}\n');
    const run = runAxiom(['compile', schema, '--out', out]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(await readFile(out, 'utf8')).toBe('PREVIOUS ARTIFACT\n');
    // No staging directory outlives the refusal either.
    expect(await readdir(directory)).toEqual(['artifact.json']);
  });

  it('does not read an --out destination before replacing it', async () => {
    // The destination is compared by physical identity (a stat), never read: an artifact the
    // process cannot open is still a destination it may replace, because the staged rename does
    // not need to read what it replaces.
    const directory = await scratchDir();
    const out = path.join(directory, 'locked.json');
    await writeFile(out, 'OLD ARTIFACT\n', 'utf8');
    await chmod(out, 0o000);
    const run = runAxiom(['compile', corpusSchema, '--out', out]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(`wrote ${out}`);
    const written = JSON.parse(await readFile(out, 'utf8')) as Record<string, unknown>;
    expect(written['schemaId']).toBe('demo_walking_skeleton');
  });

  it('replaces a server-tier rule with a DEFERRED stub for a client target', async () => {
    // a device artifact carries the rule's identity and nothing the server
    // checks, so a client can neither enforce nor silently skip server logic.
    const document = amountDocument();
    document['fields'] = [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_region', primitive: 'string', control: 'text' },
    ];
    document['messages'] = {
      'validate.amount': { en: 'Amount must be at least zero.' },
      'validate.region': { en: 'The region is not supported.' },
    };
    const rules = document['rules'];
    if (!Array.isArray(rules)) throw new Error('the fixture lost its rules');
    rules.push({
      ruleId: 'r_region',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_region',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.region',
      params: { region: 'f_region' },
      expr: 'f_region == "METRO"',
    });
    const schema = await scratchDocument('tiers.schema.json', document);

    const client = runAxiom(['compile', schema, '--target', 'client']);
    expect(client.status).toBe(0);
    const clientRules = rulesOf(parseJson(client.stdout));
    const stubbed = clientRules.find((rule) => rule['ruleId'] === 'r_region');
    expect(stubbed).toMatchObject({
      evaluateOn: 'server',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    });
    expect(stubbed?.['params']).toBeUndefined();
    expect(stubbed?.['testCases']).toBeUndefined();

    const server = runAxiom(['compile', schema]);
    expect(server.status).toBe(0);
    const served = rulesOf(parseJson(server.stdout)).find((rule) => rule['ruleId'] === 'r_region');
    expect(served?.['expr']).toMatchObject({ kind: 'compare', op: '==' });
    expect(served?.['params']).toBeDefined();
  });

  it('suggests the declared name behind a typo in an expression', async () => {
    const document = amountDocument();
    const rules = document['rules'];
    if (!Array.isArray(rules) || !isRecord(rules[0])) throw new Error('the fixture lost its rule');
    rules[0]['expr'] = 'f_amout >= 0';
    const schema = await scratchDocument('typo.schema.json', document);
    const run = runAxiom(['compile', schema]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('UNKNOWN_IDENTIFIER');
    expect(run.stderr).toContain('did you mean f_amount?');
  });

  it('writes the document itself to --out rather than the terminal spelling', async () => {
    // A file is data, not a terminal: the escape that makes stdout inert would rewrite the
    // catalogue a caller loads if it reached the file, so the two destinations differ on
    // purpose and the difference is what a packed artifact depends on.
    const document = amountDocument();
    const messages = document['messages'];
    if (!isRecord(messages) || !isRecord(messages['validate.amount'])) {
      throw new Error('the fixture lost its message');
    }
    messages['validate.amount']['en'] = 'Amount\u202e must be at least zero.';
    const schema = await scratchDocument('out-bidi.json', document);
    const out = path.join(await scratchDir(), 'artifact.json');

    const run = runAxiom(['compile', schema, '--out', out]);
    expect(run.status).toBe(0);
    const written = await readFile(out, 'utf8');
    expect(written).toContain('\u202e');
    expect(written).not.toContain('<202e>');
    const artifact = parseJson(written);
    const entry =
      isRecord(artifact) && isRecord(artifact['messages'])
        ? artifact['messages']['validate.amount']
        : undefined;
    expect(isRecord(entry) && isRecord(entry['en']) ? entry['en']['source'] : undefined).toBe(
      'Amount\u202e must be at least zero.',
    );
  });

  it('spells out terminal controls carried by an emitted catalogue', async () => {
    // An artifact carries message text, which is free: a document could otherwise plant a
    // bidi control or an OSC sequence in a CI log through `axiom-cli compile | tee`.
    const document = amountDocument();
    const messages = document['messages'];
    if (!isRecord(messages) || !isRecord(messages['validate.amount'])) {
      throw new Error('the fixture lost its message');
    }
    messages['validate.amount']['en'] =
      'Amount\u202e must be at least zero.\u007f\u001b]8;;http://evil\u0007';
    const schema = await scratchDocument('bidi-message.json', document);
    const run = runAxiom(['compile', schema]);
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
    // Each code point a terminal acts on is spelled as its JSON escape, so the bytes stay
    // inert without the document ceasing to be JSON.
    expect(run.stdout).toContain('\\u202e');
    expect(run.stdout).toContain('\\u007f');
    expect(run.stdout).not.toContain('\u202e');
    expect(run.stdout).not.toContain('\u007f');
    expect(run.stdout).not.toContain('\u001b');
    // Still a legal spelling of the same document, so a caller may pipe it onward: what
    // parses back is the catalogue that was authored, byte for byte.
    const artifact = parseJson(run.stdout);
    if (!isRecord(artifact) || !isRecord(artifact['messages'])) {
      throw new Error('the artifact carries no catalogue');
    }
    const entry = artifact['messages']['validate.amount'];
    if (!isRecord(entry) || !isRecord(entry['en']))
      throw new Error('the catalogue lost its locale');
    expect(entry['en']['source']).toBe(
      'Amount\u202e must be at least zero.\u007f\u001b]8;;http://evil\u0007',
    );
  });

  it('spells out terminal controls quoted back by a compile diagnostic', async () => {
    // The ICU compiler reports the offending source line, so a message is a channel for
    // arbitrary bytes into stderr; a newline in it would also forge extra diagnostic lines.
    const document = amountDocument();
    const messages = document['messages'];
    if (!isRecord(messages) || !isRecord(messages['validate.amount'])) {
      throw new Error('the fixture lost its message');
    }
    messages['validate.amount']['en'] = '{count, plural, one {x}\u202e';
    const rules = document['rules'];
    if (!Array.isArray(rules) || !isRecord(rules[0])) throw new Error('the fixture lost its rule');
    rules[0]['params'] = { count: 'f_amount' };
    const schema = await scratchDocument('bidi-diagnostic.json', document);
    const run = runAxiom(['compile', schema]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('MESSAGE_COMPILE_ERROR');
    expect(run.stderr).toContain('<202e>');
    expect(run.stderr).toContain('<0a>');
    expect(run.stderr).not.toContain('\u202e');
  });

  it('exits 2 when the --out file cannot be written', async () => {
    // An artifact that could not be written is an I/O failure, not a document that failed to
    // compile, and the exit code is what a CI lane branches on.
    const directory = await scratchDir();
    const run = runAxiom(['compile', corpusSchema, '--out', directory]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('cannot write');
    expect(run.stderr).toContain('EISDIR');
  });

  it.each(['edge', '', 'SERVER'])(
    'exits 2 for --target %j, names both tiers and emits no artifact',
    async (value) => {
      const schema = await scratchDocument('target.schema.json', amountDocument());
      const run = runAxiom(['compile', schema, '--target', value]);
      expect(run.status).toBe(2);
      // A refused tier is not a default: nothing reached stdout, so no artifact can be mistaken
      // for the server build the operator did not ask for.
      expect(run.stdout).toBe('');
      expect(run.stderr).toContain('--target is `server` or `client`');
      expect(run.stderr).toContain(`not \`${value}\``);
    },
  );

  it('exits 2 for a flag this command does not declare', async () => {
    const schema = await scratchDocument('flag.schema.json', amountDocument());
    const run = runAxiom(['compile', schema, '--bogus', 'value']);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('--bogus');
  });
});

describe('axiom-cli compile-dataset', () => {
  it('compiles a catalog of JSON versions', async () => {
    const before = await scratchDocument('v2.json', priceDocument(2, '2026-01-01', '2027-01-01'));
    const after = await scratchDocument('v3.json', priceDocument(3, '2027-01-01', '2028-01-01'));
    const run = runAxiom(['compile-dataset', before, after]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const artifact = parseJson(run.stdout);
    if (!isRecord(artifact) || !Array.isArray(artifact['tables'])) {
      throw new Error('the artifact carries no tables');
    }
    // The catalog is one document with one member: an operator can pipe, store or diff it,
    // and the runtime store takes the array it carries.
    expect(Object.keys(artifact)).toEqual(['tables']);
    expect(artifact['tables'].map((table: unknown) => table)).toMatchObject([
      { tableId: 't_prices', tableVersion: 2 },
      { tableId: 't_prices', tableVersion: 3 },
    ]);
  });

  it('compiles a CSV against its declaration', async () => {
    const csv = await scratchFile(
      'prices.csv',
      ['rowId,region,band', 'row_metro,METRO,A', 'row_regional,REGIONAL,B', ''].join('\n'),
    );
    const declaration = await scratchDocument('prices.declaration.json', {
      tableId: 't_bands',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
      ],
    });
    const run = runAxiom(['compile-dataset', csv, '--declaration', declaration]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const artifact = parseJson(run.stdout);
    if (!isRecord(artifact) || !Array.isArray(artifact['tables'])) {
      throw new Error('the artifact carries no tables');
    }
    expect(artifact['tables'][0]).toMatchObject({
      tableId: 't_bands',
      rows: [
        { rowId: 'row_metro', key: ['METRO'], output: { band: 'A' } },
        { rowId: 'row_regional', key: ['REGIONAL'], output: { band: 'B' } },
      ],
    });
  });

  it('names the declaration member that is the wrong shape', async () => {
    // The declaration is authored JSON, so its members are narrowed at the CLI boundary. The
    // refusal names the member's document path, not just that the declaration was unusable.
    const csv = await scratchFile(
      'prices.csv',
      ['rowId,region,band', 'row_metro,METRO,A', ''].join('\n'),
    );
    const declaration = await scratchDocument('prices.declaration.json', {
      tableId: 't_bands',
      tableVersion: '1',
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
      ],
    });
    const run = runAxiom(['compile-dataset', csv, '--declaration', declaration]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('DATASET_INVALID');
    expect(run.stderr).toContain('$.tableVersion');
    expect(run.stderr).toContain('tableVersion is a number');
  });

  it('names the row and column of an invalid cell', async () => {
    const csv = await scratchFile(
      'points.csv',
      ['rowId,code,points', 'row_a,M01,4', 'row_b,M02,1.5', ''].join('\n'),
    );
    const declaration = await scratchDocument('points.declaration.json', {
      tableId: 't_points',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'code', primitive: 'string', role: 'key' },
        { columnId: 'points', primitive: 'integer', role: 'output' },
      ],
    });
    const run = runAxiom(['compile-dataset', csv, '--declaration', declaration]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('INVALID_CELL');
    expect(run.stderr).toContain('row 2, column points');
  });

  it('preserves the complete expected column list on a wide CSV INVALID_HEADER diagnostic', async () => {
    const outputs = Array.from({ length: 123 }, (_, index) => ({
      columnId: `output_col_${String(index + 1).padStart(3, '0')}`,
      primitive: 'string',
      role: 'output',
    }));
    const csv = await scratchFile('wide-header.csv', 'rowId\n');
    const declaration = await scratchDocument('wide-header.declaration.json', {
      tableId: 't_wide_header',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [{ columnId: 'key_code', primitive: 'string', role: 'key' }, ...outputs],
    });
    const run = runAxiom(['compile-dataset', csv, '--declaration', declaration]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('INVALID_HEADER');
    expect(run.stderr).toContain('output_col_123');
  });

  it('refuses two versions of one table whose effective windows overlap', async () => {
    // A `data` table is append-only, so an overlap can only exist across versions; the
    // catalog check is the same one the runtime store applies when it is constructed.
    const before = await scratchDocument('v2.json', priceDocument(2, '2026-01-01', '2027-01-01'));
    const after = await scratchDocument('v3.json', priceDocument(3, '2026-06-01', '2027-06-01'));
    const run = runAxiom(['compile-dataset', before, after]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('OVERLAPPING_WINDOW');
    expect(run.stderr).toContain('t_prices');
  });

  it('refuses a duplicate key under UNIQUE', async () => {
    const document = priceDocument(1, '2026-01-01', '2027-01-01');
    const rows = document['rows'];
    if (!Array.isArray(rows)) throw new Error('the fixture lost its rows');
    rows.push({
      rowId: 'row_metro_again',
      key: ['METRO'],
      output: { unit_rate: { minor: '9', currency: 'AUD', scale: 2 } },
    });
    const table = await scratchDocument('duplicate-key.json', document);
    const run = runAxiom(['compile-dataset', table]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('DUPLICATE_KEY');
    expect(run.stderr).toContain('row 2');
  });

  it('exits 2 when a CSV arrives without a declaration', async () => {
    const csv = await scratchFile('bare.csv', 'rowId,code\nrow_a,M01\n');
    const run = runAxiom(['compile-dataset', csv]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('--declaration');
  });

  it('exits 2 when a declaration outnumbers the CSV sources', async () => {
    const table = await scratchDocument(
      'prices.json',
      priceDocument(1, '2026-01-01', '2027-01-01'),
    );
    const declaration = await scratchDocument('prices.declaration.json', {
      tableId: 't_bands',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [{ columnId: 'band', primitive: 'string', role: 'output' }],
    });
    const run = runAxiom(['compile-dataset', table, '--declaration', declaration]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('--declaration');
  });

  it('exits 2 with no source at all', () => {
    const run = runAxiom(['compile-dataset']);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('usage: axiom-cli compile-dataset');
  });

  it('leaves an existing catalog untouched when a source is refused', async () => {
    // `compile-dataset` shares the staged write with `compile`, but it is a second command that
    // can replace a file in place: a refused table must not leave a half catalog or erase the
    // last one a script installed.
    const directory = await scratchDir();
    const out = path.join(directory, 'catalog.json');
    await writeFile(out, 'PREVIOUS CATALOG\n', 'utf8');
    const refused = await scratchDocument('refused.table.json', { tableId: 't_refused' });
    const run = runAxiom(['compile-dataset', refused, '--out', out]);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(await readFile(out, 'utf8')).toBe('PREVIOUS CATALOG\n');
    expect(await readdir(directory)).toEqual(['catalog.json']);
  });

  it('drops the rest of an artifact when the reader closes the pipe', async () => {
    // `axiom-cli compile-dataset … | head` is how an operator looks at a large catalog, and a
    // reader that stops reading has made its own decision: an unhandled `EPIPE` would end the
    // run with a Node stack trace and exit code 1, which this CLI reserves for a document that
    // failed to compile.
    const rows = Array.from(
      { length: 400 },
      (_, index) => `row_${String(index)},CODE_${String(index)},BAND_${String(index)}`,
    );
    const csv = await scratchFile('bulk.csv', `${['rowId,code,band', ...rows].join('\n')}\n`);
    const declaration = await scratchDocument('bulk.declaration.json', {
      tableId: 't_bulk',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'code', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
      ],
    });
    const child = spawn(process.execPath, [
      cliPath,
      'compile-dataset',
      csv,
      '--declaration',
      declaration,
    ]);
    let diagnostics = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      diagnostics += chunk;
    });
    // Closing the read end before the artifact arrives is what the reader in a pipe does.
    child.stdout.destroy();
    const status = await new Promise<number | null>((resolve) => {
      child.on('close', (code) => resolve(code));
    });
    expect(diagnostics).not.toContain('EPIPE');
    expect(status).toBe(0);
  });

  it('spells out a bidi control carried by a CSV header cell', async () => {
    // A CSV cell is free text a dataset author supplies, and a header refusal quotes it back;
    // without the terminal boundary a column name could reorder the line that refuses it.
    const csv = await scratchFile('evil.csv', 'rowId,region,\u202eEVIL\nrow_a,METRO,x\n');
    const declaration = await scratchDocument('evil.declaration.json', {
      tableId: 't_evil',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
      ],
    });
    const run = runAxiom(['compile-dataset', csv, '--declaration', declaration]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('"<202e>EVIL"');
    expect(run.stderr).not.toContain('\u202e');
  });

  it('bounds an over-long astral columnId on code-point boundaries in CLI diagnostics', async () => {
    // Duplicate `units: ['kg', 'kg']` triggers `uniqueItems:` so the CLI prints the `column`
    // prefix; placing U+1F600 at code point 64 (after 63 ASCII chars) pins surrogate-safe slicing.
    const prefix = `${'a'.repeat(63)}\u{1F600}`;
    const tail = 'x'.repeat(200);
    const longColumnId = `${prefix}${tail}`;
    const csv = await scratchFile('overlong-col.csv', 'rowId,o\nrow_a,ok\n');
    const declaration = await scratchDocument('overlong-col.declaration.json', {
      tableId: 't_overlong_col',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        {
          columnId: longColumnId,
          primitive: 'quantity',
          role: 'key',
          units: ['kg', 'kg'],
          scale: 2,
        },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
    });
    const run = runAxiom(['compile-dataset', csv, '--declaration', declaration]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('uniqueItems:');
    expect(run.stderr).toContain(`column ${prefix}...`);
    expect(run.stderr).not.toContain('x'.repeat(20));
  });

  it('bounds an over-long astral output key across location, detail, and path in DATASET_BOUNDS CLI output', async () => {
    const prefix = `${'k'.repeat(63)}\u{1F600}`;
    const longOutputKey = `${prefix}${'z'.repeat(200)}`;
    const oversizedKeyDoc = await scratchDocument('overlong-output-key.dataset.json', {
      tableId: 't_overlong_output_key',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'k', primitive: 'string', role: 'key' },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
      rows: [
        {
          rowId: 'row_a',
          key: ['ok'],
          output: { [longOutputKey]: 'c'.repeat(65_540) },
        },
      ],
    });
    const run = runAxiom(['compile-dataset', oversizedKeyDoc]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('DATASET_BOUNDS');
    expect(run.stderr).toContain(`column ${prefix}...`);
    expect(run.stderr).toContain(`column \`${prefix}...\``);
    expect(run.stderr).toContain(`[$.rows[0].output.${prefix}...]`);
    expect(run.stderr).not.toContain('z'.repeat(20));
  });

  it('bounds a dotted output key at the 256-code-point path cap on an astral boundary in DATASET_BOUNDS CLI output', async () => {
    // A dotted key keeps every segment below 64 code points, so this pins the 256-code-point
    // joined path cap with U+1F600 at code point 256 (`$.rows[0].output.` is 17 chars).
    const dottedKey = `${'a.'.repeat(119)}\u{1F600}.tail`;
    const dottedKeyDoc = await scratchDocument('dotted-output-key.dataset.json', {
      tableId: 't_dotted_output_key',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'k', primitive: 'string', role: 'key' },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
      rows: [
        {
          rowId: 'row_a',
          key: ['ok'],
          output: { [dottedKey]: 'c'.repeat(65_540) },
        },
      ],
    });
    const dottedRun = runAxiom(['compile-dataset', dottedKeyDoc]);
    expect(dottedRun.status).toBe(1);
    expect(dottedRun.stderr).toContain('DATASET_BOUNDS');
    expect(dottedRun.stderr).toContain(`[$.rows[0].output.${'a.'.repeat(119)}\u{1F600}...]`);
    expect(dottedRun.stderr).not.toContain('.tail]');
  });

  it('bounds an over-long illegal output member name and explains the identifier grammar in DATASET_INVALID CLI output', async () => {
    const prefix = `A${'b'.repeat(62)}\u{1F600}`;
    const longIllegalKey = `${prefix}${'z'.repeat(200)}`;
    const doc = await scratchDocument('overlong-illegal-output-key.dataset.json', {
      tableId: 't_overlong_illegal_output_key',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'k', primitive: 'string', role: 'key' },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
      rows: [
        {
          rowId: 'row_a',
          key: ['ok'],
          output: { [longIllegalKey]: 'ok' },
        },
      ],
    });
    const run = runAxiom(['compile-dataset', doc]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('DATASET_INVALID');
    expect(run.stderr).toContain('propertyNames');
    expect(run.stderr).toContain(`Property name "${prefix}..." does not match schema.`);
    expect(run.stderr).toContain('the member name must match');
    expect(run.stderr).not.toContain('the value must match');
    expect(run.stderr).toContain('^[a-z][a-z0-9_]{0,63}$');
    expect(run.stderr).not.toContain('z'.repeat(20));
  });

  it('bounds an over-long duplicate object member name in JSON_INGEST_ERROR CLI output', async () => {
    const prefix = `${'k'.repeat(63)}\u{1F600}`;
    const longDuplicateKey = `${prefix}${'z'.repeat(200)}`;
    const quotedKey = JSON.stringify(longDuplicateKey);
    const doc = await scratchFile(
      'overlong-duplicate-key.dataset.json',
      `{${quotedKey}:1,${quotedKey}:2}`,
    );
    const run = runAxiom(['compile-dataset', doc]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('JSON_INGEST_ERROR');
    expect(run.stderr).toContain(`duplicate object member ${JSON.stringify(`${prefix}...`)}`);
    expect(run.stderr).not.toContain('z'.repeat(20));
  });
});

/**
 * The CSV front-ends declare an 8 MiB input bound. The CLI owns the read, so the refusal belongs
 * here: a file already over the bound is refused from its stat, and a stream is capped as it
 * arrives, both before the text is decoded or handed to a parser.
 */
describe('bounded CSV input', () => {
  const declaration = (tableId: string): Record<string, unknown> => ({
    tableId,
    tableVersion: 1,
    binding: 'behavior',
    kind: 'lookup',
    hitPolicy: 'UNIQUE',
    columns: [
      { columnId: 'code', primitive: 'string', role: 'key' },
      { columnId: 'band', primitive: 'string', role: 'output' },
      { columnId: 'note', primitive: 'string', role: 'output' },
    ],
  });

  it('refuses an over-size dataset CSV at the stat boundary, without reading it', async () => {
    const csv = await oversizedPath('over-limit.csv', MAX_DATASET_INPUT_BYTES);
    const declarationFile = await scratchDocument('over.declaration.json', declaration('t_over'));
    const run = runAxiom(['compile-dataset', csv, '--declaration', declarationFile]);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain(csv);
    expect(run.stderr).toContain('CSV_BOUNDS');
    expect(run.stderr).toContain(`${String(MAX_DATASET_INPUT_BYTES)}-byte (16 MiB) input limit`);
    expect(run.stderr).toContain(String(MAX_DATASET_INPUT_BYTES + 1));
  });

  it('refuses an over-size dataset JSON at the stat boundary, without reading it', async () => {
    const jsonFile = await oversizedPath('over-limit.dataset.json', MAX_DATASET_INPUT_BYTES);
    const run = runAxiom(['compile-dataset', jsonFile]);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain(jsonFile);
    expect(run.stderr).toContain('DATASET_BOUNDS');
    expect(run.stderr).toContain(`${String(MAX_DATASET_INPUT_BYTES)}-byte (16 MiB) input limit`);
    expect(run.stderr).toContain(String(MAX_DATASET_INPUT_BYTES + 1));
  });

  it('refuses an over-size scenario matrix at the 8 MiB read boundary', async () => {
    const schema = await scratchDocument('suite.schema.json', amountDocument());
    const suite = await oversizedPath('over-limit.suite.csv', MAX_INPUT_BYTES);
    const run = runAxiom(['test', schema, '--suite', suite]);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain(suite);
    expect(run.stderr).toContain('CSV_BOUNDS');
    expect(run.stderr).toContain(`${String(MAX_INPUT_BYTES)}-byte (8 MiB) input limit`);
  });

  it('reads a dataset CSV exactly at the 16 MiB input bound', async () => {
    const schema = await scratchDocument('limit.schema.json', amountDocument());
    const csv = await scratchFile('at-limit.csv', exactLimitCsv());
    const declarationFile = await scratchDocument('limit.declaration.json', declaration('t_limit'));
    const run = runAxiom(['check', schema, '--dataset', csv, '--declaration', declarationFile]);
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('valid');
  });

  it('refuses standard input over the bound mid-stream, naming the limit', () => {
    // `readText` is the stdin boundary too. A child process isolates its module state (standard
    // input can be drained once per run) and lets the assertion cover the process contract:
    // exit 2, nothing on stdout, the diagnostic on stderr.
    const readPath = pathToFileURL(path.join(path.dirname(cliPath), 'cli', 'read.js')).href;
    const script = [
      `import { readText } from ${JSON.stringify(readPath)};`,
      "const result = await readText('-', { maxBytes: 8, boundsCode: 'DATASET_BOUNDS' });",
      'process.exitCode = result.ok ? 0 : result.exitCode;',
    ].join('\n');
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      input: '0123456789',
      encoding: 'utf8',
    });
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('<stdin>');
    expect(result.stderr).toContain('DATASET_BOUNDS');
    expect(result.stderr).toContain('8-byte input limit at byte 9');
  });
});

describe('axiom-cli test', () => {
  it('runs every embedded vector and reports readiness', async () => {
    const schema = await scratchDocument('vectors.json', amountDocument());
    const run = runAxiom(['test', schema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('2 cases, 2 passed, 0 failed');
  });

  it('fails and names the case whose expectation did not hold', async () => {
    const document = amountDocument();
    const rules = document['rules'];
    if (!Array.isArray(rules) || !isRecord(rules[0])) throw new Error('the fixture lost its rule');
    const testCases = rules[0]['testCases'];
    if (!Array.isArray(testCases) || !isRecord(testCases[1])) {
      throw new Error('the fixture lost its vectors');
    }
    testCases[1]['expected'] = 'FAIL';
    const schema = await scratchDocument('failing-vector.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('rule r_amount case c_positive: expected FAIL, observed PASS');
    expect(run.stdout).toContain('2 cases, 1 passed, 1 failed');
  });

  it('runs a vector under the access overlay it states, and honours its session writes', async () => {
    // A rule that compares a `write_only` value is `UNKNOWN` unless this session wrote it, so
    // the vector states the overlay it runs under and which targets it wrote. Without the
    // session-write slot the second case could not be pinned at all.
    const document: Record<string, unknown> = {
      schemaId: 'demo_write_only',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text' }],
      messages: { 'validate.secret': { en: 'The secret must be the expected one.' } },
      rules: [
        {
          ruleId: 'r_secret',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_secret',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.secret',
          expr: 'f_secret == "x"',
          testCases: [
            {
              caseId: 'c_written',
              values: { f_secret: 'x' },
              accessOverlay: {
                accessVersion: 1,
                defaultAccess: 'read_only',
                rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
              },
              sessionWrites: [{ fieldId: 'f_secret' }],
              expected: 'PASS',
            },
            {
              caseId: 'c_stored',
              values: { f_secret: 'x' },
              accessOverlay: {
                accessVersion: 1,
                defaultAccess: 'read_only',
                rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
              },
              expected: 'UNKNOWN',
            },
            {
              caseId: 'c_other',
              values: { f_secret: 'y' },
              accessOverlay: {
                accessVersion: 1,
                defaultAccess: 'read_only',
                rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
              },
              sessionWrites: [{ fieldId: 'f_secret' }],
              expected: 'FAIL',
            },
          ],
        },
      ],
    };
    const schema = await scratchDocument('write-only.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('3 cases, 3 passed, 0 failed');
  });

  it('refuses to publish a schema whose rules carry no vectors', async () => {
    // Publishing needs a case on each branch a rule can take, and `axiom-cli test` is the command
    // that refuses without them.
    const document = amountDocument();
    const rules = document['rules'];
    if (!Array.isArray(rules) || !isRecord(rules[0])) throw new Error('the fixture lost its rule');
    const rule = rules[0];
    delete rule['testCases'];
    const schema = await scratchDocument('no-vectors.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('not ready to publish');
    expect(run.stderr).toContain('r_amount');
  });

  it('fails a vector whose expectation only matched because the rule raised', async () => {
    // an expression that raises reports `UNKNOWN` with an `ENGINE_ERROR`.
    // A vector expecting `UNKNOWN` would otherwise come back green for a rule that cannot
    // evaluate at all, which is a failure recorded as evidence of working behaviour.
    const document: Record<string, unknown> = {
      schemaId: 'demo_raises',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_zero', primitive: 'integer', control: 'integer' }],
      messages: { 'validate.zero': { en: 'The zero check failed.' } },
      rules: [
        {
          ruleId: 'r_zero',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_zero',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.zero',
          expr: '1 // f_zero == 1',
          testCases: [
            { caseId: 'c_zero', values: { f_zero: 0 }, expected: 'UNKNOWN' },
            { caseId: 'c_one', values: { f_zero: 1 }, expected: 'PASS' },
          ],
        },
      ],
    };
    const schema = await scratchDocument('raises.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('case c_zero: the rule raised ENGINE_ERROR');
  });

  it('resolves a lookup vector through the tables --dataset compiles', async () => {
    const document: Record<string, unknown> = {
      schemaId: 'demo_lookup',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_region', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_band',
          primitive: 'record',
          fields: [{ fieldId: 'band', primitive: 'string', control: 'text' }],
        },
      ],
      datasets: [{ tableId: 't_bands', tableVersion: 1 }],
      rules: [
        {
          ruleId: 'r_band',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_band',
          evaluateOn: 'client',
          expr: 'lookup(t_bands, [f_region])',
          testCases: [
            {
              caseId: 'c_known',
              values: { f_region: 'METRO' },
              expected: { band: 'A' },
            },
            {
              caseId: 'c_unknown',
              values: { f_region: 'NOWHERE' },
              expected: 'UNKNOWN',
            },
          ],
        },
      ],
    };
    const schema = await scratchDocument('lookup-vectors.json', document);
    const table = await scratchDocument('bands.json', {
      tableId: 't_bands',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
      ],
      rows: [{ rowId: 'row_metro', key: ['METRO'], output: { band: 'A' } }],
    });
    const run = runAxiom(['test', schema, '--dataset', table]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('2 cases, 2 passed, 0 failed');
  });

  it('withholds a field a vector lists as redacted and compares a computed value', async () => {
    // A case gives `redacted`, and a `defaultCompute` case asserts the value the rule produces
    // rather than an outcome; both reach the evaluator through the vector. The redacted case
    // defers, so it is observed and not credited: the rule carries its passing branch separately.
    const document: Record<string, unknown> = {
      schemaId: 'demo_redacted',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_note_override',
          primitive: 'record',
          fields: [
            { fieldId: 'f_override_original', primitive: 'string', control: 'text' },
            { fieldId: 'f_override_reason', primitive: 'string', control: 'text' },
            { fieldId: 'f_override_note', primitive: 'string', control: 'text' },
            { fieldId: 'f_override_by', primitive: 'string', control: 'text' },
          ],
        },
      ],
      messages: { 'validate.secret': { en: 'The secret was withheld or wrong.' } },
      rules: [
        {
          ruleId: 'r_secret',
          kind: 'validate',
          scope: 'record',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.secret',
          expr: 'f_secret == "ok"',
          testCases: [
            { caseId: 'c_wrong', values: { f_secret: 'no' }, expected: 'FAIL' },
            // A redacted operand makes the check defer, which proves neither branch: the rule
            // must also carry a case where the record decides it passes.
            { caseId: 'c_ok', values: { f_secret: 'ok' }, expected: 'PASS' },
            {
              caseId: 'c_withheld',
              values: {},
              redacted: [{ fieldId: 'f_secret' }],
              expected: 'DEFERRED',
            },
          ],
        },
        {
          ruleId: 'r_note_default',
          kind: 'defaultCompute',
          scope: 'field',
          fieldId: 'f_note',
          overrideFieldId: 'f_note_override',
          evaluateOn: 'client',
          expr: 'f_secret',
          testCases: [
            { caseId: 'c_default', values: { f_secret: 'fallback' }, expected: 'fallback' },
            { caseId: 'c_unknown', values: {}, expected: 'UNKNOWN' },
          ],
        },
      ],
    };
    const schema = await scratchDocument('redacted-vectors.json', document);
    const run = runAxiom(['test', schema]);
    // `c_withheld` is a hint on a ready run, so the terminal stays quiet about it.
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('5 cases, 5 passed, 0 failed');
  });

  it('evaluates an item-scoped rule once per row and names the row that disagreed', async () => {
    const document: Record<string, unknown> = {
      schemaId: 'demo_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item_code' },
          fields: [
            { fieldId: 'f_item_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_item_ok', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      messages: { 'validate.item': { en: 'The item is not ok.' } },
      rules: [
        {
          ruleId: 'r_item',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_items',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.item',
          expr: '$it.f_item_ok == true',
          testCases: [
            {
              caseId: 'c_all_ok',
              values: {
                f_items: [
                  { f_item_code: 'a', f_item_ok: true },
                  { f_item_code: 'b', f_item_ok: true },
                ],
              },
              expected: 'PASS',
            },
            {
              caseId: 'c_one_bad',
              values: {
                f_items: [
                  { f_item_code: 'a', f_item_ok: true },
                  { f_item_code: 'b', f_item_ok: false },
                ],
              },
              expected: 'PASS',
            },
          ],
        },
      ],
    };
    const schema = await scratchDocument('rows.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      'rule r_item case c_one_bad: expected PASS, observed FAIL at row b',
    );
  });

  it('judges an item-scoped vector by the fold of its rows', async () => {
    // A rule's outcome is the fold of its row results (RULES-2.1.15), so a record with one
    // failing row answers FAIL: a vector expecting FAIL proves the rule fires without every row
    // having to fail, and a record whose rows are undecided beside passing ones answers UNKNOWN.
    const document: Record<string, unknown> = {
      schemaId: 'demo_row_fold',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item_code' },
          fields: [
            { fieldId: 'f_item_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_item_ok', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      messages: { 'validate.item': { en: 'The item is not ok.' } },
      rules: [
        {
          ruleId: 'r_item',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_items',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.item',
          expr: '$it.f_item_ok == true',
          testCases: [
            {
              caseId: 'c_all_ok',
              values: {
                f_items: [
                  { f_item_code: 'a', f_item_ok: true },
                  { f_item_code: 'b', f_item_ok: true },
                ],
              },
              expected: 'PASS',
            },
            {
              caseId: 'c_one_bad',
              values: {
                f_items: [
                  { f_item_code: 'a', f_item_ok: true },
                  { f_item_code: 'b', f_item_ok: false },
                ],
              },
              expected: 'FAIL',
            },
            {
              caseId: 'c_one_undecided',
              values: { f_items: [{ f_item_code: 'a', f_item_ok: true }, { f_item_code: 'b' }] },
              expected: 'UNKNOWN',
            },
          ],
        },
      ],
    };
    const schema = await scratchDocument('row-fold.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('3 cases, 3 passed, 0 failed');
  });

  it('refuses a vector whose expected outcome is not the fold of its rows', async () => {
    // The same record is FAIL, so a case expecting UNKNOWN is refused and names the row whose
    // failure decided it.
    const document: Record<string, unknown> = {
      schemaId: 'demo_row_fold_refusal',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item_code' },
          fields: [
            { fieldId: 'f_item_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_item_ok', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      messages: { 'validate.item': { en: 'The item is not ok.' } },
      rules: [
        {
          ruleId: 'r_item',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_items',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.item',
          expr: '$it.f_item_ok == true',
          testCases: [
            {
              caseId: 'c_all_ok',
              values: { f_items: [{ f_item_code: 'a', f_item_ok: true }] },
              expected: 'PASS',
            },
            {
              caseId: 'c_fires',
              values: { f_items: [{ f_item_code: 'a', f_item_ok: false }] },
              expected: 'FAIL',
            },
            {
              caseId: 'c_wrong_outcome',
              values: {
                f_items: [
                  { f_item_code: 'a', f_item_ok: true },
                  { f_item_code: 'b', f_item_ok: false },
                ],
              },
              expected: 'UNKNOWN',
            },
          ],
        },
      ],
    };
    const schema = await scratchDocument('row-fold-refusal.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      'rule r_item case c_wrong_outcome: expected UNKNOWN, observed FAIL at row b',
    );
  });

  it('fails a vector whose record produces no row for an item-scoped rule', async () => {
    // A vector that never reaches the rule proves nothing, so the runner refuses it instead
    // of treating an empty result set as agreement.
    const document: Record<string, unknown> = {
      schemaId: 'demo_no_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item_code' },
          fields: [
            { fieldId: 'f_item_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_item_ok', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      messages: { 'validate.item': { en: 'The item is not ok.' } },
      rules: [
        {
          ruleId: 'r_item',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_items',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.item',
          expr: '$it.f_item_ok == true',
          testCases: [
            { caseId: 'c_empty', values: { f_items: [] }, expected: 'PASS' },
            {
              caseId: 'c_present',
              values: { f_items: [{ f_item_code: 'a', f_item_ok: true }] },
              expected: 'PASS',
            },
          ],
        },
      ],
    };
    const schema = await scratchDocument('no-rows.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('case c_empty: the record produced no result for this rule');
  });

  it('fails a value expectation its rule answered with no value at all', async () => {
    // makes authored `null` and `UNKNOWN` four distinct states, and a
    // `compute` vector's `expected` value is what the rule produced — not a fallback for
    // the case where it produced nothing. Reading the two as one would record a rule that
    // could not evaluate as working behaviour, and the same case would count as firing for
    // readiness while behaving as a non-firing one here.
    const document: Record<string, unknown> = {
      schemaId: 'demo_null',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_src', primitive: 'string', control: 'text' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_note',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_note',
          evaluateOn: 'client',
          expr: 'if(present(f_src), null, f_src)',
          testCases: [
            { caseId: 'c_null', values: { f_src: 'x' }, expected: null },
            { caseId: 'c_undetermined', values: {}, expected: 'UNKNOWN' },
            { caseId: 'c_absent', values: {}, expected: null },
          ],
        },
      ],
    };
    const schema = await scratchDocument('null-value.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    // The rule really does produce `null` when it has its input, so the expectation is
    // matched by a value there and only the undetermined record fails.
    expect(run.stderr).toContain('case c_absent: expected null, observed UNKNOWN');
    expect(run.stdout).toContain('3 cases, 2 passed, 1 failed');
  });
});

describe('axiom-cli test screen vectors', () => {
  /** One unit of money, the shape a `money` value is declared in. */
  function money(minor: string): Record<string, unknown> {
    return { minor, currency: 'AUD', scale: 2 };
  }

  /**
   * A screen rule and the record it decides, plus an optional second rule to state a
   * vector that does not belong to it.
   */
  function screenDocument(
    extraRules: readonly Record<string, unknown>[],
    screenRules = 1,
  ): Record<string, unknown> {
    const messages: Record<string, unknown> = { 'validate.amount': { en: 'Amount check.' } };
    const screens = Array.from({ length: screenRules }, (_, index) => {
      const key = ['a', 'b', 'c'][index] ?? 'a';
      messages[`screen.${key}`] = { en: 'Needs review.' };
      return {
        ruleId: `r_screen_${key}`,
        kind: 'screen',
        scope: 'record',
        evaluateOn: 'client',
        messageKey: `screen.${key}`,
        expr: 'money_minor(f_amount) >= 1000',
        referWhen: 'false',
        testCases: [
          { caseId: 'c_big', values: { f_amount: money('2000') }, expected: 'SCREEN_PASS' },
          { caseId: 'c_small', values: { f_amount: money('1') }, expected: 'SCREEN_FAIL' },
        ],
      };
    });
    return {
      schemaId: 'demo_screen',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_amount', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
      ],
      messages,
      primaryScreenId: 'r_screen_a',
      rules: [...screens, ...extraRules],
    };
  }

  it('asserts a screen rule against the screen section of its report', async () => {
    // a screen's outcome is `SCREEN_*`, not the boolean the base expression
    // yields, so a vector written in those terms must read the screen section rather than
    // the rule's plain outcome.
    const schema = await scratchDocument('screen.json', screenDocument([], 1));
    const run = runAxiom(['test', schema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('2 cases, 2 passed, 0 failed');
  });

  it('refuses a screen outcome on a rule that is not a screen', async () => {
    // A `SCREEN_*` string is a legal `expected` even for other kinds — the metaschema sees a
    // wire-value string. Reading it as "whatever screen the report carries" would judge the
    // case against another rule's verdict and report it green without ever comparing the
    // rule the vector names.
    const schema = await scratchDocument(
      'screen-misplaced.json',
      screenDocument([
        {
          ruleId: 'r_amount',
          kind: 'validate',
          scope: 'record',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.amount',
          expr: 'money_minor(f_amount) >= 1000',
          testCases: [
            {
              caseId: 'c_screen',
              values: { f_amount: money('2000') },
              expected: 'SCREEN_PASS',
            },
            { caseId: 'c_fail', values: { f_amount: money('1') }, expected: 'FAIL' },
          ],
        },
      ]),
    );
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('rule r_amount case c_screen');
    expect(run.stderr).toContain('a `validate` rule has no screen outcome, so "SCREEN_PASS"');
  });

  it('refuses a screen outcome even where a rule expects a value', async () => {
    // A computed field's case states a result value, so the temptation is to
    // read the string as one. Refusing it keeps one reading of `expected`: an outcome-shaped
    // string is an outcome for every kind, and only a screen rule has a screen outcome.
    const document: Record<string, unknown> = {
      schemaId: 'demo_screen_value',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_src', primitive: 'string', control: 'text' },
        { fieldId: 'f_band', primitive: 'string', control: 'text' },
      ],
      rules: [
        {
          ruleId: 'r_band',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_band',
          evaluateOn: 'client',
          expr: 'if(present(f_src), "SCREEN_FAIL", f_src)',
          testCases: [
            { caseId: 'c_value', values: { f_src: 'x' }, expected: 'SCREEN_FAIL' },
            { caseId: 'c_unknown', values: {}, expected: 'UNKNOWN' },
          ],
        },
      ],
    };
    const schema = await scratchDocument('screen-value.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      'rule r_band case c_value: a `compute` rule has no screen outcome, so "SCREEN_FAIL" states nothing about it',
    );
  });

  it('judges each screen vector against the section its own rule reports', async () => {
    // A screen's outcome is keyed by its rule id, so a second screen is a second section rather
    // than a second meaning for the first one. The vector on each rule is judged against that
    // rule's own outcome, and neither declaration has to be the only one for the report to say
    // which section a case is about.
    const schema = await scratchDocument('two-screens.json', screenDocument([], 2));
    const run = runAxiom(['test', schema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('4 cases, 4 passed, 0 failed');
  });

  it('evaluates a has_cap vector under the capabilities the case declares', async () => {
    // a case may declare the capability flags `has_cap` reports. The
    // capability case is load-bearing: without the slot it runs with none, observes FAIL
    // where it expected PASS, and the command exits 1.
    const schema = await scratchDocument('capability-vectors.json', {
      ...amountDocument(),
      fields: [{ fieldId: 'f_any', primitive: 'string', control: 'text' }],
      rules: [
        {
          ruleId: 'r_export',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_any',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.amount',
          expr: 'has_cap("export")',
          testCases: [
            { caseId: 'c_with', capabilities: ['export'], values: {}, expected: 'PASS' },
            { caseId: 'c_without', values: {}, expected: 'FAIL' },
          ],
        },
      ],
    });
    const run = runAxiom(['test', schema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('2 cases, 2 passed, 0 failed');
  });

  it('evaluates a server-rule vector on the tier the case declares', async () => {
    // a server-tier rule defers on a device. The default tier is the
    // server's, so a case that names `client` is the only way a vector can pin that
    // deferral; without the slot it would run on the server and observe FAIL.
    const schema = await scratchDocument('tier-vectors.json', {
      ...amountDocument(),
      fields: [{ fieldId: 'f_ok', primitive: 'boolean', control: 'checkbox' }],
      rules: [
        {
          ruleId: 'r_server_only',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_ok',
          severity: 'block',
          evaluateOn: 'server',
          messageKey: 'validate.amount',
          expr: 'f_ok',
          testCases: [
            { caseId: 'c_fires', values: { f_ok: false }, expected: 'FAIL' },
            { caseId: 'c_passes', values: { f_ok: true }, expected: 'PASS' },
            {
              caseId: 'c_client_defers',
              values: { f_ok: false },
              tier: 'client',
              expected: 'DEFERRED',
            },
          ],
        },
      ],
    });
    const run = runAxiom(['test', schema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('3 cases, 3 passed, 0 failed');
  });

  it('resolves an in_set vector on a data-bound set through the record date the case declares', async () => {
    // a data table resolves against a host-supplied record date, and an
    // `in_set` that names no `asOf` of its own resolves against it. Both
    // cases are load-bearing: without the slot they run with no record date, observe
    // UNKNOWN, and the command exits 1.
    const schema = await scratchDocument('record-date-vectors.json', {
      ...amountDocument(),
      fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text' }],
      datasets: [{ tableId: 't_block', tableVersion: 1 }],
      rules: [
        {
          ruleId: 'r_block',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_code',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.amount',
          expr: 'in_set(t_block, f_code)',
          testCases: [
            {
              caseId: 'c_blocked',
              values: { f_code: 'blocked' },
              recordDate: '2026-03-01',
              expected: 'PASS',
            },
            {
              caseId: 'c_clear',
              values: { f_code: 'clear' },
              recordDate: '2026-03-01',
              expected: 'FAIL',
            },
          ],
        },
      ],
    });
    const table = await scratchDocument('block.json', {
      tableId: 't_block',
      tableVersion: 1,
      binding: 'data',
      kind: 'set',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2027-01-01',
      values: ['blocked'],
    });
    const run = runAxiom(['test', schema, '--dataset', table]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('2 cases, 2 passed, 0 failed');
  });

  it('rejects a vector whose environment members are outside the closed metaschema', async () => {
    // the new slots are optional members of a closed object, so an unknown
    // tier, an undeclared member name and a record date no civil date can carry are all
    // refused where the vector is authored, not when it is run.
    const document = (testCase: Record<string, unknown>): Record<string, unknown> => ({
      schemaId: 'demo_vector_env',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text' }],
      messages: { 'validate.code': { en: 'Blocked.' } },
      rules: [
        {
          ruleId: 'r_code',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_code',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.code',
          expr: 'present(f_code)',
          testCases: [testCase, testCase],
        },
      ],
    });
    for (const [name, testCase, code] of [
      [
        'unknown-tier',
        { caseId: 'c_bad', values: {}, tier: 'device', expected: 'PASS' },
        'SCHEMA_INVALID',
      ],
      [
        'undeclared-member',
        { caseId: 'c_bad', values: {}, environment: { tier: 'client' }, expected: 'PASS' },
        'SCHEMA_INVALID',
      ],
      [
        'impossible-record-date',
        { caseId: 'c_bad', values: {}, recordDate: '2026-02-30', expected: 'PASS' },
        'INVALID_TEST_VALUE',
      ],
    ] as const) {
      const schema = await scratchDocument(`${name}.json`, document({ ...testCase }));
      const run = runAxiom(['test', schema]);
      expect(run.status, name).toBe(1);
      expect(run.stderr, name).toContain(code);
      expect(run.stderr, name).toContain('testCases[0]');
    }
  });
});

describe('axiom-cli diff', () => {
  it('summarizes what changed between two dataset versions, byte for byte', async () => {
    const before = await scratchDocument('v2.json', priceDocument(2, '2026-01-01', '2027-01-01'));
    const after = await scratchDocument(
      'v3.json',
      priceDocument(3, '2027-01-01', '2028-01-01', '1300'),
    );
    const first = runAxiom(['diff', before, after]);
    expect(first.stderr).toBe('');
    expect(first.status).toBe(0);
    expect(first.stdout).toContain('dataset t_prices: version 2 -> 3');
    expect(first.stdout).toContain('changed rows: row_metro');
    expect(first.stdout).toContain('effective window: changed');
    // Determinism is the point: a CI lane diffing the same pair twice must not churn.
    expect(runAxiom(['diff', before, after]).stdout).toBe(first.stdout);
  });

  it('reports an unchanged dataset as unchanged', async () => {
    const document = priceDocument(2, '2026-01-01', '2027-01-01');
    const before = await scratchDocument('before.json', document);
    const after = await scratchDocument('after.json', document);
    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('dataset t_prices: version 2 -> 2');
    expect(run.stdout).toContain('no changes');
  });

  it('reports a changed collect limit, which bounds a real result', async () => {
    // caps the rows a `COLLECT` hit may return, so a raise changes what a
    // caller reads even though no row, column or value moved.
    const collect = (tableVersion: number, collectLimit: number): Record<string, unknown> => ({
      tableId: 't_bands',
      tableVersion,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'COLLECT',
      collectLimit,
      columns: [
        { columnId: 'band', primitive: 'string', role: 'key' },
        { columnId: 'score', primitive: 'integer', role: 'output' },
      ],
      rows: [
        { rowId: 'row_a', key: ['A'], output: { score: 1 } },
        { rowId: 'row_b', key: ['B'], output: { score: 2 } },
      ],
    });
    const before = await scratchDocument('bands-v1.json', collect(1, 10));
    const after = await scratchDocument('bands-v2.json', collect(2, 500));
    const run = runAxiom(['diff', before, after]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('collect limit: changed');
    expect(run.stdout).not.toContain('no changes');
  });

  it('reports a changed table kind, which an empty table changes alone', async () => {
    // The closed dataset metaschema gives a `set` and a row-carrying kind disjoint members, so
    // most kind changes move rows or values with them. An empty table moves none of those, and
    // the kind is what decides how the runtime reads the document.
    const table = (kind: string): Record<string, unknown> => ({
      tableId: 't_kinds',
      tableVersion: 1,
      binding: 'behavior',
      kind,
      hitPolicy: 'FIRST',
      columns: [
        { columnId: 'band', primitive: 'string', role: 'key' },
        { columnId: 'score', primitive: 'integer', role: 'output' },
      ],
      rows: [],
    });
    const before = await scratchDocument('kinds-lookup.json', table('lookup'));
    const after = await scratchDocument('kinds-decision.json', table('decision_table'));
    const run = runAxiom(['diff', before, after]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('kind: changed');
    expect(run.stdout).not.toContain('no changes');
  });

  it('states what it compared rather than claiming equivalence for a version bump', async () => {
    // The two documents differ, so `no changes` would be false; what the summary established
    // is the narrower claim it prints.
    const before = await scratchDocument('v2.json', priceDocument(2, '2026-01-01', '2027-01-01'));
    const after = await scratchDocument('v3.json', priceDocument(3, '2026-01-01', '2027-01-01'));
    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('dataset t_prices: version 2 -> 3');
    expect(run.stdout).toContain('no column, row, value, policy or window changes');
    expect(run.stdout).not.toContain('no changes');
  });

  it('refuses to diff two different tables', async () => {
    const before = await scratchDocument('v2.json', priceDocument(2, '2026-01-01', '2027-01-01'));
    const other = priceDocument(3, '2027-01-01', '2028-01-01');
    other['tableId'] = 't_other';
    const after = await scratchDocument('v3.json', other);
    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('DATASET_INVALID');
    expect(run.stderr).toContain('t_other');
  });

  it('reports a changed rule and a changed behaviour hash for a schema', async () => {
    const before = await scratchDocument('before.json', amountDocument());
    const document = amountDocument();
    document['schemaVersion'] = 2;
    const rules = document['rules'];
    if (!Array.isArray(rules) || !isRecord(rules[0])) throw new Error('the fixture lost its rule');
    rules[0]['expr'] = 'f_amount >= 1';
    const after = await scratchDocument('after.json', document);

    const run = runAxiom(['diff', before, after]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('schema demo_cli: version 1 -> 2');
    expect(run.stdout).toContain('behaviour hash: changed');
    expect(run.stdout).toContain('changed rules: r_amount');
    expect(run.stdout).not.toContain('added rules');
    // The summary is a report a CI lane reads, so the same pair must print the same bytes.
    expect(runAxiom(['diff', before, after]).stdout).toBe(run.stdout);
  });

  it('separates the behaviour hash from what the rules did', async () => {
    // folds `schemaVersion` into the hash, so two published versions always
    // differ in it. Reading that line as "a rule changed" blocks a lane on a relabelling and
    // hides the answer to the question an evolution review asks: did anything else move?
    const document = amountDocument();
    document['schemaVersion'] = 2;
    const messages = document['messages'];
    if (!isRecord(messages)) throw new Error('the fixture lost its catalogue');
    messages['validate.amount'] = { en: 'Enter an amount of zero or more.' };
    const before = await scratchDocument('before.json', amountDocument());
    const after = await scratchDocument('after.json', document);

    const run = runAxiom(['diff', before, after]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('behaviour hash: changed');
    expect(run.stdout).not.toContain('changed rules');
    expect(run.stdout).toContain('no rule or field changes');
    expect(run.stdout).not.toContain('no changes');
  });

  it('does not call a document unchanged when only its presentation moved', async () => {
    // `layout` and `titleKey` never reach a behaviour hash, so a summary that compared
    // hashes alone would print `no changes` for a relabelled form.
    const document = amountDocument();
    document['titleKey'] = 'form.amount';
    document['messages'] = {
      'validate.amount': { en: 'Amount must be at least zero.' },
      'form.amount': { en: 'Amount' },
    };
    document['layout'] = [{ kind: 'heading', titleKey: 'form.amount' }];
    const before = await scratchDocument('before.json', amountDocument());
    const after = await scratchDocument('after.json', document);

    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('behaviour hash: unchanged');
    expect(run.stdout).toContain('no rule or field changes');
    expect(run.stdout).not.toContain('no changes');
  });

  it('reports an unchanged schema as unchanged', async () => {
    const document = amountDocument();
    const before = await scratchDocument('before.json', document);
    const after = await scratchDocument('after.json', document);
    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('behaviour hash: unchanged');
    expect(run.stdout).toContain('no changes');
    expect(run.stdout).not.toContain('no rule or field changes');
  });

  it('diffs two versions of a schema that declares a table, given its compiled declaration', async () => {
    // A schema that names a table cannot be compiled without the table's declaration, so
    // `diff` accepts the same `--dataset` the other schema commands do.
    const before = await scratchDocument(
      'before.json',
      regionDocument('in_set(t_regions, f_region)'),
    );
    const after = await scratchDocument(
      'after.json',
      regionDocument('in_set(t_regions, lower(f_region))'),
    );
    const table = await scratchDocument('regions.json', regionTable());
    const run = runAxiom(['diff', before, after, '--dataset', table]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('behaviour hash: changed');
    expect(run.stdout).toContain('changed rules: r_region');
  });

  it('refuses a schema against a dataset', async () => {
    const schema = await scratchDocument('schema.json', amountDocument());
    const dataset = await scratchDocument(
      'table.json',
      priceDocument(1, '2026-01-01', '2027-01-01'),
    );
    const run = runAxiom(['diff', schema, dataset]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('a diff compares two versions of one kind of document');
  });

  it('refuses a document that is neither a schema nor a dataset', async () => {
    const before = await scratchDocument('before.json', amountDocument());
    const unknown = await scratchDocument('unknown.json', { hello: 'world' });
    const run = runAxiom(['diff', before, unknown]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('neither a schema (schemaId) nor a dataset (tableId) document');
  });

  it('spells out a bidi control carried by a dataset value it reports', async () => {
    // A `set` table's values are free text, and the diff prints them: this is the one place
    // a diff writes a string that is not an identifier, so a reordering control in a value
    // must not reach the terminal that reads the summary.
    const codes = (values: readonly string[]): Record<string, unknown> => ({
      tableId: 't_codes',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'set',
      values,
    });
    const before = await scratchDocument('codes-v1.json', codes(['METRO']));
    const after = await scratchDocument('codes-v2.json', codes(['METRO', '\u202eEVIL']));
    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('added values: "<202e>EVIL"');
    expect(run.stdout).not.toContain('\u202e');
  });

  it('exits 2 for the schema-only dataset options on a dataset pair', async () => {
    // `--dataset` supplies the tables a *schema* names, so on a pair of table documents there
    // is nothing for it to do. Reading the named file and reporting nothing from it would let
    // a summary look like it accounted for a catalog it never opened.
    const before = await scratchDocument('v1.json', priceDocument(1, '2026-01-01', '2027-01-01'));
    const after = await scratchDocument('v2.json', priceDocument(2, '2027-01-01', '2028-01-01'));
    const run = runAxiom(['diff', before, after, '--dataset', before]);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('usage: axiom-cli diff');
    expect(run.stderr).toContain('--dataset');
  });

  it('surfaces compile warnings from both documents on stderr while keeping stdout byte-exact', async () => {
    const warningDocument = (schemaVersion: number): Record<string, unknown> => ({
      schemaId: 'demo_diff_warn',
      schemaVersion,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      messages: { 'validate.note': { en: 'Note check.' } },
      rules: [
        {
          ruleId: 'r_const',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.note',
          expr: 'len(f_note) >= 0',
        },
      ],
    });
    const cwd = await scratchDir();
    await writeFile(
      path.join(cwd, 'before.json'),
      `${JSON.stringify(warningDocument(1), null, 2)}\n`,
      'utf8',
    );
    await writeFile(
      path.join(cwd, 'after.json'),
      `${JSON.stringify(warningDocument(2), null, 2)}\n`,
      'utf8',
    );

    const run = runAxiom(['diff', 'before.json', 'after.json'], { cwd });
    expect(run.status).toBe(0);
    expect(run.stderr).toContain('before.json: $.rules[0].expr: CONSTANT_COMPARISON:');
    expect(run.stderr).toContain('after.json: $.rules[0].expr: CONSTANT_COMPARISON:');
    expect(run.stdout).toBe(
      [
        'schema demo_diff_warn: version 1 -> 2',
        'behaviour hash: changed (version only)',
        'no rule or field changes',
        '',
      ].join('\n'),
    );
  });

  it('reports compile warnings before refusing to compare different schema ids', async () => {
    const warningDocument = (schemaId: string): Record<string, unknown> => ({
      schemaId,
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      messages: { 'validate.note': { en: 'Note check.' } },
      rules: [
        {
          ruleId: 'r_const',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.note',
          expr: 'len(f_note) >= 0',
        },
      ],
    });
    const cwd = await scratchDir();
    await writeFile(
      path.join(cwd, 'before.json'),
      `${JSON.stringify(warningDocument('demo_before'), null, 2)}\n`,
      'utf8',
    );
    await writeFile(
      path.join(cwd, 'after.json'),
      `${JSON.stringify(warningDocument('demo_after'), null, 2)}\n`,
      'utf8',
    );

    const run = runAxiom(['diff', 'before.json', 'after.json'], { cwd });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('before.json: $.rules[0].expr: CONSTANT_COMPARISON:');
    expect(run.stderr).toContain('after.json: $.rules[0].expr: CONSTANT_COMPARISON:');
    expect(run.stderr).toContain('a diff compares one schema with itself');
  });

  it('reports the warnings of a document that compiled when the other one does not', async () => {
    const warningDocument = (expr: string): Record<string, unknown> => ({
      schemaId: 'demo_diff_warn',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      messages: { 'validate.note': { en: 'Note check.' } },
      rules: [
        {
          ruleId: 'r_const',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.note',
          expr,
        },
      ],
    });
    const cwd = await scratchDir();
    await writeFile(
      path.join(cwd, 'before.json'),
      `${JSON.stringify(warningDocument('len(f_note) >= 0'), null, 2)}\n`,
      'utf8',
    );
    await writeFile(
      path.join(cwd, 'after.json'),
      `${JSON.stringify(warningDocument('f_note ==='), null, 2)}\n`,
      'utf8',
    );

    // `before.json` compiled, so its warning is a fact about it however the comparison ends;
    // `check before.json` prints it, and a diff that reads the same document must not drop it.
    const run = runAxiom(['diff', 'before.json', 'after.json'], { cwd });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('before.json: $.rules[0].expr: CONSTANT_COMPARISON:');
    expect(run.stderr).toContain('after.json: $.rules[0].expr: EXPR_PARSE_ERROR:');
  });

  it('escapes terminal controls in filenames carried by diff compile warnings', async () => {
    const warningDocument = (schemaVersion: number): Record<string, unknown> => ({
      schemaId: 'demo_diff_warn_escape',
      schemaVersion,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      messages: { 'validate.note': { en: 'Note check.' } },
      rules: [
        {
          ruleId: 'r_const',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.note',
          expr: 'len(f_note) >= 0',
        },
      ],
    });
    const cwd = await scratchDir();
    const hostileName = 'warn\u202eflip.json';
    await writeFile(
      path.join(cwd, hostileName),
      `${JSON.stringify(warningDocument(1), null, 2)}\n`,
      'utf8',
    );
    await writeFile(
      path.join(cwd, 'after.json'),
      `${JSON.stringify(warningDocument(2), null, 2)}\n`,
      'utf8',
    );

    const run = runAxiom(['diff', hostileName, 'after.json'], { cwd });
    expect(run.status).toBe(0);
    expect(run.stderr).toContain('warn<202e>flip.json: $.rules[0].expr: CONSTANT_COMPARISON:');
    expect(run.stderr).not.toContain('\u202e');
  });

  it('documents --max-diagnostics and exit 2 accurately in packages/compiler/README.md', async () => {
    // `compile-dataset` refuses `--max-diagnostics` with exit 2.
    const table = await scratchFile('empty.csv', 'code\nA\n');
    const refused = runAxiom(['compile-dataset', table, '--max-diagnostics=all']);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("Unknown option '--max-diagnostics'");

    // The CLI overview paragraph must match `usage.ts` on both `--max-diagnostics` and exit 2.
    const readme = await readFile(path.join(repoRoot, 'packages/compiler/README.md'), 'utf8');
    const cliParagraph = readme.match(/^The CLI [\s\S]*?(?=\n\n)/mu)?.[0] ?? '';
    expect(cliParagraph).not.toBe('');
    expect(cliParagraph).not.toContain(
      'The CLI (`axiom-cli check|compile|compile-dataset|test|diff|explain-deps`) accepts',
    );
    for (const command of ['check', 'compile', 'test', 'diff', 'explain-deps']) {
      expect(cliParagraph, command).toContain(`\`${command}\``);
    }
    expect(cliParagraph).toMatch(/compile-dataset` does not/u);
    expect(cliParagraph).toContain('--max-diagnostics=N|all');
    expect(cliParagraph).toContain('(default 200)');
    expect(cliParagraph).toMatch(/usage error/u);
    expect(cliParagraph).toMatch(/unreadable file/u);
    expect(cliParagraph).toMatch(/UTF-8/u);
    expect(cliParagraph).toMatch(/cannot be written/u);
  });

  it('refuses an over-size dataset file regardless of filename at the stat boundary', async () => {
    const before = await scratchDocument('before.set.json', regionTable());
    const oversized = await oversizedPath('over-limit.set.json', MAX_DATASET_INPUT_BYTES);
    const run = runAxiom(['diff', before, oversized]);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain(oversized);
    expect(run.stderr).toContain('INPUT_BOUNDS');
    expect(run.stderr).toContain(`${String(MAX_DATASET_INPUT_BYTES)}-byte (16 MiB) input limit`);
    expect(run.stderr).toContain(String(MAX_DATASET_INPUT_BYTES + 1));
  });

  it('refuses an over-size dataset streamed on stdin at the stream crossing', async () => {
    const before = await scratchDocument('before.set.json', regionTable());
    const prefix =
      '{"tableId":"t_regions","tableVersion":2,"binding":"behavior","kind":"set","values":[';
    const oversizedStream = Buffer.alloc(MAX_DATASET_INPUT_BYTES + 1, 0x20);
    oversizedStream.write(prefix, 0, 'utf8');
    const run = runAxiom(['diff', before, '-'], { input: oversizedStream });
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('<stdin>');
    expect(run.stderr).toContain('INPUT_BOUNDS');
    expect(run.stderr).toContain(
      `${String(MAX_DATASET_INPUT_BYTES)}-byte (16 MiB) input limit at byte ${String(MAX_DATASET_INPUT_BYTES + 1)}`,
    );
  });

  it('diffs a normal schema named dataset.json as a schema', async () => {
    const before = await scratchDocument('before.json', amountDocument());
    const after = await scratchDocument('dataset.json', {
      ...amountDocument(),
      schemaVersion: 2,
    });
    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('schema demo_cli: version 1 -> 2');
  });

  it('refuses an over-size schema named dataset.json under the uniform input ceiling', async () => {
    const before = await scratchDocument('before.json', amountDocument());
    const oversized = await oversizedPath('dataset.json', MAX_DATASET_INPUT_BYTES);
    const run = runAxiom(['diff', before, oversized]);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain(oversized);
    expect(run.stderr).toContain('INPUT_BOUNDS');
    expect(run.stderr).toContain(`${String(MAX_DATASET_INPUT_BYTES)}-byte (16 MiB) input limit`);
    expect(run.stderr).toContain(String(MAX_DATASET_INPUT_BYTES + 1));
  });

  it('exits 2 with one document argument', async () => {
    const schema = await scratchDocument('schema.json', amountDocument());
    const run = runAxiom(['diff', schema]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('usage: axiom-cli diff');
  });
});

describe('axiom-cli explain-deps', () => {
  it("prints each rule's reads and the computed order", async () => {
    const document = amountDocument();
    document['fields'] = [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
    ];
    const rules = document['rules'];
    if (!Array.isArray(rules)) throw new Error('the fixture lost its rules');
    rules.push({
      ruleId: 'r_total',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      evaluateOn: 'client',
      expr: 'f_amount * 2',
    });
    const schema = await scratchDocument('deps.json', document);
    const run = runAxiom(['explain-deps', schema]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('demo_cli: 2 rules, 1 computed field');
    expect(run.stdout).toContain('rule r_amount validate field f_amount');
    expect(run.stdout).toContain('  reads: f_amount');
    expect(run.stdout).toContain('computed order:');
    expect(run.stdout).toContain('  1. f_total by r_total (reads computed: none)');
  });

  it('prints the rules that read and write one field', async () => {
    const document = amountDocument();
    document['fields'] = [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
    ];
    const rules = document['rules'];
    if (!Array.isArray(rules)) throw new Error('the fixture lost its rules');
    rules.push({
      ruleId: 'r_total',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      evaluateOn: 'client',
      expr: 'f_amount * 2',
    });
    const schema = await scratchDocument('field.json', document);
    const run = runAxiom(['explain-deps', schema, '--field', 'f_total']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('field f_total');
    expect(run.stdout).toContain('  written by: r_total');
    expect(run.stdout).toContain('  read by: none');
  });

  it('resolves a nested row member by its own fieldId', async () => {
    // A derived read names the field by `fieldId`, not by a dotted path, so `--field` must
    // resolve an array member the same way the graph reports it.
    const document: Record<string, unknown> = {
      schemaId: 'demo_nested',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item_code' },
          fields: [
            { fieldId: 'f_item_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_item_ok', primitive: 'boolean', control: 'checkbox' },
          ],
        },
      ],
      messages: { 'validate.item': { en: 'The item is not ok.' } },
      rules: [
        {
          ruleId: 'r_item',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_items',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.item',
          expr: '$it.f_item_ok == true',
        },
      ],
    };
    const schema = await scratchDocument('nested.json', document);
    const run = runAxiom(['explain-deps', schema, '--field', 'f_item_ok']);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('  read by: r_item');
  });

  it('reads the graph of a schema that declares a table', async () => {
    const schema = await scratchDocument(
      'dataset-deps.json',
      regionDocument('in_set(t_regions, f_region)'),
    );
    const table = await scratchDocument('regions.json', regionTable());
    const run = runAxiom(['explain-deps', schema, '--dataset', table, '--field', 'f_region']);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('  read by: r_region');
  });

  it('suggests a declared field behind a misspelled --field', async () => {
    const schema = await scratchDocument('typo-field.json', amountDocument());
    const run = runAxiom(['explain-deps', schema, '--field', 'f_amout']);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('did you mean f_amount?');
  });
});

describe('axiom-cli usage', () => {
  it('prints help and exits 0 for --help, -h and help', () => {
    for (const args of [['--help'], ['-h'], ['help']]) {
      const run = runAxiom(args);
      expect(run.status, args.join(' ')).toBe(0);
      expect(run.stdout).toContain('axiom-cli check <schema.json|schema.yaml>');
      expect(run.stdout).toContain('Exit codes:');
      expect(run.stdout.endsWith('\n'), `${args.join(' ')} leaves the prompt mid-line`).toBe(true);
      expect(run.stderr).toBe('');
    }
  });

  it('answers every subcommand --help without reading a document', () => {
    for (const command of ['check', 'compile', 'compile-dataset', 'test', 'diff', 'explain-deps']) {
      const run = runAxiom([command, '--help']);
      expect(run.status, command).toBe(0);
      expect(run.stdout, command).toContain('Exit codes:');
      expect(run.stderr, command).toBe('');
    }
  });

  it('exits 2 with usage for no command', () => {
    const run = runAxiom([]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('usage: axiom-cli <check|compile|');
  });

  it('exits 2 for a command this build does not implement', () => {
    const run = runAxiom(['frobnicate']);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('`frobnicate` is not a command');
  });

  it('exits 2 for a check without a document, or with a surplus argument', async () => {
    const schema = await scratchFile('empty.schema.json', '{}\n');
    for (const args of [['check'], ['check', schema, schema]]) {
      const run = runAxiom(args);
      expect(run.status, args.join(' ')).toBe(2);
      expect(run.stderr).toContain('usage');
      // The refusal states what the command accepts rather than only that this was wrong.
      expect(run.stderr, args.join(' ')).toContain('one document argument is accepted');
    }
  });

  it('exits 2 for an unknown command even when --help follows it', () => {
    // Help belongs to a command that exists; asking a command this build does not implement
    // for help must not report success for a name nothing can run.
    const run = runAxiom(['frobnicate', '--help']);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('`frobnicate` is not a command');
    expect(run.stderr).toContain(
      'expected one of check, compile, compile-dataset, test, diff or explain-deps',
    );
  });

  it('reads a document named --help once -- protects it', async () => {
    const directory = await scratchDir();
    await writeFile(path.join(directory, '--help'), await readFile(corpusSchema), 'utf8');
    const run = runAxiom(['check', '--', '--help'], { cwd: directory });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('demo_walking_skeleton');
  });

  it('does not read --help as help where an option value is expected', () => {
    // `--out` takes a value; a bare `--help` there is the parser's ambiguity refusal, not a
    // request for the help screen. The accepted spelling is the inline one.
    const run = runAxiom(['compile', corpusSchema, '--out', '--help']);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain("Option '--out' argument is ambiguous");
    expect(run.stderr).not.toContain('Exit codes:');
  });
});

describe('axiom-cli option grammar', () => {
  it('refuses a scalar option given twice instead of keeping the last', async () => {
    // Last-wins makes `--out a --out b` a silent choice; the operator asked for two outputs
    // and no artifact tells them which one they got.
    const schema = await scratchDocument('duplicate-out.schema.json', amountDocument());
    const directory = await scratchDir();
    const first = path.join(directory, 'first.json');
    const second = path.join(directory, 'second.json');
    const run = runAxiom(['compile', schema, '--out', first, '--out', second]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('--out takes one value, but was given more than once');
    // Neither destination was touched: the invocation never reached the emitter.
    await expect(readFile(first, 'utf8')).rejects.toThrow();
    await expect(readFile(second, 'utf8')).rejects.toThrow();
  });

  it.each([
    ['check', '--max-diagnostics'],
    ['compile', '--target'],
    ['explain-deps', '--field'],
  ] as const)('refuses a repeated %s %s', async (command, option) => {
    const schema = await scratchDocument('duplicate-scalar.schema.json', amountDocument());
    const value = option === '--target' ? ['server', 'client'] : ['1', '2'];
    const run = runAxiom([command, schema, option, value[0] ?? '', option, value[1] ?? '']);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain(`${option} takes one value, but was given more than once`);
  });

  it('keeps a multiple option accumulating instead of refusing it', async () => {
    // A schema may name several tables, so `--declaration` is a list by declaration. The
    // count in the refusal proves both values arrived: two declarations for zero CSVs.
    const table = await scratchDocument(
      'prices.json',
      priceDocument(1, '2026-01-01', '2027-01-01'),
    );
    const declaration = await scratchDocument('prices.declaration.json', {
      tableId: 't_bands',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [{ columnId: 'band', primitive: 'string', role: 'output' }],
    });
    const run = runAxiom([
      'compile-dataset',
      table,
      '--declaration',
      declaration,
      '--declaration',
      declaration,
    ]);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('but 2 were given');
  });

  it('reads a document from standard input for a - argument', async () => {
    const source = await readFile(corpusSchema, 'utf8');
    const run = runAxiom(['check', '-'], { input: source });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('<stdin>: valid');
    expect(run.stdout).toContain('demo_walking_skeleton');
  });

  it('writes the artifact to standard output for --out -', () => {
    const run = runAxiom(['compile', corpusSchema, '--out', '-']);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).not.toContain('wrote');
    expect(parseJson(run.stdout)).toMatchObject({ schemaId: 'demo_walking_skeleton' });
  });

  it('refuses a second - because standard input can be read once', () => {
    // The first document is a schema, so the second read is the one that would have to drain
    // the same stream again; it is refused by name rather than handed an empty document.
    const run = runAxiom(['diff', '-', '-'], { input: `${JSON.stringify(amountDocument())}\n` });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('already read it');
  });

  it('refuses bytes from standard input that are not valid UTF-8', () => {
    const run = runAxiom(['check', '-'], { input: Buffer.from([0xff, 0xfe, 0x00]) });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('not valid UTF-8');
  });
});

describe('axiom-cli --max-diagnostics', () => {
  /** A document with 209 diagnostics: 210 declarations of one fieldId. */
  async function duplicatedFieldsSchema(name: string, count = 210): Promise<string> {
    return scratchDocument(name, {
      schemaId: 'demo_capped',
      schemaVersion: 1,
      exprVersion: 1,
      fields: Array.from({ length: count }, () => ({
        fieldId: 'f_dup',
        primitive: 'string',
        control: 'text',
      })),
      messages: { 'validate.dup': { en: 'Duplicated.' } },
    });
  }

  it('names a single withheld diagnostic in the singular', async () => {
    // 202 declarations is 201 diagnostics, one past the default cap: the boundary an author
    // with one duplicate too many actually meets, and the only count the line must agree with.
    const schema = await duplicatedFieldsSchema('capped-singular.json', 202);
    const run = runAxiom(['check', schema]);
    const lines = run.stderr.split('\n').filter((line) => line !== '');
    expect(run.status).toBe(1);
    expect(lines).toHaveLength(201);
    expect(lines[200]).toContain('… and 1 more diagnostic withheld');
  });

  it('caps a check report at the default of 200 and names the count withheld', async () => {
    const schema = await duplicatedFieldsSchema('capped-default.json');
    const run = runAxiom(['check', schema]);
    const lines = run.stderr.split('\n').filter((line) => line !== '');
    expect(run.status).toBe(1);
    // 200 diagnostic lines, then the one line that says the list is not the whole verdict.
    expect(lines).toHaveLength(201);
    expect(lines[199]).toContain('DUPLICATE_IDENTIFIER');
    expect(lines[200]).toContain('… and 9 more diagnostics withheld');
    expect(lines[200]).toContain('--max-diagnostics=all');
  });

  it('caps a check report at the N the operator named', async () => {
    const schema = await duplicatedFieldsSchema('capped-n.json');
    const run = runAxiom(['check', schema, '--max-diagnostics=5']);
    const lines = run.stderr.split('\n').filter((line) => line !== '');
    expect(run.status).toBe(1);
    expect(lines).toHaveLength(6);
    expect(lines[5]).toContain('… and 204 more diagnostics withheld');
  });

  it('stays exhaustive under --max-diagnostics=all', async () => {
    const schema = await duplicatedFieldsSchema('capped-all.json');
    const run = runAxiom(['check', schema, '--max-diagnostics=all']);
    const lines = run.stderr.split('\n').filter((line) => line !== '');
    expect(run.status).toBe(1);
    expect(lines).toHaveLength(209);
    expect(run.stderr).not.toContain('withheld');
  });

  it('caps a diff report, whose schema diagnostics it prints itself', async () => {
    const before = await duplicatedFieldsSchema('capped-before.json');
    const after = await duplicatedFieldsSchema('capped-after.json');
    const run = runAxiom(['diff', before, after, '--max-diagnostics=3']);
    const lines = run.stderr.split('\n').filter((line) => line !== '');
    expect(run.status).toBe(1);
    expect(lines).toHaveLength(4);
    expect(lines[3]).toContain('… and 206 more diagnostics withheld');
  });

  // Split the 5x4 matrix by command so each case runs four child spawns well inside the
  // accumulated-overrun guard (`HANG_GUARD_MS`) instead of stacking twenty synchronous launches;
  // `runAxiom`'s per-child `CHILD_TIMEOUT_MS` ceiling and `result.error` rethrow supply
  // `ETIMEDOUT` when a single child hangs.
  it.each(['check', 'compile', 'test', 'diff', 'explain-deps'] as const)(
    'refuses a cap that is neither a positive integer nor `all` on `%s`',
    async (command) => {
      const schema = await scratchFile('any.schema.json', '{}\n');
      const target = command === 'diff' ? [schema, schema] : [schema];
      for (const value of ['0', 'none', '-1', '2.5']) {
        const run = runAxiom([command, ...target, `--max-diagnostics=${value}`]);
        expect(run.status, `${command} ${value}`).toBe(2);
        expect(run.stderr, `${command} ${value}`).toContain('usage');
        // Named by this command's own reader, so the option was parsed and rejected,
        // not an unknown-option refusal from a command that never declared it.
        expect(run.stderr, `${command} ${value}`).toContain(
          `--max-diagnostics is a positive integer or \`all\`, not \`${value}\``,
        );
      }
    },
  );

  it('runs every reporting command to completion with the cap in force', async () => {
    const schema = await duplicatedFieldsSchema('capped-commands.json');
    for (const command of ['check', 'compile', 'test', 'explain-deps']) {
      const run = runAxiom([command, schema, '--max-diagnostics=2']);
      expect(run.status, command).toBe(1);
      const lines = run.stderr.split('\n').filter((line) => line !== '');
      expect(lines, command).toHaveLength(3);
      expect(lines[2], command).toContain('… and 207 more diagnostics withheld');
    }
  });

  it('caps the publish gaps a run names, and keeps every gap in the report', async () => {
    // A run over a large artifact earns one gap per rule, so an uncapped gap channel would
    // outgrow the same interface the vector and suite failures are bounded by. The cap is a
    // display bound: the canonical report still carries the whole verdict.
    const rules = Array.from({ length: 8 }, (_, index) => ({
      ruleId: `r_${String(index)}`,
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_a',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm',
      expr: 'present(f_a)',
    }));
    const schema = await scratchDocument('many-gaps.json', {
      schemaId: 'demo_gap_cap',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
      messages: { m: { en: 'Required.' } },
      rules,
    });

    const capped = runAxiom(['test', schema, '--max-diagnostics=2']);
    expect(capped.status).toBe(1);
    const gapLines = capped.stderr
      .split('\n')
      .filter((line) => line.includes('not ready to publish'));
    expect(gapLines).toHaveLength(2);
    expect(capped.stderr).toContain('… and 6 more publish gaps withheld');
    expect(capped.stderr).toContain('--max-diagnostics=all');

    const out = path.join(await scratchDir(), 'gaps.json');
    const written = runAxiom(['test', schema, '--max-diagnostics=2', '--out', out]);
    expect(written.status).toBe(1);
    const report = JSON.parse(await readFile(out, 'utf8')) as {
      readonly gaps: readonly { readonly kind: string }[];
    };
    expect(report.gaps).toHaveLength(8);
  });
});

/**
 * The feedback an author gets from the commands: the diff's declared evidence, the position a
 * diagnostic already carries, the grouping of one repeated locale mistake, a dataset refused
 * as a catalog, and why a test case did not decide.
 */
describe('authoring feedback', () => {
  it('reports deleting the whole proof suite as a declared-evidence regression', async () => {
    // Vectors are presentation to the behaviour hash, so this deletion leaves every hash and
    // every rule alone. The declared evidence is the one line that can see it, and it states
    // what the vectors declare rather than a publish verdict nothing executed.
    // Vectors are presentation to the behaviour hash, so this deletion leaves every hash and
    // every rule alone. Readiness is the one line that can see it.
    const before = await scratchDocument('before.json', amountDocument());
    const document = amountDocument();
    const rules = document['rules'];
    if (!Array.isArray(rules) || !isRecord(rules[0])) throw new Error('the fixture lost its rule');
    delete rules[0]['testCases'];
    const after = await scratchDocument('after.json', document);

    const run = runAxiom(['diff', before, after]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('behaviour hash: unchanged');
    expect(run.stdout).toContain('declared evidence: 1 of 1 rule -> 0 of 1 rule');
    expect(run.stdout).toContain('declared vectors lost: r_amount');
    // A diff never claims readiness: only a run over the artifact decides that.
    expect(run.stdout).not.toContain('publish readiness');
  });

  it('classifies a version-only bump apart from a rule change', async () => {
    const before = await scratchDocument('before.json', amountDocument());
    const document = amountDocument();
    document['schemaVersion'] = 2;
    const after = await scratchDocument('after.json', document);

    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('behaviour hash: changed (version only)');
    expect(run.stdout).toContain('no rule or field changes');
  });

  it('does not call a field-only behaviour edit a version-only change', async () => {
    const before = await scratchDocument('before.json', amountDocument());
    const document = amountDocument();
    const declarations = document['fields'];
    if (!Array.isArray(declarations) || !isRecord(declarations[0])) {
      throw new Error('the fixture lost its field');
    }
    declarations[0]['control'] = 'percentage';
    const after = await scratchDocument('after.json', document);

    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('schema demo_cli: version 1 -> 1');
    expect(run.stdout).toContain('behaviour hash: changed\n');
    expect(run.stdout).not.toContain('version only');
    expect(run.stdout).toContain('changed fields: f_amount');
  });

  it('classifies a rule change as changed (rules)', async () => {
    const before = await scratchDocument('before.json', amountDocument());
    const document = amountDocument();
    const rules = document['rules'];
    if (!Array.isArray(rules) || !isRecord(rules[0])) throw new Error('the fixture lost its rule');
    rules[0]['expr'] = 'f_amount >= 1';
    const after = await scratchDocument('after.json', document);

    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('behaviour hash: changed (rules)');
    expect(run.stdout).toContain('changed rules: r_amount');
  });

  it('names the migration a revision needs of its recorded values', async () => {
    // A summary that listed only declarations would call a changed value domain "changed fields";
    // what a publisher has to do about it is a separate line, and it is the same classification
    // the authoring host reads.
    const before = await scratchDocument('before.json', amountDocument());
    const document = amountDocument();
    document['schemaVersion'] = 2;
    const declarations = document['fields'];
    if (!Array.isArray(declarations) || !isRecord(declarations[0])) {
      throw new Error('the fixture lost its field');
    }
    declarations[0]['primitive'] = 'integer';
    declarations[0]['control'] = 'integer';
    // The integer domain reads its vectors as numbers, so the revision states them that way.
    const rules = document['rules'];
    const rule = Array.isArray(rules) ? rules[0] : undefined;
    if (!isRecord(rule)) throw new Error('the fixture lost its rule');
    rule['testCases'] = [
      { caseId: 'c_negative', values: { f_amount: -1 }, expected: 'FAIL' },
      { caseId: 'c_positive', values: { f_amount: 1 }, expected: 'PASS' },
    ];
    const after = await scratchDocument('after.json', document);

    const run = runAxiom(['diff', before, after]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('changed fields: f_amount');
    expect(run.stdout).toContain('requires-upcaster: f_amount');
  });

  it('says nothing about migrations when a revision needs none', async () => {
    const before = await scratchDocument('before.json', amountDocument());
    const document = amountDocument();
    document['schemaVersion'] = 2;
    const rules = document['rules'];
    if (!Array.isArray(rules) || !isRecord(rules[0])) throw new Error('the fixture lost its rule');
    rules[0]['expr'] = 'f_amount >= 1';
    const after = await scratchDocument('after.json', document);

    const run = runAxiom(['diff', before, after]);
    expect(run.status).toBe(0);
    expect(run.stdout).not.toContain('requires-');
    expect(run.stdout).not.toContain('unpairable rows');
  });

  /**
   * One revision per migration kind, each bumping the edition while changing something other
   * than a rule. The line has to name the kind the evolution contract names, and the edition
   * bump must not turn a field, context or measurement change into "version only".
   */
  const fieldMigration = (
    edit: (field: Record<string, unknown>) => void,
  ): Record<string, unknown> => {
    const field: Record<string, unknown> = {
      fieldId: 'f_value',
      primitive: 'string',
      control: 'text',
    };
    edit(field);
    return {
      schemaId: 'demo_migration',
      schemaVersion: 2,
      exprVersion: 1,
      fields: [field],
      messages: {},
    };
  };

  it.each([
    {
      kind: 'requires-upcaster',
      subject: 'f_value',
      before: {
        schemaId: 'demo_migration',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_value', primitive: 'string', control: 'text' }],
        messages: {},
      },
      after: fieldMigration((field) => {
        field['primitive'] = 'integer';
        field['control'] = 'integer';
      }),
    },
    {
      kind: 'requires-mapping',
      subject: 'f_value',
      before: {
        schemaId: 'demo_migration',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_value',
            primitive: 'string',
            control: 'radio',
            options: [
              { code: 'a', labelKey: 'option.a' },
              { code: 'b', labelKey: 'option.b' },
            ],
          },
        ],
        messages: { 'option.a': { en: 'A' }, 'option.b': { en: 'B' } },
      },
      after: {
        schemaId: 'demo_migration',
        schemaVersion: 2,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_value',
            primitive: 'string',
            control: 'radio',
            options: [{ code: 'a', labelKey: 'option.a' }],
          },
        ],
        messages: { 'option.a': { en: 'A' } },
      },
    },
    {
      kind: 'requires-identity-review',
      subject: 'f_value',
      before: {
        schemaId: 'demo_migration',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_value',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_key' },
            fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
          },
        ],
        messages: {},
      },
      after: {
        schemaId: 'demo_migration',
        schemaVersion: 2,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_value',
            primitive: 'array',
            rowKey: { mode: 'assigned' },
            fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
          },
        ],
        messages: {},
      },
    },
    {
      kind: 'requires-host-mapping',
      subject: 'region',
      before: {
        schemaId: 'demo_migration',
        schemaVersion: 1,
        exprVersion: 1,
        context: { roots: [{ path: 'region', primitive: 'string' }] },
        fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
        messages: {},
      },
      after: {
        schemaId: 'demo_migration',
        schemaVersion: 2,
        exprVersion: 1,
        context: { roots: [{ path: 'region', primitive: 'integer' }] },
        fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
        messages: {},
      },
    },
    {
      kind: 'requires-measure-review',
      subject: 't_codes',
      before: {
        schemaId: 'demo_migration',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_asof', primitive: 'date', control: 'date' },
        ],
        datasets: [{ tableId: 't_codes', tableVersion: 1 }],
        messages: { m: { en: 'Blocked.' } },
        rules: [
          {
            ruleId: 'r_code',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_code',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm',
            expr: 'in_set(t_codes, f_code, f_asof)',
          },
        ],
      },
      after: {
        schemaId: 'demo_migration',
        schemaVersion: 2,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_asof', primitive: 'date', control: 'date' },
        ],
        datasets: [{ tableId: 't_codes', tableVersion: 2 }],
        messages: { m: { en: 'Blocked.' } },
        rules: [
          {
            ruleId: 'r_code',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_code',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm',
            expr: 'in_set(t_codes, f_code, f_asof)',
          },
        ],
      },
      // A data-bound table may state both versions when their windows do not overlap, which is
      // what lets the compile type each side against the pin it declares.
      datasets: [
        {
          tableId: 't_codes',
          tableVersion: 1,
          binding: 'data',
          kind: 'set',
          effectiveFrom: '2026-01-01',
          effectiveTo: '2027-01-01',
          values: ['A', 'B'],
        },
        {
          tableId: 't_codes',
          tableVersion: 2,
          binding: 'data',
          kind: 'set',
          effectiveFrom: '2027-01-01',
          effectiveTo: '2028-01-01',
          values: ['A', 'B'],
        },
      ],
    },
  ] as const)('prints $kind for the revision it describes', async (entry) => {
    const before = await scratchDocument('migration-before.json', entry.before);
    const after = await scratchDocument('migration-after.json', entry.after);
    const args = ['diff', before, after];
    if ('datasets' in entry) {
      for (const [index, table] of entry.datasets.entries()) {
        const file = await scratchDocument(`migration-table-${String(index)}.json`, table);
        args.push('--dataset', file);
      }
    }

    const run = runAxiom(args);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(`${entry.kind}: ${entry.subject}`);
    // Every case bumps the edition. A non-rule change is not "version only" just because the
    // rules did not move, so the classifier's normalised hash has to decide the label.
    expect(run.stdout).not.toContain('version only');
  });

  it('names a declaration the revision moves into an array it cannot pair', async () => {
    // A root value has no row-for-row pairing with an array row, so no upcaster states where it
    // goes; the summary says so instead of leaving the move to a runtime refusal after publishing.
    const beforeDocument = amountDocument();
    const beforeFields = beforeDocument['fields'];
    if (!Array.isArray(beforeFields)) throw new Error('the fixture lost its fields');
    beforeFields.push({ fieldId: 'f_note', primitive: 'string', control: 'text' });
    const before = await scratchDocument('before.json', beforeDocument);

    const document = amountDocument();
    document['schemaVersion'] = 2;
    const declarations = document['fields'];
    if (!Array.isArray(declarations)) throw new Error('the fixture lost its fields');
    declarations.push({
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    });
    const after = await scratchDocument('after.json', document);

    const run = runAxiom(['diff', before, after]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('unpairable rows: f_note');
  });

  it('answers the behaviour question the publish gate binds its evidence to', async () => {
    // `axiom-cli diff` and `verifyPublishReadiness` read one identity, so the summary's line and the
    // hash the gate binds cannot answer differently: a copy-only edit says unchanged on both, a
    // rule change says changed on both.
    const copyOnly = amountDocument();
    const messages = copyOnly['messages'];
    if (!isRecord(messages) || !isRecord(messages['validate.amount'])) {
      throw new Error('the fixture lost its catalogue');
    }
    messages['validate.amount']['en'] = 'Enter an amount of zero or more.';
    const ruleChange = amountDocument();
    const rules = ruleChange['rules'];
    if (!Array.isArray(rules) || !isRecord(rules[0])) throw new Error('the fixture lost its rule');
    rules[0]['expr'] = 'f_amount >= 1';

    const revisions = [
      ['a copy edit', copyOnly, false],
      ['a rule change', ruleChange, true],
    ] as const;
    for (const [label, draft, moved] of revisions) {
      const before = await scratchDocument('before.json', amountDocument());
      const after = await scratchDocument('after.json', draft);
      const run = runAxiom(['diff', before, after]);
      expect(run.status, label).toBe(0);
      expect(run.stdout, label).toContain(`behaviour hash: ${moved ? 'changed' : 'unchanged'}`);
      const published = compile(JSON.stringify(amountDocument()));
      const next = compile(JSON.stringify(draft));
      if (!published.ok || !next.ok) throw new Error(`${label} no longer compiles`);
      const publishedHash = verifyPublishReadiness(published.schema).behaviorHash;
      const draftHash = verifyPublishReadiness(next.schema).behaviorHash;
      expect(publishedHash !== draftHash, label).toBe(moved);
    }
  });

  it('prints the line and column of a JSON syntax error with a caret', async () => {
    const schema = await scratchFile(
      'syntax.schema.json',
      ['{', '  "schemaId": "demo_syntax"', '  "schemaVersion": 1', '}', ''].join('\n'),
    );
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/line 3, column \d+/);
    expect(run.stderr).toContain('"schemaVersion": 1');
    expect(run.stderr).toContain('^');
  });

  it('appends the expected spelling a bad locale names', async () => {
    const document = amountDocument();
    document['messages'] = { 'validate.amount': { 'en-gb': 'Amount must be at least zero.' } };
    const schema = await scratchDocument('bad-locale.json', document);
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('MESSAGE_LOCALE');
    expect(run.stderr).toContain('; expected `en-GB`');
  });

  it('appends the canonical spelling a bad typed decimal accepts', async () => {
    const document = amountDocument();
    const rules = document['rules'];
    if (!Array.isArray(rules) || !isRecord(rules[0])) throw new Error('the fixture lost its rule');
    rules[0]['expr'] = 'f_amount >= decimal "500.00"';
    const schema = await scratchDocument('bad-decimal.json', document);
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('not canonical decimal text: 500.00');
    expect(run.stderr).toContain('write `500`');
    expect(run.stderr).toContain('; expected `500`');
  });

  it('states one misspelt locale once, naming the affected key count', async () => {
    // One spelling mistake in a catalogue repeats under every message key. Twenty-one
    // near-identical lines bury the one repair; the structured diagnostics stay per key.
    const document = amountDocument();
    const messages: Record<string, unknown> = {};
    for (let index = 0; index < 21; index += 1) {
      messages[`m_${String(index)}`] = { 'en-gb': `Message ${String(index)}.` };
    }
    document['messages'] = messages;
    const schema = await scratchDocument('many-locales.json', document);

    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    const localeLines = run.stderr.split('\n').filter((line) => line.includes('MESSAGE_LOCALE'));
    expect(localeLines).toHaveLength(1);
    expect(localeLines[0]).toContain('affects 21 message keys');
    expect(localeLines[0]).toContain('; expected `en-GB`');
  });

  it('refuses the repo catalog as a dataset with the document to name instead', async () => {
    // `spec/corpus/business-process/scheduling/dataset.json` is a catalog: the wrapper
    // `compile-dataset` emits. The dataset metaschema describes one table, so the refusal has
    // to say that rather than print the union keywords that failed at the root.
    const catalog = path.join(repoRoot, 'spec/corpus/business-process/scheduling/dataset.json');
    const schema = await scratchDocument('catalog-input.schema.json', amountDocument());
    const run = runAxiom(['check', schema, '--dataset', catalog]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      'a catalog is what `compile-dataset` emits; name each table document',
    );
    expect(run.stderr).not.toContain('allOf:');
    expect(run.stderr).not.toContain('if:');
    expect(run.stderr.split('\n').every((line) => !line.trimStart().startsWith('false:'))).toBe(
      true,
    );
  });

  it('offers the declared root member a misspelt member probably meant', async () => {
    // The closed-metaschema walk scores a misspelt root member and carries the candidate as
    // structure. The detail names the member and the repair in prose, and the report appends
    // the candidate as `did you mean`.
    const schema = await scratchDocument('root-typo.json', {
      schemaId: 'demo_root_typo',
      schemaVersion: 1,
      exprVersion: 1,
      field: [],
    });
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    const suggestionLines = run.stderr
      .split('\n')
      .filter((line) => /did you mean `fields`\?/iu.test(line));
    // Stated once, on the undeclared member, not repeated beside every reason the root has.
    expect(suggestionLines).toHaveLength(1);
    expect(suggestionLines[0]).toContain('$.field');
    expect(suggestionLines[0]).toContain(
      '`field` is not a member of this object; remove it or use an admitted member.',
    );
    // The validator's cause ends its own sentence, so the repair starts a new one rather than
    // producing the `schema.; did you mean` the naive join would.
    expect(suggestionLines[0]).not.toContain('.;');
  });

  it('omits over-long option suggestions from CLI stderr while preserving exact suggestions on compile()', async () => {
    const longCode = `opt_${'a'.repeat(260)}_tail`;
    const document: Record<string, unknown> = {
      schemaId: 'demo_long_option_suggestion',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_plan',
          primitive: 'string',
          control: 'select',
          options: [{ code: longCode, labelKey: 'opt.long' }],
        },
      ],
      messages: {
        'opt.long': { en: 'Long option' },
        'validate.plan': { en: 'Invalid plan' },
      },
      rules: [
        {
          ruleId: 'r_plan',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_plan',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.plan',
          expr: 'f_plan == "missing"',
        },
      ],
    };
    const compiled = compile(JSON.stringify(document));
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      const entry = compiled.diagnostics.find((diagnostic) => diagnostic.code === 'UNKNOWN_OPTION');
      expect(entry?.suggestions).toContain(longCode);
    }

    const schema = await scratchDocument('long-option-suggestion.json', document);
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('UNKNOWN_OPTION');
    expect(run.stderr).not.toContain('_tail');
    expect(run.stderr).not.toContain('did you mean');
  });

  it('prints a declared 70-code-point option suggestion through CLI suggestionText', async () => {
    const mediumCode = `opt_${'a'.repeat(66)}`;
    const typoCode = `opt_${'a'.repeat(65)}b`;
    expect(Array.from(mediumCode)).toHaveLength(70);

    const document: Record<string, unknown> = {
      schemaId: 'demo_medium_option_suggestion',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_plan',
          primitive: 'string',
          control: 'select',
          options: [{ code: mediumCode, labelKey: 'opt.medium' }],
        },
      ],
      messages: {
        'opt.medium': { en: 'Medium option' },
        'validate.plan': { en: 'Invalid plan' },
      },
      rules: [
        {
          ruleId: 'r_plan',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_plan',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.plan',
          expr: `f_plan == "${typoCode}"`,
        },
      ],
    };

    const compiled = compile(JSON.stringify(document));
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      const entry = compiled.diagnostics.find((diagnostic) => diagnostic.code === 'UNKNOWN_OPTION');
      expect(entry?.suggestions).toContain(mediumCode);
      expect(entry?.detail).not.toContain('did you mean');
    }

    const schema = await scratchDocument('medium-option-suggestion.json', document);
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('UNKNOWN_OPTION');
    expect(run.stderr).toContain(`did you mean \`${mediumCode}\`?`);
  });

  it('prints a legal 69-code-point dotted nested-field suggestion on compile() and CLI stderr', async () => {
    const recordId = `r_${'a'.repeat(48)}`;
    const leafId = 'f_nested_leaf_name';
    const nestedPath = `${recordId}.${leafId}`;
    expect(Array.from(nestedPath)).toHaveLength(69);

    const document: Record<string, unknown> = {
      schemaId: 'demo_dotted_suggestion',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: recordId,
          primitive: 'record',
          fields: [{ fieldId: leafId, primitive: 'string', control: 'text' }],
        },
      ],
      messages: { 'validate.leaf': { en: 'Invalid leaf' } },
      rules: [
        {
          ruleId: 'r_leaf',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.leaf',
          expr: `${leafId} == "ok"`,
        },
      ],
    };

    const compiled = compile(JSON.stringify(document));
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      const entry = compiled.diagnostics.find(
        (diagnostic) => diagnostic.code === 'UNKNOWN_IDENTIFIER',
      );
      expect(entry?.suggestions).toContain(nestedPath);
      expect(entry?.detail).toContain(`did you mean ${nestedPath}?`);
    }

    const schema = await scratchDocument('dotted-suggestion.json', document);
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('UNKNOWN_IDENTIFIER');
    expect(run.stderr).toContain(`did you mean ${nestedPath}?`);
  });

  it('omits over-256-code-point expression suggestions while retaining an actionable repair', async () => {
    const segmentIds = Array.from(
      { length: 5 },
      (_, index) => `r_${String(index)}_${'a'.repeat(51)}`,
    );
    const leafId = 'f_deep_leaf';
    const deepPath = `${segmentIds.join('.')}.${leafId}`;
    expect(Array.from(deepPath).length).toBeGreaterThan(256);

    let nested: Record<string, unknown> = {
      fieldId: leafId,
      primitive: 'string',
      control: 'text',
    };
    for (let index = segmentIds.length - 1; index >= 0; index -= 1) {
      nested = {
        fieldId: segmentIds[index],
        primitive: 'record',
        fields: [nested],
      };
    }

    const document: Record<string, unknown> = {
      schemaId: 'demo_deep_suggestion_fallback',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [nested],
      messages: { 'validate.deep': { en: 'Invalid deep leaf' } },
      rules: [
        {
          ruleId: 'r_deep',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.deep',
          expr: `${leafId} == "ok"`,
        },
      ],
    };

    const compiled = compile(JSON.stringify(document));
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      const entry = compiled.diagnostics.find(
        (diagnostic) => diagnostic.code === 'UNKNOWN_IDENTIFIER',
      );
      expect(entry?.suggestions).toContain(deepPath);
      expect(entry?.detail).not.toContain('did you mean');
      expect(entry?.detail).not.toContain(segmentIds[4]);
      expect(entry?.detail).not.toContain(schemaDiagnosticRepair('UNKNOWN_IDENTIFIER').repair);
      expect(entry?.detail).not.toContain('Use a declared field');
    }

    const schema = await scratchDocument('deep-suggestion-fallback.json', document);
    const run = runAxiom(['check', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('UNKNOWN_IDENTIFIER');
    expect(run.stderr).not.toContain('did you mean');
    expect(run.stderr).not.toContain(segmentIds[4]);
    const repairMatches = run.stderr.match(/Use a declared field/gu) ?? [];
    expect(repairMatches).toHaveLength(1);
  });

  it('propagates ETIMEDOUT when a child exceeds timeoutMs', () => {
    expect(() => runAxiom(['--help'], { timeoutMs: 1 })).toThrow(/ETIMEDOUT/u);
  });

  it('explains a failed case with the operand the case never supplied', async () => {
    const document: Record<string, unknown> = {
      schemaId: 'demo_absent_operand',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
      ],
      messages: { 'validate.compare': { en: 'a must exceed b' } },
      rules: [
        {
          ruleId: 'r_compare',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.compare',
          expr: 'f_a > f_b',
          testCases: [
            { caseId: 'c_both', values: { f_a: 2, f_b: 1 }, expected: 'PASS' },
            { caseId: 'c_absent', values: { f_a: 2 }, expected: 'PASS' },
          ],
        },
      ],
    };
    const schema = await scratchDocument('absent-operand.json', document);
    const run = runAxiom(['test', schema]);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('case c_absent: expected PASS, observed UNKNOWN');
    expect(run.stderr).toContain('the case supplies no value for `f_b`, which the rule reads');
    expect(run.stdout).toContain('2 cases, 1 passed, 1 failed');
  });
});
