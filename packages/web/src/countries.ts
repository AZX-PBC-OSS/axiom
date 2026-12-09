/**
 * The countries an address picker offers, as ISO 3166-1 alpha-2 codes.
 *
 * The wire's `address.country` is an upper-case alpha-2 code and nothing more, so the picker's
 * values are the codes and its labels are the host copy's localised names. Every current code is
 * listed rather than a sample: a form that silently dropped the reader's country would be a form
 * that cannot record the address it asked for, and `MODEL-2.1.25` deliberately validates no
 * world vocabulary of its own.
 *
 * The list is alphabetically sorted once, here, so a select never depends on the order a platform
 * happens to enumerate regions in. Packed as one space-separated string rather than 249 array
 * literals so downstream minifiers keep the payload compact instead of rewriting individual
 * elements into property-access chains.
 */
export const ALPHA2_COUNTRY_CODES: readonly string[] = Object.freeze(
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(
    ' ',
  ),
);
