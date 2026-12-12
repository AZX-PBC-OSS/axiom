import { useState } from 'react';
import type { ChangeEvent, ReactElement, ReactNode } from 'react';
import type { WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import { COUNTRY_CODE_PATTERN, isRecord, sameWireValue } from '@azx-pbc/axiom-runtime';
import { ALPHA2_COUNTRY_CODES } from './countries.js';
import { useHostCopy } from './copy/context.js';

/**
 * One `address` value, edited as the closed shape the wire declares.
 *
 * The form of the record, not the shape of a country, is the contract: `line1`, `city` and
 * `country` are required members and `line2`, `region` and `postalCode` are optional, and
 * `country` is an upper-case ISO alpha-2 code. The editor writes a record only when those three
 * are non-empty and the code is well formed. An incomplete value is a local draft the reader may
 * leave on the page; it never reaches the binding, so a half-typed address cannot overwrite a
 * stored one. Validation is structural only — no postal format and no geocoding — because
 * `MODEL-2.1.25` deliberately leaves those to the host.
 *
 * The group is a `fieldset` with the field's own label as its legend, and every member has its
 * own label whose accessible name names the address it belongs to as well. The picker's labels
 * are localised through the copy catalogue, so a code is a value and never the visible name.
 */
export interface AddressEditorProps {
  readonly controlId: string;
  /** The field's label and required marker, already translated for this page. */
  readonly legend: ReactNode;
  readonly label: string;
  readonly value: WireValue | undefined;
  readonly setValue: (value: WireValue) => void;
  readonly describedBy: string | undefined;
  readonly required: boolean;
  readonly invalid: boolean;
  readonly disabled: boolean;
  readonly onBlur: () => void;
}

type AddressMember = 'line1' | 'line2' | 'city' | 'region' | 'postalCode' | 'country';

interface AddressDraft {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode: string;
  readonly country: string;
}

const BLANK: AddressDraft = Object.freeze({
  line1: '',
  line2: '',
  city: '',
  region: '',
  postalCode: '',
  country: '',
});

/** The members a stored value shows, with anything that is not text read as empty. */
function draftOf(value: WireValue | undefined): AddressDraft {
  if (!isRecord(value)) return BLANK;
  const member = (key: AddressMember): string => {
    const raw = value[key];
    return typeof raw === 'string' ? raw : '';
  };
  return {
    line1: member('line1'),
    line2: member('line2'),
    city: member('city'),
    region: member('region'),
    postalCode: member('postalCode'),
    country: member('country'),
  };
}

/**
 * The wire record a draft states, or `undefined` while it is incomplete.
 *
 * Empty optional members are omitted rather than written as empty strings: the wire refuses a
 * present empty member, so `{ line2: '' }` would be a record the engine rejects. The required
 * members are trimmed for the same reason: whitespace is a draft, not an address line. A postal
 * code a country never issued stays unstated, matching the optional `postalCode` the wire
 * declares (`MODEL-2.1.25`).
 */
function recordOf(draft: AddressDraft): WireRecord | undefined {
  const line1 = draft.line1.trim();
  const line2 = draft.line2.trim();
  const city = draft.city.trim();
  const region = draft.region.trim();
  const postalCode = draft.postalCode.trim();
  const country = draft.country;
  if (line1 === '' || city === '' || !COUNTRY_CODE_PATTERN.test(country)) {
    return undefined;
  }
  return {
    line1,
    city,
    country,
    ...(line2 === '' ? {} : { line2 }),
    ...(region === '' ? {} : { region }),
    ...(postalCode === '' ? {} : { postalCode }),
  };
}

interface MemberSpec {
  readonly member: Exclude<AddressMember, 'country'>;
  readonly label: string;
  readonly autoComplete: string;
  readonly wide: boolean;
  /** The wire requires this member; `aria-required` states the member, not just the field. */
  readonly required: boolean;
}

export function AddressEditor({
  controlId,
  legend,
  label,
  value,
  setValue,
  describedBy,
  required,
  invalid,
  disabled,
  onBlur,
}: AddressEditorProps): ReactElement {
  const copy = useHostCopy();
  const published = draftOf(value);
  // The draft is what the reader has typed; with none, the control shows the stored address.
  // Keeping a partial draft is the point: it is the reader's work in progress, not a value the
  // wire accepted, and blurring must not discard it.
  const [draft, setDraft] = useState<AddressDraft | undefined>(undefined);
  const shown = draft ?? published;
  const relations = {
    'aria-invalid': invalid,
    ...(describedBy === undefined || describedBy === '' ? {} : { 'aria-describedby': describedBy }),
  };
  const change = (member: AddressMember, text: string): void => {
    const next = { ...shown, [member]: text };
    setDraft(next);
    const record = recordOf(next);
    if (record !== undefined) {
      if (!sameWireValue(record, value)) setValue(record);
      return;
    }
    // The stored value was a complete address and this edit is not one: keeping the old record
    // would export an address the control no longer shows, and blurring would not correct it
    // because an incomplete draft stays while the reader is still typing. A clear is the write
    // that makes the record and the screen agree. A draft over a record that was never complete
    // stays local — there is nothing to clear.
    if (recordOf(published) !== undefined) setValue(null);
  };
  const blur = (): void => {
    // A complete draft is the record now; dropping it lets a reset or a re-baseline reach the
    // control again. An incomplete draft stays, because the reader may still be typing.
    if (recordOf(shown) !== undefined) setDraft(undefined);
    onBlur();
  };
  const members: readonly MemberSpec[] = [
    {
      member: 'line1',
      label: copy.addressLine1(),
      autoComplete: 'address-line1',
      wide: true,
      required: true,
    },
    {
      member: 'line2',
      label: copy.addressLine2(),
      autoComplete: 'address-line2',
      wide: true,
      required: false,
    },
    {
      member: 'city',
      label: copy.addressCity(),
      autoComplete: 'address-level2',
      wide: false,
      required: true,
    },
    {
      member: 'region',
      label: copy.addressRegion(),
      autoComplete: 'address-level1',
      wide: false,
      required: false,
    },
    {
      member: 'postalCode',
      label: copy.addressPostalCode(),
      autoComplete: 'postal-code',
      wide: false,
      required: false,
    },
  ];
  // A stored code the current list does not know is still shown, rather than silently changing
  // the reader's country to the first option. The wire accepts any upper-case alpha-2 code.
  const codes =
    shown.country === '' || ALPHA2_COUNTRY_CODES.includes(shown.country)
      ? ALPHA2_COUNTRY_CODES
      : [shown.country, ...ALPHA2_COUNTRY_CODES];
  const countryId = `${controlId}-country`;
  return (
    <fieldset
      className="ax-address"
      // The group is the element a summary link lands on; `-1` makes it focusable by script
      // without adding a tab stop. Its members follow as their own stops.
      id={controlId}
      tabIndex={-1}
      aria-invalid={invalid}
      {...(describedBy === undefined || describedBy === ''
        ? {}
        : { 'aria-describedby': describedBy })}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        blur();
      }}
    >
      <legend className="ax-label">{legend}</legend>
      {members.map((spec) => {
        const memberId = `${controlId}-${spec.member}`;
        return (
          <div
            key={spec.member}
            className={
              spec.wide ? 'ax-address-member ax-address-member--wide' : 'ax-address-member'
            }
          >
            <label className="ax-label" htmlFor={memberId}>
              {spec.label}{' '}
              <span className="ax-visually-hidden axiom-visually-hidden">
                {copy.memberScope(label)}
              </span>
            </label>
            <input
              id={memberId}
              className="ax-control ax-control--address"
              type="text"
              autoComplete={spec.autoComplete}
              value={shown[spec.member]}
              {...relations}
              aria-required={required && spec.required}
              disabled={disabled}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                change(spec.member, event.target.value)
              }
            />
          </div>
        );
      })}
      <div className="ax-address-member ax-address-member--country">
        <label className="ax-label" htmlFor={countryId}>
          {copy.addressCountry()}{' '}
          <span className="ax-visually-hidden axiom-visually-hidden">
            {copy.memberScope(label)}
          </span>
        </label>
        <select
          id={countryId}
          className="ax-control ax-control--address"
          autoComplete="country"
          value={shown.country}
          {...relations}
          aria-required={required}
          disabled={disabled}
          onChange={(event: ChangeEvent<HTMLSelectElement>) =>
            change('country', event.target.value)
          }
        >
          <option value="">{copy.addressCountryPlaceholder()}</option>
          {codes.map((code) => (
            <option key={code} value={code}>
              {copy.countryName(code)}
            </option>
          ))}
        </select>
      </div>
    </fieldset>
  );
}
