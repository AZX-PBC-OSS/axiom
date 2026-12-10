import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted, fieldKey, tryExportSubmission } from '@azx-pbc/axiom-runtime';
import type { CompiledRule, CompiledSchema, EvaluationInput } from '@azx-pbc/axiom-runtime';
import { keyedRow, mask, NATURAL_FIELDS, naturalRows, schema } from './row-identity-fixtures.js';

/**
 * The export-aligned row identity a submission states.
 *
 * `SubmissionExportResult.rowIdentity` answers which rows the body carries and how each is named,
 * so it is derived from the projection that produced the body rather than from the payload: a key
 * the policy forbids supplies no identity, and a natural key a computed writer owns is stated only
 * as the exported value carries it.
 */

describe('the export-aligned row identity never states a key policy forbids', () => {
  const COLUMN_ROWS = [
    { f_key: 'MARKER-column-key-a', f_cell: 'one' },
    { f_key: 'MARKER-column-key-b', f_cell: 'two' },
  ];
  const NATURAL = schema(NATURAL_FIELDS);

  it.each<{
    readonly label: string;
    readonly compiled: CompiledSchema;
    readonly input: EvaluationInput;
    readonly values: Readonly<Record<string, unknown>>;
  }>([
    {
      label: 'a masked key member',
      compiled: NATURAL,
      input: { values: { f_rows: COLUMN_ROWS }, overlay: mask('f_key') },
      values: { f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
    },
    {
      label: 'an access-hidden key member',
      compiled: NATURAL,
      input: {
        values: { f_rows: COLUMN_ROWS },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_key', access: 'hidden' }],
        },
      },
      values: { f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
    },
    {
      label: 'a redacted key member',
      compiled: NATURAL,
      input: { values: { f_rows: COLUMN_ROWS }, redacted: [{ fieldId: 'f_key' }] },
      values: { f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
    },
    {
      label: 'a key member its document excludes when hidden',
      compiled: {
        ...NATURAL,
        onHide: 'exclude',
        fields: [
          ...NATURAL_FIELDS,
          { fieldId: 'f_show', primitive: 'boolean', control: 'checkbox' },
        ],
        rules: [
          {
            ruleId: 'r_show_key',
            kind: 'visible',
            scope: 'field',
            fieldId: 'f_key',
            evaluateOn: 'client',
            expr: { kind: 'path', path: 'f_show' },
          },
        ],
      },
      input: { values: { f_show: false, f_rows: COLUMN_ROWS } },
      values: { f_show: false, f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
    },
  ])('states every exported row withheld for $label', ({ compiled, input, values }) => {
    const result = tryExportSubmission(compiled, input);
    // The policy is the column's, so every exported row answers the same way: whether the payload
    // carried a key for that row cannot be read off the map.
    expect(result).toEqual({
      ok: true,
      values,
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }, { kind: 'withheld' }) },
      withheld: ['f_key'],
    });
    const serialized = canonicalizeRestricted(result);
    for (const row of COLUMN_ROWS) expect(serialized).not.toContain(row.f_key);
  });

  it('answers the whole column the same way whether the payload carries its keys or not', () => {
    const carried = tryExportSubmission(NATURAL, {
      values: { f_rows: COLUMN_ROWS },
      overlay: mask('f_key'),
    });
    // The same rows with the host already having stripped the key member.
    const stripped = tryExportSubmission(NATURAL, {
      values: { f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
      overlay: mask('f_key'),
    });
    expect(carried.ok).toBe(true);
    expect(stripped.ok).toBe(true);
    if (!carried.ok || !stripped.ok) return;
    // The map cannot tell which rows the host stripped, because every exported row states the
    // column's one answer. `withheld` still differs: the payload that carried the value is the one
    // whose value the export left out.
    expect(stripped.rowIdentity).toEqual(carried.rowIdentity);
    expect(carried.rowIdentity).toEqual({
      f_rows: naturalRows({ kind: 'withheld' }, { kind: 'withheld' }),
    });
    expect(carried.withheld).toEqual(['f_key']);
    expect(stripped.withheld).toEqual([]);
  });

  it.each<{
    readonly label: string;
    readonly compiled: CompiledSchema;
    readonly input: EvaluationInput;
    readonly values: Readonly<Record<string, unknown>>;
  }>([
    {
      label: 'masked key column',
      compiled: NATURAL,
      input: { values: { f_rows: [{ f_cell: 'one' }] }, overlay: mask('f_key') },
      values: {},
    },
    {
      label: 'write_only key column',
      compiled: NATURAL,
      input: {
        values: { f_rows: [{ f_cell: 'one' }] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_key', access: 'write_only' }],
        },
      },
      values: {},
    },
    {
      label: 'hidden key column',
      compiled: NATURAL,
      input: {
        values: { f_rows: [{ f_cell: 'one' }] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_key', access: 'hidden' }],
        },
      },
      values: {},
    },
    {
      label: 'hidden key column with onHide exclude',
      compiled: {
        ...NATURAL,
        onHide: 'exclude',
        fields: [
          ...NATURAL_FIELDS,
          { fieldId: 'f_show', primitive: 'boolean', control: 'checkbox' },
        ],
        rules: [
          {
            ruleId: 'r_show_key',
            kind: 'visible',
            scope: 'field',
            fieldId: 'f_key',
            evaluateOn: 'client',
            expr: { kind: 'path', path: 'f_show' },
          },
        ],
      },
      input: {
        values: { f_show: false, f_rows: [{ f_cell: 'one' }] },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      values: { f_show: false },
    },
  ])(
    'withholds a host-stripped natural-key array under writableOnly for $label',
    ({ compiled, input, values }) => {
      const result = tryExportSubmission(compiled, input, {}, { writableOnly: true });
      expect(result).toEqual({
        ok: true,
        values,
        rowManifest: {},
        rowIdentity: {},
        withheld: ['f_rows'],
      });
    },
  );

  it('withholds the one row whose own key member policy withholds', () => {
    const result = tryExportSubmission(NATURAL, {
      values: {
        f_rows: [
          { f_key: 'k1', f_cell: 'one' },
          { f_key: 'k2', f_cell: 'two' },
        ],
      },
      redacted: [{ fieldId: 'f_key', rowKey: 'k1' }],
    });
    // The addressed row is withheld rather than restated, and its sibling still states its key.
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_cell: 'one' }, { f_key: 'k2', f_cell: 'two' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }, keyedRow('k2')) },
      withheld: ['f_key'],
    });
  });

  it.each<{
    readonly label: string;
    readonly input: EvaluationInput;
    readonly writableOnly?: boolean;
  }>([
    { label: 'absent from the payload', input: { values: {} } },
    { label: 'cleared to null', input: { values: { f_rows: null } } },
    {
      label: 'withheld by its own access',
      input: {
        values: { f_rows: [{ f_key: 'k1' }] },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_rows', access: 'masked' }],
        },
      },
    },
    {
      // A writable body is the body admission reconciles by row key, so a list one row cannot name
      // is withheld whole rather than exported as a replacement that names no held row.
      label: 'withheld because a writable row cannot state its key',
      input: {
        values: { f_rows: [{ f_key: 'k1', f_cell: 'one' }] },
        redacted: [{ fieldId: 'f_key' }],
      },
      writableOnly: true,
    },
  ])(
    'states no identity for an array the export does not carry: $label',
    ({ input, writableOnly }) => {
      const result = tryExportSubmission(
        NATURAL,
        input,
        {},
        writableOnly === undefined ? {} : { writableOnly },
      );
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.rowIdentity).toEqual({});
    },
  );
});

describe('a natural key a writer owns is stated only as the export carries it', () => {
  // The compiler refuses an artifact whose natural key member is computed, so these cases pin the
  // projection's answer for a hand-assembled artifact instead of a document a host can author.
  const COMPUTED_KEY: CompiledRule = {
    ruleId: 'r_derive_key',
    kind: 'compute',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_key',
    evaluateOn: 'client',
    expr: { kind: 'path', path: '$it.f_cell' },
  };
  const FIELD_COMPUTED_KEY: CompiledRule = {
    ruleId: 'r_derive_key_column',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_key',
    evaluateOn: 'client',
    expr: { kind: 'literal', domain: 'string', value: 'shared' },
  };

  it('names each row by the key the projected value carries, not the one it was addressed by', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS, [COMPUTED_KEY]), {
      values: {
        f_rows: [
          { f_key: 'in-1', f_cell: 'out-1' },
          { f_key: 'in-2', f_cell: 'out-2' },
        ],
      },
    });
    expect(result).toEqual({
      ok: true,
      values: {
        f_rows: [
          { f_key: 'out-1', f_cell: 'out-1' },
          { f_key: 'out-2', f_cell: 'out-2' },
        ],
      },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('out-1'), keyedRow('out-2')) },
      withheld: [],
    });
  });

  it('withholds a computed key its own row policy cannot state', () => {
    const result = tryExportSubmission(
      schema(NATURAL_FIELDS, [
        {
          ...COMPUTED_KEY,
          expr: { kind: 'literal', domain: 'string', value: 'out-1' },
        },
      ]),
      {
        values: { f_rows: [{ f_key: 'in-1', f_cell: 'public' }] },
        redacted: [{ fieldId: 'f_key', rowKey: 'out-1' }],
      },
    );
    // The payload addressed one row and the writer produced a key the host redacted at another.
    // Neither the exported row nor its identity may state the key the writer produced.
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_cell: 'public' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }) },
      withheld: ['f_key'],
    });
    expect(canonicalizeRestricted(result)).not.toContain('out-1');
  });

  it('withholds a row whose sole key writer resolved no value', () => {
    const result = tryExportSubmission(
      schema(NATURAL_FIELDS, [
        {
          ...COMPUTED_KEY,
          ruleId: 'r_undecided_key',
          expr: { kind: 'path', path: '$ctx.missing' },
        },
      ]),
      { values: { f_rows: [{ f_key: 'k1', f_cell: 'one' }] } },
    );
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_cell: 'one' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }) },
      withheld: ['f_key'],
    });
  });

  it('collapses rows a decided field writer gives the same computed key', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS, [FIELD_COMPUTED_KEY]), {
      values: {
        f_rows: [
          { f_key: 'in-1', f_cell: 'one' },
          { f_key: 'in-2', f_cell: 'two' },
        ],
      },
    });
    expect(result).toEqual({
      ok: true,
      values: {
        f_rows: [
          { f_key: 'shared', f_cell: 'one' },
          { f_key: 'shared', f_cell: 'two' },
        ],
      },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'unresolved' }, { kind: 'unresolved' }) },
      withheld: [],
    });
  });

  it('withholds the whole column when its sole field writer is undecided', () => {
    const result = tryExportSubmission(
      schema(NATURAL_FIELDS, [{ ...FIELD_COMPUTED_KEY, evaluateOn: 'server' }]),
      { values: { f_rows: [{ f_key: 'in-1', f_cell: 'one' }, { f_cell: 'two' }] } },
    );
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_cell: 'one' }, { f_cell: 'two' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }, { kind: 'withheld' }) },
      withheld: ['f_key'],
    });
  });

  it('does not count a dropped row against a visible computed key', () => {
    const result = tryExportSubmission(
      schema(NATURAL_FIELDS, [FIELD_COMPUTED_KEY]),
      {
        values: {
          f_rows: [
            { f_key: 'in-drop', f_cell: 'shared' },
            { f_key: 'in-visible', f_cell: 'shared' },
          ],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [
            {
              kind: 'exact',
              match: fieldKey({ fieldId: 'f_rows', rowKey: 'in-drop' }),
              access: 'read_only',
            },
          ],
        },
      },
      {},
      { writableOnly: true },
    );
    // The row the body drops names no exported row, so the one key it shared stays addressable.
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_key: 'shared', f_cell: 'shared' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows(keyedRow('shared')) },
      withheld: [],
    });
  });

  it('does not count a key-withheld row against a visible computed key', () => {
    const result = tryExportSubmission(schema(NATURAL_FIELDS, [FIELD_COMPUTED_KEY]), {
      values: {
        f_rows: [
          { f_key: 'in-1', f_cell: 'shared' },
          { f_key: 'in-2', f_cell: 'shared' },
        ],
      },
      redacted: [{ fieldId: 'f_key', rowKey: 'in-1' }],
    });
    // The withheld row states `withheld` rather than its key, so the key it shares with the visible
    // row never counts twice.
    expect(result).toEqual({
      ok: true,
      values: { f_rows: [{ f_cell: 'shared' }, { f_key: 'shared', f_cell: 'shared' }] },
      rowManifest: {},
      rowIdentity: { f_rows: naturalRows({ kind: 'withheld' }, keyedRow('shared')) },
      withheld: ['f_key'],
    });
  });
});
