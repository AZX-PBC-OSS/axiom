import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { compile } from '@azx-pbc/axiom-compiler';
import { DATASET_SCALAR_PRIMITIVES } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUTHORING_LLM_CEILING_BYTES,
  AUTHORING_LLM_ID,
  AUTHORING_LLM_PATH,
  checkMetaschemaSync,
  COMMON_FILE,
  constantName,
  declaredMembers,
  GENERATED_PATH,
  generatedMembers,
  MEMBERS_PATH,
  METASCHEMA_DIR,
  readMetaschemaSources,
  renderAuthoringProjection,
  renderModule,
  writeMetaschemaModule,
} from '../tools/sync-metaschema.js';
import {
  DATASET_V1,
  REPORT_V1,
  SCHEMA_V1,
} from '../packages/compiler/src/schema/schema-v1.generated.js';

const repoRoot = path.resolve(import.meta.dirname, '..');

/**
 * A hang guard for regenerating and checking the metaschema, never a latency budget.
 *
 * Several cases render the generated modules from every `spec/metaschema` source and compile
 * the result: O(metaschema), not O(fixture), and load-sensitive for the same reason. The
 * assertions read generated text and diagnostics, never elapsed time.
 */
const HANG_GUARD_MS = 60_000;
vi.setConfig({ testTimeout: HANG_GUARD_MS });

const embedded = {
  'dataset.v1.json': DATASET_V1,
  'report.v1.json': REPORT_V1,
  'schema.v1.json': SCHEMA_V1,
};

const scratchDirs: string[] = [];

async function scratch(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'axiom-metaschema-'));
  scratchDirs.push(directory);
  return directory;
}

afterEach(async () => {
  for (const directory of scratchDirs.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

/** The sources a scratch tree starts from: the shared vocabulary and its documents. */
const sourceFiles = [...Object.keys(embedded), COMMON_FILE];

/** A scratch tree holding the committed metaschemas and a freshly generated module. */
async function scratchTree(): Promise<string> {
  const root = await scratch();
  const sourceDir = path.join(root, METASCHEMA_DIR);
  await mkdir(sourceDir, { recursive: true });
  for (const file of sourceFiles) {
    const text = await readFile(path.join(repoRoot, METASCHEMA_DIR, file), 'utf8');
    await writeFile(path.join(sourceDir, file), text, 'utf8');
  }
  await writeMetaschemaModule(root);
  return root;
}

/**
 * The committed schema source with its title padded so the rendered projection is exactly
 * `bytes` long. The title is a plain top-level member both documents keep, so the padding
 * moves the projection one byte for one, and the renderer is the writer's own.
 */
function sourceOfProjectionSize(source: string, bytes: number): string {
  const title = 'Axiom schema document v1';
  const base = Buffer.byteLength(renderAuthoringProjection(source), 'utf8');
  return source.replace(
    `"title": "${title}"`,
    `"title": "${'x'.repeat(title.length + bytes - base)}"`,
  );
}

/** A scratch tree holding one schema source beside the shared vocabulary it composes. */
async function scratchWithSchema(text: string): Promise<string> {
  const root = await scratch();
  const sourceDir = path.join(root, METASCHEMA_DIR);
  await mkdir(sourceDir, { recursive: true });
  await writeFile(path.join(sourceDir, 'schema.v1.json'), text, 'utf8');
  await writeFile(
    path.join(sourceDir, COMMON_FILE),
    await readFile(path.join(repoRoot, METASCHEMA_DIR, COMMON_FILE), 'utf8'),
    'utf8',
  );
  return root;
}

describe('generated metaschema module', () => {
  it('matches the committed workspace byte for byte', async () => {
    expect(await checkMetaschemaSync(repoRoot)).toEqual([]);
  });

  it('embeds every versioned metaschema with its descriptions id-free but its structure intact', async () => {
    // Clause identifiers belong to `spec/`; the embedded copy keeps the contract and drops the
    // citations. Everything except a description is therefore deep-equal to the committed file.
    const withoutDescriptions = (value: unknown): unknown =>
      JSON.parse(
        JSON.stringify(value, (key, inner: unknown) => (key === 'description' ? undefined : inner)),
      );
    for (const [file, constant] of Object.entries(embedded)) {
      const source: unknown = JSON.parse(
        await readFile(path.join(repoRoot, METASCHEMA_DIR, file), 'utf8'),
      );
      // Deep equality, not a text comparison: a constant that lost a member (an object
      // literal's `__proto__`, say) would still be textually present in the source.
      expect(withoutDescriptions(constant)).toEqual(withoutDescriptions(source));
    }
  });
});

describe('metaschema sync gate', () => {
  it('passes on a freshly generated tree', async () => {
    expect(await checkMetaschemaSync(await scratchTree())).toEqual([]);
  });

  it('fails when the committed module has drifted by one byte', async () => {
    const root = await scratchTree();
    const file = path.join(root, GENERATED_PATH);
    await writeFile(file, `${await readFile(file, 'utf8')}\n`, 'utf8');
    expect(await checkMetaschemaSync(root)).toEqual([expect.stringContaining('differs from')]);
  });

  it('fails when a metaschema source changed without regeneration', async () => {
    const root = await scratchTree();
    const file = path.join(root, METASCHEMA_DIR, 'schema.v1.json');
    const source = await readFile(file, 'utf8');
    await writeFile(
      file,
      source.replace('"Axiom schema document v1"', '"Axiom schema v1"'),
      'utf8',
    );
    // Both derived artifacts notice: the embedded module and the authoring projection.
    const problems = await checkMetaschemaSync(root);
    expect(problems).toEqual([
      expect.stringContaining('differs from'),
      expect.stringContaining(`${AUTHORING_LLM_PATH}: differs from`),
    ]);
  });

  it('fails when a new versioned metaschema has no generated counterpart', async () => {
    const root = await scratchTree();
    const source = await readFile(path.join(root, METASCHEMA_DIR, 'schema.v1.json'), 'utf8');
    await writeFile(path.join(root, METASCHEMA_DIR, 'overlay.v1.json'), source, 'utf8');
    expect(await checkMetaschemaSync(root)).toEqual([expect.stringContaining('differs from')]);
  });

  it('fails when the generated module is missing', async () => {
    const root = await scratchTree();
    await rm(path.join(root, GENERATED_PATH));
    expect(await checkMetaschemaSync(root)).toEqual([expect.stringContaining('missing')]);
  });

  it('fails when the intrinsic-member registry is missing', async () => {
    const root = await scratchTree();
    await rm(path.join(root, MEMBERS_PATH));
    expect(await checkMetaschemaSync(root)).toEqual([
      expect.stringContaining(`${MEMBERS_PATH}: missing`),
    ]);
  });

  it('fails when the intrinsic-member registry has drifted from the metaschema', async () => {
    const root = await scratchTree();
    const file = path.join(root, MEMBERS_PATH);
    await writeFile(file, `${await readFile(file, 'utf8')}\n`, 'utf8');
    expect(await checkMetaschemaSync(root)).toEqual([
      expect.stringContaining(`${MEMBERS_PATH}: differs`),
    ]);
  });

  it('fails when a document is not the composition of the shared vocabulary', async () => {
    const root = await scratchTree();
    const file = path.join(root, METASCHEMA_DIR, 'schema.v1.json');
    const source = await readFile(file, 'utf8');
    // The committed document is the composition; editing a shared definition in it is
    // exactly the parallel edit the single authored copy exists to make impossible.
    await writeFile(
      file,
      source.replace('"pattern": "^[0-9a-f]{64}$"', '"pattern": "^[0-9a-f]{63}$"'),
      'utf8',
    );
    expect(await checkMetaschemaSync(root)).toEqual([
      expect.stringContaining(`is not the composition of ${COMMON_FILE}`),
    ]);
  });

  it('composes a shared definition into a document that does not declare it', async () => {
    const root = await scratch();
    const sourceDir = path.join(root, METASCHEMA_DIR);
    await mkdir(sourceDir, { recursive: true });
    // The member registry derives from `schema.v1.json`, so a scratch tree that generates
    // the module carries it; the composed document under test is the overlay beside it.
    await writeFile(
      path.join(sourceDir, 'schema.v1.json'),
      await readFile(path.join(repoRoot, METASCHEMA_DIR, 'schema.v1.json'), 'utf8'),
      'utf8',
    );
    await writeFile(
      path.join(sourceDir, COMMON_FILE),
      JSON.stringify({
        $defs: { identifier: { type: 'string', pattern: '^[a-z]+$' } },
      }),
      'utf8',
    );
    await writeFile(
      path.join(sourceDir, 'overlay.v1.json'),
      JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { fieldId: { $ref: '#/$defs/identifier' } },
      }),
      'utf8',
    );
    await writeMetaschemaModule(root);
    const composed = JSON.parse(
      await readFile(path.join(sourceDir, 'overlay.v1.json'), 'utf8'),
    ) as { $defs: Record<string, unknown> };
    expect(composed.$defs['identifier']).toEqual({ type: 'string', pattern: '^[a-z]+$' });
  });

  it('refuses a document that references a definition no source declares', async () => {
    const root = await scratch();
    const sourceDir = path.join(root, METASCHEMA_DIR);
    await mkdir(sourceDir, { recursive: true });
    await writeFile(path.join(sourceDir, COMMON_FILE), JSON.stringify({ $defs: {} }), 'utf8');
    await writeFile(
      path.join(sourceDir, 'overlay.v1.json'),
      JSON.stringify({ type: 'object', properties: { fieldId: { $ref: '#/$defs/identifier' } } }),
      'utf8',
    );
    await expect(readMetaschemaSources(root)).resolves.toHaveLength(1);
    await expect(writeMetaschemaModule(root)).rejects.toThrow(
      'references a definition identifier, which no source declares',
    );
  });

  it('refuses a metaschema that is not a JSON object', async () => {
    const root = await scratch();
    const sourceDir = path.join(root, METASCHEMA_DIR);
    await mkdir(sourceDir, { recursive: true });
    await writeFile(path.join(sourceDir, 'schema.v1.json'), '[true]\n', 'utf8');
    await expect(readMetaschemaSources(root)).rejects.toThrow('a metaschema is a JSON object');
  });

  it('refuses malformed JSON and names the file', async () => {
    const root = await scratch();
    const sourceDir = path.join(root, METASCHEMA_DIR);
    await mkdir(sourceDir, { recursive: true });
    await writeFile(path.join(sourceDir, 'schema.v1.json'), '{ "a": }\n', 'utf8');
    await expect(readMetaschemaSources(root)).rejects.toThrow(
      'schema.v1.json: not valid restricted JSON',
    );
  });

  it('refuses a duplicate member before embedding the source', async () => {
    const root = await scratch();
    const sourceDir = path.join(root, METASCHEMA_DIR);
    await mkdir(sourceDir, { recursive: true });
    await writeFile(path.join(sourceDir, 'schema.v1.json'), '{"a":1,"a":2}\n', 'utf8');
    await expect(readMetaschemaSources(root)).rejects.toThrow(/duplicate object member "a"/);
  });
});

/**
 * The dataset scalar set has one registry, and the metaschema is its source.
 *
 * The runtime's tuple is what the CSV declaration reader, the set-membership guard and the
 * installer derive from; this gate compares it with the published enum, so a primitive added to
 * one and not the other fails here rather than at a host's first key.
 */
describe('the dataset scalar registry', () => {
  it('is exactly the scalarPrimitive enum the published metaschema states', async () => {
    const source = await readFile(path.join(repoRoot, METASCHEMA_DIR, 'dataset.v1.json'), 'utf8');
    const document: unknown = JSON.parse(source);
    if (!isRecord(document) || !isRecord(document['$defs'])) {
      throw new Error('dataset.v1.json declares no $defs');
    }
    const scalarPrimitive = document['$defs']['scalarPrimitive'];
    if (!isRecord(scalarPrimitive) || !Array.isArray(scalarPrimitive['enum'])) {
      throw new Error('dataset.v1.json declares no scalarPrimitive enum');
    }
    expect(scalarPrimitive['enum']).toEqual(DATASET_SCALAR_PRIMITIVES);
  });
});

describe('metaschema registration', () => {
  it('names a constant from the file, so registering a metaschema needs no code change', () => {
    expect(constantName('schema.v1.json')).toBe('SCHEMA_V1');
    expect(constantName('overlay.v1.json')).toBe('OVERLAY_V1');
    expect(() => constantName('Schema.v1.json')).toThrow('lower-case kind');
  });

  it('writes the metaschema into the module without its clause identifiers', async () => {
    const text = await readFile(path.join(repoRoot, METASCHEMA_DIR, 'report.v1.json'), 'utf8');
    const module = renderModule([{ file: 'report.v1.json', text, constant: 'REPORT_V1' }]);
    // The structure is the committed one; the citation the spec carried is not.
    expect(module).toContain('export const REPORT_V1: Schema = {');
    expect(module).toContain('Civil date spelling. The pattern bounds the shape');
    expect(module).toContain('A bookable slot:');
  });

  it.each([
    ['a backticked citation', 'A value, `MODEL-2.1.16`. Compiles.', 'A value. Compiles.'],
    [
      'a parenthesised list of backticked citations',
      'A value (`EXPR-1.1.1`, `EXPR-2.2.2`). Compiles.',
      'A value. Compiles.',
    ],
    ['a bare citation', 'A value, MODEL-2.1.16. Compiles.', 'A value. Compiles.'],
  ])('strips %s with the punctuation it leaves', (_label, description, expected) => {
    // The id is not the whole citation: the backticks that make it a code span go with it, or
    // the module ships visible punctuation where a reference used to be.
    const text = JSON.stringify({ description });
    const module = renderModule([{ file: 'sample.v1.json', text, constant: 'SAMPLE_V1' }]);
    expect(module).toContain(`"description": ${JSON.stringify(expected)}`);
    expect(module).not.toContain('``');
  });

  it('fails the gate when a generated description carries an empty code span', async () => {
    // The stripper is a regular expression, so the gate states the property rather than trusting
    // it: an empty span is the trace of a citation whose backticks outlived it.
    const source = await readFile(path.join(repoRoot, METASCHEMA_DIR, 'schema.v1.json'), 'utf8');
    const root = await scratchWithSchema(
      source.replace(
        '"description": "Closed wire contract',
        '"description": "Closed wire contract, ``',
      ),
    );
    await writeMetaschemaModule(root);
    const problems = await checkMetaschemaSync(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`${METASCHEMA_DIR}/schema.v1.json: `);
    expect(problems[0]).toContain('contains an empty code span');
  });
});

describe('intrinsic member generation', () => {
  it('folds allOf and then.properties members into the generated registry', () => {
    const defs: Record<string, unknown> = {
      money: {
        type: 'object',
        properties: {
          minor: { $ref: '#/$defs/integerString' },
          currency: { type: 'string' },
        },
      },
      integerString: { type: 'string' },
    };
    // A member declared in a conditional branch and one wrapped in a single-branch `allOf`
    // are still members: dropping either would make the published schema promise a member
    // the registry refuses to read.
    const definition: Record<string, unknown> = {
      type: 'object',
      properties: { id: { type: 'string' } },
      allOf: [
        // JSON Schema's `then` keyword, not a promise: this is the composed document a
        // metaschema source is, and the composed schema's own shape is the subject.
        { then: { properties: { amount: { $ref: '#/$defs/money' } } } },
        { properties: { label: { allOf: [{ type: 'string' }] } } },
      ],
    };

    expect([...declaredMembers(definition).keys()]).toEqual(['id', 'amount', 'label']);
    expect(generatedMembers(definition, defs, 'sample')).toEqual([
      { fieldId: 'id', primitive: 'string' },
      {
        fieldId: 'amount',
        primitive: 'record',
        fields: [
          { fieldId: 'minor', primitive: 'decimal' },
          { fieldId: 'currency', primitive: 'string' },
        ],
      },
      { fieldId: 'label', primitive: 'string' },
    ]);
  });

  it('refuses a union-typed member instead of silently dropping it', () => {
    const definition: Record<string, unknown> = {
      type: 'object',
      properties: {
        amount: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
      },
    };
    expect(() => generatedMembers(definition, {}, 'money')).toThrow(
      'definition `money` member `amount` declares no primitive',
    );
  });
});

/** The authored document the projection is meant to admit, in its smallest complete form. */
const AUTHORED_DOCUMENT = {
  schemaId: 's_projection_sample',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  messages: { 'validate.note': { en: 'The note is too long.' } },
  rules: [
    {
      ruleId: 'r_note_length',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_note',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.note',
      expr: 'len(f_note) <= 200',
    },
  ],
};

/** One test document and what the projection must say about it. */
interface ProjectionCase {
  readonly label: string;
  readonly document: unknown;
  /** Whether the authored-only projection admits the document. */
  readonly authored: boolean;
}

/** The compiled form of the authored document, as the compiler emits it. */
function compiledDocument(): unknown {
  const compiled = compile(JSON.stringify(AUTHORED_DOCUMENT));
  if (!compiled.ok) {
    throw new Error(compiled.diagnostics.map((entry) => entry.detail).join('; '));
  }
  return compiled.schema;
}

/**
 * Documents that sit on each boundary between the authored and compiled states. The compiled
 * case is the compiler's own artifact, so it cannot drift from the branch the projection
 * drops.
 */
function projectionCases(): readonly ProjectionCase[] {
  const compiled = compiledDocument();
  return [
    { label: 'authored', document: AUTHORED_DOCUMENT, authored: true },
    { label: 'compiled', document: compiled, authored: false },
    {
      label: 'an empty expression',
      document: {
        ...AUTHORED_DOCUMENT,
        rules: [{ ...AUTHORED_DOCUMENT.rules[0], expr: '' }],
      },
      authored: false,
    },
    {
      label: 'an expression that is not text',
      document: { ...AUTHORED_DOCUMENT, rules: [{ ...AUTHORED_DOCUMENT.rules[0], expr: 42 }] },
      authored: false,
    },
    {
      label: 'an empty message',
      document: { ...AUTHORED_DOCUMENT, messages: { 'validate.note': { en: '' } } },
      authored: false,
    },
    {
      label: 'a member the contract does not declare',
      document: { ...AUTHORED_DOCUMENT, compiledAt: 'yesterday' },
      authored: false,
    },
  ];
}

function validatorFor(schema: unknown): Validator {
  // The schema is data read from a boundary; the cast is where its unknown shape becomes the
  // validator's schema type.
  return new Validator(schema as Schema, '2020-12', false);
}

/** Documents the projection admits but the full metaschema refuses: the unsound set. */
function unsoundDocuments(
  projection: unknown,
  full: unknown,
  documents: readonly unknown[],
): readonly unknown[] {
  const projected = validatorFor(projection);
  const fullValidator = validatorFor(full);
  return documents.filter(
    (document) => projected.validate(document).valid && !fullValidator.validate(document).valid,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One committed JSON fixture, read as the unknown shape a validator takes. */
async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

/** The composed metaschema the projection derives from, and the committed projection. */
const schemaText = await readFile(path.join(repoRoot, METASCHEMA_DIR, 'schema.v1.json'), 'utf8');
const composed: unknown = JSON.parse(schemaText);
const projectionText = await readFile(path.join(repoRoot, AUTHORING_LLM_PATH), 'utf8');
const projection: unknown = JSON.parse(projectionText);

/** The projection with one definition replaced, as a planted loosening. */
function withDefinition(projection: unknown, name: string, replacement: unknown): unknown {
  if (!isRecord(projection) || !isRecord(projection['$defs'])) {
    throw new Error('the projection declares no $defs');
  }
  return { ...projection, $defs: { ...projection['$defs'], [name]: replacement } };
}

/** Every `$ref` a value states, transitively, as the definition names it targets. */
function referencedNames(value: unknown): readonly string[] {
  const names: string[] = [];
  const visit = (current: unknown): void => {
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    if (!isRecord(current)) return;
    for (const [member, inner] of Object.entries(current)) {
      if (member === '$ref' && typeof inner === 'string') {
        const match = /^#\/\$defs\/(.+)$/.exec(inner);
        if (match?.[1] !== undefined) names.push(match[1]);
        continue;
      }
      visit(inner);
    }
  };
  visit(value);
  return names;
}

describe('the authored-only projection', () => {
  it('is the projection the composed schema renders to, byte for byte', () => {
    expect(projectionText).toBe(renderAuthoringProjection(schemaText));
  });

  it.each(projectionCases().map((testCase) => [testCase.label, testCase] as const))(
    'takes the authored verdict for %s',
    (_label, testCase) => {
      const result = validatorFor(projection).validate(testCase.document);
      expect(result.valid, JSON.stringify(result.errors)).toBe(testCase.authored);
    },
  );

  it('narrows only: the compiled document the full metaschema admits is refused here', () => {
    // The one-directional half of soundness: the projection is narrower than the published
    // contract, never sideways to it. The compiled artifact is the compiler's own output, so
    // this case cannot drift from the branch the projection drops.
    expect(validatorFor(composed).validate(compiledDocument()).valid).toBe(true);
    expect(validatorFor(projection).validate(compiledDocument()).valid).toBe(false);
  });

  it('agrees with the repository fixtures on which state each one is in', async () => {
    // The projection must not refuse a document the contract calls authored, or an authoring
    // tool reading it would reject the repository's own example. `schema.ranking.json` is the
    // authored fixture; the other two carry compiled message entries, which is the state the
    // projection exists to leave out. The full metaschema admits all three.
    const authored = await readJson(
      path.join(repoRoot, METASCHEMA_DIR, 'fixtures', 'schema.ranking.json'),
    );
    expect(validatorFor(composed).validate(authored).valid).toBe(true);
    const result = validatorFor(projection).validate(authored);
    expect(result.valid, JSON.stringify(result.errors)).toBe(true);

    for (const file of ['schema.compiled.json', 'schema.rich.json']) {
      const document = await readJson(path.join(repoRoot, METASCHEMA_DIR, 'fixtures', file));
      expect(validatorFor(composed).validate(document).valid, file).toBe(true);
      expect(validatorFor(projection).validate(document).valid, file).toBe(false);
    }
  });

  it('accepts only documents the full metaschema also accepts', () => {
    const documents = projectionCases().map((testCase) => testCase.document);
    expect(unsoundDocuments(projection, composed, documents)).toEqual([]);
  });

  it.each([
    ['an expression that admits any value', 'expr', {}],
    ['an expression without its length floor', 'expr', { type: 'string' }],
    [
      'a message entry without its length floor',
      'messageEntry',
      { type: 'object', minProperties: 1, additionalProperties: { type: 'string' } },
    ],
  ])('reports a planted loosening (%s)', (_label, name, replacement) => {
    // A tightening the projection forgot would let an author write a document the compiler
    // refuses; the soundness check is what notices, so it is exercised against a loosening
    // rather than only against the projection that ships.
    const loosened = withDefinition(projection, name, replacement);
    const documents = projectionCases().map((testCase) => testCase.document);
    expect(unsoundDocuments(loosened, composed, documents)).not.toEqual([]);
  });

  it('names its own identity and where it was generated from', () => {
    expect(isRecord(projection) ? projection['$id'] : undefined).toBe(AUTHORING_LLM_ID);
    const comment = isRecord(projection) ? projection['$comment'] : undefined;
    expect(comment).toContain(
      'Generated by tools/sync-metaschema.ts from spec/metaschema/schema.v1.json',
    );
    expect(comment).toContain('pnpm metaschema:gen');
  });

  it('drops every definition only the compiled state reached', () => {
    const defs = isRecord(projection) && isRecord(projection['$defs']) ? projection['$defs'] : {};
    for (const name of [
      'exprNode',
      'messageAst',
      'messageNode',
      'pluralCases',
      'selectCases',
      'operator',
      'binder',
      'literalDomain',
      'callOperator',
      'compareOperator',
    ]) {
      expect(Object.hasOwn(defs, name), name).toBe(false);
    }
    // What it keeps is still the authored vocabulary the compiler checks against.
    for (const name of ['field', 'rule', 'layoutNode', 'testCase', 'wireValue']) {
      expect(Object.hasOwn(defs, name), name).toBe(true);
    }
  });

  it('declares every definition it references, so the file stands alone', () => {
    const defs = isRecord(projection) && isRecord(projection['$defs']) ? projection['$defs'] : {};
    const dangling = referencedNames(projection)
      .toSorted()
      .filter((name) => !Object.hasOwn(defs, name));
    expect(dangling).toEqual([]);
  });

  it('states every expression and message entry as authored text', () => {
    const defs = isRecord(projection) && isRecord(projection['$defs']) ? projection['$defs'] : {};
    const expr = defs['expr'];
    expect(isRecord(expr) ? expr['type'] : undefined).toBe('string');
    expect(isRecord(expr) ? expr['minLength'] : undefined).toBe(1);
    const messageEntry = defs['messageEntry'];
    const values = isRecord(messageEntry) ? messageEntry['additionalProperties'] : undefined;
    expect(isRecord(values) ? values['type'] : undefined).toBe('string');
  });

  it('stays within the one ceiling the renderer declares', () => {
    // `AUTHORING_LLM_CEILING_BYTES` is the only size contract: the writer refuses a projection
    // above it, so a second, tighter number here would fail for a document the shipped gate
    // accepts.
    const bytes = Buffer.byteLength(projectionText, 'utf8');
    expect(bytes).toBeLessThanOrEqual(AUTHORING_LLM_CEILING_BYTES);
  });

  it('makes a missing or edited projection fail the sync gate', async () => {
    const root = await scratchTree();
    await writeFile(path.join(root, AUTHORING_LLM_PATH), `${projectionText} `, 'utf8');
    expect(await checkMetaschemaSync(root)).toEqual([
      expect.stringContaining(`${AUTHORING_LLM_PATH}: differs from`),
    ]);
    await rm(path.join(root, AUTHORING_LLM_PATH));
    expect(await checkMetaschemaSync(root)).toEqual([
      expect.stringContaining(`${AUTHORING_LLM_PATH}: missing`),
    ]);
  });

  it('admits a projection at the declared ceiling and refuses one byte over it', async () => {
    // A ceiling the write mode ignores is decoration, and a test that proves refusal only far
    // past the ceiling proves neither side of the boundary. This pair is exactly at it and one
    // byte over: the declared constant is the only authority, and acceptance flips there.
    const source = await readFile(path.join(repoRoot, METASCHEMA_DIR, 'schema.v1.json'), 'utf8');

    const atCeiling = sourceOfProjectionSize(source, AUTHORING_LLM_CEILING_BYTES);
    expect(Buffer.byteLength(renderAuthoringProjection(atCeiling), 'utf8')).toBe(
      AUTHORING_LLM_CEILING_BYTES,
    );
    await expect(writeMetaschemaModule(await scratchWithSchema(atCeiling))).resolves.toBeDefined();

    const oneOver = sourceOfProjectionSize(source, AUTHORING_LLM_CEILING_BYTES + 1);
    expect(Buffer.byteLength(renderAuthoringProjection(oneOver), 'utf8')).toBe(
      AUTHORING_LLM_CEILING_BYTES + 1,
    );
    await expect(writeMetaschemaModule(await scratchWithSchema(oneOver))).rejects.toThrow(
      `${AUTHORING_LLM_PATH}: ${String(AUTHORING_LLM_CEILING_BYTES + 1)} bytes exceeds the declared ceiling of ${String(AUTHORING_LLM_CEILING_BYTES)}`,
    );
  });
});
