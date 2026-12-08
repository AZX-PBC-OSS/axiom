import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DATASET_DIAGNOSTIC_CODES,
  SCHEMA_DIAGNOSTIC_CODES,
  datasetDiagnosticRepair,
  schemaDiagnosticRepair,
} from '@azx-pbc/axiom-compiler';
import { diagnosticDoc } from '@azx-pbc/axiom-runtime';
import { reportDatasetDiagnostics, reportSchemaDiagnostics } from '../cli/render.js';
import { DATASET_DIAGNOSTIC_REPAIRS } from '../datasets/repair.js';
import { SCHEMA_DIAGNOSTIC_REPAIRS } from '../schema/repair.js';

/**
 * Every refusal the compiler can print names a repair an author can act on.
 *
 * The repair tables are keyed by the closed code unions and stay module-internal. Their readers
 * are the one-row functions `schemaDiagnosticRepair` and `datasetDiagnosticRepair`, and those are
 * the functions `axiom-cli` prints through. This gate asks the functions for every code the
 * package doors state, so a code without a row, a row that states a fact rather than an action,
 * or a pair of codes sharing one sentence fails here.
 */

/** The action a repair opens with. A row that opens with a noun states a fact, not a repair. */
const ACTION =
  /^(Add|Bind|Break|Change|Choose|Convert|Correct|Declare|Designate|Fix|Keep|Move|Pass|Rewrite|Spell|Split|Use|Write)\b/u;

afterEach(() => {
  vi.restoreAllMocks();
});

/** Captures the diagnostics stream while one report is written. */
function stderrOf(write: () => void): string {
  const lines: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  write();
  return lines.join('');
}

describe('the compiler repair tables', () => {
  it('states a row for every schema code and no code the union does not define, exactly once', () => {
    // The table is module-internal and the exported tuple is its reader's key list; comparing
    // the two keeps a tuple entry from drifting off the closed union in either direction.
    expect([...SCHEMA_DIAGNOSTIC_CODES].sort()).toEqual(
      Object.keys(SCHEMA_DIAGNOSTIC_REPAIRS).sort(),
    );
    expect(new Set(SCHEMA_DIAGNOSTIC_CODES).size).toBe(SCHEMA_DIAGNOSTIC_CODES.length);
  });

  it('states a row for every dataset code and no code the union does not define, exactly once', () => {
    expect([...DATASET_DIAGNOSTIC_CODES].sort()).toEqual(
      Object.keys(DATASET_DIAGNOSTIC_REPAIRS).sort(),
    );
    expect(new Set(DATASET_DIAGNOSTIC_CODES).size).toBe(DATASET_DIAGNOSTIC_CODES.length);
  });

  it('opens every schema repair with the action that removes it', () => {
    for (const code of SCHEMA_DIAGNOSTIC_CODES) {
      const row = schemaDiagnosticRepair(code);
      expect(row.repair, code).toMatch(ACTION);
      expect(row.repair.length, code).toBeGreaterThan(20);
    }
  });

  it('opens every dataset repair with the action that removes it', () => {
    for (const code of DATASET_DIAGNOSTIC_CODES) {
      const row = datasetDiagnosticRepair(code);
      expect(row.repair, code).toMatch(ACTION);
      expect(row.repair.length, code).toBeGreaterThan(15);
    }
  });

  it('carry the anchor phrase in the repair it names', () => {
    for (const code of SCHEMA_DIAGNOSTIC_CODES) {
      const row = schemaDiagnosticRepair(code);
      expect(row.repair.toLowerCase(), code).toContain(row.anchor.toLowerCase());
    }
    for (const code of DATASET_DIAGNOSTIC_CODES) {
      const row = datasetDiagnosticRepair(code);
      expect(row.repair.toLowerCase(), code).toContain(row.anchor.toLowerCase());
    }
  });

  it('keeps two codes from printing the same message', () => {
    const schema = SCHEMA_DIAGNOSTIC_CODES.map((code) => schemaDiagnosticRepair(code).repair);
    const dataset = DATASET_DIAGNOSTIC_CODES.map((code) => datasetDiagnosticRepair(code).repair);
    expect(new Set(schema).size).toBe(schema.length);
    expect(new Set(dataset).size).toBe(dataset.length);
  });

  it('answers by code for every row', () => {
    for (const code of SCHEMA_DIAGNOSTIC_CODES) {
      expect(schemaDiagnosticRepair(code).repair, code).not.toBe('');
    }
    for (const code of DATASET_DIAGNOSTIC_CODES) {
      expect(datasetDiagnosticRepair(code).repair, code).not.toBe('');
    }
  });

  it('states the same repair in the schema row and the runtime catalogue for one condition', () => {
    // `INVALID_CONSTANT_EXPRESSION` is refused by the compiler and documented by the runtime
    // catalogue, so the two sentences must be one sentence: both name integer-range overflow,
    // `ceil`/`floor` of a decimal literal leaving the range, division by a literal zero and
    // reversed `between` bounds. Comparing the whole repair, not phrases from it, fails when a
    // fix adds or drops a cause on either side.
    const schema = schemaDiagnosticRepair('INVALID_CONSTANT_EXPRESSION');
    const runtime = diagnosticDoc('INVALID_CONSTANT_EXPRESSION');
    expect(schema.repair.slice(0, 7)).toBe('Correct');
    expect(schema.repair).toBe(runtime.fix);
  });
});

describe('what a terminal prints', () => {
  it('adds the code repair when the detail only states the fact', () => {
    const output = stderrOf(() => {
      reportSchemaDiagnostics(
        'schema.json',
        '',
        [
          {
            code: 'SCHEMA_INVALID',
            path: '$.field',
            detail: 'unevaluatedProperties: Property name "field" is not evaluated',
          },
        ],
        'all',
      );
    });

    expect(output).toContain('schema.json: $.field: SCHEMA_INVALID:');
    expect(output).toMatch(/change the member the detail names/iu);
  });

  it('does not repeat a repair the detail already states', () => {
    const output = stderrOf(() => {
      reportSchemaDiagnostics(
        'schema.json',
        '',
        [
          {
            code: 'DUPLICATE_IDENTIFIER',
            path: '$.fields[1].fieldId',
            detail:
              'fieldId `f_note` is declared more than once; choose a `fieldId` no other declaration uses',
          },
        ],
        'all',
      );
    });

    expect(output.match(/choose an identifier/gu)).toBeNull();
    expect(output).toContain('choose a `fieldId` no other declaration uses');
  });

  it('adds the dataset repair when a row number is all the detail states', () => {
    const output = stderrOf(() => {
      reportDatasetDiagnostics('table.csv', [
        {
          code: 'DUPLICATE_KEY',
          row: 3,
          path: '$.rows[2].key',
          detail: 'key ["a"] is stated by two rows',
        },
      ]);
    });

    expect(output).toContain('table.csv: row 3: DUPLICATE_KEY:');
    expect(output).toContain('[$.rows[2].key]');
    expect(output).toMatch(/choose a key no other row of the table states/iu);
  });

  it.each([
    {
      name: '255-code-point joined path',
      path: `$.rows[0].output.${'a.'.repeat(119)}`,
      expectedPath: `$.rows[0].output.${'a.'.repeat(119)}`,
    },
    {
      name: '256-code-point ASCII joined path',
      path: `$.rows[0].output.${'a.'.repeat(119)}b`,
      expectedPath: `$.rows[0].output.${'a.'.repeat(119)}b`,
    },
    {
      name: '256-code-point joined path ending in an astral scalar',
      path: `$.rows[0].output.${'a.'.repeat(119)}\u{1F600}`,
      expectedPath: `$.rows[0].output.${'a.'.repeat(119)}\u{1F600}`,
    },
    {
      name: '257-code-point ASCII joined path',
      path: `$.rows[0].output.${'a.'.repeat(119)}bc`,
      expectedPath: `$.rows[0].output.${'a.'.repeat(119)}b...`,
    },
    {
      name: '257-code-point joined path with an astral scalar at code point 256',
      path: `$.rows[0].output.${'a.'.repeat(119)}\u{1F600}z`,
      expectedPath: `$.rows[0].output.${'a.'.repeat(119)}\u{1F600}...`,
    },
    {
      name: 'over-long segments interacting with the 256-code-point total cap',
      path: `${'a'.repeat(65)}.${'b'.repeat(65)}.${'c'.repeat(65)}.${'d'.repeat(65)}`,
      expectedPath: `${'a'.repeat(64)}....${'b'.repeat(64)}....${'c'.repeat(64)}....${'d'.repeat(52)}...`,
    },
    {
      name: 'segment truncation suffix crossing the 256-code-point cap',
      path: `${'a.'.repeat(95)}${'d'.repeat(65)}`,
      expectedPath: `${'a.'.repeat(95)}${'d'.repeat(64)}.....`,
    },
  ])(
    'bounds dataset diagnostic paths at the 256-code-point ceiling for $name',
    ({ path, expectedPath }) => {
      const output = stderrOf(() => {
        reportDatasetDiagnostics('table.json', [
          {
            code: 'DATASET_INVALID',
            path,
            detail: 'detail text',
          },
        ]);
      });

      expect(output).toContain(`[${expectedPath}]`);
    },
  );

  it.each([
    {
      name: '1,023-code-point ASCII detail',
      detail: 'a'.repeat(1023),
      expectedDetail: 'a'.repeat(1023),
      expectedSeparator: '; ',
    },
    {
      name: '1,024-code-point detail ending in an astral scalar',
      detail: `${'a'.repeat(1023)}\u{1F600}`,
      expectedDetail: `${'a'.repeat(1023)}\u{1F600}`,
      expectedSeparator: '; ',
    },
    {
      name: '1,025-code-point detail with an astral scalar at code point 1,024',
      detail: `${'a'.repeat(1023)}\u{1F600}z`,
      expectedDetail: `${'a'.repeat(1023)}\u{1F600}...`,
      expectedSeparator: ' ',
    },
  ])(
    'bounds schema diagnostic details at the 1,024-code-point ceiling for $name',
    ({ detail, expectedDetail, expectedSeparator }) => {
      const output = stderrOf(() => {
        reportSchemaDiagnostics(
          'schema.json',
          '',
          [
            {
              code: 'SCHEMA_INVALID',
              path: '$.fields[0].control',
              detail,
            },
          ],
          'all',
        );
      });

      expect(output).toContain(
        `SCHEMA_INVALID: ${expectedDetail}${expectedSeparator}Change the member`,
      );
    },
  );

  it('matches schema repair anchors against raw detail when the anchor sits past 1,024 code points', () => {
    const prefix = `${'d'.repeat(1023)}\u{1F600}`;
    const output = stderrOf(() => {
      reportSchemaDiagnostics(
        'schema.json',
        '',
        [
          {
            code: 'SCHEMA_INVALID',
            path: '$.fields[0].control',
            detail: `${prefix}; change the member to an admitted value`,
          },
        ],
        'all',
      );
    });

    expect(output).toBe(`schema.json: $.fields[0].control: SCHEMA_INVALID: ${prefix}...\n`);
  });

  it('bounds dataset diagnostic details at 1,024 code points while matching repair anchors on raw detail', () => {
    const prefix = `${'d'.repeat(1023)}\u{1F600}`;
    const output = stderrOf(() => {
      reportDatasetDiagnostics('table.json', [
        {
          code: 'DATASET_INVALID',
          path: '$.rows[0]',
          detail: `${prefix}; change the table declaration`,
        },
      ]);
    });

    expect(output).toBe(`table.json: table: DATASET_INVALID: ${prefix}... [$.rows[0]]\n`);
  });
});
