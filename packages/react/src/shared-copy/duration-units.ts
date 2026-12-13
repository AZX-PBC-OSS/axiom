import type { DurationUnit } from '@azx-pbc/axiom-runtime';

/**
 * One locale's visible unit labels for a duration control's affix, keyed by wire unit code.
 *
 * These are the words a unit affix shows: a bare unit name, not a count, so they carry no plural
 * forms and no numeral. Each locale module states its own frozen table, so a translation is one
 * file and the shape is declared once.
 */
export type DurationUnitLabels = Readonly<Record<DurationUnit, string>>;
