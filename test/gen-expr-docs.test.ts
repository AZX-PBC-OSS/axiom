import { spawnSync } from 'node:child_process';
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_OPERATORS, DEPRECATED_BUILTINS, DIAGNOSTICS } from '@azx-pbc/axiom-runtime';
import { WALKING_SKELETON_BUILTINS } from '@azx-pbc/axiom-runtime/docs';
import type { DiagnosticCode, DiagnosticDoc } from '@azx-pbc/axiom-runtime';
import {
  checkDocs,
  checkGeneratedDocs,
  diagnosticsCatalogueProblems,
  diagnosticClausesIn,
  docGateProblems,
  generateDocs,
  parseAuthoredBuiltinPage,
  readAuthoredPages,
  readDiagnosticClauses,
  REFERENCE_DIR,
  renderBuiltinPage,
  renderDiagnostics,
  regenerateDocs,
  writeDocs,
} from '../tools/gen-expr-docs.js';
import type { AuthoredBuiltinSummary } from '../tools/gen-expr-docs.js';
import {
  llmsTxtProblems,
  LLMS_SECTIONS,
  LLMS_TXT_CEILING_BYTES,
  LLMS_TXT_PATH,
} from '../tools/llms-txt.js';
import {
  attributeBuiltins,
  attributionProblems,
  CLAUSE_ATTRIBUTION_PATH,
  extractExamples,
  readClauseAttribution,
  readDefinedClauses,
} from '../tools/extract-doc-examples.js';
import type { AttributedBuiltin } from '../tools/extract-doc-examples.js';

/**
 * A hang guard for the docs-gate child, never a latency budget.
 *
 * The assertions here read what the child printed or the exit code it returned; none
 * compares elapsed time. The default 5 s per-test budget is a machine-speed claim this
 * file does not mean to make.
 */
vi.setConfig({ testTimeout: 60_000 });

const repoRoot = path.resolve(import.meta.dirname, '..');

const attributionRead = await readClauseAttribution(repoRoot);
const attribution = attributionRead.attribution;
const attributedBuiltins = attributeBuiltins(WALKING_SKELETON_BUILTINS, attribution);
const diagnosticClauses = await readDiagnosticClauses(repoRoot);
const authoredRead = await readAuthoredPages(
  repoRoot,
  new Set(attributedBuiltins.map((entry) => entry.name)),
);
const authoredPages = authoredRead.pages;

/** Every generated page, as the tool renders it from this tree's registries. */
function generatedPages(
  authored: ReadonlyMap<string, AuthoredBuiltinSummary> = authoredPages,
): ReadonlyMap<string, string> {
  return generateDocs(attributedBuiltins, DIAGNOSTICS, diagnosticClauses, authored);
}

/** The first element, or the invariant a test helper needs stated as one. */
function firstOf<T>(values: readonly T[], what: string): T {
  const [first] = values;
  if (first === undefined) throw new Error(`the registry has no ${what}`);
  return first;
}

const sum = firstOf(attributedBuiltins, 'registered built-in');
const sumClause = firstOf(sum.clauses, 'clause attributed to sum');
const sumExampleClauses = sum.examples[0]?.clauses ?? [];
if (sumExampleClauses.length === 0) {
  throw new Error('sum attributes no clause to its first example');
}

const scratchDirs: string[] = [];

async function scratch(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'axiom-docs-'));
  scratchDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of scratchDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** The first registry entry, cloned so a gate case can remove exactly one thing. */
function builtin(change: Partial<AttributedBuiltin>): AttributedBuiltin {
  return {
    name: change.name ?? sum.name,
    signature: change.signature ?? sum.signature,
    summary: change.summary ?? sum.summary,
    resultOnUndetermined: change.resultOnUndetermined ?? sum.resultOnUndetermined,
    errors: change.errors ?? sum.errors,
    clauses: change.clauses ?? sum.clauses,
    examples: change.examples ?? sum.examples,
  };
}

async function gateProblems(builtins: readonly AttributedBuiltin[]): Promise<readonly string[]> {
  return docGateProblems({
    builtins,
    diagnostics: DIAGNOSTICS,
    definedClauses: await readDefinedClauses(repoRoot),
    diagnosticClauses,
  });
}

describe('generated Expr reference', () => {
  it('fails when a committed page drifts by one byte', async () => {
    const root = await scratch();
    const files = generatedPages();
    await writeDocs(root, files);

    const page = `${REFERENCE_DIR}/${attributedBuiltins[0]?.name ?? 'sum'}.md`;
    const content = files.get(page);
    if (content === undefined) throw new Error(`${page} was not generated`);
    await writeFile(path.join(root, page), `${content} `, 'utf8');

    expect(await checkDocs(root, files)).toEqual([
      `${page}: differs from the runtime registry; run \`pnpm docs:gen\``,
    ]);
  });

  it('fails when a page names no built-in in the closed set', async () => {
    const root = await scratch();
    const files = generatedPages();
    await writeDocs(root, files);
    await writeFile(path.join(root, REFERENCE_DIR, 'sum_retired.md'), '# retired\n', 'utf8');

    expect(await checkDocs(root, files)).toContain(
      `${REFERENCE_DIR}/sum_retired.md: names no built-in in the closed set the compiler dispatches on; run \`pnpm docs:gen\``,
    );
  });

  it('keeps an authored page for a built-in in the closed set', async () => {
    const root = await scratch();
    const withDigest = new Map(authoredPages);
    withDigest.set('digest', {
      signature: '`digest(coveredTargets: list, schemaVersion: integer) -> string`',
      summary: 'Returns the lowercase hexadecimal SHA-256 binding a signature carries.',
    });
    const files = generatedPages(withDigest);
    await writeDocs(root, files);
    await writeFile(path.join(root, REFERENCE_DIR, 'digest.md'), '# digest\n', 'utf8');

    expect(await checkDocs(root, files)).toEqual([]);
    const index = files.get(`${REFERENCE_DIR}/README.md`) ?? '';
    expect(index).toContain('[`digest`](./digest.md)');
  });

  it('regenerating removes a page the registry no longer produces', async () => {
    const root = await scratch();
    const files = generatedPages();
    await writeDocs(root, files);
    const retired = path.join(root, REFERENCE_DIR, 'sum_retired.md');
    await writeFile(retired, '# retired\n', 'utf8');

    // The drift report tells the reader to run `pnpm docs:gen`; that command has to clear
    // the staleness it names, or the gate cannot be satisfied by following its own advice.
    await writeDocs(root, files);

    expect(await checkDocs(root, files)).toEqual([]);
    await expect(readFile(retired, 'utf8')).rejects.toThrow();
  });

  it('refuses to rewrite the tree from a registry that cannot support a page', async () => {
    const root = await scratch();
    // A regeneration root is a checkout, so it carries the normative clause set the gate reads.
    await mkdir(path.join(root, 'spec/semantics'), { recursive: true });
    await writeFile(
      path.join(root, 'spec/semantics/expr-v1.md'),
      await readFile(path.join(repoRoot, 'spec/semantics/expr-v1.md'), 'utf8'),
      'utf8',
    );
    const files = generatedPages();
    await writeDocs(root, files);

    // A registry entry with no examples cannot be documented; regenerating from it would
    // prune the pages it no longer lists, so the refusal has to leave the tree alone.
    const regeneration = await regenerateDocs(
      root,
      [builtin({ examples: [] })],
      DIAGNOSTICS,
      diagnosticClauses,
    );

    expect(regeneration.written).toEqual([]);
    expect(regeneration.problems.join('\n')).toMatch(/at least two are required/);
    expect(await readFile(path.join(root, REFERENCE_DIR, 'add_days.md'), 'utf8')).toBe(
      files.get(`${REFERENCE_DIR}/add_days.md`),
    );
  });

  it('renders every registered example as an extractable axiom block without boilerplate', () => {
    for (const entry of attributedBuiltins) {
      const rendered = renderBuiltinPage(entry);
      expect(rendered, entry.name).not.toContain('Demonstrates `EXPR-');
      const blocks = extractExamples(`${entry.name}.md`, rendered);
      expect(
        blocks.map((block) => [block.expr, block.expected]),
        entry.name,
      ).toEqual(entry.examples.map((example) => [example.expr, example.expected]));
    }
  });

  it('lists every name in the closed built-in set with real signatures and no placeholders', () => {
    const files = generatedPages();
    const index = files.get(`${REFERENCE_DIR}/README.md`);
    if (index === undefined) throw new Error('the reference index was not generated');
    expect(index).not.toContain('authored page for a built-in');

    const documented = new Set([
      ...attributedBuiltins.map((entry) => entry.name),
      ...authoredPages.keys(),
    ]);
    expect(documented.size).toBe(BUILTIN_OPERATORS.length);
    for (const name of BUILTIN_OPERATORS) {
      expect(index, name).toContain(`\`${name}\``);
      expect(index, name).toContain(`[\`${name}\`](./${name}.md)`);
    }
    for (const entry of attributedBuiltins) {
      expect(files.has(`${REFERENCE_DIR}/${entry.name}.md`), entry.name).toBe(true);
      expect(index, entry.name).toContain(entry.signature.replaceAll('|', '\\|'));
    }
    for (const [name, entry] of authoredPages) {
      expect(index, name).toContain(entry.signature.replaceAll('|', '\\|'));
    }
  });

  it('lists an undocumented built-in under Not yet documented when absent from authoredPages', () => {
    const withoutDigest = new Map(authoredPages);
    withoutDigest.delete('digest');
    const files = generatedPages(withoutDigest);
    const index = files.get(`${REFERENCE_DIR}/README.md`) ?? '';
    expect(index).toContain('## Not yet documented');
    expect(index).toContain('- `digest`');
  });
});

describe('parseAuthoredBuiltinPage', () => {
  it('parses a valid single-line authored reference page', () => {
    const markdown = [
      '# `present`',
      '',
      'Whether a path holds a value.',
      '',
      '- **Signature:** `present(path) -> boolean`',
      '- **When an operand is undetermined:** Never — answers `false`.',
      '- **Errors raised:** none at runtime.',
      '- **Normative clauses:** `EXPR-9.1.4`',
      '',
    ].join('\n');

    expect(parseAuthoredBuiltinPage(markdown)).toEqual({
      ok: true,
      entry: {
        signature: '`present(path) -> boolean`',
        summary: 'Whether a path holds a value.',
      },
    });
  });

  it('parses a valid multi-line authored page with wrapped paragraphs and callouts', () => {
    const markdown = [
      '# `member`',
      '',
      'Reads one member of a record an expression produced.',
      'This direct call form is deprecated.',
      '',
      '> **Deprecated since 0.0.1** (`EXPR-7.1.6`, `DEPRECATED_BUILTIN`): use postfix `.col`.',
      '',
      '- **Signature:** `member(record, "name") -> T`',
      '- **When an operand is undetermined:** Propagates an undetermined',
      '  record unchanged.',
      '- **Errors raised:** `DEPRECATED_BUILTIN` (compile warning);',
      '  `UNKNOWN_IDENTIFIER` at compile time.',
      '- **Normative clauses:** `EXPR-7.1.5`,',
      '  `EXPR-7.1.6`',
      '',
    ].join('\n');

    expect(parseAuthoredBuiltinPage(markdown)).toEqual({
      ok: true,
      entry: {
        signature: '`member(record, "name") -> T`',
        summary:
          'Reads one member of a record an expression produced. This direct call form is deprecated.',
      },
    });
  });

  it.each([
    [
      'missing level-1 heading',
      'Summary.\n\n- **Signature:** `f() -> boolean`\n- **When an operand is undetermined:** Never.\n- **Errors raised:** none.\n- **Normative clauses:** `EXPR-1.1.1`\n',
      /level-1 heading/,
    ],
    [
      'missing summary paragraph',
      '# `f`\n\n- **Signature:** `f() -> boolean`\n- **When an operand is undetermined:** Never.\n- **Errors raised:** none.\n- **Normative clauses:** `EXPR-1.1.1`\n',
      /opening summary paragraph/,
    ],
    [
      'missing signature bullet',
      '# `f`\n\nSummary.\n\n- **When an operand is undetermined:** Never.\n- **Errors raised:** none.\n- **Normative clauses:** `EXPR-1.1.1`\n',
      /Signature/,
    ],
    [
      'signature without code span',
      '# `f`\n\nSummary.\n\n- **Signature:** plain text only\n- **When an operand is undetermined:** Never.\n- **Errors raised:** none.\n- **Normative clauses:** `EXPR-1.1.1`\n',
      /code-formatted signature/,
    ],
    [
      'missing undetermined bullet',
      '# `f`\n\nSummary.\n\n- **Signature:** `f() -> boolean`\n- **Errors raised:** none.\n- **Normative clauses:** `EXPR-1.1.1`\n',
      /When an operand is undetermined/,
    ],
    [
      'missing errors bullet',
      '# `f`\n\nSummary.\n\n- **Signature:** `f() -> boolean`\n- **When an operand is undetermined:** Never.\n- **Normative clauses:** `EXPR-1.1.1`\n',
      /Errors raised/,
    ],
    [
      'missing normative clauses bullet',
      '# `f`\n\nSummary.\n\n- **Signature:** `f() -> boolean`\n- **When an operand is undetermined:** Never.\n- **Errors raised:** none.\n',
      /Normative clauses/,
    ],
  ])('rejects a page with %s', (_label, markdown, pattern) => {
    const parsed = parseAuthoredBuiltinPage(markdown);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toMatch(pattern);
  });
});

describe('built-in documentation gate', () => {
  it.each([
    ['a signature', () => builtin({ signature: '' }), /signature/],
    ['doc text', () => builtin({ summary: '' }), /doc text/],
    [
      'a second example',
      () => builtin({ examples: sum.examples.slice(0, 1) }),
      /at least two are required/,
    ],
    [
      'an undetermined-input example',
      () =>
        builtin({
          examples: [
            sum.examples[0] ?? { expr: 'sum([])', expected: '"0"', clauses: sumExampleClauses },
            { expr: 'sum(["1"])', expected: '"1"', clauses: sumExampleClauses },
          ],
        }),
      /no example with an undetermined input/,
    ],
    [
      'an example demonstrating a clause it implements',
      () => builtin({ examples: sum.examples.map((example) => ({ ...example, clauses: [] })) }),
      `implements ${sumClause} without an example that demonstrates it`,
    ],
    [
      'a diagnostic code the catalogue defines',
      () => builtin({ errors: ['NOT_A_CODE' as DiagnosticCode] }),
      /NOT_A_CODE, which the diagnostics registry does not define/,
    ],
    [
      'a behaviour note for an undetermined operand',
      () => builtin({ resultOnUndetermined: '' }),
      /declares no behaviour for an undetermined operand/,
    ],
    [
      'an example that cites a clause',
      () =>
        builtin({
          examples: [
            { expr: 'sum([])', expected: '"0"', clauses: [] },
            { expr: 'sum(UNKNOWN)', expected: 'UNKNOWN', clauses: sumExampleClauses },
          ],
        }),
      /has an example that cites no clause/,
    ],
    [
      'an example that parses',
      () =>
        builtin({
          examples: [
            { expr: 'sum1([])', expected: '"0"', clauses: sumExampleClauses },
            ...sum.examples.slice(1),
          ],
        }),
      /does not parse/,
    ],
  ])('reports a registered built-in without %s', async (_label, make, expected) => {
    expect((await gateProblems([make()])).join('\n')).toMatch(expected);
  });

  it('reports a clause the normative spec does not define', async () => {
    // The committed spec defines every clause the registry implements, so the case withholds
    // one definition rather than inventing a clause id the corpus would have to spell.
    const problems = docGateProblems({
      builtins: attributedBuiltins,
      diagnostics: DIAGNOSTICS,
      definedClauses: new Set(),
      diagnosticClauses,
    });
    expect(problems.join('\n')).toContain(
      `${sumClause}, which spec/semantics/expr-v1.md does not define`,
    );
  });

  it('reports a built-in registered twice', async () => {
    expect((await gateProblems([sum, sum])).join('\n')).toMatch(/registered twice/);
  });

  it('reports a diagnostic code the specification does not define', async () => {
    const problems = docGateProblems({
      builtins: attributedBuiltins,
      diagnostics: DIAGNOSTICS,
      definedClauses: await readDefinedClauses(repoRoot),
      diagnosticClauses: new Map(),
    });
    expect(problems.join('\n')).toContain(
      'diagnostic ROW_IDENTITY: no clause of spec/semantics/expr-v1.md defines it',
    );
  });
});

describe('clause attribution join', () => {
  it('reports an attribution entry for a built-in the registry does not document', () => {
    const extra = {
      ...attribution,
      builtins: {
        ...attribution.builtins,
        sum_retired: { clauses: [], examples: {} },
      },
    };
    expect(attributionProblems(WALKING_SKELETON_BUILTINS, extra)).toContain(
      `${CLAUSE_ATTRIBUTION_PATH}: names sum_retired, which no documented built-in defines`,
    );
  });

  it('reports a documented built-in with no attribution entry', () => {
    const partial = { ...attribution.builtins };
    delete partial['sum'];

    expect(
      attributionProblems(WALKING_SKELETON_BUILTINS, { ...attribution, builtins: partial }).join(
        '\n',
      ),
    ).toContain(`builtin sum: has no entry in ${CLAUSE_ATTRIBUTION_PATH}`);
  });

  it('reports an attributed example the registry does not document', () => {
    const entry = attribution.builtins['sum'];
    if (entry === undefined) throw new Error('the attribution has no sum entry');
    const extra = {
      ...attribution,
      builtins: {
        ...attribution.builtins,
        sum: {
          clauses: entry.clauses,
          examples: { ...entry.examples, 'sum(["9"])': [] },
        },
      },
    };

    expect(attributionProblems(WALKING_SKELETON_BUILTINS, extra).join('\n')).toContain(
      'builtin sum: attribution names an example the registry does not document: sum(["9"])',
    );
  });

  it('reports a documented example with no attribution', () => {
    const entry = attribution.builtins['sum'];
    if (entry === undefined) throw new Error('the attribution has no sum entry');
    const examples = { ...entry.examples };
    delete examples['sum([])'];

    expect(
      attributionProblems(WALKING_SKELETON_BUILTINS, {
        ...attribution,
        builtins: {
          ...attribution.builtins,
          sum: { clauses: entry.clauses, examples },
        },
      }).join('\n'),
    ).toContain('builtin sum: example has no attribution: sum([])');
  });
});

describe('docs gate invocation', () => {
  const tsxCli = path.join(repoRoot, 'node_modules/tsx/dist/cli.mjs');

  it.each(['gen-expr-docs.ts', 'extract-doc-examples.ts'])(
    'runs %s even when it is reached through a symlinked path',
    async (tool) => {
      const root = await scratch();
      // A checkout, a `tools` directory or an absolute script path behind a symlink is how
      // many developers and runners actually spell the path. A guard comparing spellings
      // instead of real paths would exit 0 here having checked nothing at all.
      await symlink(path.join(repoRoot, 'tools'), path.join(root, 'tools'), 'dir');
      const result = spawnSync(
        process.execPath,
        [tsxCli, path.join(root, 'tools', tool), '--not-a-mode'],
        { cwd: root, encoding: 'utf8' },
      );

      expect(`${result.stdout}${result.stderr}`).toMatch(/unknown argument `--not-a-mode`/);
      expect(result.status).toBe(2);
    },
    30_000,
  );
});

/** A scratch checkout carrying the spec, attribution and generated docs the gates read. */
async function docsTree(): Promise<string> {
  const root = await scratch();
  await mkdir(path.join(root, 'spec/semantics'), { recursive: true });
  await mkdir(path.join(root, 'spec/corpus/expr'), { recursive: true });
  await cp(
    path.join(repoRoot, 'spec/semantics/expr-v1.md'),
    path.join(root, 'spec/semantics/expr-v1.md'),
  );
  await cp(path.join(repoRoot, CLAUSE_ATTRIBUTION_PATH), path.join(root, CLAUSE_ATTRIBUTION_PATH));
  await cp(path.join(repoRoot, 'docs/expr'), path.join(root, 'docs/expr'), { recursive: true });
  await cp(path.join(repoRoot, 'docs/llms.txt'), path.join(root, 'docs/llms.txt'));
  return root;
}

describe('composed docs gate', () => {
  it('reports a one-byte drift through checkGeneratedDocs, not only through the registry gate', async () => {
    // The registry-gate tests prove each condition in isolation. This one proves the
    // shipped composition still calls them: a page that differs from what the registry
    // renders is a problem when the gate reads the tree, not only when a helper is called.
    const root = await docsTree();
    await appendFile(path.join(root, REFERENCE_DIR, 'sum.md'), ' ');
    const problems = await checkGeneratedDocs(root);
    expect(problems.join('\n')).toMatch(/sum\.md: differs from the runtime registry/);
  });

  it('reports a missing generated page through checkGeneratedDocs', async () => {
    const root = await docsTree();
    await rm(path.join(root, REFERENCE_DIR, 'sum.md'));
    const problems = await checkGeneratedDocs(root);
    expect(problems.join('\n')).toMatch(/sum\.md: missing/);
  });

  it('reports a diagnostic code the specification no longer defines', async () => {
    const root = await docsTree();
    const file = path.join(root, 'spec/semantics/expr-v1.md');
    const spec = await readFile(file, 'utf8');
    const without = spec.replace(/`ROW_IDENTITY` \(a rule[^)]*\)/, '');
    expect(without).not.toBe(spec);
    await writeFile(file, without, 'utf8');
    expect((await checkGeneratedDocs(root)).join('\n')).toMatch(
      /diagnostic ROW_IDENTITY: no clause of spec\/semantics\/expr-v1\.md defines it/,
    );
  });

  it('reports attribution drift through checkGeneratedDocs', async () => {
    const root = await docsTree();
    await writeFile(
      path.join(root, CLAUSE_ATTRIBUTION_PATH),
      JSON.stringify({
        ...attribution,
        builtins: {
          ...attribution.builtins,
          sum_retired: { clauses: [], examples: {} },
        },
      }),
      'utf8',
    );
    const problems = await checkGeneratedDocs(root);
    expect(problems.join('\n')).toMatch(/sum_retired, which no documented built-in defines/);
  });
});

describe('generated diagnostics catalogue', () => {
  it('carries every registered code with its cause, example, fix and defining clause', () => {
    const page = renderDiagnostics(DIAGNOSTICS, diagnosticClauses);
    for (const doc of DIAGNOSTICS) {
      expect(page, doc.code).toContain(`### \`${doc.code}\``);
      expect(page, doc.code).toContain(`- **Cause:** ${doc.cause}`);
      expect(page, doc.code).toContain(`- **Minimal example:** ${doc.example}`);
      expect(page, doc.code).toContain(`- **Fix:** ${doc.fix}`);
      const [clause] = diagnosticClauses.get(doc.code) ?? [];
      if (clause === undefined) throw new Error(`${doc.code} has no defining clause`);
      expect(page, doc.code).toContain(`- **Defined by:** [\`${clause}\`]`);
    }
  });

  it('fails the gate when the renderer stops naming the clause, as the stub did', () => {
    // The stub this gate was written for returned `''` for every code and rendered an empty code
    // span. The map is intact, so only the rendered text can catch it.
    const stub = renderDiagnostics(DIAGNOSTICS, new Map());
    expect(stub).toContain('- **Defined by:** **no clause defines it**');
    expect(diagnosticsCatalogueProblems(stub, DIAGNOSTICS, diagnosticClauses).join('\n')).toMatch(
      /does not name its defining clause/,
    );
  });

  it('fails the gate when a code has no defining clause', () => {
    expect(diagnosticsCatalogueProblems('', DIAGNOSTICS, new Map()).join('\n')).toMatch(
      /has no defining clause/,
    );
  });

  it('assigns runtime and compile codes to their respective §18 definitions', () => {
    const definitions = diagnosticClausesIn(
      [
        '[EXPR-18.1.1] The runtime code is `ENGINE_ERROR`.',
        '',
        '[EXPR-18.1.2] The compile code is `UNKNOWN_IDENTIFIER`.',
        '',
      ].join('\n'),
      new Set(['ENGINE_ERROR', 'UNKNOWN_IDENTIFIER']),
    );

    expect(definitions.get('ENGINE_ERROR')).toEqual(['EXPR-18.1.1']);
    expect(definitions.get('UNKNOWN_IDENTIFIER')).toEqual(['EXPR-18.1.2']);
  });

  it('ignores a code mentioned outside §18', () => {
    const definitions = diagnosticClausesIn(
      [
        '[EXPR-7.1.1] A name outside the set is `ENGINE_ERROR` at compile time.',
        '',
        '[EXPR-18.1.1] The runtime codes are `UNDETERMINED` and `ENGINE_ERROR`.',
        '',
      ].join('\n'),
      new Set(['ENGINE_ERROR', 'UNDETERMINED']),
    );
    expect(definitions.get('ENGINE_ERROR')).toEqual(['EXPR-18.1.1']);
    expect(definitions.get('UNDETERMINED')).toEqual(['EXPR-18.1.1']);
  });

  it('renders only the compile warnings into its advisory section', () => {
    // A synthetic registry, so the section is proved by the renderer rather than by whichever
    // codes this checkout happens to warn on: one compile warning, one compile error and one
    // runtime code. Only the warning is advisory, and only the warning belongs in the table.
    const docs: readonly DiagnosticDoc[] = [
      {
        code: 'CONSTANT_COMPARISON',
        stage: 'compile',
        severity: 'warn',
        messageKey: 'compile.constant_comparison',
        cause: 'A comparison is always true.',
        example: '1 == 1',
        fix: 'Remove the comparison.',
      },
      {
        code: 'DUPLICATE_WRITER',
        stage: 'compile',
        severity: 'block',
        messageKey: 'compile.duplicate_writer',
        cause: 'Two rules write one field.',
        example: 'Two `compute` rules over `f_total`.',
        fix: 'Remove one writer.',
      },
      {
        code: 'ENGINE_ERROR',
        stage: 'runtime',
        severity: 'block',
        messageKey: 'runtime.engine_error',
        cause: 'The evaluator raised.',
        example: 'A malformed port.',
        fix: 'Fix the port.',
      },
    ];

    const page = renderDiagnostics(docs, new Map());
    // Named first, so a renderer that dropped the section fails on the heading rather than on a
    // slice of the last character.
    expect(page).toContain('## Compile warnings');
    const advisory = page.slice(page.indexOf('## Compile warnings'));
    expect(advisory).toContain('| `CONSTANT_COMPARISON` | `compile.constant_comparison` |');
    expect(advisory).not.toContain('DUPLICATE_WRITER');
    expect(advisory).not.toContain('ENGINE_ERROR');
    // The same code keeps its place in the per-stage problem codes, so the advisory table is a
    // second view of the registry and never a replacement for it.
    expect(page).toContain('### `CONSTANT_COMPARISON`');
  });

  it('renders every deprecated built-in the registry names, with its advice', () => {
    // `renderDiagnostics` reads `DEPRECATED_BUILTINS` because the table is a projection of one
    // closed registry; rendering it from that registry is the whole claim, so an empty table or a
    // name without its replacement is the failure this pins.
    expect(DEPRECATED_BUILTINS.length).toBeGreaterThan(0);
    const page = renderDiagnostics(DIAGNOSTICS, diagnosticClauses);
    expect(page).toContain('## Deprecated built-ins');
    for (const entry of DEPRECATED_BUILTINS) {
      expect(page, entry.name).toContain(
        `| \`${entry.name}\` | ${entry.since} | ${entry.replacement} | ${entry.reason} |`,
      );
    }
  });
});

describe('the generated authoring page', () => {
  const page = (): string => {
    const content = generatedPages().get(LLMS_TXT_PATH);
    if (content === undefined) throw new Error(`${LLMS_TXT_PATH} was not generated`);
    return content;
  };

  it('states every section once, in the order the module declares', () => {
    const headings = [...page().matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    expect(headings).toEqual([...LLMS_SECTIONS]);
  });

  it('is within the one ceiling the renderer declares', () => {
    expect(Buffer.byteLength(page(), 'utf8')).toBeLessThanOrEqual(LLMS_TXT_CEILING_BYTES);
    expect(llmsTxtProblems(page())).toEqual([]);
  });

  it('reports a page over the ceiling instead of accepting it', () => {
    const oversized = `${page()}\n${'x'.repeat(LLMS_TXT_CEILING_BYTES)}`;
    expect(llmsTxtProblems(oversized)).toEqual([
      expect.stringContaining(
        `${LLMS_TXT_PATH}: ${String(Buffer.byteLength(oversized, 'utf8'))} bytes exceeds the declared ceiling`,
      ),
    ]);
  });

  it('carries signatures for all 88 built-ins and every diagnostic code', () => {
    const content = page();
    for (const entry of attributedBuiltins) expect(content, entry.name).toContain(entry.signature);
    for (const [name, entry] of authoredPages) expect(content, name).toContain(entry.signature);
    for (const name of BUILTIN_OPERATORS) expect(content, name).toContain(`${name}(`);
    for (const doc of DIAGNOSTICS) expect(content, doc.code).toContain(`\`${doc.code}\``);
  });

  it('fails when the committed page drifts by one byte or goes missing', async () => {
    const root = await docsTree();
    await appendFile(path.join(root, LLMS_TXT_PATH), ' ', 'utf8');
    expect((await checkGeneratedDocs(root)).join('\n')).toMatch(
      /docs\/llms\.txt: differs from the runtime registry/,
    );
    await rm(path.join(root, LLMS_TXT_PATH));
    expect((await checkGeneratedDocs(root)).join('\n')).toMatch(/docs\/llms\.txt: missing/);
  });

  it('refuses to write a page that is over its ceiling', async () => {
    // The ceiling is a property of the generated page rather than a registry mistake, so the
    // refusal has to happen where the page is produced: writing a page the check then rejects
    // would be drift the repository cannot clear by following the gate's own advice.
    const root = await docsTree();
    const before = await readFile(path.join(root, LLMS_TXT_PATH), 'utf8');
    const bloated = attributedBuiltins.map((entry, index) =>
      index === 0 ? { ...entry, summary: 'x'.repeat(LLMS_TXT_CEILING_BYTES) } : entry,
    );
    const regeneration = await regenerateDocs(root, bloated, DIAGNOSTICS, diagnosticClauses);

    expect(regeneration.written).toEqual([]);
    expect(regeneration.problems.join('\n')).toMatch(/exceeds the declared ceiling/);
    expect(await readFile(path.join(root, LLMS_TXT_PATH), 'utf8')).toBe(before);
  });
});
