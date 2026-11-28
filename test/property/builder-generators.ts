import fc from 'fast-check';
import type { AddFieldSpec, AuthoringCommand, MemberSpec } from '@azx-pbc/axiom-builder';

/**
 * Generated authoring scripts for the builder round-trip property.
 *
 * Every command is one the store's own command union states and its parser narrows: the script is
 * assembled from `addField`, `addRecordArray` and the document-level commands, never by mutating a
 * JSON document. The store is therefore the producer under test, and the bytes it serialises are
 * the bytes a stored draft would hold.
 *
 * The field palette is closed to shapes the closed metaschema admits — one control per primitive
 * from the compiler's own matrix, money with its currency and scale, an option-bound control with
 * a literal domain — so a refusal would be a defect in the generator rather than a case the
 * property is meant to explore.
 */

type Blueprint =
  | 'text'
  | 'textarea'
  | 'integer'
  | 'decimal'
  | 'boolean'
  | 'date'
  | 'money'
  | 'select'
  | 'rating';

const BLUEPRINTS: readonly Blueprint[] = [
  'text',
  'textarea',
  'integer',
  'decimal',
  'boolean',
  'date',
  'money',
  'select',
  'rating',
];

const LABELS = ['Label', 'Étiquette', '😀 label', 'x', 'A longer label for one control'];

function fieldSpec(blueprint: Blueprint, fieldId: string, label: string): AddFieldSpec {
  switch (blueprint) {
    case 'text':
      return { fieldId, label, primitive: 'string', control: 'text' };
    case 'textarea':
      return { fieldId, label, primitive: 'string', control: 'textarea' };
    case 'integer':
      return { fieldId, label, primitive: 'integer', control: 'integer' };
    case 'decimal':
      return { fieldId, label, primitive: 'decimal', control: 'decimal' };
    case 'boolean':
      return { fieldId, label, primitive: 'boolean', control: 'checkbox' };
    case 'date':
      return { fieldId, label, primitive: 'date', control: 'date' };
    case 'money':
      return { fieldId, label, primitive: 'money', control: 'money', currency: 'AUD', scale: 2 };
    case 'select':
      return {
        fieldId,
        label,
        primitive: 'string',
        control: 'select',
        options: [
          { code: 'a', label: 'Alpha' },
          { code: 'b', label: 'Beta' },
        ],
      };
    case 'rating':
      return {
        fieldId,
        label,
        primitive: 'integer',
        control: 'rating',
        options: [
          { code: 1, label: 'One' },
          { code: 2, label: 'Two' },
        ],
      };
  }
}

/** Whether a blueprint declares a value a natural row key may name. */
function isKeyBlueprint(blueprint: Blueprint): boolean {
  return (
    blueprint === 'text' ||
    blueprint === 'textarea' ||
    blueprint === 'integer' ||
    blueprint === 'select'
  );
}

function member(blueprint: Blueprint, fieldId: string, label: string): MemberSpec {
  return { kind: 'field', field: fieldSpec(blueprint, fieldId, label) };
}

/** The non-empty form a container's member list requires, built without a cast. */
function nonEmpty<T>(values: readonly T[]): readonly [T, ...T[]] {
  const [first, ...rest] = values;
  if (first === undefined) throw new Error('a container declares at least one member');
  return [first, ...rest];
}

interface ScriptParts {
  readonly scalars: readonly Blueprint[];
  readonly record: boolean;
  readonly recordMembers: readonly Blueprint[];
  readonly array: boolean;
  readonly naturalKey: boolean;
  readonly arrayMembers: readonly Blueprint[];
  readonly title: string | undefined;
  readonly onHide: 'preserve' | 'exclude' | undefined;
  readonly version: number | undefined;
  readonly declaration: boolean;
  readonly rule: boolean;
  readonly edit: boolean;
  readonly context: boolean;
  readonly pin: boolean;
  readonly locales: boolean;
}

/** Builds the ordered command list a store dispatches, one valid intent per command. */
function scriptOf(parts: ScriptParts): readonly AuthoringCommand[] {
  const commands: AuthoringCommand[] = [];
  let next = 0;
  const scalarIds: string[] = [];
  for (const blueprint of parts.scalars) {
    const fieldId = `f_${String(next)}`;
    next += 1;
    scalarIds.push(fieldId);
    commands.push({
      kind: 'addField',
      field: fieldSpec(blueprint, fieldId, LABELS[next % LABELS.length] ?? 'Label'),
    });
  }

  if (parts.record) {
    const fieldId = `f_${String(next)}`;
    next += 1;
    commands.push({
      kind: 'addField',
      field: {
        fieldId,
        label: LABELS[next % LABELS.length] ?? 'Label',
        primitive: 'record',
        members: parts.recordMembers.map((blueprint, index) =>
          member(blueprint, `${fieldId}_m${String(index)}`, `Member ${String(index)}`),
        ),
      },
    });
  }

  if (parts.array) {
    const fieldId = `f_${String(next)}`;
    next += 1;
    const memberIds = parts.arrayMembers.map((_blueprint, index) => `${fieldId}_m${String(index)}`);
    const first = memberIds[0];
    const natural =
      parts.naturalKey && first !== undefined && isKeyBlueprint(parts.arrayMembers[0] ?? 'text');
    commands.push({
      kind: 'addRecordArray',
      array: {
        fieldId,
        rowKey:
          natural && first !== undefined
            ? { mode: 'natural', fieldId: first }
            : { mode: 'assigned' },
        members: nonEmpty(
          parts.arrayMembers.map((blueprint, index) =>
            member(
              blueprint,
              memberIds[index] ?? `${fieldId}_m${String(index)}`,
              `Member ${String(index)}`,
            ),
          ),
        ),
      },
    });
  }

  const firstString = parts.scalars.findIndex(
    (blueprint) => blueprint === 'text' || blueprint === 'textarea' || blueprint === 'select',
  );
  if (parts.declaration && firstString >= 0) {
    const fieldId = scalarIds[firstString];
    if (fieldId !== undefined) {
      commands.push({
        kind: 'setFieldDeclaration',
        fieldId,
        declaration: {
          required: true,
          requiredMessageKey: `field.${fieldId}.required`,
          maxLength: 20,
          maxLengthMessageKey: `field.${fieldId}.max_length`,
        },
      });
    }
  }

  if (parts.rule && firstString >= 0) {
    const fieldId = scalarIds[firstString];
    if (fieldId !== undefined) {
      commands.push({
        kind: 'addRule',
        rule: {
          ruleId: 'r_0',
          kind: 'validate',
          scope: 'field',
          fieldId,
          evaluateOn: 'client',
          severity: 'block',
          expression: { mode: 'advanced', source: `${fieldId} != 'bad'` },
          message: 'Enter another value',
        },
      });
    }
  }

  if (parts.title !== undefined) {
    commands.push({ kind: 'setDocumentTitle', text: parts.title });
  }
  if (parts.edit) {
    const fieldId = scalarIds[0];
    if (fieldId !== undefined) {
      commands.push({
        kind: 'editField',
        fieldId,
        field: {
          descriptionKey: `field.${fieldId}.description`,
          placeholderKey: `field.${fieldId}.placeholder`,
          annotations: { pii: false, sectionId: 'identity', mergeClass: 'LATEST' },
        },
      });
    }
  }
  if (parts.context) {
    commands.push({
      kind: 'setContextRoot',
      root: { path: 'site', primitive: 'string' },
    });
  }
  if (parts.pin) {
    commands.push({ kind: 'pinDataset', tableId: 't_price', tableVersion: 3 });
  }
  if (parts.locales) {
    commands.push({ kind: 'setLocales', locales: ['en', 'fr'], defaultLocale: 'en' });
  }
  if (parts.onHide !== undefined) {
    commands.push({ kind: 'setOnHide', onHide: parts.onHide });
  }
  if (parts.version !== undefined) {
    commands.push({ kind: 'setSchemaVersion', schemaVersion: parts.version });
  }
  return commands;
}

/** One generated script: field order, container shape and document members all vary. */
export const builderScriptArbitrary: fc.Arbitrary<readonly AuthoringCommand[]> = fc
  .record({
    scalars: fc.array(fc.constantFrom(...BLUEPRINTS), { minLength: 1, maxLength: 4 }),
    record: fc.boolean(),
    recordMembers: fc.array(fc.constantFrom(...BLUEPRINTS), { minLength: 1, maxLength: 2 }),
    array: fc.boolean(),
    naturalKey: fc.boolean(),
    arrayMembers: fc.array(fc.constantFrom(...BLUEPRINTS), { minLength: 1, maxLength: 2 }),
    title: fc.option(fc.string({ minLength: 1, maxLength: 24, unit: 'grapheme' }), {
      nil: undefined,
    }),
    onHide: fc.option(fc.constantFrom('preserve' as const, 'exclude' as const), {
      nil: undefined,
    }),
    version: fc.option(fc.integer({ min: 2, max: 6 }), { nil: undefined }),
    declaration: fc.boolean(),
    rule: fc.boolean(),
    edit: fc.boolean(),
    context: fc.boolean(),
    pin: fc.boolean(),
    locales: fc.boolean(),
  })
  .map(scriptOf);
