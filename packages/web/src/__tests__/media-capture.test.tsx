// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { FormProvider, seededIdFactory, useForm } from '@azx-pbc/axiom-react';
import type {
  CompiledField,
  CompiledMessage,
  CompiledSchema,
  WireRecord,
} from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import type { FormCopy } from '@azx-pbc/axiom-web';
import {
  ErrorSummary,
  FormCopyContext,
  HostActionsContext,
  MEDIA_BYTE_BASE,
  RenderedForm,
  formCopy,
  humanSize,
} from '@azx-pbc/axiom-web';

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

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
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
    expect(line?.textContent).toBe('m_photo_1 · JPEG · 4.1 KB');
    expect(line?.getAttribute('title')).toBe('m_photo_1 · JPEG · 4.1 KB');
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
    expect(container.querySelector('.ax-media-thumb')).toBeNull();
  });

  it('names an admitted but uncommon audio type without calling it refused', () => {
    renderVoice({ value: UNCOMMON_AUDIO, compiled: WILDCARD_VOICE, id: 'voice-caf' });

    const player = screen.getByLabelText('Voice note: m_voice_1 · X-CAF · 8.2 KB');
    expect(player.tagName).toBe('AUDIO');
    expect(player.getAttribute('aria-label')).not.toContain('does not take');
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
    expect(container.querySelector('.ax-media-type')?.textContent).toBe('MP4');
  });

  it('sizes the player to the row width and the touch target', () => {
    // A stylesheet rule jsdom cannot lay out, read as text the way the theme contract tests read
    // tokens: the player must not overflow its container and must stay tappable.
    const css = readFileSync(path.resolve(import.meta.dirname, '../theme/base.css'), 'utf8');
    const block = /\.ax-media-audio\s*\{([^}]*)\}/u.exec(css)?.[1] ?? '';
    expect(block).toContain('max-inline-size: 100%');
    expect(block).toContain('min-block-size: var(--ax-touch-height)');
  });
});

describe('a media byte constraint', () => {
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
});
