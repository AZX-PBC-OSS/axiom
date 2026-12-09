import { createContext } from 'react';
import type { Context } from 'react';
import type { FormCandidate, FormStore } from './form-store.js';
import type { RevealCoordinator } from './store/reveal-coordinator.js';
import type { WizardCursor } from './store/wizard-cursor.js';

declare const process: { readonly env?: { readonly NODE_ENV?: string } } | undefined;

/**
 * Whether this build reports development diagnostics.
 *
 * Production is the builds that state `NODE_ENV=production`; every other host (a dev server, a
 * test run, a device bundle without the flag) reports. Guards read this once per render, so a
 * development check costs nothing once the flag is set.
 */
export function isDevelopmentBuild(): boolean {
  return typeof process === 'undefined' || process.env?.NODE_ENV !== 'production';
}

/**
 * The form session the nearest provider owns: the store, the candidate the current render
 * derived from it, and the session's one wizard cursor.
 *
 * `candidate` is what a render reads, so the access and values a control shows are the ones
 * its inputs produce even before the commit adopts them. It stops being the current view
 * once a write moves the session on; `useField` then reads the committed store. `null` for
 * the session itself means there is no provider, which `useField` refuses rather than
 * inventing a default field state.
 *
 * The cursor lives here because navigation is session state: every `useWizard` caller under
 * one provider must read the same step and the same visited history.
 */
export interface FormSession {
  readonly store: FormStore;
  readonly candidate: FormCandidate;
  readonly wizard: WizardCursor;
  readonly reveal: RevealCoordinator;
}

export const FormContext: Context<FormSession | null> = createContext<FormSession | null>(null);
