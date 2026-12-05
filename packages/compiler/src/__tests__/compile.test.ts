import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalizeRestricted, evaluate } from '@azx-pbc/axiom-runtime';
import type { EvaluationEnv, EvaluationInput } from '@azx-pbc/axiom-runtime';
import { checkSchema, compile } from '@azx-pbc/axiom-compiler';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const corpusDir = path.join(repoRoot, 'spec/corpus/walking-skeleton');
const fixturesDir = path.join(repoRoot, 'spec/metaschema/fixtures');

async function readText(file: string): Promise<string> {
  return readFile(file, 'utf8');
}

/**
 * Replaces exactly one occurrence. Throwing when the anchor is gone keeps a test from
 * silently asserting on an unmodified document after the corpus or a fixture changes.
 */
function replaceOnce(source: string, from: string, to: string): string {
  const index = source.indexOf(from);
  if (index === -1) throw new Error(`the replacement anchor is not in the document: ${from}`);
  if (source.indexOf(from, index + from.length) !== -1) {
    throw new Error(`the replacement anchor is not unique: ${from}`);
  }
  return `${source.slice(0, index)}${to}${source.slice(index + from.length)}`;
}

/** The walking-skeleton schema as committed, in the compiled form the corpus ships. */
async function basicSchema(): Promise<string> {
  return readText(path.join(corpusDir, 'basic.schema.json'));
}

function messageKeys(diagnostics: readonly { code: string; path: string }[]): readonly string[] {
  return diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`);
}

/** The expression the minimal document's one rule carries unless a test replaces it. */
const MINIMAL_EXPR = {
  kind: 'compare',
  op: '>=',
  args: [
    { kind: 'path', path: 'f_amount' },
    { kind: 'literal', domain: 'decimal', value: '0' },
  ],
};

/**
 * A minimal compiled-form document: one field per scalar primitive a vector can spell, a
 * record member, and one validate rule. Cases replace only the member they are about, so
 * a failure names that member rather than an incidental mismatch elsewhere.
 */
function documentSource(
  rule: {
    readonly expr?: unknown;
    readonly testCases?: readonly unknown[];
    readonly contextRoots?: readonly unknown[];
  } = {},
): string {
  const ruleRecord: Record<string, unknown> = {
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_amount',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm_check',
    expr: rule.expr ?? MINIMAL_EXPR,
  };
  if (rule.testCases !== undefined) ruleRecord['testCases'] = rule.testCases;
  return JSON.stringify({
    schemaId: 'test_document_checks',
    schemaVersion: 1,
    exprVersion: 1,
    ...(rule.contextRoots === undefined ? {} : { context: { roots: rule.contextRoots } }),
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_completed_on', primitive: 'date', control: 'date' },
      { fieldId: 'f_captured_at', primitive: 'instant', control: 'datetime' },
      {
        fieldId: 'f_record',
        primitive: 'record',
        fields: [{ fieldId: 'f_nested_amount', primitive: 'decimal', control: 'decimal' }],
      },
    ],
    messages: { m_check: { en: 'ok' } },
    rules: [ruleRecord],
  });
}

/** Two vector cases, so the metaschema's minimum is met and only the value under test varies. */
function casesWith(values: Readonly<Record<string, unknown>>): readonly unknown[] {
  return [
    { caseId: 'c_target', values, expected: 'PASS' },
    { caseId: 'c_empty', values: {}, expected: 'PASS' },
  ];
}

/** Two vector cases whose context, rather than their values, carries the value under test. */
function casesWithContext(context: Readonly<Record<string, unknown>>): readonly unknown[] {
  return [
    { caseId: 'c_target', values: {}, context, expected: 'PASS' },
    { caseId: 'c_empty', values: {}, expected: 'PASS' },
  ];
}

/**
 * An `if` chain whose deepest leaf sits `levels` nodes below the expression root. Each
 * node spends two document levels — the node object and its `args` list — so this is the
 * shape that reaches the ingest bound first.
 */
function nestedIf(levels: number): unknown {
  // The chain is a validate condition, so its result is boolean at every level: the test
  // measures the depth budget, and a value-typed expression would be refused for its type
  // before the budget is read.
  let node: unknown = { kind: 'literal', domain: 'boolean', value: true };
  for (let level = 0; level < levels; level += 1) {
    node = {
      kind: 'if',
      args: [
        { kind: 'literal', domain: 'boolean', value: true },
        node,
        { kind: 'literal', domain: 'boolean', value: false },
      ],
    };
  }
  return node;
}

describe('compile', () => {
  it('compiles the walking-skeleton schema and evaluates to the golden report', async () => {
    const vectorFile = path.join(corpusDir, 'basic.vector.json');
    const parsed: unknown = JSON.parse(await readText(vectorFile));
    if (typeof parsed !== 'object' || parsed === null)
      throw new Error('the vector is not an object');
    const vector = parsed as {
      readonly input: EvaluationInput;
      readonly env: EvaluationEnv;
      readonly expectedReport: { readonly reportHash: string } & Readonly<Record<string, unknown>>;
    };

    const compiled = compile(await basicSchema());
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const report = evaluate(compiled.schema, vector.input, vector.env);
    // The whole report, not just the hash: a hash could match while a section drifted.
    expect(report).toEqual(vector.expectedReport);
    expect(canonicalizeRestricted(report)).toBe(canonicalizeRestricted(vector.expectedReport));
    // The vector is the one place the hash is stated: a second copy here would let the two
    // disagree, and the copy would be the one the test trusted.
    expect(report.reportHash).toBe(vector.expectedReport.reportHash);
  });

  it('is idempotent on an already compiled artifact', async () => {
    const source = await basicSchema();
    const first = compile(source);
    const second = compile(source);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(canonicalizeRestricted(second.schema)).toBe(canonicalizeRestricted(first.schema));
  });

  it('compiles a compiled-form fixture', async () => {
    const compiled = compile(await readText(path.join(fixturesDir, 'schema.compiled.json')));
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.schema.schemaId).toBe('s_demo_compiled');
  });

  it('refuses an unknown keyword at the location it appears', async () => {
    const source = replaceOnce(
      await basicSchema(),
      '"schemaId": "demo_walking_skeleton",',
      '"schemaId": "demo_walking_skeleton",\n  "surprise": true,',
    );
    const compiled = compile(source);
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(messageKeys(compiled.diagnostics)).toContain('SCHEMA_INVALID $.surprise');
  });

  it('refuses a document missing a required member', async () => {
    const source = replaceOnce(await basicSchema(), '  "schemaId": "demo_walking_skeleton",\n', '');
    const compiled = compile(source);
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics.some((diagnostic) => diagnostic.code === 'SCHEMA_INVALID')).toBe(
      true,
    );
    expect(compiled.diagnostics.map((diagnostic) => diagnostic.detail).join('\n')).toContain(
      'schemaId',
    );
  });

  it('refuses a duplicate JSON member before validation can keep the last one', async () => {
    const source = replaceOnce(
      await basicSchema(),
      '"schemaId": "demo_walking_skeleton",',
      '"schemaId": "demo_walking_skeleton",\n  "schemaId": "shadowed",',
    );
    const compiled = compile(source);
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics).toHaveLength(1);
    expect(compiled.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(compiled.diagnostics[0]?.detail).toContain('"schemaId"');
  });

  it('refuses a source that is not text with an ingest refusal, not a TypeError', () => {
    // `compile` is published to JavaScript callers, so the type is a promise the runtime has to
    // keep: a document handed over unparsed is an ingest refusal at the boundary like any other.
    // @ts-expect-error a JavaScript caller can pass a value that is not text
    const compiled = compile({ schemaId: 'not_text' });
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics).toHaveLength(1);
    expect(compiled.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(compiled.diagnostics[0]?.path).toBe('$');
    expect(compiled.diagnostics[0]?.detail).toContain('text');
  });

  it('refuses an authored expression that does not type, naming its slot', () => {
    // The metaschema proves a node's shape, not its type: a well-formed `not "hello"` is a
    // refusal the compiler owes the author, at the slot the mistake is in.
    const compiled = compile(
      documentSource({
        expr: { kind: 'not', args: [{ kind: 'literal', domain: 'string', value: 'hi' }] },
      }),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    expect(compiled.diagnostics[0]?.path).toBe('$.rules[0].expr');
  });

  it('refuses a fieldId declared twice, wherever the second declaration sits', async () => {
    const source = replaceOnce(
      await basicSchema(),
      '"fieldId": "f_measure_b"',
      '"fieldId": "f_measure_a"',
    );
    const compiled = compile(source);
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(messageKeys(compiled.diagnostics)).toEqual(['DUPLICATE_IDENTIFIER $.fields[1].fieldId']);
  });

  it('refuses a message key the document does not declare', async () => {
    const source = replaceOnce(
      await basicSchema(),
      '"messageKey": "validate.measure_sum"',
      '"messageKey": "validate.measure_summ"',
    );
    const compiled = compile(source);
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(messageKeys(compiled.diagnostics)).toEqual([
      'UNRESOLVED_MESSAGE_KEY $.rules[0].messageKey',
    ]);
  });
});

describe('embedded test values', () => {
  it.each<{ readonly fieldId: string; readonly value: unknown; readonly detail: RegExp }>([
    { fieldId: 'f_amount', value: '1.50', detail: /canonical decimal/ },
    { fieldId: 'f_completed_on', value: '2026-02-30', detail: /not a civil date/ },
    {
      fieldId: 'f_captured_at',
      value: '2026-11-20T14:05:00Z',
      detail: /instant must be YYYY-MM-DDTHH:mm:ss\.sssZ/,
    },
    { fieldId: 'f_record', value: { f_nested_amount: '1.50' }, detail: /canonical decimal/ },
  ])('refuses a non-canonical $fieldId value', ({ fieldId, value, detail }) => {
    const source = documentSource({ testCases: casesWith({ [fieldId]: value }) });
    const expectedPath = `$.rules[0].testCases[0].values.${fieldId}`;

    // The vector is unchecked by the metaschema, which can see a string but not the field it
    // will be read against, so both entry points have to refuse it deterministically.
    for (const result of [compile(source), checkSchema(source)]) {
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics).toEqual([
        expect.objectContaining({ code: 'INVALID_TEST_VALUE', path: expectedPath }),
      ]);
      expect(result.diagnostics[0]?.detail).toMatch(detail);
    }
  });

  it('refuses a vector value keyed to a field the document does not declare', () => {
    const compiled = compile(documentSource({ testCases: casesWith({ f_unknown: 'x' }) }));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(messageKeys(compiled.diagnostics)).toEqual([
      'INVALID_TEST_VALUE $.rules[0].testCases[0].values.f_unknown',
    ]);
  });

  it('refuses a vector value keyed to a field that has no top-level value', () => {
    // `f_nested_amount` is declared, but as a member of `f_record`: a record member is
    // supplied inside its container and an array item field has no field-level value at all
    // so the engine reads neither from a flat key. The value is canonical,
    // so what fails here is the key — a flat member key would be dropped with no diagnostic
    // and the vector would test nothing.
    const compiled = compile(documentSource({ testCases: casesWith({ f_nested_amount: '1.5' }) }));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(messageKeys(compiled.diagnostics)).toEqual([
      'INVALID_TEST_VALUE $.rules[0].testCases[0].values.f_nested_amount',
    ]);
  });

  it('accepts canonical vector values, including a nested record leaf', () => {
    const source = documentSource({
      testCases: casesWith({
        f_amount: '1.5',
        f_completed_on: '2026-02-28',
        f_captured_at: '2026-11-20T14:05:00.000Z',
        f_record: { f_nested_amount: '2' },
      }),
    });
    expect(compile(source).ok).toBe(true);
  });
});

describe('embedded test context', () => {
  const CONTEXT_ROOTS = [
    { path: 'context.subject', primitive: 'record' },
    { path: 'context.subject.balance', primitive: 'decimal' },
    { path: 'context.as_of', primitive: 'instant' },
  ];

  it.each([
    { root: 'subject.balance', value: '1.50', detail: /canonical decimal/ },
    {
      root: 'as_of',
      value: '2026-11-20T14:05:00Z',
      detail: /instant must be YYYY-MM-DDTHH:mm:ss\.sssZ/,
    },
  ])('refuses a non-canonical $root context value', ({ root, value, detail }) => {
    const source = documentSource({
      contextRoots: CONTEXT_ROOTS,
      testCases: casesWithContext({ [root]: value }),
    });
    const expectedPath = `$.rules[0].testCases[0].context.${root}`;

    // The runtime reads a context root through the same wire reader, so a vector the engine
    // would refuse is refused while the document is checked rather than when a rule runs.
    for (const result of [compile(source), checkSchema(source)]) {
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics).toEqual([
        expect.objectContaining({ code: 'INVALID_TEST_VALUE', path: expectedPath }),
      ]);
      expect(result.diagnostics[0]?.detail).toMatch(detail);
    }
  });

  it('refuses a context value keyed to a root the document does not declare', () => {
    const compiled = compile(
      documentSource({
        contextRoots: CONTEXT_ROOTS,
        testCases: casesWithContext({ undeclared: 'x' }),
      }),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(messageKeys(compiled.diagnostics)).toEqual([
      'INVALID_TEST_VALUE $.rules[0].testCases[0].context.undeclared',
    ]);
  });

  it('accepts canonical context values', () => {
    const source = documentSource({
      contextRoots: CONTEXT_ROOTS,
      testCases: casesWithContext({
        subject: { balance: '2.5' },
        'subject.balance': '2.5',
        as_of: '2026-11-20T14:05:00.000Z',
      }),
    });
    expect(compile(source).ok).toBe(true);
  });
});

describe('deeply nested documents', () => {
  it('fails closed instead of overflowing the stack while ingesting', () => {
    const hostile = `${'['.repeat(100_000)}1${']'.repeat(100_000)}`;
    // Asserted through the result, not through `not.toThrow`: compiling once and reading the
    // refusal is the contract, and it also keeps the 100k-level document from being parsed
    // twice.
    const compiled = compile(hostile);
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics).toHaveLength(1);
    expect(compiled.diagnostics[0]?.code).toBe('JSON_INGEST_ERROR');
    expect(compiled.diagnostics[0]?.detail).toMatch(/nesting deeper than \d+ levels/);
    expect(checkSchema(hostile).ok).toBe(false);
  });

  it('fails closed on an unpaired surrogate key instead of throwing URIError', () => {
    const compiled = compile('{"\\ud800":true}');
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics).toEqual([expect.objectContaining({ code: 'JSON_INGEST_ERROR' })]);
    expect(compiled.diagnostics[0]?.detail).toMatch(/unpaired surrogate/);
  });

  it('accepts an expression at the deepest nesting the language budget permits', () => {
    // bounds a compiled expression at 32 nodes deep and 4000 nodes total, so
    // 31 nested `if`s (a 32-node chain) is a document the contract calls legal. Every node
    // spends two JSON levels inside a rule, which puts the deepest legal document near 66
    // levels: an ingest bound tighter than that refuses a legal document and blames the
    // reader for it, so the bound has to clear the budget with headroom rather than sit
    // just above the depth an author is likely to type.
    expect(compile(documentSource({ expr: nestedIf(31) })).ok).toBe(true);
    expect(checkSchema(documentSource({ expr: nestedIf(31) })).ok).toBe(true);
  });
});

describe('expression budgets', () => {
  it('refuses a compiled expression past the depth budget', () => {
    // the metaschema cannot count nesting, so a compiled-form document can
    // carry a tree no parser would have produced. Measuring it must not overflow the stack.
    const tooDeep = nestedIf(33);
    const compiled = compile(documentSource({ expr: tooDeep }));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics[0]?.code).toBe('COST_BUDGET_EXCEEDED');
    expect(compiled.diagnostics[0]?.path).toBe('$.rules[0].expr');
  });

  it('accepts a compiled expression exactly at the depth budget', () => {
    expect(compile(documentSource({ expr: nestedIf(31) })).ok).toBe(true);
  });
});

describe('compiled expression shape', () => {
  it.each<{
    readonly name: string;
    readonly expr: unknown;
    readonly at: string;
    readonly keyword: string;
  }>([
    {
      name: 'a comparison operator outside the seven',
      expr: { kind: 'compare', op: 'like', args: MINIMAL_EXPR.args },
      at: '$.rules[0].expr.op',
      keyword: 'enum',
    },
    {
      name: 'a comparison with three operands',
      expr: { kind: 'compare', op: '>=', args: [...MINIMAL_EXPR.args, MINIMAL_EXPR.args[1]] },
      at: '$.rules[0].expr.args',
      keyword: 'maxItems',
    },
    {
      name: 'a comparison operator used as a built-in',
      expr: { kind: 'call', op: '==', args: MINIMAL_EXPR.args },
      at: '$.rules[0].expr.op',
      keyword: 'enum',
    },
    {
      name: 'a call without an argument',
      expr: { kind: 'call', op: 'len', args: [] },
      at: '$.rules[0].expr.args',
      keyword: 'minItems',
    },
  ])('refuses $name', ({ expr, at, keyword }) => {
    const compiled = compile(documentSource({ expr }));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    // The slot is a union of authored text and a compiled node. The instance is an object, so
    // only the node branch is plausible: the fault inside that branch is reported at the
    // member that carries it, not as a union wrapper that would only say "not a string".
    expect(compiled.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'SCHEMA_INVALID', path: at, keyword }),
    );
  });
});

describe('diagnostic paths', () => {
  it('decodes RFC 6901 JSON Pointer and URI fragment tokens in a validator location', () => {
    const document = JSON.parse(documentSource()) as Record<string, unknown>;
    // Property names carrying JSON Pointer escapes (`~1`, `~0`) and URI fragment escapes
    // (`%20`, `%25`, `%23`): the diagnostic names the actual property, not the encoded pointer.
    document['a/b~c'] = true;
    document['a b%20#c'] = true;
    const compiled = compile(JSON.stringify(document));
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    const paths = messageKeys(compiled.diagnostics);
    // A property name the path notation cannot spell bare is quoted, so two distinct
    // locations never render alike.
    expect(paths).toContain('SCHEMA_INVALID $["a/b~c"]');
    expect(paths).toContain('SCHEMA_INVALID $["a b%20#c"]');
  });
});

describe('checkSchema', () => {
  it('reports the identifier and version of an authored document', async () => {
    const source = await readText(path.join(fixturesDir, 'schema.rich.json'));
    expect(checkSchema(source)).toEqual({
      ok: true,
      schemaId: 's_demo_record',
      schemaVersion: 3,
    });
  });

  it('reports the same closed-schema failures compile refuses', async () => {
    const source = replaceOnce(
      await basicSchema(),
      '"schemaId": "demo_walking_skeleton",',
      '"schemaId": "demo_walking_skeleton",\n  "surprise": true,',
    );
    const compiled = compile(source);
    const checked = checkSchema(source);
    expect(checked.ok).toBe(false);
    if (compiled.ok || checked.ok) return;
    expect(checked.diagnostics).toEqual(compiled.diagnostics);
  });

  it('rejects duplicate JSON members and duplicate identifiers', async () => {
    const duplicatedMember = replaceOnce(
      await basicSchema(),
      '"schemaId": "demo_walking_skeleton",',
      '"schemaId": "demo_walking_skeleton",\n  "schemaId": "shadowed",',
    );
    expect(checkSchema(duplicatedMember).ok).toBe(false);

    const duplicatedField = replaceOnce(
      await basicSchema(),
      '"fieldId": "f_measure_b"',
      '"fieldId": "f_measure_a"',
    );
    const checked = checkSchema(duplicatedField);
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(messageKeys(checked.diagnostics)).toEqual(['DUPLICATE_IDENTIFIER $.fields[1].fieldId']);
  });
});
