import type { AccessOverlay, EvaluationInput } from '@azx-pbc/axiom-runtime';

/**
 * The input builders the harness uses when it restates one member of a vector's input.
 *
 * `EvaluationInput` states an overlay and a flattened projection as alternatives (`AccessSource`),
 * so a spread that keeps the input's arm and adds another is not a value the type admits. These
 * rebuild the record members first and then choose exactly one arm, which is what the type asks a
 * caller to do instead of asserting the union.
 */

/** The input with new values, keeping the one access source it states. */
export function withValues(
  input: EvaluationInput,
  values: Readonly<Record<string, unknown>>,
): EvaluationInput {
  const base = {
    values: { ...input.values, ...values },
    ...(input.context === undefined ? {} : { context: input.context }),
    ...(input.redacted === undefined ? {} : { redacted: input.redacted }),
    ...(input.sessionWrites === undefined ? {} : { sessionWrites: input.sessionWrites }),
  };
  if (input.overlay !== undefined) return { ...base, overlay: input.overlay };
  if (input.access !== undefined) return { ...base, access: input.access };
  return { ...base };
}

/** The input with a new values record and one overlay, replacing any access arm it stated. */
export function withOverlay(
  input: EvaluationInput,
  overlay: AccessOverlay,
  values: Readonly<Record<string, unknown>> = input.values,
): EvaluationInput {
  const { overlay: _replaced, access: _replacedAccess, ...base } = input;
  return { ...base, values, overlay };
}
