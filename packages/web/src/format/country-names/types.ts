/**
 * The shape of one locale's country-name table.
 *
 * The generated per-locale modules state the data and this module states the type, so the
 * generator emits ten modules that name one hand-authored declaration instead of repeating it
 * ten times. A code the table does not carry is painted as its code, which is why the record is
 * total over `string` rather than over the offered country list.
 */
export type CountryNames = Readonly<Record<string, string>>;
