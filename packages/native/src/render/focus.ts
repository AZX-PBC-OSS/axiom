import { AccessibilityInfo } from 'react-native';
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
 * reader focus by handing the host element to `AccessibilityInfo.sendAccessibilityEvent` with the
 * `focus` event. Android has no call that moves screen-reader focus — the same event only
 * announces that a view was focused — so a device that cannot move accessibility focus has to
 * carry the same news in an announcement. Platforms without a live region need an explicit call.
 * One module states both answers, so a caller never has to guess which platform it is on.
 *
 * The platform is a parameter rather than an ambient read so the matrix is executable: a caller
 * passes `Platform.OS`, and a test passes the platform it is reasoning about.
 */

/** A mounted element a focus request can address, or nothing. */
export type FocusTarget = object | null;

/**
 * The host-element handle `AccessibilityInfo.sendAccessibilityEvent` addresses.
 *
 * Derived from the published signature rather than imported: a `react-native` type in an exported
 * declaration would carry React Native's ambient global declarations into every consumer build, so
 * the alias stays private and the exported shapes stay structural.
 */
type AccessibilityEventHandle = Parameters<typeof AccessibilityInfo.sendAccessibilityEvent>[0];

/**
 * The accessibility event that moves screen reader focus.
 *
 * Annotated with the event parameter React Native declares, so a renamed event fails to compile
 * instead of quietly asking the platform for nothing.
 */
const ACCESSIBILITY_FOCUS_EVENT: Parameters<typeof AccessibilityInfo.sendAccessibilityEvent>[1] =
  'focus';

/**
 * Whether `os` can move accessibility focus to a host element.
 *
 * Android exposes no call that moves screen-reader focus, and the Web target has no native
 * elements; both announce instead. macOS inherits iOS's implementation.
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
 * Whether this platform build can programmatically move focus to a non-text view or control.
 *
 * Web focuses DOM elements via `focus()`. iOS and macOS move accessibility focus by sending the
 * host element a `focus` accessibility event. Android cannot move accessibility focus and
 * `ReactNativeElement.focus()` is inert by default for non-text views, so Android keeps non-text
 * summary reasons as plain text rather than offering a shortcut that goes nowhere. A build without
 * the accessibility-event call answers false for the same reason.
 */
export function canFocusView(os: NativePlatformOS): boolean {
  return os === 'web' || (movesAccessibilityFocus(os) && sendsAccessibilityEvents());
}

/**
 * Whether `target` has the public shape of a host element the accessibility bridge can address.
 *
 * Current React Native host elements are DOM-compatible and answer `nodeType`. The supported
 * peer range also includes releases whose HostInstance exposes the legacy native `focus`/`blur`
 * methods instead, so requiring `nodeType` would reject a valid ref before the bridge sees it.
 * A plain object satisfies neither shape and fails closed.
 */
function isAccessibilityEventHandle(target: object): target is AccessibilityEventHandle {
  return (
    typeof Reflect.get(target, 'nodeType') === 'number' ||
    (typeof Reflect.get(target, 'focus') === 'function' &&
      typeof Reflect.get(target, 'blur') === 'function')
  );
}

/**
 * Whether this React Native build exposes the accessibility-event call.
 *
 * The probe reads the method off the runtime object rather than trusting the published type: a
 * build compiled without the accessibility module has no such method, and a missing call has to
 * answer `false` rather than throw in the middle of a focus request.
 */
function sendsAccessibilityEvents(): boolean {
  return typeof Reflect.get(AccessibilityInfo, 'sendAccessibilityEvent') === 'function';
}

/**
 * Moves focus to `target`, in the way `os` moves focus, returning whether focus moved.
 *
 * The Web target calls the host element's own `focus`, which is what a browser and
 * `react-native-web` both implement. On native devices, `ReactNativeElement.focus()` is inert for
 * non-text views unless imperative focus is enabled, so iOS and macOS send the element a `focus`
 * accessibility event; Android returns `false` and leaves the news to the caller's announcement.
 * Nothing is claimed for a platform that cannot do it.
 */
export function focusTarget(target: FocusTarget, os: NativePlatformOS): boolean {
  if (target === null) return false;
  if (os === 'web') {
    const focus: unknown = Reflect.get(target, 'focus');
    if (typeof focus !== 'function') return false;
    Reflect.apply(focus, target, []);
    return true;
  }
  if (!movesAccessibilityFocus(os) || !sendsAccessibilityEvents()) return false;
  if (!isAccessibilityEventHandle(target)) return false;
  AccessibilityInfo.sendAccessibilityEvent(target, ACCESSIBILITY_FOCUS_EVENT);
  return true;
}

/**
 * Wraps a mounted non-text control ref for `InputChainRegistry`.
 *
 * Routes through `focusTarget` so iOS/macOS send a `focus` accessibility event instead of
 * short-circuiting on React Native's inert host `focus()`, Web keeps DOM `focus()`/`blur()`, and
 * Android honestly reports `false`.
 */
export function focusableHandle(instance: object, os: NativePlatformOS): InputChainTarget {
  return {
    focus: (): boolean => focusTarget(instance, os),
    blur: (): void => {
      if (os !== 'web') return;
      const nativeBlur: unknown = Reflect.get(instance, 'blur');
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
