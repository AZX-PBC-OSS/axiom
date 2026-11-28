import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PreviewApp } from './app';
import { readPreviewDocument } from './protocol';

/**
 * The browser entry a preview serves.
 *
 * The compiled draft arrives as JSON in the page rather than as a module the bundler builds, so
 * one running server can render whichever document it was pointed at.
 */

function parseJson(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  return parsed;
}

const data = document.getElementById('preview-data');
if (data === null) throw new Error('the preview page has no preview data');
const container = document.getElementById('root');
if (container === null) throw new Error('the preview page has no root element');

const preview = readPreviewDocument(parseJson(data.textContent ?? ''));

createRoot(container).render(
  <StrictMode>
    <PreviewApp document={preview} />
  </StrictMode>,
);
