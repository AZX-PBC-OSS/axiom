// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AuthoringDocument } from '@azx-pbc/axiom-builder';
import { StudioCopyContext, studioCopy } from '../copy.js';
import { Canvas } from '../editor/Canvas.js';
import { Tray } from '../editor/Tray.js';

/**
 * Verifies the empty canvas and question tray chrome read from `StudioCopy` across all four
 * Studio locales rather than rendering hardcoded English strings.
 */

afterEach(cleanup);

const EMPTY_DOC: AuthoringDocument = {
  schemaId: 's_empty_copy',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'es', 'pt', 'fr'],
  defaultLocale: 'en',
  fields: [],
  rules: [],
  layout: [],
  messages: {},
};

describe('Studio Canvas and Tray localized chrome', () => {
  it.each(['en', 'es', 'pt', 'fr'] as const)(
    'renders empty canvas and tray heading from studioCopy(%s)',
    (locale) => {
      const copy = studioCopy(locale);
      const { container } = render(
        <StudioCopyContext.Provider value={copy}>
          <Tray onAddField={() => undefined} onAddTable={() => undefined} inside={undefined} />
          <Canvas
            document={EMPTY_DOC}
            locale={locale}
            selection={undefined}
            collapsed={new Set()}
            note={undefined}
            onToggleCollapse={() => undefined}
            onSelect={() => undefined}
            onCommand={() => ({ accepted: true })}
            onAddField={() => undefined}
          />
        </StudioCopyContext.Provider>,
      );

      expect(container.querySelector('.studio-tray__title')?.textContent).toBe(
        copy.editor.trayTitle,
      );
      const empty = container.querySelector('.studio-canvas__empty');
      expect(empty?.textContent).toContain(copy.editor.emptyCanvasTitle);
      expect(empty?.textContent).toContain(copy.editor.emptyCanvasDescription);
    },
  );
});
