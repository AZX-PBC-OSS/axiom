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

/**
 * A whole-number refusal restated for a percentage, which names the percent instead.
 *
 * Only the three reasons that talk about whole numbers are restated; a neutral decimal reason
 * passes through unchanged, so a decimal percentage keeps the decimal wording it earned.
 */
export function percentageReasonOf(
  reason: BufferRefusalReason,
): BufferRefusalReason | RestatedBufferReason {
  if (reason === 'buffer.integer.digits') return 'buffer.percentage.digits';
  if (reason === 'buffer.integer.no_point') return 'buffer.percentage.no_point';
  if (reason === 'buffer.integer.not_safe') return 'buffer.percentage.not_safe';
  return reason;
}

/**
 * An over-scale refusal restated for a quantity, whose parser key names the money family.
 *
 * The parser states one over-scale key because money and quantity amounts share one decimal
 * reader; a quantity that printed that key would name a currency it does not hold.
 */
export function quantityReasonOf(
  reason: BufferRefusalReason,
): BufferRefusalReason | RestatedBufferReason {
  return reason === 'buffer.money.scale_exceeded' ? 'buffer.quantity.scale_exceeded' : reason;
}
