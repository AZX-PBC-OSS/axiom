/**
 * A scoped theme boundary for a host application.
 *
 * The imperative twin of this component is `applyTheme(container, options)` inside an effect. A
 * host that embeds an Axiom form in its own shell usually holds the theme in React state already,
 * and hand-writing that effect is where the two common bugs live: the cleanup forgets a token, and
 * a rejected override half-applies.
 *
 * So this component is a statement, not a subscription. Render stays pure: the axis attributes and
 * the validated custom properties are computed from props and handed to one element's `style`, so
 * a token removed on a re-render is removed from the DOM by React itself and a rejected map writes
 * no token at all. `document.documentElement` is never touched — the boundary is this element and
 * its descendants, which is what lets two forms on one page carry two themes.
 *
 * A refusal is reported, never silently dropped, and always after paint: `onRefused` runs inside
 * `useEffect`, so a host that logs or sets state there is doing something React permits.
 */
import { useEffect, useRef } from 'react';
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import type { ThemeDensity, ThemeScheme } from './presets.js';
import { validateTokenOverrides } from './token-overrides.js';
import type { ThemeTokens, TokenOverrideRefusal } from './token-overrides.js';

/** The props a scoped theme boundary paints from. */
export interface ThemeScopeProps {
  /** The colour scheme this subtree paints with; omitted, it inherits its host's. */
  readonly scheme?: ThemeScheme | undefined;
  /** The density this subtree paints with; omitted, it inherits its host's. */
  readonly density?: ThemeDensity | undefined;
  /** The `--ax-*` tokens to restate here, validated against the token contract. */
  readonly tokens?: ThemeTokens | undefined;
  /** Called with the refusal when `tokens` is rejected; never during render. */
  readonly onRefused?: ((refusal: TokenOverrideRefusal) => void) | undefined;
  /** The host's own class names. */
  readonly className?: string | undefined;
  /** The host's own inline style; the validated tokens win on a name both restate. */
  readonly style?: CSSProperties | undefined;
  /** The subtree that reads the tokens. */
  readonly children?: ReactNode;
}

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
  const overrides = validation.kind === 'valid' ? validation.properties : {};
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
  return (
    <div
      className={className}
      data-ax-scheme={scheme}
      data-ax-density={density}
      data-density={density}
      style={{ ...style, ...overrides }}
    >
      {children}
    </div>
  );
}
