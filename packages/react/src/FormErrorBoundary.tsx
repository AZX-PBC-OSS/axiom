import { Component } from 'react';
import type { ErrorInfo, ReactElement, ReactNode } from 'react';
import { AxiomError } from '@azx-pbc/axiom-runtime';

/** What a host may render in place of a tree that threw while painting. */
export type FormRenderError = (error: unknown) => ReactNode;

/** The props a provider passes to its render boundary. */
export interface FormErrorBoundaryProps {
  readonly children: ReactNode;
  /**
   * The host's fallback for a render that threw.
   *
   * A host that paints a sentence in its own locale, or a retry affordance, states it here. The
   * session is still mounted either way: the values already entered belong to the provider, not
   * to the subtree an error unmounted, so they are not discarded with it.
   */
  readonly renderError?: FormRenderError;
}

interface State {
  readonly failed: boolean;
  readonly error: unknown;
}

/** The fallback a host that supplies none gets: a diagnostic, never a blank page. */
function defaultRenderError(error: unknown): ReactElement {
  const detail = error instanceof Error ? error.message : String(error);
  return (
    <div role="alert" data-form-render-error="">
      This form could not be displayed. The answers already entered are still held by this page.
      <span data-form-render-error-detail=""> {detail}</span>
    </div>
  );
}

/**
 * Whether the throw is one of this layer's stated refusals rather than a paint failure.
 *
 * A runtime `AxiomError` and the bindings' own named errors are the contract a host programs
 * against; swallowing them would turn a wrong field id into a painted apology. Everything else
 * is an unexpected render error, which the boundary is for.
 */
function isBindingRefusal(error: unknown): boolean {
  if (error instanceof AxiomError) return true;
  return error instanceof Error && error.message.startsWith('@azx-pbc/axiom-react:');
}

/**
 * The last line of defence between a control's render and the page around it.
 *
 * A class is the only way React exposes an error boundary, and this is the lifecycle it exists
 * for. The boundary sits *inside* the provider, so the session — the record, the touched facts,
 * the subscription caches — survives a subtree that threw: only the painted tree is replaced.
 * It is not a substitute for a formatter that refuses to throw; it is what keeps one unexpected
 * message or value from taking the whole page with it.
 */
export class FormErrorBoundary extends Component<FormErrorBoundaryProps, State> {
  override state: State = { failed: false, error: undefined };

  static getDerivedStateFromError(error: unknown): State {
    return { failed: true, error };
  }

  override componentDidCatch(_error: unknown, _info: ErrorInfo): void {
    // React has already been told, and the fallback is the diagnostic. Logging here would
    // duplicate a host's own reporting and would make the library own a channel it does not.
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const error = this.state.error;
    // A documented refusal is the binding contract, not a paint failure: an undeclared field, a
    // layout node the artifact does not state, a strict message key. Those propagate to the host
    // that made the mistake, exactly as before. The boundary exists for an unexpected render
    // throw — a host formatter, a value path — where replacing the subtree beats blanking the page.
    if (isBindingRefusal(error)) throw error;
    return this.props.renderError === undefined
      ? defaultRenderError(error)
      : this.props.renderError(error);
  }
}
