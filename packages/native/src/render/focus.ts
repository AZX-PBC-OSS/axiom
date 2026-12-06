import { AccessibilityInfo, findNodeHandle } from 'react-native';
import type { InputChainTarget } from '../input-chain.js';

/**
 * React Native platform OS names accepted by the focus/announcement helpers without importing
 * `react-native`'s ambient global declarations into emitted `.d.ts` files.
 */
export type NativePlatformOS = 'ios' | 'android' | 'windows' | 'macos' | 'web' | 'native';

/**
 * Focus and announcement at the two places React Native's platforms genuinely differ.
 *
 * The Web target focuses a host element through its own `focus` method. iOS addresses screen
 * reader focus by native tag through `AccessibilityInfo.setAccessibilityFocus`. Android's
 * implementation of that call is a no-op, so a device that cannot move accessibility focus has to
 * carry the same news in an announcement. Platforms without a live region need an explicit call.
 * One module states both answers, so a caller never has to guess which platform it is on.
 *
 * The platform is a parameter rather than an ambient read so the matrix is executable: a caller
 * passes `Platform.OS`, and a test passes the platform it is reasoning about.
 */

/** A mounted element a focus request can address, or nothing. */
export type FocusTarget = object | null;

/**
 * Whether `os` can move accessibility focus through a native tag.
 *
 * React Native's Android `AccessibilityInfoModule.setAccessibilityFocus` is a documented no-op,
 * and the Web target has no native tags; both announce instead. macOS inherits iOS's
 * implementation.
 */
export function movesAccessibilityFocus(os: NativePlatformOS): boolean {
  return os === 'ios' || os === 'macos';
}

/**
 * Whether `os` announces a changed live region by itself.
 *
 * `accessibilityLiveRegion` is Android-only. The Web target maps it to `aria-live`, which the
 * browser's screen reader announces. Every other platform needs an explicit announcement.
 */
function announcesLiveRegion(os: NativePlatformOS): boolean {
  return os === 'android' || os === 'web';
}

/**
 * Whether `os` can programmatically move focus to a non-text view or control.
 *
 * Web focuses DOM elements via `focus()`. iOS and macOS move accessibility focus via
 * `AccessibilityInfo.setAccessibilityFocus` on the native tag. Android's `setAccessibilityFocus`
 * is a no-op and `ReactNativeElement.focus()` is inert by default for non-text views, so Android
 * keeps non-text summary reasons as plain text rather than offering a no-op shortcut.
 */
export function canFocusView(os: NativePlatformOS): boolean {
  return os === 'web' || movesAccessibilityFocus(os);
}

/**
 * Moves focus to `target`, in the way `os` moves focus, returning whether focus moved.
 *
 * The Web target calls the host element's own `focus`, which is what a browser and
 * `react-native-web` both implement. On native devices, `ReactNativeElement.focus()` is inert for
 * non-text views unless imperative focus is enabled, so iOS and macOS ask for accessibility focus
 * by native tag and tolerate a null handle; Android returns `false` and leaves the news to the
 * caller's announcement. Nothing is claimed for a platform that cannot do it.
 */
export function focusTarget(target: FocusTarget, os: NativePlatformOS): boolean {
  if (target === null) return false;
  if (os === 'web') {
    const focus = Reflect.get(target, 'focus');
    if (typeof focus !== 'function') return false;
    Reflect.apply(focus, target, []);
    return true;
  }
  if (!movesAccessibilityFocus(os)) return false;
  const handle = findNodeHandle(target);
  if (handle === null || handle === undefined) return false;
  AccessibilityInfo.setAccessibilityFocus(handle);
  return true;
}

/**
 * Wraps a mounted non-text control ref for `InputChainRegistry`.
 *
 * Routes through `focusTarget` so iOS/macOS use `AccessibilityInfo.setAccessibilityFocus` instead
 * of short-circuiting on React Native's inert host `focus()`, Web keeps DOM `focus()`/`blur()`,
 * and Android honestly reports `false`.
 */
export function focusableHandle(instance: object, os: NativePlatformOS): InputChainTarget {
  return {
    focus: (): boolean => focusTarget(instance, os),
    blur: (): void => {
      if (os !== 'web') return;
      const nativeBlur = Reflect.get(instance, 'blur');
      if (typeof nativeBlur === 'function') Reflect.apply(nativeBlur, instance, []);
    },
  };
}

/**
 * States an update aloud when the platform's live region will not announce it.
 *
 * A platform with no live region always needs the explicit call. Android announces changed region
 * content itself, but a new submit or row removal can leave the existing text identical; that
 * unchanged region needs the explicit call. The Web target moves focus instead. An empty message
 * is not worth interrupting a reader for.
 */
export function announceUpdate(
  message: string,
  os: NativePlatformOS,
  liveRegionChanged: boolean,
): void {
  if (message === '') return;
  if (!announcesLiveRegion(os) || (os === 'android' && !liveRegionChanged)) {
    AccessibilityInfo.announceForAccessibility(message);
  }
}
