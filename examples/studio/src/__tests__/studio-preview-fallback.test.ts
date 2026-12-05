import { describe, expect, it } from 'vitest';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { openDraft } from '../studio/authoring.js';
import { lastBuiltSchema } from '../studio/preview.js';
import { buildDraft } from '../studio/publish.js';

/**
 * The artifact a draft that stops building keeps showing.
 *
 * The preview pane promises "the last version that built", so the answer belongs to one editing
 * session: the artifact a session built is what its own later, unbuildable documents fall back to,
 * and another session opening the same form must not inherit it. These cases state that contract
 * directly, including the miss, because a fallback that answers for the wrong session paints one
 * document's form under another document's notice.
 */

/** One question, complete in its only language, so the build succeeds. */
function documentAt(schemaVersion: number): AuthoringDocument {
  return {
    schemaId: 'preview_fallback',
    schemaVersion,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.note' }],
    layout: [{ kind: 'field', fieldId: 'f_note' }],
    messages: { 'field.note': { en: 'Note' } },
  };
}

/** The strict artifact of one document, as the publish gate would build it. */
function built(schemaVersion: number): CompiledSchema {
  const result = buildDraft(documentAt(schemaVersion));
  if (!result.ok) throw new Error('the preview fallback fixture did not build');
  return result.schema;
}

describe('the preview fallback', () => {
  it('answers with the artifact its own session built', () => {
    const session = openDraft(documentAt(1));
    const artifact = built(1);

    expect(lastBuiltSchema(session, artifact)).toBe(artifact);
    // A document that does not build asks for the session's own last artifact.
    expect(lastBuiltSchema(session, undefined)).toBe(artifact);
  });

  it('does not answer for a session that has built nothing', () => {
    const builder = openDraft(documentAt(1));
    lastBuiltSchema(builder, built(1));

    const other = openDraft(documentAt(1));
    expect(lastBuiltSchema(other, undefined)).toBeUndefined();
  });

  it('keeps the later build of a session over the earlier one', () => {
    const session = openDraft(documentAt(1));
    const first = built(1);
    const second = built(2);

    lastBuiltSchema(session, first);
    lastBuiltSchema(session, second);

    expect(lastBuiltSchema(session, undefined)).toBe(second);
  });
});
