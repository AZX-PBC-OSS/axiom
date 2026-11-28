import type { OptionLoader } from '@azx-pbc/axiom-react';

/**
 * The host's own option domains.
 *
 * A `optionSource: { kind: "host" }` field states that its domain lives in the host, not in the
 * document. This is the Web example's answer for the one source the corpus declares: the states
 * the shop delivers to. It is served as one page of codes, and its labels are the plain names
 * because the artifacts that read it declare no catalogue entry for a host's own list.
 *
 * The list is the demonstration's delivery area, not a postal reference: the laptop's tax table
 * is illustrative in the same way, and its own copy says so.
 */

/** The states and district the demonstration delivers to, in the order a reader expects them. */
const DELIVERY_STATES: readonly { readonly code: string; readonly name: string }[] = [
  { code: 'AK', name: 'Alaska' },
  { code: 'AZ', name: 'Arizona' },
  { code: 'CA', name: 'California' },
  { code: 'CO', name: 'Colorado' },
  { code: 'FL', name: 'Florida' },
  { code: 'GA', name: 'Georgia' },
  { code: 'HI', name: 'Hawaii' },
  { code: 'ID', name: 'Idaho' },
  { code: 'IL', name: 'Illinois' },
  { code: 'MA', name: 'Massachusetts' },
  { code: 'MI', name: 'Michigan' },
  { code: 'NC', name: 'North Carolina' },
  { code: 'NJ', name: 'New Jersey' },
  { code: 'NV', name: 'Nevada' },
  { code: 'NY', name: 'New York' },
  { code: 'OH', name: 'Ohio' },
  { code: 'OR', name: 'Oregon' },
  { code: 'PA', name: 'Pennsylvania' },
  { code: 'TX', name: 'Texas' },
  { code: 'UT', name: 'Utah' },
  { code: 'VA', name: 'Virginia' },
  { code: 'WA', name: 'Washington' },
];

/**
 * The loader an artifact's `us_states` source is answered by.
 *
 * One page, no cursor: the domain is small and known when the bundle is built, so a second page
 * would only be a request that answers nothing. A host holding a longer list answers the same
 * shape with a `nextCursor` and the reader's "show more" action asks for it.
 */
export const usStatesLoader: OptionLoader = async () => ({
  items: DELIVERY_STATES.map((state) => ({ value: state.code, labelKey: state.name })),
  nextCursor: null,
});
