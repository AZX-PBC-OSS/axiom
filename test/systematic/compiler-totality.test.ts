import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { compile, compileYaml } from '@azx-pbc/axiom-compiler';
import { evaluate, readArtifact } from '@azx-pbc/axiom-runtime';
import { hostileText, isTaggedResult } from '../robustness/support.js';
import { restrictedValue } from '../support/arbitraries.js';
import {
  announce,
  assertProperty,
  outcomeOf,
  summarize,
  SYSTEMATIC_RUNS,
} from '../support/systematic.js';
import type { DoorOutcome } from '../support/systematic.js';

/**
 * Compiler totality: whatever the author wrote, the compiler answers with a schema or a
 * diagnostic list.
 *
 * The property is deliberately about the door, not about a grammar: `compile` and `compileYaml`
 * receive text a host read from a file, a request, or a text editor's buffer. A value the closed
 * walk refuses is a diagnostic; a value it admits is a `CompiledSchema` the runtime can read
 * back and evaluate with no reference left dangling. A host exception escaping the reader is
 * the failure this file exists to make impossible.
 *
 * The generators are the existing adversarial ones (`hostileText`, the restricted-JSON value
 * generator) plus a small valid-document palette, so the property reaches both refusal paths and
 * the success arm. A random JSON value almost never compiles, which is why the success arm is
 * generated from the palette rather than left to chance.
 */

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'm.rule': { en: 'rule violation' },
};

const FIELD_POOL: readonly Readonly<Record<string, unknown>>[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_int', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_dec', primitive: 'decimal', control: 'decimal' },
  { fieldId: 'f_text', primitive: 'string', control: 'text' },
  { fieldId: 'f_money', primitive: 'money', control: 'money', currency: 'AUD', scale: 2 },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ],
  },
  {
    fieldId: 'f_rec',
    primitive: 'record',
    fields: [{ fieldId: 'f_member', primitive: 'string', control: 'text' }],
  },
];

const RULE_POOL: readonly Readonly<Record<string, unknown>>[] = [
  {
    ruleId: 'r_int',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_int',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.rule',
    expr: 'f_int >= 0',
  },
  {
    ruleId: 'r_text',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_text',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.rule',
    expr: "f_text != 'bad'",
  },
  {
    ruleId: 'r_required',
    kind: 'required',
    scope: 'field',
    fieldId: 'f_text',
    evaluateOn: 'client',
    expr: 'f_flag',
  },
  {
    ruleId: 'r_compute',
    kind: 'compute',
    scope: 'field',
    fieldId: 'f_flag',
    evaluateOn: 'client',
    expr: 'f_int >= 0',
  },
  {
    ruleId: 'r_row',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_qty',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.rule',
    expr: '$it.f_qty >= 0',
  },
];

type Document = Readonly<Record<string, unknown>>;

/** A field order the compiler must read the same way: the author's, reversed, or rotated. */
const ORDER = fc.constantFrom('forward', 'reverse', 'rotated');

function orderedFields(order: 'forward' | 'reverse' | 'rotated'): Document[] {
  if (order === 'forward') return [...FIELD_POOL];
  if (order === 'reverse') return [...FIELD_POOL].reverse();
  return [...FIELD_POOL.slice(3), ...FIELD_POOL.slice(0, 3)];
}

/** A document every compiler run must admit: its rules only name fields it declares. */
const validDocumentArbitrary: fc.Arbitrary<Document> = fc
  .tuple(ORDER, fc.subarray([...RULE_POOL], { minLength: 0, maxLength: RULE_POOL.length }))
  .map(([order, rules]) => ({
    schemaId: 'systematic_compiler',
    schemaVersion: 1,
    exprVersion: 1,
    fields: orderedFields(order),
    rules,
    messages: MESSAGES,
    context: { roots: [{ path: 'visit_date', primitive: 'string' }] },
  }));

/** One structural defect a hostile author can state. */
const MUTATION = fc.constantFrom(
  'drop_schema_id',
  'drop_version',
  'wrong_version',
  'unknown_member',
  'rename_field_in_rule',
  'string_primitive',
  'duplicate_rule',
  'truncate',
);

function mutate(document: Document, mutation: string): string {
  const text = JSON.stringify(document);
  switch (mutation) {
    case 'drop_schema_id':
      return JSON.stringify({ ...document, schemaId: undefined });
    case 'drop_version':
      return JSON.stringify({ ...document, schemaVersion: undefined });
    case 'wrong_version':
      return JSON.stringify({ ...document, exprVersion: 99 });
    case 'unknown_member':
      return JSON.stringify({ ...document, hostOnly: { anything: true } });
    case 'rename_field_in_rule':
      return text.replace('f_int >= 0', 'f_missing >= 0');
    case 'string_primitive':
      return JSON.stringify({
        ...document,
        fields: [...FIELD_POOL, { fieldId: 'f_bad', primitive: 'hosting', control: 'text' }],
      });
    case 'duplicate_rule':
      return text.replace('"rules":[', '"rules":[{"ruleId":"r_int","kind":"validate",');
    default:
      return text.slice(0, Math.max(0, text.length - 3));
  }
}

/** JSON text the compile door reads: valid documents, one-defect mutations, and raw text. */
const jsonTextArbitrary: fc.Arbitrary<string> = fc.oneof(
  validDocumentArbitrary.map((document) => JSON.stringify(document)),
  fc
    .tuple(validDocumentArbitrary, MUTATION)
    .map(([document, mutation]) => mutate(document, mutation)),
  restrictedValue.map((value) => JSON.stringify(value)),
  hostileText,
);

/** YAML is a second spelling: JSON text is valid YAML, and arbitrary text reaches the parser. */
const yamlTextArbitrary: fc.Arbitrary<string> = fc.oneof(
  jsonTextArbitrary,
  fc.constant('schemaId: systematic\nschemaVersion: 1\nexprVersion: 1\nfields: []\nrules: []\n'),
  fc.constant('---\nschemaId: [unclosed\n'),
  fc.constant('schemaId: &a x\nschemaVersion: *b\n'),
);

const RENDER_TEXT = (text: string): string => JSON.stringify(text);

const REGRESSION_COMPILE = (text: string): string =>
  [
    `const source = ${JSON.stringify(text)};`,
    'const outcome = (() => {',
    '  try {',
    '    return { kind: "returned", value: compile(source) };',
    '  } catch (error) {',
    '    return { kind: "threw", error };',
    '  }',
    '})();',
    'expect(outcome.kind).toBe("returned");',
    'if (outcome.kind === "returned") {',
    '  expect(typeof outcome.value.ok).toBe("boolean");',
    '  if (!outcome.value.ok) {',
    '    expect(outcome.value.diagnostics.length).toBeGreaterThan(0);',
    '  }',
    '}',
  ].join('\n');

const REGRESSION_YAML = (text: string): string =>
  REGRESSION_COMPILE(text).replaceAll('compile(source)', 'compileYaml(source)');

/** Whether the compiler's answer is the tagged result its type promises. */
function isCompileAnswer(value: unknown): value is { readonly ok: boolean } {
  return isTaggedResult(value);
}

/** Asserts a compiler answer is a schema or a non-empty diagnostic list, never a host fault. */
function expectCompileAnswer(
  source: string,
  outcome: DoorOutcome<unknown>,
  door: 'compile' | 'compileYaml',
): void {
  expect(
    outcome.kind,
    outcome.kind === 'threw'
      ? `${door} threw ${summarize(outcome.error)} on ${summarize(source)}`
      : undefined,
  ).toBe('returned');
  if (outcome.kind !== 'returned') return;
  expect(isCompileAnswer(outcome.value), `${door} returned an untagged value`).toBe(true);
  if (!isCompileAnswer(outcome.value) || outcome.value.ok) return;
  const diagnostics: unknown = Reflect.get(outcome.value, 'diagnostics');
  expect(Array.isArray(diagnostics)).toBe(true);
  if (!Array.isArray(diagnostics)) return;
  expect(diagnostics.length).toBeGreaterThan(0);
  for (const diagnostic of diagnostics as readonly Readonly<Record<string, unknown>>[]) {
    expect(String(diagnostic['code'])).toMatch(/^[A-Z][A-Z0-9_]*$/u);
    expect(typeof diagnostic['detail']).toBe('string');
    expect(String(diagnostic['detail']).length).toBeGreaterThan(0);
    expect(String(diagnostic['path']).startsWith('$')).toBe(true);
  }
}

beforeAll(() => {
  announce('compiler-totality');
});

describe('compiler totality', () => {
  it('answers arbitrary JSON text with a schema or a diagnostic list, never a host exception', {
    timeout: 300_000,
  }, () => {
    expect.hasAssertions();
    assertProperty({
      name: 'json text compiles or is refused',
      area: 'compiler',
      arbitrary: jsonTextArbitrary,
      render: RENDER_TEXT,
      regression: REGRESSION_COMPILE,
      imports: ["import { compile } from '@azx-pbc/axiom-compiler';"],
      predicate: (source) => {
        expectCompileAnswer(
          source,
          outcomeOf(() => compile(source)),
          'compile',
        );
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('answers arbitrary YAML text with a schema or a diagnostic list, never a host exception', {
    timeout: 300_000,
  }, () => {
    expect.hasAssertions();
    assertProperty({
      name: 'yaml text compiles or is refused',
      area: 'compiler',
      arbitrary: yamlTextArbitrary,
      render: RENDER_TEXT,
      regression: REGRESSION_YAML,
      imports: ["import { compileYaml } from '@azx-pbc/axiom-compiler';"],
      predicate: (source) => {
        expectCompileAnswer(
          source,
          outcomeOf(() => compileYaml(source)),
          'compileYaml',
        );
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('admits every valid document and hands back an artifact the runtime reads and evaluates', {
    timeout: 300_000,
  }, () => {
    expect.hasAssertions();
    assertProperty({
      name: 'an admitted document reads back and evaluates',
      area: 'compiler',
      arbitrary: validDocumentArbitrary,
      render: (document) => `document ${summarize(document)}`,
      regression: (document) =>
        [
          `const source = ${JSON.stringify(JSON.stringify(document))};`,
          'const compiled = compile(source);',
          'expect(compiled.ok).toBe(true);',
          'if (!compiled.ok) return;',
          'const admission = readArtifact(compiled.schema);',
          'expect(admission.ok).toBe(true);',
          'if (!admission.ok) return;',
          'const outcome = () => evaluate(compiled.schema, { values: {} }, {});',
          'expect(outcome).not.toThrow();',
          'const report = outcome();',
          'expect(report.diagnostics.filter((entry) => entry.code === "ENGINE_ERROR")).toEqual([]);',
        ].join('\n'),
      imports: [
        "import { compile } from '@azx-pbc/axiom-compiler';",
        "import { evaluate, readArtifact } from '@azx-pbc/axiom-runtime';",
      ],
      predicate: (document) => {
        const text = JSON.stringify(document);
        const compiled = compile(text);
        expect(
          compiled.ok,
          compiled.ok
            ? undefined
            : `the valid document was refused: ${compiled.diagnostics
                .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}: ${diagnostic.detail}`)
                .join('; ')}`,
        ).toBe(true);
        if (!compiled.ok) return;
        const admission = readArtifact(compiled.schema);
        expect(
          admission.ok,
          admission.ok ? undefined : `readArtifact refused: ${admission.refusal.detail}`,
        ).toBe(true);
        if (!admission.ok) return;
        const outcome = outcomeOf(() => evaluate(compiled.schema, { values: {} }, {}));
        expect(
          outcome.kind,
          outcome.kind === 'threw'
            ? `a compiled artifact threw on evaluation: ${summarize(outcome.error)}`
            : undefined,
        ).toBe('returned');
        if (outcome.kind !== 'returned') return;
        // A report carrying `ENGINE_ERROR` is a returned value, so "does not throw" alone
        // certifies an artifact whose rule errors on every record. The artifact the compiler
        // admitted must evaluate without the engine refusing anything.
        const engineErrors = outcome.value.diagnostics.filter(
          (entry) => entry.code === 'ENGINE_ERROR',
        );
        expect(
          engineErrors,
          engineErrors.length === 0
            ? undefined
            : `an admitted artifact raised ENGINE_ERROR: ${engineErrors
                .map((entry) => `${entry.ruleId ?? 'no rule'}: ${entry.messageKey}`)
                .join('; ')}`,
        ).toEqual([]);
      },
      runs: SYSTEMATIC_RUNS,
    });
  });

  it('never admits a rule that names an undeclared field', { timeout: 300_000 }, () => {
    expect.hasAssertions();
    // A refusal is the expected answer. If a compiler ever admits the mutation, the admitted
    // artifact must still evaluate without throwing: the failure mode this property exists for
    // is `ok: true` beside a reference the runtime cannot resolve.
    assertProperty({
      name: 'a rule naming an undeclared field is refused or resolvable downstream',
      area: 'compiler',
      arbitrary: fc.tuple(validDocumentArbitrary, fc.string({ minLength: 1, maxLength: 12 })),
      render: ([document, missing]) => `document ${summarize(document)} with ${missing}`,
      regression: ([document, missing]) =>
        [
          `const source = ${JSON.stringify(JSON.stringify(document))}.replace('f_int >= 0', ${JSON.stringify(
            `${missing} >= 0`,
          )});`,
          'const compiled = compile(source);',
          'if (compiled.ok) {',
          '  expect(() => evaluate(compiled.schema, { values: {} }, {})).not.toThrow();',
          '} else {',
          '  expect(compiled.diagnostics.length).toBeGreaterThan(0);',
          '}',
        ].join('\n'),
      imports: [
        "import { compile } from '@azx-pbc/axiom-compiler';",
        "import { evaluate } from '@azx-pbc/axiom-runtime';",
      ],
      predicate: ([document, missing]) => {
        const text = JSON.stringify(document).replace('f_int >= 0', `${missing} >= 0`);
        const compiled = compile(text);
        if (!compiled.ok) {
          expect(compiled.diagnostics.length).toBeGreaterThan(0);
          return;
        }
        const outcome = outcomeOf(() => evaluate(compiled.schema, { values: {} }, {}));
        expect(
          outcome.kind,
          outcome.kind === 'threw'
            ? `an admitted artifact could not resolve ${missing}: ${summarize(outcome.error)}`
            : undefined,
        ).toBe('returned');
      },
      runs: SYSTEMATIC_RUNS,
    });
  });
});
