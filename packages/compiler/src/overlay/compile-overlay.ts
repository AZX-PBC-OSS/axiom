import { isRecord } from '@azx-pbc/axiom-runtime';
import type { CompileFailure, CompileOptions } from '../compile/types.js';
import { compile, compileComposed } from '../compile.js';
import { ingestJsonDocument } from '../ingest/document.js';
import { inspectSchemaDocument } from '../schema/validate.js';
import type { SchemaDiagnostic } from '../schema/diagnostic.js';
import { composeOverlays } from './compose.js';
import type { OverlayCompileResult, OverlaySource } from './types.js';

/** The refusal a non-text overlay earns before the restricted-JSON reader sees it. */
function sourceRefusal(index: number, entry: OverlaySource): SchemaDiagnostic | undefined {
  if (typeof entry.overlayId !== 'string') {
    return {
      code: 'OVERLAY_REFUSED',
      path: `$.overlays[${String(index)}]`,
      detail: 'an overlay must state a lower-case `overlayId` and its restricted-JSON `source`',
    };
  }
  if (typeof entry.source === 'string') return undefined;
  return {
    code: 'OVERLAY_REFUSED',
    path: `$.overlays[${String(index)}].source`,
    detail: `overlay \`${entry.overlayId}\` must be supplied as restricted-JSON text; received ${
      entry.source === null ? 'null' : Array.isArray(entry.source) ? 'a list' : typeof entry.source
    }`,
  };
}

/** Adds the overlay's name to an ingest refusal, whose own path is inside the layer's text. */
function namedIngestRefusal(
  index: number,
  entry: OverlaySource,
  diagnostics: readonly SchemaDiagnostic[],
): readonly SchemaDiagnostic[] {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    path: `$.overlays[${String(index)}].source${diagnostic.path === '$' ? '' : diagnostic.path.slice(1)}`,
    detail: `overlay \`${entry.overlayId}\`: ${diagnostic.detail}`,
  }));
}

function failure(diagnostics: readonly SchemaDiagnostic[]): CompileFailure {
  return { ok: false, diagnostics, warnings: [] };
}

/**
 * Compiles one base document and an ordered set of overlays into one artifact
 * (`spec/semantics/evolution-v1.md` `[EVOL-4.1.1]`–`[EVOL-4.1.4]`).
 *
 * The base is inspected by the same ingestion and closed-metaschema walk `compile()` uses.
 * Every overlay's text is read by the same restricted-JSON reader, then composed over the
 * document in the order supplied — base, `overlays[0]`, `overlays[1]`, and so on — and the
 * composed document is inspected and compiled once, so a later layer's expressions may name a
 * field, rule, message or context root an earlier layer added.
 *
 * An empty `overlays` list returns exactly the artifact `compile(base, options)` returns: no
 * `composition` member is added, so the bytes and `behaviorHash` are unchanged.
 *
 * A non-empty list adds `composition: { baseVersion, overlays }` to the artifact. The runtime
 * copies that member into every evaluation report and hashes it, so the report names the exact
 * configuration that produced it. The same value is returned beside the artifact for a build
 * step that prints the version report without reading the artifact.
 *
 * A refusal names the overlay and the field, rule, message or table that caused it. Two
 * refusals go beyond the literal `[EVOL-4.1.2]` wording on purpose: a removal or rename of any
 * field an earlier layer publishes is refused, not only one the base document's own `covers`
 * declarations name, because a host's retained signatures are not visible to the compiler. The
 * narrower literal reading would let an overlay remove a field a retained signature covers and
 * the compiler would have no way to know.
 */
export function compileOverlay(
  base: string,
  overlays: readonly OverlaySource[],
  options: CompileOptions = {},
): OverlayCompileResult {
  if (typeof base !== 'string') {
    return failure([
      {
        code: 'OVERLAY_REFUSED',
        path: '$.base',
        detail: `the base document must be supplied as restricted-JSON text; received ${
          base === null ? 'null' : Array.isArray(base) ? 'a list' : typeof base
        }`,
      },
    ]);
  }
  const inspection = inspectSchemaDocument(base);
  if (!inspection.ok) return failure(inspection.diagnostics);
  if (!isRecord(inspection.document)) {
    throw new Error('the metaschema accepted a base document that is not an object');
  }
  const baseDocument = inspection.document;
  if (!Array.isArray(overlays)) {
    return failure([
      {
        code: 'OVERLAY_REFUSED',
        path: '$.overlays',
        detail: 'the overlay list must be an array of `{ overlayId, source }` entries',
      },
    ]);
  }
  // An empty list must return the base artifact byte for byte. Adding a composition with no
  // overlays would be a different artifact for a configuration that applied nothing, and the
  // report contract states a present composition with a non-empty overlay list.
  if (overlays.length === 0) return compile(base, options);
  const loaded: { entry: OverlaySource; parsed: unknown }[] = [];
  const diagnostics: SchemaDiagnostic[] = [];
  for (const [index, entry] of overlays.entries()) {
    const refusal = sourceRefusal(index, entry);
    if (refusal !== undefined) {
      diagnostics.push(refusal);
      continue;
    }
    const ingested = ingestJsonDocument(entry.source);
    if (!ingested.ok) {
      diagnostics.push(...namedIngestRefusal(index, entry, ingested.diagnostics));
      continue;
    }
    loaded.push({ entry, parsed: ingested.value });
  }
  if (diagnostics.length > 0) return failure(diagnostics);

  const composed = composeOverlays(baseDocument, loaded);
  if (!composed.ok) return failure(composed.diagnostics);

  // The composed tree is compiled through the ordinary document door, so every structural and
  // semantic check the reader already trusts applies to the layering as a whole.
  const composedInspection = inspectSchemaDocument(JSON.stringify(composed.value.document));
  if (!composedInspection.ok) return failure(composedInspection.diagnostics);

  const result = compileComposed(composedInspection, options, composed.value.composition);
  if (!result.ok) return result;
  return { ...result, composition: composed.value.composition };
}
