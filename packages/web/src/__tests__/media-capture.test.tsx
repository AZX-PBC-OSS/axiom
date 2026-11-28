// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useForm } from '@azx-pbc/axiom-react';
import type { CompiledMessage, CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import {
  ErrorSummary,
  HostActionsContext,
  MEDIA_BYTE_BASE,
  RenderedForm,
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
  return key === 'l.photos' ? 'Photos' : key;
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
