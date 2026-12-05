import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { StudioErrorBoundary } from './error-boundary.js';
import { storedLocale } from './studio/draft-storage.js';
import { Gallery } from './ui/gallery.js';
import '@azx-pbc/axiom-form-builder/styles.css';
import './ui/tokens.css';
import './ui/components.css';
import './studio.css';

const container = document.getElementById('root');
if (container === null) throw new Error('the page has no #root element to mount the studio into');
const showGallery = new URLSearchParams(window.location.search).has('ui');
createRoot(container).render(
  <StrictMode>
    {/* The boundary wraps the application so a failure in it still renders a recovery page. It
        speaks the language the saved work records, because the page that would have said which
        language it was running in is the one that failed. */}
    <StudioErrorBoundary locale={showGallery ? 'en' : storedLocale()}>
      {showGallery ? <Gallery /> : <App />}
    </StudioErrorBoundary>
  </StrictMode>,
);
