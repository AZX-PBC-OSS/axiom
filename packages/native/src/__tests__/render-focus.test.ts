import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Focus and announcement across React Native's platform boundary.
 *
 * The device lane mounts components against `react-native-web`, which focuses a host element
 * through its own `focus` method and implements neither of the native accessibility calls. That
 * proves the Web branch and nothing about iOS or Android, so the platform boundary is doubled here
 * instead: the two accessibility calls and the native handle lookup are typed spies, and each case
 * states the platform it is reasoning about.
 */

const platform = vi.hoisted(() => ({
  findNodeHandle: vi.fn<(target: object | null) => number | null>(),
  setAccessibilityFocus: vi.fn<(tag: number) => void>(),
  announceForAccessibility: vi.fn<(message: string) => void>(),
}));

vi.mock('react-native', () => ({
  AccessibilityInfo: {
    setAccessibilityFocus: platform.setAccessibilityFocus,
    announceForAccessibility: platform.announceForAccessibility,
  },
  findNodeHandle: platform.findNodeHandle,
}));

const { announceUpdate, canFocusView, focusTarget, focusableHandle, movesAccessibilityFocus } =
  await import('../render/focus.js');
const { createInputChain } = await import('../input-chain.js');

/** A mounted view: no `focus` method, so it is addressed the way a device addresses it. */
const view: object = { nativeTag: 'view' };

/** A host element, as the Web target mounts one. */
function hostElement(): { focus: () => void } {
  return { focus: vi.fn<() => void>() };
}

beforeEach(() => {
  platform.findNodeHandle.mockReset();
  platform.setAccessibilityFocus.mockReset();
  platform.announceForAccessibility.mockReset();
  platform.findNodeHandle.mockReturnValue(41);
});

describe('a focus request on a device', () => {
  it('moves iOS accessibility focus through the native tag it resolves', () => {
    expect(focusTarget(view, 'ios')).toBe(true);

    expect(platform.findNodeHandle).toHaveBeenCalledWith(view);
    expect(platform.setAccessibilityFocus).toHaveBeenCalledWith(41);
  });

  it('treats macOS like iOS, which shares the implementation', () => {
    expect(focusTarget(view, 'macos')).toBe(true);

    expect(platform.setAccessibilityFocus).toHaveBeenCalledWith(41);
  });

  it('does nothing for an unmounted target', () => {
    expect(focusTarget(null, 'ios')).toBe(false);

    expect(platform.findNodeHandle).not.toHaveBeenCalled();
    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
  });

  it('tolerates a view the renderer cannot resolve to a tag', () => {
    platform.findNodeHandle.mockReturnValue(null);

    expect(focusTarget(view, 'ios')).toBe(false);

    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
  });

  it('leaves Android to the announcement, whose focus call is a documented no-op', () => {
    expect(focusTarget(view, 'android')).toBe(false);

    expect(platform.findNodeHandle).not.toHaveBeenCalled();
    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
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
  it('routes iOS non-text focus through setAccessibilityFocus instead of an inert host focus()', () => {
    const inertFocus = vi.fn<() => void>();
    const nativeElement = { focus: inertFocus, blur: vi.fn<() => void>() };
    const chain = createInputChain();
    chain.register('f_choice', focusableHandle(nativeElement, 'ios'));

    expect(chain.focusBinding('f_choice')).toBe(true);
    expect(inertFocus).not.toHaveBeenCalled();
    expect(platform.findNodeHandle).toHaveBeenCalledWith(nativeElement);
    expect(platform.setAccessibilityFocus).toHaveBeenCalledWith(41);
  });

  it('returns false from focusBinding on iOS when findNodeHandle cannot resolve a native tag', () => {
    platform.findNodeHandle.mockReturnValue(null);
    const nativeElement = { focus: vi.fn<() => void>() };
    const chain = createInputChain();
    chain.register('f_choice', focusableHandle(nativeElement, 'ios'));

    expect(chain.focusBinding('f_choice')).toBe(false);
    expect(nativeElement.focus).not.toHaveBeenCalled();
    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
  });

  it('returns false honestly on Android without calling inert focus() or setAccessibilityFocus', () => {
    const inertFocus = vi.fn<() => void>();
    const nativeElement = { focus: inertFocus };
    const chain = createInputChain();
    chain.register('f_choice', focusableHandle(nativeElement, 'android'));

    expect(chain.focusBinding('f_choice')).toBe(false);
    expect(inertFocus).not.toHaveBeenCalled();
    expect(platform.findNodeHandle).not.toHaveBeenCalled();
    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
  });

  it('preserves DOM focus() and blur() on Web', () => {
    const webElement = { focus: vi.fn<() => void>(), blur: vi.fn<() => void>() };
    const handle = focusableHandle(webElement, 'web');
    const chain = createInputChain();
    chain.register('f_choice', handle);

    expect(chain.focusBinding('f_choice')).toBe(true);
    expect(webElement.focus).toHaveBeenCalledTimes(1);
    expect(platform.findNodeHandle).not.toHaveBeenCalled();
    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();

    handle.blur?.();
    expect(webElement.blur).toHaveBeenCalledTimes(1);
  });
});

describe('a focus request on the Web target', () => {
  it('focuses the host element itself', () => {
    const element = hostElement();

    expect(focusTarget(element, 'web')).toBe(true);

    expect(element.focus).toHaveBeenCalledTimes(1);
    expect(platform.findNodeHandle).not.toHaveBeenCalled();
    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
  });

  it('does nothing for an unmounted target', () => {
    expect(focusTarget(null, 'web')).toBe(false);

    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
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
