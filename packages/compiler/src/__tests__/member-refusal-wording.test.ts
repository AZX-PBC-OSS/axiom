import { isRecord } from '@azx-pbc/axiom-runtime';
import { checkSchema, closedShapeErrors } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { describe, expect, it } from 'vitest';
import { SCHEMA_V1 } from '../schema/schema-v1.generated.js';

/**
 * A member the closed field definition refuses must be reported as that member, on the
 * declaration that carries it.
 *
 * The validator's own wording is a keyword, not a repair: a `false` subschema reports
 * `False boolean schema.` and a `not` clause reports `Instance matched "not" schema.`, neither
 * of which names the member, the field or the primitive. The formatter reads the published
 * metaschema and states all four, so this suite walks every member `$defs/field` refuses by a
 * `false` subschema and every member it refuses by `not`, and fails when one is unnamed.
 *
 * `closedShapeErrors` is the metaschema formatter on its own — the stage the builder reads for
 * its `INVALID_STRUCTURE` refusal — and `checkSchema` is the whole compile an author sees.
 */

const EMPTY_MESSAGES: Record<string, Record<string, string>> = { 'msg.ok': { en: 'ok' } };

/** A document holding one declared field, so a refusal has exactly one site to name. */
function documentWith(field: Record<string, unknown>): Record<string, unknown> {
  return {
    schemaId: 'member_wording_schema',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_target', ...field }],
    messages: EMPTY_MESSAGES,
    rules: [],
  };
}

/** Every diagnostic the closed metaschema reports for one document. */
function closedOf(document: Record<string, unknown>): readonly SchemaDiagnostic[] {
  return closedShapeErrors(document);
}

/** The diagnostics one document path names. */
function at(diagnostics: readonly SchemaDiagnostic[], path: string): readonly SchemaDiagnostic[] {
  return diagnostics.filter((diagnostic) => diagnostic.path === path);
}

/** Whether a sentence names the member, the primitive, the field and a repair. */
function namesEverything(detail: string, member: string, primitive: string): boolean {
  return (
    detail.includes(`\`${member}\``) &&
    detail.includes(`\`${primitive}\``) &&
    detail.includes('`f_target`') &&
    /did you mean|declare /u.test(detail)
  );
}

/**
 * Every member a definition refuses with a `false` subschema, walking nested `allOf`, `anyOf`,
 * `oneOf`, `then` and `else` branches.
 *
 * The walk is over the published metaschema rather than a list here, so a clause that refuses a
 * new member on either `field` or `itemDeclaration` is covered by the table tests below before it
 * can ship with the validator's own wording.
 */
function falseRefusedMembers(definition: string): readonly string[] {
  const schema: unknown = SCHEMA_V1;
  if (!isRecord(schema)) return [];
  const defs = schema['$defs'];
  if (!isRecord(defs)) return [];
  const root = defs[definition];
  if (!isRecord(root)) return [];
  const members = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry);
      return;
    }
    if (!isRecord(node)) return;
    const properties = node['properties'];
    if (isRecord(properties)) {
      for (const [member, subschema] of Object.entries(properties)) {
        if (subschema === false) members.add(member);
      }
    }
    for (const keyword of ['allOf', 'anyOf', 'oneOf', 'then', 'else'] as const) {
      if (Object.hasOwn(node, keyword)) walk(node[keyword]);
    }
  };
  walk(root);
  return [...members].sort();
}

/** The primitive each refused member needs to be refused for the reason its row states. */
function primitiveFor(member: string): string {
  if (member === 'minLength' || member === 'maxLength') return 'boolean';
  if (
    member === 'minimumMessageKey' ||
    member === 'maximumMessageKey' ||
    member === 'minimumTestCases' ||
    member === 'maximumTestCases'
  ) {
    return 'integer';
  }
  if (member === 'requiredMessageKey' || member.includes('Length') || member === 'TestCases') {
    return 'string';
  }
  if (member.endsWith('TestCases') || member === 'visibleWhenTestCases') return 'string';
  return 'boolean';
}

/** The value a test writes at one refused member, shaped so only the admission is wrong. */
const REFUSED_VALUES: Readonly<Record<string, unknown>> = {
  currency: 'USD',
  scale: 2,
  units: ['kg'],
  unit: 'hours',
  step: 1,
  minItems: 1,
  maxItems: 1,
  maxScale: 2,
  maxScaleMessageKey: 'msg.ok',
  minimum: 1,
  maximum: 1,
  minimumMessageKey: 'msg.ok',
  maximumMessageKey: 'msg.ok',
  minLength: 1,
  maxLength: 1,
  minLengthMessageKey: 'msg.ok',
  maxLengthMessageKey: 'msg.ok',
  requiredMessageKey: 'msg.ok',
  requiredTestCases: [{ caseId: 'c_one', expected: 'PASS', values: {} }],
  visibleWhenTestCases: [{ caseId: 'c_one', expected: 'PASS', values: {} }],
  minimumTestCases: [{ caseId: 'c_one', expected: 'PASS', values: {} }],
  maximumTestCases: [{ caseId: 'c_one', expected: 'PASS', values: {} }],
  minLengthTestCases: [{ caseId: 'c_one', expected: 'PASS', values: {} }],
  maxLengthTestCases: [{ caseId: 'c_one', expected: 'PASS', values: {} }],
  // Members admitted only on a media capture or an `array`: the case writes the shape the
  // member would hold, so the only thing wrong is that this declaration refuses it.
  accept: ['image/png'],
  minBytes: 1024,
  maxBytes: 2048,
  rowsFrom: { kind: 'literal', domain: 'integer', value: 1 },
  rowsFromSource: 'len(f_items)',
};

/** The control a test case's primitive must declare, so the case is not refused for that too. */
function controlFor(primitive: string): string {
  if (primitive === 'string') return 'text';
  if (primitive === 'integer') return 'integer';
  if (primitive === 'decimal') return 'decimal';
  return 'checkbox';
}

describe('a refused member is named on its declaration', () => {
  it('names the field, the primitive, the member and the repair for the audit documents', () => {
    const cases: readonly {
      readonly label: string;
      readonly member: string;
      readonly field: Record<string, unknown>;
    }[] = [
      {
        label: 'minItems on a single media capture',
        member: 'minItems',
        field: { primitive: 'media_ref', control: 'media_capture', minItems: 1 },
      },
      {
        label: 'rowKey on a scalar',
        member: 'rowKey',
        field: { primitive: 'string', control: 'text', rowKey: { mode: 'assigned' } },
      },
      {
        label: 'fields on a string',
        member: 'fields',
        field: {
          primitive: 'string',
          control: 'text',
          fields: [{ fieldId: 'f_extra', primitive: 'string', control: 'text' }],
        },
      },
    ];

    for (const entry of cases) {
      const document = documentWith(entry.field);
      const primitive = String(entry.field['primitive']);
      const closed = closedOf(document);
      const named = at(closed, `$.fields[0].${entry.member}`);
      // `rowKey` and `fields` are refused at the declaration, not at the member, because a
      // `not` clause can only say that the object matched a shape it must not match.
      const atDeclaration = at(closed, '$.fields[0]');
      const candidates = [...named, ...atDeclaration].filter((diagnostic) =>
        diagnostic.detail.includes(`\`${entry.member}\``),
      );
      expect(candidates.length, entry.label).toBeGreaterThan(0);
      for (const diagnostic of candidates) {
        expect(diagnostic.detail, entry.label).toContain(`\`${entry.member}\` is not admitted on`);
        expect(namesEverything(diagnostic.detail, entry.member, primitive), entry.label).toBe(true);
        expect(diagnostic.detail, entry.label).not.toMatch(/boolean schema/iu);
      }

      const compiled = checkSchema(JSON.stringify(document));
      if (compiled.ok) throw new Error(`${entry.label}: the document compiled`);
      expect(compiled.diagnostics, entry.label).toHaveLength(1);
      for (const diagnostic of compiled.diagnostics) {
        expect(namesEverything(diagnostic.detail, entry.member, primitive), entry.label).toBe(true);
        expect(diagnostic.detail, entry.label).not.toMatch(/boolean schema|Instance matched/iu);
      }
    }
  });

  it.each(falseRefusedMembers('field').map((member) => [member] as const))(
    'states the purpose and the admitted alternative of `%s`',
    (member: string) => {
      const primitive = primitiveFor(member);
      const document = documentWith({
        fieldId: 'f_target',
        primitive,
        control: controlFor(primitive),
        [member]: REFUSED_VALUES[member],
      } as Record<string, unknown>);
      const diagnostics = at(closedOf(document), `$.fields[0].${member}`);
      expect(diagnostics.length, member).toBeGreaterThan(0);
      for (const diagnostic of diagnostics) {
        expect(diagnostic.detail, member).toContain(`\`${member}\` is not admitted on`);
        expect(namesEverything(diagnostic.detail, member, primitive), diagnostic.detail).toBe(true);
        expect(diagnostic.detail).toContain(' — ');
        expect(diagnostic.detail).not.toMatch(/boolean schema/iu);
      }
    },
  );

  it.each(falseRefusedMembers('itemDeclaration').map((member) => [member] as const))(
    'states the purpose and repair of `%s` on an item declaration and agrees across both doors',
    (member: string) => {
      const document = documentWith({
        primitive: 'array',
        control: 'tags',
        rowKey: { mode: 'assigned' },
        items: { primitive: 'string', [member]: REFUSED_VALUES[member] },
      });
      const path = `$.fields[0].items.${member}`;
      const closed = at(closedOf(document), path);
      expect(closed).toHaveLength(1);
      const detail = closed[0]?.detail ?? '';
      expect(detail, member).toContain(
        `\`${member}\` is not admitted on a \`string\` item declaration`,
      );
      expect(detail, member).toContain(' — ');
      expect(detail, member).toMatch(/did you mean|declare /u);
      expect(detail, member).not.toMatch(/boolean schema/iu);

      const compiled = checkSchema(JSON.stringify(document));
      if (compiled.ok) throw new Error(`${member}: the document compiled`);
      expect(at(compiled.diagnostics, path).map((entry) => entry.detail)).toEqual([detail]);
    },
  );

  it('uses grammatical item declaration phrasing in curated item refusals', () => {
    const missingUnits = checkSchema(
      JSON.stringify(
        documentWith({
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'quantity' },
        }),
      ),
    );
    if (missingUnits.ok) throw new Error('missing units compiled');
    expect(
      missingUnits.diagnostics.some((entry) =>
        entry.detail.includes('item declaration of field `f_target`'),
      ),
    ).toBe(true);
    expect(
      missingUnits.diagnostics.some((entry) => entry.detail.includes('the items of field')),
    ).toBe(false);

    const invalidDurationUnit = checkSchema(
      JSON.stringify(
        documentWith({
          primitive: 'array',
          control: 'tags',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'duration', unit: 'days' },
        }),
      ),
    );
    if (invalidDurationUnit.ok) throw new Error('invalid duration unit compiled');
    expect(
      invalidDurationUnit.diagnostics.some((entry) =>
        entry.detail.includes('item declaration of field `f_target`'),
      ),
    ).toBe(true);
    expect(
      invalidDurationUnit.diagnostics.some((entry) => entry.detail.includes('the items of field')),
    ).toBe(false);
  });

  it('bounds an over-long malformed duration unit entry in SCHEMA_INVALID output', () => {
    const longUnit = `${'d'.repeat(80)}_tail`;
    const result = checkSchema(
      JSON.stringify(
        documentWith({
          primitive: 'duration',
          control: 'duration',
          unit: longUnit,
        }),
      ),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = at(result.diagnostics, '$.fields[0].unit')[0];
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.detail).toContain(`"${'d'.repeat(64)}..."`);
    expect(diagnostic?.detail).not.toContain('_tail');
  });

  it('covers every member the field and itemDeclaration definitions refuse by `false`', () => {
    // A guard against the walk going vacuous: the members each definition refuses must be in it.
    // The counts are asserted exactly so a clause that refuses a new member fails here, which is
    // where the wording row and its table case are added.
    const fieldMembers = falseRefusedMembers('field');
    expect(fieldMembers).toContain('minItems');
    expect(fieldMembers).toContain('requiredMessageKey');
    expect(fieldMembers).toContain('currency');
    expect(fieldMembers).toContain('scale');
    expect(fieldMembers).toContain('units');
    expect(fieldMembers).toContain('unit');
    expect(fieldMembers).toContain('step');
    expect(fieldMembers).toHaveLength(29);

    expect(falseRefusedMembers('itemDeclaration')).toEqual(['currency', 'scale', 'unit', 'units']);
  });

  it.each([
    ['fields', 'string', 'text'],
    ['items', 'string', 'text'],
    ['rowKey', 'string', 'text'],
    ['control', 'record', undefined],
    ['options', 'decimal', 'decimal'],
    ['optionSource', 'decimal', 'decimal'],
    ['covers', 'string', 'text'],
  ] as const)('names `%s` refused by a `not` clause', (member, primitive, control) => {
    const field: Record<string, unknown> = {
      primitive,
      ...(control === undefined ? {} : { control }),
      [member]:
        member === 'rowKey'
          ? { mode: 'assigned' }
          : member === 'control'
            ? 'text'
            : member === 'fields'
              ? [{ fieldId: 'f_extra', primitive: 'string', control: 'text' }]
              : member === 'items'
                ? { primitive: 'string' }
                : member === 'options'
                  ? [{ code: 'LOW', labelKey: 'msg.ok' }]
                  : member === 'optionSource'
                    ? { kind: 'host', sourceId: 's_options' }
                    : ['f_other'],
    };
    if (member === 'control') {
      // A record must declare its members, so the case supplies one; otherwise the record's
      // `required: fields` refusal would share the declaration with the one under test.
      field['fields'] = [{ fieldId: 'f_extra', primitive: 'string', control: 'text' }];
    }
    const diagnostics = at(closedOf(documentWith(field)), '$.fields[0]');
    expect(diagnostics.length, member).toBeGreaterThan(0);
    for (const diagnostic of diagnostics) {
      expect(diagnostic.detail, member).toContain(`\`${member}\` is not admitted on`);
      expect(namesEverything(diagnostic.detail, member, primitive), diagnostic.detail).toBe(true);
      expect(diagnostic.detail).not.toMatch(/Instance matched/iu);
    }
  });

  it('names an item declaration when the refused member is on one', () => {
    const document = documentWith({
      primitive: 'array',
      control: 'tags',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string', currency: 'USD' },
    });
    const diagnostics = at(closedOf(document), '$.fields[0].items.currency');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.detail).toContain(
      '`currency` is not admitted on a `string` item declaration',
    );
    expect(diagnostics[0]?.detail).toContain('declare `currency` and `scale` together');
    expect(diagnostics[0]?.detail).not.toMatch(/boolean schema/iu);
  });

  it('reports one refusal for one cause, not the curated line and the clause', () => {
    // `minItems` on a media capture is refused by the metaschema clause and restated by the
    // curated member pass. The compile reports the actionable member refusal once.
    const compiled = checkSchema(
      JSON.stringify(
        documentWith({ primitive: 'media_ref', control: 'media_capture', minItems: 1 }),
      ),
    );
    if (compiled.ok) throw new Error('the document compiled');
    expect(compiled.diagnostics).toHaveLength(1);
    expect(compiled.diagnostics[0]?.detail).toContain('counts entries');
    expect(compiled.diagnostics[0]?.detail).toContain('array');
  });
});
