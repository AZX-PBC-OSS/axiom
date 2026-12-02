import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CaptureProbe } from './capture-probe';
import { CatalogProbe } from './catalog-probe';
import { CheckpointProbe } from './checkpoint-probe';
import { LayoutProbe } from './layout-probe';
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

// A layout probe is a fixture of the example, not a route of the product: it is the page the
// measured overflow, RTL and touch-target cases open. It has no API, no draft and no record.
const probe = new URLSearchParams(window.location.search).get('probe');

createRoot(container).render(
  <StrictMode>
    {probe === 'layout' ? (
      <LayoutProbe />
    ) : probe === 'checkpoints' ? (
      <CheckpointProbe />
    ) : probe === 'catalog' ? (
      <CatalogProbe />
    ) : probe === 'capture' ? (
      <CaptureProbe {...(principal === undefined ? {} : { principal })} />
    ) : (
      <App {...(principal === undefined ? {} : { principal })} />
    )}
  </StrictMode>,
);
