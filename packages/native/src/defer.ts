// React Native, Hermes, Node, and browsers all provide `setTimeout`/`clearTimeout` at runtime;
// declaring the minimal non-exported signatures keeps `packages/native` free of ambient DOM/Node
// globals while emitting zero platform types into `dist/defer.d.ts`.
declare function setTimeout(callback: () => void, delayMs: number): unknown;
declare function clearTimeout(handle: unknown): void;

/**
 * Host timer for `FormProvider`'s `defer` prop on React Native, Hermes, Node, and browsers.
 *
 * `@azx-pbc/axiom-react` reads no ambient clock so its bindings stay runtime-neutral. Passing
 * `nativeDefer` to `FormProvider`'s `defer` prop supplies the 250 ms debounce wait required by
 * host-sourced `combobox` option searches without depending on `window`.
 */
export function nativeDefer(callback: () => void, delayMs: number): () => void {
  const handle = setTimeout(callback, delayMs);
  return (): void => {
    clearTimeout(handle);
  };
}
