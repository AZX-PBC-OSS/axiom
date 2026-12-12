import type { BufferRefusalReason } from '../store/parse-print.js';

/** The values a buffer refusal message interpolates. */
export type BufferParams = Readonly<Record<string, string | number>> | undefined;

/**
 * A reason the rendered layer states where the parser's key would name the wrong family.
 *
 * The parser keeps its own keys: a renderer restates an over-scale quantity and a whole-number
 * refusal on a percentage, and states the bounds and step an integer entry carries, through the
 * same door with the numbers they name. Both renderers state the same eight, so the union is
 * closed over them once; the device renderer publishes it under its own name,
 * `ExtraBufferReason`.
 */
export type RestatedBufferReason =
  | 'buffer.quantity.scale_exceeded'
  | 'buffer.percentage.digits'
  | 'buffer.percentage.no_point'
  | 'buffer.percentage.not_safe'
  | 'buffer.integer.minimum'
  | 'buffer.integer.maximum'
  | 'buffer.integer.range'
  | 'buffer.integer.step';

/** One locale's words for every refusal the buffer layer can state. */
export type BufferWords = Readonly<
  Record<BufferRefusalReason | RestatedBufferReason, (params: BufferParams) => string>
>;
