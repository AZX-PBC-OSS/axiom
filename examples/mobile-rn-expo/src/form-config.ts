import type { FormProviderProps, OptionLoader, QueryDefer } from '@azx-pbc/axiom-react';
import type {
  AccessEntry,
  AccessSource,
  CompiledField,
  CompiledSchema,
} from '@azx-pbc/axiom-runtime';
import { type HostCopy, renderNativeFormError } from '@azx-pbc/axiom-native';
import { DEVICE_OPTION_SOURCES } from './options';
import type { VectorDocument } from './schema';

/** Host timer handed to `FormProvider.defer` so async combobox searches debounce cleanly. */
const nativeDefer: QueryDefer = (callback, delayMs) => {
  const handle = setTimeout(callback, delayMs);
  return (): void => {
    clearTimeout(handle);
  };
};

/**
 * The `FormProvider` configuration every mount of an artifact shares.
 *
 * A form opened from the bundle and the same form opened from the device's cache are one form:
 * one host option registry, one value formatter, one error renderer, one access answer and one
 * redaction list. Each of those is read from the provider's own props and from nowhere else, so
 * two mounts that each state their own copy drift apart the moment one of them gains a fact,
 * which is how the cached scheduling form came to offer no loader for `s_availability`.
 *
 * The access answer is the runtime's own `AccessSource`, so the two-alternatives rule keeps one
 * spelling: this host resolves access once per mount and therefore always states the overlay or
 * the projection, never the arm that states neither.
 */
export type SharedFormProps = Pick<
  FormProviderProps,
  'valueDisplay' | 'renderError' | 'optionSources' | 'defer' | 'context' | 'redacted'
> &
  AccessSource;

export interface SharedFormPropsInput {
  readonly artifact: CompiledSchema;
  /** The record's input document: the context, redaction list and access answer it states. */
  readonly vector: VectorDocument;
  readonly copy: HostCopy;
  /** The host's loaders for the option sources its artifacts name. */
  readonly optionSources?: Readonly<Record<string, OptionLoader>>;
}

/**
 * The props both mounts hand `FormProvider`, from the artifact and the record's input document.
 *
 * The session's own inputs stay with the mount: the record it opens with, the row identities a
 * saved draft replays, the id factory it mints through and the environment it evaluates in.
 */
export function sharedFormProps({
  artifact,
  vector,
  copy,
  optionSources = DEVICE_OPTION_SOURCES,
}: SharedFormPropsInput): SharedFormProps {
  const input = vector.input;
  const base = {
    valueDisplay: copy.display,
    renderError: renderNativeFormError,
    optionSources,
    defer: nativeDefer,
    ...(input.context === undefined ? {} : { context: input.context }),
    ...(input.redacted === undefined ? {} : { redacted: input.redacted }),
  };
  // The runtime spells the two access answers as alternatives, so the mount states the one the
  // record carries rather than two optional members that could disagree.
  return input.overlay === undefined
    ? { ...base, access: input.access ?? editableAccess(artifact) }
    : { ...base, overlay: input.overlay };
}

/**
 * The access a device that means the form to be editable states.
 *
 * The runtime resolves every field an overlay does not mention to `read_only`, because failing
 * closed is the only safe default when a host has not decided. These examples are the host, and
 * they grant `read_write` on every field the artifact declares, a repeating record's members
 * included, because a member is its own field reference and an unmentioned one resolves just as
 * read-only as an unmentioned top-level field.
 */
function editableAccess(artifact: CompiledSchema): readonly AccessEntry[] {
  const entries: AccessEntry[] = [];
  const visit = (fields: readonly CompiledField[]): void => {
    for (const field of fields) {
      entries.push({ fieldId: field.fieldId, access: 'read_write' });
      if (field.fields !== undefined) visit(field.fields);
    }
  };
  visit(artifact.fields);
  return entries;
}
