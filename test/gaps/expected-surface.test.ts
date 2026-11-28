import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The expected-surface inventory, enumerated mechanically.
 *
 * Buying a form engine is not the same question as "does the format claim it". The corpus is
 * this repository's proof set — a primitive, a control, a rule kind, a layout kind or an
 * expression name that no committed fixture exercises is a capability an adopter cannot see
 * working, whatever the metaschema enumerates. This file therefore reads the closed vocabularies
 * and the proof set from disk and states one case per documented member: is there a fixture?
 *
 * Two deliberate choices keep it a report rather than a second spec:
 *
 * - it reads `spec/` and the committed corpus only. It imports no workspace package, so it can
 *   also run standalone with `test/gaps/vitest.config.mts` without waiting for a package build
 *   (`dist` freshness is enforced separately by `pnpm dist:check` and
 *   `test/packaging/dist-freshness.test.ts`). The built-in registry is read from its single
 *   source, `packages/runtime/src/model/types.ts`, by the array literal rather than a second copy
 *   of the names.
 * - it never states a gap as an expectation. A member with no fixture fails, naming the member
 *   and the smallest honest repair; the fix is a fixture, never an edit to this file.
 *
 * A fixture is any committed JSON under `spec/corpus/**`: an authored `schema.json` witnesses a
 * declaration, an `artifact.json` witnesses an operator (the compiler has already lowered the
 * source form, so a sugar such as `lookup(t, k).col` appears as `member`). The first fixture that
 * witnesses a member is named in the failure message, so a reader can copy it.
 */

const ROOT = join(import.meta.dirname, '..', '..');
const CORPUS = join(ROOT, 'spec', 'corpus');

/** A JSON object, narrowed from `unknown` so the walk below needs no cast. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Every file under `directory`, recursively, whose name ends with one of `suffixes`. */
function filesUnder(directory: string, suffixes: readonly string[]): readonly string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...filesUnder(path, suffixes));
    } else if (suffixes.some((suffix) => entry.name.endsWith(suffix))) {
      found.push(path);
    }
  }
  return found;
}

/** The string members of an array the metaschema declares as its closed vocabulary. */
function vocabulary(value: unknown, what: string): readonly string[] {
  if (!Array.isArray(value)) throw new Error(`${what} is not an array`);
  return value.filter((entry): entry is string => typeof entry === 'string');
}

/** One `$defs` entry's `enum`, or a failure naming the clause that moved. */
function enumOf(
  defs: Readonly<Record<string, unknown>>,
  name: string,
  member: string,
): readonly string[] {
  const definition = defs[name];
  if (!isRecord(definition)) throw new Error(`metaschema has no $defs.${name}`);
  const properties = definition['properties'];
  if (member === '') return vocabulary(definition['enum'], `$defs.${name}.enum`);
  if (!isRecord(properties)) throw new Error(`metaschema has no $defs.${name}.properties`);
  const property = properties[member];
  if (!isRecord(property)) throw new Error(`metaschema has no $defs.${name}.properties.${member}`);
  return vocabulary(property['enum'], `$defs.${name}.properties.${member}.enum`);
}

const metaschema = readJson(join(ROOT, 'spec', 'metaschema', 'schema.v1.json'));
if (!isRecord(metaschema)) throw new Error('schema.v1.json is not an object');
const defs = metaschema['$defs'];
if (!isRecord(defs)) throw new Error('schema.v1.json has no $defs');

/**
 * The callable names, from the metaschema's closed `callOperator`.
 *
 * Arithmetic (`+`, `-`, `*`) is part of the same node kind, so it is kept: an expression the
 * artifact carries as `{"kind":"call","op":"+"}` is as much a documented operator as `sum`.
 */
const CALL_NAMES = enumOf(defs, 'callOperator', '');
const PRIMITIVES = enumOf(defs, 'primitive', '');
const CONTROLS = enumOf(defs, 'field', 'control');
const RULE_KINDS = enumOf(defs, 'rule', 'kind');
const LAYOUT_KINDS = enumOf(defs, 'layoutNode', 'kind');

/**
 * The runtime's built-in registry, read from its single source rather than restated here.
 *
 * `packages/runtime/src/model/types.ts` is the tuple the union, the compiler's `BUILTIN_NAMES`
 * and `isImplementedOperator` all derive from. Reading the source keeps this lane runnable
 * without a fresh `dist`; the metaschema is cross-checked against it below so a name added to
 * one without the other fails as a drift rather than as a missing fixture.
 */
function registryNames(): readonly string[] {
  const source = readFileSync(
    join(ROOT, 'packages', 'runtime', 'src', 'model', 'types.ts'),
    'utf8',
  );
  const block = /export const BUILTIN_OPERATORS = \[([\s\S]*?)\] as const;/u.exec(source);
  if (block?.[1] === undefined) throw new Error('BUILTIN_OPERATORS is not an array literal');
  return [...block[1].matchAll(/'([^']+)'/gu)]
    .map((match) => match[1] ?? '')
    .filter((name) => name.length > 0);
}

const REGISTRY = registryNames();

/** The fixture paths a capability was seen in, and the first one as a copyable example. */
interface Witnesses {
  readonly primitives: ReadonlyMap<string, string>;
  readonly controls: ReadonlyMap<string, string>;
  readonly ruleKinds: ReadonlyMap<string, string>;
  readonly layoutKinds: ReadonlyMap<string, string>;
  readonly operators: ReadonlyMap<string, string>;
}

/**
 * One authored field tree, or the members of one item declaration.
 *
 * A record array declares `fields`; a scalar array declares `items`, whose `primitive` is a
 * capability of its own. Both are witnessed because a `multiselect` over `string` and one over
 * `media_ref` are different shapes to an author, but the control is the same.
 */
function noteField(
  field: Readonly<Record<string, unknown>>,
  fixture: string,
  seen: {
    readonly primitives: Map<string, string>;
    readonly controls: Map<string, string>;
  },
): void {
  const primitive = field['primitive'];
  if (typeof primitive === 'string') {
    if (!seen.primitives.has(primitive)) seen.primitives.set(primitive, fixture);
  }
  const control = field['control'];
  if (typeof control === 'string' && !seen.controls.has(control)) {
    seen.controls.set(control, fixture);
  }
  const fields = field['fields'];
  if (Array.isArray(fields)) {
    for (const member of fields) if (isRecord(member)) noteField(member, fixture, seen);
  }
  const items = field['items'];
  if (isRecord(items)) {
    const itemPrimitive = items['primitive'];
    if (typeof itemPrimitive === 'string' && !seen.primitives.has(itemPrimitive)) {
      seen.primitives.set(itemPrimitive, fixture);
    }
  }
}

/** One layout tree, depth first. */
function noteLayout(
  node: Readonly<Record<string, unknown>>,
  fixture: string,
  kinds: Map<string, string>,
): void {
  const kind = node['kind'];
  if (typeof kind === 'string' && !kinds.has(kind)) kinds.set(kind, fixture);
  const children = node['children'];
  if (Array.isArray(children)) {
    for (const child of children) if (isRecord(child)) noteLayout(child, fixture, kinds);
  }
}

function witnesses(): Witnesses {
  const primitives = new Map<string, string>();
  const controls = new Map<string, string>();
  const ruleKinds = new Map<string, string>();
  const layoutKinds = new Map<string, string>();
  const operators = new Map<string, string>();

  const noteOperator = (name: string, fixture: string): void => {
    if (!operators.has(name)) operators.set(name, fixture);
  };

  for (const path of filesUnder(CORPUS, ['schema.json'])) {
    const fixture = relative(CORPUS, path);
    const document = readJson(path);
    if (!isRecord(document)) continue;
    const schema = isRecord(document['schema']) ? document['schema'] : document;

    const fields = schema['fields'];
    if (Array.isArray(fields)) {
      for (const field of fields)
        if (isRecord(field)) noteField(field, fixture, { primitives, controls });
    }

    const rules = schema['rules'];
    if (Array.isArray(rules)) {
      for (const rule of rules) {
        const kind = isRecord(rule) ? rule['kind'] : undefined;
        if (typeof kind === 'string' && !ruleKinds.has(kind)) ruleKinds.set(kind, fixture);
      }
    }

    const layout = schema['layout'];
    if (Array.isArray(layout)) {
      for (const node of layout) if (isRecord(node)) noteLayout(node, fixture, layoutKinds);
    }

    // An authored expression names its operator in source form, which witnesses a name the
    // corpus states but no artifact has yet been compiled to (a fixture under development).
    for (const match of JSON.stringify(schema).matchAll(/\b([a-z][a-z0-9_]*)\s*\(/gu)) {
      const name = match[1];
      if (name !== undefined) noteOperator(name, fixture);
    }
  }

  // An artifact witnesses what the compiler emits, including the sugar-free spelling of a
  // built-in an author did not write (`lookup(t, k).col` becomes `member`).
  for (const path of filesUnder(CORPUS, ['artifact.json'])) {
    const fixture = relative(CORPUS, path);
    const text = readFileSync(path, 'utf8');
    for (const match of text.matchAll(/"op"\s*:\s*"([^"]+)"/gu)) {
      const name = match[1];
      if (name !== undefined) noteOperator(name, fixture);
    }
  }

  return { primitives, controls, ruleKinds, layoutKinds, operators };
}

const SEEN = witnesses();

/** One case per documented member of a family, so a missing fixture names the member. */
function eachWitnessed(
  family: string,
  members: readonly string[],
  have: ReadonlyMap<string, string>,
  repair: string,
): void {
  it.each(members)(`${family} %s has a fixture`, (member) => {
    const fixture = have.get(member);
    expect(
      fixture,
      `${family} \`${member}\` is in the closed metaschema vocabulary and no committed fixture under spec/corpus witnesses it. ${repair}`,
    ).toBeDefined();
  });
}

describe('the built-in registry and the metaschema state one closed set', () => {
  it('every registry name is a call operator the metaschema admits', () => {
    const missing = REGISTRY.filter((name) => !CALL_NAMES.includes(name));
    expect(missing, 'a name in BUILTIN_OPERATORS is absent from $defs.callOperator').toEqual([]);
  });

  it('every callable name in the metaschema is in the runtime registry', () => {
    const callable = CALL_NAMES.filter((name) => /^[a-z]/u.test(name));
    const missing = callable.filter((name) => !REGISTRY.includes(name));
    expect(missing, 'a callable in $defs.callOperator is absent from BUILTIN_OPERATORS').toEqual(
      [],
    );
  });

  it('every name the evaluator answers is a name the language defines', () => {
    // The evaluator's tuple is a subset by construction: it names the built-ins `applyBuiltin`
    // answers from evaluated arguments alone. A name there and not in `BUILTIN_OPERATORS` is a
    // call no document may write and no reference page can describe, so it fails here rather
    // than in a host that passed it through.
    const implemented = (() => {
      const source = readFileSync(
        join(ROOT, 'packages', 'runtime', 'src', 'expr', 'builtins.ts'),
        'utf8',
      );
      const block = /export const IMPLEMENTED_OPERATORS = \[([\s\S]*?)\] as const;/u.exec(source);
      if (block?.[1] === undefined)
        throw new Error('IMPLEMENTED_OPERATORS is not an array literal');
      return [...block[1].matchAll(/'([^']+)'/gu)]
        .map((match) => match[1] ?? '')
        .filter((name) => name.length > 0);
    })();
    const stray = implemented.filter((name) => !REGISTRY.includes(name));
    expect(stray, 'the evaluator answers a name absent from BUILTIN_OPERATORS').toEqual([]);
  });
});

describe('every documented primitive has a fixture', () => {
  eachWitnessed(
    'primitive',
    PRIMITIVES,
    SEEN.primitives,
    'Add a field or item of this primitive to a document under spec/corpus/business-process and recompile its fixture.',
  );
});

describe('every documented control has a fixture', () => {
  eachWitnessed(
    'control',
    CONTROLS,
    SEEN.controls,
    'Pair the control with a primitive the matrix admits in a document under spec/corpus/business-process.',
  );
});

describe('every documented rule kind has a fixture', () => {
  eachWitnessed(
    'rule kind',
    RULE_KINDS,
    SEEN.ruleKinds,
    'Add the rule kind to a document under spec/corpus/business-process; a scope no fixture uses is a rule an adopter cannot see work.',
  );
});

describe('every documented layout kind has a fixture', () => {
  eachWitnessed(
    'layout kind',
    LAYOUT_KINDS,
    SEEN.layoutKinds,
    'Place the node in a layout under spec/corpus/business-process; layout is presentation only, so one fixture can carry many kinds.',
  );
});

describe('every documented callable has a fixture', () => {
  eachWitnessed(
    'operator',
    REGISTRY,
    SEEN.operators,
    'Write the operator in a document under spec/corpus/business-process or spec/corpus/expr, then recompile so its artifact carries the call node.',
  );
});
