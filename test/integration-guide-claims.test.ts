import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  parseScenarioSuite,
  runScenarioSuite,
  verifyPublishReadiness,
} from '@azx-pbc/axiom-compiler';
import {
  checkWrite,
  createEngine,
  describeFormState,
  evaluate,
  evaluateSubmission,
  inspectDeps,
  resolveOverlay,
} from '@azx-pbc/axiom-runtime';
import { formatMessage } from '@azx-pbc/axiom-runtime/messages';
import type { MessageParam } from '@azx-pbc/axiom-runtime/messages';
import type {
  AccessOverlay,
  CompiledSchema,
  EvaluationInput,
  EvaluationReport,
  FieldAccess,
} from '@azx-pbc/axiom-runtime';

/**
 * The claims the adoption guides make about engine behaviour, executed.
 *
 * `pnpm docs:snippets:check` proves every fenced snippet compiles against the packed packages. A
 * guide's prose claim about what a call *does* survives that proof untouched, so
 * the claims a host is most likely to build on — which access states refuse a user write, what
 * `describeFormState` does with a value the principal may not read, how the session lifetime
 * works, and the external-fact rulings the backend guide tabulates — are derived from the
 * shipped code here and then required of the guide that states them. The backend guide's worked
 * example is imported from the guide itself, not restated in this file.
 */

const REPOSITORY = join(import.meta.dirname, '..');
const GUIDES = join(REPOSITORY, 'docs', 'integration');

/** One guide's prose with its line wrapping collapsed, so a claim reads as one sentence. */
function guide(file: string): string {
  return readFileSync(join(GUIDES, file), 'utf8').replace(/\s+/g, ' ');
}

/** The fenced TypeScript blocks of one guide, verbatim: the code a host copies. */
function snippets(file: string): readonly string[] {
  const text = readFileSync(join(GUIDES, file), 'utf8');
  return [...text.matchAll(/```(?:typescript|tsx|ts)\n([\s\S]*?)```/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

/** One fenced block of a guide, selected by the first line of its source. */
function fenced(file: string, firstLine: string): string {
  const block = snippets(file).find((source) => source.startsWith(firstLine));
  if (block === undefined) throw new Error(`${file} has no fenced block starting ${firstLine}`);
  return block;
}

const ACCESS_STATES = [
  'read_write',
  'read_only',
  'write_only',
  'masked',
  'hidden',
] as const satisfies readonly FieldAccess[];

/** Whether the engine refuses a `user`-origin write under one access state. */
function refusesUserWrite(access: FieldAccess): boolean {
  return (
    checkWrite({
      ref: { fieldId: 'f_value' },
      origin: 'user',
      access,
      enabled: true,
      primitive: 'string',
      item: false,
      changed: true,
    }) !== undefined
  );
}

describe('the adoption guides state what the engine does', () => {
  it('states the studio publish exceptions and the removal refusal', () => {
    const text = guide('admin-studio.md');

    expect(text).toMatch(/reachable branch|total predicate/);
    expect(text).toContain('`removal_forbidden`');
    expect(text).not.toMatch(/`requires-upcaster` for a recorded declaration .* no longer states/);
  });

  it('keeps studio translation host-owned and its batch refusal visible', () => {
    const text = guide('admin-studio.md');

    expect(text).toContain('text: translate(missing)');
    expect(text).not.toContain('text: missing.sourceText');
    expect(text).not.toContain('return committed.ok ? committed.document : document;');
  });

  it('names exactly the access states that refuse a user write', () => {
    // `[ACCESS-1.2.1]`: a user write to `write_only` succeeds. The state exists so a user can
    // supply a value they must not read back, so a guide that lists it among the refusals
    // teaches a host to disable the very control the state is for.
    const refused = ACCESS_STATES.filter(refusesUserWrite);
    expect(refused).toEqual(['read_only', 'masked', 'hidden']);

    const claim = /`user`-origin write to ([^.]*?) field is refused/.exec(
      guide('rbac-and-access.md'),
    );
    expect(claim, 'the RBAC guide no longer states which writes it refuses').not.toBeNull();
    const named = [...(claim?.[1] ?? '').matchAll(/`([a-z_]+)`/g)].flatMap((match) =>
      match[1] === undefined ? [] : [match[1]],
    );
    expect(named.toSorted()).toEqual([...refused].toSorted());
  });

  it('keeps an unheld Hawaii shipping choice required in the availability matrix', () => {
    // The runtime case is `does not invent a held carrier when shipping is absent or null` in
    // test/corpus/configurators.test.ts: required shipping blocks, while the shipping rule does not.
    // The matrix must not erase that decided blocker merely because both carrier codes are refused.
    const page = readFileSync(join(REPOSITORY, 'docs/authoring/configurators.md'), 'utf8');
    const row = page
      .split('\n')
      .find((line) => line.startsWith('| Hawaii or Alaska, no method held'));
    expect(row).toContain('`BLOCKED` on the `required` shipping choice');
    expect(row).toContain(
      'the shipping rule passes and the unheld codes add no availability blocker',
    );
  });

  it('states the session lifetime the provider enforces', () => {
    // `FormProvider` creates its session once per mount (`packages/react/src/FormProvider.tsx`):
    // a different artifact throws, and a different starting record is not adopted — the values
    // entered so far belong to the open session. A guide that says a new record "replaces the
    // session" teaches exactly the stale-record bug the key exists to prevent.
    const text = guide('host-a-form.md');
    const replacementClaims = text
      .split('. ')
      .filter((sentence) => sentence.includes('replaces the session'));
    expect(replacementClaims).toEqual([]);
    expect(text).toMatch(/reset\(values\)/);
  });

  it('keeps the worked form example accessible', () => {
    // Measure 10 names the markup the host copies: a semantic heading, a control associated
    // with a label, and one announced region for blocking failures. The snippet compiles in
    // `pnpm docs:snippets:check`; this pins what compiling does not.
    const example =
      /```(?:typescript|tsx|ts)([\s\S]*?)```/.exec(guide('host-a-form.md'))?.[1] ?? '';
    expect(example).not.toBe('');
    expect(example).toMatch(/<h[1-6][\s>]/);
    // Associated by `htmlFor`/`id` on the element id the binding states — never `bindingKey`,
    // which may carry a natural row key's whitespace — and the failure text has its own id for
    // `aria-describedby`.
    expect(example).toMatch(/id=\{field\.a11y\.controlId\}/);
    expect(example).toMatch(/htmlFor=\{field\.a11y\.controlId\}/);
    expect(example).toMatch(/aria-describedby=\{/);
    expect(example).toMatch(/id=\{field\.a11y\.errorId\}/);
    expect(example).toContain('value={field.text}');
    expect(example).not.toContain('String(field.value)');
    expect(example).toMatch(/role="alert"/);
  });

  it('keeps a hidden field out of the settlement snippet entirely', () => {
    // The matrix's hidden arm is an existence-oracle defence, not a static-value variant. The
    // copied helper must return before it can paint a label, a value or a deferral sentence.
    const block = fenced(
      'host-a-form.md',
      "import type { FieldProps } from '@azx-pbc/axiom-react';",
    );
    expect(block).toContain("'hidden'");
    expect(block).toMatch(/if \(!field\.visible \|\| field\.withheldReason === 'hidden'\)/u);
    expect(block).toContain("return 'hidden';");
  });

  it('states the hint helper the React package actually ships', () => {
    // `packages/react/src/hints.ts` declares `getInputHints(control: Control | undefined)` and
    // the package README publishes that signature: hints are resolved from a declared control
    // kind, so a host that follows a `getInputHints(fieldId)` call gets a type error.
    const text = guide('host-a-form.md');
    const calls = [...text.matchAll(/getInputHints\(([^)]*)\)/g)].flatMap((match) =>
      match[1] === undefined ? [] : [match[1]],
    );
    expect(calls).toEqual(['control']);
  });

  it('answers an undetermined guard as undetermined, never as a failure', async () => {
    const { guardVerdict, compileGuard } = await guardExample();
    // The guide's declarations make `open_count` optional, so a record that does not carry it
    // is an absent top-level reading. Its value is the `UNKNOWN` sentinel — an object, not a
    // boolean — which is exactly the input that would reach the guide's
    // `guard.value === true ? 'PASS' : 'FAIL'` and be reported as a hard failure, were
    // `evaluateExpr` to test booleanness before it tested undetermined. It tests undetermined
    // first (`packages/runtime/src/eval/evaluate-expr.ts`), and the guide's verdict is only
    // correct because of that ordering in another package — so the ordering is pinned here.
    const absent: EvaluationInput = { values: {}, context: { account_state: 'open' } };
    expect(compileGuard('context.open_count').ok).toBe(true);
    expect(guardVerdict('context.open_count', absent, {})).toBe('UNKNOWN');
    expect(guardVerdict('context.open_count > 1', absent, {})).toBe('UNKNOWN');

    // The determined branches, so the arm above is not passing by refusing everything: a
    // scalar that is not a true guard fails, and a decided boolean guard passes.
    const present: EvaluationInput = {
      values: {},
      context: { account_state: 'open', open_count: 3 },
    };
    expect(guardVerdict('context.open_count', present, {})).toBe('FAIL');
    expect(guardVerdict('context.open_count > 1', present, {})).toBe('PASS');
    // A refusal stays data: an identifier the declarations do not carry is never a verdict.
    expect(guardVerdict('context.no_such_root', present, {})).toBe('refused');
  });

  it('describes a field the principal may not read as present and withheld', () => {
    const compiled: CompiledSchema = {
      schemaId: 'guide_claims',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      rules: [],
    };
    const state = describeFormState(
      compiled,
      {
        values: { f_note: 'SENTINEL-a-note-the-principal-may-not-read' },
        overlay: {
          accessVersion: 3,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_note', access: 'masked' }],
        },
      },
      {},
    );
    // The entry stays: it carries the access answer and a withheld value, which is how a
    // control and an agent know the field exists and must not be read.
    expect(state.fields.map((field) => field.fieldId)).toEqual(['f_note']);
    expect(state.fields[0]?.value.kind).toBe('withheld');
    expect(JSON.stringify(state)).not.toContain('SENTINEL-a-note-the-principal-may-not-read');

    // The agent-loop guide is where an integrator learns to iterate `state.fields`, so it
    // must not claim such a field has been filtered out of that list.
    const text = guide('backend-and-guards.md');
    expect(text).not.toMatch(/absent from `state\.fields`/);
    expect(text).toMatch(/`withheld`/);
  });
});

/** One name a README's table states, and the manifest door its row names. */
interface SurfaceName {
  readonly door: string;
  readonly name: string;
}

/** The backticked spans of one markdown table cell. */
function ticked(cell: string): readonly string[] {
  return [...cell.matchAll(/`([^`]+)`/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

/** One README's public-surface table: its header and its body rows, as cells. */
function surfaceTable(readme: string): {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
} {
  const text = readFileSync(readme, 'utf8');
  const section = text.split('## Public surface')[1];
  if (section === undefined) throw new Error(`${readme} has no \`## Public surface\` section`);
  const cells = (section.split('\n## ')[0] ?? '')
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) =>
      line
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim()),
    )
    .filter((row) => !row.every((cell) => /^:?-+:?$/.test(cell)));
  const [header, ...rows] = cells;
  if (header === undefined) throw new Error(`${readme} has no public-surface table`);
  return { header, rows };
}

/**
 * The names one README table states.
 *
 * The runtime and compiler tables list identifiers in an `Exports` column; the React table lists
 * call shapes in an `Export` column, so its leading identifier is the name. Only the runtime
 * table has a `Door` column; a table without one documents the package root.
 */
function documentedNames(readme: string, shape: 'identifiers' | 'signatures'): SurfaceName[] {
  const { header, rows } = surfaceTable(readme);
  const nameColumn = header.indexOf(shape === 'identifiers' ? 'Exports' : 'Export');
  const doorColumn = header.indexOf('Door');
  if (nameColumn < 0) throw new Error(`${readme}'s table has no identifier column`);
  return rows.flatMap((cells) => {
    const door = doorColumn < 0 ? '.' : (cells[doorColumn] ?? '.').replaceAll('`', '');
    return ticked(cells[nameColumn] ?? '').flatMap((span) => {
      const name = shape === 'identifiers' ? span : /^[A-Za-z_$][\w$]*/.exec(span)?.[0];
      return name === undefined ? [] : [{ door, name }];
    });
  });
}

/** The declaration file a manifest door publishes, from the package's own `exports`. */
function declarationEntry(directory: string, door: string): string {
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
    readonly exports: Readonly<Record<string, { readonly types?: string }>>;
  };
  const entry = manifest.exports[door]?.['types'];
  if (entry === undefined) throw new Error(`the manifest publishes no declarations for ${door}`);
  return join(directory, entry);
}

/** The declaration file one emitted specifier names, preferring the types over the runtime. */
function declarationFile(from: string, specifier: string): string | undefined {
  const target = resolve(dirname(from), specifier);
  const candidates = [
    target.replace(/\.js$/, '.d.ts'),
    join(target.replace(/\.js$/, ''), 'index.d.ts'),
    target,
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

const DECLARED_EXPORT =
  /export\s+(?:declare\s+)?(?:abstract\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g;
const STAR_EXPORT = /export\s+(?:type\s+)?\*\s+from\s+['"]([^'"]+)['"]/g;
const NAMED_EXPORT = /export\s+(?:type\s+)?\{([^}]*)\}\s*(?:from\s+['"]([^'"]+)['"])?/g;

/** Every name a declaration entry re-exports, through `export *` and named export lists. */
function declarationExports(entry: string, visited = new Set<string>()): Set<string> {
  const names = new Set<string>();
  if (visited.has(entry)) return names;
  visited.add(entry);
  const text = readFileSync(entry, 'utf8');
  for (const match of text.matchAll(DECLARED_EXPORT)) {
    if (match[1] !== undefined) names.add(match[1]);
  }
  for (const match of text.matchAll(STAR_EXPORT)) {
    const specifier = match[1];
    const next = specifier === undefined ? undefined : declarationFile(entry, specifier);
    if (next === undefined) continue;
    for (const name of declarationExports(next, visited)) names.add(name);
  }
  for (const match of text.matchAll(NAMED_EXPORT)) {
    for (const part of (match[1] ?? '').split(',')) {
      const cleaned = part.replace(/^\s*type\s+/, '').trim();
      if (cleaned === '') continue;
      // `export { local as public }` publishes the alias.
      const alias = cleaned.split(/\s+as\s+/);
      const name = (alias[1] ?? alias[0])?.trim();
      if (name !== undefined && name !== '') names.add(name);
    }
  }
  return names;
}

/**
 * The package READMEs' public-surface tables, checked against what the packages publish.
 *
 * `pnpm docs:snippets:check` proves a guide's fenced snippets compile against the packed
 * tarballs, but it extracts only the pages `tools/extract-doc-snippets.ts` names: a package
 * README's table is neither extracted nor typechecked, so it can name an export the package does
 * not ship — the runtime's table listed six internal budget constants and a projection type that
 * no door exports. The table is the door an integrator reads before writing an import, so each
 * name in it is required here to be an export of the door its row names.
 *
 * The names are read from the built declarations (`tsc -b`, which `pretest` runs) rather than
 * the sources: the question is what a consumer's `import` resolves, and `dist` is the answer the
 * manifest publishes.
 */
describe('the package READMEs name only what the packages export', () => {
  it.each([
    { package: 'runtime', shape: 'identifiers' as const },
    { package: 'compiler', shape: 'identifiers' as const },
    { package: 'react', shape: 'signatures' as const },
    { package: 'builder', shape: 'identifiers' as const },
  ])('$package', ({ package: name, shape }) => {
    const directory = join(REPOSITORY, 'packages', name);
    const published = new Map<string, ReadonlySet<string>>();
    const missing = documentedNames(join(directory, 'README.md'), shape)
      .filter(({ door, name: documented }) => {
        let exported = published.get(door);
        if (exported === undefined) {
          exported = declarationExports(declarationEntry(directory, door));
          published.set(door, exported);
        }
        return !exported.has(documented);
      })
      .map(({ door, name: documented }) => `${door} -> ${documented}`);
    expect(missing).toEqual([]);
  });
});

/** What the backend guide's two executable blocks export, as this suite uses them. */
interface ExternalFactExample {
  readonly rules: CompiledSchema;
  readonly decide: (
    facts: Readonly<Record<string, string>>,
    values: Readonly<Record<string, unknown>>,
  ) => string;
  readonly externalRuling: (report: EvaluationReport) => string;
  readonly replay: (
    rules: CompiledSchema,
    archived: { readonly input: EvaluationInput; readonly reportHash: string },
  ) => { readonly reproduced: boolean; readonly reportHash: string };
}

/**
 * A document with a server-only check.
 *
 * The guide's own example cannot supply one — every rule in it is `evaluateOn: 'client'`, so no
 * tier defers it — and a deferred check is exactly the case the guide's ruling function must not
 * read as a pass. The function under test is still the guide's imported one; only the report it
 * is handed is built here.
 */
const SERVER_ONLY_DOCUMENT = {
  schemaId: 'service_request',
  schemaVersion: 1,
  exprVersion: 1,
  context: {
    roots: [{ path: 'duplicate_service', primitive: 'string', nullability: 'required' }],
  },
  fields: [{ fieldId: 'f_service_ref', primitive: 'string', control: 'text' }],
  rules: [
    {
      ruleId: 'r_no_confirmed_duplicate',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_service_ref',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.no_confirmed_duplicate',
      expr: 'context.duplicate_service != "confirmed"',
    },
  ],
  messages: {
    'validate.no_confirmed_duplicate': { en: 'A service already exists for this address.' },
  },
};

function serverOnlyRules(): CompiledSchema {
  const result = compile(JSON.stringify(SERVER_ONLY_DOCUMENT));
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.code} at ${entry.path}`).join('; '));
  }
  return result.schema;
}

let loaded: ExternalFactExample | undefined;

/**
 * The backend guide's own worked example, executed.
 *
 * The two fenced blocks are written to a scratch directory inside the repository — Node's
 * resolution finds the workspace packages from there — and imported, so the document these
 * tests compile is the document the guide publishes. A copy held in this file would prove the
 * copy: an `expr` the compiler refuses, a declaration the engine rejects or a fourth rule added
 * to the fence would leave every other gate green, because `pnpm docs:snippets:check` only
 * typechecks a snippet and never runs it.
 */
async function externalFactExample(): Promise<ExternalFactExample> {
  if (loaded !== undefined) return loaded;
  const directory = mkdtempSync(join(REPOSITORY, '.guide-example-'));
  try {
    writeFileSync(
      join(directory, 'facts.ts'),
      fenced('backend-and-guards.md', "import { compile } from '@azx-pbc/axiom-compiler';"),
      'utf8',
    );
    writeFileSync(
      join(directory, 'replay.ts'),
      fenced(
        'backend-and-guards.md',
        "import { evaluate } from '@azx-pbc/axiom-runtime';\nimport type { CompiledSchema, EvaluationInput }",
      ),
      'utf8',
    );
    const facts = (await import(pathToFileURL(join(directory, 'facts.ts')).href)) as {
      readonly externalFactRules: () => CompiledSchema;
      readonly decide: ExternalFactExample['decide'];
      readonly externalRuling: ExternalFactExample['externalRuling'];
    };
    const replay = (await import(pathToFileURL(join(directory, 'replay.ts')).href)) as {
      readonly replay: ExternalFactExample['replay'];
    };
    loaded = {
      rules: facts.externalFactRules(),
      decide: facts.decide,
      externalRuling: facts.externalRuling,
      replay: replay.replay,
    };
    return loaded;
  } finally {
    // The modules are in memory once imported; the sources are not needed after this.
    rmSync(directory, { recursive: true, force: true });
  }
}

/** What the backend guide's standalone-guard block exports, as this suite uses it. */
interface GuardExample {
  readonly compileGuard: (source: string) => { readonly ok: boolean };
  readonly guardVerdict: (
    source: string,
    input: EvaluationInput,
    env: Readonly<Record<string, never>>,
  ) => string;
}

let guardLoaded: GuardExample | undefined;

/**
 * The backend guide's standalone-guard block, imported the same way: the verdict function
 * under test is the one the guide publishes, not a restatement of it.
 */
async function guardExample(): Promise<GuardExample> {
  if (guardLoaded !== undefined) return guardLoaded;
  const directory = mkdtempSync(join(REPOSITORY, '.guide-example-'));
  try {
    writeFileSync(
      join(directory, 'guard.ts'),
      fenced('backend-and-guards.md', "import { compileExpr } from '@azx-pbc/axiom-compiler';"),
      'utf8',
    );
    guardLoaded = (await import(pathToFileURL(join(directory, 'guard.ts')).href)) as GuardExample;
    return guardLoaded;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const SUBMITTED = { f_postcode: 'AB1 2CD', f_service_ref: 'S-1000' };

/** One evaluation of the guide's document over the given connector answers. */
function settle(
  rules: CompiledSchema,
  facts: Readonly<Record<string, string>>,
): { readonly reportStatus: string; readonly rules: Readonly<Record<string, string>> } {
  const input: EvaluationInput = { values: SUBMITTED, context: facts };
  const report = evaluate(rules, input, { tier: 'server' });
  return {
    reportStatus: report.status,
    rules: Object.fromEntries(report.rules.map((rule) => [rule.ruleId, rule.status])),
  };
}

describe('the backend guide states the ratified external-fact rulings', () => {
  it.each([
    {
      answer: 'a found address with no duplicate',
      facts: { address_lookup: 'found', duplicate_service: 'none' },
      reportStatus: 'PASS',
      address: 'PASS',
      duplicate: 'PASS',
    },
    {
      answer: 'an address the service could not match',
      facts: { address_lookup: 'not_found', duplicate_service: 'none' },
      reportStatus: 'PASS',
      address: 'FAIL',
      duplicate: 'PASS',
    },
    {
      answer: 'a confirmed duplicate service',
      facts: { address_lookup: 'found', duplicate_service: 'confirmed' },
      reportStatus: 'FAIL',
      address: 'PASS',
      duplicate: 'FAIL',
    },
  ])('$answer settles to the ruled status', async ({ facts, reportStatus, address, duplicate }) => {
    const { rules } = await externalFactExample();
    expect(settle(rules, facts)).toEqual({
      reportStatus,
      rules: {
        r_address_resolved: address,
        r_duplicate_review: 'PASS',
        r_no_confirmed_duplicate: duplicate,
      },
    });
  });

  it('warns on a miss without blocking, and blocks a confirmed duplicate', async () => {
    const { rules } = await externalFactExample();
    const warned = evaluate(
      rules,
      { values: SUBMITTED, context: { address_lookup: 'not_found', duplicate_service: 'none' } },
      { tier: 'server' },
    );
    // The warning is a rule result at `warn`: the reason the submit is not blocked.
    expect(warned.rules.find((rule) => rule.ruleId === 'r_address_resolved')).toMatchObject({
      status: 'FAIL',
      severity: 'warn',
    });
    expect(warned.status).toBe('PASS');

    const blocked = evaluate(
      rules,
      { values: SUBMITTED, context: { address_lookup: 'found', duplicate_service: 'confirmed' } },
      { tier: 'server' },
    );
    expect(blocked.rules.find((rule) => rule.ruleId === 'r_no_confirmed_duplicate')).toMatchObject({
      status: 'FAIL',
      severity: 'block',
    });
    expect(blocked.status).toBe('FAIL');
  });

  it('refers a probable duplicate to a reviewer instead of passing or refusing it', async () => {
    const { rules, externalRuling } = await externalFactExample();
    const referred = evaluate(
      rules,
      { values: SUBMITTED, context: { address_lookup: 'found', duplicate_service: 'probable' } },
      { tier: 'server' },
    );
    // `SCREEN_REFER` is a decision, so the screen's rule reports `FAIL` while the screen's
    // own outcome is what tells a host to route rather than refuse.
    expect(referred.screens).toEqual({
      r_duplicate_review: { outcome: 'SCREEN_REFER', reasons: [] },
    });
    expect(referred.rules.find((rule) => rule.ruleId === 'r_duplicate_review')?.status).toBe(
      'FAIL',
    );
    // The referral's report status is the same `FAIL` a confirmed duplicate reports, because
    // `RULES-2.1.3` makes a referral a decision and `ENGINE-3.1.7` folds every `block` rule
    // into the status. The guide's table therefore names the screen outcome for this row, and
    // a host that branched on the status alone would refuse a submission it should route.
    expect(referred.status).toBe('FAIL');
    expect(externalRuling(referred)).toBe('refer');
  });

  it('defers a server-only check this tier cannot run instead of reading it as open', async () => {
    const { externalRuling } = await externalFactExample();
    const deferred = evaluate(
      serverOnlyRules(),
      { values: { f_service_ref: 'S-1000' }, context: { duplicate_service: 'confirmed' } },
      { tier: 'client' },
    );
    // The engine is right: the block-severity rule defers, the report status defers with it,
    // and the diagnostic names the check that has not run.
    expect(deferred.rules.map((rule) => [rule.ruleId, rule.status, rule.severity])).toEqual([
      ['r_no_confirmed_duplicate', 'DEFERRED', 'block'],
    ]);
    expect(deferred.status).toBe('DEFERRED');
    expect(deferred.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'DEFERRED_SERVER_CHECK',
    ]);
    // The guide's own mapping must not read an unsettled check as a submission that may
    // proceed: `open` here is a confirmed duplicate a device waved through.
    expect(externalRuling(deferred)).toBe('deferred');
    expect(externalRuling(deferred)).not.toBe('open');

    // The guide states the arm it publishes.
    const text = guide('backend-and-guards.md');
    expect(text).toContain('`deferred`');
    expect(text).toContain('Neither unsettled state is `open`.');
  });

  it('leaves a rule that read an unhydrated root undecided, never absent', async () => {
    const { rules } = await externalFactExample();
    const unhydrated = settle(rules, { duplicate_service: 'none' });
    expect(unhydrated.rules['r_address_resolved']).toBe('UNKNOWN');
    // The warning was not earned: a miss this evaluation never observed must not report as one.
    expect(unhydrated.rules['r_address_resolved']).not.toBe('FAIL');
  });

  it('names the root a rule could not hydrate through the dependency report', async () => {
    const { rules, decide } = await externalFactExample();
    const facts = { duplicate_service: 'none' };
    const partial = evaluate(rules, { values: SUBMITTED, context: facts }, { tier: 'server' });

    // Only the rule that read the missing root is undecided, and the report names that rule.
    expect(
      partial.rules.filter((rule) => rule.status === 'UNKNOWN').map((rule) => rule.ruleId),
    ).toEqual(['r_address_resolved']);
    // `inspectDeps` names the roots the rule reads, which is how a host names the connector it
    // must call: the report body carries the rule id and no root path.
    const deps = inspectDeps(rules);
    if (!deps.ok) throw new Error(JSON.stringify(deps.problems));
    const roots = deps.report.rules
      .filter((rule) => rule.ruleId === 'r_address_resolved')
      .flatMap((rule) => rule.contextReads);
    expect(roots).toEqual(['context.address_lookup']);

    // The guide's own warning rule is the only reader of `address_lookup`, so the report's
    // status stays `PASS` while the rule is undecided: a host that reads the status alone
    // submits against a fact it never saw. The guide's mapping holds on the rule instead.
    expect(partial.status).toBe('PASS');
    expect(decide(facts, SUBMITTED)).toBe('undecided');
    // A block-severity reader is what takes the report's status to `UNKNOWN`.
    const blockReader = evaluate(
      rules,
      { values: SUBMITTED, context: { address_lookup: 'found' } },
      { tier: 'server' },
    );
    expect(blockReader.status).toBe('UNKNOWN');

    // The guide must state that chain: the report names the rule, the dependency report names
    // the root. Attributing the root name to the report body is what sent a host looking for
    // a path the report never carries.
    const text = guide('backend-and-guards.md');
    expect(text).toContain('inspectDeps');
    expect(text).not.toContain('the root the report names');
  });

  it("replays the guide's archived facts to the same hash, and a changed fact changes it", async () => {
    const { rules, replay, decide } = await externalFactExample();
    const archivedFacts = { address_lookup: 'found', duplicate_service: 'none' };
    const changedFacts = { address_lookup: 'not_found', duplicate_service: 'none' };
    const archived: EvaluationInput = { values: SUBMITTED, context: archivedFacts };
    const decided = evaluate(rules, archived, { tier: 'server' });

    // The guide's own `replay()`: the archived input and hash, re-evaluated.
    expect(replay(rules, { input: archived, reportHash: decided.reportHash })).toEqual({
      reproduced: true,
      reportHash: decided.reportHash,
    });
    // A hash the archive does not carry is not reproduced by re-evaluating.
    expect(replay(rules, { input: archived, reportHash: '0'.repeat(64) }).reproduced).toBe(false);

    const changed: EvaluationInput = { values: SUBMITTED, context: changedFacts };
    const changedReplay = replay(rules, { input: changed, reportHash: decided.reportHash });
    expect(changedReplay.reproduced).toBe(false);
    expect(changedReplay.reportHash).not.toBe(decided.reportHash);
    // The ruling moved with the fact: the archived decision was open, this one warns.
    expect(decide(changedFacts, SUBMITTED)).toBe('warned');
    expect(decide(archivedFacts, SUBMITTED)).toBe('open');
  });

  it('states the channel and the replay the executed example declares', async () => {
    const text = guide('backend-and-guards.md');
    expect(text).toContain('`address_lookup`');
    expect(text).toContain('`duplicate_service`');
    expect(text).toContain('`SCREEN_REFER`');

    // The example a host copies must carry the two severities and the referral themselves:
    // prose that mentions a warning beside a snippet declaring `info` teaches the wrong rule.
    const example =
      snippets('backend-and-guards.md').find((block) => block.includes('r_address_resolved')) ?? '';
    expect(example).toContain("severity: 'warn'");
    expect(example).toContain("severity: 'block'");
    expect(example).toContain('referWhen:');
    expect(example).toContain("address_lookup: 'found' | 'not_found'");

    // The replay is shown from the archived input, not only asserted in prose.
    const replay = snippets('backend-and-guards.md').find((block) =>
      block.includes('ArchivedDecision'),
    );
    expect(replay ?? '').toContain('archived.input');
  });
});

/** The fenced blocks of `docs/authoring/publishing.md`, by info string. */
function authoringBlocks(language: string): readonly string[] {
  const text = readFileSync(join(REPOSITORY, 'docs', 'authoring', 'publishing.md'), 'utf8');
  return [...text.matchAll(new RegExp('```' + language + '\\n([\\s\\S]*?)```', 'g'))].flatMap(
    (match) => (match[1] === undefined ? [] : [match[1]]),
  );
}

/** The RBAC guide's overlay factory, imported from the page itself. */
async function overlayExample(): Promise<(accessVersion: number) => AccessOverlay> {
  const directory = mkdtempSync(join(REPOSITORY, '.guide-overlay-'));
  try {
    writeFileSync(
      join(directory, 'overlay.ts'),
      fenced('rbac-and-access.md', "import type { AccessOverlay } from '@azx-pbc/axiom-runtime';"),
      'utf8',
    );
    const module = (await import(pathToFileURL(join(directory, 'overlay.ts')).href)) as {
      readonly overlayForPrincipal: (accessVersion: number) => AccessOverlay;
    };
    return module.overlayForPrincipal;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** A schema the RBAC guide's example overlay is declared against. */
const RBAC_DOCUMENT = {
  schemaId: 'rbac_guide',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_notes',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_note_id' },
      fields: [
        { fieldId: 'f_note_id', primitive: 'string', control: 'text' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
      ],
    },
    { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
    {
      fieldId: 'f_qty',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'integer' },
      control: 'tags',
    },
    {
      fieldId: 'f_measures',
      primitive: 'record',
      fields: [{ fieldId: 'f_m', primitive: 'string', control: 'text' }],
    },
  ],
};

/** The compiled fields of the RBAC guide's schema. */
function rbacFields(): CompiledSchema['fields'] {
  const result = compile(JSON.stringify(RBAC_DOCUMENT));
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.code} at ${entry.path}`).join('; '));
  }
  return result.schema.fields;
}

/** A natural-keyed measure array, the shape the host-a-form guide describes. */
const MEASURES_DOCUMENT = {
  schemaId: 'measures',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_measures',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_measure_id' },
      fields: [
        { fieldId: 'f_measure_id', primitive: 'string', control: 'text' },
        { fieldId: 'f_measure', primitive: 'decimal', control: 'decimal' },
      ],
    },
  ],
};

function measuresSchema(): CompiledSchema {
  const result = compile(JSON.stringify(MEASURES_DOCUMENT));
  if (!result.ok) {
    throw new Error(result.diagnostics.map((entry) => `${entry.code} at ${entry.path}`).join('; '));
  }
  return result.schema;
}

describe('the corrected guide claims', () => {
  it('mounts an editable session, because the first sample names its access source', () => {
    const block = fenced(
      'host-a-form.md',
      "import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';",
    );
    // The sample must hand the provider the principal's answer: an unmentioned field resolves
    // to `read_only`, so the first `setValue` would throw `ACCESS_DENIED` (proved below).
    expect(block).toContain('access={EDITABLE}');
    expect(block).toContain("access: 'read_write'");
    expect(block).toContain('AccessEntry');

    const compiled = compile(
      JSON.stringify({
        schemaId: 'note',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      }),
    );
    if (!compiled.ok) throw new Error('the note document did not compile');

    const closed = createEngine(compiled.schema, {
      input: { values: { f_note: '' } },
      ports: {},
    });
    expect(closed.setValue({ fieldId: 'f_note' }, 'typed', 'user')).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
    });

    const open = createEngine(compiled.schema, {
      input: {
        values: { f_note: '' },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_only',
          rules: [{ kind: 'exact', match: 'f_note', access: 'read_write' }],
        },
      },
      ports: {},
    });
    expect(open.setValue({ fieldId: 'f_note' }, 'typed', 'user').outcome).toBe('committed');
  });

  it('appends a row the item declaration admits, and refuses an empty object', () => {
    const block = fenced('host-a-form.md', 'import {\n  useAsyncOptions,');
    expect(block).toContain('rows.append(emptyMeasure(rows.rows.length))');
    expect(block).toContain('f_measure_id');
    // The row control binds the member, not the array: the array's value is the whole record.
    expect(block).toContain('fieldId="f_measure"');
    expect(block).not.toContain('fieldId="f_measures"');
    // `onBlur` commits and then records the visit; `commit` alone is Enter's answer.
    expect(block).toContain('onBlur={amount.onBlur}');
    expect(block).not.toContain('onBlur={amount.commit}');

    const engine = createEngine(measuresSchema(), {
      input: {
        values: { f_measures: [] },
        overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      },
      ports: {},
    });
    expect(engine.append('f_measures', {}, 'user')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
    });
    expect(
      engine.append('f_measures', { f_measure_id: 'm_1', f_measure: null }, 'user').outcome,
    ).toBe('committed');
  });

  it('shows the React Native control the guide title promises', () => {
    const block = fenced('host-a-form.md', "import { useField } from '@azx-pbc/axiom-react';");
    expect(block).toContain('TextInput');
    expect(block).toContain('field.hints.native');
    expect(block).toContain('onChangeText={field.onChange}');
    expect(guide('host-a-form.md')).toContain('../../examples/mobile-rn-expo');
  });

  it('documents the render exports it ships, and gives the summary its own call', () => {
    const readme = readFileSync(join(REPOSITORY, 'packages', 'react', 'README.md'), 'utf8');
    expect(readme).toContain('`renderErrorSummary(input)`');
    expect(readme).toContain('`renderFieldText(field, valueDisplay?)`');
    const row = readme.split('\n').find((line) => line.includes('`renderLayout(input)`')) ?? '';
    expect(row).toContain('renderErrorSummary');
    expect(row).not.toContain('errors?');
    expect(readFileSync(join(REPOSITORY, 'CHANGELOG.md'), 'utf8')).toContain(
      '`renderErrorSummary({ fields, errors })`',
    );
  });

  it('renders a canonical date argument as written and refuses a structured one', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'message_args',
        schemaVersion: 1,
        exprVersion: 1,
        messages: { 'rule.due': { en: 'Due {when} for {amount}' } },
        fields: [
          { fieldId: 'f_when', primitive: 'date', control: 'date' },
          { fieldId: 'f_amount', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
        ],
        rules: [
          {
            ruleId: 'r_due',
            kind: 'validate',
            scope: 'record',
            severity: 'warn',
            evaluateOn: 'client',
            messageKey: 'rule.due',
            params: { when: 'f_when', amount: 'f_amount' },
            expr: 'true',
          },
        ],
      }),
    );
    if (!result.ok) {
      throw new Error(result.diagnostics.map((entry) => entry.code).join('; '));
    }
    const entry = result.schema.messages?.['rule.due']?.['en'];
    if (entry === undefined || typeof entry === 'string') {
      throw new Error('the message did not compile');
    }

    // A date travels as canonical text, so the engine renders it rather than throwing; the
    // host supplies display prose through its own formatter.
    expect(formatMessage(entry, undefined, { when: '2026-03-01', amount: '12.50' })).toBe(
      'Due 2026-03-01 for 12.50',
    );
    // A structured value is the case the engine refuses, because only the host can format it.
    const structured: unknown = JSON.parse(
      '{"when":"2026-03-01","amount":{"currency":"AUD","minor":"1250","scale":2}}',
    );
    expect(() =>
      formatMessage(entry, undefined, structured as Record<string, MessageParam>),
    ).toThrow(/must be text or a decimal/);
  });

  it("resolves the RBAC guide's overlay against the array it names", async () => {
    const overlayForPrincipal = await overlayExample();
    const overlay = overlayForPrincipal(7);
    expect(
      overlay.rules.some((rule) => rule.kind === 'template' && rule.match === 'f_notes@*'),
    ).toBe(true);
    // The example resolves for a schema that declares `f_notes` as an array.
    expect(() => resolveOverlay(rbacFields(), overlay)).not.toThrow();

    // A row match names rows: the same match on a scalar field is the refusal the guide states.
    const scalar = compile(
      JSON.stringify({
        schemaId: 'scalar',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      }),
    );
    if (!scalar.ok) throw new Error('the scalar document did not compile');
    expect(() =>
      resolveOverlay(scalar.schema.fields, {
        accessVersion: 7,
        defaultAccess: 'read_only',
        rules: [{ kind: 'template', match: 'f_note@*', access: 'masked' }],
      }),
    ).toThrow(/not an array/);
  });

  it('publishes the embedded cases and the suite the publishing guide shows', () => {
    const block = authoringBlocks('axiom-schema')[0];
    if (block === undefined) throw new Error('the publishing guide has no axiom-schema block');
    const vector: { readonly schema: unknown } = JSON.parse(block);
    const compiled = compile(JSON.stringify(vector.schema));
    if (!compiled.ok) {
      throw new Error(compiled.diagnostics.map((entry) => entry.code).join('; '));
    }
    // The embedded cases are both branches of the one rule, so the gate is ready.
    expect(verifyPublishReadiness(compiled.schema, {}).ready).toBe(true);

    const suiteText = authoringBlocks('json').find((candidate) =>
      candidate.includes('"suiteVersion"'),
    );
    if (suiteText === undefined) throw new Error('the publishing guide has no suite block');
    const parsed = parseScenarioSuite(suiteText);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(runScenarioSuite(compiled.schema, parsed.suite, {}).status).toBe('passed');

    const commands = authoringBlocks('sh').join('\n');
    expect(commands).toContain('--suite');
    expect(commands).toContain('--coverage=report');
    expect(commands).toContain('--out -');
  });

  it('states every document refusal and the code raised at both stages', () => {
    // `tools/llms-txt.ts` gates the set at typecheck (a mapped type over the compiler's closed
    // union); this pins what the generated page says, including the two codes the language
    // table already carries.
    const codes = [
      'JSON_INGEST_ERROR',
      'YAML_INGEST_ERROR',
      'SCHEMA_INVALID',
      'DUPLICATE_IDENTIFIER',
      'DUPLICATE_WRITER',
      'CYCLE_DETECTED',
      'INVALID_ROW_KEY',
      'INVALID_CONTROL',
      'INVALID_RULE_SCOPE',
      'SIGNATURE_COVERAGE',
      'INVALID_TEST_VALUE',
      'UNRESOLVED_MESSAGE_KEY',
      'MESSAGE_LOCALE',
      'DATASET_DECLARATION_MISSING',
      'MESSAGE_COMPILE_ERROR',
      'MESSAGE_BINDING',
      'RULE_REFERENCE',
      'PRIMARY_SELECTION',
      'LAYOUT_STRUCTURE',
    ] as const;
    const page = readFileSync(join(REPOSITORY, 'docs', 'llms.txt'), 'utf8');
    const missing = codes.filter((code) => !page.includes(`\`${code}\``));
    expect(missing).toEqual([]);
    expect(page).toContain('| `COST_BUDGET_EXCEEDED` | compile, runtime | block |');

    const catalogue = readFileSync(join(REPOSITORY, 'docs', 'expr', 'diagnostics.md'), 'utf8');
    expect(catalogue).toContain('### `COST_BUDGET_EXCEEDED`');
    expect(catalogue).toContain('- **Stage:** compile, runtime');
  });
});

describe('the runtime README’s untrusted-submission door', () => {
  it('answers a body it did not construct as a report or a refusal, never a throw', () => {
    const compiled = compile(
      JSON.stringify({
        schemaId: 'submission',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      }),
    );
    if (!compiled.ok) throw new Error('the note document did not compile');

    // A value the declared primitive cannot carry is data, at the value's path.
    const refused = evaluateSubmission(compiled.schema, { values: { f_note: 3 } });
    expect(refused.outcome).toBe('refused');
    if (refused.outcome === 'refused') {
      expect(refused.refusal).toMatchObject({ code: 'ENGINE_ERROR', path: '$.values.f_note' });
    }

    // The success arm carries the parsed input and env the report was decided from.
    const accepted = evaluateSubmission(
      compiled.schema,
      { values: { f_note: 'typed' } },
      { tier: 'server' },
    );
    expect(accepted.outcome).toBe('evaluated');
    if (accepted.outcome === 'evaluated') {
      expect(accepted.report.status).toBe('PASS');
      expect(accepted.input.values).toEqual({ f_note: 'typed' });
      expect(accepted.env.tier).toBe('server');
    }

    // The README's claim: the page names the door and the refusal shape.
    const readme = readFileSync(join(REPOSITORY, 'packages', 'runtime', 'README.md'), 'utf8');
    expect(readme).toContain('evaluateSubmission');
    expect(readme).toContain('SubmissionEvaluation');
    expect(readme).toContain('BoundaryRefusal');
  });
});
