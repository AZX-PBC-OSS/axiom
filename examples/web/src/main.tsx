import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CaptureFixture } from './capture-fixture';
import { CatalogFixture } from './catalog-fixture';
import { CheckpointFixture } from './checkpoint-fixture';
import { ControlsFixture } from './controls-fixture';
import { LayoutFixture } from './layout-fixture';
import { RevealFocusFixture } from './reveal-focus-fixture';
import { startOfflineSupport } from './offline/register';
import { applyTheme, readTheme } from './theme';

// Paint the stored appearance before the first render, so the page opens in the scheme the
// reader left it in rather than flashing the default.
applyTheme(readTheme());

// Keep the built shell on the device, queue a submission that cannot reach the server, and
// state both facts beside the application. It fails into online-only; it never throws here.
startOfflineSupport();

const container = document.getElementById('root');
if (container === null) throw new Error('index.html has no #root element');

// A journey may ask for a principal; the served API answers for it. The application never
// chooses one itself — the credential is whatever the page was opened under.
const principal = new URLSearchParams(window.location.search).get('principal') ?? undefined;

// Standalone example fixtures, not product routes: they are the pages the measured overflow, RTL,
// checkpoint, catalog, capture, and reveal cases open.
const fixture = new URLSearchParams(window.location.search).get('fixture');

createRoot(container).render(
  <StrictMode>
    {fixture === 'layout' ? (
      <LayoutFixture />
    ) : fixture === 'checkpoints' ? (
      <CheckpointFixture />
    ) : fixture === 'catalog' ? (
      <CatalogFixture />
    ) : fixture === 'capture' ? (
      <CaptureFixture {...(principal === undefined ? {} : { principal })} />
    ) : fixture === 'controls' ? (
      <ControlsFixture />
    ) : fixture === 'reveal-focus' ? (
      <RevealFocusFixture />
    ) : (
      <App {...(principal === undefined ? {} : { principal })} />
    )}
  </StrictMode>,
);
