import type { CompiledSchema } from './schema.js';

/**
 * The root members this runtime's v1 artifact contract understands.
 *
 * A compiled artifact is a closed document: the compiler's metaschema refuses an unknown root
 * member, and the runtime must refuse one too. The type is erased at run time, so without a
 * runtime list a host that rehydrated an artifact from storage compiled by a later release would
 * see the members this build knows and silently ignore the rest — including a member that changes
 * what a rule decides. That is the "partially evaluate and mis-report" failure the receipt exists
 * to stop.
 *
 * The index is typed as `Record<keyof CompiledSchema, true>` so this list and the interface cannot
 * drift: a member added to `CompiledSchema` without a line here fails typecheck, and a name here
 * that the interface does not declare fails it too. `Object.keys` then gives the runtime the same
 * set in declaration order.
 */
const ARTIFACT_ROOT_MEMBER_INDEX = {
  schemaId: true,
  schemaVersion: true,
  exprVersion: true,
  producerVersion: true,
  target: true,
  fields: true,
  locales: true,
  defaultLocale: true,
  titleKey: true,
  layout: true,
  context: true,
  rules: true,
  messages: true,
  datasets: true,
  primaryGateId: true,
  primaryScreenId: true,
  onHide: true,
  composition: true,
} as const satisfies Readonly<Record<keyof CompiledSchema, true>>;

/** The root members a v1 artifact may state, as the runtime receipt reads them. */
export const ARTIFACT_ROOT_MEMBERS: readonly string[] = Object.keys(ARTIFACT_ROOT_MEMBER_INDEX);
