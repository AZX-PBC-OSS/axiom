/**
 * The closed vocabularies a document may state, and the committed fixture that proves each
 * member works.
 *
 * Buying a form engine is not the same question as "does the format claim it". A primitive, a
 * control, a rule kind, a layout kind or an operator that no committed fixture exercises is a
 * capability an adopter cannot see working, whatever `spec/metaschema/schema.v1.json` enumerates.
 * This module reads the declaration vocabularies from that contract and the operator vocabulary
 * from the runtime's published `BUILTIN_OPERATORS` — the same surface an adopter imports, never a
 * package's source text — and the proof set from the authored documents and compiled artifacts
 * under `spec/corpus`. Every member no fixture witnesses is refused, naming the smallest honest
 * repair: a fixture, never an edit to the vocabulary.
 *
 * It states the corpus claim only. The pairings that decide those lists — the metaschema's control
 * enum against `CONTROLS`, its operator enums against the runtime tuples, its rule-kind enum
 * against the authoring readers — are held where each pairing's owner lives
 * (`packages/compiler/src/__tests__/artifact-alignment.test.ts`,
 * `packages/runtime/src/__tests__/builtins.test.ts`,
 * `packages/builder/src/__tests__/metaschema-coverage.test.ts`). Comparing them again here would
 * be a second copy of a fact that already fails in one place.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { BUILTIN_OPERATORS, isRecord, parseRestrictedJson } from '@azx-pbc/axiom-runtime';
import { CORPUS_ROOT } from './corpus-paths.js';

/** The published document contract the closed vocabularies are read from. */
export const METASCHEMA_PATH = 'spec/metaschema/schema.v1.json';

/** One closed vocabulary a document may state a member of. */
type VocabularyFamily = 'primitive' | 'control' | 'rule kind' | 'layout kind' | 'operator';

/** The closed vocabularies of the document format, as the metaschema enumerates them. */
interface FormatVocabulary {
  readonly primitives: readonly string[];
  readonly controls: readonly string[];
  readonly ruleKinds: readonly string[];
  readonly layoutKinds: readonly string[];
}

/** The members of each family some committed fixture exercises. */
interface VocabularyWitnesses {
  readonly primitives: ReadonlySet<string>;
  readonly controls: ReadonlySet<string>;
  readonly ruleKinds: ReadonlySet<string>;
  readonly layoutKinds: ReadonlySet<string>;
  readonly operators: ReadonlySet<string>;
}

const DEFINITIONS_MEMBER = '$defs';

function stringMembers(value: unknown, where: string): readonly string[] {
  if (!Array.isArray(value)) throw new Error(`${where} is not an array`);
  return value.filter((member): member is string => typeof member === 'string');
}

/** One `$defs` entry whose value is itself the closed list. */
function definitionMembers(
  defs: Readonly<Record<string, unknown>>,
  definition: string,
  source: string,
): readonly string[] {
  const entry = defs[definition];
  if (!isRecord(entry)) throw new Error(`${source}: no \`$defs.${definition}\``);
  return stringMembers(entry['enum'], `${source}: \`$defs.${definition}.enum\``);
}

/** One `$defs` entry's named property whose `enum` is the closed list. */
function propertyMembers(
  defs: Readonly<Record<string, unknown>>,
  definition: string,
  member: string,
  source: string,
): readonly string[] {
  const entry = defs[definition];
  if (!isRecord(entry)) throw new Error(`${source}: no \`$defs.${definition}\``);
  const properties = entry['properties'];
  if (!isRecord(properties)) throw new Error(`${source}: no \`$defs.${definition}.properties\``);
  const property = properties[member];
  if (!isRecord(property)) {
    throw new Error(`${source}: no \`$defs.${definition}.properties.${member}\``);
  }
  return stringMembers(
    property['enum'],
    `${source}: \`$defs.${definition}.properties.${member}.enum\``,
  );
}

/** The closed vocabularies a metaschema document states. */
function readFormatVocabulary(metaschema: unknown, source = METASCHEMA_PATH): FormatVocabulary {
  if (!isRecord(metaschema)) throw new Error(`${source}: expected a JSON object`);
  const defs = metaschema[DEFINITIONS_MEMBER];
  if (!isRecord(defs)) throw new Error(`${source}: expected a \`${DEFINITIONS_MEMBER}\` object`);
  return {
    primitives: definitionMembers(defs, 'primitive', source),
    controls: propertyMembers(defs, 'field', 'control', source),
    ruleKinds: propertyMembers(defs, 'rule', 'kind', source),
    layoutKinds: propertyMembers(defs, 'layoutNode', 'kind', source),
  };
}

/** Every file named `name` under `directory`, recursively, in path order. */
async function filesNamed(directory: string, name: string): Promise<readonly string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await filesNamed(absolute, name)));
    else if (entry.name === name) found.push(absolute);
  }
  return found.sort();
}

/**
 * One authored field declaration, its nested members and its list item included.
 *
 * A record array declares `fields`; a scalar array declares `items`, whose `primitive` is a
 * capability of its own — a `multiselect` over `string` and one over `media_ref` are different
 * shapes to an author, though the control is the same.
 */
function noteField(
  field: unknown,
  witnessed: {
    readonly primitives: Set<string>;
    readonly controls: Set<string>;
  },
): void {
  if (!isRecord(field)) return;
  const primitive = field['primitive'];
  if (typeof primitive === 'string') witnessed.primitives.add(primitive);
  const control = field['control'];
  if (typeof control === 'string') witnessed.controls.add(control);
  const fields = field['fields'];
  if (Array.isArray(fields)) {
    for (const member of fields) noteField(member, witnessed);
  }
  const items = field['items'];
  if (isRecord(items)) {
    const itemPrimitive = items['primitive'];
    if (typeof itemPrimitive === 'string') witnessed.primitives.add(itemPrimitive);
  }
}

/** One authored layout tree, depth first. */
function noteLayout(node: unknown, kinds: Set<string>): void {
  if (!isRecord(node)) return;
  const kind = node['kind'];
  if (typeof kind === 'string') kinds.add(kind);
  const children = node['children'];
  if (Array.isArray(children)) {
    for (const child of children) noteLayout(child, kinds);
  }
}

/**
 * Every `op` member a compiled artifact carries, at any depth.
 *
 * The artifact is what the compiler emitted, so it witnesses the sugar-free spelling an author
 * never wrote: `lookup(t, k).col` arrives as `member`, and `a + b` as `+`. Whether an operator
 * survives lowering is exactly what the corpus exists to demonstrate.
 */
function noteOperators(value: unknown, operators: Set<string>): void {
  if (Array.isArray(value)) {
    for (const member of value) noteOperators(member, operators);
    return;
  }
  if (!isRecord(value)) return;
  for (const [member, child] of Object.entries(value)) {
    if (member === 'op' && typeof child === 'string') {
      operators.add(child);
      continue;
    }
    noteOperators(child, operators);
  }
}

/**
 * The members of each family some committed fixture exercises.
 *
 * A declaration is witnessed by the authored `schema.json` that states it, and an operator by a
 * compiled `artifact.json` that carries it: the two files answer different questions — what an
 * author may write, and what the compiler actually emits.
 */
async function corpusWitnesses(root: string): Promise<VocabularyWitnesses> {
  const corpus = path.join(root, CORPUS_ROOT);
  const primitives = new Set<string>();
  const controls = new Set<string>();
  const ruleKinds = new Set<string>();
  const layoutKinds = new Set<string>();
  const operators = new Set<string>();

  for (const file of await filesNamed(corpus, 'schema.json')) {
    const document = parseRestrictedJson(await readFile(file, 'utf8'));
    if (!isRecord(document)) continue;
    const fields = document['fields'];
    if (Array.isArray(fields)) {
      for (const field of fields) noteField(field, { primitives, controls });
    }
    const rules = document['rules'];
    if (Array.isArray(rules)) {
      for (const rule of rules) {
        const kind = isRecord(rule) ? rule['kind'] : undefined;
        if (typeof kind === 'string') ruleKinds.add(kind);
      }
    }
    const layout = document['layout'];
    if (Array.isArray(layout)) {
      for (const node of layout) noteLayout(node, layoutKinds);
    }
  }

  for (const file of await filesNamed(corpus, 'artifact.json')) {
    noteOperators(parseRestrictedJson(await readFile(file, 'utf8')), operators);
  }

  return { primitives, controls, ruleKinds, layoutKinds, operators };
}

/**
 * One family's members that no committed fixture exercises.
 *
 * `repair` names the smallest honest fix for a missing member — a fixture, never an edit to the
 * vocabulary — so the refusal hands the reader the next step rather than the fact.
 */
function missingWitnesses(
  family: VocabularyFamily,
  members: readonly string[],
  witnessed: ReadonlySet<string>,
  repair: string,
): readonly string[] {
  if (members.length === 0) {
    return [`${family} closed vocabulary is empty; restore its declared members.`];
  }
  return members
    .filter((member) => !witnessed.has(member))
    .map(
      (member) =>
        `${family} \`${member}\` is in the closed vocabulary and no committed fixture under ${CORPUS_ROOT} witnesses it. ${repair}`,
    );
}

/** Every closed-vocabulary member this tree fails to prove. */
export async function corpusVocabularyProblems(root: string): Promise<readonly string[]> {
  const metaschema = parseRestrictedJson(await readFile(path.join(root, METASCHEMA_PATH), 'utf8'));
  const vocabulary = readFormatVocabulary(metaschema);
  const witnesses = await corpusWitnesses(root);
  return [
    ...missingWitnesses(
      'primitive',
      vocabulary.primitives,
      witnesses.primitives,
      'Add a field or item of this primitive to a document under spec/corpus/business-process and recompile its fixture.',
    ),
    ...missingWitnesses(
      'control',
      vocabulary.controls,
      witnesses.controls,
      'Pair the control with a primitive the matrix admits in a document under spec/corpus/business-process.',
    ),
    ...missingWitnesses(
      'rule kind',
      vocabulary.ruleKinds,
      witnesses.ruleKinds,
      'Add the rule kind to a document under spec/corpus/business-process; a scope no fixture uses is a rule an adopter cannot see work.',
    ),
    ...missingWitnesses(
      'layout kind',
      vocabulary.layoutKinds,
      witnesses.layoutKinds,
      'Place the node in a layout under spec/corpus/business-process; layout is presentation only, so one fixture can carry many kinds.',
    ),
    ...missingWitnesses(
      'operator',
      BUILTIN_OPERATORS,
      witnesses.operators,
      'Write the operator in a document under spec/corpus/business-process or spec/corpus/expr, then recompile so its artifact carries the call node.',
    ),
  ];
}
