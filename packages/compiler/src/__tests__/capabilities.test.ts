import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  checkSchema,
  compile,
  compileDocument,
  compileInspected,
  compileOverlay,
  compileYaml,
  inspectSchemaDocument,
  schemaDiagnosticRepair,
} from '@azx-pbc/axiom-compiler';
import type {
  CapabilityReason,
  CompileCapabilities,
  CompileOptions,
  CompileResult,
  OverlaySource,
  SchemaCheck,
  SchemaDiagnostic,
} from '@azx-pbc/axiom-compiler';
import { canonicalizeRestricted, PRIMITIVES } from '@azx-pbc/axiom-runtime';
import type { Control, Primitive } from '@azx-pbc/axiom-runtime';

/**
 * The opt-in compile capability policy: a host replaces its own raw document walker with one
 * compile refusal. Every front door reaches the same walk, the walk reports each declaration at
 * the path the rest of the compiler uses, and an unknown allowlist name is a configuration
 * refusal rather than a silent no-op.
 */

const NOTE_DOCUMENT = {
  schemaId: 's_capabilities',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
} as const;

const NOTE_SOURCE = JSON.stringify(NOTE_DOCUMENT);

const NOTE_YAML = [
  'schemaId: s_capabilities',
  'schemaVersion: 1',
  'exprVersion: 1',
  'fields:',
  '  - fieldId: f_note',
  '    primitive: string',
  '    control: text',
  '',
].join('\n');

const ADD_COUNT_OVERLAY: OverlaySource = {
  overlayId: 'extra',
  source: JSON.stringify({
    schemaVersion: 2,
    fields: [{ fieldId: 'f_count', primitive: 'integer', control: 'integer' }],
  }),
};

function diagnosticsOf(result: CompileResult | SchemaCheck): readonly SchemaDiagnostic[] {
  if (result.ok) throw new Error('the compile was expected to refuse');
  return result.diagnostics;
}

const PRIMITIVE_REPAIR = schemaDiagnosticRepair('CAPABILITY_REFUSED');

describe('the compiler root exports the capability policy types', () => {
  it('names the four capability reasons and carries the reason on a diagnostic', () => {
    expectTypeOf<CapabilityReason>().toEqualTypeOf<
      'primitive' | 'control' | 'option_source' | 'dataset'
    >();
    expectTypeOf<SchemaDiagnostic['capabilityReason']>().toEqualTypeOf<
      CapabilityReason | undefined
    >();
    const policy: CompileCapabilities = {
      primitives: ['string'],
      controls: ['text'],
      allowOptionSources: false,
      allowDatasets: false,
    };
    expect(policy).toEqual({
      primitives: ['string'],
      controls: ['text'],
      allowOptionSources: false,
      allowDatasets: false,
    });
  });
});

describe('the capability policy shape is validated before the document walk', () => {
  const malformedPrototype = Object.assign(Object.create({ primitives: ['string'] }), {});

  const MALFORMED: readonly {
    readonly name: string;
    readonly capabilities: unknown;
    readonly member: string;
  }[] = [
    { name: 'null', capabilities: null, member: 'capabilities' },
    { name: 'an array', capabilities: [], member: 'capabilities' },
    { name: 'a primitive', capabilities: 'primitives', member: 'capabilities' },
    { name: 'a custom prototype', capabilities: malformedPrototype, member: 'capabilities' },
    {
      name: 'an unknown member',
      capabilities: { primitive: ['string'] },
      member: 'capabilities.primitive',
    },
    {
      name: 'a non-array primitives list',
      capabilities: { primitives: 'string' },
      member: 'capabilities.primitives',
    },
    {
      name: 'a null primitives list',
      capabilities: { primitives: null },
      member: 'capabilities.primitives',
    },
    {
      name: 'a non-array controls list',
      capabilities: { controls: 1 },
      member: 'capabilities.controls',
    },
    {
      name: 'a null controls list',
      capabilities: { controls: null },
      member: 'capabilities.controls',
    },
    {
      name: 'a non-string primitive entry',
      capabilities: { primitives: ['string', 7] },
      member: 'capabilities.primitives[1]',
    },
    {
      name: 'a null control entry',
      capabilities: { controls: [null] },
      member: 'capabilities.controls[0]',
    },
    {
      name: 'a string allowDatasets flag',
      capabilities: { allowDatasets: 'false' },
      member: 'capabilities.allowDatasets',
    },
    {
      name: 'a null allowDatasets flag',
      capabilities: { allowDatasets: null },
      member: 'capabilities.allowDatasets',
    },
    {
      name: 'a zero allowOptionSources flag',
      capabilities: { allowOptionSources: 0 },
      member: 'capabilities.allowOptionSources',
    },
    {
      name: 'a null allowOptionSources flag',
      capabilities: { allowOptionSources: null },
      member: 'capabilities.allowOptionSources',
    },
  ];

  it.each(MALFORMED)(
    'returns SCHEMA_INVALID at the root naming the bad member for $name',
    ({ capabilities, member }) => {
      const result = compile(NOTE_SOURCE, {
        capabilities: capabilities as unknown as CompileCapabilities,
      });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.warnings).toEqual([]);
      expect(result.diagnostics).toEqual([
        {
          code: 'SCHEMA_INVALID',
          path: '$',
          detail: expect.stringContaining(member),
        },
      ]);
    },
  );

  it('refuses an unknown singular member instead of silently dropping its restriction', () => {
    const source = JSON.stringify({
      ...NOTE_DOCUMENT,
      fields: [{ fieldId: 'f_count', primitive: 'integer', control: 'integer' }],
    });
    const result = compile(source, {
      capabilities: { primitive: ['string'] } as unknown as CompileCapabilities,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toEqual([
      {
        code: 'SCHEMA_INVALID',
        path: '$',
        detail: expect.stringContaining('capabilities.primitive'),
      },
    ]);
  });
});

describe('compile capabilities refuse each declaration category', () => {
  it('refuses a field primitive outside the allowlist at its declaration path', () => {
    const result = compile(NOTE_SOURCE, { capabilities: { primitives: ['integer'] } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.warnings).toEqual([]);
    expect(result.diagnostics).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.fields[0].primitive',
        detail:
          'field `f_note` declares primitive `string`; the compile policy admits only: integer',
        capabilityReason: 'primitive',
      },
    ]);
    expect(PRIMITIVE_REPAIR).toEqual({
      anchor: 'compile with a policy that admits it',
      repair:
        'Change the document to remove the refused capability, or compile with a policy that admits it.',
    });
  });

  it('refuses a control outside the allowlist at the field control path', () => {
    const result = compile(NOTE_SOURCE, { capabilities: { controls: ['textarea'] } });
    expect(diagnosticsOf(result)).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.fields[0].control',
        detail: 'field `f_note` declares control `text`; the compile policy admits only: textarea',
        capabilityReason: 'control',
      },
    ]);
  });

  it('refuses a field option source when option sources are disallowed', () => {
    const source = JSON.stringify({
      ...NOTE_DOCUMENT,
      fields: [
        {
          fieldId: 'f_region',
          primitive: 'string',
          control: 'select',
          optionSource: { kind: 'host', sourceId: 'regions' },
        },
      ],
    });
    const refused = compile(source, { capabilities: { allowOptionSources: false } });
    expect(diagnosticsOf(refused)).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.fields[0].optionSource',
        detail:
          'field `f_region` declares an optionSource; the compile policy does not admit option sources',
        capabilityReason: 'option_source',
      },
    ]);
    expect(compile(source, { capabilities: { allowOptionSources: true } }).ok).toBe(true);
    expect(compile(source).ok).toBe(true);
  });

  it('refuses top-level datasets when datasets are disallowed before dataset pin checks', () => {
    const source = JSON.stringify({
      ...NOTE_DOCUMENT,
      datasets: [{ tableId: 't_region', tableVersion: 1 }],
    });
    const refused = compile(source, { capabilities: { allowDatasets: false } });
    expect(diagnosticsOf(refused)).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.datasets',
        detail: 'the document declares datasets; the compile policy does not admit datasets',
        capabilityReason: 'dataset',
      },
    ]);
    const admitted = compile(source, { capabilities: { allowDatasets: true } });
    expect(admitted.ok).toBe(true);
  });

  it('refuses a nested record member at its full declaration path', () => {
    const source = JSON.stringify({
      ...NOTE_DOCUMENT,
      fields: [
        {
          fieldId: 'f_record',
          primitive: 'record',
          fields: [
            { fieldId: 'f_nested_decimal', primitive: 'decimal', control: 'decimal' },
            { fieldId: 'f_nested_note', primitive: 'string', control: 'text' },
          ],
        },
      ],
    });
    const result = compile(source, {
      capabilities: { primitives: ['record', 'string'] },
    });
    expect(diagnosticsOf(result)).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.fields[0].fields[0].primitive',
        detail:
          'field `f_nested_decimal` declares primitive `decimal`; the compile policy admits only: record, string',
        capabilityReason: 'primitive',
      },
    ]);
  });

  it('refuses a scalar array item primitive at the items path', () => {
    const source = JSON.stringify({
      ...NOTE_DOCUMENT,
      fields: [
        {
          fieldId: 'f_tags',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          optionSource: { kind: 'host', sourceId: 'tags' },
        },
      ],
    });
    const result = compile(source, { capabilities: { primitives: ['array'] } });
    expect(diagnosticsOf(result)).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.fields[0].items.primitive',
        detail:
          'field `f_tags` declares array items primitive `string`; the compile policy admits only: array',
        capabilityReason: 'primitive',
      },
    ]);
  });

  it('refuses a context root primitive at its index path', () => {
    const source = JSON.stringify({
      ...NOTE_DOCUMENT,
      fields: [{ fieldId: 'f_count', primitive: 'integer', control: 'integer' }],
      context: { roots: [{ path: 'subject.region', primitive: 'string' }] },
    });
    const result = compile(source, { capabilities: { primitives: ['integer'] } });
    expect(diagnosticsOf(result)).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.context.roots[0].primitive',
        detail:
          'context root `subject.region` declares primitive `string`; the compile policy admits only: integer',
        capabilityReason: 'primitive',
      },
    ]);
  });

  it('bounds a long context root label in a capability refusal', () => {
    const contextPath = `subject.${'x'.repeat(80)}`;
    const source = JSON.stringify({
      ...NOTE_DOCUMENT,
      fields: [{ fieldId: 'f_count', primitive: 'integer', control: 'integer' }],
      context: { roots: [{ path: contextPath, primitive: 'string' }] },
    });
    const result = compile(source, { capabilities: { primitives: ['integer'] } });
    expect(diagnosticsOf(result)).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.context.roots[0].primitive',
        detail: `context root \`${contextPath.slice(0, 64)}...\` declares primitive \`string\`; the compile policy admits only: integer`,
        capabilityReason: 'primitive',
      },
    ]);
  });

  it('refuses a context root array item even when array is admitted', () => {
    const source = JSON.stringify({
      ...NOTE_DOCUMENT,
      fields: [
        {
          fieldId: 'f_record',
          primitive: 'record',
          fields: [{ fieldId: 'f_count', primitive: 'integer', control: 'integer' }],
        },
      ],
      context: {
        roots: [{ path: 'subject.tags', primitive: 'array', items: { primitive: 'string' } }],
      },
    });
    const result = compile(source, {
      capabilities: { primitives: ['record', 'integer', 'array'] },
    });
    expect(diagnosticsOf(result)).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.context.roots[0].items.primitive',
        detail:
          'context root `subject.tags` declares array items primitive `string`; the compile policy admits only: record, integer, array',
        capabilityReason: 'primitive',
      },
    ]);
  });

  it('admits nothing when the primitive or control allowlist is empty', () => {
    expect(diagnosticsOf(compile(NOTE_SOURCE, { capabilities: { primitives: [] } }))).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.fields[0].primitive',
        detail:
          'field `f_note` declares primitive `string`; the compile policy admits no primitives',
        capabilityReason: 'primitive',
      },
    ]);
    expect(diagnosticsOf(compile(NOTE_SOURCE, { capabilities: { controls: [] } }))).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.fields[0].control',
        detail: 'field `f_note` declares control `text`; the compile policy admits no controls',
        capabilityReason: 'control',
      },
    ]);
  });

  it('leaves the compile unchanged when the policy is omitted or states no restrictions', () => {
    const omitted = compile(NOTE_SOURCE);
    const emptyOptions = compile(NOTE_SOURCE, {});
    const emptyPolicy = compile(NOTE_SOURCE, { capabilities: {} });
    expect(omitted.ok && emptyOptions.ok && emptyPolicy.ok).toBe(true);
    if (!omitted.ok || !emptyOptions.ok || !emptyPolicy.ok) return;
    expect(canonicalizeRestricted(emptyOptions.schema)).toBe(
      canonicalizeRestricted(omitted.schema),
    );
    expect(canonicalizeRestricted(emptyPolicy.schema)).toBe(canonicalizeRestricted(omitted.schema));
  });

  it('returns a root SCHEMA_INVALID refusal for an unknown policy name', () => {
    const options: CompileOptions = {
      capabilities: {
        primitives: ['string', 'not_a_primitive' as unknown as Primitive],
      },
    };
    const result = compile(NOTE_SOURCE, options);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.warnings).toEqual([]);
    expect(result.diagnostics).toEqual([
      {
        code: 'SCHEMA_INVALID',
        path: '$',
        detail: expect.stringMatching(
          /^capabilities\.primitives names `not_a_primitive`, which is not a primitive; choose one of: /u,
        ),
      },
    ]);

    const controlOptions: CompileCapabilities = {
      controls: ['not_a_control' as unknown as Control],
      primitives: ['integer'],
    };
    const refused = compile(NOTE_SOURCE, { capabilities: controlOptions });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.diagnostics).toEqual([
      {
        code: 'SCHEMA_INVALID',
        path: '$',
        detail: expect.stringMatching(
          /^capabilities\.controls names `not_a_control`, which is not a control; choose one of: /u,
        ),
      },
    ]);
  });

  it('bounds an unknown allowlist name in its configuration refusal', () => {
    const unknown = `not_${'x'.repeat(80)}` as unknown as Primitive;
    const result = compile(NOTE_SOURCE, { capabilities: { primitives: [unknown] } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.detail).toBe(
      `capabilities.primitives names \`${unknown.slice(0, 64)}...\`, which is not a primitive; choose one of: ${PRIMITIVES.join(', ')}`,
    );
  });

  it('reports a repeated unknown allowlist name as one configuration refusal', () => {
    const unknown = 'not_a_primitive' as unknown as Primitive;
    const result = compile(NOTE_SOURCE, { capabilities: { primitives: [unknown, unknown] } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({ code: 'SCHEMA_INVALID', path: '$' });
  });

  it('distinguishes unknown allowlist names that differ after the label bound', () => {
    const prefix = 'x'.repeat(64);
    const first = `${prefix}a` as unknown as Primitive;
    const second = `${prefix}b` as unknown as Primitive;
    const result = compile(NOTE_SOURCE, { capabilities: { primitives: [first, second] } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toHaveLength(2);
  });

  it('refuses before expression, message, and layout compilation', () => {
    const source = JSON.stringify({
      ...NOTE_DOCUMENT,
      messages: { m_bad: { en: 'Hello {unclosed' } },
      rules: [
        {
          ruleId: 'r_bad',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_bad',
          expr: 'f_note ==',
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_missing' }],
    });
    const result = compile(source, { capabilities: { primitives: ['integer'] } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.warnings).toEqual([]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['CAPABILITY_REFUSED']);
  });
});

describe('every compile entry point enforces the same capability policy', () => {
  it('refuses a capability introduced only by an overlay', () => {
    const result = compileOverlay(NOTE_SOURCE, [ADD_COUNT_OVERLAY], {
      capabilities: { primitives: ['string'] },
    });
    expect(diagnosticsOf(result)).toEqual([
      {
        code: 'CAPABILITY_REFUSED',
        path: '$.fields[1].primitive',
        detail:
          'field `f_count` declares primitive `integer`; the compile policy admits only: string',
        capabilityReason: 'primitive',
      },
    ]);
  });

  const DOORS = [
    {
      name: 'compile',
      run: (options: CompileOptions): CompileResult | SchemaCheck => compile(NOTE_SOURCE, options),
    },
    {
      name: 'compileDocument json',
      run: (options: CompileOptions): CompileResult | SchemaCheck =>
        compileDocument(NOTE_SOURCE, 'json', options),
    },
    {
      name: 'compileDocument yaml',
      run: (options: CompileOptions): CompileResult | SchemaCheck =>
        compileDocument(NOTE_YAML, 'yaml', options),
    },
    {
      name: 'compileYaml',
      run: (options: CompileOptions): CompileResult | SchemaCheck =>
        compileYaml(NOTE_YAML, options),
    },
    {
      name: 'compileInspected',
      run: (options: CompileOptions): CompileResult | SchemaCheck => {
        const inspection = inspectSchemaDocument(NOTE_SOURCE);
        if (!inspection.ok) throw new Error('the fixture inspection refused');
        return compileInspected(inspection, options);
      },
    },
    {
      name: 'compileOverlay',
      run: (options: CompileOptions): CompileResult | SchemaCheck =>
        compileOverlay(NOTE_SOURCE, [ADD_COUNT_OVERLAY], options),
    },
    {
      name: 'checkSchema',
      run: (options: CompileOptions): CompileResult | SchemaCheck =>
        checkSchema(NOTE_SOURCE, options),
    },
  ];

  const TARGETS = ['client', 'server'] as const;

  it.each(DOORS)('refuses the same declaration through $name for both targets', (door) => {
    for (const target of TARGETS) {
      const result = door.run({ target, capabilities: { primitives: ['integer'] } });
      expect(result.ok, `${door.name} ${target}`).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics, `${door.name} ${target}`).toEqual([
        {
          code: 'CAPABILITY_REFUSED',
          path: '$.fields[0].primitive',
          detail:
            'field `f_note` declares primitive `string`; the compile policy admits only: integer',
          capabilityReason: 'primitive',
        },
      ]);
      if ('warnings' in result) expect(result.warnings, `${door.name} ${target}`).toEqual([]);
    }
  });

  it.each(DOORS)('admits the same declaration through $name when the policy allows it', (door) => {
    for (const target of TARGETS) {
      const result = door.run({
        target,
        capabilities: { primitives: ['string', 'integer'] },
      });
      expect(result.ok, `${door.name} ${target}`).toBe(true);
    }
  });
});
