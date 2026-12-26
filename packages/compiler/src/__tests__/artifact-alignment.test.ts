import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { compile, CONTROLS_BY_PRIMITIVE } from '@azx-pbc/axiom-compiler';
import {
  artifactBehaviour,
  canonicalizeRestricted,
  CONTROLS,
  evaluate,
  PRIMITIVES,
} from '@azx-pbc/axiom-runtime';
import { artifactOnlyMemberNames } from '../compile/artifact-members.js';
import { documentField } from '../schema/validate.js';
import type {
  CompiledField,
  CompiledSchema,
  CompiledSuggestion,
  CompiledSuggestionOperation,
  ContextRoot,
  FieldItem,
  FieldOption,
  LayoutNode,
  LayoutReadout,
  OptionSource,
  SuggestedRef,
  TimeslotValue,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * The TypeScript artifact contract and the published metaschema are one source of truth, and
 * a type cannot be compared with a document at runtime because the type is erased. Two things
 * make the comparison real instead:
 *
 * 1. a total `Record<keyof T, true>` literal over each contract, so adding a member to the
 *    type without listing it here is a type error, and
 * 2. the same list compared against the metaschema's declared members, so adding, renaming or
 *    dropping one in either place is a test failure rather than a silent drift.
 *
 * The compiled artifact is then validated against the metaschema, so the shape a real producer
 * emits is the shape the contract publishes.
 */

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const metaschemaDir = path.join(repoRoot, 'spec', 'metaschema');

/**
 * Every `field` member a declaration compiles into a rule and that a compiled field does not
 * carry, so no compiled field states it.
 *
 * The metaschema states one `field` definition for both an authored document and the artifact
 * that document compiles to, so these members appear on the contract's side even though the
 * artifact's field never holds them: `declarationRules` emits the rule each names, and
 * `documentField` deliberately does not copy the message key onto the compiled field. The bounds
 * themselves are *not* here: `minimum` and `maximum` are presentation hints a compiled field
 * carries beside the rule they compile to (`MODEL-2.1.16`), so they are `CompiledField` members.
 *
 * The `<member>TestCases` members are here for the same reason and with one extra fact: their
 * payload is copied onto the rule the declaration compiles as that rule's `testCases`, so the
 * evidence travels on the rule and not on the field. It is excluded from `behaviorHash` exactly
 * as a hand-written rule's `testCases` is, and covered by the publish report's `evidenceHash`.
 */
type FieldDeclarationMember =
  | 'required'
  | 'requiredMessageKey'
  | 'requiredWhen'
  | 'visibleWhen'
  | 'minLength'
  | 'maxLength'
  | 'minLengthMessageKey'
  | 'maxLengthMessageKey'
  | 'minimumMessageKey'
  | 'maximumMessageKey'
  | 'requiredTestCases'
  | 'visibleWhenTestCases'
  | 'minimumTestCases'
  | 'maximumTestCases'
  | 'minLengthTestCases'
  | 'maxLengthTestCases';

const FIELD_DECLARATION_MEMBERS: Record<FieldDeclarationMember, true> = {
  required: true,
  requiredMessageKey: true,
  requiredWhen: true,
  visibleWhen: true,
  minLength: true,
  maxLength: true,
  minLengthMessageKey: true,
  maxLengthMessageKey: true,
  minimumMessageKey: true,
  maximumMessageKey: true,
  requiredTestCases: true,
  visibleWhenTestCases: true,
  minimumTestCases: true,
  maximumTestCases: true,
  minLengthTestCases: true,
  maxLengthTestCases: true,
};

/** Every member `CompiledField` states. A member added to the type must be added here. */
const FIELD_MEMBERS: Record<keyof CompiledField, true> = {
  fieldId: true,
  primitive: true,
  control: true,
  currency: true,
  scale: true,
  units: true,
  unit: true,
  labelKey: true,
  descriptionKey: true,
  placeholderKey: true,
  options: true,
  optionSource: true,
  items: true,
  fields: true,
  rowKey: true,
  minItems: true,
  maxItems: true,
  maxScale: true,
  maxScaleMessageKey: true,
  rowsFrom: true,
  rowsFromSource: true,
  accept: true,
  minBytes: true,
  maxBytes: true,
  minimum: true,
  maximum: true,
  step: true,
  annotations: true,
  onHide: true,
  covers: true,
};

/**
 * The `field` definition's member set: the compiled members plus the explicit declaration-only
 * exclusion above. The metaschema is the contract for both sides, so this is the whole list it
 * declares; `FIELD_MEMBERS` alone is only what an artifact carries.
 */
const FIELD_DEFINITION_MEMBERS: Record<keyof CompiledField | FieldDeclarationMember, true> = {
  ...FIELD_MEMBERS,
  ...FIELD_DECLARATION_MEMBERS,
};

/** Every member `CompiledSchema` states. */
const SCHEMA_MEMBERS: Record<keyof CompiledSchema, true> = {
  schemaId: true,
  schemaVersion: true,
  exprVersion: true,
  producerVersion: true,
  locales: true,
  defaultLocale: true,
  titleKey: true,
  fields: true,
  context: true,
  layout: true,
  rules: true,
  messages: true,
  datasets: true,
  primaryGateId: true,
  primaryScreenId: true,
  onHide: true,
  target: true,
  composition: true,
};

/** Every key of every arm: `keyof` a union alone is only its common members. */
type AllKeys<T> = T extends unknown ? keyof T : never;

/** Every member any `LayoutNode` arm states. */
type LayoutMemberName = AllKeys<LayoutNode>;

/** Every member any layout-kind arm states. A member added to one arm must be added here. */
const LAYOUT_MEMBERS: Record<LayoutMemberName, true> = {
  kind: true,
  sectionId: true,
  titleKey: true,
  descriptionKey: true,
  textKey: true,
  visibleWhen: true,
  params: true,
  readouts: true,
  fields: true,
  children: true,
  columns: true,
  collapsible: true,
  defaultExpanded: true,
  hideWhenEmpty: true,
  stepId: true,
  gateId: true,
  fieldId: true,
  colSpan: true,
  tone: true,
};

/** Every member a summary-card readout states. */
const READOUT_MEMBERS: Record<keyof LayoutReadout, true> = {
  labelKey: true,
  value: true,
};

/** Every member `ContextRoot` states. */
const CONTEXT_ROOT_MEMBERS: Record<keyof ContextRoot, true> = {
  path: true,
  primitive: true,
  nullability: true,
  currency: true,
  scale: true,
  units: true,
  unit: true,
  items: true,
};

/** Every member of the nested field contracts this change adds or widens. */
const OPTION_MEMBERS: Record<keyof FieldOption, true> = {
  code: true,
  labelKey: true,
  deprecated: true,
  availableWhen: true,
  unavailableMessageKey: true,
  unavailableParams: true,
  unavailableWithheldMessageKey: true,
  suggests: true,
};
const ITEM_MEMBERS: Record<keyof FieldItem, true> = {
  primitive: true,
  currency: true,
  scale: true,
  units: true,
  unit: true,
};
const ROW_KEY_MEMBERS: Record<keyof NonNullable<CompiledField['rowKey']>, true> = {
  mode: true,
  fieldId: true,
};
const HOST_OPTION_SOURCE_MEMBERS: Record<
  keyof Extract<OptionSource, { readonly kind: 'host' }>,
  true
> = { kind: true, sourceId: true, dependsOn: true };
const FIELD_OPTION_SOURCE_MEMBERS: Record<
  keyof Extract<OptionSource, { readonly kind: 'field' }>,
  true
> = { kind: true, fieldId: true };
const TIMESLOT_MEMBERS: Record<keyof TimeslotValue, true> = {
  slotId: true,
  localDate: true,
  start: true,
  end: true,
};

/** Every member an alternative states, `schema.v1.json` `suggestion`. */
const SUGGESTION_MEMBERS: Record<keyof CompiledSuggestion, true> = {
  labelKey: true,
  operations: true,
};

/** Every member the binding an operation writes states, `schema.v1.json` `suggestedRef`. */
const SUGGESTED_REF_MEMBERS: Record<keyof SuggestedRef, true> = {
  fieldId: true,
  rowKey: true,
};

/**
 * Every operation arm an alternative states, `schema.v1.json` `suggestionOperation`.
 *
 * The union is stated as a total map so an arm added to the type without an arm in the
 * metaschema is a typecheck failure here rather than a member the compiler cannot emit.
 */
const SUGGESTION_OPERATION_MEMBERS: Record<CompiledSuggestionOperation['kind'], true> = {
  value: true,
  null: true,
  remove: true,
  append: true,
  removeRow: true,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJson(file: string): Promise<unknown> {
  const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
  return parsed;
}

/** The declared member names of one definition in the published schema metaschema. */
async function declaredMembers(definition: string): Promise<readonly string[]> {
  const metaschema = await readJson(path.join(metaschemaDir, 'schema.v1.json'));
  const defs = isRecord(metaschema) && isRecord(metaschema['$defs']) ? metaschema['$defs'] : {};
  const def = defs[definition];
  const properties = isRecord(def) && isRecord(def['properties']) ? def['properties'] : {};
  return Object.keys(properties).sort();
}

async function declaredOptionSourceMembers(kind: OptionSource['kind']): Promise<readonly string[]> {
  const metaschema = await readJson(path.join(metaschemaDir, 'schema.v1.json'));
  const defs = isRecord(metaschema) && isRecord(metaschema['$defs']) ? metaschema['$defs'] : {};
  const source = defs['optionSource'];
  const oneOf = isRecord(source) ? source['oneOf'] : undefined;
  const branches: readonly unknown[] = Array.isArray(oneOf) ? oneOf : [];
  const branch = branches.find((candidate) => {
    if (!isRecord(candidate) || !isRecord(candidate['properties'])) return false;
    const kindProperty = candidate['properties']['kind'];
    return isRecord(kindProperty) && kindProperty['const'] === kind;
  });
  const properties = isRecord(branch) && isRecord(branch['properties']) ? branch['properties'] : {};
  return Object.keys(properties).sort();
}

async function compiledSchemaOfFixture(fixture: string): Promise<CompiledSchema> {
  const source = await readFile(path.join(metaschemaDir, 'fixtures', fixture), 'utf8');
  const result = compile(source);
  if (!result.ok) {
    throw new Error(
      `${fixture} did not compile: ${result.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('; ')}`,
    );
  }
  return result.schema;
}

/** The control names one definition of the published metaschema enumerates. */
async function declaredControlNames(): Promise<readonly unknown[]> {
  const metaschema = await readJson(path.join(metaschemaDir, 'schema.v1.json'));
  const defs = isRecord(metaschema) && isRecord(metaschema['$defs']) ? metaschema['$defs'] : {};
  const field = isRecord(defs['field']) ? defs['field'] : {};
  const properties = isRecord(field['properties']) ? field['properties'] : {};
  const control = isRecord(properties['control']) ? properties['control'] : {};
  const names: unknown = control['enum'];
  if (!Array.isArray(names)) throw new Error('the metaschema declares no control vocabulary');
  const members: readonly unknown[] = names;
  return members;
}

describe('the document-to-artifact narrowing', () => {
  it('carries every member a document declares', () => {
    // The narrowing is the one place document JSON becomes `CompiledField`, so a member it
    // quietly omits is a declaration the artifact loses while every gate stays green.
    expect(
      documentField(
        {
          fieldId: 'f_all',
          primitive: 'array',
          control: 'rank',
          labelKey: 'field.all.label',
          descriptionKey: 'field.all.description',
          placeholderKey: 'field.all.placeholder',
          items: { primitive: 'string' },
          optionSource: { kind: 'host', sourceId: 's_cheeses', dependsOn: ['f_visit_date'] },
          annotations: { pii: false, mergeClass: 'NONE' },
          onHide: 'exclude',
        },
        'preserve',
      ),
    ).toEqual({
      fieldId: 'f_all',
      primitive: 'array',
      control: 'rank',
      labelKey: 'field.all.label',
      descriptionKey: 'field.all.description',
      placeholderKey: 'field.all.placeholder',
      items: { primitive: 'string' },
      optionSource: { kind: 'host', sourceId: 's_cheeses', dependsOn: ['f_visit_date'] },
      annotations: { pii: false, mergeClass: 'NONE' },
      onHide: 'exclude',
    });
    expect(
      documentField(
        {
          fieldId: 'f_rec',
          primitive: 'record',
          fields: [
            {
              fieldId: 'f_one',
              primitive: 'string',
              control: 'text',
              options: [{ code: 'A', labelKey: 'field.one.a', deprecated: true }],
            },
          ],
        },
        'preserve',
      ),
    ).toEqual({
      fieldId: 'f_rec',
      primitive: 'record',
      fields: [
        {
          fieldId: 'f_one',
          primitive: 'string',
          control: 'text',
          options: [{ code: 'A', labelKey: 'field.one.a', deprecated: true }],
        },
      ],
    });
  });

  it.each([
    ['a control the vocabulary does not enumerate', { control: 'group' }],
    ['a money domain that names only one of the pair', { primitive: 'money', currency: 'AUD' }],
    [
      'a money item domain that names only one of the pair',
      { primitive: 'array', items: { primitive: 'money', scale: 2 } },
    ],
    [
      'a row key of an unknown mode',
      { primitive: 'array', items: { primitive: 'string' }, rowKey: { mode: 'value' } },
    ],
    ['an item of an unknown primitive', { primitive: 'array', items: { primitive: 'blob' } }],
    ['an option source of an unknown kind', { optionSource: { kind: 'remote' } }],
    ['an annotation that is not a governed value', { annotations: { pii: 1 } }],
    ['a hiding policy the metaschema does not state', { onHide: 'drop' }],
  ])('fails loudly on %s instead of dropping it', (_label, members) => {
    // Unreachable through `compile()` — the metaschema refuses these first — which is exactly
    // why the narrowing must throw rather than omit: a widened contract would otherwise ship
    // an artifact that lost the declaration.
    expect(() =>
      documentField({ fieldId: 'f_bad', primitive: 'string', ...members }, 'preserve'),
    ).toThrow(/the compiled document carries/);
  });

  it('states a field policy only where it differs from the one the document states', () => {
    const plain = { fieldId: 'f_plain', primitive: 'string' } as const;
    // The document default is `preserve`, so an authored `preserve` is the same declaration.
    expect(documentField({ ...plain, onHide: 'preserve' }, 'preserve')).toEqual(plain);
    // Under a document `exclude`, `preserve` is an override the runtime applies, so it travels.
    expect(documentField({ ...plain, onHide: 'preserve' }, 'exclude').onHide).toBe('preserve');
    // Repeating the inherited `exclude` is the default spelled again, not a second decision.
    expect(documentField({ ...plain, onHide: 'exclude' }, 'exclude').onHide).toBeUndefined();
    expect(documentField({ ...plain, onHide: 'exclude' }, 'preserve').onHide).toBe('exclude');
  });
});

describe('the artifact contract and the metaschema', () => {
  it.each([
    ['field', FIELD_DEFINITION_MEMBERS],
    ['layoutNode', LAYOUT_MEMBERS],
    ['layoutReadout', READOUT_MEMBERS],
    ['contextRoot', CONTEXT_ROOT_MEMBERS],
    ['option', OPTION_MEMBERS],
    ['itemDeclaration', ITEM_MEMBERS],
    ['rowKeyDeclaration', ROW_KEY_MEMBERS],
    ['suggestion', SUGGESTION_MEMBERS],
    ['suggestedRef', SUGGESTED_REF_MEMBERS],
    ['timeslot', TIMESLOT_MEMBERS],
  ] as const)('states the same members for %s', async (definition, contract) => {
    expect(Object.keys(contract).sort()).toEqual(await declaredMembers(definition));
  });

  it('states one operation arm per member of the compiled operation union', async () => {
    // Each arm is one closed object tagged by `kind`, so the metaschema's arm names and the
    // contract's union are the same vocabulary or a document half of it could not express.
    const metaschema = await readJson(path.join(metaschemaDir, 'schema.v1.json'));
    const defs = isRecord(metaschema) && isRecord(metaschema['$defs']) ? metaschema['$defs'] : {};
    const operation = defs['suggestionOperation'];
    const branches = isRecord(operation) ? operation['oneOf'] : undefined;
    if (!Array.isArray(branches)) throw new Error('the metaschema states no operation union');
    const kinds = branches.map((branch) => {
      const properties =
        isRecord(branch) && isRecord(branch['properties']) ? branch['properties'] : {};
      const kind = properties['kind'];
      if (!isRecord(kind) || typeof kind['const'] !== 'string') {
        throw new Error('an operation arm states no kind');
      }
      return kind['const'];
    });
    expect(kinds.sort()).toEqual(Object.keys(SUGGESTION_OPERATION_MEMBERS).sort());
  });

  it('states the field declaration members as author-only, never on a compiled field', () => {
    // A declaration member compiles into a rule; the artifact carries that rule and not the
    // declaration that named it. The exclusion is stated above rather than left implicit: every
    // `field` member is either a `CompiledField` member or one of these, and a member of both
    // would be a type that claims a fact no producer emits.
    const compiled = new Set<string>(Object.keys(FIELD_MEMBERS));
    expect(Object.keys(FIELD_DECLARATION_MEMBERS).filter((member) => compiled.has(member))).toEqual(
      [],
    );
    expectTypeOf<Extract<FieldDeclarationMember, keyof CompiledField>>().toBeNever();
  });

  it.each([
    ['host', HOST_OPTION_SOURCE_MEMBERS],
    ['field', FIELD_OPTION_SOURCE_MEMBERS],
  ] as const)('states the same %s option-source members', async (kind, contract) => {
    expect(Object.keys(contract).sort()).toEqual(await declaredOptionSourceMembers(kind));
  });

  it('keeps the timeslot interface inside the wire-value union', () => {
    expectTypeOf<TimeslotValue>().toExtend<WireValue>();
  });

  it('states the same document members plus exactly the artifact-only ones', async () => {
    const metaschema = await readJson(path.join(metaschemaDir, 'schema.v1.json'));
    const properties =
      isRecord(metaschema) && isRecord(metaschema['properties'])
        ? Object.keys(metaschema['properties']).sort()
        : [];
    const artifactOnly = artifactOnlyMemberNames();
    // The artifact contract is the closed document contract plus the source-owned artifact-only
    // list, no more and no less. A member added to `CompiledSchema` without landing in one of
    // them, a list entry that names no contract member, and an artifact-only name the metaschema
    // also admits are each a failure here, so the list can never grow as a test-local exemption.
    expect([...properties, ...artifactOnly].sort()).toEqual(Object.keys(SCHEMA_MEMBERS).sort());
    for (const member of artifactOnly) expect(properties).not.toContain(member);
  });

  it('states the set of declared control identifiers of one vocabulary', async () => {
    // The matrix pairs each primitive with the hints it admits; the metaschema closes the
    // hint names. A hint added to one copy and not the other is drift, and the union of the
    // matrix must be exactly the published vocabulary — no name may exist in only one place.
    expect(await declaredControlNames()).toEqual([...CONTROLS]);
    expect([...new Set(Object.values(CONTROLS_BY_PRIMITIVE).flat())].sort()).toEqual(
      [...CONTROLS].sort(),
    );
  });

  it('keys the control matrix by exactly the runtime primitive inventory', () => {
    expect(Object.keys(CONTROLS_BY_PRIMITIVE).sort()).toEqual([...PRIMITIVES].sort());
  });

  it.each(['schema.rich.json', 'schema.ranking.json'])(
    'validates the artifact a real compile of %s emits',
    async (fixture) => {
      const schema = await readJson(path.join(metaschemaDir, 'schema.v1.json'));
      // The metaschema file is data read at a boundary; the cast is where its unknown shape
      // becomes the validator's schema type.
      const validator = new Validator(schema as Schema, '2020-12', false);
      const artifact = await compiledSchemaOfFixture(fixture);
      const result = validator.validate(artifact);
      expect(result.errors.map((error) => `${error.instanceLocation} ${error.error}`)).toEqual([]);
      expect(result.valid).toBe(true);
      const again = compile(canonicalizeRestricted(artifact));
      expect(again.ok).toBe(true);
      if (!again.ok) return;
      expect(canonicalizeRestricted(again.schema)).toBe(canonicalizeRestricted(artifact));
    },
  );

  it('carries the layout the document declared, without letting it into the artifact type', async () => {
    const artifact = await compiledSchemaOfFixture('schema.rich.json');
    const fixture = await readJson(path.join(metaschemaDir, 'fixtures', 'schema.rich.json'));
    const declared = isRecord(fixture) && Array.isArray(fixture['layout']) ? fixture['layout'] : [];
    expect(declared.length).toBeGreaterThan(0);
    expect(artifact.layout).toHaveLength(declared.length);
    expect(artifact.layout?.[0]).toMatchObject({
      kind: 'heading',
      titleKey: 'section.intake.title',
    });
  });

  it('carries the presentation and option facts the document declared', async () => {
    const artifact = await compiledSchemaOfFixture('schema.ranking.json');
    expect(artifact.titleKey).toBe('schema.cheese.title');
    const favourites = artifact.fields.find((field) => field.fieldId === 'f_cheese_favourites');
    const ranking = artifact.fields.find((field) => field.fieldId === 'f_cheese_ranking');
    expect(favourites?.descriptionKey).toBe('field.cheese_favourites.description');
    expect(favourites?.placeholderKey).toBe('field.cheese_favourites.placeholder');
    expect(favourites?.items).toEqual({ primitive: 'string' });
    // The second question takes its domain from the first, so it declares no `options` and
    // no `rowKey`: its identity is the canonical item value.
    expect(ranking?.optionSource).toEqual({ kind: 'field', fieldId: 'f_cheese_favourites' });
    expect(ranking?.items).toEqual({ primitive: 'string' });
    expect(ranking?.options).toBeUndefined();
    expect(ranking?.rowKey).toBeUndefined();
  });

  it('emits the four withheld alternates as behaviour and nothing when they are unauthored', () => {
    const document = (alternates: boolean): Record<string, unknown> => ({
      schemaId: 'withheld_alternates',
      schemaVersion: 1,
      exprVersion: 1,
      locales: ['en'],
      defaultLocale: 'en',
      fields: [
        { fieldId: 'f_pin', primitive: 'string', control: 'password' },
        {
          fieldId: 'f_plan',
          primitive: 'string',
          control: 'select',
          options: [
            { code: 'std', labelKey: 'm.std' },
            {
              code: 'vip',
              labelKey: 'm.vip',
              availableWhen: 'len(f_pin) >= 12',
              unavailableMessageKey: 'm.vip.reason',
              unavailableParams: { pin: 'f_pin' },
              ...(alternates ? { unavailableWithheldMessageKey: 'm.vip.reason.withheld' } : {}),
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_pin',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_pin',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.pin',
          params: { pin: 'f_pin' },
          ...(alternates ? { withheldMessageKey: 'm.pin.withheld' } : {}),
          expr: 'len(f_pin) >= 12',
        },
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.gate',
          expr: 'true',
          gate: {
            hard: true,
            items: [
              {
                itemId: 'i_pin',
                messageKey: 'm.item',
                params: { pin: 'f_pin' },
                ...(alternates ? { withheldMessageKey: 'm.item.withheld' } : {}),
                expr: 'len(f_pin) >= 12',
              },
            ],
          },
        },
        {
          ruleId: 'r_screen',
          kind: 'screen',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm.screen',
          params: { pin: 'f_pin' },
          ...(alternates ? { withheldMessageKey: 'm.screen.withheld' } : {}),
          expr: 'true',
          reasons: [
            {
              code: 'PIN_HIDDEN',
              messageKey: 'm.reason',
              params: { pin: 'f_pin' },
              ...(alternates ? { withheldMessageKey: 'm.reason.withheld' } : {}),
              when: 'true',
            },
          ],
        },
      ],
      primaryGateId: 'r_gate',
      primaryScreenId: 'r_screen',
      messages: {
        'm.pin': { en: 'At least {pin}.' },
        'm.pin.withheld': { en: 'The pin is restricted.' },
        'm.gate': { en: 'The gate did not pass.' },
        'm.item': { en: 'The pin is {pin}.' },
        'm.item.withheld': { en: 'The pin is restricted.' },
        'm.screen': { en: 'The pin is {pin}.' },
        'm.screen.withheld': { en: 'The pin is restricted.' },
        'm.reason': { en: 'The pin is {pin}.' },
        'm.reason.withheld': { en: 'The pin is restricted.' },
        'm.std': { en: 'Standard' },
        'm.vip': { en: 'VIP' },
        'm.vip.reason': { en: 'Requires a pin of {pin}.' },
        'm.vip.reason.withheld': { en: 'The pin is restricted.' },
      },
    });

    const compileOrThrow = (source: Record<string, unknown>) => {
      const result = compile(JSON.stringify(source));
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      return result.schema;
    };
    const without = compileOrThrow(document(false));
    const withAlternates = compileOrThrow(document(true));

    // A document that authors none keeps the bytes it always had: no alternate is invented on
    // the artifact, so its hashes are the hashes of the same document before the members existed.
    const withoutText = canonicalizeRestricted(without);
    expect(withoutText).not.toContain('withheldMessageKey');
    expect(withoutText).not.toContain('unavailableWithheldMessageKey');

    expect(artifactBehaviour(withAlternates).behaviorHash).not.toBe(
      artifactBehaviour(without).behaviorHash,
    );
    const rulesMoved = artifactBehaviour(withAlternates).rules.filter(
      (entry, index) => entry.ruleHash !== artifactBehaviour(without).rules[index]?.ruleHash,
    );
    expect(rulesMoved.map((entry) => entry.ruleId)).toEqual(['r_pin', 'r_gate', 'r_screen']);

    const input = {
      values: { f_pin: 'short', f_plan: 'vip' },
      access: [{ fieldId: 'f_pin' as const, access: 'write_only' as const }],
      sessionWrites: [{ fieldId: 'f_pin' }],
    };
    const reportWithout = evaluate(without, input, {});
    const reportWith = evaluate(withAlternates, input, {});
    expect(reportWithout.reportHash).not.toBe(reportWith.reportHash);
    expect(reportWith.rules.find((rule) => rule.ruleId === 'r_pin')?.messageKey).toBe(
      'm.pin.withheld',
    );
  });
});
