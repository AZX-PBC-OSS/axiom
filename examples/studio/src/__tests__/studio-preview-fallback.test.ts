// @vitest-environment jsdom
import { cleanup, render, renderHook } from '@testing-library/react';
import { Component, createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compilePreview } from '@azx-pbc/axiom-builder';
import type { AuthoringDocument, PreviewSuccess } from '@azx-pbc/axiom-builder';
import { openDraft } from '../studio/authoring.js';
import {
  commitCompiledPreview,
  lastCompiledPreview,
  useLastCompiledPreview,
} from '../studio/preview.js';
import type { DraftSession } from '../studio/session.js';

/**
 * The preview a draft that stops compiling keeps showing.
 *
 * The pane promises "the last version that compiled", so the answer belongs to one editing
 * session: the preview a session committed is what its own later, uncompilable documents fall back
 * to, and another session opening the same form must not inherit it. Reading during render is
 * strictly pure — only a committed render records a preview, so a discarded render never poisons
 * the fallback and a valid edit schedules no second effect-driven re-render.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

class CatchBoundary extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

describe('the last preview a session compiled', () => {
  it('never mutates retained state during a pure read', () => {
    const session = openDraft(documentAt(1));
    const preview = previewOf(1);

    expect(lastCompiledPreview(session, preview)).toBe(preview);
    // Without a commit, reading `preview` did not populate the retained fallback cache.
    expect(lastCompiledPreview(session, undefined)).toBeUndefined();
  });

  it('answers with the preview its own session committed', () => {
    const session = openDraft(documentAt(1));
    const preview = previewOf(1);

    commitCompiledPreview(session, preview);
    // A document that does not compile asks for the session's own last committed preview.
    expect(lastCompiledPreview(session, undefined)).toBe(preview);
  });

  it('does not answer for a session that has committed nothing', () => {
    const builder = openDraft(documentAt(1));
    commitCompiledPreview(builder, previewOf(1));

    const other = openDraft(documentAt(1));
    expect(lastCompiledPreview(other, undefined)).toBeUndefined();
  });

  it('keeps the later committed preview of a session over the earlier one', () => {
    const session = openDraft(documentAt(1));
    const first = previewOf(1);
    const second = previewOf(2);

    commitCompiledPreview(session, first);
    commitCompiledPreview(session, second);

    expect(lastCompiledPreview(session, undefined)).toBe(second);
  });

  it('falls back to the last committed preview on an invalid draft without extra renders on valid edits', () => {
    const session = openDraft(documentAt(1));
    const first = previewOf(1);
    const second = previewOf(2);
    let renderCount = 0;

    const { result, rerender } = renderHook(
      (props: { readonly session: DraftSession; readonly preview: PreviewSuccess | undefined }) => {
        renderCount += 1;
        return useLastCompiledPreview(props.session, props.preview);
      },
      { initialProps: { session, preview: first as PreviewSuccess | undefined } },
    );

    expect(result.current).toBe(first);
    expect(renderCount).toBe(1);

    // Valid edit: commits the new preview without scheduling an effect-driven second render.
    rerender({ session, preview: second });
    expect(result.current).toBe(second);
    expect(renderCount).toBe(2);

    // Invalid draft: falls back to the last committed preview (`second`).
    rerender({ session, preview: undefined });
    expect(result.current).toBe(second);
    expect(renderCount).toBe(3);

    // A fresh session that starts invalid does not inherit the previous session's preview.
    const fresh = openDraft(documentAt(1));
    rerender({ session: fresh, preview: undefined });
    expect(result.current).toBeUndefined();
    expect(renderCount).toBe(4);
  });

  it('does not retain a preview from a render that throws and is discarded before commit', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const session = openDraft(documentAt(1));
    const committed = previewOf(1);
    const discarded = previewOf(2);

    function PreviewHarness(props: {
      readonly preview: PreviewSuccess | undefined;
      readonly abortDuringRender: boolean;
    }): ReactElement {
      const retained = useLastCompiledPreview(session, props.preview);
      if (props.abortDuringRender) {
        throw new Error('render aborted before commit');
      }
      return createElement('span', {
        'data-retained-hash': retained?.sourceHash ?? 'none',
      });
    }

    // Commit `committed` first.
    const committedView = render(
      createElement(PreviewHarness, { preview: committed, abortDuringRender: false }),
    );
    expect(
      committedView.container
        .querySelector('[data-retained-hash]')
        ?.getAttribute('data-retained-hash'),
    ).toBe(committed.sourceHash);
    committedView.unmount();

    // Run a render with `discarded` that calls `useLastCompiledPreview` and throws before commit.
    const abortedView = render(
      createElement(
        CatchBoundary,
        null,
        createElement(PreviewHarness, { preview: discarded, abortDuringRender: true }),
      ),
    );
    abortedView.unmount();

    // Next render has an invalid draft: it must still fall back to `committed`, not `discarded`.
    const fallbackView = render(
      createElement(PreviewHarness, { preview: undefined, abortDuringRender: false }),
    );
    expect(
      fallbackView.container
        .querySelector('[data-retained-hash]')
        ?.getAttribute('data-retained-hash'),
    ).toBe(committed.sourceHash);
  });
});
