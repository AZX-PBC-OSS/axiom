import { describe, expect, it } from 'vitest';
import { formCopy } from '@azx-pbc/axiom-web';

/**
 * The host's own sentence for a media blocker, `MODEL-2.1.20`.
 *
 * A media constraint carries no artifact message by design: the blocker states the field, the
 * limit and the offending value, and the host writes the words. The catalogue is where those
 * words live, so the sentence is asserted here rather than in the adapter that only forwards it.
 */
describe('the host media sentence', () => {
  const copy = formCopy('en');

  it('names the field, the admitted media types and the offending type', () => {
    expect(
      copy.mediaConstraint('Photo', 'accept', ['image/jpeg', 'image/png'], 'application/zip'),
    ).toBe('Photo takes JPEG images or PNG images. The file is a ZIP file.');
  });

  it('names a type a person reads rather than its wire spelling', () => {
    expect(copy.mediaTypeName('image/jpeg')).toBe('a JPEG image');
    expect(copy.mediaTypeName('application/zip')).toBe('a ZIP file');
    expect(copy.mediaTypeName('application/x-unknown')).toBe('a type this field does not take');
    expect(copy.mediaTypeName('application/xml')).toBe('an XML file');
    // An initialism spoken with a leading vowel sound takes `an`, not the letter's spelling.
    expect(copy.mediaTypeName('audio/mpeg')).toBe('an MP3 audio file');
    expect(copy.mediaTypeName('image/svg+xml')).toBe('an SVG image');
  });

  it('keeps the vowel-letter article for a capitalised word name', () => {
    // A name the table spells as a word is read as a word, so its first letter decides: the
    // initialism rule alone would drop the `i` and send every one of these back to `a`.
    expect(copy.mediaTypeName('audio/opus')).toBe('an Opus audio file');
    expect(copy.mediaTypeName('audio/ogg')).toBe('an Ogg audio file');
    expect(copy.mediaTypeName('audio/aac')).toBe('an AAC audio file');
    expect(copy.mediaTypeName('image/avif')).toBe('an AVIF image');
    expect(copy.mediaTypeName('application/vnd.ms-excel')).toBe('an Excel file');
    // A consonant sound keeps `a`, whichever way the name is spelled.
    expect(copy.mediaTypeName('audio/wav')).toBe('a WAV audio file');
    expect(copy.mediaTypeName('audio/flac')).toBe('a FLAC audio file');
    expect(copy.mediaTypeName('video/quicktime')).toBe('a QuickTime video');
  });

  it('speaks the row name it is given and never inspects its spelling', () => {
    // The runtime decides whether a key is a name; a key that merely looks generated is still
    // spoken here, so a regex over the key's spelling cannot creep back into the catalogue.
    expect(copy.required('Amount', 'row_1')).toBe('Amount in row_1 is required');
    expect(copy.notAnswered('Amount', 'row_1')).toBe('Amount in row_1 still needs an answer.');
    expect(copy.rowKey('Amount', 'row_1')).toBe(
      'Amount: another row already uses row_1. Pick a different one.',
    );
    expect(copy.rowKey('Amount')).toBe(
      'Amount: two rows share the same key. Change one so each row is distinct.',
    );
  });

  it('states the offending size and the limit in the same units', () => {
    expect(copy.mediaConstraint('Photo', 'maxBytes', 5_000_000, 12_000_000)).toBe(
      'Photo is 12 MB; the limit is 5 MB.',
    );
    expect(copy.mediaConstraint('Photo', 'minBytes', 5_000, 2_000)).toBe(
      'Photo is 2 KB; the minimum is 5 KB.',
    );
  });
});
