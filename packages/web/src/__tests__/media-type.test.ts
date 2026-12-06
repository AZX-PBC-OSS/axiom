import { describe, expect, it } from 'vitest';
import { formCopy, friendlyMediaType, mediaDisplayLine, mediaLine } from '@azx-pbc/axiom-web';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import {
  isKnownMediaType,
  mediaTypeNameIn,
  mediaTypePluralIn,
  mediaTypeShortName,
} from '../format/media-type.js';

describe('unified closed media-type naming policy', () => {
  it.each([
    ['image/jpeg', 'JPEG', 'a JPEG image'],
    ['image/jpg', 'JPEG', 'a JPEG image'],
    ['image/JPG', 'JPEG', 'a JPEG image'],
    ['image/jpeg; charset=utf-8', 'JPEG', 'a JPEG image'],
    ['image/webp', 'WebP', 'a WebP image'],
    ['audio/mpeg', 'MP3', 'an MP3 audio file'],
    ['audio/mp4', 'M4A', 'an M4A audio file'],
    ['video/mp4', 'MP4', 'an MP4 video'],
    ['video/quicktime', 'QuickTime', 'a QuickTime video'],
    ['application/pdf', 'PDF', 'a PDF file'],
    ['text/plain', 'TXT', 'a plain-text file'],
    ['.m4a', 'M4A', 'an M4A audio file'],
  ] as const)(
    'maps %s consistently to short label %s and sentence %s',
    (mime, shortLabel, sentence) => {
      expect(isKnownMediaType(mime)).toBe(true);
      expect(friendlyMediaType(mime)).toBe(shortLabel);
      expect(mediaTypeShortName(mime)).toBe(shortLabel);
      expect(formCopy('en').mediaTypeName(mime)).toBe(sentence);
      expect(mediaTypeNameIn('en', mime)).toBe(sentence);
    },
  );

  it.each([
    '',
    '   ',
    'audio/x-caf',
    'application/x-unknown',
    'application/vnd.internal.secret+xml',
    'custom-token',
  ] as const)('never echoes unknown MIME spelling %j raw', (unknownMime) => {
    expect(isKnownMediaType(unknownMime)).toBe(false);
    expect(friendlyMediaType(unknownMime)).toBe('');
    expect(mediaTypeShortName(unknownMime)).toBe('');
    if (unknownMime.trim() !== '') {
      expect(mediaTypeNameIn('en', unknownMime)).toBe('a type this field does not take');
      expect(mediaTypePluralIn('en', unknownMime)).toBe('other file types');
    }
  });

  it('omits unknown types cleanly from media lines while keeping name and size', () => {
    const unnamed: WireValue = {
      id: 'm_raw_id',
      sha256: 'a'.repeat(64),
      mime: 'audio/x-caf',
      byteSize: 8192,
      tags: [],
      status: 'READY',
    };
    const named: WireValue = { ...unnamed, name: 'field-note.caf' };
    expect(mediaLine(unnamed)).toBe('8.2 KB');
    expect(mediaDisplayLine(unnamed)).toBe('8.2 KB');
    expect(mediaLine(named)).toBe('field-note.caf · 8.2 KB');
    expect(mediaLine(named)).not.toContain('m_raw_id');
    expect(mediaLine(named)).not.toContain('x-caf');
  });

  it.each(['constructor', '__proto__', 'toString'] as const)(
    'treats Object.prototype key %j as an unknown media type without leaking prototype properties',
    (key) => {
      expect(isKnownMediaType(key)).toBe(false);
      expect(mediaTypeShortName(key)).toBe('');
      expect(mediaTypeNameIn('en', key)).toBe('a type this field does not take');
      expect(mediaTypePluralIn('en', key)).toBe('other file types');

      const constraint = formCopy('en').mediaConstraint('Photo', 'accept', ['image/jpeg'], key);
      expect(constraint).toContain('a type this field does not take');
      expect(constraint).not.toContain('Object');
      expect(constraint).not.toContain('[native code]');
      expect(constraint).not.toContain('undefined');
    },
  );
});
