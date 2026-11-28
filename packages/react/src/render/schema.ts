import type { CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { useFormSession } from '../useField.js';

/**
 * The compiled artifact the session was opened with, `useSchema()`.
 *
 * `FormProvider` takes the artifact once, and until this hook there was no way to read it back:
 * a component that painted the layout needed the declarations (`renderLayout` takes `fields`),
 * and the only route was forwarding the artifact through every layer between the page and the
 * control. The artifact is a plain value the session already owns, so reading it is a context
 * read, not a subscription — it never changes while the provider is mounted (`FormProvider`
 * refuses a different artifact rather than re-evaluating one it did not open with).
 */
export function useSchema(): CompiledSchema {
  return useSessionSchema('useSchema');
}

/** One context read under the caller's own name, so a refusal names the hook that was called. */
function useSessionSchema(hook: string): CompiledSchema {
  return useFormSession(hook).store.compiled;
}

/**
 * The element-id prefix this form session emits, `useIdPrefix()`.
 *
 * `FormProvider` settles one prefix per mount and every `field.a11y.controlId`, `errorId` and
 * `descriptionId` begins with it. A host painting the announced summary (`renderErrorSummary`)
 * or its own markup needs the same value, because a summary that derives ids from `fieldId` alone
 * points at the first provider on the page. Read it, do not recompute it.
 */
export function useIdPrefix(): string {
  return useFormSession('useIdPrefix').store.idPrefix;
}

/**
 * The artifact's field declarations, `useFields()`.
 *
 * The array `renderLayout` reads, from the session rather than from a prop, and with the
 * artifact's own identity: two components that call it in one render receive the same array, so
 * a memoised render tree is not rebuilt for a call.
 */
export function useFields(): readonly CompiledField[] {
  return useSessionSchema('useFields').fields;
}
