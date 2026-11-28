/**
 * The composition identity of a compiled artifact, `spec/semantics/evolution-v1.md`
 * `[EVOL-4.1.4]`.
 *
 * A layered configuration is one base document plus an ordered set of overlays. The artifact
 * that results names the base edition and every overlay edition it applied, in the order it
 * applied them, so a dispute can name exactly which configuration produced a report. The
 * member is behaviour rather than presentation: two artifacts that decide the same record but
 * were composed from different editions state different configurations, and a report's
 * `behaviorHash` and `reportHash` must distinguish them.
 *
 * The version is the overlay document's own `schemaVersion`; `overlayId` is the host's name for
 * the layer (for example `tenant` or `process`), which is not part of any schema document.
 */
export interface AppliedOverlay {
  /** The host's name for this layer, as it supplied it to `compileOverlay`. */
  readonly overlayId: string;
  /** The overlay document's own `schemaVersion`. */
  readonly schemaVersion: number;
}

/** The base edition and every overlay edition a compiled artifact applied, in order. */
export interface CompositionReport {
  /** The base document's `schemaVersion`; equal to the artifact's own `schemaVersion`. */
  readonly baseVersion: number;
  /** Every applied overlay, in application order. Never empty on a member that is present. */
  readonly overlays: readonly AppliedOverlay[];
}

const OVERLAY_ID_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/** The two members a composition report states, `spec/metaschema/report.v1.json`. */
const COMPOSITION_MEMBERS: ReadonlySet<string> = new Set(['baseVersion', 'overlays']);

/** One own member, read by descriptor so an accessor on an untrusted value never runs. */
function ownMember(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor === undefined ? undefined : descriptor.value;
}

/**
 * The own member a composition report states beyond the two the contract carries, or `undefined`.
 *
 * Exported from this module for the wire receipt's refusal detail, which names the offending
 * member; it is not on the package's host door, which re-exports `isCompositionReport` and the
 * two types by name. `Object.keys` reads names without invoking an accessor, and the report
 * contract is closed over the enumerable members JSON can carry.
 */
export function compositionMemberOutside(value: object): string | undefined {
  for (const member of Object.keys(value)) {
    if (!COMPOSITION_MEMBERS.has(member)) return member;
  }
  return undefined;
}

/** A positive safe integer, the shape every edition states. */
function isEdition(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/**
 * Whether `value` is the composition report the artifact and report contracts admit.
 *
 * This is the boundary parser for a member a host can rehydrate from storage. It is not a
 * general JSON Schema check: it asks exactly the questions the runtime's report assembly and a
 * reader of the version report depend on — a positive base edition and a non-empty ordered list
 * of named editions — so a malformed value is refused where it enters rather than travelling
 * into a sealed report.
 */
export function isCompositionReport(value: unknown): value is CompositionReport {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  // The composition itself is closed by the report contract, so a third member is refused for
  // the same reason an overlay entry's third member is: a value the contract does not carry
  // would otherwise be copied into the report body and hashed into `reportHash`.
  if (compositionMemberOutside(value) !== undefined) return false;
  if (!isEdition(ownMember(value, 'baseVersion'))) return false;
  const overlays = ownMember(value, 'overlays');
  if (!Array.isArray(overlays) || overlays.length === 0) return false;
  for (const overlay of overlays) {
    if (typeof overlay !== 'object' || overlay === null || Array.isArray(overlay)) return false;
    // A composition entry states exactly its two facts. An extra member would be a value the
    // report contract does not carry, and an unreported member in a hashed document is the
    // silent difference the closed shape exists to refuse.
    if (Object.keys(overlay).length !== 2) return false;
    const overlayId = ownMember(overlay, 'overlayId');
    if (typeof overlayId !== 'string' || !OVERLAY_ID_PATTERN.test(overlayId)) return false;
    if (!isEdition(ownMember(overlay, 'schemaVersion'))) return false;
  }
  return true;
}
