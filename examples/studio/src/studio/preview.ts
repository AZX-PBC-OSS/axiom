import { compilePreview } from '@azx-pbc/axiom-builder';
import type {
  AuthoringDocument,
  PreviewCompileResult,
  PreviewFormState,
  PreviewOptions,
} from '@azx-pbc/axiom-builder';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import type { FormFieldState } from '@azx-pbc/axiom-runtime';
import { buildDraft } from './publish.js';

/**
 * The two preview doors, side by side, because they answer different questions.
 *
 * `previewDraft` is the builder's opaque preview: it compiles a single-locale fallback in closure
 * scope and hands back the form state, the gaps and an evaluation function, so an author can see
 * and try the draft while it is still missing translations. No member returns the artifact, and
 * nothing it returns can be published.
 *
 * The artifact beside it is the build the host owns: the same document through the compiler's
 * strict `compile` (`buildDraft`, the publish gate's first stage), which refuses an incomplete
 * locale and is what the React bindings render and the gate verifies. The studio uses the strict
 * artifact for the interactive form and the opaque handle for the always-available state.
 */
export interface DraftPreview {
  readonly handle: PreviewCompileResult;
  readonly artifact: CompileResult;
  /**
   * SHA-256 of the draft's own canonical text.
   *
   * It is the identity of one authored state: two edits produce two hashes and the same draft
   * always produces one. The preview pane uses it as the form session's key — a session belongs
   * to one build, and the provider refuses a different artifact — so it must change with every
   * edit, including a presentation one the behaviour hash does not move.
   */
  readonly draftHash: string;
}

/** Both readings of one draft, derived once per document. */
export function previewDraft(
  document: AuthoringDocument,
  options: PreviewOptions = {},
  /** A strict build the caller already holds for this document, so it is not compiled twice. */
  artifact?: CompileResult,
): DraftPreview {
  return {
    handle: compilePreview(document, options),
    artifact:
      artifact ??
      buildDraft(document, {
        ...(options.tables === undefined ? {} : { tables: options.tables }),
        ...(options.datasets === undefined ? {} : { datasets: options.datasets }),
      }),
    draftHash: canonicalHash(document),
  };
}

/** Every field a preview shows, in declaration order. */
export function visibleFields(state: PreviewFormState): readonly FormFieldState[] {
  return state.fields.filter((field) => field.visible);
}
