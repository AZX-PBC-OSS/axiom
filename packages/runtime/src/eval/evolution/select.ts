import type {
  SchemaCatalogue,
  SchemaSelection,
  SelectEffectiveSchemaRequest,
} from '../../model/evolution.js';
import type { CompiledSchema } from '../../model/schema.js';
import { isSafeInteger } from '../../model/values.js';

/**
 * Which published version a record or a draft is evaluated under,
 * `spec/semantics/evolution-v1.md` section 5.
 *
 * The recorded version always comes first: a draft is judged against the version it was
 * completed under before a host decides anything else, because a rule added since would
 * otherwise change the result of work the user already finished (`[EVOL-5.1.2]`). A second
 * version appears only when the host says it adopts a later one for in-flight drafts, and it is
 * reported beside the first rather than replacing it, so the transition is auditable
 * (`[EVOL-5.1.3]`).
 *
 * Adoption is *data*: the answer is a function of the catalogue and the two inputs, never of a
 * clock or of the record date. The record date selects dataset rows; it never selects a schema
 * version.
 */

/** The newest retained artifact, by version. */
function newestRetained(
  catalogue: SchemaCatalogue,
): { readonly version: number; readonly schema: CompiledSchema } | undefined {
  let newest: { readonly version: number; readonly schema: CompiledSchema } | undefined;
  for (const [version, schema] of catalogue) {
    if (!isSafeInteger(version) || version < 1) continue;
    if (newest === undefined || version > newest.version) newest = { version, schema };
  }
  return newest;
}

/**
 * The versions a record evaluates under: the recorded one, and — only when the host adopts a
 * newer retained version for in-flight drafts — the newest one the catalogue holds.
 *
 * A version the catalogue does not retain is a tagged refusal rather than a throw, because a
 * host that has not kept an old artifact is an expected answer to "which version does this
 * record evaluate under", not a violated invariant.
 */
export function selectEffectiveSchema(
  catalogue: SchemaCatalogue,
  request: SelectEffectiveSchemaRequest,
): SchemaSelection {
  const { recordedVersion, adoptInFlight } = request;
  const first =
    isSafeInteger(recordedVersion) && recordedVersion >= 1
      ? catalogue.get(recordedVersion)
      : undefined;
  if (first === undefined) return { kind: 'version_not_retained', from: recordedVersion };
  if (!adoptInFlight) return { kind: 'selected', first };
  const newest = newestRetained(catalogue);
  // Adopting the version a draft already records changes nothing; reporting a second artifact
  // identical to the first would suggest a transition that did not happen.
  if (newest === undefined || newest.version <= recordedVersion) {
    return { kind: 'selected', first };
  }
  return { kind: 'selected', first, second: newest.schema };
}
