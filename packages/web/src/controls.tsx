/**
 * One control, painted from its declaration.
 *
 * The declared control decides which native affordance appears, and nothing here knows which
 * document it is painting. A control whose value the host cannot write from the domain it holds
 * — a media reference, a timeslot with no host loader — is shown read-only rather than as a text
 * box that would write a value the wire contract refuses. A captured signature is read-only too,
 * with the host's own sign action beside it when the page has a signer: the record it signs is the
 * one the page shows, so a branch the page excluded is not in the signing.
 *
 * An address and a coordinate are edited as their declared records rather than as text: the
 * address editor writes only a complete shape, and the coordinate editor offers the host's
 * capture beside manual decimal entries so a denied or offline reader is never left without a
 * path to answer.
 *
 * This module is the door: the adapter is decomposed into cohesive control-family modules under
 * `./controls/`, and this file re-exports the public surface they own.
 */
export { Control } from './controls/control.js';
export { ControlComponentsContext, ControlLabel } from './controls/shared.js';
export type {
  ControlComponent,
  ControlComponentProps,
  ControlComponents,
  ControlConstraints,
  ControlLabelProps,
} from './controls/shared.js';
