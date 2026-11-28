/**
 * Primitive shape guards shared by the model and the expression layer.
 *
 * This module imports nothing: it is the lowest layer of the runtime, so a guard used by both a
 * wire-value normaliser and an arithmetic operation cannot create a cycle between them.
 */

/** Whether `value` is a JSON object, as opposed to an array or `null`. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
