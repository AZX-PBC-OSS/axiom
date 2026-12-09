import type { RevealCoordinator } from './store/reveal-coordinator.js';
import { useFormSession } from './useField.js';

/**
 * The session-scoped `RevealCoordinator` owned by the nearest provider beside `WizardCursor`.
 *
 * Stable for the lifetime of the provider so error summaries and step renderers coordinate
 * cross-step focus/reveal handoffs without attaching platform or DOM methods to `Wizard`.
 */
export function useRevealCoordinator(): RevealCoordinator {
  return useFormSession('useRevealCoordinator').reveal;
}
