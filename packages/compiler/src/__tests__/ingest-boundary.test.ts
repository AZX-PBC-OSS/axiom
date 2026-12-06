import { describe, expect, it } from 'vitest';
import {
  compile,
  compileDataset,
  compileDatasetInstallation,
  compileYaml,
  parseExpr,
  parseScenarioCsv,
  parseScenarioSuite,
} from '@azx-pbc/axiom-compiler';
import type { CsvDatasetDeclaration, DatasetCompileResult } from '@azx-pbc/axiom-compiler';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { parseDocumentPath } from '../document-path.js';

/**
 * Ingestion boundary contracts across all compiler front doors.
 *
 * Every text front door refuses a non-text source with a tagged diagnostic at `$` rather than
 * throwing a host `TypeError`. A dataset CSV cell outside the wire profile (such as an unpaired
 * surrogate) is refused with its row and column rather than throwing an internal error. Every
 * ingestion diagnostic path uses the injective notation `document-path.ts` renders so distinct
 * locations render distinctly and round-trip through `parseDocumentPath`.
 */

interface TaggedRefusal {
  readonly ok: false;
  readonly diagnostics: readonly {
    readonly code: string;
    readonly path: string;
    readonly detail: string;
  }[];
}

function isTaggedRefusal(value: unknown): value is TaggedRefusal {
  if (typeof value !== 'object' || value === null) return false;
  if (Reflect.get(value, 'ok') !== false) return false;
  const diagnostics: unknown = Reflect.get(value, 'diagnostics');
  if (!Array.isArray(diagnostics) || diagnostics.length === 0) return false;
  return diagnostics.every(
    (entry: unknown) =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof Reflect.get(entry, 'code') === 'string' &&
      typeof Reflect.get(entry, 'path') === 'string' &&
      typeof Reflect.get(entry, 'detail') === 'string',
  );
}

const DECLARATION: CsvDatasetDeclaration = {
  tableId: 't_boundary',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'c_key', primitive: 'string', role: 'key' },
    { columnId: 'c_out', primitive: 'string', role: 'output' },
  ],
};

const EMPTY_SCHEMA: CompiledSchema = {
  schemaId: 'ingest_boundary',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
  rules: [],
};

/** Whether a result is a refusal rather than a host exception, whatever the caller passed. */
function answersWithARefusal(run: () => { readonly ok: boolean }): boolean {
  try {
    return run().ok === false;
  } catch {
    return false;
  }
}

describe('a non-text source is refused by every front door', () => {
  it('refuses a dataset and a scenario source that is not text, as the document doors do', () => {
    // The document doors already answer this way; the four doors beside them throw instead.
    expect({
      datasetJson: answersWithARefusal(() =>
        compileDataset({ format: 'json', text: undefined as unknown as string }),
      ),
      datasetCsv: answersWithARefusal(() =>
        compileDataset({
          format: 'csv',
          text: undefined as unknown as string,
          declaration: DECLARATION,
        }),
      ),
      scenarioSuite: answersWithARefusal(() => parseScenarioSuite(undefined as unknown as string)),
      scenarioMatrix: answersWithARefusal(() =>
        parseScenarioCsv(undefined as unknown as string, EMPTY_SCHEMA),
      ),
    }).toEqual({
      datasetJson: true,
      datasetCsv: true,
      scenarioSuite: true,
      scenarioMatrix: true,
    });
  });

  it('states the document doors as the contract this case is held to', () => {
    // The same call on the document doors, so the expectation above is the tree's own rule.
    expect(compile(undefined as unknown as string).ok).toBe(false);
    expect(compileYaml(undefined as unknown as string).ok).toBe(false);
  });

  it.each<{ readonly label: string; readonly input: unknown }>([
    { label: 'undefined', input: undefined },
    { label: 'null', input: null },
    { label: 'a number', input: 42 },
    { label: 'an object', input: { raw: true } },
  ])('refuses $label at $ across dataset and scenario doors', ({ input }) => {
    const calls: readonly {
      readonly door: string;
      readonly code: string;
      readonly run: () => unknown;
    }[] = [
      {
        door: 'dataset JSON',
        code: 'JSON_INGEST_ERROR',
        run: () => Reflect.apply(compileDataset, undefined, [{ format: 'json', text: input }]),
      },
      {
        door: 'dataset CSV',
        code: 'DATASET_INVALID',
        run: () =>
          Reflect.apply(compileDataset, undefined, [
            { format: 'csv', text: input, declaration: DECLARATION },
          ]),
      },
      {
        door: 'scenario suite',
        code: 'SCENARIOS_INVALID',
        run: () => Reflect.apply(parseScenarioSuite, undefined, [input]),
      },
      {
        door: 'scenario matrix',
        code: 'SCENARIOS_INVALID',
        run: () => Reflect.apply(parseScenarioCsv, undefined, [input, EMPTY_SCHEMA]),
      },
    ];
    for (const entry of calls) {
      const result: unknown = entry.run();
      expect(isTaggedRefusal(result), entry.door).toBe(true);
      if (!isTaggedRefusal(result)) continue;
      expect(result.diagnostics[0]).toMatchObject({
        code: entry.code,
        path: '$',
        detail: expect.stringContaining('must be supplied as text'),
      });
    }
  });

  it.each<{ readonly label: string; readonly input: unknown }>([
    { label: 'undefined', input: undefined },
    { label: 'null', input: null },
    { label: 'a number', input: 42 },
    { label: 'an object', input: { expr: '1' } },
  ])('refuses $label at parseExpr without throwing a TypeError', ({ input }) => {
    const result: unknown = Reflect.apply(parseExpr, undefined, [input]);
    expect(
      typeof result === 'object' && result !== null && Reflect.get(result, 'ok') === false,
    ).toBe(true);
    const diagnostics: unknown =
      typeof result === 'object' && result !== null
        ? Reflect.get(result, 'diagnostics')
        : undefined;
    expect(Array.isArray(diagnostics)).toBe(true);
    if (!Array.isArray(diagnostics)) return;
    expect(diagnostics[0]).toMatchObject({
      code: 'EXPR_PARSE_ERROR',
      offset: 0,
      detail: expect.stringContaining('must be supplied as text'),
    });
  });

  it.each<{ readonly label: string; readonly input: unknown }>([
    { label: 'undefined', input: undefined },
    { label: 'null', input: null },
    { label: 'a number', input: 42 },
    { label: 'a string', input: '{}' },
    { label: 'an array', input: [] },
    { label: 'an unknown format object', input: { format: 'xml', text: '<t/>' } },
  ])('refuses $label at compileDataset without throwing a TypeError', ({ input }) => {
    const result: unknown = Reflect.apply(compileDataset, undefined, [input]);
    expect(isTaggedRefusal(result)).toBe(true);
    if (!isTaggedRefusal(result)) return;
    expect(result.diagnostics[0]).toMatchObject({
      code: 'DATASET_INVALID',
      path: '$',
    });
  });

  it('refuses a non-array outer argument at compileDatasetInstallation without throwing', () => {
    const result: unknown = Reflect.apply(compileDatasetInstallation, undefined, [undefined]);
    expect(isTaggedRefusal(result)).toBe(true);
    if (!isTaggedRefusal(result)) return;
    expect(result.diagnostics[0]).toMatchObject({
      code: 'DATASET_INVALID',
      path: '$',
    });
  });
});

describe('a CSV cell outside the wire profile is refused, not thrown', () => {
  it('refuses a lone surrogate in a dataset cell with a diagnostic naming the cell', () => {
    // A lone surrogate is not text this boundary can carry in any spelling: the JSON dataset of
    // the same table refuses it at ingestion, and the scenario matrix refuses it in a text cell.
    // The dataset CSV reads cells raw, so the check has to be the front end's or nothing's.
    const lone = String.fromCharCode(0xd800);
    const text = `rowId,c_key,c_out\nr,k,"${lone}"\n`;
    let result: DatasetCompileResult | undefined;
    expect(() => {
      result = compileDataset({ format: 'csv', text, declaration: DECLARATION });
    }).not.toThrow();
    expect(result?.ok).toBe(false);
    if (result === undefined || result.ok) return;
    expect(result.diagnostics[0]).toMatchObject({
      code: 'INVALID_CELL',
      row: 1,
      column: 'c_out',
      path: '$.rows[0].output.c_out',
      detail: expect.stringContaining('unpaired surrogate'),
    });
  });

  it('refuses a low lone surrogate in a key cell with its row and column, and admits a valid pair', () => {
    const lowLone = String.fromCharCode(0xdc00);
    const refused = compileDataset({
      format: 'csv',
      text: `rowId,c_key,c_out\nr,"${lowLone}",ok\n`,
      declaration: DECLARATION,
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.diagnostics[0]).toMatchObject({
        code: 'INVALID_CELL',
        row: 1,
        column: 'c_key',
        path: '$.rows[0].key[0]',
        detail: expect.stringContaining('unpaired surrogate'),
      });
    }

    const pair = '\uD83D\uDE00';
    const admitted = compileDataset({
      format: 'csv',
      text: `rowId,c_key,c_out\nr,"${pair}","${pair}"\n`,
      declaration: DECLARATION,
    });
    expect(admitted.ok).toBe(true);
  });

  it('states the spelling that already refuses it, in diagnostic form', () => {
    const lone = String.fromCharCode(0xd800);
    const json = compileDataset({
      format: 'json',
      text: `{"tableId":"t_boundary","tableVersion":1,"binding":"behavior","kind":"lookup","hitPolicy":"UNIQUE","columns":[{"columnId":"c_key","primitive":"string","role":"key"},{"columnId":"c_out","primitive":"string","role":"output"}],"rows":[{"rowId":"r","key":["k"],"output":{"c_out":"${lone}"}}]}`,
    });
    expect(json.ok).toBe(false);
    if (json.ok) return;
    expect(json.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');
  });
});

describe('an ingestion refusal names the member it stopped at', () => {
  it('renders a member whose name contains a dot as one step, not two', () => {
    // A message key may contain a dot, so `messages["option.a"]` is the only spelling of that
    // location that cannot be read as `messages.option.a`. Every later stage renders it that way
    // (`catalogueLocation` quotes the member); the ingestion refusal is the stage that does not.
    const text =
      '{"schemaId":"p","schemaVersion":1,"exprVersion":1,"fields":[{"fieldId":"f_a","primitive":"string","control":"text","labelKey":"option.a"}],"messages":{"option.a":{"en":1.5}}}';
    const result = compile(text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const path = result.diagnostics[0]?.path ?? '';
    expect(path).toBe('$.messages["option.a"].en');
    // One step, so the path says which member it is about and nothing else.
    expect(parseDocumentPath(path)).toEqual({
      ok: true,
      segments: ['messages', 'option.a', 'en'],
    });
  });

  it('quotes non-identifier keys identically across JSON and YAML ingestion doors', () => {
    const cases: readonly {
      readonly key: string;
      readonly jsonKey: string;
      readonly yamlKey: string;
    }[] = [
      { key: 'option.a', jsonKey: '"option.a"', yamlKey: 'option.a' },
      { key: '0', jsonKey: '"0"', yamlKey: '"0"' },
      { key: 'a"b', jsonKey: '"a\\"b"', yamlKey: "'a\"b'" },
    ];
    for (const entry of cases) {
      const json = compile(
        `{"schemaId":"p","schemaVersion":1,"exprVersion":1,"fields":[],"messages":{${entry.jsonKey}:{"en":1.5}}}`,
      );
      const yaml = compileYaml(
        `schemaId: p\nschemaVersion: 1\nexprVersion: 1\nfields: []\nmessages:\n  ${entry.yamlKey}:\n    en: 1.5\n`,
      );
      expect(json.ok).toBe(false);
      expect(yaml.ok).toBe(false);
      if (json.ok || yaml.ok) continue;
      const jsonPath = json.diagnostics[0]?.path ?? '';
      const yamlPath = yaml.diagnostics[0]?.path ?? '';
      expect(yamlPath).toBe(jsonPath);
      expect(parseDocumentPath(jsonPath)).toEqual({
        ok: true,
        segments: ['messages', entry.key, 'en'],
      });
    }
  });

  it('spells one location the way the stage after ingestion spells it', () => {
    // The same document with the number repaired, and one member the metaschema refuses inside
    // the same dotted entry: two stages must not name one location two ways.
    const repaired =
      '{"schemaId":"p","schemaVersion":1,"exprVersion":1,"fields":[{"fieldId":"f_a","primitive":"string","control":"text","labelKey":"option.a"}],"messages":{"option.a":{"en":"ok","zz":[1]}}}';
    const result = compile(repaired);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.path).toBe('$.messages["option.a"].zz');
  });
});
