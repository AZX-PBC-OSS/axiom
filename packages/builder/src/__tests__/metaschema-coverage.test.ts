import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMAND_KINDS, DATASET_COMMAND_KIND_SET, parseCommand } from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, SuggestionSpec } from '@azx-pbc/axiom-builder';
import { COMMAND_COVERAGE, DATASET_COVERAGE } from '../store/commands/coverage.js';
import type { CommandAuthor, MemberAuthors } from '../store/commands/coverage.js';
import { RULE_KINDS } from '../store/commands/readers.js';
import { SUGGESTION_OPERATION_KINDS } from '../store/commands/suggestions.js';

/**
 * The drift gate between the metaschemas and the command sets.
 *
 * `spec/metaschema/schema.v1.json` and `spec/metaschema/dataset.v1.json` are the documents the
 * compilers admit. A member they declare on a shape an authoring store owns must have a command that
 * writes it, or a host's form cannot reach a document the compiler accepts. This suite reads both
 * published metaschemas and fails when either grows a member the commands cannot write — and when a
 * command vocabulary loses one it claims.
 */

interface JsonObject {
  readonly [key: string]: unknown;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readMetaschema(relative: string): JsonObject {
  const parsed: unknown = JSON.parse(
    readFileSync(new URL(`../../../../${relative}`, import.meta.url), 'utf8'),
  );
  if (!isObject(parsed)) throw new Error(`${relative} is not an object`);
  return parsed;
}

function memberNames(properties: unknown): readonly string[] {
  if (!isObject(properties)) return [];
  return Object.keys(properties).sort();
}

const metaschema = readMetaschema('spec/metaschema/schema.v1.json');
const datasetMetaschema = readMetaschema('spec/metaschema/dataset.v1.json');

function defsOf(document: JsonObject): JsonObject {
  const definitions = document['$defs'];
  if (!isObject(definitions)) throw new Error('the metaschema has no $defs');
  return definitions;
}

function defs(): JsonObject {
  return defsOf(metaschema);
}

function datasetDefs(): JsonObject {
  return defsOf(datasetMetaschema);
}

function refName(ref: unknown): string | undefined {
  const prefix = '#/$defs/';
  return typeof ref === 'string' && ref.startsWith(prefix) ? ref.slice(prefix.length) : undefined;
}

/** Every member a shape states, including the definitions its `allOf` composes. */
function collectMemberNames(
  shape: unknown,
  lookup: (name: string) => JsonObject,
  seen: ReadonlySet<string> = new Set(),
): readonly string[] {
  if (!isObject(shape)) return [];
  const names = new Set<string>();
  for (const name of memberNames(shape['properties'])) names.add(name);
  // A closed union states its members on the arms, not beside the union keyword. Fold both
  // composition spellings so an operation arm cannot hide a member from the coverage answer.
  for (const keyword of ['allOf', 'oneOf'] as const) {
    const branches = shape[keyword];
    if (!Array.isArray(branches)) continue;
    for (const branch of branches) {
      if (!isObject(branch)) continue;
      const referenced = refName(branch['$ref']);
      if (referenced !== undefined) {
        if (seen.has(referenced)) continue;
        const composed = new Set(seen);
        composed.add(referenced);
        for (const name of collectMemberNames(lookup(referenced), lookup, composed)) {
          names.add(name);
        }
        continue;
      }
      for (const name of collectMemberNames(branch, lookup, seen)) names.add(name);
    }
  }
  return [...names].sort();
}

/** One `$defs` entry by name, the accessor `collectMemberNames` resolves a `$ref` through. */
function schemaDefinition(name: string): JsonObject {
  const definition = defs()[name];
  return isObject(definition) ? definition : {};
}

function datasetDefinition(name: string): JsonObject {
  const definition = datasetDefs()[name];
  return isObject(definition) ? definition : {};
}

function shapeMembers(definition: string): readonly string[] {
  if (definition === 'document')
    return collectMemberNames({ properties: metaschema['properties'] }, schemaDefinition);
  if (definition === 'gate') {
    // The gate is stated inline on `rule`, not as its own `$defs` entry.
    const rule = defs()['rule'];
    const properties = isObject(rule) ? rule['properties'] : undefined;
    const gate = isObject(properties) ? properties['gate'] : undefined;
    return collectMemberNames(gate, schemaDefinition);
  }
  return collectMemberNames(defs()[definition], schemaDefinition);
}

function datasetShapeMembers(definition: string): readonly string[] {
  if (definition === 'document')
    return collectMemberNames({ properties: datasetMetaschema['properties'] }, datasetDefinition);
  return collectMemberNames(datasetDefs()[definition], datasetDefinition);
}

/** Every definition that states a shape rather than a pattern or an enum. */
function shapedDefinitions(document: JsonObject): readonly string[] {
  const definitions = defsOf(document);
  return Object.entries(definitions)
    .filter(([, shape]) => isObject(shape) && isObject(shape['properties']))
    .map(([name]) => name)
    .sort();
}

/** The authors a member row names: one command, or the owners that share one shape. */
function authorsOf<Author extends CommandAuthor>(value: MemberAuthors<Author>): readonly Author[] {
  return typeof value === 'string' ? [value] : value;
}

const commandKinds: ReadonlySet<string> = new Set<string>(COMMAND_KINDS);
const datasetCommandKinds: ReadonlySet<string> = new Set<string>(
  Object.keys(DATASET_COMMAND_KIND_SET),
);

/** The two commands that state an alternative: one on a rule, one on an option. */
type SuggestionOwner = 'setRuleSuggests' | 'setOptionAvailability';

/** Both owners, in the sorted order a member row must name them. */
const ALTERNATIVE_OWNERS = [
  'setOptionAvailability',
  'setRuleSuggests',
] as const satisfies readonly SuggestionOwner[];

function isSuggestionOwner(author: CommandAuthor): author is SuggestionOwner {
  return author === 'setRuleSuggests' || author === 'setOptionAvailability';
}

/**
 * One alternative that states every member of `suggestion`, `suggestionOperation` and
 * `suggestedRef`: both kinds of reference, all five operation arms, a row template and a literal
 * and symbolic row key.
 */
const ALTERNATIVE: SuggestionSpec = {
  label: { text: 'Use 64 GB' },
  operations: [
    { kind: 'value', ref: { fieldId: 'f_cpu', rowKey: 'r1' }, value: '"c40"' },
    { kind: 'null', ref: { fieldId: 'f_cpu' } },
    { kind: 'remove', ref: { fieldId: 'f_cpu' } },
    { kind: 'append', fieldId: 'f_rows', row: { key: '"r1"' } },
    { kind: 'removeRow', fieldId: 'f_rows', rowKey: 'current' },
  ],
};

/** Each owner's command, with the alternative above at the member that owner states. */
const SUGGESTION_COMMANDS = {
  setRuleSuggests: { kind: 'setRuleSuggests', ruleId: 'r_ram', suggests: [ALTERNATIVE] },
  setOptionAvailability: {
    kind: 'setOptionAvailability',
    fieldId: 'f_cpu',
    code: 'c24',
    availability: { availableWhen: 'true', suggests: [ALTERNATIVE] },
  },
} satisfies Readonly<Record<SuggestionOwner, unknown>>;

/** The alternative a parsed owner command carries, from either owner's member. */
function alternativeOf(command: AuthoringCommand): SuggestionSpec | undefined {
  switch (command.kind) {
    case 'setRuleSuggests':
      return command.suggests?.[0];
    case 'setOptionAvailability':
      return command.availability?.suggests?.[0];
    default:
      return undefined;
  }
}

describe('the metaschema and the command set', () => {
  it.each(COMMAND_COVERAGE)(
    'covers every `$definition` member the metaschema declares',
    ({ definition, members }) => {
      expect(Object.keys(members).sort()).toEqual(shapeMembers(definition));
    },
  );

  it.each(COMMAND_COVERAGE)(
    'names a command the store documents for every `$definition` member',
    ({ definition, members }) => {
      const authors: readonly CommandAuthor[] = Object.values(members).flatMap((value) =>
        authorsOf(value),
      );
      for (const author of authors) {
        expect(
          author === 'createEmptySchema' || author === 'compilerStamp' || commandKinds.has(author),
          `${definition} names \`${author}\`, which is not a command in the closed union`,
        ).toBe(true);
      }
    },
  );

  it.each(DATASET_COVERAGE)(
    'covers every dataset `$definition` member the metaschema declares',
    ({ definition, members }) => {
      expect(Object.keys(members).sort()).toEqual(datasetShapeMembers(definition));
    },
  );

  it.each(DATASET_COVERAGE)(
    'names a dataset command for every `$definition` member',
    ({ definition, members }) => {
      const authors: readonly CommandAuthor[] = Object.values(members).flatMap((value) =>
        authorsOf(value),
      );
      for (const author of authors) {
        expect(
          author === 'createDatasetTable' || datasetCommandKinds.has(author),
          `${definition} names \`${author}\`, which is not a command in the dataset union`,
        ).toBe(true);
      }
    },
  );

  it('covers every dataset definition that states a shape', () => {
    // A definition added to the dataset metaschema is a definition with no author until it has a
    // row. The dataset table is the one this gate holds; the schema table has its own rows.
    const covered = DATASET_COVERAGE.map((entry) => entry.definition).sort();
    expect(covered).toEqual(['column', 'document', 'money', 'quantity', 'row']);
    expect(shapedDefinitions(datasetMetaschema)).toEqual(['column', 'money', 'quantity', 'row']);
  });

  it.each(['suggestion', 'suggestionOperation', 'suggestedRef'] as const)(
    'authors every member of `%s` through both owners',
    (definition) => {
      // The operation union states its members on oneOf branches rather than on the definition's
      // own properties, and both a rule and an option own the shape. Each member's row must name
      // both owners: a row's union of authors proves nothing about one member, because a member
      // only one command names disappears into the union. Each owner's parser is then run over the
      // one alternative that states every member, so a row cannot name a command whose reader does
      // not accept what the row claims.
      const row = COMMAND_COVERAGE.find((entry) => entry.definition === definition);
      if (row === undefined) throw new Error(`no coverage row for \`${definition}\``);
      for (const [member, value] of Object.entries(row.members)) {
        const authors = [...authorsOf(value)].sort();
        expect(authors, `${definition}.${member}`).toEqual([...ALTERNATIVE_OWNERS]);
        for (const author of authors) {
          if (!isSuggestionOwner(author)) {
            throw new Error(`\`${author}\` is not a command that states an alternative`);
          }
          const parsed = parseCommand(SUGGESTION_COMMANDS[author]);
          const detail = parsed.ok ? '' : `: ${parsed.refusal.path} ${parsed.refusal.detail}`;
          expect(parsed.ok, `${definition}.${member} through \`${author}\`${detail}`).toBe(true);
          if (!parsed.ok) continue;
          expect(alternativeOf(parsed.command), `${definition}.${member}`).toEqual(ALTERNATIVE);
        }
      }
    },
  );

  it('pins the builder reader’s suggestion operation kinds to the metaschema oneOf', () => {
    // The reader's list is a copy of the contract, so this pin keeps the two equal: a sixth arm
    // added to the metaschema fails here until the builder's reader names it. The compiler reads
    // the same contract through its own `isSuggestionOperationKind` guard, which this suite does
    // not reach; that guard still owes a pin of its own.
    const definition = defs()['suggestionOperation'];
    if (!isObject(definition)) throw new Error('the metaschema has no suggestion operation');
    const rawBranches = definition['oneOf'];
    if (!Array.isArray(rawBranches)) throw new Error('the suggestion operation states no oneOf');
    const branches: readonly unknown[] = rawBranches;
    const kinds: string[] = [];
    for (const branch of branches) {
      if (!isObject(branch)) continue;
      const properties = branch['properties'];
      if (!isObject(properties)) continue;
      const kind = properties['kind'];
      if (!isObject(kind)) continue;
      const value = kind['const'];
      if (typeof value === 'string') kinds.push(value);
    }
    expect(kinds.sort()).toEqual([...SUGGESTION_OPERATION_KINDS].sort());
  });

  it('authors every rule kind the metaschema enumerates', () => {
    const rule = defs()['rule'];
    if (!isObject(rule)) throw new Error('the metaschema has no rule definition');
    const properties = rule['properties'];
    if (!isObject(properties)) throw new Error('the rule definition has no properties');
    const kind = properties['kind'];
    if (!isObject(kind) || !Array.isArray(kind['enum'])) {
      throw new Error('the rule kind has no enum');
    }
    const declaredKinds: readonly unknown[] = kind['enum'];
    // Set equality ignores declaration order as the old sorted comparison did; the length check
    // keeps a duplicate or an extra non-string member from disappearing into the set.
    expect(declaredKinds).toHaveLength(RULE_KINDS.length);
    expect(new Set(declaredKinds)).toEqual(new Set(RULE_KINDS));
  });

  it('keeps the command kinds list and the union the same size', () => {
    // A command interface added without a `COMMAND_KINDS` entry is unreachable from the refusal
    // text and the coverage gate; a kind in the list that the union does not declare fails
    // typecheck at `COMMAND_KINDS`'s `satisfies`.
    const kinds: readonly AuthoringCommand['kind'][] = COMMAND_KINDS;
    expect(new Set(kinds).size).toBe(COMMAND_KINDS.length);
  });
});
