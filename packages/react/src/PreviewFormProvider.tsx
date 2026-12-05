import type { ReactElement } from 'react';
import type { PreviewFormSource } from './preview.js';
import type { FormStoreConfig } from './store/inputs.js';
import { assertOneAccessSource } from './store/inputs.js';
import { SessionProvider, sessionInputsOf } from './session-provider.js';
import type { FormProviderAccess, SessionProps } from './session-provider.js';

/** Everything a preview form session is opened with: the opaque draft handle and the props. */
export type PreviewFormProviderProps = SessionProps &
  FormProviderAccess & {
    /** The opaque draft every field, rule and message of this session is read from. */
    readonly preview: PreviewFormSource;
  };

/**
 * Opens one form session over an opaque preview handle and publishes it to the hooks below it.
 *
 * Every standard hook works here exactly as it does under `FormProvider`: field bindings, form
 * state, layout, wizard, gates, messages, options and the imperative handle. A renderer therefore
 * mounts over a draft with no preview-specific copy of itself. What a preview does not state is
 * the deployment: no `CompiledSchema` is constructed, retained or reachable, `useSchema()`
 * refuses, and the report-bearing doors (`getReport()`, `propose()`, `onWriteProposed` proposals
 * and `explainField()`) carry neither `reportHash` nor `behaviorHash`.
 *
 * The session is created once per mount, so a host that switches to a different draft remounts
 * with a new `key`; swapping `preview` for one with a different `sourceHash` or `datasetHash`
 * under a live session is refused rather than silently evaluating against the opening draft. A new
 * handle object with the same `sourceHash` and `datasetHash` keeps the open record and adopts the
 * new handle's presentation: a producer that changes behaviour must state a new identity.
 */
export function PreviewFormProvider(props: PreviewFormProviderProps): ReactElement {
  // One access source, checked before a session is opened: either could be the stale answer.
  assertOneAccessSource(props.overlay, props.access);
  return <SessionProvider config={storeConfig(props)} {...props} />;
}

/** The provider's props as the store's opening config, over the one draft it names. */
function storeConfig(props: PreviewFormProviderProps): FormStoreConfig {
  return { ...sessionInputsOf(props), preview: props.preview };
}
