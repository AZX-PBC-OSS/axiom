import { describe, expect, it } from 'vitest';
import { compile, compileDataset, printExpr } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration, SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { artifactBehaviour, isRecord } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledSchema,
  CompiledSuggestion,
  CompiledSuggestionOperation,
  ExprNode,
  FieldOption,
} from '@azx-pbc/axiom-runtime';

/**
 * A declared option's availability, reason and alternatives (`RULES-7.1.1`, `RULES-7.1.3`,
 * `RULES-7.1.4`).
 *
 * The compile is the only place these members are checked. A device evaluates the condition it is
 * handed and offers the alternatives it carries, so a condition that decides nothing, a code the
 * field does not declare, a field the document does not declare or an alternative naming a binding
 * no host can write would reach the device as a promise the runtime has to break. Each refusal
 * here names the option, the member, the cause and the repair, and an accepted declaration travels
 * in the shape the runtime evaluates.
 */

type Json = Record<string, unknown>;

const AVAILABILITY_MEMBERS: ReadonlySet<string> = new Set([
  'availableWhen',
  'unavailableMessageKey',
  'unavailableParams',
  'unavailableWithheldMessageKey',
  'suggests',
]);

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'msg.cpu.c40': { en: '40-core' },
  'msg.cpu.c24': { en: '24-core' },
  'msg.ram.r64': { en: '64 GB' },
  'msg.ram.r128': { en: '128 GB' },
  'msg.ram.reason': { en: '128 GB needs a 40-core processor; the record holds {cores} cores.' },
  'msg.ram.reason.withheld': {
    en: '128 GB needs a processor whose detail this record does not show.',
  },
  'msg.speed.fast': { en: 'Fast' },
  'msg.speed.slow': { en: 'Slow' },
  'msg.gift.yes': { en: 'Include a gift' },
  'msg.gift.no': { en: 'No gift' },
  'msg.plan.gold': { en: 'Gold' },
  'msg.plan.bronze': { en: 'Bronze' },
  'msg.alt.cpu': { en: 'Switch to the 40-core processor' },
  'msg.alt.ram': { en: 'Use 64 GB instead' },
  'msg.alt.row': { en: 'Drop this option' },
  'msg.check': { en: 'The plan does not cover the processor.' },
  'msg.lines.size.s': { en: 'Small' },
  'msg.lines.size.m': { en: 'Medium' },
};

/** One laptop-shaped document whose option domains have three different wire types. */
function baseDocument(): Json {
  return {
    schemaId: 's_option_availability',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_cpu',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'c40', labelKey: 'msg.cpu.c40' },
          { code: 'c24', labelKey: 'msg.cpu.c24' },
        ],
      },
      { fieldId: 'f_cores', primitive: 'integer', control: 'integer' },
      {
        fieldId: 'f_ram',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'r64', labelKey: 'msg.ram.r64' },
          {
            code: 'r128',
            labelKey: 'msg.ram.r128',
            availableWhen: 'f_cpu == "c40"',
            unavailableMessageKey: 'msg.ram.reason',
            unavailableParams: { cores: 'f_cores' },
          },
        ],
      },
      {
        fieldId: 'f_speed',
        primitive: 'duration',
        control: 'select',
        options: [
          { code: 30, labelKey: 'msg.speed.slow' },
          {
            code: 60,
            labelKey: 'msg.speed.fast',
            availableWhen: 'duration_minutes(f_speed)>30',
          },
        ],
      },
      {
        fieldId: 'f_gift',
        primitive: 'boolean',
        control: 'radio',
        options: [
          { code: 'true', labelKey: 'msg.gift.yes' },
          {
            code: 'false',
            labelKey: 'msg.gift.no',
            availableWhen: 'f_gift == true',
          },
        ],
      },
      {
        fieldId: 'f_plan',
        primitive: 'string',
        control: 'select',
        options: [
          {
            code: 'gold',
            labelKey: 'msg.plan.gold',
            availableWhen: 'f_cores >= 8',
            suggests: [
              {
                labelKey: 'msg.alt.cpu',
                operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: '"c40"' }],
              },
            ],
          },
          { code: 'bronze', labelKey: 'msg.plan.bronze' },
        ],
      },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_lines',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_size',
            primitive: 'string',
            control: 'select',
            options: [
              { code: 's', labelKey: 'msg.lines.size.s' },
              {
                code: 'm',
                labelKey: 'msg.lines.size.m',
                availableWhen: '$it.f_code != "FREE"',
                suggests: [
                  {
                    labelKey: 'msg.alt.row',
                    operations: [
                      {
                        kind: 'value',
                        ref: { fieldId: 'f_size', rowKey: 'current' },
                        value: '"s"',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
    messages: { ...MESSAGES },
    rules: [
      {
        ruleId: 'r_check',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_plan',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'msg.check',
        expr: 'f_cpu != "c24"',
      },
    ],
    layout: [
      { kind: 'field', fieldId: 'f_cpu' },
      { kind: 'field', fieldId: 'f_ram' },
      { kind: 'field', fieldId: 'f_plan' },
      { kind: 'field', fieldId: 'f_note' },
      { kind: 'field', fieldId: 'f_lines' },
    ],
  };
}

/** The document with `members` written onto one declared option, by field and code. */
function withOption(
  document: Json,
  fieldId: string,
  code: string | number,
  members: Readonly<Record<string, unknown>>,
): Json {
  const patch = (fields: readonly unknown[]): readonly unknown[] =>
    fields.map((field) => {
      if (!isRecord(field)) return field;
      const options = field['options'];
      const targets = field['fieldId'] === fieldId && Array.isArray(options);
      return {
        ...field,
        ...(targets && Array.isArray(options)
          ? {
              options: options.map((option) =>
                isRecord(option) && option['code'] === code ? { ...option, ...members } : option,
              ),
            }
          : {}),
        ...(Array.isArray(field['fields']) ? { fields: patch(field['fields']) } : {}),
      };
    });
  return { ...document, fields: patch(document['fields'] as readonly unknown[]) };
}

/** The base document with its record array held inside a record rather than at the document root. */
function withLinesInRecord(document: Json): Json {
  const fields = document['fields'] as Json[];
  const lines = fields.find((field) => field['fieldId'] === 'f_lines');
  if (lines === undefined) throw new Error('the fixture lost its array');
  return {
    ...document,
    fields: [
      ...fields.filter((field) => field['fieldId'] !== 'f_lines'),
      { fieldId: 'f_contract', primitive: 'record', fields: [lines] },
    ],
  };
}

/**
 * The base document with its member array held inside another array's row, so the member's rows need two
 * keys to name.
 */
function withNestedLines(document: Json): Json {
  const fields = document['fields'] as Json[];
  const lines = fields.find((field) => field['fieldId'] === 'f_lines');
  if (lines === undefined) throw new Error('the fixture lost its array');
  return {
    ...document,
    fields: [
      ...fields.filter((field) => field['fieldId'] !== 'f_lines'),
      {
        fieldId: 'f_outer',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_ocode' },
        fields: [{ fieldId: 'f_ocode', primitive: 'string', control: 'text' }, lines],
      },
    ],
    layout: (document['layout'] as Json[]).filter((node) => node['fieldId'] !== 'f_lines'),
  };
}

/**
 * The base document plus an array of codes held inside another array's row, whose own options state a
 * condition.
 */
function withNestedArrayOptions(document: Json): Json {
  return {
    ...document,
    fields: [
      ...(document['fields'] as Json[]),
      {
        fieldId: 'f_outer',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_ocode' },
        fields: [
          { fieldId: 'f_ocode', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_nested_tags',
            primitive: 'array',
            items: { primitive: 'string' },
            control: 'multiselect',
            options: [
              { code: 'a', labelKey: 'msg.lines.size.s' },
              { code: 'b', labelKey: 'msg.lines.size.m', availableWhen: 'true' },
            ],
          },
        ],
      },
    ],
  };
}

/** Every availability member removed from every option, so the document declares none. */
function withoutAvailability(document: Json): Json {
  const patch = (fields: readonly unknown[]): readonly unknown[] =>
    fields.map((field) => {
      if (!isRecord(field)) return field;
      const options = field['options'];
      return {
        ...field,
        ...(Array.isArray(options)
          ? {
              options: options.map((option) => {
                if (!isRecord(option)) return option;
                const kept: Json = {};
                for (const [member, value] of Object.entries(option)) {
                  if (AVAILABILITY_MEMBERS.has(member)) continue;
                  kept[member] = value;
                }
                return kept;
              }),
            }
          : {}),
        ...(Array.isArray(field['fields']) ? { fields: patch(field['fields']) } : {}),
      };
    });
  return { ...document, fields: patch(document['fields'] as readonly unknown[]) };
}

function compiledOf(document: Json): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function diagnosticsOf(document: Json): readonly SchemaDiagnostic[] {
  const result = compile(JSON.stringify(document));
  return result.ok ? [] : result.diagnostics;
}

/** The one diagnostic a test expects, so a case cannot pass on a different refusal. */
function refusal(document: Json): SchemaDiagnostic {
  const diagnostics = diagnosticsOf(document);
  expect(diagnostics).toHaveLength(1);
  const [diagnostic] = diagnostics;
  if (diagnostic === undefined) throw new Error('the document compiled unexpectedly');
  return diagnostic;
}

/** The declared field of one artifact by id, at any nesting level. */
function fieldOf(schema: CompiledSchema, fieldId: string): CompiledField {
  const visit = (fields: readonly CompiledField[]): CompiledField | undefined => {
    for (const field of fields) {
      if (field.fieldId === fieldId) return field;
      const found = visit(field.fields ?? []);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const found = visit(schema.fields);
  if (found === undefined) throw new Error(`the artifact declares no field \`${fieldId}\``);
  return found;
}

/** One declared option by the field that declares it and its code. */
function optionOf(schema: CompiledSchema, fieldId: string, code: string | number): FieldOption {
  const option = (fieldOf(schema, fieldId).options ?? []).find(
    (candidate) => candidate.code === code,
  );
  if (option === undefined) {
    throw new Error(`field \`${fieldId}\` declares no option \`${String(code)}\``);
  }
  return option;
}

/** One expression printed back to Expr v1 source, or the printer's refusal as the failure. */
function print(node: ExprNode | undefined): string {
  if (node === undefined) throw new Error('the declaration carries no expression here');
  const printed = printExpr(node);
  if (!printed.ok) throw new Error(`the printer refused: ${printed.reason}: ${printed.detail}`);
  return printed.source;
}

/** One compiled alternative at a position, or the failure of a case that expected it there. */
function alternativeAt(option: FieldOption, index: number): CompiledSuggestion {
  const suggestion = (option.suggests ?? [])[index];
  if (suggestion === undefined) {
    throw new Error(`the option offers no alternative at ${String(index)}`);
  }
  return suggestion;
}

/** One compiled operation at a position, or the failure of a case that expected it there. */
function operationAt(
  option: FieldOption,
  alternative: number,
  operation: number,
): CompiledSuggestionOperation {
  const found = alternativeAt(option, alternative).operations[operation];
  if (found === undefined) throw new Error('the alternative offers no such operation');
  return found;
}

/** The behaviour identity of one artifact. */
function behaviourHashOf(schema: CompiledSchema): string {
  return artifactBehaviour(schema).behaviorHash;
}

describe('a declared option’s availability', () => {
  it('compiles the condition, its reason and its arguments onto the field tree', () => {
    const schema = compiledOf(baseDocument());
    const option = optionOf(schema, 'f_ram', 'r128');
    expect(print(option.availableWhen)).toBe('f_cpu == "c40"');
    expect(option.unavailableMessageKey).toBe('msg.ram.reason');
    expect(print(option.unavailableParams?.['cores'])).toBe('f_cores');
    // An option that declares no availability keeps exactly the members it always carried.
    expect(optionOf(schema, 'f_ram', 'r64')).toEqual({ code: 'r64', labelKey: 'msg.ram.r64' });
  });

  it('compiles the parameter-free sentence it states when the reason’s arguments are withheld', () => {
    const board = withOption(baseDocument(), 'f_ram', 'r128', {
      unavailableWithheldMessageKey: 'msg.ram.reason.withheld',
    });
    const option = optionOf(compiledOf(board), 'f_ram', 'r128');
    expect(option.unavailableMessageKey).toBe('msg.ram.reason');
    expect(option.unavailableWithheldMessageKey).toBe('msg.ram.reason.withheld');
    expect(print(option.unavailableParams?.['cores'])).toBe('f_cores');
  });

  it('recompiles to an identical artifact after the printer writes the conditions back', () => {
    const document = baseDocument();
    const schema = compiledOf(document);
    const rewritten = withOption(
      withOption(document, 'f_speed', 60, {
        availableWhen: print(optionOf(schema, 'f_speed', 60).availableWhen),
      }),
      'f_gift',
      'false',
      { availableWhen: print(optionOf(schema, 'f_gift', 'false').availableWhen) },
    );
    // The authored spellings are not canonical, so the printed document is a real second input.
    expect(rewritten).not.toEqual(document);
    expect(compiledOf(rewritten)).toEqual(schema);
  });

  it('moves the behaviour identity, so two artifacts that decide differently cannot share one', () => {
    const withCondition = compiledOf(baseDocument());
    const withoutCondition = compiledOf(
      withOption(baseDocument(), 'f_ram', 'r128', {
        availableWhen: undefined,
        unavailableMessageKey: undefined,
        unavailableParams: undefined,
      }),
    );
    expect(optionOf(withoutCondition, 'f_ram', 'r128')).toEqual({
      code: 'r128',
      labelKey: 'msg.ram.r128',
    });
    expect(behaviourHashOf(withCondition)).not.toBe(behaviourHashOf(withoutCondition));
  });

  it('evaluates a row member’s option in its own row’s scope', () => {
    const schema = compiledOf(baseDocument());
    const option = optionOf(schema, 'f_size', 'm');
    expect(print(option.availableWhen)).toBe('$it.f_code != "FREE"');
    // An alternative on a row member's option names the row the reader is looking at, and the
    // artifact states the relation rather than a key it cannot know.
    const operation = operationAt(option, 0, 0);
    expect(operation.kind).toBe('value');
    if (operation.kind !== 'value') throw new Error('the alternative lost its value write');
    expect(operation.ref).toEqual({ fieldId: 'f_size', rowKey: 'current' });
    expect(print(operation.value)).toBe('"s"');
  });

  it('compiles a row option whose array is held inside a record', () => {
    const schema = compiledOf(withLinesInRecord(baseDocument()));
    const option = optionOf(schema, 'f_size', 'm');
    expect(print(option.availableWhen)).toBe('$it.f_code != "FREE"');
    expect(operationAt(option, 0, 0)).toMatchObject({
      ref: { fieldId: 'f_size', rowKey: 'current' },
    });
  });

  it('checks a closed code through a record nested in the option’s array row', () => {
    const board = baseDocument();
    const lines = (board['fields'] as Json[]).find((field) => field['fieldId'] === 'f_lines');
    if (lines === undefined) throw new Error('the fixture lost its array');
    const key = (lines['fields'] as Json[]).find((field) => field['fieldId'] === 'f_code');
    lines['fields'] = [
      key,
      {
        fieldId: 'f_details',
        primitive: 'record',
        fields: [
          {
            fieldId: 'f_processor',
            primitive: 'string',
            control: 'select',
            options: [
              { code: 'c40', labelKey: 'msg.cpu.c40' },
              { code: 'c24', labelKey: 'msg.cpu.c24' },
            ],
          },
          {
            fieldId: 'f_fit',
            primitive: 'string',
            control: 'select',
            options: [
              { code: 's', labelKey: 'msg.lines.size.s' },
              {
                code: 'm',
                labelKey: 'msg.lines.size.m',
                availableWhen: '$it.f_details.f_processor == "c48"',
              },
            ],
          },
        ],
      },
    ];
    const diagnostic = refusal(board);
    expect(diagnostic.code).toBe('UNKNOWN_OPTION');
    expect(diagnostic.path).toBe('$.fields[7].fields[1].fields[1].options[1].availableWhen');
    expect(diagnostic.detail).toContain('compares field `f_processor` against `c48`');
    expect(diagnostic.suggestions).toContain('c40');
  });

  it('checks a closed code in a row of an array held inside a record', () => {
    const board = withOption(baseDocument(), 'f_size', 'm', {
      availableWhen: '$it.f_processor == "c48"',
    });
    const lines = (board['fields'] as Json[]).find((field) => field['fieldId'] === 'f_lines');
    if (lines === undefined) throw new Error('the fixture lost its array');
    (lines['fields'] as Json[]).push({
      fieldId: 'f_processor',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'c40', labelKey: 'msg.cpu.c40' },
        { code: 'c24', labelKey: 'msg.cpu.c24' },
      ],
    });

    const diagnostic = refusal(withLinesInRecord(board));
    expect(diagnostic.code).toBe('UNKNOWN_OPTION');
    expect(diagnostic.path).toBe('$.fields[7].fields[0].fields[1].options[1].availableWhen');
    expect(diagnostic.detail).toContain('compares field `f_processor` against `c48`');
    expect(diagnostic.suggestions).toContain('c40');
  });

  it.each(['$it', '$row'] as const)(
    'checks a reason select against an option field reached through %s in a record-held array row',
    (binder) => {
      const board = withOption(baseDocument(), 'f_size', 'm', {
        unavailableMessageKey: 'msg.lines.reason',
        unavailableParams: { processor: `${binder}.f_processor` },
      });
      const lines = (board['fields'] as Json[]).find((field) => field['fieldId'] === 'f_lines');
      if (lines === undefined) throw new Error('the fixture lost its array');
      (lines['fields'] as Json[]).push({
        fieldId: 'f_processor',
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'c40', labelKey: 'msg.cpu.c40' },
          { code: 'c24', labelKey: 'msg.cpu.c24' },
        ],
      });
      board['messages'] = {
        ...(board['messages'] as Json),
        'msg.lines.reason': {
          en: '{processor, select, c40 {40-core} c48 {48-core} other {Other}}',
        },
      };

      const diagnostic = refusal(withLinesInRecord(board));
      expect(diagnostic.code).toBe('MESSAGE_BINDING');
      expect(diagnostic.path).toBe(
        '$.fields[7].fields[0].fields[1].options[1].unavailableMessageKey',
      );
      expect(diagnostic.detail).toContain('`c48`');
      expect(diagnostic.detail).toContain('f_processor');
    },
  );
});

describe('the option codes an availability condition is keyed against', () => {
  it('keys a boolean domain, whose codes are the strings its control maps', () => {
    const schema = compiledOf(baseDocument());
    const option = optionOf(schema, 'f_gift', 'false');
    expect(option.code).toBe('false');
    expect(print(option.availableWhen)).toBe('f_gift == true');
  });

  it('keys a duration domain, whose codes are the whole amounts it offers', () => {
    const schema = compiledOf(baseDocument());
    const option = optionOf(schema, 'f_speed', 60);
    expect(option.code).toBe(60);
    expect(print(option.availableWhen)).toBe('duration_minutes(f_speed) > 30');
  });

  it('keys an integer domain without converting its codes to text', () => {
    const board = baseDocument();
    (board['fields'] as Json[]).push({
      fieldId: 'f_rating',
      primitive: 'integer',
      control: 'rating',
      options: [
        { code: 1, labelKey: 'msg.plan.bronze' },
        { code: 5, labelKey: 'msg.plan.gold', availableWhen: 'f_rating == 5' },
      ],
    });
    const schema = compiledOf(board);
    const option = optionOf(schema, 'f_rating', 5);
    expect(option.code).toBe(5);
    expect(print(option.availableWhen)).toBe('f_rating == 5');
  });

  it('refuses a condition that names a code its own domain does not declare', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', { availableWhen: 'f_cpu == "c48"' }),
    );
    expect(diagnostic.code).toBe('UNKNOWN_OPTION');
    expect(diagnostic.path).toBe('$.fields[2].options[1].availableWhen');
    expect(diagnostic.detail).toContain('compares field `f_cpu` against `c48`');
    expect(diagnostic.suggestions).toContain('c40');
  });

  it('refuses an integer condition that names a code the field does not declare', () => {
    const board = baseDocument();
    (board['fields'] as Json[]).push({
      fieldId: 'f_rating',
      primitive: 'integer',
      control: 'rating',
      options: [
        { code: 1, labelKey: 'msg.plan.bronze' },
        { code: 5, labelKey: 'msg.plan.gold', availableWhen: 'f_rating == 3' },
      ],
    });
    const diagnostic = refusal(board);
    expect(diagnostic.code).toBe('UNKNOWN_OPTION');
    expect(diagnostic.path).toBe('$.fields[8].options[1].availableWhen');
    expect(diagnostic.detail).toContain('compares field `f_rating` against `3`');
  });
});

describe('an option’s alternatives', () => {
  it('compiles through the same operation shapes a rule’s alternatives use', () => {
    const schema = compiledOf(baseDocument());
    const option = optionOf(schema, 'f_plan', 'gold');
    expect(option.suggests ?? []).toHaveLength(1);
    expect(alternativeAt(option, 0).labelKey).toBe('msg.alt.cpu');
    const operation = operationAt(option, 0, 0);
    expect(operation.kind).toBe('value');
    if (operation.kind !== 'value') throw new Error('the alternative lost its value write');
    expect(operation.ref).toEqual({ fieldId: 'f_cpu' });
    expect(print(operation.value)).toBe('"c40"');
  });

  it('refuses an alternative that writes a field the document does not declare', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', {
        suggests: [
          {
            labelKey: 'msg.alt.ram',
            operations: [{ kind: 'value', ref: { fieldId: 'f_cop' }, value: '"c40"' }],
          },
        ],
      }),
    );
    expect(diagnostic.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic.path).toBe('$.fields[2].options[1].suggests[0].operations[0].ref.fieldId');
    expect(diagnostic.detail).toContain('option `r128` of field `f_ram`');
    expect(diagnostic.detail).toContain('name a declared `fieldId`');
    expect(diagnostic.suggestions).toContain('f_cpu');
  });

  it('refuses an alternative that writes a field a compute owns', () => {
    const board = baseDocument();
    (board['fields'] as Json[]).push({
      fieldId: 'f_total',
      primitive: 'integer',
      control: 'integer',
    });
    (board['rules'] as Json[]).push({
      ruleId: 'r_total',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      evaluateOn: 'client',
      expr: 'f_cores * 2',
    });
    const diagnostic = refusal(
      withOption(board, 'f_ram', 'r128', {
        suggests: [
          {
            labelKey: 'msg.alt.ram',
            operations: [{ kind: 'value', ref: { fieldId: 'f_total' }, value: '1' }],
          },
        ],
      }),
    );
    expect(diagnostic.code).toBe('DUPLICATE_WRITER');
    expect(diagnostic.path).toBe('$.fields[2].options[1].suggests[0].operations[0].ref.fieldId');
    expect(diagnostic.detail).toContain('rule `r_total` produces');
    expect(diagnostic.detail).toContain('name a field the record supplies');
  });

  it('refuses an alternative that writes a code the target domain does not declare', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', {
        suggests: [
          {
            labelKey: 'msg.alt.cpu',
            operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: '"c48"' }],
          },
        ],
      }),
    );
    expect(diagnostic.code).toBe('UNKNOWN_OPTION');
    expect(diagnostic.path).toBe('$.fields[2].options[1].suggests[0].operations[0].value');
    expect(diagnostic.detail).toContain('alternative 1 of option `r128` of field `f_ram`');
    expect(diagnostic.detail).toContain('writes `c48` into field `f_cpu`');
    expect(diagnostic.suggestions).toContain('c40');
  });

  it('refuses an alternative whose value expression does not produce the target’s type', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', {
        suggests: [
          {
            labelKey: 'msg.alt.ram',
            operations: [{ kind: 'value', ref: { fieldId: 'f_cores' }, value: 'f_cpu' }],
          },
        ],
      }),
    );
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.path).toBe('$.fields[2].options[1].suggests[0].operations[0].value');
    expect(diagnostic.detail).toContain('produces string');
    expect(diagnostic.detail).toContain('whose primitive is integer');
    expect(diagnostic.detail).toContain('alternative 1 of option `r128` of field `f_ram`');
  });

  it('refuses an alternative label the catalogue does not declare', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', {
        suggests: [
          {
            labelKey: 'msg.alt.missing',
            operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: '"c40"' }],
          },
        ],
      }),
    );
    expect(diagnostic.code).toBe('UNRESOLVED_MESSAGE_KEY');
    expect(diagnostic.path).toBe('$.fields[2].options[1].suggests[0].labelKey');
    expect(diagnostic.detail).toContain('declare the key in `messages`');
  });

  it('refuses an interpolated alternative label, which has no parameter block', () => {
    const board = baseDocument();
    board['messages'] = {
      ...(board['messages'] as Json),
      'msg.alt.interpolated': { en: 'Use the alternative for {cores} cores' },
    };
    const diagnostic = refusal(
      withOption(board, 'f_ram', 'r128', {
        suggests: [
          {
            labelKey: 'msg.alt.interpolated',
            operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: '"c40"' }],
          },
        ],
      }),
    );
    expect(diagnostic.code).toBe('MESSAGE_BINDING');
    expect(diagnostic.path).toBe('$.fields[2].options[1].suggests[0].labelKey');
    expect(diagnostic.detail).toContain('declares no `params`');
    expect(diagnostic.detail).toContain('`cores`');
  });
});

describe('an availability member and the condition it belongs to', () => {
  const OPTION_PATH = '$.fields[2].options[1]';

  it('accepts every availability member together', () => {
    const board = withOption(baseDocument(), 'f_ram', 'r128', {
      unavailableWithheldMessageKey: 'msg.ram.reason.withheld',
      suggests: [
        {
          labelKey: 'msg.alt.ram',
          operations: [{ kind: 'value', ref: { fieldId: 'f_ram' }, value: '"r64"' }],
        },
      ],
    });
    const option = optionOf(compiledOf(board), 'f_ram', 'r128');
    expect(print(option.availableWhen)).toBe('f_cpu == "c40"');
    expect(option.unavailableMessageKey).toBe('msg.ram.reason');
    expect(print(option.unavailableParams?.['cores'])).toBe('f_cores');
    expect(option.unavailableWithheldMessageKey).toBe('msg.ram.reason.withheld');
    expect(option.suggests).toHaveLength(1);
  });

  it('accepts a condition without a declared reason, which a host states generically', () => {
    const board = withOption(baseDocument(), 'f_ram', 'r128', {
      availableWhen: 'f_cpu == "c40"',
      unavailableMessageKey: undefined,
      unavailableParams: undefined,
    });
    const option = optionOf(compiledOf(board), 'f_ram', 'r128');
    expect(print(option.availableWhen)).toBe('f_cpu == "c40"');
    expect(option.unavailableMessageKey).toBeUndefined();
  });

  it('refuses a reason that states nothing about when it applies', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', {
        availableWhen: undefined,
        unavailableParams: undefined,
      }),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe(OPTION_PATH);
    expect(diagnostic.keyword).toBe('dependentRequired');
    expect(diagnostic.detail).toContain('`unavailableMessageKey`');
    expect(diagnostic.detail).toContain('`availableWhen`');
  });

  it('refuses arguments that state nothing about when they apply', () => {
    const diagnostics = diagnosticsOf(
      withOption(baseDocument(), 'f_ram', 'r128', {
        availableWhen: undefined,
        unavailableMessageKey: undefined,
      }),
    );
    // `unavailableParams` names two companions; with neither present both are missing.
    expect(diagnostics).toHaveLength(2);
    for (const diagnostic of diagnostics) {
      expect(diagnostic.code).toBe('SCHEMA_INVALID');
      expect(diagnostic.path).toBe(OPTION_PATH);
      expect(diagnostic.detail).toContain('`unavailableParams`');
    }
    expect(diagnostics.map((diagnostic) => diagnostic.detail)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('`availableWhen`'),
        expect.stringContaining('`unavailableMessageKey`'),
      ]),
    );
  });

  it('refuses arguments with no sentence to fill', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', { unavailableMessageKey: undefined }),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe(OPTION_PATH);
    expect(diagnostic.detail).toContain('`unavailableParams`');
    expect(diagnostic.detail).toContain('`unavailableMessageKey`');
  });

  it('refuses an alternate that interpolates an argument it does not bind', () => {
    const board = withOption(baseDocument(), 'f_ram', 'r128', {
      unavailableWithheldMessageKey: 'msg.ram.reason.withheld',
    });
    board['messages'] = {
      ...(board['messages'] as Record<string, unknown>),
      'msg.ram.reason.withheld': { en: 'Withheld at {cores} cores.' },
    };
    const diagnostic = refusal(board);
    expect(diagnostic.code).toBe('MESSAGE_BINDING');
    expect(diagnostic.path).toBe(`${OPTION_PATH}.unavailableWithheldMessageKey`);
    expect(diagnostic.detail).toContain('declares no `params`');
  });

  it('refuses an alternate with no arguments to replace', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', {
        unavailableParams: undefined,
        unavailableWithheldMessageKey: 'msg.ram.reason.withheld',
      }),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe(OPTION_PATH);
    expect(diagnostic.keyword).toBe('dependentRequired');
    expect(diagnostic.detail).toContain('`unavailableWithheldMessageKey`');
    expect(diagnostic.detail).toContain('`unavailableParams`');
  });

  it('refuses an alternate beside an empty argument block', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', {
        unavailableParams: {},
        unavailableWithheldMessageKey: 'msg.ram.reason.withheld',
      }),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe(`${OPTION_PATH}.unavailableParams`);
    expect(diagnostic.keyword).toBe('minProperties');
  });

  it('refuses alternatives that no condition makes reachable', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', {
        availableWhen: undefined,
        unavailableMessageKey: undefined,
        unavailableParams: undefined,
        suggests: [
          {
            labelKey: 'msg.alt.cpu',
            operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: '"c40"' }],
          },
        ],
      }),
    );
    expect(diagnostic.code).toBe('SCHEMA_INVALID');
    expect(diagnostic.path).toBe(OPTION_PATH);
    expect(diagnostic.detail).toContain('`suggests`');
    expect(diagnostic.detail).toContain('`availableWhen`');
  });
});

describe('an availability declaration the compiler refuses', () => {
  it('refuses a condition that produces no outcome', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', { availableWhen: 'f_cpu' }),
    );
    expect(diagnostic.code).toBe('TYPE_MISMATCH');
    expect(diagnostic.path).toBe('$.fields[2].options[1].availableWhen');
    expect(diagnostic.detail).toContain('`availableWhen` on option `r128` of field `f_ram`');
    expect(diagnostic.detail).toContain('must produce a boolean outcome');
    expect(diagnostic.detail).toContain('produces string');
    expect(diagnostic.expected).toBe('boolean');
  });

  it('refuses a condition that reads a field the document does not declare', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', { availableWhen: 'f_cpus == "c40"' }),
    );
    expect(diagnostic.code).toBe('UNKNOWN_IDENTIFIER');
    expect(diagnostic.path).toBe('$.fields[2].options[1].availableWhen');
    expect(diagnostic.detail).toContain('f_cpus');
    expect(diagnostic.suggestions).toContain('f_cpu');
  });

  it('refuses a reason message the catalogue does not declare', () => {
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', { unavailableMessageKey: 'msg.ram.why' }),
    );
    expect(diagnostic.code).toBe('UNRESOLVED_MESSAGE_KEY');
    expect(diagnostic.path).toBe('$.fields[2].options[1].unavailableMessageKey');
    expect(diagnostic.detail).toContain('declare the key in `messages`');
  });

  it('refuses a reason message whose argument nothing binds, naming the block to fill', () => {
    // The option keeps its reason and drops the arguments, which is the declaration an author
    // reaches by writing the sentence first.
    const diagnostic = refusal(
      withOption(baseDocument(), 'f_ram', 'r128', { unavailableParams: undefined }),
    );
    expect(diagnostic.code).toBe('MESSAGE_BINDING');
    expect(diagnostic.path).toBe('$.fields[2].options[1].unavailableMessageKey');
    expect(diagnostic.detail).toContain('interpolates `cores`');
    expect(diagnostic.detail).toContain('option `r128` of field `f_ram` does not bind');
    expect(diagnostic.detail).toContain('`unavailableParams` holds one member');
  });

  it.each(['host', 'field'] as const)(
    'refuses availability on a field whose codes come from a %s `optionSource`',
    (kind) => {
      const board = baseDocument();
      const fields = board['fields'] as Json[];
      const ram = fields[2] as Json;
      fields[2] = {
        ...ram,
        optionSource:
          kind === 'host' ? { kind, sourceId: 's_memory' } : { kind, fieldId: 'f_memory_codes' },
      };
      if (kind === 'field') {
        fields.push({
          fieldId: 'f_memory_codes',
          primitive: 'array',
          control: 'multiselect',
          items: { primitive: 'string' },
          options: [
            { code: 'r64', labelKey: 'msg.ram.r64' },
            { code: 'r128', labelKey: 'msg.ram.r128' },
          ],
        });
      }
      const diagnostic = refusal(board);
      expect(diagnostic.code).toBe('SCHEMA_INVALID');
      expect(diagnostic.path).toBe('$.fields[2].optionSource');
      expect(diagnostic.detail).toContain('`availableWhen`');
      expect(diagnostic.detail).toContain(
        'availability and alternatives are a declaration about codes the document declares',
      );
      expect(diagnostic.detail).toContain('a dynamically sourced code has none to evaluate');
      expect(diagnostic.detail).toContain('remove `optionSource`');
    },
  );
});

describe('the table a condition reads', () => {
  /** One compiled declaration of the `t_codes` set table, so the document's pin can bind it. */
  function codesAtOne(): CompiledDatasetDeclaration {
    const compiled = compileDataset({
      format: 'json',
      text: JSON.stringify({
        tableId: 't_codes',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: ['c40', 'c24'],
      }),
    });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    return compiled.dataset.declaration;
  }

  /** The base document, with one option condition that reads the pinned table and no rule read. */
  function tableDocument(members?: Readonly<Record<string, unknown>>): Json {
    const board = baseDocument();
    board['datasets'] = [{ tableId: 't_codes', tableVersion: 1 }];
    board['rules'] = [];
    return withOption(
      board,
      'f_ram',
      'r128',
      members ?? {
        availableWhen: 'in_set(t_codes, f_cpu)',
        unavailableMessageKey: undefined,
        unavailableParams: undefined,
      },
    );
  }

  it.each([['server'], ['client']] as const)(
    'pins the table a %s artifact’s condition reads',
    (target) => {
      // The condition is evaluated on the device whichever tier the artifact was packaged for, so
      // the table it names is reachable there and the artifact has to carry its bytes.
      const declaration = codesAtOne();
      const result = compile(JSON.stringify(tableDocument()), {
        target,
        datasets: [declaration],
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.schema.datasets).toEqual([
        { tableId: 't_codes', tableVersion: 1, sha256: declaration.sha256 },
      ]);
    },
  );

  it('refuses a condition reading a pinned table the caller supplied no declaration for', () => {
    const diagnostics = ((): readonly SchemaDiagnostic[] => {
      const result = compile(JSON.stringify(tableDocument()));
      return result.ok ? [] : result.diagnostics;
    })();
    // The condition itself refuses first, because the compile types it against the table it
    // names; the pin gap is never the first thing an author has to repair.
    expect(diagnostics.map((entry) => entry.code)).toContain('DATASET_DECLARATION_MISSING');
    expect(diagnostics[0]?.path).toBe('$.fields[2].options[1].availableWhen');
  });

  it.each([
    [
      'an unavailable reason argument',
      {
        availableWhen: 'f_cores >= 8',
        unavailableMessageKey: 'msg.ram.reason',
        unavailableParams: { cores: 'in_set(t_codes, f_cpu)' },
      },
    ],
    [
      'an option alternative',
      {
        availableWhen: 'f_cores >= 8',
        unavailableMessageKey: undefined,
        unavailableParams: undefined,
        suggests: [
          {
            labelKey: 'msg.alt.ram',
            operations: [
              {
                kind: 'value',
                ref: { fieldId: 'f_gift' },
                value: 'in_set(t_codes, f_cpu)',
              },
            ],
          },
        ],
      },
    ],
  ] as const)('pins a table read only by %s', (_slot, members) => {
    const declaration = codesAtOne();
    const result = compile(JSON.stringify(tableDocument(members)), {
      datasets: [declaration],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.datasets).toEqual([
      { tableId: 't_codes', tableVersion: 1, sha256: declaration.sha256 },
    ]);
  });
});

describe('an availability answer a binding cannot carry', () => {
  it('refuses a condition on a member of a nested array', () => {
    // A row of a nested array needs two keys to name, and v1 states one, so the device could not
    // key this answer to a row: the declaration is refused rather than compiled into a condition
    // no evaluation reaches.
    const diagnostic = refusal(withNestedLines(baseDocument()));
    expect(diagnostic.code).toBe('INVALID_RULE_SCOPE');
    expect(diagnostic.path).toBe('$.fields[7].fields[1].fields[1].options[1].availableWhen');
    expect(diagnostic.detail).toContain('`f_lines`');
    expect(diagnostic.detail).toContain('addresses no row of a nested array');
    expect(diagnostic.detail).toContain('state the condition on a member of a top-level array');
  });

  it('refuses a condition on the options of an array that itself sits in a row', () => {
    // A nested array's rows each hold their own domain, and the runtime keys an availability
    // answer by one row key: the outer row does not name which inner row the answer belongs to.
    const diagnostic = refusal(withNestedArrayOptions(baseDocument()));
    expect(diagnostic.code).toBe('INVALID_RULE_SCOPE');
    expect(diagnostic.path).toBe('$.fields[8].fields[1].options[1].availableWhen');
    expect(diagnostic.detail).toContain('an array whose rows each hold their own domain');
    expect(diagnostic.detail).toContain('state the condition on a member of a top-level array');
  });
});

describe('an option that declares no availability', () => {
  it('keeps the members it always carried and no others', () => {
    const schema = compiledOf(withoutAvailability(baseDocument()));
    for (const fieldId of ['f_cpu', 'f_ram', 'f_plan', 'f_gift', 'f_size']) {
      for (const option of fieldOf(schema, fieldId).options ?? []) {
        expect(Object.keys(option).sort()).toEqual(['code', 'labelKey']);
      }
    }
    const emitted = JSON.stringify(schema);
    for (const member of AVAILABILITY_MEMBERS) expect(emitted).not.toContain(member);
  });

  it('keeps the declaration alive when its condition is the only reference to a field', () => {
    const board = baseDocument();
    // `f_cores` is placed by no layout node, so the one option condition is the only consumer the
    // declaration has.
    board['layout'] = (board['layout'] as Json[]).filter((node) => node['fieldId'] !== 'f_cores');
    const result = compile(JSON.stringify(board));
    expect(result.ok).toBe(true);
    expect(result.warnings.filter((warning) => warning.code === 'UNUSED_FIELD')).toEqual([]);
    const withoutCondition = compile(JSON.stringify(withoutAvailability(board)));
    expect(
      withoutCondition.warnings.some(
        (warning) => warning.code === 'UNUSED_FIELD' && warning.path === '$.fields[1]',
      ),
    ).toBe(true);
  });

  it('keeps a declaration alive when only an option alternative writes it', () => {
    const board = withoutAvailability(baseDocument());
    board['rules'] = [];
    board['layout'] = (board['layout'] as Json[]).filter((node) => node['fieldId'] !== 'f_cpu');
    const withWrite = withOption(board, 'f_ram', 'r128', {
      availableWhen: 'f_cores >= 8',
      suggests: [
        {
          labelKey: 'msg.alt.cpu',
          operations: [{ kind: 'value', ref: { fieldId: 'f_cpu' }, value: '"c40"' }],
        },
      ],
    });
    const result = compile(JSON.stringify(withWrite));
    expect(result.ok).toBe(true);
    expect(
      result.warnings.some(
        (warning) => warning.code === 'UNUSED_FIELD' && warning.path === '$.fields[0]',
      ),
    ).toBe(false);
    const withoutWrite = compile(JSON.stringify(board));
    expect(
      withoutWrite.warnings.some(
        (warning) => warning.code === 'UNUSED_FIELD' && warning.path === '$.fields[0]',
      ),
    ).toBe(true);
  });
});
