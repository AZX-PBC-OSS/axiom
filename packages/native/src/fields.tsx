/**
 * The control entry `@azx-pbc/axiom-native` publishes.
 *
 * The dispatcher and every field family live under `./fields/`, one module per family, so a reader
 * looks up the control they are changing; this facade keeps the published module path and the
 * React Native entry stable.
 */

export { Control } from './fields/control.js';
