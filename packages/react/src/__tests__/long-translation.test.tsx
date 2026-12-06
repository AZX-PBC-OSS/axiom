// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useFormatMessage, useSection } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * A translated sentence half again the English length reaches the layout whole.
 *
 * A translation regularly runs longer than its source, and the headless slice carries the
 * full sentence: nothing in the message or layout path truncates it on the way to the host.
 * The host wraps it instead of clipping it, so this also pins the seam the library owns:
 * the rendered title keeps the whole sentence with no truncating style of its own.
 */

const EN_TITLE = 'Summary';
const DE_TITLE = 'Zusammenfassender Gesamtbericht zu allen erfassten Eingaben';

const LONG_SCHEMA: CompiledSchema = {
  schemaId: 'react_long_translation',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'de'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
  messages: {
    'title.report': {
      en: { source: EN_TITLE, locale: 'en', nodes: [{ kind: 'content', value: EN_TITLE }] },
      de: { source: DE_TITLE, locale: 'de', nodes: [{ kind: 'content', value: DE_TITLE }] },
    },
  },
  layout: [
    {
      kind: 'section',
      sectionId: 'sec_report',
      titleKey: 'title.report',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_note', colSpan: 1 }],
    },
  ],
};

const ACCESS = [{ fieldId: 'f_note', access: 'read_write' }] as const;

function TitleReader(): ReactElement {
  const german = useFormatMessage('de');
  const section = useSection('sec_report', german);
  return <h2 data-testid="report-title">{section.text}</h2>;
}

describe('a sentence half again the English length', () => {
  it('is at least fifty percent longer than its source', () => {
    expect(DE_TITLE.length).toBeGreaterThanOrEqual(EN_TITLE.length * 1.5);
  });

  it('reaches the section and the rendered title whole, with nothing to clip it', () => {
    render(
      <FormProvider compiled={LONG_SCHEMA} initialValues={{}} access={ACCESS}>
        <TitleReader />
      </FormProvider>,
    );
    const title = document.querySelector<HTMLElement>('[data-testid="report-title"]');
    expect(title?.textContent).toBe(DE_TITLE);
    // The headless slice carries the full sentence, and the rendered title keeps it without
    // a truncating style of its own: wrapping is the host sheet's work, clipping is not.
    expect(title?.style.whiteSpace).toBe('');
    expect(title?.style.overflow).toBe('');
    expect(title?.style.textOverflow).toBe('');
  });
});
