/**
 * The layout APIs jsdom does not implement and CodeMirror measures.
 *
 * jsdom parses and dispatches events but lays nothing out, so it ships no `Range` geometry and no
 * `Element.prototype.scrollIntoView`. A mounted CodeMirror `EditorView` measures the text it draws
 * on an animation frame, and the measurement path reads a range's rectangles, so an unpatched
 * realm throws `TypeError: textRange(...).getClientRects is not a function` out of a frame
 * callback, even in a file that never imports the editor test helper at all. The stubs answer with
 * empty geometry, which is all a layout-free realm can honestly say; every real measurement belongs
 * to the browser lane, which implements these natively.
 *
 * Presence is read from the live prototype on every file's setup rather than memoised in module
 * state, because whether consecutive test files share one jsdom realm depends on the pool and the
 * isolation mode: a module-level "already installed" flag survives a realm the flag never patched.
 *
 * This file serves the root lanes (`vitest.config.ts`, and `vitest.hermetic.config.ts` through its
 * `mergeConfig`). `examples/mobile-rn-expo/vitest.config.mts` is a standalone configuration with
 * its own `setupFiles`; it mounts no editor and does not inherit this one.
 */

/** An empty `DOMRectList`, the answer a range with no layout can honestly give. */
function emptyRectList(): DOMRectList {
  return Object.assign([], { item: (): DOMRect | null => null });
}

/**
 * Defines `value` on `target` unless the key is already there, with a host method's descriptor:
 * non-enumerable so no `for…in` walk sees a stub, and configurable so a suite can still replace it.
 */
function defineIfAbsent(target: object, key: string, value: unknown): void {
  if (Object.getOwnPropertyDescriptor(target, key) !== undefined) return;
  Object.defineProperty(target, key, {
    value,
    enumerable: false,
    writable: true,
    configurable: true,
  });
}

// `Range` and `Element` exist only in the jsdom realm, so the guards keep this file a no-op for
// every `environment: 'node'` suite that shares the lane.
if (typeof Range === 'function') {
  defineIfAbsent(Range.prototype, 'getClientRects', emptyRectList);
  defineIfAbsent(Range.prototype, 'getBoundingClientRect', (): DOMRect => new DOMRect(0, 0, 0, 0));
}

if (typeof Element === 'function') {
  defineIfAbsent(Element.prototype, 'scrollIntoView', (): void => undefined);
}
