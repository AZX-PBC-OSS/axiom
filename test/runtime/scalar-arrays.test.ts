import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { AxiomError, evaluate, exportSubmission, toWireValue } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * A scalar or attachment array declares `items` instead of `fields`: one primitive for every
 * element, so `media_ref[]` needs no wrapper record and `decimal[]` can be summed. Identity
 * follows the domain — an array with `options` or an `optionSource` is identified by its item
 * value, and one without a domain is identified by a host-assigned id.
 */

const photo: WireValue = {
  id: 'media_1',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  byteSize: 1024,
  tags: ['before'],
  status: 'STORED',
};

function document(rules: readonly Record<string, unknown>[]): Record<string, unknown> {
  return {
    schemaId: 'demo_scalar_arrays',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_photos',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'media_ref' },
        rowKey: { mode: 'assigned' },
      },
      {
        fieldId: 'f_scores',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'decimal' },
        rowKey: { mode: 'assigned' },
      },
      {
        fieldId: 'f_visit_dates',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'date' },
        rowKey: { mode: 'assigned' },
      },
      {
        fieldId: 'f_levels',
        primitive: 'array',
        control: 'multiselect',
        items: { primitive: 'integer' },
        options: [
          { code: 1, labelKey: 'option.level.one' },
          { code: 2, labelKey: 'option.level.two' },
        ],
      },
      {
        // The second question of the ranking flow: its domain is the first field's values, so
        // it declares no `options` and no `rowKey` and is identified by its item value.
        fieldId: 'f_selected',
        primitive: 'array',
        control: 'rank',
        items: { primitive: 'integer' },
        optionSource: { kind: 'field', fieldId: 'f_levels' },
      },
      {
        fieldId: 'f_fees',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'money', currency: 'AUD', scale: 2 },
        rowKey: { mode: 'assigned' },
      },
      { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
      {
        fieldId: 'f_flags',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'boolean' },
        rowKey: { mode: 'assigned' },
      },
      {
        fieldId: 'f_events',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'instant' },
        rowKey: { mode: 'assigned' },
      },
      {
        fieldId: 'f_shift_times',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'time' },
        rowKey: { mode: 'assigned' },
      },
      {
        fieldId: 'f_times',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'time' },
        rowKey: { mode: 'assigned' },
      },
    ],
    messages: {
      'option.level.one': { en: 'Level one' },
      'option.level.two': { en: 'Level two' },
      // A writer states no message, so only the rules that carry one add an entry.
      ...Object.fromEntries(
        rules.flatMap((rule): [string, { en: string }][] =>
          typeof rule['messageKey'] === 'string'
            ? [[rule['messageKey'], { en: 'The record is not acceptable.' }]]
            : [],
        ),
      ),
    },
    rules,
  };
}

function compileDocument(schema: Record<string, unknown>): CompiledSchema {
  const result = compile(JSON.stringify(schema));
  if (!result.ok) {
    throw new Error(
      `the fixture document did not compile: ${result.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('; ')}`,
    );
  }
  return result.schema;
}

function refusal(schema: Record<string, unknown>): readonly string[] {
  const result = compile(JSON.stringify(schema));
  return result.ok ? [] : result.diagnostics.map((entry) => `${entry.code} ${entry.path}`);
}

/** A document declaring one record-scope `validate` rule, for a refused-expression case. */
function ruleDocument(expr: string): Record<string, unknown> {
  return document([
    {
      ruleId: 'r_type_check',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.scores',
      expr,
    },
  ]);
}

describe('a scalar and attachment array', () => {
  const schema = compileDocument(
    document([
      {
        ruleId: 'r_scores_positive',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_scores',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.scores',
        expr: 'len(f_scores) > 0 and sum(f_scores) > 0',
      },
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'sum(f_scores)',
      },
      {
        ruleId: 'r_flags',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_flags',
        evaluateOn: 'client',
        expr: 'map(d in f_visit_dates: d != date "2026-11-21")',
      },
      {
        ruleId: 'r_events',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_events',
        evaluateOn: 'client',
        expr: 'map(s in [instant "2026-11-20T00:00:00.000Z", instant "2026-11-21T00:00:00.000Z"]: s)',
      },
      {
        ruleId: 'r_times',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_times',
        evaluateOn: 'client',
        expr: 'map(t in f_shift_times: add_minutes(t, 30))',
      },
      {
        ruleId: 'r_flag_folds',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.scores',
        expr: 'all(f_flags) == false and any(f_flags) and mode(f_flags) == true and len(distinct(f_flags)) == 2',
      },
      {
        ruleId: 'r_instant_order',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.scores',
        expr: 'min(f_events) == instant "2026-11-20T00:00:00.000Z" and max(f_events) == instant "2026-11-21T00:00:00.000Z" and len(sort(f_events)) == 2 and len(distinct(f_events)) == 2',
      },
      {
        ruleId: 'r_time_order',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.scores',
        expr: 'len(sort(f_times)) == 2 and len(distinct(f_times)) == 2 and min(f_times) < max(f_times)',
      },
    ]),
  );

  const record: EvaluationInput = {
    values: {
      f_photos: [photo],
      f_scores: ['1.5', '2'],
      f_visit_dates: ['2026-11-20', '2026-11-21', '2026-11-22'],
      f_levels: [1, 2],
      f_shift_times: ['09:00', '10:00'],
    },
  };

  it('evaluates list built-ins over the declared item domain', () => {
    const report = evaluate(schema, record, {});
    expect(report.diagnostics).toEqual([]);
    expect(report.rules.find((rule) => rule.ruleId === 'r_scores_positive')?.status).toBe('PASS');
    // `sum` over a `decimal[]` is a decimal, not a string of digits.
    expect(report.rules.find((rule) => rule.ruleId === 'r_total')?.value).toBe('3.5');
    // A boolean list folds through `all`, `any`, `mode` and `distinct`; the computed list
    // repeats a value, which an assigned row key admits.
    expect(report.rules.find((rule) => rule.ruleId === 'r_flags')?.value).toEqual([
      true,
      false,
      true,
    ]);
    expect(report.rules.find((rule) => rule.ruleId === 'r_flag_folds')?.status).toBe('PASS');
    // Time and instant lists order through `sort`, `min`, `max` and `distinct` too.
    expect(report.rules.find((rule) => rule.ruleId === 'r_times')?.value).toEqual([
      '09:30',
      '10:30',
    ]);
    expect(report.rules.find((rule) => rule.ruleId === 'r_instant_order')?.status).toBe('PASS');
    expect(report.rules.find((rule) => rule.ruleId === 'r_time_order')?.status).toBe('PASS');
  });

  it('projects every element through its item primitive', () => {
    const projected = exportSubmission(schema, record);
    expect(projected['f_photos']).toEqual([photo]);
    expect(projected['f_levels']).toEqual([1, 2]);
    expect(projected['f_scores']).toEqual(['1.5', '2']);
    expect(projected['f_flags']).toEqual([true, false, true]);
    expect(projected['f_events']).toEqual(['2026-11-20T00:00:00.000Z', '2026-11-21T00:00:00.000Z']);
    expect(projected['f_times']).toEqual(['09:30', '10:30']);
  });

  it('declares the same item domain on a context root', () => {
    const withRoot: Record<string, unknown> = {
      ...document([]),
      context: {
        roots: [{ path: 'context.labels', primitive: 'array', items: { primitive: 'string' } }],
      },
      rules: [
        {
          ruleId: 'r_labels',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.labels',
          expr: 'len(context.labels) > 0',
        },
      ],
      messages: {
        'validate.labels': { en: 'At least one label is required.' },
        'option.level.one': { en: 'Level one' },
        'option.level.two': { en: 'Level two' },
      },
    };
    const schema = compileDocument(withRoot);
    const report = evaluate(schema, { values: {}, context: { labels: ['a', 'b'] } }, {});
    expect(report.diagnostics).toEqual([]);
    expect(report.rules.find((rule) => rule.ruleId === 'r_labels')?.status).toBe('PASS');

    // The root's item domain is enforced where the value is read, exactly as a field's is.
    const refused = evaluate(schema, { values: {}, context: { labels: ['a', 2] } }, {});
    expect(refused.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
  });

  it.each<['boolean' | 'instant' | 'time', WireValue, unknown]>([
    ['boolean', true, 1],
    ['instant', '2026-11-20T00:00:00.000Z', 'not an instant'],
    ['time', '09:30', '24:00'],
  ])('declares the `%s` item domain on a context root', (primitive, valid, invalid) => {
    const withRoot: Record<string, unknown> = {
      ...document([]),
      context: {
        roots: [{ path: 'context.items', primitive: 'array', items: { primitive } }],
      },
      rules: [
        {
          ruleId: 'r_root',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.root',
          expr: 'len(context.items) > 0',
        },
      ],
      messages: {
        'validate.root': { en: 'At least one item is required.' },
        'option.level.one': { en: 'Level one' },
        'option.level.two': { en: 'Level two' },
      },
    };
    const schema = compileDocument(withRoot);
    expect(evaluate(schema, { values: {}, context: { items: [valid] } }, {}).diagnostics).toEqual(
      [],
    );
    const refused = evaluate(schema, { values: {}, context: { items: [valid, invalid] } }, {});
    expect(refused.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
  });

  it.each(['sort(f_flags) == []', 'min(f_flags) == null', 'max(f_flags) == null'])(
    'refuses `%s` on a boolean list',
    (expr) => {
      const result = compile(JSON.stringify(ruleDocument(expr)));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.diagnostics.map((entry) => entry.code)).toContain('TYPE_MISMATCH');
    },
  );

  it('refuses `mode` on a time list and names the declared domain', () => {
    const result = compile(JSON.stringify(ruleDocument('mode(f_times) == null')));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const [diagnostic] = result.diagnostics;
    expect(diagnostic?.code).toBe('TYPE_MISMATCH');
    expect(diagnostic?.detail).toContain('got time');
  });

  it.each([
    ['f_scores', [1.5]],
    ['f_flags', [1]],
    ['f_events', ['not an instant']],
    ['f_times', ['24:00']],
  ])('refuses an element outside the %s item domain', (fieldId, value) => {
    // A document without a compute rule reads the supplied value through the declaration
    // rather than replacing it, so the wire reader is what refuses this element.
    const checked = compileDocument(
      document([
        {
          ruleId: 'r_type_check',
          kind: 'validate',
          scope: 'field',
          fieldId,
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.scores',
          expr: `len(${fieldId}) > 0`,
        },
      ]),
    );
    const report = evaluate(checked, { values: { [fieldId]: value } }, {});
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
  });

  it.each<[string, 'boolean' | 'instant' | 'time', readonly WireValue[]]>([
    ['f_flags', 'boolean', [true, true, false]],
    ['f_events', 'instant', ['2026-11-20T00:00:00.000Z', '2026-11-20T00:00:00.000Z']],
    ['f_times', 'time', ['09:00', '09:00']],
  ])('admits an assigned row key repeat on %s', (fieldId, primitive, value) => {
    // These arrays are identified by a host-assigned key, so two equal elements are two rows.
    expect(() =>
      toWireValue(value, fieldId, { primitive: 'array', items: { primitive } }),
    ).not.toThrow();
  });

  it.each<'boolean' | 'instant' | 'time'>(['boolean', 'instant', 'time'])(
    'admits the cleared null as an element of a `%s` array',
    (primitive) => {
      expect(() =>
        toWireValue([null], 'items', { primitive: 'array', items: { primitive } }),
      ).not.toThrow();
    },
  );

  it('refuses an element outside the item domain at the wire boundary', () => {
    expect(() =>
      toWireValue(['1', 2], 'f_scores', { primitive: 'array', items: { primitive: 'decimal' } }),
    ).toThrow(/decimal value must be text/);
    expect(() =>
      toWireValue([null], 'f_scores', { primitive: 'array', items: { primitive: 'decimal' } }),
    ).not.toThrow();
  });

  it('validates a media_ref element as the closed shape it is', () => {
    expect(() =>
      toWireValue([{ ...(photo as Record<string, unknown>), sha256: 'not-hex' }], 'f_photos', {
        primitive: 'array',
        items: { primitive: 'media_ref' },
      }),
    ).toThrow(AxiomError);
  });

  it('requires an attachment array without a domain to carry an assigned row key', () => {
    const withoutKey = document([]);
    const fields = withoutKey['fields'] as Record<string, unknown>[];
    delete fields[0]?.['rowKey'];
    expect(refusal(withoutKey)).toContainEqual(
      expect.stringContaining('SCHEMA_INVALID $.fields[0]'),
    );
  });

  it('refuses a repeated value in an array identified by its values', () => {
    // The item value is the row's identity, so one value twice would name two rows with one
    // identity. `7` and `"7"` are two values, so only a true repeat is refused.
    expect(() =>
      toWireValue([1, 1], 'f_levels', {
        primitive: 'array',
        items: { primitive: 'integer' },
        valueIdentity: true,
      }),
    ).toThrow(/each value at most once/);
    expect(() =>
      toWireValue([1, 2], 'f_levels', {
        primitive: 'array',
        items: { primitive: 'integer' },
        valueIdentity: true,
      }),
    ).not.toThrow();
    // A host-assigned array derives no identity from a value, so repeats are two rows.
    expect(() =>
      toWireValue(['1.5', '1.5'], 'f_scores', {
        primitive: 'array',
        items: { primitive: 'decimal' },
      }),
    ).not.toThrow();

    // The projection reads every supplied field, so the duplicated identity is refused where
    // the value would otherwise leave the engine.
    expect(() =>
      exportSubmission(schema, { values: { ...record.values, f_levels: [1, 1] } }),
    ).toThrow(AxiomError);
  });

  it('refuses a repeated value in an array whose domain comes from a field', () => {
    // `f_selected` takes its options from another field, so it declares neither `options` nor
    // `rowKey`: its identity is the item value exactly as an option-bounded array's is. The
    // ranking flow's real payload is this list, so a repeated cheese names two rows with one
    // identity and is refused where the value would leave the engine.
    expect(() =>
      exportSubmission(schema, { values: { ...record.values, f_selected: [1, 1] } }),
    ).toThrow(/value at most once/);
    expect(
      exportSubmission(schema, { values: { ...record.values, f_selected: [2, 1] } })['f_selected'],
    ).toEqual([2, 1]);
  });

  it('projects a money item through its own closed shape', () => {
    const fee = { minor: '1000', currency: 'AUD', scale: 2 };
    const projected = exportSubmission(schema, {
      values: { ...record.values, f_fees: [fee] },
    });
    expect(projected['f_fees']).toEqual([fee]);
    // An item outside the money members is refused as the shape it is, not as an opaque object.
    expect(() =>
      exportSubmission(schema, {
        values: { ...record.values, f_fees: [{ minor: '1000', currency: 'AUD' }] },
      }),
    ).toThrow(AxiomError);
  });

  it('supports a host option domain over structural item values', () => {
    const hosted = document([]);
    const fields = hosted['fields'] as Record<string, unknown>[];
    const fees = fields[5];
    if (fees === undefined) throw new Error('the fixture lost its money array');
    delete fees['rowKey'];
    fees['optionSource'] = { kind: 'host', sourceId: 's_fees' };
    const hostedSchema = compileDocument(hosted);
    const fee = { minor: '1000', currency: 'AUD', scale: 2 };
    expect(exportSubmission(hostedSchema, { values: { f_fees: [fee] } })['f_fees']).toEqual([fee]);
    expect(() => exportSubmission(hostedSchema, { values: { f_fees: [fee, fee] } })).toThrow(
      /value at most once/,
    );
  });

  it('refuses an item domain on a non-array context root', () => {
    const invalid = {
      ...document([]),
      context: {
        roots: [{ path: 'context.label', primitive: 'string', items: { primitive: 'string' } }],
      },
    };
    expect(refusal(invalid)).toContainEqual(
      expect.stringContaining('SCHEMA_INVALID $.context.roots[0]'),
    );
  });

  it('refuses both item shapes on one array', () => {
    const both = document([]);
    const fields = both['fields'] as Record<string, unknown>[];
    const levels = fields[3];
    if (levels === undefined) throw new Error('the fixture lost its option-bounded array');
    levels['fields'] = [{ fieldId: 'f_level', primitive: 'integer', control: 'integer' }];
    expect(refusal(both)).toContainEqual(expect.stringContaining('SCHEMA_INVALID $.fields[3]'));
  });

  it('refuses a row key on an array whose domain is its values', () => {
    const keyed = document([]);
    const fields = keyed['fields'] as Record<string, unknown>[];
    const levels = fields[3];
    if (levels === undefined) throw new Error('the fixture lost its option-bounded array');
    levels['rowKey'] = { mode: 'assigned' };
    expect(refusal(keyed)).toContainEqual(expect.stringContaining('SCHEMA_INVALID $.fields[3]'));
  });

  it('refuses a natural row key on a scalar array', () => {
    const natural = document([]);
    const fields = natural['fields'] as Record<string, unknown>[];
    const scores = fields[1];
    if (scores === undefined) throw new Error('the fixture lost its attachment array');
    scores['rowKey'] = { mode: 'natural', fieldId: 'f_score' };
    expect(refusal(natural)).toContainEqual(expect.stringContaining('SCHEMA_INVALID $.fields[1]'));
  });

  it('reports an item-scoped rule on a value-identified array once per row', () => {
    // A scalar array with a declared option domain is identified by its item value
    // (`MODEL-4.1.1`), so a per-row result names the row by that value and no position
    // (`RULES-1.1.10`, `IDENT-4.1.3`). A host-assigned array is admitted on the same grounds.
    const schema = compileDocument(
      document([
        {
          ruleId: 'r_row',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_levels',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.scores',
          expr: '$it != 2',
        },
      ]),
    );
    const report = evaluate(schema, { values: { f_levels: [1, 2] } }, {});
    expect(report.diagnostics).toEqual([]);
    expect(report.rules.map((rule) => [rule.status, rule.rowKey])).toEqual([
      ['PASS', 1],
      ['FAIL', 2],
    ]);
  });

  it.each(['boolean', 'instant', 'time'] as const)(
    'refuses an option source on a %s array',
    (primitive) => {
      const sourced: Record<string, unknown> = {
        ...document([]),
        fields: [
          {
            fieldId: 'f_items',
            primitive: 'array',
            control: 'tags',
            items: { primitive },
            optionSource: { kind: 'host', sourceId: 's_items' },
          },
        ],
        rules: [],
      };
      expect(refusal(sourced)).toContainEqual(
        expect.stringContaining('SCHEMA_INVALID $.fields[0]'),
      );
    },
  );

  it('refuses options on an item domain that has no codes', () => {
    const priced = document([]);
    const fields = priced['fields'] as Record<string, unknown>[];
    const photos = fields[0];
    if (photos === undefined) throw new Error('the fixture lost its attachment array');
    photos['options'] = [{ code: 'A', labelKey: 'option.a' }];
    expect(refusal(priced)).toContainEqual(expect.stringContaining('SCHEMA_INVALID $.fields[0]'));

    // A boolean's `true`/`false` codes are scalar-only, so an array of booleans declares a row
    // key and admits no `options` at all.
    const flagged: Record<string, unknown> = {
      ...document([]),
      fields: [
        {
          fieldId: 'f_flags',
          primitive: 'array',
          control: 'tags',
          items: { primitive: 'boolean' },
          rowKey: { mode: 'assigned' },
          options: [{ code: 'true', labelKey: 'option.level.one' }],
        },
      ],
      rules: [],
    };
    expect(refusal(flagged)).toContainEqual(expect.stringContaining('SCHEMA_INVALID $.fields[0]'));
  });
});
