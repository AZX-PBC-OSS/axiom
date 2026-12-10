import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateExample, parseExampleExpression } from '@azx-pbc/axiom-runtime/docs';
import {
  blockId,
  buildCorpus,
  buildDocExamples,
  buildSchemaVectors,
  checkCorpus,
  CLAUSE_ATTRIBUTION_PATH,
  CORPUS_PATH,
  coverageProblems,
  documentedCaseProblems,
  exampleVocabularyProblems,
  EXPR_SPEC_PATH,
  extractExamples,
  extractSchemaBlocks,
  parseClauseAttribution,
  parseExpectation,
  readClauseAttribution,
  readDefinedClauses,
  renderCorpus,
} from '../tools/extract-doc-examples.js';
import type { ClauseAttribution } from '../tools/extract-doc-examples.js';
import { executeCorpus } from '../tools/doc-examples.js';
import type { DocExampleCorpus } from '../tools/doc-examples.js';

const repoRoot = path.resolve(import.meta.dirname, '..');

const attributionRead = await readClauseAttribution(repoRoot);
const attribution = attributionRead.attribution;

/** The attribution a scratch tree needs for `sum`, the only built-in its docs use. */
const scratchAttribution: ClauseAttribution = {
  builtins: { sum: attribution.builtins['sum'] ?? { clauses: [], examples: {} } },
  connectives: attribution.connectives,
  sentinels: attribution.sentinels,
};

const scratchDirs: string[] = [];

afterEach(async () => {
  for (const directory of scratchDirs.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

/** A scratch repository root with one documentation example and the spec it cites. */
async function scratchTree(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-doc-examples-'));
  scratchDirs.push(root);
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(root, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  return root;
}

async function corpus(): Promise<DocExampleCorpus> {
  return buildCorpus(repoRoot, attribution);
}

function corpusWith(
  base: DocExampleCorpus,
  change: (vectors: DocExampleCorpus['vectors']) => DocExampleCorpus['vectors'],
): DocExampleCorpus {
  return { ...base, vectors: change(base.vectors) };
}

describe('documentation example extraction', () => {
  it('refuses a block that breaks the two-directive convention', () => {
    expect(() => extractExamples('doc.md', '```axiom\nexpr: sum([])\n```\n')).toThrow(
      /exactly one `expr: ` line then one `expect: ` line/,
    );
    expect(() => extractExamples('doc.md', '```axiom\nexpr: sum([])\nexpect: "0"\n')).toThrow(
      /never closed/,
    );
  });

  it('ignores a blank line inside a block, as the convention promises', () => {
    // docs/expr/README.md rule 6: "Blank lines inside a block are ignored." An author who
    // spaces a block out for readability must not fail extraction.
    const blocks = extractExamples('doc.md', '```axiom\nexpr: sum([])\n\nexpect: "0"\n```\n');
    expect(blocks.map((block) => [block.expr, block.expected])).toEqual([['sum([])', '"0"']]);
  });

  it('compiles `null`, the primary literal `??` exists to replace', () => {
    const ast = parseExampleExpression('null ?? "none"');
    expect(ast.kind).toBe('coalesce');
    expect(evaluateExample(ast)).toBe('none');
  });

  it('refuses a fence that names `axiom` in a spelling it would otherwise skip', () => {
    for (const fence of ['```Axiom', '```axiom title="empty sum"', '~~~axiom', '```axiom-lang']) {
      expect(
        () => extractExamples('doc.md', `${fence}\nexpr: sum([])\nexpect: "0"\n`),
        fence,
      ).toThrow(/a documentation block opens with exactly ```axiom or ```axiom-schema/);
    }
  });

  it('reads an inline code span that begins a line as prose, not as a fence', () => {
    // A page that spells the fence inside a longer code span starts the line with backticks and
    // carries more of them in the info text. CommonMark refuses that as a fence opener, and
    // treating it as one would swallow every example after it in silence.
    const text = [
      '```` ```axiom-schema ````, states a whole document.',
      '',
      '```axiom',
      'expr: sum([])',
      'expect: "0"',
      '```',
      '',
    ].join('\n');
    expect(extractExamples('doc.md', text).map((block) => block.expr)).toEqual(['sum([])']);
  });

  it('extracts a schema block with its payload and location, and keeps the two fences apart', () => {
    const text = [
      '```axiom-schema',
      '{ "schema": {}, "input": {}, "expect": { "status": "PASS" } }',
      '```',
      '',
      '```axiom',
      'expr: sum([])',
      'expect: "0"',
      '```',
      '',
    ].join('\n');
    const blocks = extractSchemaBlocks('doc.md', text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.line).toBe(1);
    expect(blocks[0]?.payload).toContain('"schema"');
    expect(extractExamples('doc.md', text)).toHaveLength(1);
  });

  it('refuses an unterminated schema block and a payload that is not a vector', async () => {
    expect(() => extractSchemaBlocks('doc.md', '```axiom-schema\n{}\n')).toThrow(
      /a fenced schema block is never closed/,
    );
    const root = await scratchTree({
      'docs/expr/broken.md': ['```axiom-schema', '{ "schema": {} }', '```', ''].join('\n'),
    });
    await expect(buildSchemaVectors(root)).rejects.toThrow(
      /docs\/expr\/broken\.md:1: the schema vector is not valid: input: expected the record/,
    );
  });

  it('refuses an expression outside the walking-skeleton vocabulary', () => {
    expect(() => parseExampleExpression('sum1([])')).toThrow(
      /not in the walking-skeleton vocabulary/,
    );
    expect(() => parseExampleExpression('sum([1.5])')).toThrow(/only integer literals/);
    expect(() => parseExampleExpression('sum([-0])')).toThrow(/not a canonical integer/);
  });

  it('refuses a notation object that is not a canonical record', () => {
    expect(() => parseExampleExpression('money {"__proto__": "x"}')).toThrow(/not a member name/);
    expect(() => parseExampleExpression('money {"a": 1, "a": 2}')).toThrow(/declared twice/);
    expect(() => parseExampleExpression('money {"minor": "1", "currency": "AUD"}')).toThrow(
      /minor, currency and scale/,
    );
  });

  it('declares the domain of every literal form', () => {
    expect(parseExampleExpression('decimal "1.5"')).toEqual({
      kind: 'literal',
      domain: 'decimal',
      value: '1.5',
    });
    expect(parseExampleExpression('date "2026-01-31"')).toEqual({
      kind: 'literal',
      domain: 'date',
      value: '2026-01-31',
    });
    expect(parseExampleExpression('"1.5"')).toEqual({
      kind: 'literal',
      domain: 'string',
      value: '1.5',
    });
    expect(() => parseExampleExpression('decimal "1.50"')).toThrow(/canonical decimal/);
    expect(() => parseExampleExpression('date "2026-02-30"')).toThrow(/civil date/);
    expect(() => parseExampleExpression('instant "2026-01-01T24:00:00.000Z"')).toThrow(/instant/);
  });

  it('reads each expectation form the convention allows', () => {
    expect(parseExpectation('UNKNOWN')).toEqual({ kind: 'undetermined', value: 'UNKNOWN' });
    expect(parseExpectation('PASS')).toEqual({ kind: 'outcome', outcome: 'PASS' });
    expect(parseExpectation('error(ENGINE_ERROR)')).toEqual({
      kind: 'error',
      code: 'ENGINE_ERROR',
    });
    expect(parseExpectation('{"minor": "0", "currency": "AUD", "scale": 0}')).toEqual({
      kind: 'value',
      value: { minor: '0', currency: 'AUD', scale: 0 },
    });
    expect(() => parseExpectation('error(NOT_A_CODE)')).toThrow(/does not name a code/);
    expect(() => parseExpectation('1.5')).toThrow(/float|canonical/i);
  });

  it('evaluates a parsed example through the runtime', () => {
    const ast = parseExampleExpression('money_from_minor(decimal "10.5", "AUD", 2, "half_up")');
    expect(evaluateExample(ast)).toEqual({ minor: '11', currency: 'AUD', scale: 2 });
    const lazy = parseExampleExpression(
      'if(false, money_from_minor(decimal "1", "NZD", 2, "half_up"), "ok")',
    );
    expect(evaluateExample(lazy)).toBe('ok');
  });
});

describe('executable example vocabulary', () => {
  it('refuses a name the parser rejects, as the removed `sum0(xs)` row did', () => {
    const readme = [
      '### Executable example vocabulary',
      '',
      '| Name | Meaning |',
      '| --- | --- |',
      '| `sum0(xs)` | Sum of a list of money |',
      '',
    ].join('\n');
    expect(exampleVocabularyProblems(readme).join('\n')).toMatch(/advertises `sum0`/);
  });

  it('refuses an infix spelling the parser cannot read, as the removed money row did', () => {
    const readme = [
      '### Executable example vocabulary',
      '',
      '| Name | Meaning |',
      '| --- | --- |',
      '| `a + b` / `a - b` on money | Money arithmetic |',
      '',
    ].join('\n');
    expect(exampleVocabularyProblems(readme).join('\n')).toMatch(/cannot read/);
  });

  it('accepts the notation forms and bare names the parser does read', () => {
    const readme = [
      '### Executable example vocabulary',
      '',
      '| Name | Meaning |',
      '| --- | --- |',
      '| `starts_with` / `ends_with` / `contains` | Substring tests |',
      '| `if(cond, then, else)` | Conditional |',
      '| `??` | Coalesce |',
      '| `and`, `or`, `not` | Connectives |',
      '',
    ].join('\n');
    expect(exampleVocabularyProblems(readme)).toEqual([]);
  });

  it('reports a page with no vocabulary section', () => {
    expect(exampleVocabularyProblems('# nothing here').join('\n')).toMatch(/has no/);
  });
});

describe('documentation example anchors', () => {
  it('names a block by its nearest heading and its ordinal under that heading', () => {
    const text = [
      'prose before any heading',
      '',
      '```axiom',
      'expr: sum([])',
      'expect: "0"',
      '```',
      '',
      '## First `section`',
      '',
      '```axiom',
      'expr: sum([])',
      'expect: "0"',
      '```',
      '',
      '```axiom-schema',
      '{"schema": {}}',
      '```',
      '',
      '### Nested',
      '',
      '```axiom',
      'expr: sum([])',
      'expect: "0"',
      '```',
      '',
    ].join('\n');

    // The ordinal counts both documentation fences in source order and restarts at every
    // heading, so an example and a schema block under one section cannot share an id.
    expect(extractExamples('doc.md', text).map(blockId)).toEqual([
      'doc.md#preamble/1',
      'doc.md#first-section/1',
      'doc.md#nested/1',
    ]);
    expect(extractSchemaBlocks('doc.md', text).map(blockId)).toEqual(['doc.md#first-section/2']);
  });

  it('keeps every id, and the committed corpus byte-identical, when prose is inserted above an example', async () => {
    // The regression this guards: `path#line` ids renumbered every block below an inserted
    // paragraph, so a documentation-only edit failed `pnpm docs:check` until the author
    // restored the line count. Prose must not be able to move an id.
    const before = [
      '# Guide',
      '',
      '## Examples',
      '',
      '```axiom',
      'expr: sum([])',
      'expect: "0"',
      '```',
      '',
      '## More examples',
      '',
      '```axiom',
      'expr: sum([])',
      'expect: "0"',
      '```',
      '',
    ].join('\n');
    // Inserting above the first example is the exact edit that used to fail: it moves every
    // fence below it, and the second example lives under a different heading.
    const inserted = before.replace(
      '```axiom',
      'A paragraph of explanation an author adds after the fact.\n\n```axiom',
    );
    expect(inserted).not.toBe(before);
    // The number the old id was built from really did move: `path#line` would now differ.
    expect(inserted.split('\n').indexOf('```axiom')).not.toBe(
      before.split('\n').indexOf('```axiom'),
    );

    const root = await scratchTree({
      'docs/expr/stability.md': before,
      'spec/semantics/expr-v1.md': '[EXPR-10.2.2]\n',
      [CLAUSE_ATTRIBUTION_PATH]: JSON.stringify(scratchAttribution),
    });
    const built = await buildDocExamples(root, scratchAttribution);
    const committed = renderCorpus(built, built.schemaVectors);
    await mkdir(path.dirname(path.join(root, CORPUS_PATH)), { recursive: true });
    await writeFile(path.join(root, CORPUS_PATH), committed, 'utf8');
    const problemsBefore = await checkCorpus(root);

    await writeFile(path.join(root, 'docs/expr/stability.md'), inserted, 'utf8');
    const rebuilt = await buildDocExamples(root, scratchAttribution);
    const problemsAfter = await checkCorpus(root);

    expect(rebuilt.vectors.map((vector) => vector.id)).toEqual(
      built.vectors.map((vector) => vector.id),
    );
    // `checkCorpus` compares the regenerated corpus to the committed bytes, so equality here
    // is the gate's own definition of "the insertion did not change the corpus".
    expect(renderCorpus(rebuilt, rebuilt.schemaVectors)).toBe(committed);
    expect(problemsAfter).toEqual(problemsBefore);
    expect(problemsAfter.join('\n')).not.toMatch(/differs from the examples/);
  });

  it('disambiguates examples under repeated headings without using their line numbers', () => {
    const text = [
      '## Examples',
      '',
      '```axiom',
      'expr: sum([])',
      'expect: "0"',
      '```',
      '',
      '## Examples',
      '',
      '```axiom',
      'expr: sum([])',
      'expect: "0"',
      '```',
      '',
    ].join('\n');

    expect(extractExamples('doc.md', text).map(blockId)).toEqual([
      'doc.md#examples/1',
      'doc.md#examples-2/1',
    ]);
  });
});

describe('documentation example execution', () => {
  it('reports an example whose stated result the runtime does not produce', async () => {
    const base = await corpus();
    const target = base.vectors[0];
    if (target === undefined) throw new Error('the corpus is empty');
    const drifted = corpusWith(base, (vectors) => [
      { ...target, expected: { kind: 'value', value: '1' } },
      ...vectors.slice(1),
    ]);

    const failures = executeCorpus(drifted);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.id).toBe(target.id);
    expect(failures[0]?.detail).toMatch(/^expected "1" but produced /);
  });

  it('reports a refusal where the example states a value', async () => {
    const base = await corpus();
    const refusal = base.vectors.find((vector) => vector.expr === 'round(1 / 0, 2)');
    if (refusal === undefined) throw new Error('the corpus has no refusal example');
    const drifted = corpusWith(base, (vectors) =>
      vectors.map((vector) =>
        vector.id === refusal.id ? { ...vector, expected: { kind: 'value', value: '0' } } : vector,
      ),
    );

    expect(executeCorpus(drifted)[0]?.detail).toMatch(/raised error\(ENGINE_ERROR: /);
  });

  it('reports an undetermined expectation the runtime answers with a value', async () => {
    const base = await corpus();
    const decided = base.vectors.find((vector) => vector.expr === 'sum([])');
    if (decided === undefined) throw new Error('the corpus has no empty-sum example');
    const drifted = corpusWith(base, (vectors) =>
      vectors.map((vector) =>
        vector.id === decided.id
          ? { ...vector, expected: { kind: 'undetermined', value: 'UNKNOWN' } }
          : vector,
      ),
    );

    expect(executeCorpus(drifted)[0]?.detail).toMatch(/^expected UNKNOWN but produced "0"/);
  });

  it('reports an expected error code the runtime does not raise', async () => {
    const base = await corpus();
    const refusal = base.vectors.find((vector) => vector.expr === 'round(1 / 0, 2)');
    if (refusal === undefined) throw new Error('the corpus has no refusal example');
    const drifted = corpusWith(base, (vectors) =>
      vectors.map((vector) =>
        vector.id === refusal.id
          ? { ...vector, expected: { kind: 'error', code: 'ACCESS_DENIED' } }
          : vector,
      ),
    );

    // `error(CODE)` may only be satisfied by that exact code: any raised AxiomError
    // must not pass for a declared one.
    expect(executeCorpus(drifted)[0]?.detail).toMatch(
      /^expected error\(ACCESS_DENIED\) but raised error\(ENGINE_ERROR/,
    );
  });
});

describe('documentation example expectations', () => {
  it('compares an outcome expectation against the lifted result', async () => {
    const base = await corpus();
    const target = base.vectors[0];
    if (target === undefined) throw new Error('the corpus is empty');
    const outcomeCorpus = corpusWith(base, (vectors) => [
      {
        ...target,
        ast: { kind: 'not', args: [{ kind: 'literal', domain: 'boolean', value: false }] },
        expected: { kind: 'outcome', outcome: 'PASS' },
      },
      ...vectors.slice(1),
    ]);
    expect(executeCorpus(outcomeCorpus)).toEqual([]);

    // The same expectation must not accept a value with no outcome (a decimal).
    const valueCorpus = corpusWith(outcomeCorpus, (vectors) => [
      { ...vectors[0]!, ast: { kind: 'literal', domain: 'decimal', value: '0' } },
      ...vectors.slice(1),
    ]);
    expect(executeCorpus(valueCorpus)[0]?.detail).toMatch(/expected PASS but produced "0"/);
  });
});

describe('normative clause coverage', () => {
  it('reports a clause a registered built-in implements that no vector cites', async () => {
    const base = await corpus();
    const defined = await readDefinedClauses(repoRoot);
    // Select the clause by what the corpus demonstrates rather than by its spelling, so the
    // case stays about coverage if the attribution moves.
    const clause = (attribution.builtins['money_from_minor']?.clauses ?? []).find((candidate) =>
      base.vectors.some((vector) => vector.clauses.includes(candidate)),
    );
    if (clause === undefined) {
      throw new Error('money_from_minor implements no clause the corpus demonstrates');
    }
    const withoutClause = corpusWith(base, (vectors) =>
      vectors.filter((vector) => !vector.clauses.includes(clause)),
    );

    expect(coverageProblems(withoutClause, defined, attribution).join('\n')).toContain(
      `money_from_minor: implements ${clause}, which no corpus vector cites`,
    );
    expect(coverageProblems(base, defined, attribution)).toEqual([]);
  });

  it('reports a connective clause an implementation owns but no vector cites', async () => {
    const base = await corpus();
    const defined = await readDefinedClauses(repoRoot);
    // `if` is part of the walking skeleton the example notation executes, so a corpus
    // that stops demonstrating it must not read as covered.
    const [clause] = attribution.connectives['if'] ?? [];
    if (clause === undefined) throw new Error('the attribution gives `if` no clause');
    const withoutConditional = corpusWith(base, (vectors) =>
      vectors.filter((vector) => !vector.clauses.includes(clause)),
    );

    expect(coverageProblems(withoutConditional, defined, attribution).join('\n')).toContain(
      `if: implements ${clause}, which no corpus vector cites`,
    );
  });

  it('reports a clause the normative spec does not define', async () => {
    const base = await corpus();
    const defined = await readDefinedClauses(repoRoot);
    const target = base.vectors[0];
    if (target === undefined) throw new Error('the corpus is empty');
    const [clause] = target.clauses;
    if (clause === undefined) throw new Error('the first vector cites no clause');
    const withoutDefinition = new Set([...defined].filter((candidate) => candidate !== clause));
    const fabricated = corpusWith(base, (vectors) => [
      { ...target, clauses: [clause] },
      ...vectors.slice(1),
    ]);

    expect(coverageProblems(fabricated, withoutDefinition, attribution).join('\n')).toContain(
      `cites ${clause}, which ${EXPR_SPEC_PATH} does not define`,
    );
  });
});

describe('clause attribution corpus', () => {
  it('refuses attribution whose example clauses are not a list of strings', () => {
    expect(() =>
      parseClauseAttribution({
        builtins: { sum: { clauses: ['EXPR'], examples: { 'sum([])': 'not-a-list' } } },
        connectives: {},
        sentinels: [],
      }),
    ).toThrow(/builtin sum example sum\(\[\]\): expected a list of clause identifiers/);
  });

  it('reports a missing attribution file instead of throwing', async () => {
    const root = await scratchTree({});
    const read = await readClauseAttribution(root);

    expect(read.problems).toEqual([`${CLAUSE_ATTRIBUTION_PATH}: missing; run \`pnpm docs:gen\``]);
    expect(read.attribution.builtins).toEqual({});
  });
});

describe('composed corpus gate', () => {
  it('reports an example whose stated result the runtime does not produce', async () => {
    // `checkCorpus` is what `pnpm docs:check` runs. A test that only calls `executeCorpus`
    // would stay green if the gate stopped calling it.
    const root = await scratchTree({
      'docs/expr/broken.md': ['```axiom', 'expr: sum([])', 'expect: "1"', '```', ''].join('\n'),
      'spec/semantics/expr-v1.md': ' a sentinel\n',
      [CLAUSE_ATTRIBUTION_PATH]: JSON.stringify(scratchAttribution),
    });
    const problems = await checkCorpus(root);
    expect(problems.join('\n')).toMatch(/expected .*1.* but produced "0"/);
    expect(problems.join('\n')).toMatch(/doc-examples\.json: missing/);
  });

  it('reports a README that advertises a name the parser rejects', async () => {
    const root = await scratchTree({
      'docs/expr/broken.md': ['```axiom', 'expr: sum([])', 'expect: "0"', '```', ''].join('\n'),
      'docs/expr/README.md': [
        '### Executable example vocabulary',
        '',
        '| Name | Meaning |',
        '| --- | --- |',
        '| `sum0(xs)` | Sum of a list of money |',
        '',
      ].join('\n'),
      'spec/semantics/expr-v1.md': ' a sentinel\n',
      [CLAUSE_ATTRIBUTION_PATH]: JSON.stringify(scratchAttribution),
    });
    const problems = await checkCorpus(root);
    expect(problems.join('\n')).toMatch(/advertises `sum0`, which the two-line parser rejects/);
  });

  it('accepts a scratch tree whose example and corpus agree', async () => {
    const root = await scratchTree({
      'docs/expr/good.md': ['```axiom', 'expr: sum([])', 'expect: "0"', '```', ''].join('\n'),
      'spec/semantics/expr-v1.md': ' a sentinel\n',
      [CLAUSE_ATTRIBUTION_PATH]: JSON.stringify(scratchAttribution),
    });
    const examples = await buildDocExamples(root, scratchAttribution);
    const corpusText = renderCorpus(examples, examples.schemaVectors);
    await mkdir(path.dirname(path.join(root, CORPUS_PATH)), { recursive: true });
    await writeFile(path.join(root, CORPUS_PATH), corpusText, 'utf8');
    // The example cites `sum`'s contract, which the scratch spec does not define, so
    // coverage is the only expected problem; execution must be silent.
    const problems = await checkCorpus(root);
    expect(problems.join('\n')).not.toMatch(/produced/);
  });
});

describe('the cases a documentation page states', () => {
  /** The authored document a page shows, with the outcome its single case claims. */
  function authoredDocument(expected: string): Readonly<Record<string, unknown>> {
    return {
      schemaId: 'page_case',
      schemaVersion: 1,
      exprVersion: 1,
      messages: { 'validate.pos': { en: 'Must be positive' } },
      fields: [{ fieldId: 'f_n', primitive: 'integer', control: 'integer' }],
      rules: [
        {
          ruleId: 'r_pos',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_n',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.pos',
          expr: 'f_n > 0',
          testCases: [{ caseId: 'c_one', values: { f_n: 1 }, expected }],
        },
      ],
    };
  }

  function page(expected: string): string {
    return [
      '# Embedded case',
      '',
      '```json',
      JSON.stringify(authoredDocument(expected), null, 2),
      '```',
      '',
    ].join('\n');
  }

  function schemaPage(expected: string): string {
    const vector = {
      schema: authoredDocument(expected),
      input: { f_n: 1 },
      expect: { status: 'PASS' },
    };
    return [
      '# Embedded schema case',
      '',
      '```axiom-schema',
      JSON.stringify(vector, null, 2),
      '```',
      '',
    ].join('\n');
  }

  it('accepts a page whose stated case holds', () => {
    expect(documentedCaseProblems('docs/embedded.md', page('PASS'))).toEqual([]);
  });

  it('refuses a stated case that does not hold, naming the rule and the case', () => {
    expect(documentedCaseProblems('docs/embedded.md', page('FAIL'))).toEqual([
      'docs/embedded.md:3: rule `r_pos` case `c_one`: expected FAIL, observed PASS',
    ]);
  });

  it('accepts an axiom-schema fence whose embedded case holds', () => {
    expect(documentedCaseProblems('docs/embedded-schema.md', schemaPage('PASS'))).toEqual([]);
  });

  it('refuses an axiom-schema fence whose embedded case does not hold', () => {
    expect(documentedCaseProblems('docs/embedded-schema.md', schemaPage('FAIL'))).toEqual([
      'docs/embedded-schema.md:3: rule `r_pos` case `c_one`: expected FAIL, observed PASS',
    ]);
  });

  it('leaves an axiom-schema fence with no embedded cases alone', () => {
    const vector = {
      schema: {
        schemaId: 'no_cases',
        schemaVersion: 1,
        exprVersion: 1,
        messages: {},
        fields: [{ fieldId: 'f_n', primitive: 'integer', control: 'integer' }],
        rules: [],
      },
      input: { f_n: 1 },
      expect: { status: 'PASS' },
    };
    const text = [
      '# No cases',
      '',
      '```axiom-schema',
      JSON.stringify(vector, null, 2),
      '```',
      '',
    ].join('\n');
    expect(documentedCaseProblems('docs/no-cases.md', text)).toEqual([]);
  });

  it('leaves a json block that states no cases alone, so a sketch is not compiled', () => {
    const text = [
      '# Sketch',
      '',
      '```json',
      '{ "schemaId": "an_incomplete_sketch" }',
      '```',
      '',
    ].join('\n');
    expect(documentedCaseProblems('docs/sketch.md', text)).toEqual([]);
  });

  it('refuses a stale case stated in a YAML document', () => {
    const text = [
      '# Embedded case',
      '',
      '```yaml',
      'schemaId: page_case',
      'schemaVersion: 1',
      'exprVersion: 1',
      'messages:',
      '  validate.pos:',
      '    en: Must be positive',
      'fields:',
      '  - fieldId: f_n',
      '    primitive: integer',
      '    control: integer',
      'rules:',
      '  - ruleId: r_pos',
      '    kind: validate',
      '    scope: field',
      '    fieldId: f_n',
      '    severity: block',
      '    evaluateOn: client',
      '    messageKey: validate.pos',
      '    expr: f_n > 0',
      '    testCases:',
      '      - caseId: c_one',
      '        values:',
      '          f_n: 1',
      '        expected: FAIL',
      '```',
      '',
    ].join('\n');
    expect(documentedCaseProblems('docs/embedded.md', text)).toEqual([
      'docs/embedded.md:3: rule `r_pos` case `c_one`: expected FAIL, observed PASS',
    ]);
  });
});
