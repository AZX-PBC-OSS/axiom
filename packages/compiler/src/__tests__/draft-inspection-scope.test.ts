import { describe, expect, it } from 'vitest';
import { stringify as stringifyYaml } from 'yaml';
import { inspectSchemaDocument, inspectYamlDocument } from '@azx-pbc/axiom-compiler';
import type { Inspection } from '@azx-pbc/axiom-compiler';

/**
 * The two readings of one document's closed shape.
 *
 * The compiler's own reading is the artifact's: every reason a document is not one the closed
 * metaschema admits stops the walk, because the semantic passes cannot read a tree the metaschema
 * refused. The authoring store's reading is the draft's: its opening state has no declarations, so
 * the document-level `fields` `minItems` is reported and the walk continues, and the author gets
 * the verdict for what they wrote rather than a stop that says only "not finished".
 *
 * These cases pin the boundary between the two. A scope that stopped at nothing would report a
 * document it cannot read; one that stopped at everything would leave a started draft unnamed.
 */

/** The document a started store holds: the members every draft states, and no declaration. */
const BLANK = {
  schemaId: 'untitled_form',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [],
  layout: [],
  messages: {},
  locales: ['en'],
  defaultLocale: 'en',
};

/** One declaration, so the walk has a field whose label resolves. */
const DECLARED = {
  schemaId: 'draft_scope',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_name', primitive: 'string', control: 'text', labelKey: 'f_name.label' }],
  layout: [],
  messages: { 'f_name.label': { en: 'Name' } },
  locales: ['en'],
  defaultLocale: 'en',
};

function codesOf(inspection: Inspection): readonly string[] {
  return inspection.ok ? [] : inspection.diagnostics.map((entry) => entry.code);
}

function pathsOf(inspection: Inspection): readonly string[] {
  return inspection.ok ? [] : inspection.diagnostics.map((entry) => entry.path);
}

/** The shape reasons the walk stated, whether or not it stopped at them. */
function shapeOf(inspection: Inspection): readonly string[] {
  return inspection.ok ? [] : inspection.closedShape.map((entry) => entry.path);
}

describe('the draft inspection scope', () => {
  it('stops at an empty declaration list in the compile’s own reading', () => {
    const inspection = inspectSchemaDocument(JSON.stringify(BLANK));

    expect(inspection.ok).toBe(false);
    expect(codesOf(inspection)).toEqual(['SCHEMA_INVALID']);
    expect(pathsOf(inspection)).toEqual(['$.fields']);
  });

  it('reports the empty declaration list and keeps walking for a draft', () => {
    const titled = { ...BLANK, titleKey: 'form.title' };
    const inspection = inspectSchemaDocument(JSON.stringify(titled), 'draft');

    expect(inspection.ok).toBe(false);
    expect(codesOf(inspection)).toEqual(['SCHEMA_INVALID', 'UNRESOLVED_MESSAGE_KEY']);
    expect(pathsOf(inspection)).toEqual(['$.fields', '$.titleKey']);
    // The reason a started draft earns is still reported as a shape reason.
    expect(shapeOf(inspection)).toEqual(['$.fields']);
  });

  it('reports no semantic finding the stopped walk could not have read', () => {
    const titled = { ...BLANK, titleKey: 'form.title' };
    const inspection = inspectSchemaDocument(JSON.stringify(titled));

    expect(codesOf(inspection)).not.toContain('UNRESOLVED_MESSAGE_KEY');
  });

  it('still stops at any other shape reason, naming it beside the empty list', () => {
    const older = { ...BLANK, schemaVersion: 0, titleKey: 'form.title' };
    const inspection = inspectSchemaDocument(JSON.stringify(older), 'draft');

    expect(inspection.ok).toBe(false);
    expect(pathsOf(inspection)).toEqual(expect.arrayContaining(['$.schemaVersion', '$.fields']));
    expect(codesOf(inspection)).not.toContain('UNRESOLVED_MESSAGE_KEY');
  });

  it('still stops at a member the metaschema does not admit', () => {
    const foreign = { ...BLANK, unexpectedMember: true, titleKey: 'form.title' };
    const inspection = inspectSchemaDocument(JSON.stringify(foreign), 'draft');

    expect(inspection.ok).toBe(false);
    expect(pathsOf(inspection)).toContain('$.unexpectedMember');
    expect(codesOf(inspection)).not.toContain('UNRESOLVED_MESSAGE_KEY');
  });

  it('reads a document whose shape holds the same way in either scope', () => {
    const titled = { ...DECLARED, titleKey: 'form.title' };
    const text = JSON.stringify(titled);

    const artifact = inspectSchemaDocument(text);
    const draft = inspectSchemaDocument(text, 'draft');

    expect(codesOf(draft)).toEqual(codesOf(artifact));
    expect(pathsOf(draft)).toEqual(pathsOf(artifact));
    expect(codesOf(draft)).toEqual(['UNRESOLVED_MESSAGE_KEY']);
  });

  it('reads YAML through the same scope', () => {
    const titled = { ...BLANK, titleKey: 'form.title' };
    const text = stringifyYaml(titled);

    expect(codesOf(inspectYamlDocument(text))).toEqual(['SCHEMA_INVALID']);
    expect(codesOf(inspectYamlDocument(text, 'draft'))).toEqual([
      'SCHEMA_INVALID',
      'UNRESOLVED_MESSAGE_KEY',
    ]);
  });
});

describe('the tree a refusal carries', () => {
  // One anchor and one alias: the tree handed back can only be the compiler's own reader's.
  const ALIASED = [
    'schemaId: untitled_form',
    'schemaVersion: 1',
    'exprVersion: 1',
    'fields: []',
    'layout: []',
    'messages:',
    "  'form.title': &title",
    '    en: Untitled',
    "  'form.subtitle': *title",
    "locales: ['en']",
    'defaultLocale: en',
  ].join('\n');

  it('hands a draft refusal the tree the walk read, in both spellings', () => {
    const fromJson = inspectSchemaDocument(JSON.stringify(BLANK), 'draft');
    const fromYaml = inspectYamlDocument(ALIASED, 'draft');

    expect(fromJson.ok).toBe(false);
    expect(fromYaml.ok).toBe(false);
    if (fromJson.ok || fromYaml.ok) return;
    expect(fromJson.tree).toEqual(BLANK);
    expect(fromYaml.tree).toEqual({
      ...BLANK,
      messages: { 'form.title': { en: 'Untitled' }, 'form.subtitle': { en: 'Untitled' } },
    });
  });

  it('hands no tree to the compile’s own reading, nor to a refused ingestion', () => {
    const artifact = inspectSchemaDocument(JSON.stringify(BLANK));
    const unreadable = inspectYamlDocument('a: 1\na: 2\n', 'draft');

    expect(artifact.ok).toBe(false);
    expect(unreadable.ok).toBe(false);
    if (artifact.ok || unreadable.ok) return;
    // Ingestion's own refusal, so the case is the one it claims to be rather than any refusal.
    expect(codesOf(unreadable)).toEqual(['YAML_INGEST_ERROR']);
    expect(artifact.tree).toBeUndefined();
    expect(unreadable.tree).toBeUndefined();
  });
});
