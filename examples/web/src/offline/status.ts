import { resolveLocale } from '@azx-pbc/axiom-web/format';
import { chromeFor } from '../host-copy';
import type { QueueSnapshot } from './queue';

/**
 * The one line that answers "am I online, and is anything waiting to send".
 *
 * It is mounted beside the application, not inside it: the host shell and the queue are facts
 * about the device, and a line that is only reachable after opening Settings cannot answer a
 * question the reader has while the form is in front of them. The line is a polite live region,
 * so a queue transition is announced without moving focus. It tracks the document's `lang`
 * attribute so its text, `lang` and `dir` stay aligned with the active locale.
 */

export type ShellState = 'pending' | 'ready' | 'unavailable';
export type QueueAvailability = 'pending' | 'ready' | 'unavailable' | 'absent';

export interface StatusView {
  readonly online: boolean;
  readonly pending: number;
  readonly failed: number;
  /** Rows this build could not read, kept in quarantine rather than sent or deleted. */
  readonly unreadable: number;
  readonly flushing?: { readonly index: number; readonly total: number };
  readonly shell: ShellState;
  readonly queue: QueueAvailability;
}

/**
 * The exact sentence the line paints, in one place so a unit test can pin every arm.
 *
 * The product's words are these three: `Offline · 2 waiting to send`, `Sending 1 of 2` and
 * `All sent` (localised across all nine host locales). "Ready" is deliberately absent: a queued
 * record is not ready, and a line that said so would be the same dishonesty as a receipt that
 * claimed a server had sealed it. An unreadable row is never "sent": it is named beside whatever
 * else is true, and it is the only sentence when nothing else is.
 */
export function statusText(view: StatusView, locale?: string): string {
  const chrome = chromeFor(locale);
  const note = view.unreadable > 0 ? chrome.statusUnreadable(view.unreadable) : undefined;
  const withNote = (base: string): string => (note === undefined ? base : `${base} · ${note}`);
  let base: string;
  if (view.queue === 'unavailable') {
    base = chrome.statusSendingUnavailable;
  } else if (!view.online) {
    if (view.pending > 0) {
      base = withNote(`${chrome.statusOffline} · ${chrome.statusWaitingToSend(view.pending)}`);
    } else if (view.failed > 0) {
      base = withNote(`${chrome.statusOffline} · ${chrome.statusFailedToSend(view.failed)}`);
    } else if (note !== undefined) {
      base = `${chrome.statusOffline} · ${note}`;
    } else {
      base = `${chrome.statusOffline} · ${chrome.statusAllSent}`;
    }
  } else if (view.flushing !== undefined) {
    base = withNote(chrome.statusSendingOf(view.flushing.index, view.flushing.total));
  } else if (view.pending > 0) {
    base = withNote(chrome.statusWaitingToSend(view.pending));
  } else if (view.failed > 0) {
    base = withNote(chrome.statusFailedToSend(view.failed));
  } else if (note !== undefined) {
    base = note;
  } else {
    base = chrome.statusAllSent;
  }
  if (view.shell === 'unavailable') {
    return view.queue === 'ready'
      ? `${chrome.statusOnlineOnly} · ${base}`
      : chrome.statusOfflineCopyUnavailable;
  }
  return base;
}

function documentLocale(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const lang = document.documentElement.getAttribute('lang');
  return lang === null || lang === '' ? undefined : lang;
}

export interface StatusLineOptions {
  /** Removes the rows the line says are kept but not sent: failed rows and quarantine. */
  readonly onRemoveFromDevice?: () => void;
}

export interface StatusLine {
  /** Repaint with the current facts. A repeated sentence is not written again. */
  readonly update: (view: StatusView) => void;
}

const STYLE_ID = 'axiom-offline-status-style';

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID) !== null) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  // The page's stylesheet belongs to the application and to another lane's layout work. The
  // device line ships its own rule, and hides itself on paper: a status about connectivity is
  // not part of a printed receipt. Every colour is a token, so the line follows the scheme the
  // page is in — a hardcoded dark chip is a dark blob on a dark page, and `#b42318` on the dark
  // surface measures 2.75:1, below AA.
  style.textContent = [
    '.ax-offline-status{position:fixed;inset-inline-start:0.75rem;',
    'bottom:calc(var(--ax-action-bar-height,0px) + 0.75rem);z-index:80;',
    'max-width:calc(100vw - 1.5rem);display:flex;align-items:center;gap:0.375rem;',
    'pointer-events:none}',
    '.ax-offline-status__text{margin:0;padding:0.375rem 0.625rem;',
    'border:1px solid var(--ax-border);border-radius:var(--ax-radius-0);',
    'background:var(--ax-surface-3);color:var(--ax-fg);',
    'font:500 0.8125rem/1.3 system-ui,-apple-system,"Segoe UI",sans-serif;',
    'white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ax-offline-status__remove{padding:0.375rem 0.625rem;border-radius:var(--ax-radius-0);',
    'border:1px solid var(--ax-border-strong);background:var(--ax-surface);color:var(--ax-fg);',
    'font:600 0.8125rem/1.3 system-ui,-apple-system,"Segoe UI",sans-serif;',
    'pointer-events:auto;cursor:pointer}',
    '.ax-offline-status__remove[hidden]{display:none}',
    '@media print{.ax-offline-status{display:none}}',
    'section[data-receipt][data-queue-receipt]::after{content:attr(data-queue-message);',
    'display:block;margin-block-start:0.75rem;padding:0.5rem 0.75rem;',
    'border:1px solid currentColor;font:500 0.875rem/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;',
    'white-space:normal}',
    'section[data-receipt][data-queue-receipt="failed"]::after{color:var(--ax-danger)}',
  ].join('');
  document.head.append(style);
}

/** Mounts the line once. Calling it twice reuses the first element. */
export function mountStatusLine(options: StatusLineOptions = {}): StatusLine {
  ensureStyle();
  let container = document.querySelector<HTMLElement>('[data-offline-status]');
  // An older build mounted the line as a bare paragraph. Replace it so the remove action has a
  // sibling rather than a button nested inside a live region.
  if (container !== null && container.querySelector('[data-offline-remove]') === null) {
    container.remove();
    container = null;
  }
  const initialLocale = documentLocale();
  const initialChrome = chromeFor(initialLocale);
  const initialLanguage = resolveLocale(initialLocale).language;
  if (container === null) {
    container = document.createElement('div');
    container.className = 'ax-offline-status';
    container.setAttribute('data-offline-status', '');
    container.setAttribute('lang', initialLanguage);
    container.setAttribute('dir', initialLanguage === 'ar' ? 'rtl' : 'ltr');
    const text = document.createElement('p');
    text.className = 'ax-offline-status__text';
    text.setAttribute('role', 'status');
    text.setAttribute('aria-live', 'polite');
    text.setAttribute('aria-atomic', 'true');
    text.textContent = initialChrome.statusConnecting;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'ax-offline-status__remove';
    remove.setAttribute('data-offline-remove', '');
    remove.textContent = initialChrome.statusRemoveFromDevice;
    remove.hidden = true;
    container.append(text, remove);
    document.body.append(container);
  }
  const line = container.querySelector<HTMLElement>('.ax-offline-status__text');
  const remove = container.querySelector<HTMLButtonElement>('[data-offline-remove]');
  if (line === null || remove === null) {
    return { update: () => undefined };
  }
  const root = container;
  // Assign rather than add: a second mount reuses the element and must not stack removers.
  remove.onclick = () => options.onRemoveFromDevice?.();
  let lastView: StatusView | undefined;
  const paint = (view: StatusView): void => {
    const locale = documentLocale();
    const language = resolveLocale(locale).language;
    const chrome = chromeFor(locale);
    root.setAttribute('lang', language);
    root.setAttribute('dir', language === 'ar' ? 'rtl' : 'ltr');
    const text = statusText(view, locale);
    if (line.textContent !== text) line.textContent = text;
    if (remove.textContent !== chrome.statusRemoveFromDevice) {
      remove.textContent = chrome.statusRemoveFromDevice;
    }
    line.setAttribute('data-online', String(view.online));
    line.setAttribute('data-pending', String(view.pending));
    line.setAttribute('data-failed', String(view.failed));
    line.setAttribute('data-unreadable', String(view.unreadable));
    line.setAttribute('data-offline-shell', view.shell);
    line.setAttribute('data-queue', view.queue);
    // The container carries the same facts so external observers may read either element.
    root.setAttribute('data-online', String(view.online));
    root.setAttribute('data-pending', String(view.pending));
    root.setAttribute('data-failed', String(view.failed));
    root.setAttribute('data-unreadable', String(view.unreadable));
    root.setAttribute('data-offline-shell', view.shell);
    root.setAttribute('data-queue', view.queue);
    if (view.flushing === undefined) line.removeAttribute('data-flushing');
    else
      line.setAttribute(
        'data-flushing',
        `${String(view.flushing.index)}/${String(view.flushing.total)}`,
      );
    // The action removes the rows the line is talking about, and nothing that is still waiting.
    const removable = view.failed > 0 || view.unreadable > 0;
    remove.hidden = !removable;
    remove.setAttribute(
      'aria-label',
      view.unreadable > 0
        ? chrome.statusRemoveFailedAndUnreadableLabel
        : chrome.statusRemoveFailedLabel,
    );
  };
  if (typeof MutationObserver === 'function') {
    const langObserver = new MutationObserver(() => {
      if (!root.isConnected) {
        langObserver.disconnect();
        return;
      }
      if (lastView !== undefined) {
        paint(lastView);
        return;
      }
      const locale = documentLocale();
      const language = resolveLocale(locale).language;
      const chrome = chromeFor(locale);
      root.setAttribute('lang', language);
      root.setAttribute('dir', language === 'ar' ? 'rtl' : 'ltr');
      line.textContent = chrome.statusConnecting;
      remove.textContent = chrome.statusRemoveFromDevice;
    });
    langObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang'],
    });
  }
  return {
    update: (view) => {
      lastView = view;
      paint(view);
    },
  };
}

/** The view a snapshot and the device's two capabilities produce. */
export function statusViewOf(
  snapshot: QueueSnapshot,
  shell: ShellState,
  queue: QueueAvailability,
): StatusView {
  return {
    online: snapshot.online,
    pending: snapshot.pending,
    failed: snapshot.failed,
    unreadable: snapshot.unreadable,
    ...(snapshot.flushing === undefined ? {} : { flushing: snapshot.flushing }),
    shell,
    queue,
  };
}
