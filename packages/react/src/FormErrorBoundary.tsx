import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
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
  readonly renderError?: FormRenderError | undefined;
}

interface State {
  readonly failed: boolean;
  readonly error: unknown;
}

// The React Native runtime markers, named directly. `oxlint.config.ts` bans `globalThis` and
// `navigator` in this package so a module states the value it reads instead of reaching one
// through the universal object; these declarations are the values, read nothing at module scope,
// and are `undefined` on every host that does not set them (a browser, a Node server render).
// Each read is guarded by `typeof` because a bare read of an absent global throws, and the whole
// check is guarded by `try` because a host may install a throwing getter on any global.
declare const RN$Bridgeless: unknown;
declare const nativeFabricUIManager: unknown;
declare const __turboModuleProxy: unknown;
declare const navigator: { readonly product?: unknown } | undefined;

/**
 * Whether the host doing the painting can render DOM intrinsic elements.
 *
 * One platform-neutral build ships to browsers, to Node and to React Native, so this is the only
 * place that has to ask which of them is painting. React Native has no `'div'` in its view
 * registry and refuses raw text outside a `<Text>`, and an error boundary cannot catch a throw
 * from its own fallback: HTML here would escape as a second, fatal error and unmount the provider
 * whose record the boundary exists to keep. So the markers `react-native` sets at startup are
 * checked lazily, on the fallback path only, and anything that cannot be read answers "no DOM":
 * silence with the session intact beats a crash that discards it.
 */
function canPaintDomPrimitives(): boolean {
  try {
    if (typeof RN$Bridgeless !== 'undefined' && RN$Bridgeless === true) return false;
    if (typeof nativeFabricUIManager !== 'undefined' && nativeFabricUIManager !== null)
      return false;
    if (typeof __turboModuleProxy !== 'undefined' && __turboModuleProxy !== null) return false;
    if (typeof navigator !== 'undefined' && navigator?.product === 'ReactNative') return false;
    return true;
  } catch {
    // A throwing global getter leaves the host unknown, which is not a DOM answer.
    return false;
  }
}

/**
 * What a thrown value says about itself, as one guarded conversion every renderer shares.
 *
 * A throw is not required to be an `Error`, and JavaScript can even build an `Error` whose
 * `message` getter throws. A fallback that crashed on either would unmount the provider the
 * boundary exists to keep, so a value with no conversion contract contributes no detail rather
 * than an exception. Both reference renderers call this too instead of spelling the same `try`
 * again, so every fallback reports a failure identically.
 */
export function renderErrorDetail(error: unknown): string {
  try {
    return String(error instanceof Error ? error.message : error);
  } catch {
    return '';
  }
}

/**
 * The fallback a host that supplies none gets: a diagnostic on a DOM host, nothing on React Native.
 *
 * The session is mounted either way, so a bare fallback loses no entered value; it only declines
 * to paint primitives the platform would refuse. A React Native host that wants a visible fallback
 * passes `renderError` instead (`renderNativeFormError` from the native renderer), and a Web host
 * passing `<RenderedForm>` gets the localized `renderWebFormError` from the web renderer.
 */
function defaultRenderError(error: unknown): ReactNode {
  if (!canPaintDomPrimitives()) return null;
  const detail = renderErrorDetail(error);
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
  if (!(error instanceof Error)) return false;
  try {
    const message: unknown = error.message;
    return typeof message === 'string' && message.startsWith('@azx-pbc/axiom-react:');
  } catch {
    // JavaScript can throw an Error with a missing or throwing message. It is not a named refusal.
    return false;
  }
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
