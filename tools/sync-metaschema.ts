/**
 * Embeds the committed closed metaschemas into the compiler, as
 * `packages/compiler/src/schema/schema-v1.generated.ts`, and composes the vocabulary the
 * published documents share from `spec/metaschema/common.v1.json`.
 *
 * The compiler validates a document against the same bytes the repository publishes, and
 * a browser preview, a packed install or a Hermes build step needs no path back into
 * `spec/`, so the metaschemas live inside `packages/compiler/src/`.
 *
 * `schema`, `report` and `dataset` each publish the same small vocabulary (identifiers,
 * canonical text, money, references, wire values). One authored copy of each definition
 * lives in `common.v1.json`; this tool writes the reference-closure subset of it into every
 * document that references it, so the documents stay self-contained and a shared definition
 * is amended once. A document may keep its own `description` for a shared definition — the
 * report and dataset explain the same shape in their own terms — but never its own structure.
 *
 * `--check` compares the committed module and every composed document byte for byte with
 * what the sources render to, and fails when a source is not a JSON object, when a document
 * is not the composition of `common.v1.json`, or when a `*.v1.json` source has no generated
 * counterpart — so adding, editing or renaming a metaschema without regenerating is drift.
 */
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { isEntryPoint, repoRootFrom, runTool } from './cli.js';
import type { ToolResult } from './cli.js';
import { isUnknownArray } from './value-guards.js';

/** Where the metaschemas are authored, relative to the repository root. */
export const METASCHEMA_DIR = 'spec/metaschema';

/**
 * The authored shared vocabulary, relative to the repository root. It is a source, not a
 * published document: it has no `$schema`/`$id` and is never embedded, because no caller
 * validates a value against it directly.
 */
export const COMMON_FILE = 'common.v1.json';

/** The compiler source the metaschemas are embedded into, relative to the repository root. */
export const GENERATED_PATH = 'packages/compiler/src/schema/schema-v1.generated.ts';

/**
 * The runtime's intrinsic-member registry, relative to the repository root. It is derived
 * from `schema.v1.json#/$defs` because the members of `money`, `media_ref`,
 * `signature_ref` and `timeslot` are part of the same published contract the compiler validates against:
 * one authored copy, generated for the type checker and the wire reader alike.
 */
export const MEMBERS_PATH = 'packages/runtime/src/model/members.generated.ts';

/** The document whose definitions describe the primitives with intrinsic members. */
const MEMBERS_SOURCE = 'schema.v1.json';

/**
 * The authored-only projection of `schema.v1.json`, relative to the repository root: the
 * document an author — a person writing a form, or a model generating one — is held to.
 *
 * The published metaschema admits two states for an expression and for a message entry: the
 * authored text, and the compiled tree the compiler emits. An author never writes the tree,
 * so the projection drops that branch and prunes every definition that only the tree reached.
 * Every document it accepts is therefore a document the full metaschema accepts, which
 * `test/sync-metaschema.test.ts` proves rather than assumes.
 */
export const AUTHORING_LLM_PATH = 'spec/metaschema/authoring.llm.json';

/** The projection's own identity: it is a document, not a view of the full one. */
export const AUTHORING_LLM_ID = 'urn:axiom:metaschema:authoring-llm:v1';

/**
 * The projection's size ceiling in bytes: 112 KiB, the one authority the writer enforces and
 * the test proves at the boundary. The projection is just under it today: the declared
 * vocabulary, with every description, minus the compiled branches. The ceiling moved from
 * 72 KiB when the declaration-evidence members landed — `requiredTestCases`,
 * `visibleWhenTestCases`, `minimumTestCases`, `maximumTestCases`, `minLengthTestCases` and
 * `maxLengthTestCases` — from 80 KiB when the measured-quantity vocabulary and the
 * extended built-in operator set landed, from 90 KiB when a context root gained the four
 * value-domain members (`currency`/`scale`/`units`/`unit`) so a host-supplied fact is typed and
 * validated as a field is, and from 96 KiB when the configurator vocabulary landed (an
 * alternative, its five operations, and an option's availability with its reason). What an
 * author may write is the product, so the authoring projection grows with it rather than
 * dropping a description to fit. A round binary bound above the measured size keeps ordinary
 * vocabulary growth from failing the gate.
 */
export const AUTHORING_LLM_CEILING_BYTES = 112 * 1024;

/** The `$defs` names of those primitives, keyed by the primitive each one is. */
const INTRINSIC_DEFINITIONS = [
  ['money', 'money'],
  ['mediaRef', 'media_ref'],
  ['signatureRef', 'signature_ref'],
  ['quantity', 'quantity'],
  ['timeslot', 'timeslot'],
  ['duration', 'duration'],
  ['address', 'address'],
  ['coordinate', 'coordinate'],
] as const;

/** Only versioned metaschemas are embedded; fixtures and scratch files stay out. */
const SOURCE_SUFFIX = '.v1.json';

/** The banner every generated module carries, so the file is never edited by hand. */
const GENERATED_BY = [
  '// Generated by tools/sync-metaschema.ts from spec/metaschema/*.v1.json.',
  '// Do not edit by hand: run `pnpm metaschema:gen`. The sync gate (`pnpm metaschema:check`)',
  '// compares this file byte for byte with the module those sources render to, so a changed,',
  '// added or renamed metaschema that was not regenerated fails it.',
  '//',
  '// Formatters and code linters are pointed away from this file (see biome.jsonc and',
  '// oxlint.config.ts): it is the metaschemas' +
    "'" +
    ' own JSON Schema text, whose keywords such as',
  '// `if`/`then` are data rather than code. Type checking and the sync tests still cover it.',
].join('\n');

/** One metaschema source and the constant it becomes. */
export interface MetaschemaSource {
  /** File name inside `spec/metaschema`, e.g. `schema.v1.json`. */
  readonly file: string;
  /** The source text exactly as committed. */
  readonly text: string;
  /** The exported constant, e.g. `SCHEMA_V1`. */
  readonly constant: string;
}

/**
 * The constant a metaschema file is exported as: `schema.v1.json` becomes `SCHEMA_V1` and
 * a future `overlay.v1.json` becomes `OVERLAY_V1`, so registering a v1 metaschema needs no
 * code change here.
 */
export function constantName(file: string): string {
  if (!file.endsWith(SOURCE_SUFFIX)) {
    throw new Error(`${METASCHEMA_DIR}/${file}: a metaschema is named <kind>.v1.json`);
  }
  const parts = file.slice(0, -'.json'.length).split('.');
  if (!parts.every((part) => /^[a-z][a-z0-9]*$/.test(part))) {
    throw new Error(
      `${METASCHEMA_DIR}/${file}: a metaschema is named <kind>.v1.json with a lower-case kind`,
    );
  }
  return parts.join('_').toUpperCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A filesystem error carries a `code`; a thrown string or a `TypeError` does not. */
function errnoCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || !('code' in error)) return undefined;
  const code = error.code;
  return typeof code === 'string' ? code : undefined;
}

/** The parsed shared vocabulary, keyed by definition name. */
type SharedVocabulary = ReadonlyMap<string, unknown>;

/**
 * The shared vocabulary every published document composes. A definition is a JSON object:
 * the whole contract is that documents reference it by name and the tool copies it in.
 */
async function readSharedVocabulary(root: string): Promise<SharedVocabulary> {
  const file = path.join(root, METASCHEMA_DIR, COMMON_FILE);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (cause) {
    if (errnoCode(cause) === 'ENOENT') {
      throw new Error(
        `${METASCHEMA_DIR}/${COMMON_FILE}: missing; the shared vocabulary must exist`,
      );
    }
    throw cause;
  }
  let parsed: unknown;
  try {
    parsed = parseRestrictedJson(text);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`${METASCHEMA_DIR}/${COMMON_FILE}: not valid restricted JSON: ${detail}`);
  }
  if (!isRecord(parsed) || !isRecord(parsed['$defs'])) {
    throw new Error(
      `${METASCHEMA_DIR}/${COMMON_FILE}: a shared vocabulary is an object with $defs`,
    );
  }
  const defs = new Map<string, unknown>();
  for (const [name, definition] of Object.entries(parsed['$defs'])) {
    if (!isRecord(definition)) {
      throw new Error(`${METASCHEMA_DIR}/${COMMON_FILE}: definition \`${name}\` is not an object`);
    }
    defs.set(name, definition);
  }
  return defs;
}

/**
 * Every metaschema source, sorted by file name, as committed. The text is parsed only to
 * prove it is a JSON object: the generated module embeds the bytes themselves, so the sync
 * gate compares like with like rather than comparing two renderings of the same parse.
 */
export async function readMetaschemaSources(root: string): Promise<readonly MetaschemaSource[]> {
  const directory = path.join(root, METASCHEMA_DIR);
  const names = (await readdir(directory))
    .filter((name) => name.endsWith(SOURCE_SUFFIX) && name !== COMMON_FILE)
    .sort();
  if (names.length === 0) {
    throw new Error(`${METASCHEMA_DIR}: no *${SOURCE_SUFFIX} sources to embed`);
  }
  const sources: MetaschemaSource[] = [];
  for (const file of names) {
    const text = await readFile(path.join(directory, file), 'utf8');
    let parsed: unknown;
    try {
      // The repository's own reader, not `JSON.parse`: duplicate members and non-integer
      // numbers are refused here exactly as they are at every other ingestion boundary.
      parsed = parseRestrictedJson(text);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new Error(`${METASCHEMA_DIR}/${file}: not valid restricted JSON: ${detail}`);
    }
    if (!isRecord(parsed)) {
      throw new Error(`${METASCHEMA_DIR}/${file}: a metaschema is a JSON object`);
    }
    sources.push({ file, text, constant: constantName(file) });
  }
  return sources;
}

/**
 * One value as the repository's metaschema files spell it: two-space indent, every array
 * expanded, members in their declared order. A deterministic renderer is what makes
 * `--check` a byte gate rather than a structural comparison.
 */
function renderJsonText(value: unknown, depth = 0): string {
  const indent = ' '.repeat(depth * 2);
  const inner = ' '.repeat((depth + 1) * 2);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map((item) => `${inner}${renderJsonText(item, depth + 1)}`);
    return `[\n${items.join(',\n')}\n${indent}]`;
  }
  if (isRecord(value)) {
    const members = Object.entries(value);
    if (members.length === 0) return '{}';
    const rendered = members.map(
      ([name, member]) => `${inner}${JSON.stringify(name)}: ${renderJsonText(member, depth + 1)}`,
    );
    return `{\n${rendered.join(',\n')}\n${indent}}`;
  }
  return JSON.stringify(value);
}

/** Every `$defs` name a value references, transitively reachable through its own text. */
function referencedDefinitions(value: unknown, into: Set<string> = new Set()): ReadonlySet<string> {
  if (Array.isArray(value)) {
    for (const item of value) referencedDefinitions(item, into);
    return into;
  }
  if (!isRecord(value)) return into;
  for (const [name, member] of Object.entries(value)) {
    if (name === '$ref' && typeof member === 'string') {
      const match = /^#\/\$defs\/(.+)$/.exec(member);
      if (match?.[1] !== undefined) into.add(match[1]);
      continue;
    }
    referencedDefinitions(member, into);
  }
  return into;
}

/**
 * One shared definition as a document publishes it: the common structure, with the
 * document's own description kept where it stated one. The position of `description` is
 * preserved so re-composing a document is byte-stable.
 */
function composedDefinition(documentDefinition: unknown, shared: unknown): unknown {
  if (!isRecord(shared)) return shared;
  const override = isRecord(documentDefinition) ? documentDefinition['description'] : undefined;
  if (override === undefined) return shared;
  return Object.hasOwn(shared, 'description')
    ? { ...shared, description: override }
    : { description: override, ...shared };
}

/**
 * One published document with the reference-closure subset of the shared vocabulary
 * composed into it. A document that already declares a shared definition has it replaced;
 * one that references a shared definition it does not declare has it injected. Cross-document
 * `$ref`/`$id` is refused, because a published document must stay self-contained: the
 * validator needs no schema registry, and a downloaded document means one file.
 */
function composeDocument(
  document: unknown,
  shared: SharedVocabulary,
  file: string,
): Record<string, unknown> {
  if (!isRecord(document))
    throw new Error(`${METASCHEMA_DIR}/${file}: a metaschema is a JSON object`);
  const declared = isRecord(document['$defs']) ? document['$defs'] : {};
  const defs: Record<string, unknown> = {};
  for (const [name, definition] of Object.entries(declared)) {
    const common = shared.get(name);
    defs[name] = common === undefined ? definition : composedDefinition(definition, common);
  }
  const composed: Record<string, unknown> = { ...document, $defs: defs };
  for (;;) {
    const missing = [...referencedDefinitions(composed)].filter(
      (name) => !Object.hasOwn(defs, name),
    );
    const injectable = missing.filter((name) => shared.has(name));
    if (injectable.length === 0) {
      const unresolved = missing.filter((name) => !shared.has(name));
      if (unresolved.length > 0) {
        throw new Error(
          `${METASCHEMA_DIR}/${file}: references ${unresolved.length === 1 ? 'a definition' : 'definitions'} ${unresolved.join(', ')}, which no source declares; a published document is self-contained`,
        );
      }
      return composed;
    }
    for (const name of injectable) defs[name] = shared.get(name);
  }
}

/** One source composed with the shared vocabulary, ready to publish and to embed. */
function composeSource(source: MetaschemaSource, shared: SharedVocabulary): MetaschemaSource {
  let parsed: unknown;
  try {
    parsed = parseRestrictedJson(source.text);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`${METASCHEMA_DIR}/${source.file}: not valid restricted JSON: ${detail}`);
  }
  const composed = composeDocument(parsed, shared, source.file);
  return { ...source, text: `${renderJsonText(composed)}\n` };
}

/** Every source composed with the shared vocabulary. */
async function composeMetaschemaSources(root: string): Promise<readonly MetaschemaSource[]> {
  const shared = await readSharedVocabulary(root);
  const sources = await readMetaschemaSources(root);
  return sources.map((source) => composeSource(source, shared));
}

/**
 * The primitive one JSON Schema member declares. A reference resolves to
 * the definition it names and the definition's own type decides: an object reads as
 * `record`, an array as `array`, and a string spelling by the canonical domain it spells.
 * A keyword with no canonical primitive is opaque, which the registry states by naming the
 * member and nothing below it.
 */
function memberPrimitive(definition: unknown, defs: Record<string, unknown>): string | undefined {
  if (!isRecord(definition)) return undefined;
  const reference = definition['$ref'];
  const target =
    typeof reference === 'string'
      ? defs[/^#\/\$defs\/(.+)$/.exec(reference)?.[1] ?? '']
      : definition;
  if (!isRecord(target)) return undefined;
  switch (target['type']) {
    case 'object':
      return 'record';
    case 'array':
      return 'array';
    case 'integer':
      return 'integer';
    case 'boolean':
      return 'boolean';
    case 'string':
      switch (typeof reference === 'string' ? /^#\/\$defs\/(.+)$/.exec(reference)?.[1] : '') {
        case 'integerString':
        case 'decimalString':
          return 'decimal';
        case 'plainDate':
          return 'date';
        case 'instant':
          return 'instant';
        default:
          return 'string';
      }
    default:
      return undefined;
  }
}

/** One intrinsic member and, for a named object definition, its own members. */
export interface GeneratedMember {
  readonly fieldId: string;
  readonly primitive: string;
  readonly fields?: readonly GeneratedMember[];
}

/**
 * A member schema with a single-branch `allOf` unwrapped, so a definition authored as
 * `allOf: [{ $ref: … }]` classifies as the shape it names. A member that a union or a
 * multi-branch `allOf` describes has no single primitive the registry can state.
 */
function memberSchema(property: unknown): Record<string, unknown> | undefined {
  if (!isRecord(property)) return undefined;
  const allOf = property['allOf'];
  if (Array.isArray(allOf) && allOf.length === 1 && isRecord(allOf[0])) return allOf[0];
  return property;
}

/**
 * The member schemas an object definition declares, in declaration order.
 *
 * Members may live in the definition's own `properties` or in the `properties` and
 * `then.properties` of an `allOf` branch; a conditional member is still a member the registry
 * has to name, because an expression that reads it would otherwise be refused as unknown.
 * The definition's own declaration wins where two branches name one member.
 */
export function declaredMembers(definition: Record<string, unknown>): ReadonlyMap<string, unknown> {
  const properties = new Map<string, unknown>();
  const add = (record: unknown): void => {
    if (!isRecord(record)) return;
    for (const [name, schema] of Object.entries(record)) {
      if (!properties.has(name)) properties.set(name, schema);
    }
  };
  add(definition['properties']);
  const branches = definition['allOf'];
  if (Array.isArray(branches)) {
    for (const branch of branches) {
      if (!isRecord(branch)) continue;
      add(branch['properties']);
      if (isRecord(branch['then'])) add(branch['then']['properties']);
    }
  }
  if (isRecord(definition['then'])) add(definition['then']['properties']);
  return properties;
}

/**
 * The members one object definition declares, in declaration order.
 *
 * A member the registry cannot classify is a contract problem, not a member to omit: dropping
 * it would make every expression that reads the member fail as unknown while the published
 * schema said it was there. The refusal names the definition and the member that needs a type.
 */
export function generatedMembers(
  definition: Record<string, unknown>,
  defs: Record<string, unknown>,
  definitionName: string,
  seen: ReadonlySet<string> = new Set(),
): readonly GeneratedMember[] {
  const members: GeneratedMember[] = [];
  for (const [fieldId, property] of declaredMembers(definition)) {
    const resolved = memberSchema(property);
    const primitive = memberPrimitive(resolved, defs);
    if (primitive === undefined) {
      throw new Error(
        `${METASCHEMA_DIR}/${MEMBERS_SOURCE}: definition \`${definitionName}\` member \`${fieldId}\` declares no primitive the registry can state; give it a \`type\` or a \`$ref\` to a definition that has one`,
      );
    }
    const reference = resolved === undefined ? undefined : resolved['$ref'];
    const target =
      typeof reference === 'string' ? /^#\/\$defs\/(.+)$/.exec(reference)?.[1] : undefined;
    const nested = target === undefined ? undefined : defs[target];
    const nestedMembers =
      primitive === 'record' && isRecord(nested) && !seen.has(fieldId)
        ? generatedMembers(nested, defs, target ?? fieldId, new Set([...seen, fieldId]))
        : undefined;
    members.push({
      fieldId,
      primitive,
      ...(nestedMembers === undefined || nestedMembers.length === 0
        ? {}
        : { fields: nestedMembers }),
    });
  }
  return members;
}

function renderMember(member: GeneratedMember, depth: number): string {
  const inner = ' '.repeat((depth + 1) * 2);
  const close = ' '.repeat(depth * 2);
  if (member.fields === undefined) {
    return `{ fieldId: '${member.fieldId}', primitive: '${member.primitive}' }`;
  }
  const fields = member.fields.map((field) => `${inner}  ${renderMember(field, depth + 2)},`);
  return `{\n${inner}fieldId: '${member.fieldId}',\n${inner}primitive: '${member.primitive}',\n${inner}fields: [\n${fields.join('\n')}\n${inner}],\n${close}}`;
}

/**
 * The runtime's intrinsic-member registry, byte for byte. Every primitive with intrinsic
 * members appears exactly once; a definition that cannot be rendered is a contract problem
 * rather than a silently missing member.
 */
function renderMembersModule(schemaText: string): string {
  let parsed: unknown;
  try {
    parsed = parseRestrictedJson(schemaText);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`${METASCHEMA_DIR}/${MEMBERS_SOURCE}: not valid restricted JSON: ${detail}`);
  }
  const defs = isRecord(parsed) && isRecord(parsed['$defs']) ? parsed['$defs'] : {};
  const header = [
    `// Generated by tools/sync-metaschema.ts from ${METASCHEMA_DIR}/${MEMBERS_SOURCE}.`,
    '// Do not edit by hand: run `pnpm metaschema:gen`. The sync gate (`pnpm metaschema:check`)',
    '// compares this file byte for byte with the module the authored definitions render to.',
    '//',
    '// Formatters and code linters are pointed away from this file (see biome.jsonc and',
    '// oxlint.config.ts): its layout is the generator' +
      "'" +
      's, so a formatter cannot fight the gate.',
    '// Type checking and the sync tests still cover it.',
    '',
    `import type { CompiledField } from './types.js';`,
    '',
  ];
  const blocks = INTRINSIC_DEFINITIONS.map(([name, primitive]) => {
    const definition = defs[name];
    if (!isRecord(definition)) {
      throw new Error(
        `${METASCHEMA_DIR}/${MEMBERS_SOURCE}: \`${name}\` must describe the \`${primitive}\` primitive`,
      );
    }
    const members = generatedMembers(definition, defs, name);
    const rendered = members.map((member) => `    ${renderMember(member, 2)},`).join('\n');
    return `  ${primitive}: [\n${rendered}\n  ],`;
  });
  return [
    ...header,
    '/**',
    ' * The declared members of each primitive whose value is a closed record, in declaration order.',
    ' *',
    ' * A member with no `fields` is opaque: its own shape is not described by the published',
    ' * contract in terms an expression can read, so reading a member of it is refused rather',
    ' * than guessed.',
    ' */',
    `export type IntrinsicPrimitive = ${INTRINSIC_DEFINITIONS.map(([, primitive]) => `'${primitive}'`).join(' | ')};`,
    '',
    'export const INTRINSIC_MEMBERS: Readonly<Record<IntrinsicPrimitive, readonly CompiledField[]>> = {',
    ...blocks,
    '};',
    '',
  ].join('\n');
}

/**
 * One metaschema as the compiler embeds it: the same JSON with every `description` free of
 * normative clause identifiers.
 *
 * Clause identifiers belong in `spec/`, where a reader can resolve them; a generated module in
 * `packages/` that embeds them couples shipped source to a document revision. The spec keeps
 * its ids because the sync gate consumes the committed text unchanged; only the embedded copy
 * is stripped.
 */
function embeddedText(source: MetaschemaSource): string {
  if (!CLAUSE_ID_PATTERN.test(source.text)) return source.text;
  return `${renderJsonText(stripClauseIdentifiers(parseRestrictedJson(source.text)))}\n`;
}

/** The clause-id grammar the spec documents use, built as fragments so this file stays clean. */
const CLAUSE_ID_SOURCE = [
  '\\b(?:',
  'EXPR|CANON|RULES|MODEL|CTX|ACCESS|DATA|IDENT|EVOL',
  ')-\\d+\\.\\d+\\.\\d+\\b',
].join('');

/**
 * One citation: an id, optionally wrapped in the backticks a description uses around code, and
 * a run of them separated by commas. A listed citation keeps its backticks inside the match, so
 * stripping it never leaves the pair behind as an empty code span.
 */
const CLAUSE_ID_ITEM = `(?:\`\\s*${CLAUSE_ID_SOURCE}\\s*\`|${CLAUSE_ID_SOURCE})`;

const CLAUSE_ID_PATTERN = new RegExp(CLAUSE_ID_SOURCE);
const CLAUSE_ID_LIST = new RegExp(
  `\\(\\s*${CLAUSE_ID_ITEM}(?:\\s*,\\s*${CLAUSE_ID_ITEM})*\\s*\\)`,
  'g',
);
const CLAUSE_ID_CITED = new RegExp(
  `(?:,\\s*)?${CLAUSE_ID_ITEM}(?:\\s*,\\s*${CLAUSE_ID_ITEM})*`,
  'g',
);

/** One description without its clause citations, with the punctuation they leave tidy. */
function withoutClauseIdentifiers(description: string): string {
  return description
    .replace(CLAUSE_ID_LIST, '')
    .replace(CLAUSE_ID_CITED, '')
    .replace(/\s+([.,:;])/g, '$1')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Every `description` below one schema node, with its clause identifiers removed. */
function stripClauseIdentifiers(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripClauseIdentifiers);
  if (!isRecord(value)) return value;
  const stripped: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(value)) {
    stripped[key] =
      key === 'description' && typeof member === 'string'
        ? withoutClauseIdentifiers(member)
        : stripClauseIdentifiers(member);
  }
  return stripped;
}

/**
 * The descriptions whose citation left an empty code span behind.
 *
 * Stripping a citation that is the whole of a code span must remove the backticks with the id;
 * a `` pair in the generated module is the trace of a stripper that removed only the text
 * between them, and it would ship as visible punctuation in every consumer's tooling. The gate
 * states this rather than trusting the regular expression to keep doing it.
 */
function emptyCodeSpanDescriptions(source: MetaschemaSource): readonly string[] {
  const found: string[] = [];
  const visit = (value: unknown, at: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${at}[${String(index)}]`));
      return;
    }
    if (!isRecord(value)) return;
    for (const [key, member] of Object.entries(value)) {
      if (key === 'description' && typeof member === 'string') {
        if (member.includes('``')) found.push(`${at}.description`);
        continue;
      }
      visit(member, `${at}.${key}`);
    }
  };
  visit(stripClauseIdentifiers(parseRestrictedJson(source.text)), '$');
  return found;
}

/** The generated module, byte for byte. */
export function renderModule(sources: readonly MetaschemaSource[]): string {
  const header = [GENERATED_BY, '', `import type { Schema } from '@cfworker/json-schema';`, ''];
  const blocks = sources.flatMap((source) => [
    `/** \`${METASCHEMA_DIR}/${source.file}\`, embedded so the compiler validates against the`,
    ' * committed contract without a path back into `spec/`; descriptions carry no clause ids. */',
    `export const ${source.constant}: Schema = ${embeddedText(source)};`,
    '',
  ]);
  return [...header, ...blocks].join('\n');
}

/** The intrinsic-member registry the composed sources render to. */
function membersModuleOf(sources: readonly MetaschemaSource[]): string {
  const schema = sources.find((source) => source.file === MEMBERS_SOURCE);
  if (schema === undefined) {
    throw new Error(
      `${METASCHEMA_DIR}/${MEMBERS_SOURCE}: missing; the member registry derives from it`,
    );
  }
  return renderMembersModule(schema.text);
}

/** The authored description of an expression slot, replacing the compiled branch's wording. */
const AUTHORED_EXPRESSION_DESCRIPTION =
  "Authored expression source text. This projection admits only the spelling an author writes; the compiled tree is the compiler's artifact, never an authoring input.";

/**
 * The branch of a two-state slot that an author writes: the one whose `type` is `string`,
 * taken from the published contract with every constraint it carries.
 *
 * Restating those constraints here instead would loosen the projection in silence the day the
 * authored branch gained one — a length bound, a pattern — because the byte gate compares the
 * committed file with this same function, and the soundness test only holds the documents it
 * was written against. Derived, a constraint the contract adds is a constraint the projection
 * carries.
 */
function authoredBranch(holder: unknown, what: string): Record<string, unknown> {
  const branches = isRecord(holder) ? holder['oneOf'] : undefined;
  const authored = isUnknownArray(branches)
    ? branches.find((branch) => isRecord(branch) && branch['type'] === 'string')
    : undefined;
  if (!isRecord(authored)) {
    throw new Error(
      `${METASCHEMA_DIR}/${MEMBERS_SOURCE}: \`${what}\` declares no authored string branch to project`,
    );
  }
  return authored;
}

/** The branch's constraints without its wording, in the order the contract declares them. */
function constraintsOf(branch: Record<string, unknown>): Record<string, unknown> {
  const constraints: Record<string, unknown> = {};
  for (const [member, value] of Object.entries(branch)) {
    if (member !== 'description') constraints[member] = value;
  }
  return constraints;
}

/**
 * The definitions a document can reach from its root, transitively. A definition that no
 * `$ref` chain reaches describes a state the projection no longer admits, so keeping it would
 * publish vocabulary an author can never satisfy.
 */
function reachableDefinitions(document: Record<string, unknown>): ReadonlySet<string> {
  const defs = isRecord(document['$defs']) ? document['$defs'] : {};
  const reachable = new Set<string>();
  const pending = [...referencedDefinitions({ ...document, $defs: {} })];
  while (pending.length > 0) {
    const name = pending.pop();
    if (name === undefined || reachable.has(name)) continue;
    reachable.add(name);
    const definition = defs[name];
    if (definition === undefined) continue;
    pending.push(...referencedDefinitions(definition));
  }
  return reachable;
}

/**
 * The authored-only projection of the composed `schema.v1.json`: string-only expression and
 * message entries, with every definition only the compiled branch reached pruned away.
 */
export function renderAuthoringProjection(schemaText: string): string {
  const parsed = parseRestrictedJson(schemaText);
  if (!isRecord(parsed) || !isRecord(parsed['$defs'])) {
    throw new Error(`${METASCHEMA_DIR}/${MEMBERS_SOURCE}: a metaschema is an object with $defs`);
  }
  const defs: Record<string, unknown> = { ...parsed['$defs'] };
  const messageEntry = defs['messageEntry'];
  if (!isRecord(messageEntry)) {
    throw new Error(`${METASCHEMA_DIR}/${MEMBERS_SOURCE}: declares no \`messageEntry\` definition`);
  }
  const authoredExpression = authoredBranch(defs['expr'], 'expr');
  defs['expr'] = {
    description: AUTHORED_EXPRESSION_DESCRIPTION,
    ...constraintsOf(authoredExpression),
  };
  defs['messageEntry'] = {
    // Every constraint the contract puts on the catalogue itself stays; only the entry's
    // two-state value narrows to the branch an author writes.
    ...messageEntry,
    additionalProperties: authoredBranch(messageEntry['additionalProperties'], 'messageEntry'),
  };
  const narrowed: Record<string, unknown> = { ...parsed, $defs: defs };
  const reachable = reachableDefinitions(narrowed);
  const pruned: Record<string, unknown> = {};
  for (const [name, definition] of Object.entries(defs)) {
    if (reachable.has(name)) pruned[name] = definition;
  }
  const projection: Record<string, unknown> = {};
  for (const [member, value] of Object.entries({ ...parsed, $defs: pruned })) {
    projection[member] = value;
    // The projection names itself and says where it came from, so a reader who finds the
    // file alone can tell it is derived and regenerate it.
    if (member === '$id') {
      projection['$comment'] =
        `Generated by tools/sync-metaschema.ts from ${METASCHEMA_DIR}/${MEMBERS_SOURCE}: the authored-only subset, with string-only expression and message entries. Do not edit by hand; run \`pnpm metaschema:gen\`.`;
    }
  }
  projection['$id'] = AUTHORING_LLM_ID;
  return `${renderJsonText(projection)}\n`;
}

/** The projection the composed sources render to. */
function authoringProjectionOf(sources: readonly MetaschemaSource[]): string {
  const schema = sources.find((source) => source.file === MEMBERS_SOURCE);
  if (schema === undefined) {
    throw new Error(
      `${METASCHEMA_DIR}/${MEMBERS_SOURCE}: missing; the authoring projection derives from it`,
    );
  }
  const projection = renderAuthoringProjection(schema.text);
  const bytes = Buffer.byteLength(projection, 'utf8');
  if (bytes > AUTHORING_LLM_CEILING_BYTES) {
    throw new Error(
      `${AUTHORING_LLM_PATH}: ${String(bytes)} bytes exceeds the declared ceiling of ${String(AUTHORING_LLM_CEILING_BYTES)}; prune the projection or raise it deliberately`,
    );
  }
  return projection;
}

/**
 * Writes every composed document, the generated module and the intrinsic-member registry,
 * returning the composed sources.
 *
 * Composition runs before anything is written, so an embedded document is always the one
 * the repository publishes. Each write lands through a scratch file and a rename: an
 * interrupted or failed write leaves the committed contract intact instead of truncating it
 * half-way through.
 */
export async function writeMetaschemaModule(root: string): Promise<readonly MetaschemaSource[]> {
  const sources = await composeMetaschemaSources(root);
  for (const source of sources) {
    const file = path.join(root, METASCHEMA_DIR, source.file);
    await writeFile(`${file}.tmp`, source.text, 'utf8');
    await rename(`${file}.tmp`, file);
  }
  const target = path.join(root, GENERATED_PATH);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(`${target}.tmp`, renderModule(sources), 'utf8');
  await rename(`${target}.tmp`, target);
  const members = path.join(root, MEMBERS_PATH);
  await mkdir(path.dirname(members), { recursive: true });
  await writeFile(`${members}.tmp`, membersModuleOf(sources), 'utf8');
  await rename(`${members}.tmp`, members);
  const projection = path.join(root, AUTHORING_LLM_PATH);
  await mkdir(path.dirname(projection), { recursive: true });
  await writeFile(`${projection}.tmp`, authoringProjectionOf(sources), 'utf8');
  await rename(`${projection}.tmp`, projection);
  return sources;
}

/**
 * Byte-for-byte comparison of the committed documents and module against what the sources
 * compose and render to. A document that is not the composition of `common.v1.json`, a
 * source with no counterpart, or a module built from different bytes, is drift: the
 * compiler would otherwise validate against a contract the repository no longer publishes.
 */
export async function checkMetaschemaSync(root: string): Promise<readonly string[]> {
  const sources = await composeMetaschemaSources(root);
  const problems: string[] = [];
  for (const source of sources) {
    const committed = await readFile(path.join(root, METASCHEMA_DIR, source.file), 'utf8');
    if (committed !== source.text) {
      problems.push(
        `${METASCHEMA_DIR}/${source.file}: is not the composition of ${COMMON_FILE}; run \`pnpm metaschema:gen\``,
      );
    }
  }
  return [
    ...problems,
    ...(await checkEmbeddedModule(root, sources)),
    ...(await checkMembersModule(root, sources)),
    ...(await checkAuthoringProjection(root, sources)),
    ...emptyCodeSpanProblems(sources),
  ];
}

/** The embedded descriptions a citation left as an empty code span, named by their path. */
function emptyCodeSpanProblems(sources: readonly MetaschemaSource[]): readonly string[] {
  return sources.flatMap((source) =>
    emptyCodeSpanDescriptions(source).map(
      (at) =>
        `${METASCHEMA_DIR}/${source.file}: \`${at}\` contains an empty code span; the clause stripper must consume the backticks with the citation, then run \`pnpm metaschema:gen\``,
    ),
  );
}

/** The committed authoring projection against what the composed sources render to. */
async function checkAuthoringProjection(
  root: string,
  sources: readonly MetaschemaSource[],
): Promise<readonly string[]> {
  const expected = authoringProjectionOf(sources);
  let committed: string;
  try {
    committed = await readFile(path.join(root, AUTHORING_LLM_PATH), 'utf8');
  } catch (cause) {
    if (errnoCode(cause) === 'ENOENT') {
      return [`${AUTHORING_LLM_PATH}: missing; run \`pnpm metaschema:gen\``];
    }
    throw new Error(
      `${AUTHORING_LLM_PATH}: cannot read the committed projection: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  return committed === expected
    ? []
    : [
        `${AUTHORING_LLM_PATH}: differs from ${METASCHEMA_DIR}/${MEMBERS_SOURCE}; run \`pnpm metaschema:gen\``,
      ];
}

/** The committed intrinsic-member registry against what the sources render to. */
async function checkMembersModule(
  root: string,
  sources: readonly MetaschemaSource[],
): Promise<readonly string[]> {
  const expected = membersModuleOf(sources);
  let committed: string;
  try {
    committed = await readFile(path.join(root, MEMBERS_PATH), 'utf8');
  } catch (cause) {
    if (errnoCode(cause) === 'ENOENT') {
      return [`${MEMBERS_PATH}: missing; run \`pnpm metaschema:gen\``];
    }
    throw new Error(
      `${MEMBERS_PATH}: cannot read the committed module: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  return committed === expected
    ? []
    : [
        `${MEMBERS_PATH}: differs from ${METASCHEMA_DIR}/${MEMBERS_SOURCE}; run \`pnpm metaschema:gen\``,
      ];
}

/** The committed module against the module the composed sources render to. */
async function checkEmbeddedModule(
  root: string,
  sources: readonly MetaschemaSource[],
): Promise<readonly string[]> {
  const expected = renderModule(sources);
  let committed: string;
  try {
    committed = await readFile(path.join(root, GENERATED_PATH), 'utf8');
  } catch (cause) {
    if (errnoCode(cause) === 'ENOENT') {
      return [`${GENERATED_PATH}: missing; run \`pnpm metaschema:gen\``];
    }
    // A permission error is not a missing file; naming it prevents a misleading "run the
    // generator" instruction for a problem regeneration cannot fix.
    throw new Error(
      `${GENERATED_PATH}: cannot read the committed module: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  if (committed !== expected) {
    const drifted = sources
      .filter((source) => !committed.includes(source.text))
      .map((source) => `${METASCHEMA_DIR}/${source.file}`);
    const named = drifted.length === 0 ? `${METASCHEMA_DIR}/*${SOURCE_SUFFIX}` : drifted.join(', ');
    return [`${GENERATED_PATH}: differs from ${named}; run \`pnpm metaschema:gen\``];
  }
  return [];
}

const moduleUrl = import.meta.url;
const repoRoot = repoRootFrom(moduleUrl);

if (isEntryPoint(moduleUrl)) {
  await runTool({
    name: 'sync-metaschema',
    root: repoRoot,
    write: async (): Promise<ToolResult> => {
      const sources = await writeMetaschemaModule(repoRoot);
      return {
        message: `metaschema: wrote ${GENERATED_PATH} from ${String(sources.length)} sources`,
      };
    },
    check: async (): Promise<ToolResult> => ({
      message: `metaschema: ${GENERATED_PATH}, ${MEMBERS_PATH} and ${METASCHEMA_DIR}/*${SOURCE_SUFFIX} match ${COMMON_FILE} byte for byte`,
      problems: await checkMetaschemaSync(repoRoot),
    }),
  });
}
