import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult, CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';
import type { Tier } from '@azx-pbc/axiom-runtime';
import { serializeDocument } from '../schema/document.js';
import type { AuthoringDocument } from '../schema/document.js';
import type { DatasetInput } from '../schema/dataset-input.js';
import { withDatasetDeclarations } from '../schema/dataset-input.js';
import { heldCompile, holdPreviewArtifact } from '../preview/held.js';

/**
 * The strict build of one draft, with the tables its rules read.
 *
 * This is the one entry a host calls when it means "what would I publish": it serialises the
 * document, compiles it once, and hands the compiler the declarations of the document's own pinned
 * tables, compiled from the documents or stores the host supplied. A build that needs a table the
 * host did not supply is the compiler's own `DATASET_DECLARATION_MISSING`, naming the table, so
 * the author is told which one to hand over rather than reading a compile that could not check
 * their rule.
 *
 * A default server build with the compiler's own producer and no table declarations is the
 * compile a dispatch's gate and a store's opening diagnostics run, so it reads that artifact from
 * the one-slot hold rather than compiling the same source a second time, and files its own when
 * it compiles one. Any non-default build (the client tier, another producer, or a document whose
 * pinned tables reach the artifact) is a different artifact, so it neither reads nor fills the
 * slot.
 */
export interface BuildDocumentOptions {
  /** The tier the artifact is for; a server artifact is the default, as `compile` states it. */
  readonly target?: Tier | undefined;
  /** The release to stamp as `producerVersion`; see `CompileOptions`. */
  readonly producerVersion?: string | null | undefined;
  /**
   * The authored tables the host holds, or the dataset stores editing them.
   *
   * Only the tables this document pins are compiled, so a host can pass the table library it
   * already has. Omitting this leaves a document that reads a table unbuildable; the compiler says
   * which table.
   */
  readonly tables?: readonly DatasetInput[] | undefined;
  /** Declarations a host already compiled, for a caller that compiled its tables elsewhere. */
  readonly datasets?: readonly CompiledDatasetDeclaration[] | undefined;
}

/** Compiles one draft strictly, with the declarations of its own pinned tables. */
export function buildDocument(
  document: AuthoringDocument,
  options: BuildDocumentOptions = {},
): CompileResult {
  const resolved = withDatasetDeclarations(document, options.datasets, options.tables);
  if (!resolved.ok) return { ok: false, diagnostics: [resolved.diagnostic], warnings: [] };
  const source = serializeDocument(document);
  // The default build is the one compile a preview, a dispatch's gate and a store's opening
  // diagnostics also run: the server tier, the compiler's own producer, and no declaration the
  // artifact would then pin. Only that build may answer from the hold or fill it.
  const isDefaultBuild =
    (options.target ?? 'server') === 'server' &&
    options.producerVersion === undefined &&
    resolved.declarations.length === 0;
  if (isDefaultBuild) {
    const held = heldCompile(document, source);
    if (held !== undefined) return held;
  }
  const compiled = compile(source, {
    ...(options.target === undefined ? {} : { target: options.target }),
    ...(options.producerVersion === undefined ? {} : { producerVersion: options.producerVersion }),
    ...(resolved.declarations.length === 0 ? {} : { datasets: resolved.declarations }),
  });
  if (isDefaultBuild && compiled.ok) {
    holdPreviewArtifact(document, { source, schema: compiled.schema, result: compiled });
  }
  return compiled;
}
