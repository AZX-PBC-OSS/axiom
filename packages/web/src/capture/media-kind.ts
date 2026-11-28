/**
 * Which live capture sources a declaration admits.
 *
 * A `media_capture` declaration says what value it holds, not what the file is called and not
 * which sensor produced it. `accept` is the one fact that narrows the canvas: `image/*` is a
 * photo, `audio/*` is a recording, `video/*` is a recording with a picture. A declaration with no
 * `accept` admits any of them, so the panel offers each source and the file picker rather than
 * guessing from the field's name.
 */
import { MEDIA_EXTENSION_TYPES } from '@azx-pbc/axiom-runtime';

/** The capture sources a media panel can offer. */
export type CaptureMediaKind = 'image' | 'audio' | 'video' | 'file';

/** The media type one `accept` entry denotes, resolving an extension through the closed table. */
function typeOf(entry: string): string {
  const lower = entry.toLowerCase();
  return lower.startsWith('.') ? (MEDIA_EXTENSION_TYPES.get(lower) ?? '') : lower;
}

/** Whether an entry denotes a kind. */
function admits(entry: string, kind: CaptureMediaKind): boolean {
  const type = typeOf(entry);
  if (kind === 'file') return type !== '' && !/^(image|audio|video)\//u.test(type);
  return type === `${kind}/*` || type.startsWith(`${kind}/`);
}

/**
 * The kinds a declaration admits, in the order the panel offers them.
 *
 * No `accept` means every kind; a declaration that admits only documents gets the file picker
 * alone. The file picker is offered beside every live source in both cases.
 */
export function captureKinds(accept: readonly string[] | undefined): readonly CaptureMediaKind[] {
  if (accept === undefined || accept.length === 0) {
    return ['image', 'audio', 'video', 'file'];
  }
  const kinds: CaptureMediaKind[] = [];
  for (const kind of ['image', 'audio', 'video'] as const) {
    if (accept.some((entry) => admits(entry, kind))) kinds.push(kind);
  }
  kinds.push('file');
  return kinds;
}

/** Whether a kind has a live source (image, audio and video do; a document does not). */
export function hasLiveSource(kind: CaptureMediaKind): kind is 'image' | 'audio' | 'video' {
  return kind !== 'file';
}

/** The `accept` attribute a file input states for one kind. */
export function fileAccept(
  kind: CaptureMediaKind,
  accept: readonly string[] | undefined,
): string | undefined {
  if (accept !== undefined && accept.length > 0) return accept.join(',');
  return kind === 'file' ? undefined : `${kind}/*`;
}

/** The noun a sentence uses for a kind: `photo`, `audio recording`, `video` or `file`. */
export function kindNoun(kind: CaptureMediaKind, plural = false): string {
  switch (kind) {
    case 'image':
      return plural ? 'photos' : 'photo';
    case 'audio':
      return plural ? 'audio recordings' : 'audio recording';
    case 'video':
      return plural ? 'videos' : 'video';
    case 'file':
      return plural ? 'files' : 'file';
  }
}
