import { act, fireEvent, waitFor } from '@testing-library/react';

/**
 * Waits for a `react-native-web` `Pressable` to be enabled, flushes React passive effects so its
 * internal `PressResponder` receives the updated `disabled` and `onPress` configuration, and
 * dispatches the press.
 *
 * `react-native-web`'s `usePressEvents` calls `pressResponder.configure(config)` inside
 * `useEffect`. When an async transition commits outside `act()`, `waitFor` / `findBy*` can observe
 * the DOM commit (clearing `aria-disabled`) before passive effects run; clicking immediately hits
 * the stale responder and is silently dropped.
 */
export async function pressEnabled(button: HTMLElement): Promise<void> {
  await waitFor(() => {
    if (button.getAttribute('aria-disabled') === 'true') {
      throw new Error('Pressable is still aria-disabled="true"');
    }
  });
  await act(async () => {});
  fireEvent.click(button);
}
