import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Focus and announcement across React Native's platform boundary.
 *
 * The device lane mounts components against `react-native-web`, which focuses a host element
 * through its own `focus` method and implements neither of the native accessibility calls. That
 * proves the Web branch and nothing about iOS or Android, so the platform boundary is doubled
 * here instead: the two accessibility calls are typed spies, and each case states the platform it
 * is reasoning about.
 */

const platform = vi.hoisted(() => ({
  sendAccessibilityEvent: vi.fn<(handle: object, eventType: string) => void>(),
  announceForAccessibility: vi.fn<(message: string) => void>(),
}));

// A worker keeps one mock registry across the files it runs when isolation is off, so the mock is
// registered against a reset module graph and removed in `afterAll`: a later file in the same
// worker gets the real `react-native`, and this one gets the accessibility bridge it is proving.
afterAll(() => {
  vi.doUnmock('react-native');
  vi.resetModules();
});

vi.resetModules();
vi.doMock('react-native', () => ({
  AccessibilityInfo: {
    sendAccessibilityEvent: platform.sendAccessibilityEvent,
    announceForAccessibility: platform.announceForAccessibility,
  },
}));

const { AccessibilityInfo } = await import('react-native');
const { announceUpdate, canFocusView, focusTarget, focusableHandle, movesAccessibilityFocus } =
  await import('../render/focus.js');
const { createInputChain } = await import('../input-chain.js');

/**
 * A mounted native view, as the renderer hands one back through a host ref.
 *
 * It answers `nodeType` like every `ReactNativeElement`, and deliberately has no `focus` method:
 * a device addresses it by accessibility event, never by the Web target's own `focus`.
 */
function hostElement(): object {
  return { nodeType: 1 };
}

/** A host element as the Web target mounts one. */
function webElement(): { focus: () => void; blur: () => void } {
  return { focus: vi.fn<() => void>(), blur: vi.fn<() => void>() };
}

beforeEach(() => {
  platform.sendAccessibilityEvent.mockReset();
  platform.announceForAccessibility.mockReset();
});

describe('a focus request on a device', () => {
  it('moves iOS accessibility focus by sending the host element the focus event', () => {
    const view = hostElement();

    expect(focusTarget(view, 'ios')).toBe(true);

    expect(platform.sendAccessibilityEvent).toHaveBeenCalledWith(view, 'focus');
  });

  it('treats macOS like iOS, which shares the implementation', () => {
    const view = hostElement();

    expect(focusTarget(view, 'macos')).toBe(true);

    expect(platform.sendAccessibilityEvent).toHaveBeenCalledWith(view, 'focus');
  });

  it('addresses a legacy host instance without DOM node metadata', () => {
    // The package's React Native peer range starts at 0.78. Through 0.81, HostInstance exposes
    // NativeMethods rather than ReactNativeElement's nodeType, and the renderer accepts that ref.
    const view = { focus: vi.fn<() => void>(), blur: vi.fn<() => void>() };

    expect(focusTarget(view, 'ios')).toBe(true);

    expect(platform.sendAccessibilityEvent).toHaveBeenCalledWith(view, 'focus');
    expect(view.focus).not.toHaveBeenCalled();
  });

  it('does nothing for an unmounted target', () => {
    expect(focusTarget(null, 'ios')).toBe(false);

    expect(platform.sendAccessibilityEvent).not.toHaveBeenCalled();
  });

  it('fails closed when the target is not a mounted host element', () => {
    // A composite component instance or a detached ref is not something the accessibility bridge
    // can address; asking it to would throw inside the renderer.
    expect(focusTarget({}, 'ios')).toBe(false);

    expect(platform.sendAccessibilityEvent).not.toHaveBeenCalled();
  });

  it('fails closed on a build that exposes no accessibility-event call', () => {
    Reflect.deleteProperty(AccessibilityInfo, 'sendAccessibilityEvent');
    try {
      expect(canFocusView('ios')).toBe(false);
      expect(focusTarget(hostElement(), 'ios')).toBe(false);
    } finally {
      Reflect.set(AccessibilityInfo, 'sendAccessibilityEvent', platform.sendAccessibilityEvent);
    }
  });

  it('leaves Android to the announcement, which is the only focus news it can carry', () => {
    expect(focusTarget(hostElement(), 'android')).toBe(false);

    expect(platform.sendAccessibilityEvent).not.toHaveBeenCalled();
  });

  it.each(['ios', 'macos', 'android', 'windows', 'web'] as const)(
    'answers whether %s moves accessibility focus',
    (os) => {
      expect(movesAccessibilityFocus(os)).toBe(os === 'ios' || os === 'macos');
      expect(canFocusView(os)).toBe(os === 'web' || os === 'ios' || os === 'macos');
    },
  );
});

describe('non-text control focus handles across platforms', () => {
  it('routes iOS non-text focus through the focus event instead of an inert host focus()', () => {
    const inertFocus = vi.fn<() => void>();
    const nativeElement = { nodeType: 1, focus: inertFocus, blur: vi.fn<() => void>() };
    const chain = createInputChain();
    chain.register('f_choice', focusableHandle(nativeElement, 'ios'));

    expect(chain.focusBinding('f_choice')).toBe(true);
    expect(inertFocus).not.toHaveBeenCalled();
    expect(platform.sendAccessibilityEvent).toHaveBeenCalledWith(nativeElement, 'focus');
  });

  it('returns false from focusBinding on iOS when the control is not a mounted host element', () => {
    const nativeElement = { focus: vi.fn<() => void>() };
    const chain = createInputChain();
    chain.register('f_choice', focusableHandle(nativeElement, 'ios'));

    expect(chain.focusBinding('f_choice')).toBe(false);
    expect(nativeElement.focus).not.toHaveBeenCalled();
    expect(platform.sendAccessibilityEvent).not.toHaveBeenCalled();
  });

  it('returns false honestly on Android without an inert focus() or a focus event', () => {
    const inertFocus = vi.fn<() => void>();
    const nativeElement = { nodeType: 1, focus: inertFocus };
    const chain = createInputChain();
    chain.register('f_choice', focusableHandle(nativeElement, 'android'));

    expect(chain.focusBinding('f_choice')).toBe(false);
    expect(inertFocus).not.toHaveBeenCalled();
    expect(platform.sendAccessibilityEvent).not.toHaveBeenCalled();
  });

  it('preserves DOM focus() and blur() on Web', () => {
    const element = webElement();
    const handle = focusableHandle(element, 'web');
    const chain = createInputChain();
    chain.register('f_choice', handle);

    expect(chain.focusBinding('f_choice')).toBe(true);
    expect(element.focus).toHaveBeenCalledTimes(1);
    expect(platform.sendAccessibilityEvent).not.toHaveBeenCalled();

    handle.blur?.();
    expect(element.blur).toHaveBeenCalledTimes(1);
  });
});

describe('a focus request on the Web target', () => {
  it('focuses the host element itself', () => {
    const element = webElement();

    expect(focusTarget(element, 'web')).toBe(true);

    expect(element.focus).toHaveBeenCalledTimes(1);
    expect(platform.sendAccessibilityEvent).not.toHaveBeenCalled();
  });

  it('does nothing for an unmounted target', () => {
    expect(focusTarget(null, 'web')).toBe(false);

    expect(platform.sendAccessibilityEvent).not.toHaveBeenCalled();
  });

  it('fails closed on a target with no focus method to call', () => {
    expect(focusTarget({ nodeType: 1 }, 'web')).toBe(false);
  });
});

describe('an announcement beside a live region', () => {
  it('speaks the message on iOS, which has no live region', () => {
    announceUpdate('Five problems to fix', 'ios', true);

    expect(platform.announceForAccessibility).toHaveBeenCalledWith('Five problems to fix');
  });

  it.each(['android', 'web'] as const)(
    'leaves changed live-region content to speak on %s',
    (os) => {
      announceUpdate('Five problems to fix', os, true);

      expect(platform.announceForAccessibility).not.toHaveBeenCalled();
    },
  );

  it.each(['macos', 'windows', 'native'] as const)(
    'requests an explicit announcement on %s, where no live region carries the update',
    (os) => {
      announceUpdate('Five problems to fix', os, true);

      expect(platform.announceForAccessibility).toHaveBeenCalledWith('Five problems to fix');
    },
  );

  it('speaks on Android when a new update leaves the region text unchanged', () => {
    announceUpdate('Five problems to fix', 'android', false);

    expect(platform.announceForAccessibility).toHaveBeenCalledWith('Five problems to fix');
  });

  it('says nothing when there is nothing to say', () => {
    announceUpdate('', 'ios', false);

    expect(platform.announceForAccessibility).not.toHaveBeenCalled();
  });
});
