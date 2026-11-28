import { FIXTURES, readArtifact, readVector } from '@azx-pbc/example-shared/fixtures';
import type { FixtureSource } from '@azx-pbc/example-shared/fixtures';
import type { RenderTranslate } from '@azx-pbc/axiom-react';
import { formatCatalogueMessage } from '@azx-pbc/axiom-runtime/messages';
import {
  readArtifact as admitCompiledArtifact,
  toWireValue,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledField,
  CompiledSchema,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * The committed business-process fixtures, read through the repository's fixture door.
 *
 * These are the same compiled artifacts the served example evaluates, so a capability story is
 * the document a reviewer would see in the product rather than a hand-built approximation.
 * `@azx-pbc/example-shared/fixtures` is the private example package's public entry; the Axiom
 * packages themselves are reached through their own `exports` maps.
 */

/** One committed fixture by the name its directory publishes. */
export function fixtureNamed(name: string): FixtureSource {
  const fixture = FIXTURES.find((entry) => entry.name === name);
  if (fixture === undefined) {
    throw new Error(`no committed fixture is named ${JSON.stringify(name)}`);
  }
  return fixture;
}

/** The compiled artifact of one committed fixture. */
export function artifactNamed(name: string): CompiledSchema {
  return readArtifact(fixtureNamed(name).artifact, name);
}

/** Admits one committed story artifact JSON through the runtime's own door. */
export function admitStoryArtifact(raw: unknown, name: string): CompiledSchema {
  const admission = admitCompiledArtifact(raw);
  if (!admission.ok) {
    throw new Error(
      `${name}: the committed artifact is refused at ${admission.refusal.path}: ${admission.refusal.detail}`,
    );
  }
  return admission.artifact;
}

/** The starting record one fixture's vector commits to, narrowed by the runtime's wire door. */
export function startingValues(name: string, artifact: CompiledSchema): WireRecord {
  const fixture = fixtureNamed(name);
  const vector = readVector(fixture.vector, `${name}.vector.json`);
  return wireValuesOf(artifact, vector.input.values);
}

/** The fixture's declared record, with every raw member put through the wire contract. */
export function wireValuesOf(
  artifact: CompiledSchema,
  source: Readonly<Record<string, unknown>>,
): WireRecord {
  const wire: Record<string, WireValue> = {};
  for (const field of artifact.fields) {
    const raw = source[field.fieldId];
    if (raw === undefined) continue;
    try {
      wire[field.fieldId] = toWireValue(raw, `$.values.${field.fieldId}`, wireDeclarationOf(field));
    } catch {
      // A story is a review surface, not an admission gate: a vector member the wire contract
      // refuses is left out, and the story shows the rest of the declared record.
    }
  }
  return wire;
}

/** Every declared field, a repeating record's members included. */
export function visitFields(
  fields: readonly CompiledField[],
  visit: (field: CompiledField) => void,
): void {
  for (const field of fields) {
    visit(field);
    if (field.fields !== undefined) visitFields(field.fields, visit);
  }
}

/** The access a host that means the form to be editable grants every declared field. */
export function editableAccess(artifact: CompiledSchema): readonly AccessEntry[] {
  const entries: AccessEntry[] = [];
  visitFields(artifact.fields, (field) => {
    entries.push({ fieldId: field.fieldId, access: 'read_write' });
  });
  return entries;
}

/** The host's stand-in for every masked value; it is never derived from the value or its length. */
const MASKED_TEXT = '••••';

/** One mask answer per declared field, applied only where the access is `masked`. */
export function maskedDisplayOf(artifact: CompiledSchema): Readonly<Record<string, string>> {
  const display: Record<string, string> = {};
  visitFields(artifact.fields, (field) => {
    display[field.fieldId] = MASKED_TEXT;
  });
  return display;
}

/** A canonical scalar an ICU message argument may interpolate. */
type MessageParam = string | number | boolean;

/** The scalar members of a wire record, as message arguments. */
function messageParamsOf(
  params: Readonly<Record<string, WireValue>> | undefined,
): Readonly<Record<string, MessageParam>> {
  const scalars: Record<string, MessageParam> = {};
  for (const [name, value] of Object.entries(params ?? {})) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      scalars[name] = value;
    }
  }
  return scalars;
}

/**
 * A compiled artifact's own message catalogue, rendered for one locale.
 *
 * `formatCatalogueMessage` is the runtime's renderer: it selects the catalogue entry the
 * requested tag resolves to and folds the compiled ICU AST with the vendored plural registry.
 * The fallback covers a story-only control schema whose entries are plain strings, which the
 * runtime deliberately never parses.
 */
export function translateFor(schema: CompiledSchema, locale: string): RenderTranslate {
  return (key, params) => {
    const entries = schema.messages?.[key];
    const entry = entries?.[locale] ?? entries?.[schema.defaultLocale ?? 'en'];
    try {
      return formatCatalogueMessage(schema, key, locale, messageParamsOf(params));
    } catch {
      if (typeof entry === 'string') return entry;
      return entry?.source ?? key;
    }
  };
}
