import { describe, expect, it } from 'vitest';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledSchema,
  FormFieldState,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * Declared media constraints are a decided, blocking fact, `MODEL-2.1.20`.
 *
 * The wire reader guarantees the `media_ref` shape and nothing about its domain. The field
 * declaration states which media types and which byte range it accepts, and the derived state
 * checks a single capture and every element of an array against that declaration. A refused
 * capture blocks with the limit and the offending value; an unreadable one states `undetermined`
 * and exposes neither.
 */

const OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

const LIMITS = { accept: ['image/*'], maxBytes: 5_000_000 } as const;

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_photo',
    primitive: 'media_ref',
    control: 'media_capture',
    ...LIMITS,
  },
  {
    fieldId: 'f_bundle',
    primitive: 'array',
    control: 'tags',
    items: { primitive: 'media_ref' },
    rowKey: { mode: 'assigned' },
    ...LIMITS,
  },
];

const COMPILED: CompiledSchema = {
  schemaId: 'media_constraints',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
};

/** One canonical media record, with a digest and identifier the wire admits. */
function media(mime: string, byteSize: number, suffix = '1'): WireValue {
  return {
    id: `m_${suffix}`,
    sha256: suffix.repeat(64).slice(0, 64),
    mime,
    byteSize,
    tags: [],
    status: 'CAPTURED',
  };
}

function stateOf(values: Readonly<Record<string, unknown>>, overlay: AccessOverlay = OVERLAY) {
  return describeFormState(COMPILED, { values, overlay });
}

function fieldOf(fields: readonly FormFieldState[], fieldId: string): FormFieldState {
  const field = fields.find((candidate) => candidate.fieldId === fieldId);
  if (field === undefined) throw new Error(`the derived state carries no ${fieldId}`);
  return field;
}

describe('a single captured media_ref', () => {
  it('blocks a 10 MB application/zip against image/* and a 5 MB ceiling', () => {
    const tenMegabytes = 10 * 1024 * 1024;
    const state = stateOf({ f_photo: media('application/zip', tenMegabytes) });
    expect(fieldOf(state.fields, 'f_photo').media).toEqual({
      kind: 'violated',
      violations: [
        { kind: 'accept', mime: 'application/zip', limit: ['image/*'] },
        { kind: 'maxBytes', byteSize: tenMegabytes, limit: 5_000_000 },
      ],
    });
    // The blockers name the field, the limit and the offending value, so a host can write the
    // sentence without re-reading the record.
    expect(state.blockers).toEqual([
      {
        kind: 'media',
        fieldId: 'f_photo',
        member: 'accept',
        limit: ['image/*'],
        value: 'application/zip',
      },
      {
        kind: 'media',
        fieldId: 'f_photo',
        member: 'maxBytes',
        limit: 5_000_000,
        value: tenMegabytes,
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
    expect(state.ready).toBe(false);
  });

  it('passes a compliant image within the ceiling', () => {
    const state = stateOf({ f_photo: media('image/jpeg', 1_000_000) });
    expect(fieldOf(state.fields, 'f_photo').media).toEqual({ kind: 'within' });
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('treats an absent capture and the authored null as no capture to constrain', () => {
    for (const values of [{}, { f_photo: null }]) {
      const state = stateOf(values);
      expect(fieldOf(state.fields, 'f_photo').media).toEqual({ kind: 'within' });
      expect(state.blockers).toEqual([]);
    }
  });

  it('states undetermined and exposes no size when the value is unreadable', () => {
    const overlay: AccessOverlay = {
      ...OVERLAY,
      rules: [{ kind: 'exact', match: 'f_photo', access: 'masked' }],
    };
    const state = stateOf({ f_photo: media('application/zip', 10 * 1024 * 1024) }, overlay);
    const photo = fieldOf(state.fields, 'f_photo');
    expect(photo.value.kind).toBe('withheld');
    expect(photo.media).toEqual({ kind: 'undetermined' });
    expect(state.blockers).toEqual([]);
  });

  it('blocks a capture below minBytes', () => {
    const compiled: CompiledSchema = {
      ...COMPILED,
      fields: [
        { fieldId: 'f_photo', primitive: 'media_ref', control: 'media_capture', minBytes: 1024 },
      ],
    };
    const state = describeFormState(compiled, {
      values: { f_photo: media('image/png', 100) },
      overlay: OVERLAY,
    });
    expect(state.blockers).toEqual([
      { kind: 'media', fieldId: 'f_photo', member: 'minBytes', limit: 1024, value: 100 },
    ]);
  });
});

describe('a media_ref member of an array', () => {
  const ROW_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_att', primitive: 'media_ref', control: 'media_capture', ...LIMITS },
      ],
    },
  ];

  const ROW_COMPILED: CompiledSchema = { ...COMPILED, fields: ROW_FIELDS };

  function rowsState(attachment: WireValue) {
    return describeFormState(ROW_COMPILED, {
      values: { f_rows: [{ f_key: 'job-1', f_att: attachment }] },
      overlay: OVERLAY,
    });
  }

  it('blocks a capture the member declaration refuses, naming the row', () => {
    const state = rowsState(media('application/zip', 10 * 1024 * 1024));
    const attachment = fieldOf(state.fields, 'f_att');
    expect(attachment.rows?.[0]?.media).toEqual({
      kind: 'violated',
      violations: [
        { kind: 'accept', mime: 'application/zip', limit: ['image/*'] },
        { kind: 'maxBytes', byteSize: 10 * 1024 * 1024, limit: 5_000_000 },
      ],
    });
    // The blocker names the member and the row that holds the capture, so a summary can paint
    // the row instead of a form-level sentence with nowhere to point.
    expect(state.blockers).toEqual([
      {
        kind: 'media',
        fieldId: 'f_att',
        member: 'accept',
        limit: ['image/*'],
        value: 'application/zip',
        rowKey: 'job-1',
      },
      {
        kind: 'media',
        fieldId: 'f_att',
        member: 'maxBytes',
        limit: 5_000_000,
        value: 10 * 1024 * 1024,
        rowKey: 'job-1',
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('submits a legal row and leaves a legal capture within', () => {
    const state = rowsState(media('image/png', 1_000));
    expect(fieldOf(state.fields, 'f_att').rows?.[0]?.media).toEqual({ kind: 'within' });
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });
});

describe('an array of captured media_ref', () => {
  it('blocks when one element is over the ceiling, naming that element', () => {
    const state = stateOf({
      f_bundle: [media('image/jpeg', 1_000_000, '1'), media('image/png', 6_000_000, '2')],
    });
    expect(fieldOf(state.fields, 'f_bundle').media).toEqual({
      kind: 'violated',
      violations: [{ kind: 'maxBytes', byteSize: 6_000_000, limit: 5_000_000, index: 1 }],
    });
    expect(state.blockers).toEqual([
      {
        kind: 'media',
        fieldId: 'f_bundle',
        member: 'maxBytes',
        limit: 5_000_000,
        value: 6_000_000,
        index: 1,
      },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('passes when every element is admitted', () => {
    const state = stateOf({
      f_bundle: [media('image/jpeg', 1_000_000, '1'), media('image/png', 2_000_000, '2')],
    });
    expect(fieldOf(state.fields, 'f_bundle').media).toEqual({ kind: 'within' });
    expect(state.blockers).toEqual([]);
  });
});

/** The audio extensions a phone or a field recorder produces, and the type each one denotes. */
const AUDIO_EXTENSIONS = [
  ['.aac', 'audio/aac'],
  ['.flac', 'audio/flac'],
  ['.m4a', 'audio/mp4'],
  ['.ogg', 'audio/ogg'],
  ['.opus', 'audio/opus'],
] as const;

describe('an audio capture declared by extension', () => {
  const AUDIO: CompiledSchema = {
    ...COMPILED,
    fields: [
      {
        fieldId: 'f_voice',
        primitive: 'media_ref',
        control: 'media_capture',
        accept: AUDIO_EXTENSIONS.map(([extension]) => extension),
        minBytes: 1024,
        maxBytes: 5_000_000,
      },
    ],
  };

  function audioState(value: WireValue) {
    return describeFormState(AUDIO, { values: { f_voice: value }, overlay: OVERLAY });
  }

  it.each(AUDIO_EXTENSIONS)('admits what %s denotes (%s)', (_extension, mime) => {
    const state = audioState(media(mime, 2048));
    expect(fieldOf(state.fields, 'f_voice').media).toEqual({ kind: 'within' });
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('blocks a media type no declared extension denotes', () => {
    // `.m4a` denotes `audio/mp4`, so a video with the same subtype is not the type the extension
    // names and an extension entry stays an exact match rather than a subtype guess.
    const state = audioState(media('video/mp4', 2048));
    expect(state.blockers).toEqual([
      {
        kind: 'media',
        fieldId: 'f_voice',
        member: 'accept',
        limit: AUDIO_EXTENSIONS.map(([extension]) => extension),
        value: 'video/mp4',
      },
    ]);
  });

  it('blocks a capture outside the byte ceilings whatever its type', () => {
    const small = audioState(media('audio/opus', 100));
    expect(fieldOf(small.fields, 'f_voice').media).toEqual({
      kind: 'violated',
      violations: [{ kind: 'minBytes', byteSize: 100, limit: 1024 }],
    });
    const large = audioState(media('audio/flac', 6_000_000));
    expect(fieldOf(large.fields, 'f_voice').media).toEqual({
      kind: 'violated',
      violations: [{ kind: 'maxBytes', byteSize: 6_000_000, limit: 5_000_000 }],
    });
  });

  it('admits every audio type when the declaration states only audio/*', () => {
    const wildcard: CompiledSchema = {
      ...COMPILED,
      fields: [
        {
          fieldId: 'f_voice',
          primitive: 'media_ref',
          control: 'media_capture',
          accept: ['audio/*'],
        },
      ],
    };
    for (const [, mime] of AUDIO_EXTENSIONS) {
      const state = describeFormState(wildcard, {
        values: { f_voice: media(mime, 2048) },
        overlay: OVERLAY,
      });
      expect(fieldOf(state.fields, 'f_voice').media, mime).toEqual({ kind: 'within' });
    }
  });
});
