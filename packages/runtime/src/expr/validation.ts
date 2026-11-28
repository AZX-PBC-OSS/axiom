/**
 * The bounded string predicates behind `is_email`, `is_phone` and `is_url`,
 * `spec/semantics/expr-v1.md` section 7.2.
 *
 * Each predicate checks its length cap first and then makes a single left-to-right scan,
 * so hostile input is refused in work proportional to the cap. No pattern with a nested
 * quantifier appears here: the zero-ReDoS guarantee is a property of the shape of the
 * code, not of a matcher budget.
 */

/** The forward-path limit of, RFC 5321 4.5.3.1.3. */
const MAX_EMAIL_LENGTH = 254;

/** The local-part limit of, RFC 5321 4.5.3.1.1. */
const MAX_EMAIL_LOCAL_LENGTH = 64;

/** One dot-separated label's limit, so a host name stays inside the 253-character bound. */
const MAX_LABEL_LENGTH = 63;

/** The domain-name limit of, RFC 1035 2.3.4. */
const MAX_HOST_LENGTH = 253;

/** Characters RFC 5322 `atext` admits in an unquoted local part, beside letters and digits. */
const EMAIL_LOCAL_ATOMS = "!#$%&'*+/=?^_`{|}~-";

/** E.164 bounds the whole number at 15 digits. */
const MAX_E164_DIGITS = 15;

/** The URL bound of; kept in code units, which is at least the code-point count. */
const MAX_URL_LENGTH = 2048;

/** A port above this cannot be dialled, so it is not part of a valid authority. */
const MAX_PORT = 65_535;

function isAsciiDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

/** Printable ASCII: no space, no control character, nothing outside ASCII. */
function isAsciiPrintable(code: number): boolean {
  return code >= 0x21 && code <= 0x7e;
}

/**
 * `is_email`: an ASCII address of at most 254 characters, with a dot-atom
 * local part and a dotted domain of at least two labels. A quoted local part, a comment,
 * an address literal and a domain outside ASCII are outside the contract and answer
 * `false`; the predicate validates a form input, it does not prove deliverability.
 */
export function isEmailAddress(text: string): boolean {
  if (text.length > MAX_EMAIL_LENGTH) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (!isAsciiPrintable(text.charCodeAt(index))) return false;
  }
  const at = text.indexOf('@');
  // Exactly one `@`, and never the first or last character.
  if (at <= 0 || at !== text.lastIndexOf('@') || at === text.length - 1) return false;
  return isEmailLocalPart(text.slice(0, at)) && isEmailDomain(text.slice(at + 1));
}

function isEmailLocalPart(local: string): boolean {
  if (local.length > MAX_EMAIL_LOCAL_LENGTH) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  for (const character of local) {
    const code = character.codePointAt(0) ?? 0;
    if (isAsciiLetter(code) || isAsciiDigit(code)) continue;
    if (character === '.' || EMAIL_LOCAL_ATOMS.includes(character)) continue;
    return false;
  }
  return true;
}

function isEmailDomain(domain: string): boolean {
  if (domain.length > MAX_HOST_LENGTH) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!isHostLabel(label)) return false;
  }
  // A top-level label of one character is a host name, not a registered domain.
  const topLevel = labels[labels.length - 1] ?? '';
  if (topLevel.length < 2) return false;
  for (const character of topLevel) {
    if (!isAsciiLetter(character.codePointAt(0) ?? 0)) return false;
  }
  return true;
}

/** One dot-separated label: non-empty, bounded, letters, digits and interior hyphens. */
function isHostLabel(label: string): boolean {
  if (label.length === 0 || label.length > MAX_LABEL_LENGTH) return false;
  if (label.startsWith('-') || label.endsWith('-')) return false;
  for (const character of label) {
    const code = character.codePointAt(0) ?? 0;
    if (!isAsciiLetter(code) && !isAsciiDigit(code) && character !== '-') return false;
  }
  return true;
}

/**
 * `is_phone`: strict E.164 — a leading `+`, then 1 to 15 ASCII digits, the
 * first of them non-zero. No space, hyphen, parenthesis, national trunk prefix or Unicode
 * digit is accepted; a control that accepts typed input formats it before the value is
 * stored, so the stored value has exactly one spelling.
 */
export function isE164PhoneNumber(text: string): boolean {
  if (text.length < 2 || text.length > MAX_E164_DIGITS + 1) return false;
  if (text.charCodeAt(0) !== 0x2b) return false;
  for (let index = 1; index < text.length; index += 1) {
    if (!isAsciiDigit(text.charCodeAt(index))) return false;
  }
  return text.charCodeAt(1) >= 0x31;
}

/**
 * `is_url`: an ASCII `http://` or `https://` URL of at most 2048
 * characters whose authority is a host name with an optional port. No user-info, no
 * non-ASCII, no space or control character, and no other scheme. This is a shape test for a
 * form input, not an authorisation to fetch it: it accepts loopback, private and link-local
 * authorities, so a host that fetches the value applies its own policy after resolution.
 */
export function isHttpUrl(text: string): boolean {
  if (text.length > MAX_URL_LENGTH) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (!isAsciiPrintable(text.charCodeAt(index))) return false;
  }
  const rest = text.startsWith('https://')
    ? text.slice('https://'.length)
    : text.startsWith('http://')
      ? text.slice('http://'.length)
      : undefined;
  if (rest === undefined) return false;
  let authorityEnd = rest.length;
  for (let index = 0; index < rest.length; index += 1) {
    const character = rest[index];
    if (character === '/' || character === '?' || character === '#') {
      authorityEnd = index;
      break;
    }
  }
  return isUrlAuthority(rest.slice(0, authorityEnd));
}

function isUrlAuthority(authority: string): boolean {
  // User-info carries credentials inside a value the form would store and hash; a URL
  // field never accepts one.
  if (authority.length === 0 || authority.includes('@')) return false;
  const colon = authority.indexOf(':');
  if (colon === -1) return isUrlHost(authority);
  return isUrlHost(authority.slice(0, colon)) && isUrlPort(authority.slice(colon + 1));
}

function isUrlHost(host: string): boolean {
  if (host.length > MAX_HOST_LENGTH) return false;
  for (const label of host.split('.')) {
    if (!isHostLabel(label)) return false;
  }
  return true;
}

function isUrlPort(text: string): boolean {
  if (text.length === 0 || text.length > '65535'.length) return false;
  let port = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (!isAsciiDigit(code)) return false;
    port = port * 10 + (code - 0x30);
  }
  return port >= 1 && port <= MAX_PORT;
}
