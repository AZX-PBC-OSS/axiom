/**
 * Declarative scoped theme boundary. Sets `data-ax-scheme`, `data-ax-density`, and validated
 * inline `--ax-*` custom properties on its wrapper element without touching `document.documentElement`.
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
  /**
   * The host's own inline style. Custom properties are not writable here, because
   * `CSSProperties` admits no `--*` name; restate a token through `tokens`, which validates it
   * and wins on a name both paint.
   */
  readonly style?: CSSProperties | undefined;
  /** The subtree that reads the tokens. */
  readonly children?: ReactNode | undefined;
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
