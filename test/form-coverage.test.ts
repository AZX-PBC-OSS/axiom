import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRestrictedJson } from '@azx-pbc/axiom-runtime';

/**
 * The corpus's generic capability witnesses.
 *
 * The fixture directories are capability proofs for a general schema and form engine, not one
 * consumer's process catalogue. Three things are worth pinning: the directory set is exactly the
 * fixtures the README lists; each fixture carries a compiled dataset exactly when it declares
 * datasets; and every rule and field the corpus README names as a witness is present in the
 * committed artifact.
 *
 * The coverage claim is stated in the format's own vocabulary. Every control the metaschema's
 * `$defs.field` closes over, and every layout kind `$defs.layoutNode` closes over, has a committed
 * fixture that exercises it, and each fixture is named for the shape it demonstrates rather than
 * for a customer's work. `test/gaps/expected-surface.test.ts` states the same inventory over the
 * whole corpus; this file states it over the fixtures whose authored sources the README tabulates,
 * so a control added to the metaschema without a form that renders it fails here as well.
 */

const repoRoot = path.resolve(import.meta.dirname, '..');
const corpusRoot = path.join(repoRoot, 'spec/corpus');
const corpusDirectory = path.join(corpusRoot, 'business-process');
const readmePath = path.join(corpusDirectory, 'README.md');
const metaschemaPath = path.join(repoRoot, 'spec/metaschema/schema.v1.json');

/** A fixture directory's name, taken from the README table rather than a second list. */
type FixtureName = string;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The record members of a JSON list, ignoring a member that is not an object. */
function records(value: unknown): readonly Readonly<Record<string, unknown>>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** One table row naming a fixture and the artifact witnesses it claims. */
interface WitnessRow {
  readonly fixture: FixtureName;
  readonly witnesses: readonly string[];
}

/** The fixture a README cell names in backticks, or `undefined` for a header or separator row. */
function fixtureNamed(cell: string | undefined): FixtureName | undefined {
  if (cell === undefined) return undefined;
  const match = /^`([a-z][a-z0-9-]*)`$/u.exec(cell);
  return match?.[1];
}

/** The README's fixture table, as the fixtures and the backticked ids it witnesses for each. */
function witnessRows(text: string): readonly WitnessRow[] {
  const rows: WitnessRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('| ') || !line.endsWith(' |')) continue;
    const cells = line
      .slice(2, -2)
      .split(' | ')
      .map((cell) => cell.trim());
    const fixture = fixtureNamed(cells[0]);
    const witnessCell = cells[2];
    if (fixture === undefined || witnessCell === undefined) continue;
    rows.push({
      fixture,
      witnesses: [...witnessCell.matchAll(/`([^`]+)`/gu)]
        .map((match) => match[1] ?? '')
        .filter((value) => value.length > 0),
    });
  }
  return rows;
}

/** The identifiers and shapes one artifact states, read from its committed bytes. */
interface ArtifactFacts {
  readonly fields: readonly Readonly<Record<string, unknown>>[];
  readonly rules: readonly Readonly<Record<string, unknown>>[];
  readonly fieldIds: ReadonlySet<string>;
  readonly ruleIds: ReadonlySet<string>;
}

async function artifactFacts(name: FixtureName): Promise<ArtifactFacts> {
  const parsed = parseRestrictedJson(
    await readFile(path.join(corpusDirectory, name, 'artifact.json'), 'utf8'),
  );
  if (!isRecord(parsed)) throw new Error(`${name}/artifact.json is not a JSON object`);
  const fields = records(parsed['fields']);
  const rules = records(parsed['rules']);
  return {
    fields,
    rules,
    fieldIds: new Set(
      fields.flatMap((entry) => (typeof entry['fieldId'] === 'string' ? [entry['fieldId']] : [])),
    ),
    ruleIds: new Set(
      rules.flatMap((entry) => (typeof entry['ruleId'] === 'string' ? [entry['ruleId']] : [])),
    ),
  };
}

function fieldNamed(
  facts: ArtifactFacts,
  fieldId: string,
): Readonly<Record<string, unknown>> | undefined {
  return facts.fields.find((entry) => entry['fieldId'] === fieldId);
}

function ruleNamed(
  facts: ArtifactFacts,
  ruleId: string,
): Readonly<Record<string, unknown>> | undefined {
  return facts.rules.find((entry) => entry['ruleId'] === ruleId);
}

/** A string member, or `undefined` when the member is absent or another type. */
function stringMember(
  record: Readonly<Record<string, unknown>> | undefined,
  key: string,
): string | undefined {
  const value = record?.[key];
  return typeof value === 'string' ? value : undefined;
}

/** A closed vocabulary the metaschema states, narrowed from `unknown`. */
function vocabulary(value: unknown, what: string): readonly string[] {
  if (!Array.isArray(value)) throw new Error(`${what} is not an array`);
  return value.filter((entry): entry is string => typeof entry === 'string');
}

/** One `$defs` property's `enum`, read from the metaschema rather than restated here. */
function enumOf(
  defs: Readonly<Record<string, unknown>>,
  name: string,
  member: string,
): readonly string[] {
  const definition = defs[name];
  if (!isRecord(definition)) throw new Error(`the metaschema has no $defs.${name}`);
  const properties = definition['properties'];
  if (!isRecord(properties)) throw new Error(`$defs.${name} states no properties`);
  const property = properties[member];
  if (!isRecord(property)) throw new Error(`$defs.${name}.properties.${member} is absent`);
  return vocabulary(property['enum'], `$defs.${name}.properties.${member}.enum`);
}

/** Every control and layout kind one authored document exercises. */
interface ShapeWitness {
  readonly controls: ReadonlyMap<string, FixtureName>;
  readonly layoutKinds: ReadonlyMap<string, FixtureName>;
}

function noteField(
  field: Readonly<Record<string, unknown>>,
  fixture: FixtureName,
  controls: Map<string, FixtureName>,
): void {
  const control = field['control'];
  if (typeof control === 'string' && !controls.has(control)) controls.set(control, fixture);
  for (const member of records(field['fields'])) noteField(member, fixture, controls);
}

function noteLayout(
  node: Readonly<Record<string, unknown>>,
  fixture: FixtureName,
  kinds: Map<string, FixtureName>,
): void {
  const kind = node['kind'];
  if (typeof kind === 'string' && !kinds.has(kind)) kinds.set(kind, fixture);
  for (const child of records(node['children'])) noteLayout(child, fixture, kinds);
}

/** Every authored `schema.json` under the corpus, as its repo-relative fixture path. */
async function schemaFiles(directory: string): Promise<readonly string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await schemaFiles(entryPath)));
    else if (entry.name === 'schema.json') found.push(entryPath);
  }
  return found;
}

/**
 * The first corpus fixture that exercises each control and layout kind.
 *
 * The vocabulary is the format's, so its witness may sit in any corpus directory: a control an
 * `expr` fixture demonstrates is as much a form capability as one a business-process fixture does.
 */
async function shapeWitnesses(): Promise<ShapeWitness> {
  const controls = new Map<string, FixtureName>();
  const layoutKinds = new Map<string, FixtureName>();
  for (const file of await schemaFiles(corpusRoot)) {
    const fixture = path.relative(corpusRoot, path.dirname(file));
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (!isRecord(parsed)) throw new Error(`${fixture}/schema.json is not a JSON object`);
    for (const field of records(parsed['fields'])) noteField(field, fixture, controls);
    for (const node of records(parsed['layout'])) noteLayout(node, fixture, layoutKinds);
  }
  return { controls, layoutKinds };
}

describe('the capability corpus', () => {
  it('carries exactly the fixtures the README lists, each with an artifact and a vector', async () => {
    const entries = await readdir(corpusDirectory, { withFileTypes: true });
    const directories = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const listed = witnessRows(await readFile(readmePath, 'utf8')).map((row) => row.fixture);
    expect(directories).toEqual([...listed].sort());
    for (const name of listed) {
      for (const file of ['schema.json', 'artifact.json', 'fixture.json', 'vector.json']) {
        expect(existsSync(path.join(corpusDirectory, name, file)), `${name}/${file}`).toBe(true);
      }
    }
  });

  it('names each fixture for the shape it exercises', async () => {
    const listed = witnessRows(await readFile(readmePath, 'utf8')).map((row) => row.fixture);
    expect(listed.length).toBeGreaterThan(0);
    for (const name of listed) {
      // A shape name is a lower-case kebab phrase (`row-totals`), never a sentence a consumer
      // would recognise as its own work.
      expect(name, `${name} is not a shape name`).toMatch(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/u);
    }
  });

  it('compiles a dataset document exactly where the fixture declares datasets', async () => {
    const listed = witnessRows(await readFile(readmePath, 'utf8')).map((row) => row.fixture);
    for (const name of listed) {
      const pin = parseRestrictedJson(
        await readFile(path.join(corpusDirectory, name, 'fixture.json'), 'utf8'),
      );
      if (!isRecord(pin) || !Array.isArray(pin['datasets'])) {
        throw new Error(`${name}/fixture.json must state a \`datasets\` list`);
      }
      expect(existsSync(path.join(corpusDirectory, name, 'dataset.json')), name).toBe(
        pin['datasets'].length > 0,
      );
    }
  });

  it('witnesses every capability the README claims in the committed artifact', async () => {
    const rows = witnessRows(await readFile(readmePath, 'utf8'));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.witnesses.length, row.fixture).toBeGreaterThan(0);
      const facts = await artifactFacts(row.fixture);
      for (const witness of row.witnesses) {
        const present =
          witness.startsWith('r_') && facts.ruleIds.has(witness)
            ? true
            : witness.startsWith('f_') && facts.fieldIds.has(witness);
        expect(present, `${row.fixture}: ${witness}`).toBe(true);
      }
    }
  });

  it('has a committed fixture for every control the metaschema names', async () => {
    const metaschema: unknown = JSON.parse(await readFile(metaschemaPath, 'utf8'));
    if (!isRecord(metaschema)) throw new Error('schema.v1.json is not an object');
    const defs = metaschema['$defs'];
    if (!isRecord(defs)) throw new Error('schema.v1.json states no $defs');
    const controls = enumOf(defs, 'field', 'control');
    expect(controls.length).toBeGreaterThan(0);
    const seen = await shapeWitnesses();
    const missing = controls.filter((control) => !seen.controls.has(control));
    expect(missing, 'controls with no fixture in the corpus').toEqual([]);
  });

  it('has a committed fixture for every layout kind the metaschema names', async () => {
    const metaschema: unknown = JSON.parse(await readFile(metaschemaPath, 'utf8'));
    if (!isRecord(metaschema)) throw new Error('schema.v1.json is not an object');
    const defs = metaschema['$defs'];
    if (!isRecord(defs)) throw new Error('schema.v1.json states no $defs');
    const layoutKinds = enumOf(defs, 'layoutNode', 'kind');
    expect(layoutKinds.length).toBeGreaterThan(0);
    const seen = await shapeWitnesses();
    const missing = layoutKinds.filter((kind) => !seen.layoutKinds.has(kind));
    expect(missing, 'layout kinds with no fixture in the corpus').toEqual([]);
  });

  it('holds the control, branch and gate shapes the README describes', async () => {
    const requestInfo = await artifactFacts('request-info');
    // The pet branch is one visible rule plus an exclusion, and the ranking reads another
    // field's answers rather than carrying a second option list.
    expect(stringMember(fieldNamed(requestInfo, 'f_pet_name'), 'onHide')).toBe('exclude');
    expect(stringMember(fieldNamed(requestInfo, 'f_pet_document'), 'onHide')).toBe('exclude');
    const rankingSource = fieldNamed(requestInfo, 'f_ranking')?.['optionSource'];
    expect(isRecord(rankingSource) ? rankingSource['kind'] : undefined).toBe('field');
    const requestSignature = fieldNamed(requestInfo, 'f_signature');
    expect(requestSignature?.['covers']).toEqual(['f_visit_rating', 'f_pet_name']);

    const scheduling = await artifactFacts('scheduling');
    const slotSource = fieldNamed(scheduling, 'f_slot')?.['optionSource'];
    expect(isRecord(slotSource) ? slotSource['kind'] : undefined).toBe('host');
    const photos = fieldNamed(scheduling, 'f_photos');
    const items = photos?.['items'];
    expect(isRecord(items) ? items['primitive'] : undefined).toBe('media_ref');
    expect(fieldNamed(scheduling, 'f_signature')?.['covers']).toEqual([
      'f_customer_name',
      'f_acceptance',
    ]);

    const inspection = await artifactFacts('home-inspection');
    const gate = ruleNamed(inspection, 'r_gate_closeout')?.['gate'];
    const gateItems = records(isRecord(gate) ? gate['items'] : undefined);
    expect(
      gateItems.flatMap((item) => (typeof item['itemId'] === 'string' ? [item['itemId']] : [])),
    ).toEqual(expect.arrayContaining(['g_smoke', 'g_rcbo', 'g_audit']));

    const signup = await artifactFacts('signup');
    // The staff field is gated by a capability the artifact declares, and the catalogue is
    // the five locales the schema names, one of them right-to-left.
    expect(signup.ruleIds.has('r_staff_notes_visible')).toBe(true);
    const artifact = parseRestrictedJson(
      await readFile(path.join(corpusDirectory, 'signup', 'artifact.json'), 'utf8'),
    );
    expect(isRecord(artifact) ? artifact['locales'] : undefined).toEqual([
      'en',
      'es',
      'pt',
      'fr',
      'ar',
    ]);
  });
});
