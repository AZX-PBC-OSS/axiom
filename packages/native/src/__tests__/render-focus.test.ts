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

const { announceUpdate, focusTarget, movesAccessibilityFocus } = await import('../render/focus.js');

/** A mounted view: no `focus` method, so it is addressed the way a device addresses it. */
const view: object = { nativeTag: 'view' };

/** A host element, as the Web target mounts one. */
function hostElement(): { focus: () => void } {
  return { focus: vi.fn<() => void>() };
}

beforeEach(() => {
  platform.findNodeHandle.mockReturnValue(41);
});

describe('a focus request on a device', () => {
  it('moves iOS accessibility focus through the native tag it resolves', () => {
    focusTarget(view, 'ios');

    expect(platform.findNodeHandle).toHaveBeenCalledWith(view);
    expect(platform.setAccessibilityFocus).toHaveBeenCalledWith(41);
  });

  it('treats macOS like iOS, which shares the implementation', () => {
    focusTarget(view, 'macos');

    expect(platform.setAccessibilityFocus).toHaveBeenCalledWith(41);
  });

  it('does nothing for an unmounted target', () => {
    focusTarget(null, 'ios');

    expect(platform.findNodeHandle).not.toHaveBeenCalled();
    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
  });

  it('tolerates a view the renderer cannot resolve to a tag', () => {
    platform.findNodeHandle.mockReturnValue(null);

    focusTarget(view, 'ios');

    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
  });

  it('leaves Android to the announcement, whose focus call is a documented no-op', () => {
    focusTarget(view, 'android');

    expect(platform.findNodeHandle).not.toHaveBeenCalled();
    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
  });

  it.each(['ios', 'macos', 'android', 'windows', 'web'] as const)(
    'answers whether %s moves accessibility focus',
    (os) => {
      expect(movesAccessibilityFocus(os)).toBe(os === 'ios' || os === 'macos');
    },
  );
});

describe('a focus request on the Web target', () => {
  it('focuses the host element itself', () => {
    const element = hostElement();

    focusTarget(element, 'web');

    expect(element.focus).toHaveBeenCalledTimes(1);
    expect(platform.findNodeHandle).not.toHaveBeenCalled();
    expect(platform.setAccessibilityFocus).not.toHaveBeenCalled();
  });

  it('does nothing for an unmounted target', () => {
    focusTarget(null, 'web');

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
