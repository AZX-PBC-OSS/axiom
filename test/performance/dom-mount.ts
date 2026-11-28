import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { formElement } from './fixtures.js';

/**
 * One client mount, which is the only render that subscribes.
 *
 * `renderToStaticMarkup` calls `useSyncExternalStore`'s server snapshot and never runs the
 * subscribe callback, so a server render cannot prove a binding subscribes. This module mounts
 * the same tree into a real DOM root (jsdom under the bench) and flushes the commit
 * synchronously, so every `useSyncExternalStore` below the provider has registered by the time
 * the function returns. It measures the client path — derive, subscribe, DOM creation and
 * mutation — and excludes only style, layout and paint, which a DOM-free or jsdom root does not
 * perform.
 */
export function mountFormInDom(controlCount: number): string {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    flushSync(() => {
      root.render(formElement(controlCount));
    });
    return container.innerHTML;
  } finally {
    flushSync(() => {
      root.unmount();
    });
    container.remove();
  }
}
