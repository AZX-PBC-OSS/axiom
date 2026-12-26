import { serializeDocument } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, AuthoringRefusal } from '@azx-pbc/axiom-builder';
import { readSourceDocument } from '@azx-pbc/axiom-builder/source';
import type { SourceFormat, SourceProblem } from '@azx-pbc/axiom-builder/source';
import { stringify as stringifyYaml } from 'yaml';
import type { DraftSession } from './session.js';

export { readSourceDocument, readSourceDocument as readSource };
export type { SourceFormat, SourceProblem, SourceRead } from '@azx-pbc/axiom-builder/source';

/** One builder refusal as the source panel states it. */
function problemOfRefusal(refusal: AuthoringRefusal): SourceProblem {
  return {
    code: refusal.code,
    path: refusal.path,
    detail: refusal.detail,
    repair: refusal.repair,
  };
}

/**
 * The studio's source handling over the builder's source door.
 *
 * Reading text into a draft is the builder's published door, `readSourceDocument`, re-exported
 * here as `readSource` so the panel and its tests exercise the same admission a host imports.
 * This module adds what only a studio needs: applying a read draft to a session in one history
 * boundary, and presenting the draft back as editable text.
 */

/** What applying source text did. */
export type SourceApply =
  { readonly ok: true } | { readonly ok: false; readonly problems: readonly SourceProblem[] };

/**
 * Reads source text and, where it is a document, opens it as the draft in one undo step.
 *
 * The text is read first and nothing is written when it is refused, so an invalid paste leaves
 * the draft exactly as it was, byte for byte, because no command ran. A valid one is a single
 * history boundary: one undo returns to the state the author was looking at.
 */
export function applySource(
  session: DraftSession,
  text: string,
  format: SourceFormat,
): SourceApply {
  const read = readSourceDocument(text, format);
  if (!read.ok) return { ok: false, problems: read.problems };
  const replaced = session.replace(read.document);
  return replaced.ok ? { ok: true } : { ok: false, problems: [problemOfRefusal(replaced.refusal)] };
}

/**
 * The draft as an author reads it, in one presentation spelling.
 *
 * Identity stays `serializeDocument`'s canonical RFC 8785 text: hashes, revisions and digests are
 * taken over those bytes and must never move because a panel prettified them. This is the other
 * question, what a person looks at, and it is derived from the canonical text, which is the one
 * ordered view of a document: JSON is that tree indented two spaces with a closing newline, and
 * YAML is the `yaml` package's own rendering of the same tree, so both spellings carry the same
 * member order on every run.
 */
export function sourceText(document: AuthoringDocument, format: SourceFormat): string {
  const value: unknown = JSON.parse(serializeDocument(document));
  return format === 'json' ? `${JSON.stringify(value, null, 2)}\n` : stringifyYaml(value);
}
