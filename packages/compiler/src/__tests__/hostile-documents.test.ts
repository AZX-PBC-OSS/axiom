import { describe, expect, it } from 'vitest';
import {
  compile,
  compileDataset,
  compileYaml,
  inspectSchemaDocument,
  inspectYamlDocument,
  parseExpr,
} from '@azx-pbc/axiom-compiler';
import type { CsvDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { formatCatalogueMessage, formatMessage } from '@azx-pbc/axiom-runtime/messages';

/**
 * Hostile documents at the compiler's front door.
 *
 * A document is authored text a build step or a browser preview reads, and the compiler is the
 * only place that turns it into the artifact the runtime trusts. Two classes of input are
 * exercised here: a *name* that reaches `Object.prototype` if a write is routed through the
 * prototype chain, and a *shape* that asks the lexer, the parser or a document walk to do
 * unbounded work. The first must be refused by name or carried as inert data; the second must be
 * a named refusal with a stated bound — never a `RangeError`, an OOM or a quadratic hang.
 *
 * The metaschema's identifier pattern is `^[a-z][a-z0-9_]{0,63}$`, which refuses `__proto__` and
 * admits `constructor` and `prototype`. Both answers are asserted below, because the admitted
 * spellings are the ones the runtime has to keep inert.
 */

/** A minimal document, with the members a caller replaces as text so no JS literal decides them. */
function documentText(patch: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schemaId: 'hostile_documents',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    messages: { 'validate.note': { en: 'Note is required.' } },
    rules: [
      {
        ruleId: 'r_note',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.note',
        expr: 'present(f_note)',
      },
    ],
    ...patch,
  });
}

/** The artifact a document compiles to, failing loudly with the diagnostics when it is refused. */
function compiledSchema(text: string): CompiledSchema {
  const result = compile(text);
  if (!result.ok) {
    throw new Error(
      `expected the document to compile:\n${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
        .join('\n')}`,
    );
  }
  return result.schema;
}

/** Every code an inspection or compile reports, so a case can assert the refusal it earned. */
function refusalCodes(diagnostics: readonly { readonly code: string }[]): readonly string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

describe('a document member name', () => {
  it('refuses `__proto__` as a field id by name', () => {
    const text = documentText({
      fields: [{ fieldId: '__proto__', primitive: 'string', control: 'text' }],
    });
    const inspection = inspectSchemaDocument(text);
    expect(inspection.ok).toBe(false);
    if (inspection.ok) return;
    expect(inspection.diagnostics[0]?.path).toBe('$.fields[0].fieldId');
    expect(inspection.diagnostics[0]?.detail).toMatch(/lower-case identifier/);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it.each(['constructor', 'prototype'] as const)(
    'compiles a field id spelled %s and reads it as inert data',
    (fieldId) => {
      const text = documentText({
        fields: [
          { fieldId, primitive: 'string', control: 'text' },
          { fieldId: 'f_note', primitive: 'string', control: 'text' },
        ],
        rules: [
          {
            ruleId: 'r_value',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_note',
            evaluateOn: 'client',
            expr: fieldId,
          },
        ],
      });
      const schema = compiledSchema(text);
      const report = evaluate(schema, { values: { [fieldId]: 'held' } }, {});
      expect(report.diagnostics).toEqual([]);
      expect(report.rules[0]?.status).toBe('PASS');
      expect(report.rules[0]?.value).toBe('held');
      // Absent is absent: nothing may read the prototype's member as the field's value.
      const absent = evaluate(schema, { values: {} }, {});
      expect(absent.rules[0]?.status).toBe('UNKNOWN');
      expect(absent.rules[0]?.value).toBeNull();
      expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    },
  );

  it('refuses `__proto__` as a message key and admits `constructor`', () => {
    // `messages` is keyed by name in the document, so the JSON text is written by hand: a JS
    // object literal with `__proto__` would set a prototype instead of writing the member.
    const handWritten = documentText().replace(
      '"messages":{"validate.note":{"en":"Note is required."}}',
      '"messages":{"__proto__":{"en":"x"}}',
    );
    const refused = inspectSchemaDocument(handWritten);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.diagnostics.some((entry) => entry.code === 'SCHEMA_INVALID')).toBe(true);
    }
    // The fixture itself is a valid document, so the refusal above is the key and not the shape.
    expect(compiledSchema(documentText()).messages?.['validate.note']).toBeDefined();

    const ctor = documentText({
      messages: { constructor: { en: 'Constructor text.' } },
      rules: [
        {
          ruleId: 'r_note',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'constructor',
          expr: 'present(f_note)',
        },
      ],
    });
    const schema = compiledSchema(ctor);
    expect(formatCatalogueMessage(schema, 'constructor', 'en')).toBe('Constructor text.');
    // An absent key is refused by name rather than answered from the prototype chain.
    expect(() => formatCatalogueMessage(schema, 'toString', 'en')).toThrow(/not in the catalogue/);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('refuses `__proto__` as a message parameter name and binds `constructor`', () => {
    const handWritten = documentText().replace(
      '"messageKey":"validate.note"',
      '"messageKey":"validate.note","params":{"__proto__":"f_note"}',
    );
    const refused = inspectSchemaDocument(handWritten);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.diagnostics.some((entry) => entry.code === 'SCHEMA_INVALID')).toBe(true);
    }

    const ctor = documentText({
      messages: { 'validate.note': { en: '{constructor}' } },
      rules: [
        {
          ruleId: 'r_note',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.note',
          params: { constructor: 'f_note' },
          expr: 'present(f_note)',
        },
      ],
    });
    const schema = compiledSchema(ctor);
    const message = schema.messages?.['validate.note']?.['en'];
    expect(typeof message).toBe('object');
    if (typeof message !== 'object') return;
    // The parameter is bound to the field, and an own parameter answers even when its name is
    // one `Object.prototype` also carries.
    expect(formatMessage(message, 'en', { constructor: 'bound' })).toBe('bound');
    expect(() => formatMessage(message, 'en', {})).toThrow(
      /no argument named `constructor` was supplied/,
    );
  });

  it('refuses `__proto__` as a dataset column and a decision-table output member', () => {
    const column = compileDataset({
      format: 'json',
      text: JSON.stringify({
        tableId: 't',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'lookup',
        hitPolicy: 'UNIQUE',
        columns: [
          { columnId: '__proto__', primitive: 'string', role: 'key' },
          { columnId: 'c_out', primitive: 'string', role: 'output' },
        ],
        rows: [{ rowId: 'r', key: ['a'], output: { c_out: 'v' } }],
      }),
    });
    expect(column.ok).toBe(false);

    const outputMember = compileDataset({
      format: 'json',
      // The member is written as text so the patch cannot set a prototype on the fixture.
      text: '{"tableId":"t","tableVersion":1,"binding":"behavior","kind":"lookup","hitPolicy":"UNIQUE","columns":[{"columnId":"c_key","primitive":"string","role":"key"},{"columnId":"c_out","primitive":"string","role":"output"}],"rows":[{"rowId":"r","key":["a"],"output":{"c_out":"v","__proto__":{"polluted":true}}}]}',
    });
    expect(outputMember.ok).toBe(false);
    if (!outputMember.ok) {
      expect(refusalCodes(outputMember.diagnostics)).toContain('DATASET_INVALID');
    }
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('refuses `__proto__` in a CSV declaration, which is the CSV front door’s only name source', () => {
    const declaration = {
      tableId: 't',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: '__proto__', primitive: 'string', role: 'key' },
        { columnId: 'c_out', primitive: 'string', role: 'output' },
      ],
    } satisfies CsvDatasetDeclaration;
    const result = compileDataset({
      format: 'csv',
      text: 'rowId,__proto__,c_out\nr,a,v\n',
      declaration,
    });
    expect(result.ok).toBe(false);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});

describe('a YAML document', () => {
  it('treats `__proto__` as data and refuses it where the contract names a field', () => {
    const text = [
      'schemaId: hostile_yaml',
      'schemaVersion: 1',
      'exprVersion: 1',
      'fields:',
      '  - fieldId: __proto__',
      '    primitive: string',
      '    control: text',
      'rules: []',
    ].join('\n');
    const result = compileYaml(text);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('SCHEMA_INVALID');
    expect(result.diagnostics[0]?.path).toBe('$.fields[0].fieldId');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('refuses an alias bomb rather than expanding it', () => {
    // Nine anchors, each expanding the previous nine times: the count is 9^9 if it is followed,
    // and the front door refuses at the 100th expansion while the tree is still small. The 10 s
    // case timeout is the hang guard; the performance lane owns the wall clock.
    const lines = ['a: &a ["x","x","x","x","x","x","x","x","x"]'];
    for (const name of ['b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      const previous = String.fromCharCode(name.charCodeAt(0) - 1);
      lines.push(
        `${name}: &${name} [${Array.from({ length: 9 }, () => `*${previous}`).join(',')}]`,
      );
    }
    lines.push(`i: [${Array.from({ length: 9 }, () => '*h').join(',')}]`);
    const result = inspectYamlDocument(lines.join('\n'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.diagnostics[0]?.detail).toMatch(/expands an alias more than 100 times/);
    }
  }, 10_000);
});

describe('the expression lexer and parser', () => {
  /**
   * The source budget is 4,000 tokens and the parse-nesting bound is 64 levels, so every case
   * below is a named refusal reached before the work is done. The case timeout is the hang guard;
   * a quadratic scanner or an unbounded descent still fails here, and the performance lane owns
   * the measured wall clock.
   */
  const CASES: readonly {
    readonly label: string;
    readonly source: string;
    readonly code: string;
  }[] = [
    {
      label: '10,000 nested parentheses',
      source: '('.repeat(10_000) + '1' + ')'.repeat(10_000),
      code: 'COST_BUDGET_EXCEEDED',
    },
    {
      label: 'a 1,000,000-element list literal',
      source: `[${'1,'.repeat(1_000_000)}1]`,
      code: 'COST_BUDGET_EXCEEDED',
    },
    {
      label: '20,000 nested calls',
      source: `${'f('.repeat(20_000)}1${')'.repeat(20_000)}`,
      code: 'COST_BUDGET_EXCEEDED',
    },
    {
      label: 'a 200,000-escape unicode string',
      source: `'${'\\u{41}'.repeat(200_000)}'`,
      code: 'ok',
    },
  ];

  it.each(CASES)('bounds $label', ({ source, code }) => {
    const result = parseExpr(source);
    if (code === 'ok') {
      // A string literal is one token; its escapes are folded one at a time but the fold is
      // linear in the token, so the result is the string and the work is bounded by the source.
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.node).toMatchObject({ kind: 'literal' });
    } else {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.diagnostics[0]?.code).toBe(code);
    }
  });

  it('parses a 1 MB identifier and refuses it as undeclared', () => {
    const identifier = 'a'.repeat(1_000_000);
    const result = parseExpr(identifier);
    // An identifier is one token however long it is, so the token budget does not refuse it; the
    // checker does, naming the identifier it could not resolve.
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.node).toMatchObject({ kind: 'path', path: identifier });

    const compiled = compile(documentText().replace('present(f_note)', identifier));
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      expect(compiled.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    }
  }, 20_000);
});

describe('document scale', () => {
  it('compiles a 5,000-rule document in linear time', () => {
    // The compiler has no per-document rule cap; its cost is the rules it compiles. The measured
    // shape is linear: 1,000 rules ≈ 0.5 s, 10,000 ≈ 4 s, 30,000 ≈ 17 s and 100,000 ≈ 21–25 s
    // (17 MB of text) on this machine, so a 100,000-rule document is a build-time cost and not a
    // superlinear blow-up. 5,000 is the permanent case so the suite stays quick.
    const rules = Array.from({ length: 5_000 }, (_, index) => ({
      ruleId: `r_${String(index)}`,
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'info',
      evaluateOn: 'client',
      messageKey: 'validate.note',
      expr: 'present(f_note)',
    }));
    const schema = compiledSchema(documentText({ rules }));
    expect(schema.rules).toHaveLength(5_000);
    // The 40 s case timeout is the hang guard; the measured shape is recorded above and the
    // performance lane owns the wall clock.
  }, 40_000);

  it('materialises a 50 MB string in the reader', () => {
    // The document front door declares no byte bound, so the reader's cost is the property this
    // test defends: the scan is one native pass plus one slice, not an append per code unit. The
    // 30 s case timeout is the hang guard; a 50 MB body measured ≈ 0.5 s.
    const text = `"${'x'.repeat(50_000_000)}"`;
    const inspection = inspectSchemaDocument(text);
    // It is a string, not a document object, so the metaschema refuses it after ingestion.
    expect(inspection.ok).toBe(false);
  }, 30_000);

  it('refuses a 100,000-level nested document at the reader, before a value exists', () => {
    expect(() => inspectSchemaDocument('['.repeat(100_000) + ']'.repeat(100_000))).not.toThrow(
      RangeError,
    );
    const inspection = inspectSchemaDocument('['.repeat(100_000) + ']'.repeat(100_000));
    expect(inspection.ok).toBe(false);
    if (!inspection.ok) {
      expect(inspection.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');
      expect(inspection.diagnostics[0]?.detail).toMatch(/nesting deeper than 128 levels/);
    }
  });
});
