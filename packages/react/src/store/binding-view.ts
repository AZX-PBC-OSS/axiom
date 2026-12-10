import type { WireValue } from '@azx-pbc/axiom-runtime';
import type { RowKeyFieldError } from '../field-error.js';

/**
 * The session facts the engine does not own, per binding.
 *
 * Derivation and visibility both read it; visibility's policies are consulted while the derived
 * props are built. The contract therefore lives apart from the derivation that consumes it, so the
 * visibility module does not import the module that imports it.
 */
export interface BindingView {
  /** Whether the user has visited this binding: a blur, or a deliberate write. */
  readonly touched: boolean;
  /** Whether an explicit blur recorded the visit, which the legacy `onBlur` mode reads. */
  readonly blurred: boolean;
  /** Whether the user deliberately wrote this binding. */
  readonly changed: boolean;
  /** Whether a submit has been attempted in this session. */
  readonly submitted: boolean;
  /** Whether a submission is in flight, the state `aria-busy` announces for a deferred binding. */
  readonly submitting: boolean;
  /** The last entry the session refused because it would break row identity. */
  readonly refusal: RowKeyFieldError | undefined;
  /** The failures this binding has already painted, which stay painted while they are true. */
  readonly revealed: ReadonlySet<string>;
  /** The value the device was delivered at the baseline, which `initialValue` reports. */
  readonly initialValue: WireValue | undefined;
  /** The value the *record* held at the baseline; `dirty` compares against this one. */
  readonly initialHeld: WireValue | undefined;
}
