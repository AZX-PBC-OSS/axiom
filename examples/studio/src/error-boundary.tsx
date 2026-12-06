import { renderErrorDetail } from '@azx-pbc/axiom-react';
import { AlertCircle } from 'lucide-react';
import type { ErrorInfo, ReactElement, ReactNode } from 'react';
import { Component, useEffect, useRef, useState } from 'react';
import type { StudioCopy } from './copy.js';
import { studioCopy } from './copy.js';
import { copyText } from './studio/clipboard.js';
import { clearDraft } from './studio/draft-storage.js';
import type { DraftSurface } from './studio/draft-storage.js';
import { chromeLocaleAttributesOf } from './studio/locale-attributes.js';
import { MAIN_CONTENT_ID } from './studio/skip-link.js';
import { Button } from './ui/Button.js';
import { Icon } from './ui/Icon.js';

/**
 * The boundary that keeps a failed render inside a recovery page.
 *
 * A React error thrown while rendering unmounts the whole tree, so without a boundary an ordinary
 * programmer error (a stale artifact a binding refuses, a document shape the renderer did not
 * expect) leaves a white page with no reload, no way to keep or drop the saved work, and nothing
 * to report. This boundary is the containment: the page around it is replaced by one localized
 * recovery page, and the console still receives the failure and the component stack a developer
 * needs.
 *
 * It is a class only because `getDerivedStateFromError` and `componentDidCatch` exist on no other
 * kind of component; the recovery page itself is an ordinary function component. It deliberately
 * never sees an expected refusal: the store states those as values, so they reach the panel that
 * asked for the change and never reach this boundary.
 */
export interface StudioErrorBoundaryProps {
  /**
   * The language the recovery page speaks.
   *
   * The page that failed cannot answer this itself, so the host states it: the studio's own
   * chrome locale where it is mounted under the application, and the language the author last
   * worked in where it wraps the application itself.
   */
  readonly locale: string;
  /** The session whose saved work Reset forgets; the root boundary leaves it to the boot fallback. */
  readonly surface?: DraftSurface | undefined;
  readonly children: ReactNode;
}

/** The one failure a boundary keeps: the thrown value, exactly as React received it. */
interface Failure {
  readonly error: unknown;
}

interface StudioErrorBoundaryState {
  readonly failure: Failure | undefined;
}

export class StudioErrorBoundary extends Component<
  StudioErrorBoundaryProps,
  StudioErrorBoundaryState
> {
  override state: StudioErrorBoundaryState = { failure: undefined };

  static getDerivedStateFromError(error: unknown): StudioErrorBoundaryState {
    return { failure: { error } };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    // The recovery page says what a person can do; the console keeps the cause and the component
    // stack that a developer traces it with.
    console.error('the studio could not render', error, info.componentStack);
  }

  override render(): ReactNode {
    const failure = this.state.failure;
    if (failure === undefined) return this.props.children;
    return (
      <StudioRecovery locale={this.props.locale} failure={failure} surface={this.props.surface} />
    );
  }
}

/** What the clipboard did with the failure, so the copy action never looks silently successful. */
type CopyState = 'idle' | 'copied' | 'refused';

/** The failure as the text a developer pastes into a report. */
function failureText(failure: Failure): string {
  const error = failure.error;
  if (error instanceof Error) {
    try {
      const stack: unknown = error.stack;
      if (typeof stack === 'string' && stack !== '') return stack;
    } catch {
      // A host stack is optional and can be inaccessible; the shared conversion below is guarded.
    }
  }
  return renderErrorDetail(error);
}

/**
 * The recovery page: what happened, and the three ways out.
 *
 * Reset and reload are separate actions because they answer different questions. Reload keeps the
 * work saved on this device, and is enough when the failure was a one-off. Reset forgets that work
 * through the same discard path the page's own discard control uses, for the case where the saved
 * document is what keeps the render failing.
 */
function StudioRecovery(props: {
  readonly locale: string;
  readonly failure: Failure;
  readonly surface?: DraftSurface | undefined;
}): ReactElement {
  // Read from the catalogue rather than the context: the provider that supplied it is part of the
  // tree that just failed, and this page renders above it.
  const copy: StudioCopy = studioCopy(props.locale);
  const attributes = chromeLocaleAttributesOf(props.locale);
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const region = useRef<HTMLDivElement>(null);
  const copyRevision = useRef(0);
  const details = failureText(props.failure);
  // Once, on arrival: the page the author was reading is gone, so the recovery page takes focus
  // and a keyboard or screen-reader author hears what happened. Nothing later steals it back, so
  // the copy action's own announcement reads from the control that was pressed.
  useEffect(() => {
    region.current?.focus();
  }, []);
  return (
    <div
      ref={region}
      id={MAIN_CONTENT_ID}
      role="alert"
      tabIndex={-1}
      className="studio-recovery"
      data-studio-recovery=""
      lang={attributes.lang}
      dir={attributes.dir}
    >
      <Icon icon={AlertCircle} className="studio-recovery__icon" />
      <h1 className="studio-recovery__title">{copy.errorBoundary.title}</h1>
      <p>{copy.errorBoundary.body}</p>
      <div className="studio-recovery__actions">
        <Button variant="primary" data-recovery-reload="" onClick={() => reloadPage()}>
          {copy.errorBoundary.reload}
        </Button>
        <Button
          variant="danger"
          data-recovery-reset=""
          aria-describedby="studio-recovery-reset-hint"
          onClick={() => resetSavedWork(props.surface)}
        >
          {copy.errorBoundary.reset}
        </Button>
        <Button
          data-recovery-copy=""
          onClick={() => {
            copyRevision.current += 1;
            const revision = copyRevision.current;
            void copyText(details).then((copied) => {
              if (copyRevision.current === revision) {
                setCopyState(copied ? 'copied' : 'refused');
              }
            });
          }}
        >
          {copy.errorBoundary.copy}
        </Button>
      </div>
      <p className="ax-muted" id="studio-recovery-reset-hint">
        {copy.errorBoundary.resetHint}
      </p>
      <p role="status" aria-live="polite" data-recovery-copy-state={copyState}>
        {copyState === 'copied'
          ? copy.errorBoundary.copied
          : copyState === 'refused'
            ? copy.errorBoundary.copyRefused
            : null}
      </p>
      {/* The failure's own words are the engine's: they name modules and internals a person
          cannot act on, so they sit behind the disclosure this catalogue marks out of the
          plain-language gate and the copy action is what hands them to a developer. */}
      <details className="ax-advanced" data-developer-surface="">
        <summary>{copy.errorBoundary.details}</summary>
        <pre data-recovery-details="">{details}</pre>
      </details>
    </div>
  );
}

function reloadPage(): void {
  globalThis.location.reload();
}

/**
 * Forgets the saved work and reloads, so the page opens on the gallery rather than on the document
 * that failed: the discard path is the one the page's own discard control uses.
 */
function resetSavedWork(surface?: DraftSurface): void {
  clearDraft(surface);
  reloadPage();
}
