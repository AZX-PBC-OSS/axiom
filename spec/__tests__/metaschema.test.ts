import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import {
  LAYOUT_KINDS,
  LAYOUT_MEMBERS,
  LAYOUT_TONES,
  LOCALE_TAG_PATTERN,
  compile,
  compileDataset,
} from '@azx-pbc/axiom-compiler';
import { MESSAGE_SLOTS } from '@azx-pbc/axiom-compiler/testing';
import { evaluate, toEvaluationEnv, toEvaluationInput } from '@azx-pbc/axiom-runtime';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const metaschemaDir = path.join(repoRoot, 'spec/metaschema');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJson(file: string): Promise<unknown> {
  const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
  return parsed;
}

/** Compiles a metaschema into the validator the compiler also uses. */
async function validatorFor(metaschemaFile: string): Promise<Validator> {
  // The metaschema file is data read at a boundary; the cast is where its
  // unknown shape becomes the validator's schema type.
  const schema = (await readJson(path.join(metaschemaDir, metaschemaFile))) as Schema;
  return new Validator(schema, '2020-12', false);
}

function describeErrors(
  errors: readonly { instanceLocation: string; keyword: string; error: string }[],
): string {
  return errors
    .map((error) => `${error.instanceLocation} ${error.keyword}: ${error.error}`)
    .join(' | ');
}

/** Navigates parsed JSON, failing loudly when the fixture no longer has the shape a test injects into. */
function valueAt(root: unknown, segments: readonly (string | number)[]): unknown {
  let cursor: unknown = root;
  for (const segment of segments) {
    if (typeof segment === 'number') {
      const list: readonly unknown[] = Array.isArray(cursor) ? cursor : [];
      cursor = list[segment];
    } else {
      cursor = isRecord(cursor) ? cursor[segment] : undefined;
    }
  }
  return cursor;
}

function nodeAt(root: unknown, segments: readonly (string | number)[]): Record<string, unknown> {
  const node = valueAt(root, segments);
  if (!isRecord(node)) {
    throw new Error(`fixture path [${segments.join(', ')}] does not resolve to an object`);
  }
  return node;
}

function arrayAt(root: unknown, segments: readonly (string | number)[]): readonly unknown[] {
  const value = valueAt(root, segments);
  if (!Array.isArray(value)) {
    throw new Error(`fixture path [${segments.join(', ')}] does not resolve to a list`);
  }
  return value;
}

/**
 * Every member that names a message, from the compiler's own slot table: a second hand-written list
 * here would drift the moment a slot is added, which is the drift the table exists to prevent.
 */
const MESSAGE_KEY_FIELDS: ReadonlySet<string> = new Set(
  MESSAGE_SLOTS.map((slot) => slot.path.split('.').at(-1) ?? ''),
);

/**
 * Every message key a document uses, ignoring one top-level member whose keys resolve elsewhere. Used
 * to hold the fixture pair to `[MODEL-6.1.4]`: a dangling key is a compile error in the real compiler,
 * so demonstration data must not teach otherwise.
 */
function messageKeysUsedBy(root: unknown, ignoreTopLevel?: string): ReadonlySet<string> {
  const keys = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const element of value) walk(element);
      return;
    }
    if (!isRecord(value)) return;
    for (const [name, child] of Object.entries(value)) {
      if (MESSAGE_KEY_FIELDS.has(name) && typeof child === 'string') keys.add(child);
      else walk(child);
    }
  };
  for (const [name, child] of Object.entries(isRecord(root) ? root : {})) {
    if (name === ignoreTopLevel) continue;
    if (MESSAGE_KEY_FIELDS.has(name) && typeof child === 'string') keys.add(child);
    else walk(child);
  }
  return keys;
}

interface Fixture {
  readonly name: string;
  readonly fixture: string;
  readonly metaschema: string;
  readonly requiredKey: string;
  readonly injectionPoints: readonly (readonly (string | number)[])[];
}

const fixtures: readonly Fixture[] = [
  {
    name: 'authored schema',
    fixture: 'schema.rich.json',
    metaschema: 'schema.v1.json',
    requiredKey: 'schemaId',
    injectionPoints: [
      [],
      ['context', 'roots', 0],
      ['fields', 0],
      ['fields', 0, 'annotations'],
      ['fields', 13, 'rowKey'],
      ['fields', 2, 'options', 0],
      ['fields', 14, 'fields', 0],
      ['layout', 0],
      ['rules', 0],
      ['rules', 0, 'testCases', 0],
      ['rules', 6, 'gate', 'items', 0],
      ['messages', 'validate.amount.non_negative'],
      ['messages', 'gate.closeout.blocked', 'en', 'nodes', 1, 'cases', 'other', 0],
      ['messages', 'screen.reason.stale_data', 'en', 'nodes', 1, 'cases', 'REVIEWER', 0],
      ['datasets', 0],
    ],
  },
  {
    name: 'compiled schema',
    fixture: 'schema.compiled.json',
    metaschema: 'schema.v1.json',
    requiredKey: 'exprVersion',
    injectionPoints: [
      [],
      ['context', 'roots', 0],
      ['fields', 2, 'rowKey'],
      ['rules', 0, 'expr'],
      ['rules', 1, 'expr', 'args', 0],
      ['rules', 2, 'expr', 'args', 2, 'args', 0],
    ],
  },
  {
    name: 'two-question ranking schema',
    fixture: 'schema.ranking.json',
    metaschema: 'schema.v1.json',
    requiredKey: 'schemaId',
    injectionPoints: [[], ['fields', 0], ['fields', 0, 'rowKey'], ['fields', 1, 'optionSource']],
  },
  {
    name: 'data-bound decision table dataset',
    fixture: 'dataset.decision.json',
    metaschema: 'dataset.v1.json',
    requiredKey: 'tableVersion',
    injectionPoints: [[], ['columns', 0], ['rows', 0]],
  },
  {
    name: 'composite-key lookup dataset',
    fixture: 'dataset.lookup.json',
    metaschema: 'dataset.v1.json',
    requiredKey: 'hitPolicy',
    injectionPoints: [[], ['columns', 0], ['rows', 1]],
  },
  {
    name: 'behavior-bound set dataset',
    fixture: 'dataset.set.json',
    metaschema: 'dataset.v1.json',
    requiredKey: 'binding',
    injectionPoints: [[]],
  },
  {
    name: 'evaluation report',
    fixture: 'report.rich.json',
    metaschema: 'report.v1.json',
    requiredKey: 'reportHash',
    injectionPoints: [
      [],
      ['access', 0],
      ['rules', 0],
      ['rules', 0, 'params'],
      ['gates', 'r_closeout_gate', 'items', 0],
      ['gates', 'r_closeout_gate', 'overrides', 0],
      ['screens', 'r_screen_eligibility', 'reasons', 0],
      ['diagnostics', 0],
      ['lookups', 0],
    ],
  },
];

describe('metaschemas', () => {
  it('keeps every vocabulary shared by two documents structurally identical', async () => {
    // `schema`, `report` and `dataset` each publish the same small vocabulary (identifiers,
    // money, references, wire values). The defs are duplicated in the committed documents,
    // so this is the drift gate: a semantic change to one copy without the others fails.
    // Descriptions are document prose (the report and dataset explain the same shape in
    // their own terms), so only the validation structure is compared.
    const withoutDescriptions = (value: unknown): string =>
      JSON.stringify(value, (key, inner: unknown) => (key === 'description' ? undefined : inner));
    const defs = new Map<string, Map<string, unknown>>();
    for (const file of ['schema.v1.json', 'report.v1.json', 'dataset.v1.json']) {
      const document = await readJson(path.join(metaschemaDir, file));
      const declared = isRecord(document) && isRecord(document['$defs']) ? document['$defs'] : {};
      for (const [name, definition] of Object.entries(declared)) {
        const holders = defs.get(name) ?? new Map<string, unknown>();
        holders.set(file, definition);
        defs.set(name, holders);
      }
    }
    const drifted: string[] = [];
    let shared = 0;
    for (const [name, holders] of defs) {
      if (holders.size < 2) continue;
      shared += 1;
      const first = [...holders][0];
      if (first === undefined) continue;
      const [firstFile, firstDefinition] = first;
      for (const [file, definition] of holders) {
        if (withoutDescriptions(definition) !== withoutDescriptions(firstDefinition)) {
          drifted.push(`${name}: ${firstFile} and ${file} disagree`);
        }
      }
    }
    // A future refactor that renamed every def would otherwise make the loop vacuous.
    expect(shared).toBeGreaterThan(10);
    expect(drifted).toEqual([]);
  });

  it('declares Draft 2020-12 and closes every document root', async () => {
    for (const file of ['schema.v1.json', 'dataset.v1.json', 'report.v1.json']) {
      const schema = await readJson(path.join(metaschemaDir, file));
      expect(isRecord(schema), file).toBe(true);
      if (!isRecord(schema)) continue;
      expect(schema['$schema'], file).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(schema['unevaluatedProperties'], file).toBe(false);
      expect(typeof schema['$id'], file).toBe('string');
    }
  });

  it('rejects a JSON float nested in an embedded test vector', async () => {
    const validator = await validatorFor('schema.v1.json');
    const document = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));
    nodeAt(document, ['rules', 2, 'testCases', 0, 'values'])['f_address'] = {
      f_street: 'Main',
      f_depth: 1.5,
    };
    expect(validator.validate(document).valid).toBe(false);
  });

  it('accepts an integer natural rowKey and refuses a non-integer one', async () => {
    const validator = await validatorFor('schema.v1.json');
    const document = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));

    // [IDENT-4.1.3]: an integer natural key keeps its canonical integer form on the wire,
    // in every reference shape that carries one — a `fieldRef` and a `coveredTarget`.
    const reference = nodeAt(document, ['rules', 3, 'testCases', 0, 'redacted', 0]);
    reference['rowKey'] = 7;
    const target = nodeAt(document, [
      'rules',
      2,
      'testCases',
      0,
      'values',
      'f_signature',
      'coveredTargets',
      0,
    ]);
    target['rowKey'] = 7;
    expect(validator.validate(document).valid).toBe(true);

    // A string key and an integer key of the same digits are two keys, so `"7"` is a valid
    // string row key while `7` is a valid integer one — neither is the other's spelling.
    reference['rowKey'] = '7';
    expect(validator.validate(document).valid).toBe(true);
    for (const invalid of [7.5, true, null, '']) {
      reference['rowKey'] = invalid;
      expect(validator.validate(document).valid, String(invalid)).toBe(false);
    }
    reference['rowKey'] = 7;
    target['rowKey'] = 1.5;
    expect(validator.validate(document).valid).toBe(false);
  });

  it('admits an omitted or single-case `testCases` list and refuses an empty one', async () => {
    const validator = await validatorFor('schema.v1.json');
    const document = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));
    const rule = nodeAt(document, ['rules', 2]);
    const cases = arrayAt(document, ['rules', 2, 'testCases']);
    expect(cases.length).toBeGreaterThan(1);

    // Publishing needs a case on each branch a rule can reach, but the metaschema is not where
    // that rule is decided: an embedded list states at least one case, and a rule MAY omit the
    // member entirely and be covered by an external scenario suite.
    expect(validator.validate(document).valid).toBe(true);
    rule['testCases'] = cases.slice(0, 1);
    expect(validator.validate(document).valid).toBe(true);
    delete rule['testCases'];
    expect(validator.validate(document).valid).toBe(true);

    // An empty list states no case at all, so it is refused at the member that carries it.
    rule['testCases'] = [];
    const errors = validator.validate(document).errors;
    expect(
      errors.some(
        (error) => error.instanceLocation.endsWith('/testCases') && error.keyword === 'minItems',
      ),
    ).toBe(true);
  });

  it('requires every declared column to carry a role', async () => {
    const validator = await validatorFor('dataset.v1.json');
    const document = await readJson(path.join(metaschemaDir, 'fixtures', 'dataset.decision.json'));
    delete nodeAt(document, ['columns', 0])['role'];
    expect(validator.validate(document).valid).toBe(false);
  });

  it('requires an output record on every PASS row', async () => {
    const validator = await validatorFor('dataset.v1.json');
    const document = await readJson(path.join(metaschemaDir, 'fixtures', 'dataset.decision.json'));
    const row = nodeAt(document, ['rows', 0]);
    expect(row['outcome']).toBe('PASS');
    delete row['output'];
    expect(validator.validate(document).valid).toBe(false);
  });

  it('resolves every message key the fixtures use, and declares none they never use', async () => {
    const richDocument = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));
    const compiledDocument = await readJson(
      path.join(metaschemaDir, 'fixtures', 'schema.compiled.json'),
    );
    const report = await readJson(path.join(metaschemaDir, 'fixtures', 'report.rich.json'));
    const richDeclared = new Set(Object.keys(nodeAt(richDocument, ['messages'])));
    const richUsed = messageKeysUsedBy(richDocument);
    // A report's diagnostic keys resolve against the runtime diagnostic catalogue, not a schema.
    const reportKeys = messageKeysUsedBy(report, 'diagnostics');

    // MODEL-6.1.4 is per document: every key a schema document uses resolves against its own
    // catalogue, in authored and compiled form alike.
    expect([...richUsed].filter((key) => !richDeclared.has(key)).sort()).toEqual([]);
    expect([...reportKeys].filter((key) => !richDeclared.has(key)).sort()).toEqual([]);
    expect(
      [...richDeclared].filter((key) => !richUsed.has(key) && !reportKeys.has(key)).sort(),
    ).toEqual([]);

    const compiledDeclared = new Set(Object.keys(nodeAt(compiledDocument, ['messages'])));
    const compiledUsed = messageKeysUsedBy(compiledDocument);
    expect([...compiledUsed].filter((key) => !compiledDeclared.has(key)).sort()).toEqual([]);
    expect([...compiledDeclared].filter((key) => !compiledUsed.has(key)).sort()).toEqual([]);
  });

  it('resolves every reference the report fixture makes to the schema fixture', async () => {
    const document = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));
    const report = await readJson(path.join(metaschemaDir, 'fixtures', 'report.rich.json'));
    const idOf = (value: unknown, field: string): unknown => nodeAt(value, [])[field];

    const declaredRules = arrayAt(document, ['rules']).map((rule) => idOf(rule, 'ruleId'));
    const declaredItems = arrayAt(document, ['rules']).flatMap((rule) => {
      const gate = isRecord(rule) ? rule['gate'] : undefined;
      if (!isRecord(gate)) return [];
      return arrayAt(gate, ['items']).map((item) => idOf(item, 'itemId'));
    });
    const declaredTables = arrayAt(document, ['datasets']).map((table) => idOf(table, 'tableId'));

    const referenced: unknown[] = arrayAt(report, ['rules']).map((rule) => idOf(rule, 'ruleId'));
    const gates = nodeAt(report, ['gates']);
    for (const [gateId, gate] of Object.entries(gates)) {
      referenced.push(gateId);
      for (const item of arrayAt(gate, ['items'])) {
        referenced.push(idOf(item, 'itemId'), idOf(item, 'ruleId'));
      }
    }
    for (const screenId of Object.keys(nodeAt(report, ['screens']))) {
      referenced.push(screenId);
    }
    for (const lookup of arrayAt(report, ['lookups'])) {
      referenced.push(idOf(lookup, 'tableId'));
    }

    expect(declaredRules.length).toBeGreaterThan(0);
    expect(declaredItems.length).toBeGreaterThan(0);
    const known = new Set([...declaredRules, ...declaredItems, ...declaredTables]);
    expect(referenced.filter((id) => id !== undefined && !known.has(id))).toEqual([]);
  });

  it('keeps every dataset fixture consistent with its declared key and output columns', async () => {
    for (const fixture of ['dataset.decision.json', 'dataset.lookup.json']) {
      const document = await readJson(path.join(metaschemaDir, 'fixtures', fixture));
      const columns = arrayAt(document, ['columns']);
      const columnId = (column: unknown): string => {
        const id = isRecord(column) ? column['columnId'] : undefined;
        if (typeof id !== 'string') throw new Error(`${fixture}: column without a columnId`);
        return id;
      };
      const keyColumnCount = columns.filter(
        (column) => isRecord(column) && column['role'] === 'key',
      ).length;
      const outputColumnIds = columns
        .filter((column) => isRecord(column) && column['role'] === 'output')
        .map(columnId)
        .sort();
      expect(keyColumnCount, fixture).toBeGreaterThan(0);
      expect(outputColumnIds.length, fixture).toBeGreaterThan(0);

      for (const row of arrayAt(document, ['rows'])) {
        expect(arrayAt(row, ['key']), fixture).toHaveLength(keyColumnCount);
        expect(Object.keys(nodeAt(row, ['output'])).sort(), fixture).toEqual(outputColumnIds);
      }
    }
  });

  it('keeps a COLLECT provenance record on one queried key', async () => {
    const report = await readJson(path.join(metaschemaDir, 'fixtures', 'report.rich.json'));
    const tables = new Map<string, unknown>();
    for (const fixture of ['dataset.decision.json', 'dataset.lookup.json', 'dataset.set.json']) {
      const document = await readJson(path.join(metaschemaDir, 'fixtures', fixture));
      const tableId = isRecord(document) ? document['tableId'] : undefined;
      if (typeof tableId === 'string') tables.set(tableId, document);
    }

    let collectEntries = 0;
    let staleEntries = 0;
    const split: string[] = [];
    for (const lookup of arrayAt(report, ['lookups'])) {
      const entry = nodeAt(lookup, []);
      // A resolution that could not reach a table states the reason and nothing else; a
      // table with no resolved document has no version, digest, key or row to record
      // (`[DATA-4.1.4]`).
      if (entry['tableVersion'] === undefined) {
        const tableId = String(entry['tableId']);
        if (typeof entry['reason'] !== 'string') split.push(`${tableId}: stale without a reason`);
        else staleEntries += 1;
        continue;
      }
      const matched = entry['matchedRowId'];
      const tableId = String(entry['tableId']);
      const document = tables.get(tableId);
      if (document === undefined) throw new Error(`no dataset fixture declares ${tableId}`);
      const key = entry['key'];
      if (!Array.isArray(key)) {
        split.push(`${tableId}: provenance carries no query key`);
        continue;
      }
      // The hit policy fixes the shape of `matchedRowId`, and the recorded key is the key
      // the matched rows actually carry (`[DATA-4.1.1]`–`[DATA-4.1.3]`).
      const policy = isRecord(document) ? document['hitPolicy'] : undefined;
      if (matched === null) {
        if (entry['hit'] !== false) split.push(`${tableId}: a miss recorded a hit`);
      } else if (policy === 'COLLECT') {
        if (!Array.isArray(matched))
          split.push(`${tableId}: COLLECT did not record ordered row ids`);
        else collectEntries += 1;
      } else if (typeof matched !== 'string') {
        split.push(`${tableId}: ${String(policy)} recorded more than one row id`);
      }
      if (entry['hit'] !== (matched !== null)) {
        split.push(`${tableId}: hit disagrees with matchedRowId`);
      }
      if (!Array.isArray(matched)) continue;
      const rows = arrayAt(document, ['rows']);
      for (const rowId of matched) {
        const row = rows.find((candidate) => isRecord(candidate) && candidate['rowId'] === rowId);
        if (row === undefined) throw new Error(`${tableId} has no row ${String(rowId)}`);
        if (JSON.stringify(valueAt(row, ['key'])) !== JSON.stringify(key)) {
          split.push(`${tableId}: row ${String(rowId)} does not carry the recorded key`);
        }
      }
    }
    expect(collectEntries).toBeGreaterThan(0);
    expect(staleEntries).toBeGreaterThan(0);
    expect(split).toEqual([]);
  });

  it('resolves every local $ref to a declared definition', async () => {
    for (const file of ['schema.v1.json', 'dataset.v1.json', 'report.v1.json']) {
      const schema = await readJson(path.join(metaschemaDir, file));
      const defs = isRecord(schema) && isRecord(schema['$defs']) ? schema['$defs'] : {};
      const unresolved = collectRefs(schema).filter((ref) => {
        const match = /^#\/\$defs\/([A-Za-z0-9_]+)$/.exec(ref);
        const name = match?.[1];
        return name === undefined || !(name in defs);
      });
      expect(unresolved, file).toEqual([]);
    }
  });
});

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

interface MessageNodeSite {
  readonly path: readonly (string | number)[];
  readonly kind: string;
}

/** Every message AST node in a fixture, addressed by the path that reaches it. */
function messageNodeSites(document: unknown): readonly MessageNodeSite[] {
  const kinds = new Set(['content', 'argument', 'select', 'plural', 'pound']);
  const sites: MessageNodeSite[] = [];
  const visit = (node: unknown, at: readonly (string | number)[]): void => {
    if (Array.isArray(node)) {
      node.forEach((child, index) => visit(child, [...at, index]));
      return;
    }
    if (!isRecord(node)) return;
    const kind = node['kind'];
    if (typeof kind === 'string' && kinds.has(kind)) sites.push({ path: at, kind });
    for (const [key, child] of Object.entries(node)) visit(child, [...at, key]);
  };
  visit(document, []);
  return sites;
}

/** Payload-free node kinds have nothing to put in `cases`; select and plural own it. */
const payloadFreeKinds = new Set(['content', 'argument', 'pound']);

describe('wire contract closure', () => {
  it('permits `cases` only on the node kinds that define it', async () => {
    const validator = await validatorFor('schema.v1.json');
    const document = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));
    const sites = messageNodeSites(document);
    const cases = { other: [{ kind: 'content', value: 'x' }] };

    // A fixture that stopped reaching a node kind would make this test prove less.
    expect([...new Set(sites.map((site) => site.kind))].sort()).toEqual([
      'argument',
      'content',
      'plural',
      'pound',
      'select',
    ]);

    const overClosed: string[] = [];
    const open: string[] = [];
    for (const site of sites) {
      const mutated = cloneJson(document);
      let cursor: unknown = mutated;
      for (const segment of site.path) {
        cursor =
          typeof segment === 'number'
            ? (cursor as readonly unknown[])[segment]
            : isRecord(cursor)
              ? cursor[segment]
              : undefined;
      }
      if (!isRecord(cursor)) throw new Error(`${site.kind} at [${site.path.join(', ')}] is gone`);
      cursor['cases'] = cases;
      const valid = validator.validate(mutated).valid;
      if (payloadFreeKinds.has(site.kind) && valid)
        open.push(`${site.kind} [${site.path.join(', ')}]`);
      if (!payloadFreeKinds.has(site.kind) && !valid) {
        overClosed.push(`${site.kind} [${site.path.join(', ')}]`);
      }
    }
    expect(open).toEqual([]);
    expect(overClosed).toEqual([]);
  });

  it('represents the identifier and path alphabet the expression grammar accepts', async () => {
    const validator = await validatorFor('schema.v1.json');
    const document = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.compiled.json'));
    const comprehension = nodeAt(document, ['rules', 1, 'expr', 'args', 0]);
    // EXPR-2.1.2 accepts a leading upper-case letter or underscore and is case-sensitive.
    comprehension['binder'] = { name: 'Line' };
    nodeAt(comprehension, ['valueExpr'])['path'] = 'Line.f_measure_points';
    // EXPR-3.1.5 keeps the sigil so an implicit binder cannot collide with a context root.
    nodeAt(comprehension, ['predicate', 'args', 0])['path'] = '$it.f_measure_code';
    const accepted = validator.validate(document);
    expect(accepted.valid, describeErrors(accepted.errors)).toBe(true);

    // The widened pattern still closes: a path the grammar cannot produce is rejected.
    const broken = cloneJson(document);
    nodeAt(broken, ['rules', 1, 'expr', 'args', 0, 'valueExpr'])['path'] = 'Line..f_measure_points';
    expect(validator.validate(broken).valid).toBe(false);
  });

  it('admits an authored expression written inside the language cost budget', async () => {
    const validator = await validatorFor('schema.v1.json');
    const document = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));
    // EXPR-3.1.4 budgets tokens and nesting, not characters: this expression is ~900 tokens and
    // two levels deep, so it is legal while being well past the character count of a small rule.
    const source = Array.from({ length: 300 }, () => 'present(f_reading)').join(' and ');
    expect(source.length).toBeGreaterThan(4000);
    expect(source.split(/[^A-Za-z0-9_]+/).filter(Boolean).length).toBeLessThan(4000);
    nodeAt(document, ['rules', 0])['expr'] = source;
    const result = validator.validate(document);
    expect(result.valid, describeErrors(result.errors)).toBe(true);
  });

  it('rejects an integer outside the canonical range in every wire position it can carry', async () => {
    const unsafe = 2 ** 53; // one past ±(2^53 - 1), which canonical JSON admits
    const safe = 2 ** 53 - 1;
    const schemaValidator = await validatorFor('schema.v1.json');
    const datasetValidator = await validatorFor('dataset.v1.json');
    const reportValidator = await validatorFor('report.v1.json');
    const schemaDocument = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));
    const datasetDocument = await readJson(
      path.join(metaschemaDir, 'fixtures', 'dataset.decision.json'),
    );
    const reportDocument = await readJson(path.join(metaschemaDir, 'fixtures', 'report.rich.json'));

    const positions: readonly [
      Validator,
      string,
      unknown,
      readonly (string | number)[],
      string | number,
    ][] = [
      [
        schemaValidator,
        'schema',
        schemaDocument,
        ['rules', 2, 'testCases', 0, 'values'],
        'f_count',
      ],
      [schemaValidator, 'schema', schemaDocument, [], 'schemaVersion'],
      [datasetValidator, 'dataset', datasetDocument, ['rows', 0, 'key'], 0],
      [datasetValidator, 'dataset', datasetDocument, [], 'tableVersion'],
      [reportValidator, 'report', reportDocument, ['rules', 1], 'value'],
      [reportValidator, 'report', reportDocument, [], 'accessVersion'],
      [
        schemaValidator,
        'schema',
        schemaDocument,
        ['rules', 3, 'testCases', 0, 'values', 'f_photo'],
        'byteSize',
      ],
    ];

    const accepted: string[] = [];
    for (const [validator, name, source, pathTo, key] of positions) {
      const document: unknown = cloneJson(source);
      let cursor: unknown = document;
      for (const segment of pathTo) {
        cursor =
          typeof segment === 'number'
            ? (cursor as readonly unknown[])[segment]
            : isRecord(cursor)
              ? cursor[segment]
              : undefined;
      }
      if (!isRecord(cursor) && !Array.isArray(cursor)) {
        throw new Error(`${name} position [${pathTo.join(', ')}] is not a container`);
      }
      (cursor as Record<string | number, unknown>)[key] = unsafe;
      if (validator.validate(document).valid)
        accepted.push(`${name} ${[...pathTo, key].join('.')}`);
    }
    expect(accepted).toEqual([]);

    const boundary = cloneJson(schemaDocument);
    nodeAt(boundary, ['rules', 2, 'testCases', 0, 'values'])['f_count'] = safe;
    expect(schemaValidator.validate(boundary).valid).toBe(true);

    const photoBoundary = cloneJson(schemaDocument);
    nodeAt(photoBoundary, ['rules', 3, 'testCases', 0, 'values', 'f_photo'])['byteSize'] = safe;
    expect(schemaValidator.validate(photoBoundary).valid).toBe(true);
  });

  it('lets a test vector supply a nested context root', async () => {
    const validator = await validatorFor('schema.v1.json');
    const document = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));
    const declared = arrayAt(nodeAt(document, ['context']), ['roots']).map((root) =>
      isRecord(root) ? String(root['path']).replace(/^context\./, '') : '',
    );
    // RULES-3.1.1 keys a vector's context by the declared root with `context.` dropped, and
    // CTX-2.1.1 declares a nested member by its own full dotted path.
    expect(declared).toContain('subject.region');
    nodeAt(document, ['rules', 2, 'testCases', 0])['context'] = { 'subject.region': 'METRO' };
    const result = validator.validate(document);
    expect(result.valid, describeErrors(result.errors)).toBe(true);
  });

  it('bounds every integer in the wire contracts to the canonical range', async () => {
    // Canonical JSON admits integers only within ±(2^53 - 1), so an integer the metaschema lets
    // through unbounded is a document that validates and then cannot be hashed.
    const canonicalIntegerMax = 2 ** 53 - 1;
    const unbounded: string[] = [];
    for (const file of ['schema.v1.json', 'dataset.v1.json', 'report.v1.json']) {
      const schema = await readJson(path.join(metaschemaDir, file));
      const visit = (node: unknown, at: readonly (string | number)[]): void => {
        if (Array.isArray(node)) {
          node.forEach((child, index) => visit(child, [...at, index]));
          return;
        }
        if (!isRecord(node)) return;
        if (node['type'] === 'integer') {
          const maximum = node['maximum'];
          if (typeof maximum !== 'number' || maximum > canonicalIntegerMax) {
            unbounded.push(`${file} ${at.join('.')}`);
          }
        }
        for (const [key, child] of Object.entries(node)) visit(child, [...at, key]);
      };
      visit(schema, []);
    }
    expect(unbounded).toEqual([]);
  });
});

/** Records held in an array under `key`, skipping entries that are not objects. */
function recordsUnder(document: unknown, key: string): readonly Record<string, unknown>[] {
  if (!isRecord(document)) return [];
  const list = document[key];
  if (!Array.isArray(list)) return [];
  return list.filter(isRecord);
}

/** `[RULES-1.1.5]`: a rule that declares no severity is `block`, and the report must say so. */
const defaultSeverity = 'block';

describe('report contract', () => {
  it('keys gates and screens and carries no singular alias or version field', async () => {
    const schema = await readJson(path.join(metaschemaDir, 'report.v1.json'));
    const properties =
      isRecord(schema) && isRecord(schema['properties']) ? schema['properties'] : {};
    expect(Object.keys(properties).sort()).toEqual(
      [
        'access',
        'accessVersion',
        'behaviorHash',
        'composition',
        'diagnostics',
        'exprVersion',
        'gates',
        'lookups',
        'primaryGateId',
        'primaryScreenId',
        'reportHash',
        'rules',
        'schemaId',
        'schemaVersion',
        'screens',
        'status',
      ].sort(),
    );
    expect(Object.hasOwn(properties, 'reportVersion')).toBe(false);
    expect(Object.hasOwn(properties, 'gate')).toBe(false);
    expect(Object.hasOwn(properties, 'screen')).toBe(false);

    // A report's access answer is per declaration; a row key would restate part of an answer
    // the container entry already gives.
    const defs = isRecord(schema) && isRecord(schema['$defs']) ? schema['$defs'] : {};
    const accessEntry = isRecord(defs['accessEntry']) ? defs['accessEntry'] : {};
    const accessProperties = isRecord(accessEntry['properties']) ? accessEntry['properties'] : {};
    expect(Object.hasOwn(accessProperties, 'rowKey')).toBe(false);
  });

  it('states a rule result’s row, never the target member that resolves it', async () => {
    // `RULES-1.1.10`: a consumer resolves a row result's target from the artifact declaration as
    // `(rule.targetFieldId ?? rule.fieldId, result.rowKey)`. The target member is declaration
    // data the caller already holds, so a result states its row and nothing else, and the
    // shipped `RuleResult` says the same. The closed rule-result shape is what makes a second
    // spelling unrepresentable rather than merely unused.
    //
    // `rowKey` is the item rule's fact, so the pin is taken on the fixture's item-scoped result:
    // the shape closes the member set, and a `field`-scope result carrying a row would state a
    // row its declaration never addresses.
    const schema = await readJson(path.join(metaschemaDir, 'report.v1.json'));
    const defs = isRecord(schema) && isRecord(schema['$defs']) ? schema['$defs'] : {};
    const ruleResult = isRecord(defs['ruleResult']) ? defs['ruleResult'] : {};
    const properties = isRecord(ruleResult['properties']) ? ruleResult['properties'] : {};
    expect(Object.hasOwn(properties, 'rowKey')).toBe(true);
    expect(Object.hasOwn(properties, 'targetFieldId')).toBe(false);

    const validator = await validatorFor('report.v1.json');
    const report = await readJson(path.join(metaschemaDir, 'fixtures', 'report.rich.json'));
    const rowResult = recordsUnder(report, 'rules').find((entry) => entry['scope'] === 'item');
    if (rowResult === undefined) throw new Error('the report fixture declares no item result');
    rowResult['rowKey'] = 'r_1';
    expect(
      validator.validate(report).valid,
      describeErrors(validator.validate(report).errors),
    ).toBe(true);
    rowResult['targetFieldId'] = 'f_amount';
    expect(validator.validate(report).valid).toBe(false);
  });

  it('states an inactive gate as `active: false` with no item verdicts', async () => {
    const validator = await validatorFor('report.v1.json');
    const report = await readJson(path.join(metaschemaDir, 'fixtures', 'report.rich.json'));
    const gates = nodeAt(report, ['gates']);
    const entry = gates['r_closeout_gate'];
    expect(isRecord(entry)).toBe(true);
    expect(validator.validate(report).valid).toBe(true);

    // A gate whose condition decided false decided no item, so it states the fact and no
    // verdict. The two states are exclusive: an entry cannot claim both and cannot omit both.
    gates['r_closeout_gate'] = { ...nodeAt(report, ['gates', 'r_closeout_gate']), active: false };
    delete nodeAt(report, ['gates', 'r_closeout_gate'])['items'];
    expect(validator.validate(report).valid).toBe(true);
    nodeAt(report, ['gates', 'r_closeout_gate'])['items'] = [];
    expect(validator.validate(report).valid).toBe(false);
    delete nodeAt(report, ['gates', 'r_closeout_gate'])['items'];
    nodeAt(report, ['gates', 'r_closeout_gate'])['active'] = true;
    expect(validator.validate(report).valid).toBe(false);
    delete nodeAt(report, ['gates', 'r_closeout_gate'])['active'];
    expect(validator.validate(report).valid).toBe(false);
  });

  it('reports one documented severity for a rule that declares none', async () => {
    const schemaDocument = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));
    const reportDocument = await readJson(path.join(metaschemaDir, 'fixtures', 'report.rich.json'));
    const declared = new Map<string, unknown>();
    for (const rule of recordsUnder(schemaDocument, 'rules')) {
      const ruleId = rule['ruleId'];
      if (typeof ruleId === 'string') declared.set(ruleId, rule['severity']);
    }

    let exercised = 0;
    const undeclaredDefault: string[] = [];
    for (const result of recordsUnder(reportDocument, 'rules')) {
      const ruleId = result['ruleId'];
      if (typeof ruleId !== 'string' || declared.get(ruleId) !== undefined) continue;
      exercised += 1;
      if (result['severity'] !== defaultSeverity) {
        undeclaredDefault.push(`${ruleId}: ${String(result['severity'])}`);
      }
    }

    // A fixture that stopped covering a severity-less rule would make this test prove nothing.
    expect(exercised).toBeGreaterThan(0);
    expect(undeclaredDefault).toEqual([]);
  });
});

/** Every `$ref` string reachable in a parsed metaschema. */
function collectRefs(value: unknown): readonly string[] {
  if (Array.isArray(value)) return value.flatMap(collectRefs);
  if (!isRecord(value)) return [];
  const refs: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    if (key === '$ref' && typeof child === 'string') refs.push(child);
    else refs.push(...collectRefs(child));
  }
  return refs;
}

describe.each(fixtures)('$name', (fixture) => {
  it('validates against its closed metaschema', async () => {
    const validator = await validatorFor(fixture.metaschema);
    const document = await readJson(path.join(metaschemaDir, 'fixtures', fixture.fixture));
    const result = validator.validate(document);
    expect(result.valid, describeErrors(result.errors)).toBe(true);
  });

  it('rejects a document missing a required keyword', async () => {
    const validator = await validatorFor(fixture.metaschema);
    const document = await readJson(path.join(metaschemaDir, 'fixtures', fixture.fixture));
    delete nodeAt(document, [])[fixture.requiredKey];
    const result = validator.validate(document);
    expect(result.valid).toBe(false);
  });

  it.each(fixture.injectionPoints)(
    'fails closed on an unknown keyword injected at [%s]',
    async (...segments) => {
      const validator = await validatorFor(fixture.metaschema);
      const document = await readJson(path.join(metaschemaDir, 'fixtures', fixture.fixture));
      nodeAt(document, segments)['__unknown_keyword'] = true;
      const result = validator.validate(document);
      expect(result.valid).toBe(false);
    },
  );
});

describe('metaschema vocabulary the compiler reads', () => {
  it('reads every layout member the metaschema admits', async () => {
    // The compiler narrows a layout node to `LayoutNode` by reading named members. A member the
    // metaschema adds without a reader here would be silently dropped from every artifact, so
    // this is the gate on the pair: one member list, both sides.
    const schema = (await readJson(path.join(metaschemaDir, 'schema.v1.json'))) as {
      $defs: { layoutNode: { properties: Record<string, unknown> } };
    };
    expect([...LAYOUT_MEMBERS].sort()).toEqual(
      Object.keys(schema.$defs.layoutNode.properties).sort(),
    );
  });

  it('reads every layout kind and callout tone the metaschema enumerates', async () => {
    // A kind or tone added to the grammar without the metaschema (or the reverse) would let one
    // authority admit a node the other cannot describe; the member gate alone cannot see it.
    const schema = (await readJson(path.join(metaschemaDir, 'schema.v1.json'))) as {
      $defs: {
        layoutNode: {
          properties: {
            kind: { enum: readonly string[] };
            tone: { enum: readonly string[] };
          };
        };
      };
    };
    expect([...LAYOUT_KINDS].sort()).toEqual(
      [...schema.$defs.layoutNode.properties.kind.enum].sort(),
    );
    expect([...LAYOUT_TONES].sort()).toEqual(
      [...schema.$defs.layoutNode.properties.tone.enum].sort(),
    );
  });

  it('states one locale grammar for the metaschema and the compiler', async () => {
    // Two hand-written grammars is how `es-419` gets refused in one place and accepted in
    // another; the pattern text is the single source and this is the gate on it.
    const schema = (await readJson(path.join(metaschemaDir, 'schema.v1.json'))) as {
      $defs: { localeCode: { pattern: string } };
    };
    expect(schema.$defs.localeCode.pattern).toBe(LOCALE_TAG_PATTERN);
  });
});

/** A minimal authored document: one field, nothing that the semantic walkers refuse. */
function minimalDocument(): Record<string, unknown> {
  return {
    schemaId: 'probe',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [{ fieldId: 'f_one', primitive: 'string', control: 'text' }],
  };
}

/** A document whose only message is a compiled AST carrying these nodes. */
function messageDocument(nodes: readonly unknown[]): Record<string, unknown> {
  return {
    ...minimalDocument(),
    messages: { m_ok: { en: { source: 'probe', nodes } } },
  };
}

/** A document with one validate rule whose expression slot holds a compiled node. */
function compiledExprDocument(expr: unknown): Record<string, unknown> {
  return {
    ...minimalDocument(),
    messages: { m_ok: { en: 'ok' } },
    rules: [
      {
        ruleId: 'r_one',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_one',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm_ok',
        expr,
        testCases: [
          { caseId: 'c_one', values: {}, expected: 'PASS' },
          { caseId: 'c_two', values: {}, expected: 'PASS' },
        ],
      },
    ],
  };
}

describe('metaschema property names', () => {
  it('refuses a catalogue key outside the message-key grammar', async () => {
    const validator = await validatorFor('schema.v1.json');
    const accepted = { ...minimalDocument(), messages: { m_ok: { en: 'ok' } } };
    expect(validator.validate(accepted).valid).toBe(true);

    const refused = cloneJson(accepted);
    nodeAt(refused, ['messages'])['BAD KEY'] = { en: 'ok' };
    expect(validator.validate(refused).valid).toBe(false);
  });

  it('refuses a locale key outside the locale grammar', async () => {
    const validator = await validatorFor('schema.v1.json');
    const document = { ...minimalDocument(), messages: { m_ok: { EN_us: 'ok' } } };
    expect(validator.validate(document).valid).toBe(false);
  });

  it('refuses a plural case key that is not a CLDR category or exact match', async () => {
    const validator = await validatorFor('schema.v1.json');
    const accepted = messageDocument([
      { kind: 'plural', name: 'N', offset: 0, cases: { one: [], other: [] } },
    ]);
    expect(validator.validate(accepted).valid).toBe(true);

    const refused = cloneJson(accepted);
    nodeAt(refused, ['messages', 'm_ok', 'en', 'nodes', 0, 'cases'])['1'] = [];
    expect(validator.validate(refused).valid).toBe(false);
  });
});

describe('metaschema locales closure', () => {
  it('accepts a declared, unique, non-empty locale pair', async () => {
    const validator = await validatorFor('schema.v1.json');
    expect(
      validator.validate({ ...minimalDocument(), locales: ['en'], defaultLocale: 'en' }).valid,
    ).toBe(true);
  });

  it.each<{ readonly name: string; readonly extra: Record<string, unknown> }>([
    { name: 'declares locales without a default', extra: { locales: ['en'] } },
    { name: 'declares a default without locales', extra: { defaultLocale: 'en' } },
    { name: 'declares an empty locale set', extra: { locales: [], defaultLocale: 'en' } },
    {
      name: 'declares a locale twice',
      extra: { locales: ['en', 'en'], defaultLocale: 'en' },
    },
  ])('refuses a document that $name', async ({ extra }) => {
    const validator = await validatorFor('schema.v1.json');
    expect(validator.validate({ ...minimalDocument(), ...extra }).valid).toBe(false);
  });
});

describe('message node variant closure', () => {
  const accepted = [
    { kind: 'content', value: 'a' },
    { kind: 'argument', name: 'N' },
    { kind: 'select', name: 'N', cases: { other: [] } },
    { kind: 'plural', name: 'N', offset: 0, cases: { other: [] } },
    { kind: 'pound' },
  ] as const;

  it.each(accepted)('accepts the $kind variant', async (node) => {
    const validator = await validatorFor('schema.v1.json');
    const result = validator.validate(messageDocument([node]));
    expect(result.valid, describeErrors(result.errors)).toBe(true);
  });

  it.each([
    { kind: 'content', value: 'a', name: 'N' },
    { kind: 'content', value: 'a', offset: 0 },
    { kind: 'argument', name: 'N', value: 'x' },
    { kind: 'select', name: 'N', cases: { other: [] }, offset: 0 },
    { kind: 'plural', name: 'N', offset: 0, cases: { other: [] }, value: 'x' },
    { kind: 'pound', name: 'N' },
  ])('refuses a member another variant owns on $kind', async (node) => {
    const validator = await validatorFor('schema.v1.json');
    expect(validator.validate(messageDocument([node])).valid).toBe(false);
  });
});

describe('expression node variant closure', () => {
  const path = { kind: 'path', path: 'f_one' } as const;

  it.each([
    { kind: 'literal', domain: 'string', value: 'a' },
    path,
    { kind: 'list', items: [path] },
    { kind: 'and', args: [path, path] },
    { kind: 'not', args: [path] },
    { kind: 'compare', op: '==', args: [path, path] },
    { kind: 'call', op: 'present', args: [path] },
    {
      kind: 'comprehension',
      binder: { name: 'x' },
      source: path,
      predicate: { kind: 'path', path: 'x' },
    },
  ])('accepts the $kind variant', async (node) => {
    const validator = await validatorFor('schema.v1.json');
    const result = validator.validate(compiledExprDocument(node));
    expect(result.valid, describeErrors(result.errors)).toBe(true);
  });

  it.each([
    { kind: 'path', path: 'f_one', args: [path] },
    { kind: 'literal', domain: 'string', value: 'a', path: 'f_one' },
    { kind: 'list', items: [path], args: [path] },
    { kind: 'call', op: 'present', args: [path], domain: 'string' },
    { kind: 'comprehension', binder: { name: 'x' }, source: path, predicate: path, items: [] },
    // A binder carries its declared `name` and nothing else: the source grammar declares no index
    // syntax, and a compiled binder that recorded one would be a state nothing produces or reads.
    { kind: 'comprehension', binder: { name: 'x', index: 'Ix' }, source: path, predicate: path },
  ])('refuses a member another variant owns on $kind', async (node) => {
    const validator = await validatorFor('schema.v1.json');
    expect(validator.validate(compiledExprDocument(node)).valid).toBe(false);
  });
});

describe('metaschema definition reachability', () => {
  /**
   * Named definitions that are intentionally unreachable from the document root. Every entry
   * records why it is published anyway; an unexplained orphan is a definition no validator
   * can ever apply, so it is drift rather than vocabulary.
   */
  const ORPHAN_ALLOWLIST: ReadonlySet<string> = new Set([
    // The closed union of every operator name. The compiler's docs gate reads it as the
    // single source for the language's operator vocabulary; no node subschema references it
    // whole because a compare and a call each admit only their own subset.
    'operator',
  ]);

  /** Every `$defs` name reachable from a document root, following `$ref` chains. */
  function reachableDefinitions(schema: Record<string, unknown>): ReadonlySet<string> {
    const defs = isRecord(schema['$defs']) ? schema['$defs'] : {};
    const reachable = new Set<string>();
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const child of node) visit(child);
        return;
      }
      if (!isRecord(node)) return;
      for (const [key, child] of Object.entries(node)) {
        if (key === '$ref' && typeof child === 'string') {
          const name = /^#\/\$defs\/([A-Za-z0-9_]+)$/.exec(child)?.[1];
          if (name === undefined || reachable.has(name)) continue;
          reachable.add(name);
          visit(defs[name]);
          continue;
        }
        visit(child);
      }
    };
    // The root only: descending into `$defs` would make every definition reachable by
    // construction and the test would prove nothing.
    for (const [key, child] of Object.entries(schema)) {
      if (key !== '$defs') visit(child);
    }
    return reachable;
  }

  it.each(['schema.v1.json', 'dataset.v1.json', 'report.v1.json'])(
    'leaves no unreachable definition in %s',
    async (file) => {
      const schema = await readJson(path.join(metaschemaDir, file));
      if (!isRecord(schema)) throw new Error(`${file}: a metaschema is an object`);
      const defs = isRecord(schema['$defs']) ? schema['$defs'] : {};
      expect(Object.keys(defs).length, file).toBeGreaterThan(0);
      const reachable = reachableDefinitions(schema);
      const orphans = Object.keys(defs).filter(
        (name) => !reachable.has(name) && !ORPHAN_ALLOWLIST.has(name),
      );
      expect(orphans, file).toEqual([]);
    },
  );
});

/** One document with one rule folded by one gate, so a report's cause can be read. */
function gatedReport(options: {
  readonly rule: Readonly<Record<string, unknown>>;
  readonly input: Readonly<Record<string, unknown>>;
  readonly env: Readonly<Record<string, unknown>>;
  readonly datasets?: readonly Readonly<Record<string, unknown>>[];
  readonly datasetDocuments?: readonly Readonly<Record<string, unknown>>[];
}) {
  const declarations = (options.datasetDocuments ?? []).map((document) => {
    const compiled = compileDataset({ format: 'json', text: JSON.stringify(document) });
    if (!compiled.ok) {
      throw new Error(compiled.diagnostics.map((entry) => entry.detail).join('; '));
    }
    return compiled.dataset.declaration;
  });
  const document = {
    schemaId: 's_cause_probe',
    schemaVersion: 1,
    exprVersion: 1,
    primaryGateId: 'r_gate',
    ...(options.datasets === undefined ? {} : { datasets: options.datasets }),
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    ],
    messages: {
      'validate.note': { en: 'The note is refused.' },
      'gate.note': { en: 'The gate did not fold.' },
    },
    rules: [
      options.rule,
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'gate.note',
        expr: 'true',
        gate: {
          hard: true,
          items: [{ itemId: 'g_item', messageKey: 'gate.note', expr: 'rule_ok("r_probe")' }],
        },
      },
    ],
  };
  const compiled = compile(
    JSON.stringify(document),
    declarations.length === 0 ? {} : { datasets: declarations },
  );
  if (!compiled.ok) {
    throw new Error(compiled.diagnostics.map((entry) => entry.detail).join('; '));
  }
  return evaluate(compiled.schema, toEvaluationInput(options.input), toEvaluationEnv(options.env));
}

describe('a gate’s undecided cause', () => {
  /** One data-bound set, so a call with no date of its own cannot resolve. */
  const CODES = {
    tableId: 't_codes',
    tableVersion: 1,
    binding: 'data',
    kind: 'set',
    effectiveFrom: '2026-01-01',
    effectiveTo: '2027-01-01',
    values: ['ALPHA'],
  };

  it('pairs `STALE_DATA` with `UNKNOWN`, and a deferred gate with no stale diagnostic', () => {
    // `EXPR-15.1.5`: a table that cannot resolve answers `UNKNOWN` and records `STALE_DATA`. A
    // gate that reported `DEFERRED` read an input this device does not hold (a redacted value,
    // or a server-tier rule), which is not a stale table and records no such diagnostic — the
    // difference an on-call reader is told to look for.
    const stale = gatedReport({
      rule: {
        ruleId: 'r_probe',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.note',
        expr: 'in_set(t_codes, f_note)',
      },
      datasets: [{ tableId: 't_codes', tableVersion: 1 }],
      datasetDocuments: [CODES],
      input: { values: { f_note: 'ALPHA' } },
      env: { tier: 'server' },
    });
    expect(stale.rules.find((result) => result.ruleId === 'r_gate')?.status).toBe('UNKNOWN');
    expect(stale.diagnostics.map((entry) => entry.code)).toContain('STALE_DATA');

    const deferred = gatedReport({
      rule: {
        ruleId: 'r_probe',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.note',
        expr: 'f_secret == "x"',
      },
      input: { values: { f_note: 'a note' }, redacted: [{ fieldId: 'f_secret' }] },
      env: { tier: 'server' },
    });
    expect(deferred.rules.find((result) => result.ruleId === 'r_gate')?.status).toBe('DEFERRED');
    expect(deferred.diagnostics.map((entry) => entry.code)).not.toContain('STALE_DATA');
  });

  it('attributes a gate that folded an uncaptured input to `UNDETERMINED`, not to a table', () => {
    // `EXPR-18.1.1`: `UNDETERMINED` is "a gate blocked by `UNKNOWN`", and that is the ordinary
    // cause — no table was read, so no `STALE_DATA` is recorded. A page that attributes every
    // `UNKNOWN` gate to a stale table sends the reader looking for a resolution that never
    // happened, which is the misattribution the section exists to prevent.
    const absent = gatedReport({
      rule: {
        ruleId: 'r_probe',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_note',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.note',
        expr: 'len(f_note) <= 200',
      },
      input: { values: {} },
      env: { tier: 'server' },
    });
    expect(absent.rules.find((result) => result.ruleId === 'r_gate')?.status).toBe('UNKNOWN');
    const codes = absent.diagnostics.map((entry) => entry.code);
    expect(codes).toContain('UNDETERMINED');
    expect(codes).not.toContain('STALE_DATA');
  });
});

describe('the authoring projection an authoring tool validates against', () => {
  it('accepts every document the committed example corpus publishes', async () => {
    // `authoring.llm.json` is the contract an authoring tool validates a document against, and
    // the corpus `pnpm docs:gen` derives from the pages (and `pnpm docs:check` freshness-checks)
    // is the set of documents those pages hand an author; a projection that refused one would
    // send the tool to a rejection.
    const projection = await validatorFor('authoring.llm.json');
    const corpus = await readJson(path.join(repoRoot, 'spec/corpus/expr/doc-examples.json'));
    const vectors =
      isRecord(corpus) && Array.isArray(corpus['schemaVectors']) ? corpus['schemaVectors'] : [];
    expect(vectors.length).toBeGreaterThan(0);
    for (const vector of vectors) {
      const source = isRecord(vector) ? vector['source'] : undefined;
      const schema = isRecord(source) ? source['schema'] : undefined;
      if (!isRecord(vector) || !isRecord(schema)) {
        throw new Error('a corpus schema vector states no schema');
      }
      const result = projection.validate(schema);
      expect(result.valid, `${String(vector['id'])}: ${JSON.stringify(result.errors)}`).toBe(true);
    }
  });
});
