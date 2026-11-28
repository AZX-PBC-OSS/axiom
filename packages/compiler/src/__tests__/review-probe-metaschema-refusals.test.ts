import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';
import { checkSchema, closedShapeErrors, compile, compileExpr } from '@azx-pbc/axiom-compiler';

/**
 * Reviewer probe: three refusal-quality defects on the closed metaschema's edge.
 *
 * Each case is a document a real author (or the authoring model `spec/metaschema/authoring.llm.json`
 * is published for) can write, and each assertion states the sentence the author should read.
 *
 * 1. `step` and `unit` are admitted per primitive by an `allOf` clause whose `then` constrains
 *    the `primitive` member rather than the member the author wrote, so the refusal is reported
 *    at `$.fields[N].primitive` — a member that is correct — with the repair "change the
 *    primitive". The curated `step` sentence in `schema/fields.ts` is unreachable, because the
 *    closed-shape stage refuses the document and the field walker never runs.
 * 2. `propertyNames.step` is `oneOf[{type: "number", exclusiveMinimum: 0}, decimalString]` with
 *    no clause tying the spelling to the primitive, though its own description states "a safe
 *    integer on an `integer` field, canonical decimal text on a `decimal` field". The compiler
 *    enforces the description, so the published contract (and the LLM projection) admits
 *    `step` spellings the compiler refuses.
 * 3. `schema/member-wording.ts` has no row for `units` or `unit`, and its completeness suite
 *    walks only `$defs/field`, not `$defs/itemDeclaration`, so `closedShapeErrors` — the door the
 *    builder's document reader uses — renders the bare fallback for a mistake inside `items`.
 */

const repoRoot = path.resolve(import.meta.dirname, '../../../..');

function baseDocument(field: Record<string, unknown>): Record<string, unknown> {
  return {
    schemaId: 'probe_refusals',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_probe', ...field }],
    messages: { 'msg.ok': { en: 'ok' } },
    rules: [],
  };
}

function linesOf(document: Record<string, unknown>): readonly string[] {
  const compiled = checkSchema(JSON.stringify(document));
  if (compiled.ok) return [];
  return compiled.diagnostics.map((entry) => `${entry.path}: ${entry.detail}`);
}

describe('a member admitted per primitive is refused at the member the author wrote', () => {
  it('names `step` on a `string` field, not `primitive`', () => {
    const report = linesOf(baseDocument({ primitive: 'string', control: 'text', step: '2' }));
    expect(report).toEqual([expect.stringContaining('$.fields[0].step:')]);
    // The cure the compiler states for this mistake, so a regression cannot satisfy the
    // location assertion with the wrong sentence.
    expect(report.join('\n')).toContain('renders no number increment');
  });

  it('names `unit` on a `string` field once, not `primitive`', () => {
    const report = linesOf(baseDocument({ primitive: 'string', control: 'text', unit: 'hours' }));
    expect(report).toHaveLength(1);
    expect(report[0]).toContain('$.fields[0].unit:');
  });

  it('never names `primitive` as the wrong value when the primitive is one the contract admits', () => {
    for (const primitive of ['string', 'boolean', 'media_ref', 'timeslot', 'record']) {
      for (const member of ['step', 'unit']) {
        const document = baseDocument({
          primitive,
          ...(primitive === 'record'
            ? { fields: [{ fieldId: 'f_inner', primitive: 'string', control: 'text' }] }
            : { control: 'text' }),
          [member]: member === 'step' ? '2' : 'hours',
        });
        const misattributed = closedShapeErrors(document).filter(
          (entry) => entry.instancePath?.join('/') === 'fields/0/primitive',
        );
        expect(
          misattributed.map((entry) => entry.detail),
          `${primitive}/${member}`,
        ).toEqual([]);
      }
    }
  });
});

describe('the published contract states the `step` spelling it admits', () => {
  const published = JSON.parse(
    readFileSync(path.join(repoRoot, 'spec/metaschema/schema.v1.json'), 'utf8'),
  ) as Schema;
  const authored = JSON.parse(
    readFileSync(path.join(repoRoot, 'spec/metaschema/authoring.llm.json'), 'utf8'),
  ) as Schema;

  it.each([
    ['a numeric step on a decimal field', { primitive: 'decimal', control: 'decimal', step: 2 }],
    ['a string step on an integer field', { primitive: 'integer', control: 'integer', step: '2' }],
    ['a float step on an integer field', { primitive: 'integer', control: 'integer', step: 1.5 }],
    ['a zero step on a decimal field', { primitive: 'decimal', control: 'decimal', step: '0' }],
    [
      'a negative step on a decimal field',
      { primitive: 'decimal', control: 'decimal', step: '-0.5' },
    ],
  ])('agrees with the compiler about %s', (_label, field) => {
    const document = baseDocument(field as Record<string, unknown>);
    const admitted = new Validator(published, '2020-12', false).validate(document).valid;
    const admittedByProjection = new Validator(authored, '2020-12', false).validate(document).valid;
    const compiled = compile(JSON.stringify(document));
    // A host or an authoring model that gates on the published contract must reach the same
    // verdict the compiler does, or it validates bytes the compile then refuses.
    expect({ admitted, admittedByProjection, accepted: compiled.ok }).toEqual({
      admitted: false,
      admittedByProjection: false,
      accepted: false,
    });
  });
});

describe('a member refused inside `items` is named in the author vocabulary', () => {
  function rowDocument(items: Record<string, unknown>): Record<string, unknown> {
    return {
      schemaId: 'probe_item_rows',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          control: 'tags',
          optionSource: { kind: 'host', sourceId: 's_rows' },
          items,
        },
      ],
      messages: { 'msg.ok': { en: 'ok' } },
      rules: [],
    };
  }

  it.each([['units'], ['unit']] as const)(
    'states the purpose and the admitted alternative of `%s` on a string item',
    (member) => {
      const document = rowDocument({
        primitive: 'string',
        [member]: member === 'units' ? ['kg'] : 'hours',
      });
      const closed = closedShapeErrors(document).map((entry) => entry.detail);
      expect(closed).toHaveLength(1);
      // The fallback sentence names no purpose and no admitted alternative; the compile's own
      // rendering of the same refusal does, so the two doors disagree about one mistake.
      expect(closed[0]).toContain(' — ');
    },
  );
});

describe('a curated refusal reads as a sentence', () => {
  // `articleForPrimitive` exists in `schema/declarations.ts` and one refusal uses it; six
  // others interpolate the primitive behind a bare `a`, which spells `a integer`, `a array`
  // and `a instant`. A vowel-initial primitive is the cheapest way to see it.
  it.each([
    [
      'an integer field with `minLength`',
      { primitive: 'integer', control: 'integer', minLength: 2 },
    ],
    [
      'an instant field with `minLength`',
      { primitive: 'instant', control: 'datetime', minLength: 2 },
    ],
    [
      'an integer field with `maxLength`',
      { primitive: 'integer', control: 'integer', maxLength: 2 },
    ],
    [
      'a record field with `minLength`',
      {
        primitive: 'record',
        fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
        minLength: 2,
      },
    ],
  ])('takes the article its primitive needs for %s', (_label, field) => {
    const report = linesOf(baseDocument(field as Record<string, unknown>));
    expect(report).toHaveLength(1);
    expect(report[0]).not.toMatch(/\ba (integer|instant|array|address) value/u);
  });

  it('uses `an` for vowel-initial primitives in natural rowKey and integer bound refusals', () => {
    const rowKeyReport = linesOf(
      baseDocument({
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_when' },
        fields: [{ fieldId: 'f_when', primitive: 'instant', control: 'datetime' }],
      }),
    );
    expect(rowKeyReport.join('\n')).toContain('is an instant member');

    const boundReport = linesOf(
      baseDocument({
        primitive: 'integer',
        control: 'integer',
        minimum: '1.5',
        minimumMessageKey: 'msg.ok',
      }),
    );
    expect(boundReport.join('\n')).toContain('on an integer field');
  });

  it('uses an indefinite article matching vowel-initial primitives in field control and expression diagnostics', () => {
    const arrayControl = compile(
      JSON.stringify(
        baseDocument({
          primitive: 'array',
          items: { primitive: 'string' },
          rowKey: { mode: 'assigned' },
          control: 'text',
        }),
      ),
    );
    expect(arrayControl.ok).toBe(false);
    if (!arrayControl.ok) {
      const detail = arrayControl.diagnostics.map((entry) => entry.detail).join('\n');
      expect(detail).toContain('an `array`');
      expect(detail).toContain('an array accepts');
      expect(detail).not.toMatch(/\ba `?array`?\b/u);
    }

    const integerControl = compile(
      JSON.stringify(
        baseDocument({
          primitive: 'integer',
          control: 'text',
        }),
      ),
    );
    expect(integerControl.ok).toBe(false);
    if (!integerControl.ok) {
      const detail = integerControl.diagnostics.map((entry) => entry.detail).join('\n');
      expect(detail).toContain('an `integer`');
      expect(detail).toContain('an integer accepts');
      expect(detail).not.toMatch(/\ba `?integer`?\b/u);
    }

    const memberExpr = compileExpr('(1 + 2).foo', { fields: [] });
    expect(memberExpr.ok).toBe(false);
    if (!memberExpr.ok) {
      const detail = memberExpr.diagnostics.map((entry) => entry.detail).join('\n');
      expect(detail).toContain('an integer');
      expect(detail).not.toMatch(/\ba integer\b/u);
    }

    const pathExpr = compileExpr('any(x in f_ints: x.foo == 1)', {
      fields: [{ fieldId: 'f_ints', primitive: 'array', items: { primitive: 'integer' } }],
    });
    expect(pathExpr.ok).toBe(false);
    if (!pathExpr.ok) {
      const detail = pathExpr.diagnostics.map((entry) => entry.detail).join('\n');
      expect(detail).toContain('an integer has no member');
      expect(detail).not.toMatch(/\ba integer\b/u);
    }
  });
});
