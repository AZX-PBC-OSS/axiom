import { AccessibilityInfo, findNodeHandle } from 'react-native';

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
 * Moves focus to `target`, in the way `os` moves focus.
 *
 * The Web target calls the host element's own `focus`, which is what a browser and
 * `react-native-web` both implement. A device has no such method on a plain view, so iOS asks for
 * accessibility focus by native tag and tolerates a null handle; Android is left to the
 * announcement its caller makes. Nothing is claimed for a platform that cannot do it.
 */
export function focusTarget(target: FocusTarget, os: NativePlatformOS): void {
  if (target === null) return;
  if (os === 'web') {
    const focus = Reflect.get(target, 'focus');
    if (typeof focus === 'function') Reflect.apply(focus, target, []);
    return;
  }
  if (!movesAccessibilityFocus(os)) return;
  const handle = findNodeHandle(target);
  if (handle === null || handle === undefined) return;
  AccessibilityInfo.setAccessibilityFocus(handle);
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
