import type { ReactElement } from 'react';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import type { FormStoreConfig } from './store/inputs.js';
import { assertOneAccessSource } from './store/inputs.js';
import { SessionProvider, sessionInputsOf } from './session-provider.js';
import type { FormProviderAccess, SessionProps } from './session-provider.js';

/** Everything a compiled form session is opened with: the artifact and the session props. */
export type FormProviderProps = SessionProps &
  FormProviderAccess & {
    /** The compiled artifact every field, rule and message comes from. */
    readonly compiled: CompiledSchema;
  };

/**
 * Opens one form session over a compiled artifact and makes it available to the hooks below it.
 *
 * The session is created once per mount: values written by a control belong to it, so a host
 * that needs a different starting record mounts a new provider, and a new `key` is the React way
 * to say so. Every other input is a live prop; changing access, redaction, session writes, context,
 * environment or the display rules re-derives the session and keeps the values entered so far.
 */
export function FormProvider(props: FormProviderProps): ReactElement {
  // One access source, checked before a session is opened: either could be the stale answer.
  assertOneAccessSource(props.overlay, props.access);
  return <SessionProvider config={storeConfig(props)} {...props} />;
}

/** The provider's props as the store's opening config, over the one artifact it names. */
function storeConfig(props: FormProviderProps): FormStoreConfig {
  return { ...sessionInputsOf(props), compiled: props.compiled };
}
