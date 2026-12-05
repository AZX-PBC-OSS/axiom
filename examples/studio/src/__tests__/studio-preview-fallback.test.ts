import { describe, expect, it } from 'vitest';
import { compilePreview } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, PreviewSuccess } from '@azx-pbc/axiom-builder';
import { openDraft } from '../studio/authoring.js';
import { lastCompiledPreview } from '../studio/preview.js';

/**
 * The preview a draft that stops compiling keeps showing.
 *
 * The pane promises "the last version that compiled", so the answer belongs to one editing
 * session: the preview a session compiled is what its own later, uncompilable documents fall back
 * to, and another session opening the same form must not inherit it. These cases state that
 * contract directly, including the miss, because a fallback that answers for the wrong session
 * paints one document's form under another document's notice.
 */

/** One question, complete in its only language, so every compile admits it. */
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

/** One document's preview, which the fixture admits. */
function previewOf(schemaVersion: number): PreviewSuccess {
  const preview = compilePreview(documentAt(schemaVersion));
  if (!preview.ok) throw new Error('the preview fallback fixture produced no preview');
  return preview;
}

describe('the last preview a session compiled', () => {
  it('answers with the preview its own session compiled', () => {
    const session = openDraft(documentAt(1));
    const preview = previewOf(1);

    expect(lastCompiledPreview(session, preview)).toBe(preview);
    // A document that does not compile asks for the session's own last preview.
    expect(lastCompiledPreview(session, undefined)).toBe(preview);
  });

  it('does not answer for a session that has compiled nothing', () => {
    const builder = openDraft(documentAt(1));
    lastCompiledPreview(builder, previewOf(1));

    const other = openDraft(documentAt(1));
    expect(lastCompiledPreview(other, undefined)).toBeUndefined();
  });

  it('keeps the later preview of a session over the earlier one', () => {
    const session = openDraft(documentAt(1));
    const first = previewOf(1);
    const second = previewOf(2);

    lastCompiledPreview(session, first);
    lastCompiledPreview(session, second);

    expect(lastCompiledPreview(session, undefined)).toBe(second);
  });
});
