/**
 * Declarative scoped theme boundary. Sets `data-ax-scheme`, `data-ax-density`, and validated
 * inline `--ax-*` custom properties on its wrapper element without touching `document.documentElement`.
 *
 * The token map is validated as a whole before it reaches the element, and a refused map is not
 * applied at all: the scope keeps painting the theme it last accepted, axes included. A scope
 * that has never accepted a map states its axes and restates no token.
 *
 * Once mounted, the tokens are applied imperatively rather than through the style prop.
 * Withdrawing one removes only this scope's statement, revealing a newer `applyBrandAccent` or
 * `applyTheme` statement when one exists and otherwise restoring the host's inline value.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { stateHostInline, stateInline, statementOf, withdrawInline } from './inline-statements.js';
import type { ThemeDensity, ThemeScheme } from './presets.js';
import { validateTokenOverrides } from './token-overrides.js';
import type { ThemeTokens, TokenOverrideRefusal } from './token-overrides.js';

/**
 * Inline styles a scope accepts, including `--ax-*` custom properties.
 *
 * React's `CSSProperties` is closed to custom properties, and an inline token a host restates here
 * is exactly the value a withdrawn token has to fall back to.
 */
export type ThemeScopeStyle = CSSProperties & {
  readonly [custom: `--${string}`]: string | undefined;
};

/** The props a scoped theme boundary paints from. */
export interface ThemeScopeProps {
  /** The colour scheme this subtree paints with; omitted, it inherits its host's. */
  readonly scheme?: ThemeScheme | undefined;
  /** The density this subtree paints with; omitted, it inherits its host's. */
  readonly density?: ThemeDensity | undefined;
  /**
   * The `--ax-*` tokens to restate here, validated against the token contract.
   *
   * A refused map is not applied: the scope keeps the last map it accepted, so a malformed
   * update cannot clear a theme that works.
   */
  readonly tokens?: ThemeTokens | undefined;
  /** Called with the refusal when `tokens` is rejected; never during render. */
  readonly onRefused?: ((refusal: TokenOverrideRefusal) => void) | undefined;
  /** The host's own class names. */
  readonly className?: string | undefined;
  /** The host's own inline style; the validated tokens win on a name both restate. */
  readonly style?: ThemeScopeStyle | undefined;
  /** The subtree that reads the tokens. */
  readonly children?: ReactNode;
}

/** One accepted application: the axes a subtree paints with and its validated overrides. */
interface AcceptedTheme {
  readonly scheme: ThemeScheme | undefined;
  readonly density: ThemeDensity | undefined;
  readonly overrides: Readonly<Record<string, string>>;
}

const NO_OVERRIDES: Readonly<Record<string, string>> = {};

/** Whether two validated maps restate exactly the same tokens with the same values. */
function sameOverrides(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const names = Object.keys(left);
  return (
    names.length === Object.keys(right).length && names.every((name) => left[name] === right[name])
  );
}

function sameTheme(accepted: AcceptedTheme | null, applied: AcceptedTheme): boolean {
  return (
    accepted !== null &&
    accepted.scheme === applied.scheme &&
    accepted.density === applied.density &&
    sameOverrides(accepted.overrides, applied.overrides)
  );
}

/**
 * The custom properties the host's own `style` prop restates.
 *
 * They are the values a withdrawn token falls back to. Tracking both the current and previous
 * declarations also lets the commit effect protect a newer imperative statement from React's
 * style diff when the host changes or removes a declaration.
 */
function declaredTokens(style: ThemeScopeStyle | undefined): ReadonlyMap<string, string> {
  const declared = new Map<string, string>();
  for (const [name, value] of Object.entries(style ?? {})) {
    if (name.startsWith('--') && typeof value === 'string') declared.set(name, value);
  }
  return declared;
}

/**
 * Whether the client has taken the tokens over, as an environment read rather than a subscription.
 *
 * Nothing ever notifies: React asks for the client value on a client render, and for the server
 * value during hydration, then re-reads once the tree has hydrated. That is the one supported way
 * to answer "has hydration finished" during render, which is what keeps the hydrating frame's
 * markup identical to the server's.
 */
const subscribeToHydration = (): (() => void) => () => {};
const reportHydrated = (): boolean => true;
const reportServer = (): boolean => false;

/** The writer identity this component states its tokens under. */
const SCOPE_OWNER = Symbol('ThemeScope');

/**
 * One element that owns a scheme, a density and a validated set of token overrides.
 *
 * `scheme` and `density` are omitted from the element when the prop is omitted, rather than
 * written as a default, so a scope nested inside another scope inherits instead of restating.
 */
export function ThemeScope({
  scheme,
  density,
  tokens,
  onRefused,
  className,
  style,
  children,
}: ThemeScopeProps): ReactElement {
  const validation = validateTokenOverrides(tokens);
  const refusal = validation.kind === 'invalid' ? validation.refusal : undefined;
  const [accepted, setAccepted] = useState<AcceptedTheme | null>(null);
  // A refused map has to leave the last accepted application in the commit rather than let this
  // render state a different theme. Adjusting state while rendering is what keeps the rejected
  // axes and tokens out of a committed frame; an effect would paint them first and repair after.
  const next: AcceptedTheme | null =
    validation.kind === 'valid' ? { scheme, density, overrides: validation.properties } : null;
  if (next !== null && !sameTheme(accepted, next)) setAccepted(next);
  const painted: AcceptedTheme = next ?? accepted ?? { scheme, density, overrides: NO_OVERRIDES };
  const refusalKey = refusal === undefined ? '' : `${refusal.token}\u0000${refusal.reason}`;
  const reported = useRef<string>('');
  useEffect(() => {
    if (refusal === undefined) {
      reported.current = '';
      return;
    }
    // The refusal is recomputed from the props on every render, so the same rejection is a new
    // object each time. The key is what identifies it: a host's callback runs once per distinct
    // rejection, not once per parent update.
    if (reported.current === refusalKey) return;
    reported.current = refusalKey;
    onRefused?.(refusal);
  }, [refusal, refusalKey, onRefused]);
  // The style prop carries the tokens for the server render and for the frame that hydrates it, so
  // the markup states them. From the first client commit they are written imperatively instead:
  // React removes a property it stops rendering by clearing it, which would erase a newer
  // `applyBrandAccent` value rather than leave it standing, and this scope cannot name that value.
  const owning = useSyncExternalStore(subscribeToHydration, reportHydrated, reportServer);
  const surface = useRef<HTMLDivElement | null>(null);
  const asserted = useRef<ReadonlyMap<string, string>>(new Map());
  const previouslyDeclared = useRef<ReadonlyMap<string, string>>(new Map());
  // Every commit, not only the ones that change the map: a property this scope states can be
  // rewritten by another writer's newer statement or by React's style diff, and the DOM has to
  // show the newest statement when this commit is done.
  useLayoutEffect(() => {
    const element = surface.current;
    if (element === null) return;
    const declared = declaredTokens(style);
    const hostProperties = new Set([...previouslyDeclared.current.keys(), ...declared.keys()]);
    for (const property of hostProperties) {
      stateHostInline(element, property, declared.get(property) ?? null);
    }
    const asserting = new Map<string, string>();
    for (const [property, value] of Object.entries(painted.overrides)) {
      asserting.set(property, value);
      const statement = statementOf(element, property);
      // A token restated at a new value, or a property nobody else has claimed, is this scope's
      // statement. Anything else is a newer statement by another writer, and the DOM has to show
      // it: React's style diff rewrites properties from the host's own `style` prop without
      // saying so, and that must not overwrite the newer value.
      if (
        statement === undefined ||
        statement.owner === SCOPE_OWNER ||
        asserted.current.get(property) !== value
      ) {
        const hostValue =
          declared.has(property) || !owning ? (declared.get(property) ?? null) : undefined;
        stateInline(element, property, SCOPE_OWNER, value, hostValue);
        if (element.style.getPropertyValue(property) !== value) {
          element.style.setProperty(property, value);
        }
      } else if (element.style.getPropertyValue(property) !== statement.value) {
        element.style.setProperty(property, statement.value);
      }
    }
    for (const property of asserted.current.keys()) {
      if (asserting.has(property)) continue;
      const withdrawal = withdrawInline(element, property, SCOPE_OWNER);
      if (withdrawal.statement !== undefined) {
        // Withdrawing this token does not withdraw someone else's newer statement of it.
        if (element.style.getPropertyValue(property) !== withdrawal.statement.value) {
          element.style.setProperty(property, withdrawal.statement.value);
        }
      } else if (withdrawal.hostValue === null) {
        element.style.removeProperty(property);
      } else {
        element.style.setProperty(property, withdrawal.hostValue);
      }
    }
    // React also rewrites or removes a host style entry after this scope has withdrawn its own
    // token. The imperative statement that survived that withdrawal is still newer than the host
    // entry, so protect it for both the current declaration and the one React just removed.
    for (const property of hostProperties) {
      if (asserting.has(property) || asserted.current.has(property)) continue;
      const statement = statementOf(element, property);
      if (statement === undefined || statement.owner === SCOPE_OWNER) continue;
      if (element.style.getPropertyValue(property) !== statement.value) {
        element.style.setProperty(property, statement.value);
      }
    }
    previouslyDeclared.current = declared;
    asserted.current = asserting;
  });
  return (
    <div
      ref={surface}
      className={className}
      data-ax-scheme={painted.scheme}
      data-ax-density={painted.density}
      data-density={painted.density}
      style={owning ? style : { ...style, ...painted.overrides }}
    >
      {children}
    </div>
  );
}
