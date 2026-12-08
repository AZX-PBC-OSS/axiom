// @vitest-environment jsdom
import {
  FormProvider,
  UNDECIDED_VALUE_TEXT,
  renderLayout,
  seededIdFactory,
  useField,
  useFieldArray,
  useForm,
} from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import type {
  CompiledField,
  CompiledSchema,
  FieldAccess,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { ReactElement } from 'react';
import type { FormCopy } from '@azx-pbc/axiom-web';
import {
  Control,
  ErrorSummary,
  FormCopyContext,
  HostActionsContext,
  MEDIA_BYTE_BASE,
  RenderedForm,
  formCopy,
  humanSize,
  mediaDisplayLine,
  mediaLine,
} from '@azx-pbc/axiom-web';
import { message } from './compiled-message.js';

/**
 * Media capture is a host capability, and the count is the library's contract.
 *
 * The field is `media_ref[]` with `minItems: 1`, the shape `site-evidence` uses. The adapter
 * writes a reference the host returned from its picker; it never uploads or stores the bytes.
 * Attaching the first reference clears the cardinality blocker, and removing the last restores
 * it — both read from the same `useFormState` the summary paints.
 */

afterEach(cleanup);

/** The fixture's own labels, so a copy sentence names a person-readable field. */
function translate(key: string): string {
  if (key === 'l.photos') return 'Photos';
  if (key === 'l.voice') return 'Voice note';
  return key;
}

const MEDIA: WireRecord = {
  id: 'm_photo_1',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  byteSize: 4096,
  status: 'READY',
  tags: [],
};

const DOCUMENT: CompiledSchema = {
  schemaId: 'theme_media_capture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_photos',
      primitive: 'array',
      control: 'tags',
      labelKey: 'l.photos',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'media_ref' },
      minItems: 1,
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_photos', colSpan: 1 }],
    },
  ],
  messages: {
    'l.photos': { en: message('Photos') },
    'l.section': { en: message('Evidence') },
  },
};

const NESTED_MEDIA_DOCUMENT: CompiledSchema = {
  schemaId: 'nested_media_capture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_visits',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      labelKey: 'l.visits',
      fields: [
        {
          fieldId: 'f_photos',
          primitive: 'array',
          control: 'tags',
          labelKey: 'l.photos',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'media_ref' },
        },
      ],
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_visits', colSpan: 1 }],
    },
  ],
  messages: {
    'l.visits': { en: message('Visits') },
    'l.photos': { en: message('Photos') },
    'l.section': { en: message('Evidence') },
  },
};

const NATURAL_NESTED_MEDIA_DOCUMENT: CompiledSchema = {
  ...NESTED_MEDIA_DOCUMENT,
  schemaId: 'natural_nested_media_capture',
  fields: [
    {
      fieldId: 'f_visits',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_visit_id' },
      labelKey: 'l.visits',
      fields: [
        { fieldId: 'f_visit_id', primitive: 'string', control: 'text', labelKey: 'l.visit_id' },
        ...(NESTED_MEDIA_DOCUMENT.fields[0]?.fields ?? []),
      ],
    },
  ],
};

function Submit(): ReactElement {
  const form = useForm();
  return (
    <button
      type="button"
      onClick={() => {
        void form.handleSubmit(() => undefined);
      }}
    >
      Submit
    </button>
  );
}

describe('a media_ref array', () => {
  it('clears belowMin when a file is attached and restores it when the last is removed', async () => {
    render(
      <HostActionsContext.Provider value={{ captureMedia: async () => MEDIA }}>
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_photos: [] }}
          access={[{ fieldId: 'f_photos', access: 'read_write' }]}
          idFactory={seededIdFactory('media')}
          idPrefix="media"
        >
          <ErrorSummary fields={DOCUMENT.fields} translate={translate} />
          <RenderedForm fields={DOCUMENT.fields} translate={translate} />
          <Submit />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    const blocked = await screen.findByRole('alert');
    expect(blocked.textContent).toContain('at least 1 entry');

    fireEvent.click(screen.getByRole('button', { name: 'Attach file' }));
    await waitFor(() => {
      expect(document.querySelector('[data-binding="f_photos"] .ax-row')).not.toBeNull();
    });
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    // The host supplied no preview port, so the row states a glyph and the media type rather
    // than leaving an empty image frame.
    expect(
      document.querySelector('[data-binding="f_photos"] .ax-media-thumb--glyph'),
    ).not.toBeNull();
    expect(document.querySelector('[data-binding="f_photos"] .ax-media-type')?.textContent).toBe(
      'JPEG',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove Photos 1' }));
    await waitFor(() => {
      expect(document.querySelector('[data-binding="f_photos"] .ax-row')).toBeNull();
    });
    const restored = await screen.findByRole('alert');
    expect(restored.textContent).toContain('at least 1 entry');
  });

  it('previews an image from the host’s object URL and names the file line', () => {
    render(
      <HostActionsContext.Provider value={{ mediaSrc: () => 'blob:photo-1' }}>
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_photos: [MEDIA] }}
          access={[{ fieldId: 'f_photos', access: 'read_write' }]}
          idFactory={seededIdFactory('media')}
          idPrefix="media"
        >
          <RenderedForm fields={DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const image = document.querySelector<HTMLImageElement>('.ax-media-thumb');
    expect(image?.getAttribute('src')).toBe('blob:photo-1');
    expect(image?.getAttribute('alt')).toBe('');
    const line = document.querySelector('[data-binding="f_photos"] .ax-media-line');
    // The reference carries no display name, so the line states the type and size. The internal
    // storage id is never a substitute for a name, in the row or in its title.
    expect(line?.textContent).toBe('JPEG · 4.1 KB');
    expect(line?.getAttribute('title')).toBe('JPEG · 4.1 KB');
    expect(document.querySelector('[data-binding="f_photos"]')?.textContent).not.toContain(
      'm_photo_1',
    );
  });

  it('shows a host-supplied name and never falls back to the storage id', () => {
    const named: WireValue = {
      ...MEDIA,
      name: 'roof-inspection.jpg',
    };
    // The wire's closed `media_ref` carries no name, but a host can hand either helper a
    // reference it has named before writing it. The name is used when present, and the internal
    // id is never the substitute when it is absent.
    expect(mediaLine(named)).toBe('roof-inspection.jpg · JPEG · 4.1 KB');
    expect(mediaDisplayLine(named)).toBe('roof-inspection.jpg · JPEG · 4.1 KB');
    expect(mediaLine(MEDIA)).toBe('JPEG · 4.1 KB');
    expect(mediaDisplayLine(MEDIA)).toBe('JPEG · 4.1 KB');
    expect(mediaLine(MEDIA)).not.toContain('m_photo_1');
  });
});

const LIMITED: CompiledSchema = {
  ...DOCUMENT,
  schemaId: 'theme_media_limit',
  fields: [
    {
      fieldId: 'f_photos',
      primitive: 'array',
      control: 'tags',
      labelKey: 'l.photos',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'media_ref' },
      maxBytes: 1024,
    },
  ],
};

const AUDIO: WireRecord = {
  id: 'm_voice_1',
  sha256: 'b'.repeat(64),
  mime: 'audio/mp4',
  byteSize: 8192,
  status: 'READY',
  tags: [],
};

const VOICE_FIELD = {
  fieldId: 'f_voice',
  primitive: 'media_ref',
  control: 'media_capture',
  labelKey: 'l.voice',
  accept: ['.m4a'],
  maxBytes: 5_000_000,
} as const satisfies CompiledField;

const VOICE: CompiledSchema = {
  schemaId: 'theme_media_audio',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [VOICE_FIELD],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.section',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_voice', colSpan: 1 }],
    },
  ],
  messages: {
    'l.voice': { en: message('Voice note') },
    'l.section': { en: message('Audio') },
  },
};

const UNCOMMON_AUDIO: WireRecord = { ...AUDIO, mime: 'audio/x-caf' };
const WILDCARD_VOICE = {
  ...VOICE,
  schemaId: 'theme_media_uncommon_audio',
  fields: [{ ...VOICE_FIELD, accept: ['audio/*'] }],
} satisfies CompiledSchema;

function renderVoice({
  value = AUDIO,
  compiled = VOICE,
  copy = formCopy('en'),
  id = 'voice',
}: {
  readonly value?: WireRecord;
  readonly compiled?: CompiledSchema;
  readonly copy?: FormCopy;
  readonly id?: string;
} = {}) {
  return render(
    <HostActionsContext.Provider value={{ mediaSrc: () => 'blob:voice-1' }}>
      <FormCopyContext.Provider value={copy}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_voice: value }}
          access={[{ fieldId: 'f_voice', access: 'read_write' }]}
          idFactory={seededIdFactory(id)}
          idPrefix={id}
        >
          <RenderedForm fields={compiled.fields} translate={translate} />
        </FormProvider>
      </FormCopyContext.Provider>
    </HostActionsContext.Provider>,
  );
}

describe('an attached audio reference', () => {
  it('plays inline through the host’s object URL with a localized, field-specific name', () => {
    const { container } = renderVoice();
    const player = screen.getByLabelText(/^Voice note: .*M4A/u);
    expect(player.tagName).toBe('AUDIO');
    expect(player.getAttribute('src')).toBe('blob:voice-1');
    expect(player.hasAttribute('controls')).toBe(true);
    // Metadata may load eagerly; the full recording is not preloaded.
    expect(player.getAttribute('preload')).toBe('metadata');
    expect(player.hasAttribute('autoplay')).toBe(false);
    const name = player.getAttribute('aria-label') ?? '';
    expect(name).toContain('M4A');
    expect(name).not.toContain('audio/mp4');
    expect(name).not.toContain('m_voice_1');
    expect(container.querySelector('.ax-media-thumb')).toBeNull();
  });

  it('names an admitted but uncommon audio type without calling it refused', () => {
    renderVoice({ value: UNCOMMON_AUDIO, compiled: WILDCARD_VOICE, id: 'voice-caf' });

    const player = screen.getByLabelText('Voice note: 8.2 KB');
    expect(player.tagName).toBe('AUDIO');
    expect(player.getAttribute('aria-label')).not.toContain('does not take');
    expect(player.getAttribute('aria-label')).not.toContain('X-CAF');
    expect(player.getAttribute('aria-label')).not.toContain('x-caf');
  });

  it('honours the host catalogue’s own name for an uncommon audio type', () => {
    const base = formCopy('en');
    const copy = {
      ...base,
      mediaTypeName: (mediaType: string) =>
        mediaType === 'audio/x-caf' ? 'a CAF audio file' : base.mediaTypeName(mediaType),
    };
    renderVoice({ value: UNCOMMON_AUDIO, compiled: WILDCARD_VOICE, copy, id: 'voice-caf' });

    expect(screen.getByLabelText('Voice note: a CAF audio file').tagName).toBe('AUDIO');
  });

  it('gives each player in a repeated list its own item name', () => {
    const second: WireRecord = { ...AUDIO, id: 'm_voice_2' };
    const { container } = render(
      <HostActionsContext.Provider
        value={{ mediaSrc: (reference) => `blob:${String(reference['id'])}` }}
      >
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_photos: [AUDIO, second] }}
          access={[{ fieldId: 'f_photos', access: 'read_write' }]}
          idFactory={seededIdFactory('media')}
          idPrefix="media"
        >
          <RenderedForm fields={DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const players = [...container.querySelectorAll('audio.ax-media-audio')];
    expect(players).toHaveLength(2);
    // The name each player exposes to assistive technology is the one that distinguishes it.
    const first = screen.getByLabelText(/^Photos 1: .*M4A/u);
    const secondPlayer = screen.getByLabelText(/^Photos 2: .*M4A/u);
    expect(first).toBe(players[0]);
    expect(secondPlayer).toBe(players[1]);
    const names = players.map((player) => player.getAttribute('aria-label') ?? '');
    expect(new Set(names).size).toBe(2);
  });

  it('keeps inline players available for a read-only repeated field', () => {
    render(
      <HostActionsContext.Provider
        value={{ mediaSrc: () => 'blob:voice-1', captureMedia: async () => AUDIO }}
      >
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_photos: [AUDIO] }}
          access={[{ fieldId: 'f_photos', access: 'read_only' }]}
          idFactory={seededIdFactory('media-read-only')}
          idPrefix="media-read-only"
        >
          <RenderedForm fields={DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    expect(screen.getByRole('group', { name: 'Photos' })).toBeDefined();
    expect(screen.getByLabelText(/^Photos 1: .*M4A/u).tagName).toBe('AUDIO');
    expect(screen.queryByRole('button', { name: /Attach file|Remove Photos/u })).toBeNull();
  });

  it('keeps inline players usable when a repeated field is disabled for writing', () => {
    const disabledDocument: CompiledSchema = {
      ...DOCUMENT,
      schemaId: 'theme_media_audio_disabled',
      rules: [
        {
          ruleId: 'r_disabled',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_photos',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    };
    render(
      <HostActionsContext.Provider
        value={{ mediaSrc: () => 'blob:voice-1', captureMedia: async () => AUDIO }}
      >
        <FormProvider
          compiled={disabledDocument}
          initialValues={{ f_photos: [AUDIO] }}
          access={[{ fieldId: 'f_photos', access: 'read_write' }]}
          idFactory={seededIdFactory('media-disabled')}
          idPrefix="media-disabled"
        >
          <RenderedForm fields={disabledDocument.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );

    expect(screen.getByLabelText(/^Photos 1: .*M4A/u).tagName).toBe('AUDIO');
    // HTML disables every interactive descendant of a disabled fieldset, including audio
    // controls. Playback writes nothing, so the group must not disable the player with the writes.
    expect(screen.getByRole('group', { name: 'Photos' })).toHaveProperty('disabled', false);
    expect(screen.queryByRole('button', { name: /Attach file|Remove Photos/u })).toBeNull();
  });

  it('falls back to the neutral glyph when the host resolves no URL', () => {
    const { container } = render(
      <HostActionsContext.Provider value={{ mediaSrc: () => undefined }}>
        <FormProvider
          compiled={VOICE}
          initialValues={{ f_voice: AUDIO }}
          access={[{ fieldId: 'f_voice', access: 'read_write' }]}
          idFactory={seededIdFactory('voice')}
          idPrefix="voice"
        >
          <RenderedForm fields={VOICE.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    expect(container.querySelector('audio')).toBeNull();
    expect(container.querySelector('.ax-media-thumb--glyph')).not.toBeNull();
    expect(container.querySelector('.ax-media-type')?.textContent).toBe('M4A');
  });
});

describe('a media byte constraint', () => {
  it('paints a row constraint only under the row whose file violates it', () => {
    const container = NESTED_MEDIA_DOCUMENT.fields[0];
    const photos = container?.fields?.[0];
    if (container === undefined || photos === undefined) throw new Error('no nested media field');
    const compiled: CompiledSchema = {
      ...NESTED_MEDIA_DOCUMENT,
      schemaId: 'nested_media_limit',
      fields: [{ ...container, fields: [{ ...photos, maxBytes: 1024 }] }],
    };
    const { container: painted } = render(
      <FormProvider
        compiled={compiled}
        initialValues={{
          f_visits: [{ f_photos: [MEDIA] }, { f_photos: [{ ...MEDIA, byteSize: 512 }] }],
        }}
        access={[
          { fieldId: 'f_visits', access: 'read_write' },
          { fieldId: 'f_photos', access: 'read_write' },
        ]}
        idFactory={seededIdFactory('nested-media-limit')}
        idPrefix="nested-media-limit"
        showErrors="always"
      >
        <RenderedForm fields={compiled.fields} translate={translate} />
      </FormProvider>,
    );

    const rows = painted.querySelectorAll('[data-records="f_visits"] [data-row]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector('.ax-error')?.textContent).toBe(
      'Photos is 4.1 KB; the limit is 1 KB.',
    );
    expect(rows[1]?.querySelector('.ax-error')).toBeNull();
  });

  it('paints the host sentence under the file the blocker names', () => {
    render(
      <FormProvider
        compiled={LIMITED}
        initialValues={{ f_photos: [MEDIA] }}
        access={[{ fieldId: 'f_photos', access: 'read_write' }]}
        idFactory={seededIdFactory('media')}
        idPrefix="media"
        showErrors="always"
      >
        <RenderedForm fields={LIMITED.fields} translate={translate} />
      </FormProvider>,
    );
    const row = document.querySelector('[data-binding="f_photos"] .ax-media-item');
    expect(row?.querySelector('.ax-error')?.textContent).toBe(
      'Photos is 4.1 KB; the limit is 1 KB.',
    );
  });
});

describe('the media size formatter', () => {
  it('uses base 1000 with at most one decimal', () => {
    expect(MEDIA_BYTE_BASE).toBe(1000);
    expect(humanSize(0)).toBe('0 B');
    expect(humanSize(999)).toBe('999 B');
    expect(humanSize(2000)).toBe('2 KB');
    expect(humanSize(1_400_000)).toBe('1.4 MB');
  });

  it('returns no text for negative or non-finite byte counts', () => {
    expect(humanSize(-1)).toBe('');
    expect(humanSize(Number.NaN)).toBe('');
    expect(humanSize(Number.POSITIVE_INFINITY)).toBe('');
  });
});

function FieldValueReader({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <output data-testid={`value:${fieldId}`}>{JSON.stringify(field.value ?? null)}</output>;
}

function HandleBridge({ capture }: { readonly capture: (handle: FormHandle) => void }): null {
  capture(useForm());
  return null;
}

function AppendMedia({ value }: { readonly value: WireRecord }): ReactElement {
  const array = useFieldArray('f_photos');
  return (
    <button type="button" onClick={() => array.append(value)}>
      Add concurrent attachment
    </button>
  );
}

describe('write_only media capture', () => {
  it('offers attachment capture on an empty write_only media_ref field', async () => {
    render(
      <HostActionsContext.Provider
        value={{ captureMedia: async () => AUDIO, mediaSrc: () => 'blob:voice-1' }}
      >
        <FormProvider
          compiled={VOICE}
          initialValues={{ f_voice: null }}
          access={[{ fieldId: 'f_voice', access: 'write_only' }]}
          idFactory={seededIdFactory('wo-voice')}
          idPrefix="wo-voice"
        >
          <RenderedForm fields={VOICE.fields} translate={translate} />
          <FieldValueReader fieldId="f_voice" />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    await waitFor(() => {
      expect(JSON.parse(screen.getByTestId('value:f_voice').textContent ?? 'null')).toEqual(AUDIO);
    });
  });

  it('keeps the label naming an empty field that can be filled', () => {
    render(
      <HostActionsContext.Provider value={{ captureMedia: async () => AUDIO }}>
        <FormProvider
          compiled={VOICE}
          initialValues={{ f_voice: null }}
          access={[{ fieldId: 'f_voice', access: 'read_write' }]}
          idFactory={seededIdFactory('empty-media')}
          idPrefix="empty-media"
        >
          <RenderedForm fields={VOICE.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    // The attach affordance must not take the label's only target away: `for` still resolves to
    // the field's own output while there is no value, and the empty display says so with the dash.
    const label = document.querySelector('label[for="empty-media-f_voice"]');
    const value = document.getElementById('empty-media-f_voice');
    expect(label?.textContent).toBe('Voice note');
    expect(value?.tagName).toBe('OUTPUT');
    expect(value?.textContent).toBe(UNDECIDED_VALUE_TEXT);
    expect(screen.getByRole('button', { name: formCopy('en').attachMedia() })).toBeDefined();
  });

  it('fills an empty write_only media_ref array and shows the attachment it committed', async () => {
    // A blind list the record holds nothing in is the control's to fill, the same arm `classifyValue`
    // names for the empty scalar. The session's own append delivers the list it wrote, so the reader
    // sees the file they attached instead of "the server did not send this value" over it.
    render(
      <HostActionsContext.Provider
        value={{ captureMedia: async () => MEDIA, mediaSrc: () => 'blob:blind-1' }}
      >
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{}}
          access={[{ fieldId: 'f_photos', access: 'write_only' }]}
          idFactory={seededIdFactory('wo-photos')}
          idPrefix="wo-photos"
        >
          <RenderedForm fields={DOCUMENT.fields} translate={translate} />
          <FieldValueReader fieldId="f_photos" />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    await waitFor(() => {
      expect(JSON.parse(screen.getByTestId('value:f_photos').textContent ?? 'null')).toEqual([
        MEDIA,
      ]);
    });
    // The committed row is painted, not withheld: the reader keeps the affordance and the file.
    expect(document.querySelectorAll('.ax-media-item')).toHaveLength(1);
    expect(screen.getByRole('button', { name: formCopy('en').attachMedia() })).toBeDefined();
  });

  it('offers no attachment capture on a write_only media_ref array that holds rows', () => {
    // A blind list that already holds rows is not fillable: appending would have to read the list
    // the device may not read, and the record's own rows are not this control's to replace.
    render(
      <HostActionsContext.Provider value={{ captureMedia: async () => MEDIA }}>
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_photos: [MEDIA] }}
          access={[{ fieldId: 'f_photos', access: 'write_only' }]}
          idFactory={seededIdFactory('wo-photos-stored')}
          idPrefix="wo-photos-stored"
        >
          <RenderedForm fields={DOCUMENT.fields} translate={translate} />
          <FieldValueReader fieldId="f_photos" />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: formCopy('en').attachMedia() })).toBeNull();
    expect(JSON.parse(screen.getByTestId('value:f_photos').textContent ?? 'null')).toBeNull();
  });
});

describe('a capture already in flight', () => {
  it.each([
    { name: 'scalar', compiled: VOICE, initialValues: { f_voice: null } },
    { name: 'list', compiled: DOCUMENT, initialValues: { f_photos: [] } },
  ])(
    'ignores a second $name trigger instead of racing two host pickers',
    async ({ compiled, initialValues }) => {
      const pending = Promise.withResolvers<WireRecord | undefined>();
      const captureMedia = vi.fn(() => pending.promise);
      render(
        <HostActionsContext.Provider value={{ captureMedia }}>
          <FormProvider
            compiled={compiled}
            initialValues={initialValues}
            access={compiled.fields.map((field) => ({
              fieldId: field.fieldId,
              access: 'read_write',
            }))}
            idFactory={seededIdFactory(`pending-${compiled.schemaId}`)}
            idPrefix={`pending-${compiled.schemaId}`}
          >
            <RenderedForm fields={compiled.fields} translate={translate} />
          </FormProvider>
        </HostActionsContext.Provider>,
      );
      const attach = screen.getByRole('button', { name: formCopy('en').attachMedia() });

      act(() => {
        attach.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        attach.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });

      expect(captureMedia).toHaveBeenCalledTimes(1);
      expect(attach).toHaveProperty('disabled', true);
      expect(attach.getAttribute('aria-busy')).toBe('true');
      pending.resolve(AUDIO);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: formCopy('en').attachMedia() })).toHaveProperty(
          'disabled',
          false,
        );
      });
    },
  );
});

describe('a capture whose record resets while it is in flight', () => {
  it.each([
    { name: 'scalar', compiled: VOICE, fieldId: 'f_voice', initialValues: { f_voice: null } },
    { name: 'list', compiled: DOCUMENT, fieldId: 'f_photos', initialValues: { f_photos: [] } },
  ])(
    'writes no $name capture into the fresh session',
    async ({ compiled, fieldId, initialValues }) => {
      const pending = Promise.withResolvers<WireRecord | undefined>();
      let handle: FormHandle | undefined;
      const initial: WireRecord = initialValues;
      render(
        <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
          <FormProvider
            compiled={compiled}
            initialValues={initial}
            access={compiled.fields.map((field) => ({
              fieldId: field.fieldId,
              access: 'read_write',
            }))}
            idFactory={seededIdFactory(`reset-${compiled.schemaId}`)}
            idPrefix={`reset-${compiled.schemaId}`}
          >
            <RenderedForm fields={compiled.fields} translate={translate} />
            <FieldValueReader fieldId={fieldId} />
            <HandleBridge
              capture={(next) => {
                handle = next;
              }}
            />
          </FormProvider>
        </HostActionsContext.Provider>,
      );
      fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
      act(() => {
        handle?.reset(initial);
      });

      await act(async () => {
        pending.resolve(AUDIO);
        await pending.promise;
      });

      expect(JSON.parse(screen.getByTestId(`value:${fieldId}`).textContent ?? 'null')).toEqual(
        initial[fieldId] ?? null,
      );
    },
  );
});

describe('a capture whose write access is revoked while it is in flight', () => {
  it('keeps the record unchanged and states the refusal', async () => {
    const pending = Promise.withResolvers<WireRecord | undefined>();
    const surface = (access: FieldAccess): ReactElement => (
      <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
        <FormProvider
          compiled={VOICE}
          initialValues={{ f_voice: null }}
          access={[{ fieldId: 'f_voice', access }]}
          idFactory={seededIdFactory('revoked-media')}
          idPrefix="revoked-media"
        >
          <RenderedForm fields={VOICE.fields} translate={translate} />
          <FieldValueReader fieldId="f_voice" />
        </FormProvider>
      </HostActionsContext.Provider>
    );
    const view = render(surface('read_write'));
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    view.rerender(surface('read_only'));

    pending.resolve(AUDIO);
    await pending.promise;
    await Promise.resolve();

    expect(JSON.parse(screen.getByTestId('value:f_voice').textContent ?? 'null')).toBeNull();
    expect((await screen.findByRole('alert')).textContent).toBe(formCopy('en').writeRefused());
  });

  it('keeps the surviving player mounted when a row-bound append is refused after a duplicate removal', async () => {
    const pending = Promise.withResolvers<WireRecord | undefined>();
    let handle: FormHandle | undefined;
    const surface = (access: FieldAccess): ReactElement => (
      <HostActionsContext.Provider
        value={{ captureMedia: () => pending.promise, mediaSrc: () => 'blob:duplicate' }}
      >
        <FormProvider
          compiled={NESTED_MEDIA_DOCUMENT}
          initialValues={{ f_visits: [{ f_photos: [AUDIO, AUDIO] }] }}
          access={[
            { fieldId: 'f_visits', access },
            { fieldId: 'f_photos', access },
          ]}
          idFactory={seededIdFactory('revoked-nested-media')}
          idPrefix="revoked-nested-media"
        >
          <RenderedForm fields={NESTED_MEDIA_DOCUMENT.fields} translate={translate} />
          <HandleBridge
            capture={(next) => {
              handle = next;
            }}
          />
        </FormProvider>
      </HostActionsContext.Provider>
    );
    const view = render(surface('read_write'));
    const before = [...view.container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    const laterPlayer = before[1];
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').removeMedia('Photos 1') }));
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    view.rerender(surface('read_only'));

    pending.resolve(AUDIO);
    expect((await screen.findByRole('alert')).textContent).toBe(formCopy('en').writeRefused());

    expect(handle?.getValues()['f_visits']).toEqual([{ f_photos: [AUDIO] }]);
    const after = [...view.container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    expect(after).toHaveLength(1);
    expect(after[0]).toBe(laterPlayer);
  });
});

describe('a capture that settles after its control unmounted', () => {
  function UnmountableMedia({
    compiled,
    fieldId,
    initialValues,
    pending,
  }: {
    readonly compiled: CompiledSchema;
    readonly fieldId: string;
    readonly initialValues: WireRecord;
    readonly pending: Promise<WireRecord | undefined>;
  }): ReactElement {
    const [shown, setShown] = useState(true);
    return (
      <HostActionsContext.Provider value={{ captureMedia: () => pending }}>
        <FormProvider
          compiled={compiled}
          initialValues={initialValues}
          access={compiled.fields.map((field) => ({
            fieldId: field.fieldId,
            access: 'read_write',
          }))}
          idFactory={seededIdFactory(`unmounted-${fieldId}`)}
          idPrefix={`unmounted-${fieldId}`}
        >
          <button type="button" onClick={() => setShown(false)}>
            Hide
          </button>
          {shown ? <RenderedForm fields={compiled.fields} translate={translate} /> : null}
          <FieldValueReader fieldId={fieldId} />
        </FormProvider>
      </HostActionsContext.Provider>
    );
  }

  it('ignores a settlement after the control switches to another media binding', async () => {
    const other = { ...VOICE_FIELD, fieldId: 'f_other' } as const;
    const compiled: CompiledSchema = {
      ...VOICE,
      schemaId: 'media_binding_switch',
      fields: [VOICE_FIELD, other],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [
            { kind: 'field', fieldId: 'f_voice', colSpan: 1 },
            { kind: 'field', fieldId: 'f_other', colSpan: 1 },
          ],
        },
      ],
    };
    const pending = Promise.withResolvers<WireRecord | undefined>();
    const surface = (field: CompiledField): ReactElement => (
      <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_voice: null, f_other: null }}
          access={[
            { fieldId: 'f_voice', access: 'read_write' },
            { fieldId: 'f_other', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('switched-media')}
          idPrefix="switched-media"
        >
          <Control
            node={(() => {
              const node = renderLayout({
                layout: [
                  {
                    kind: 'field',
                    nodeId: 'selected',
                    fieldId: field.fieldId,
                    colSpan: 1,
                    visible: true,
                  },
                ],
                fields: compiled.fields,
                translate,
              })[0];
              if (node?.kind !== 'field') throw new Error('the media field did not render');
              return node;
            })()}
            translate={translate}
          />
          <FieldValueReader fieldId="f_voice" />
          <FieldValueReader fieldId="f_other" />
        </FormProvider>
      </HostActionsContext.Provider>
    );
    const view = render(surface(VOICE_FIELD));
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    view.rerender(surface(other));

    pending.resolve(AUDIO);
    await pending.promise;
    await Promise.resolve();

    expect(JSON.parse(screen.getByTestId('value:f_voice').textContent ?? 'null')).toBeNull();
    expect(JSON.parse(screen.getByTestId('value:f_other').textContent ?? 'null')).toBeNull();
  });

  it('ignores a list settlement after the control switches to another media binding', async () => {
    const declaration = DOCUMENT.fields[0];
    if (declaration === undefined) throw new Error('the media list fixture has no field');
    const other = { ...declaration, fieldId: 'f_other' } as const;
    const compiled: CompiledSchema = {
      ...DOCUMENT,
      schemaId: 'media_list_binding_switch',
      fields: [declaration, other],
    };
    const pending = Promise.withResolvers<WireRecord | undefined>();
    const surface = (field: CompiledField): ReactElement => (
      <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_photos: [], f_other: [] }}
          access={[
            { fieldId: 'f_photos', access: 'read_write' },
            { fieldId: 'f_other', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('switched-media-list')}
          idPrefix="switched-media-list"
        >
          <Control
            node={(() => {
              const node = renderLayout({
                layout: [
                  {
                    kind: 'field',
                    nodeId: 'selected',
                    fieldId: field.fieldId,
                    colSpan: 1,
                    visible: true,
                  },
                ],
                fields: compiled.fields,
                translate,
              })[0];
              if (node?.kind !== 'field') throw new Error('the media list did not render');
              return node;
            })()}
            translate={translate}
          />
          <FieldValueReader fieldId="f_photos" />
          <FieldValueReader fieldId="f_other" />
        </FormProvider>
      </HostActionsContext.Provider>
    );
    const view = render(surface(declaration));
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    view.rerender(surface(other));

    pending.resolve(AUDIO);
    await pending.promise;
    await Promise.resolve();

    expect(JSON.parse(screen.getByTestId('value:f_photos').textContent ?? 'null')).toEqual([]);
    expect(JSON.parse(screen.getByTestId('value:f_other').textContent ?? 'null')).toEqual([]);
  });

  it.each([
    { name: 'scalar', compiled: VOICE, fieldId: 'f_voice', initialValues: { f_voice: null } },
    { name: 'list', compiled: DOCUMENT, fieldId: 'f_photos', initialValues: { f_photos: [] } },
  ])(
    'writes no $name capture into the session it left',
    async ({ compiled, fieldId, initialValues }) => {
      const pending = Promise.withResolvers<WireRecord | undefined>();
      const initial: WireRecord = initialValues;
      render(
        <UnmountableMedia
          compiled={compiled}
          fieldId={fieldId}
          initialValues={initial}
          pending={pending.promise}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
      fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
      expect(screen.queryByRole('button', { name: formCopy('en').attachMedia() })).toBeNull();

      pending.resolve(AUDIO);
      await pending.promise;
      await Promise.resolve();

      expect(JSON.parse(screen.getByTestId(`value:${fieldId}`).textContent ?? 'null')).toEqual(
        initial[fieldId] ?? null,
      );
    },
  );
});

describe('withheld media_ref lists', () => {
  it('does not claim a read_only withheld media_ref list is empty and links the deferral note', () => {
    const { container } = render(
      <HostActionsContext.Provider value={{ mediaSrc: () => 'blob:voice-1' }}>
        <FormCopyContext.Provider value={formCopy('en')}>
          <FormProvider
            compiled={DOCUMENT}
            initialValues={{ f_photos: [AUDIO] }}
            access={[{ fieldId: 'f_photos', access: 'read_only' }]}
            redacted={[{ fieldId: 'f_photos' }]}
            idFactory={seededIdFactory('withheld-ro')}
            idPrefix="withheld-ro"
          >
            <RenderedForm fields={DOCUMENT.fields} translate={translate} />
          </FormProvider>
        </FormCopyContext.Provider>
      </HostActionsContext.Provider>,
    );
    expect(screen.queryByText(formCopy('en').rowsEmpty())).toBeNull();
    const note = container.querySelector<HTMLElement>('[data-deferred-note]');
    const control = document.getElementById('withheld-ro-f_photos');
    expect(note?.id).toBeDefined();
    expect(control?.getAttribute('aria-describedby')?.split(' ')).toContain(note?.id);
  });

  it('does not claim a writable withheld media_ref list is empty or overwrite withheld items', () => {
    const replacement: WireRecord = { ...AUDIO, id: 'm_voice_new' };
    const captureMedia = vi.fn(async () => replacement);
    render(
      <HostActionsContext.Provider value={{ captureMedia, mediaSrc: () => 'blob:voice-new' }}>
        <FormCopyContext.Provider value={formCopy('en')}>
          <FormProvider
            compiled={DOCUMENT}
            initialValues={{ f_photos: [AUDIO] }}
            access={[{ fieldId: 'f_photos', access: 'read_write' }]}
            redacted={[{ fieldId: 'f_photos' }]}
            idFactory={seededIdFactory('withheld-rw')}
            idPrefix="withheld-rw"
          >
            <RenderedForm fields={DOCUMENT.fields} translate={translate} />
            <FieldValueReader fieldId="f_photos" />
          </FormProvider>
        </FormCopyContext.Provider>
      </HostActionsContext.Provider>,
    );
    expect(screen.queryByText(formCopy('en').rowsEmpty())).toBeNull();
    // The affordance is gone, not merely harmless: an append would commit `[replacement]` over
    // the server's unseen items, so the port must never be reached from this control.
    expect(screen.queryByRole('button', { name: formCopy('en').attachMedia() })).toBeNull();
    expect(captureMedia).not.toHaveBeenCalled();
    expect(JSON.parse(screen.getByTestId('value:f_photos').textContent ?? 'null')).toBeNull();
  });

  it('does not append a capture that settles after the list becomes withheld', async () => {
    const late: WireRecord = { ...AUDIO, id: 'm_voice_late' };
    const pending = Promise.withResolvers<WireRecord | undefined>();
    let handle: FormHandle | undefined;
    const surface = (withheld: boolean): ReactElement => (
      <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_photos: [AUDIO] }}
          access={[{ fieldId: 'f_photos', access: 'read_write' }]}
          {...(withheld ? { redacted: [{ fieldId: 'f_photos' }] } : {})}
          idFactory={seededIdFactory('late-withheld-media')}
          idPrefix="late-withheld-media"
        >
          <RenderedForm fields={DOCUMENT.fields} translate={translate} />
          <FieldValueReader fieldId="f_photos" />
          <HandleBridge
            capture={(next) => {
              handle = next;
            }}
          />
        </FormProvider>
      </HostActionsContext.Provider>
    );
    const view = render(surface(false));
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    view.rerender(surface(true));
    expect(view.container.querySelector('[data-deferred-note]')).not.toBeNull();

    pending.resolve(late);
    await pending.promise;
    await Promise.resolve();

    expect(view.container.querySelectorAll('.ax-media-item')).toHaveLength(0);
    expect(view.container.querySelector('[data-deferred-note]')).not.toBeNull();
    expect(JSON.parse(screen.getByTestId('value:f_photos').textContent ?? 'null')).toBeNull();
    expect(handle?.getValues()['f_photos']).toEqual([AUDIO]);
  });
});

describe('media list row stability and audio preview contracts', () => {
  it('fills an empty write_only list inside a repeating row and paints the row it committed', async () => {
    // The list is a blind one the record holds nothing in, so it is fillable here for the same
    // reason a top-level one is.
    const { container } = render(
      <HostActionsContext.Provider
        value={{
          mediaSrc: (reference) => `blob:${String(reference['id'])}`,
          captureMedia: async () => AUDIO,
        }}
      >
        <FormProvider
          compiled={NESTED_MEDIA_DOCUMENT}
          initialValues={{ f_visits: [{}] }}
          overlay={{
            accessVersion: 1,
            defaultAccess: 'read_write',
            rules: [{ kind: 'exact', match: 'f_photos', access: 'write_only' }],
          }}
          idFactory={seededIdFactory('nested-blind-media')}
          idPrefix="nested-blind-media"
        >
          <RenderedForm fields={NESTED_MEDIA_DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    expect(container.querySelectorAll('.ax-media-item')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    await waitFor(() => {
      expect(container.querySelectorAll('.ax-media-item')).toHaveLength(1);
    });
    // The row is painted with the reference the reader attached, not with a withheld notice.
    expect(screen.getByText('M4A · 8.2 KB')).toBeDefined();
  });

  it('fills an empty write_only list inside a repeating row through a flattened access projection', async () => {
    const { container } = render(
      <HostActionsContext.Provider
        value={{
          mediaSrc: (reference) => `blob:${String(reference['id'])}`,
          captureMedia: async () => AUDIO,
        }}
      >
        <FormProvider
          compiled={NESTED_MEDIA_DOCUMENT}
          initialValues={{ f_visits: [{}] }}
          access={[
            { fieldId: 'f_visits', access: 'read_write' },
            { fieldId: 'f_photos', access: 'write_only' },
          ]}
          idFactory={seededIdFactory('nested-blind-media-projection')}
          idPrefix="nested-blind-media-projection"
        >
          <RenderedForm fields={NESTED_MEDIA_DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    await waitFor(() => {
      expect(container.querySelectorAll('.ax-media-item')).toHaveLength(1);
    });
    expect(screen.getByText('M4A · 8.2 KB')).toBeDefined();
  });

  it('renders, removes, and captures through a media list bound to a repeating record row', async () => {
    const second: WireRecord = { ...AUDIO, id: 'm_voice_2' };
    const { container } = render(
      <HostActionsContext.Provider
        value={{
          mediaSrc: (reference) => `blob:${String(reference['id'])}`,
          captureMedia: async () => AUDIO,
        }}
      >
        <FormProvider
          compiled={NESTED_MEDIA_DOCUMENT}
          initialValues={{ f_visits: [{ f_photos: [AUDIO, second] }] }}
          access={[
            { fieldId: 'f_visits', access: 'read_write' },
            { fieldId: 'f_photos', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('nested-media-list')}
          idPrefix="nested-media-list"
        >
          <RenderedForm fields={NESTED_MEDIA_DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    expect(container.querySelectorAll('audio.ax-media-audio')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: formCopy('en').removeMedia('Photos 1') }));

    const after = [...container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    expect(after).toHaveLength(1);
    expect(after[0]?.getAttribute('src')).toBe('blob:m_voice_2');

    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    await waitFor(() => {
      expect(container.querySelectorAll('audio.ax-media-audio')).toHaveLength(2);
    });
    expect(
      [...container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')].map((player) =>
        player.getAttribute('src'),
      ),
    ).toEqual(['blob:m_voice_2', 'blob:m_voice_1']);
  });

  it('removes the attachment a stale row button names after an earlier row is inserted', () => {
    const inserted: WireRecord = { ...AUDIO, id: 'm_voice_inserted' };
    const second: WireRecord = { ...AUDIO, id: 'm_voice_2' };
    let handle: FormHandle | undefined;
    render(
      <HostActionsContext.Provider
        value={{
          mediaSrc: (reference) => `blob:${String(reference['id'])}`,
          captureMedia: async () => AUDIO,
        }}
      >
        <FormProvider
          compiled={NATURAL_NESTED_MEDIA_DOCUMENT}
          initialValues={{
            f_visits: [{ f_visit_id: 'visit-1', f_photos: [AUDIO, second] }],
          }}
          access={[
            { fieldId: 'f_visits', access: 'read_write' },
            { fieldId: 'f_visit_id', access: 'read_write' },
            { fieldId: 'f_photos', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('nested-stale-remove')}
          idPrefix="nested-stale-remove"
        >
          <RenderedForm fields={NATURAL_NESTED_MEDIA_DOCUMENT.fields} translate={translate} />
          <HandleBridge
            capture={(next) => {
              handle = next;
            }}
          />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const removeSecond = screen.getByRole('button', {
      name: formCopy('en').removeMedia('Photos 2'),
    });

    act(() => {
      expect(handle?.setValue('f_photos', [inserted, AUDIO, second], 'visit-1')).toMatchObject({
        outcome: 'committed',
      });
      // The store moved before React repainted the row. The old button still names the second
      // attachment from its render, not whichever value now occupies its numeric position.
      fireEvent.click(removeSecond);
    });

    expect(handle?.getValues()['f_visits']).toEqual([
      { f_visit_id: 'visit-1', f_photos: [inserted, AUDIO] },
    ]);
  });

  it('preserves the later player when an earlier duplicate is removed inside a repeating record row', () => {
    const { container } = render(
      <HostActionsContext.Provider
        value={{ mediaSrc: () => 'blob:duplicate', captureMedia: async () => AUDIO }}
      >
        <FormProvider
          compiled={NESTED_MEDIA_DOCUMENT}
          initialValues={{ f_visits: [{ f_photos: [AUDIO, AUDIO] }] }}
          access={[
            { fieldId: 'f_visits', access: 'read_write' },
            { fieldId: 'f_photos', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('nested-duplicate-media-list')}
          idPrefix="nested-duplicate-media-list"
        >
          <RenderedForm fields={NESTED_MEDIA_DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const before = [...container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    expect(before).toHaveLength(2);
    const laterPlayer = before[1];

    fireEvent.click(screen.getByRole('button', { name: formCopy('en').removeMedia('Photos 1') }));

    const after = [...container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    expect(after).toHaveLength(1);
    expect(after[0]).toBe(laterPlayer);
  });

  it('removes only one duplicate when the same stale row button fires twice', () => {
    const { container } = render(
      <HostActionsContext.Provider
        value={{ mediaSrc: () => 'blob:duplicate', captureMedia: async () => AUDIO }}
      >
        <FormProvider
          compiled={NESTED_MEDIA_DOCUMENT}
          initialValues={{ f_visits: [{ f_photos: [AUDIO, AUDIO] }] }}
          access={[
            { fieldId: 'f_visits', access: 'read_write' },
            { fieldId: 'f_photos', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('nested-double-remove')}
          idPrefix="nested-double-remove"
        >
          <RenderedForm fields={NESTED_MEDIA_DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const first = screen.getByRole('button', { name: formCopy('en').removeMedia('Photos 1') });

    act(() => {
      first.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      first.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(container.querySelectorAll('audio.ax-media-audio')).toHaveLength(1);
  });

  it('keeps the surviving player mounted when a capture appends after a duplicate was removed', async () => {
    const { container } = render(
      <HostActionsContext.Provider
        value={{ mediaSrc: () => 'blob:duplicate', captureMedia: async () => AUDIO }}
      >
        <FormProvider
          compiled={NESTED_MEDIA_DOCUMENT}
          initialValues={{ f_visits: [{ f_photos: [AUDIO, AUDIO] }] }}
          access={[
            { fieldId: 'f_visits', access: 'read_write' },
            { fieldId: 'f_photos', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('nested-append-media-list')}
          idPrefix="nested-append-media-list"
        >
          <RenderedForm fields={NESTED_MEDIA_DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const before = [...container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    expect(before).toHaveLength(2);
    const laterPlayer = before[1];

    fireEvent.click(screen.getByRole('button', { name: formCopy('en').removeMedia('Photos 1') }));
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    await waitFor(() => {
      expect(container.querySelectorAll('audio.ax-media-audio')).toHaveLength(2);
    });

    // The appended reference is the third row; the row the reader left alone is still the second.
    const after = [...container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    expect(after[0]).toBe(laterPlayer);
  });

  it('appends a settled capture to the latest list instead of replacing a concurrent write', async () => {
    const captured: WireRecord = { ...AUDIO, id: 'm_voice_captured' };
    const concurrent: WireRecord = { ...AUDIO, id: 'm_voice_concurrent' };
    const pending = Promise.withResolvers<WireRecord | undefined>();
    render(
      <HostActionsContext.Provider
        value={{
          captureMedia: () => pending.promise,
          mediaSrc: (reference) => `blob:${String(reference['id'])}`,
        }}
      >
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_photos: [AUDIO] }}
          access={[{ fieldId: 'f_photos', access: 'read_write' }]}
          idFactory={seededIdFactory('latest-media-list')}
          idPrefix="latest-media-list"
        >
          <RenderedForm fields={DOCUMENT.fields} translate={translate} />
          <FieldValueReader fieldId="f_photos" />
          <AppendMedia value={concurrent} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    fireEvent.click(screen.getByRole('button', { name: 'Add concurrent attachment' }));
    expect(JSON.parse(screen.getByTestId('value:f_photos').textContent ?? 'null')).toEqual([
      AUDIO,
      concurrent,
    ]);

    pending.resolve(captured);
    await waitFor(() => {
      expect(JSON.parse(screen.getByTestId('value:f_photos').textContent ?? 'null')).toEqual([
        AUDIO,
        concurrent,
        captured,
      ]);
    });
  });

  it('preserves the remaining audio element when an earlier row is removed', () => {
    const second: WireRecord = { ...AUDIO, id: 'm_voice_2' };
    const { container } = render(
      <HostActionsContext.Provider
        value={{
          mediaSrc: (reference) => `blob:${String(reference['id'])}`,
          captureMedia: async () => AUDIO,
        }}
      >
        <FormCopyContext.Provider value={formCopy('en')}>
          <FormProvider
            compiled={DOCUMENT}
            initialValues={{ f_photos: [AUDIO, second] }}
            access={[{ fieldId: 'f_photos', access: 'read_write' }]}
            idFactory={seededIdFactory('list-stability')}
            idPrefix="list-stability"
          >
            <RenderedForm fields={DOCUMENT.fields} translate={translate} />
          </FormProvider>
        </FormCopyContext.Provider>
      </HostActionsContext.Provider>,
    );
    const before = [...container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    expect(before).toHaveLength(2);
    const secondPlayer = before[1];
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').removeMedia('Photos 1') }));
    const after = [...container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    expect(after).toHaveLength(1);
    expect(after[0]).toBe(secondPlayer);
  });

  it('preserves the later player when an earlier duplicate reference is removed', () => {
    const { container } = render(
      <HostActionsContext.Provider
        value={{ mediaSrc: () => 'blob:duplicate', captureMedia: async () => AUDIO }}
      >
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_photos: [AUDIO, AUDIO] }}
          access={[{ fieldId: 'f_photos', access: 'read_write' }]}
          idFactory={seededIdFactory('duplicate-media-list')}
          idPrefix="duplicate-media-list"
        >
          <RenderedForm fields={DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const before = [...container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    expect(before).toHaveLength(2);
    const laterPlayer = before[1];

    fireEvent.click(screen.getByRole('button', { name: formCopy('en').removeMedia('Photos 1') }));

    const after = [...container.querySelectorAll<HTMLAudioElement>('audio.ax-media-audio')];
    expect(after).toHaveLength(1);
    expect(after[0]).toBe(laterPlayer);
  });

  it('shows a capability fallback with alternate access when an audio element fails to decode', () => {
    const ogg: WireRecord = { ...AUDIO, id: 'm_ogg_1', mime: 'audio/ogg' };
    const { container } = renderVoice({
      value: ogg,
      compiled: WILDCARD_VOICE,
      id: 'audio-error',
    });
    const player = container.querySelector<HTMLAudioElement>('audio.ax-media-audio');
    expect(player).not.toBeNull();
    if (player === null) return;
    fireEvent.error(player);
    expect(container.querySelector('audio.ax-media-audio')).toBeNull();
    const fallbackLink = screen.getByRole('link');
    expect(fallbackLink.getAttribute('href')).toBe('blob:voice-1');
  });

  it('offers the player again when the host supplies a different source after a decode failure', () => {
    const surface = (src: string): ReactElement => (
      <HostActionsContext.Provider value={{ mediaSrc: () => src }}>
        <FormProvider
          compiled={VOICE}
          initialValues={{ f_voice: AUDIO }}
          access={[{ fieldId: 'f_voice', access: 'read_write' }]}
          idFactory={seededIdFactory('audio-error-reset')}
          idPrefix="audio-error-reset"
        >
          <RenderedForm fields={VOICE.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>
    );
    const view = render(surface('blob:voice-old'));
    fireEvent.error(screen.getByLabelText(/^Voice note: /u));
    expect(screen.getByRole('link').getAttribute('href')).toBe('blob:voice-old');

    view.rerender(surface('blob:voice-new'));

    const player = screen.getByLabelText(/^Voice note: /u);
    expect(player.tagName).toBe('AUDIO');
    expect(player.getAttribute('src')).toBe('blob:voice-new');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('classifies known audio media types structurally even when custom FormCopy returns a constant label', () => {
    const customCopy: FormCopy = {
      ...formCopy('en'),
      mediaTypeName: () => 'Voice recording',
    };
    renderVoice({ value: AUDIO, copy: customCopy, id: 'known-audio-copy' });
    expect(screen.getByLabelText('Voice note: Voice recording').tagName).toBe('AUDIO');
  });
});

describe('media capture rejection-after-reset, rejection-after-revocation, and rowKey forwarding', () => {
  it.each([
    { name: 'scalar', compiled: VOICE, fieldId: 'f_voice', initialValues: { f_voice: null } },
    { name: 'list', compiled: DOCUMENT, fieldId: 'f_photos', initialValues: { f_photos: [] } },
  ])(
    'ignores a stale $name captureMedia rejection after reset()',
    async ({ compiled, fieldId, initialValues }) => {
      const pending = Promise.withResolvers<WireRecord | undefined>();
      let handle: FormHandle | undefined;
      const initial: WireRecord = initialValues;
      render(
        <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
          <FormProvider
            compiled={compiled}
            initialValues={initial}
            access={compiled.fields.map((field) => ({
              fieldId: field.fieldId,
              access: 'read_write',
            }))}
            idFactory={seededIdFactory(`reject-reset-${fieldId}`)}
            idPrefix={`reject-reset-${fieldId}`}
          >
            <RenderedForm fields={compiled.fields} translate={translate} />
            <FieldValueReader fieldId={fieldId} />
            <HandleBridge
              capture={(next) => {
                handle = next;
              }}
            />
          </FormProvider>
        </HostActionsContext.Provider>,
      );
      const attach = screen.getByRole('button', { name: formCopy('en').attachMedia() });
      fireEvent.click(attach);
      expect(attach).toHaveProperty('disabled', true);

      act(() => {
        handle?.reset(initial);
      });
      expect(attach).toHaveProperty('disabled', false);

      await act(async () => {
        pending.reject(new Error('storage offline'));
        await pending.promise.catch(() => undefined);
      });

      expect(screen.queryByRole('alert')).toBeNull();
      expect(attach).toHaveProperty('disabled', false);
      expect(JSON.parse(screen.getByTestId(`value:${fieldId}`).textContent ?? 'null')).toEqual(
        initial[fieldId] ?? null,
      );
    },
  );

  it.each([
    { name: 'scalar', compiled: VOICE, fieldId: 'f_voice', initialValues: { f_voice: null } },
    { name: 'list', compiled: DOCUMENT, fieldId: 'f_photos', initialValues: { f_photos: [] } },
  ])(
    'reports a $name captureMedia rejection after write access is revoked without mutating the record',
    async ({ compiled, fieldId, initialValues }) => {
      const pending = Promise.withResolvers<WireRecord | undefined>();
      const initial: WireRecord = initialValues;
      const surface = (access: FieldAccess): ReactElement => (
        <HostActionsContext.Provider value={{ captureMedia: () => pending.promise }}>
          <FormProvider
            compiled={compiled}
            initialValues={initial}
            access={compiled.fields.map((field) => ({ fieldId: field.fieldId, access }))}
            idFactory={seededIdFactory(`reject-revoked-${fieldId}`)}
            idPrefix={`reject-revoked-${fieldId}`}
          >
            <RenderedForm fields={compiled.fields} translate={translate} />
            <FieldValueReader fieldId={fieldId} />
          </FormProvider>
        </HostActionsContext.Provider>
      );
      const view = render(surface('read_write'));
      fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
      view.rerender(surface('read_only'));

      await act(async () => {
        pending.reject(new Error('storage offline'));
        await pending.promise.catch(() => undefined);
      });

      expect((await screen.findByRole('alert')).textContent).toBe(
        formCopy('en').mediaServerRefused(),
      );
      expect(JSON.parse(screen.getByTestId(`value:${fieldId}`).textContent ?? 'null')).toEqual(
        initial[fieldId] ?? null,
      );
      // Restoring write access must not leave the attach trigger stuck disabled.
      view.rerender(surface('read_write'));
      expect(screen.getByRole('button', { name: formCopy('en').attachMedia() })).toHaveProperty(
        'disabled',
        false,
      );
    },
  );

  it('forwards rowKey for repeating-row scalar and list captures and omits it at top level', async () => {
    const captureMedia = vi.fn(async () => MEDIA);
    const repeatedScalar: CompiledSchema = {
      schemaId: 'nested_scalar_media_rowkey',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_visits',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_visit_id' },
          labelKey: 'l.visits',
          fields: [
            { fieldId: 'f_visit_id', primitive: 'string', control: 'text', labelKey: 'l.visit_id' },
            {
              fieldId: 'f_voice',
              primitive: 'media_ref',
              control: 'media_capture',
              labelKey: 'l.voice',
            },
          ],
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_visits', colSpan: 1 }],
        },
      ],
      messages: VOICE.messages ?? {},
    };
    const scalarView = render(
      <HostActionsContext.Provider value={{ captureMedia }}>
        <FormProvider
          compiled={repeatedScalar}
          initialValues={{ f_visits: [{ f_visit_id: 'visit-9', f_voice: null }] }}
          access={[
            { fieldId: 'f_visits', access: 'read_write' },
            { fieldId: 'f_visit_id', access: 'read_write' },
            { fieldId: 'f_voice', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('rowkey-scalar-media')}
          idPrefix="rowkey-scalar-media"
        >
          <RenderedForm fields={repeatedScalar.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    await waitFor(() => {
      expect(captureMedia).toHaveBeenCalledWith('f_voice', {
        label: 'Voice note',
        rowKey: 'visit-9',
        signal: expect.any(AbortSignal),
      });
    });
    scalarView.unmount();
    captureMedia.mockClear();

    const listView = render(
      <HostActionsContext.Provider value={{ captureMedia }}>
        <FormProvider
          compiled={NATURAL_NESTED_MEDIA_DOCUMENT}
          initialValues={{ f_visits: [{ f_visit_id: 'visit-12', f_photos: [] }] }}
          access={[
            { fieldId: 'f_visits', access: 'read_write' },
            { fieldId: 'f_visit_id', access: 'read_write' },
            { fieldId: 'f_photos', access: 'read_write' },
          ]}
          idFactory={seededIdFactory('rowkey-list-media')}
          idPrefix="rowkey-list-media"
        >
          <RenderedForm fields={NATURAL_NESTED_MEDIA_DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    await waitFor(() => {
      expect(captureMedia).toHaveBeenCalledWith('f_photos', {
        label: 'Photos',
        rowKey: 'visit-12',
        signal: expect.any(AbortSignal),
      });
    });
    listView.unmount();
    captureMedia.mockClear();

    render(
      <HostActionsContext.Provider value={{ captureMedia }}>
        <FormProvider
          compiled={DOCUMENT}
          initialValues={{ f_photos: [] }}
          access={[{ fieldId: 'f_photos', access: 'read_write' }]}
          idFactory={seededIdFactory('toplevel-media')}
          idPrefix="toplevel-media"
        >
          <RenderedForm fields={DOCUMENT.fields} translate={translate} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: formCopy('en').attachMedia() }));
    await waitFor(() => {
      expect(captureMedia).toHaveBeenCalledWith('f_photos', {
        label: 'Photos',
        signal: expect.any(AbortSignal),
      });
    });
  });
});
