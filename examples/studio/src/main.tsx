import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { Gallery } from './ui/gallery.js';
import '@azx-pbc/axiom-form-builder/styles.css';
import './ui/tokens.css';
import './ui/components.css';
import './studio.css';

const container = document.getElementById('root');
if (container === null) throw new Error('the page has no #root element to mount the studio into');
const showGallery = new URLSearchParams(window.location.search).has('ui');
createRoot(container).render(<StrictMode>{showGallery ? <Gallery /> : <App />}</StrictMode>);
