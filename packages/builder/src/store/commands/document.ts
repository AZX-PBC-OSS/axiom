import type { OnHidePolicy } from '@azx-pbc/axiom-runtime';
import type { TranslationEntry } from '../../i18n/translations.js';
import type {
  ContextRootSpec,
  DatasetPinSpec,
  SetPrimaryCommand,
  SetSignatureCoversCommand,
} from './shapes.js';
import type { ParseDraft } from './readers.js';
import {
  ON_HIDE_POLICIES,
  fail,
  narrowLocale,
  onlyMembers,
  readChoice,
  readIdentifier,
  readIdentifierList,
  readInteger,
  readDeclarationDomain,
  readItemDeclaration,
  readLiteral,
  readLocale,
  readMessageKey,
  readOptionalChoice,
  readRecord,
} from './readers.js';
import { FIELD_PRIMITIVES } from './field.js';

/** The reserved context roots `CTX-1.2.1` forbids declaring. */
const RESERVED_CONTEXT_ROOTS: ReadonlySet<string> = new Set([
  'record_date',
  'schema_version',
  'context.record_date',
  'context.schema_version',
]);

const DOTTED_NAME = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/u;

/** One declared context root's path, narrowed to the dotted grammar and the non-reserved set. */
export function readContextRootPath(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): string | undefined {
  if (typeof value !== 'string') {
    return fail(draftIn, path, `a context root path is text; received ${String(typeof value)}`);
  }
  if (!DOTTED_NAME.test(value)) {
    fail(
      draftIn,
      path,
      `\`path\` is \`${value}\`; write a dotted lower-case name, as \`tenant.region\``,
    );
    return undefined;
  }
  if (RESERVED_CONTEXT_ROOTS.has(value)) {
    fail(
      draftIn,
      path,
      `\`${value}\` is a reserved context root; it is readable without a declaration and must not be declared`,
    );
    return undefined;
  }
  return value;
}

/** One declared context root, `schema.v1.json` `contextRoot`. */
export function readContextRootSpec(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): ContextRootSpec | undefined {
  const root = readRecord(draftIn, value, path, 'a context root');
  if (root === undefined) return undefined;
  onlyMembers(
    draftIn,
    root,
    ['path', 'primitive', 'nullability', 'items', 'currency', 'scale', 'units', 'unit'],
    path,
  );
  const rootPath = readContextRootPath(draftIn, root['path'], `${path}.path`);
  const primitive = readChoice(draftIn, root, 'primitive', path, FIELD_PRIMITIVES);
  const nullability = readOptionalChoice(draftIn, root, 'nullability', path, [
    'required',
    'optional',
  ] as const);
  const items = Object.hasOwn(root, 'items')
    ? readItemDeclaration(draftIn, root['items'], `${path}.items`)
    : undefined;
  // A host fact is read against its declared domain, so a `money`, `quantity` or `duration` root
  // states the four narrowing members a field does (`MODEL-2.1.21`). The reader is the same one an
  // item declaration uses, so the two cannot disagree about which member belongs to which
  // primitive.
  const domain = readDeclarationDomain(draftIn, root, path, primitive);
  if (primitive !== undefined && primitive !== 'array' && items !== undefined) {
    fail(draftIn, `${path}.items`, 'only an array context root declares `items`');
  }
  if (rootPath === undefined || primitive === undefined || domain === undefined) {
    return undefined;
  }
  if (draftIn.refusal !== undefined) return undefined;
  return {
    path: rootPath,
    primitive,
    ...(nullability === undefined ? {} : { nullability }),
    ...(items === undefined ? {} : { items }),
    ...domain,
  };
}

/** One dataset pin, `schema.v1.json` `datasetRef`. */
export function readDatasetPin(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): DatasetPinSpec | undefined {
  const pin = readRecord(draftIn, value, path, 'a dataset pin');
  if (pin === undefined) return undefined;
  onlyMembers(draftIn, pin, ['kind', 'tableId', 'tableVersion'], path);
  const tableId = readIdentifier(draftIn, pin, 'tableId', path);
  const tableVersion = readInteger(draftIn, pin, 'tableVersion', path);
  if (tableVersion !== undefined && tableVersion < 1) {
    fail(
      draftIn,
      `${path}.tableVersion`,
      `\`tableVersion\` is a positive whole number; received ${String(tableVersion)}`,
    );
  }
  if (tableId === undefined || tableVersion === undefined) return undefined;
  return { tableId, tableVersion };
}

/** One primary designation: the section and the rule it names. */
export function readPrimary(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): SetPrimaryCommand | undefined {
  const primary = readRecord(draftIn, value, path, 'a primary designation');
  if (primary === undefined) return undefined;
  onlyMembers(draftIn, primary, ['kind', 'ruleKind', 'ruleId'], path);
  const ruleKind = readChoice(draftIn, primary, 'ruleKind', path, ['gate', 'screen'] as const);
  const ruleId = readIdentifier(draftIn, primary, 'ruleId', path);
  if (ruleKind === undefined || ruleId === undefined) return undefined;
  return { kind: 'setPrimary', ruleKind, ruleId };
}

/** The document hiding policy, or `null` to clear it. */
export function readOnHide(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): OnHidePolicy | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') {
    return fail(draftIn, path, '`onHide` is `preserve`, `exclude` or `null`');
  }
  const matched = ON_HIDE_POLICIES.find((policy) => policy === value);
  if (matched !== undefined) return matched;
  return fail(
    draftIn,
    path,
    `\`onHide\` is \`${value}\`; the vocabulary is preserve, exclude, or null to clear it`,
  );
}

/** One `signature_ref`'s bound targets. */
export function readSignatureCovers(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): SetSignatureCoversCommand | undefined {
  const covers = readRecord(draftIn, value, path, 'a signature coverage');
  if (covers === undefined) return undefined;
  onlyMembers(draftIn, covers, ['kind', 'fieldId', 'covers'], path);
  const fieldId = readIdentifier(draftIn, covers, 'fieldId', path);
  const targets = readIdentifierList(draftIn, covers['covers'], `${path}.covers`, '`covers`');
  if (fieldId === undefined || targets === undefined) return undefined;
  return { kind: 'setSignatureCovers', fieldId, covers: targets };
}

/** The document title's literal text, minted under the `title` key. */
export function readDocumentTitle(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): string | undefined {
  const spec = readRecord(draftIn, value, path, 'a document title');
  if (spec === undefined) return undefined;
  onlyMembers(draftIn, spec, ['kind', 'text'], path);
  return readLiteral(draftIn, spec, 'text', path);
}

export function readLocales(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return fail(draftIn, path, 'a locale set states at least one locale');
  }
  const locales: string[] = [];
  value.forEach((entry, index) => {
    const at = `${path}[${String(index)}]`;
    const locale = narrowLocale(draftIn, entry, at);
    if (locale === undefined) return;
    if (locales.includes(locale)) {
      fail(
        draftIn,
        at,
        `the set declares \`${locale}\` twice; a locale set names each locale once`,
      );
      return;
    }
    locales.push(locale);
  });
  return locales.length === value.length ? locales : undefined;
}

export function readTranslations(
  draftIn: ParseDraft,
  value: unknown,
  path: string,
): readonly TranslationEntry[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    fail(draftIn, path, 'a translation import states at least one entry in `translations`');
    return undefined;
  }
  const entries: TranslationEntry[] = [];
  value.forEach((entry, index) => {
    const at = `${path}[${String(index)}]`;
    const record = readRecord(draftIn, entry, at, 'a translation entry');
    if (record === undefined) return;
    onlyMembers(draftIn, record, ['messageKey', 'locale', 'text'], at);
    const messageKey = readMessageKey(draftIn, record, 'messageKey', at);
    const locale = readLocale(draftIn, record, 'locale', at);
    const text = readLiteral(draftIn, record, 'text', at);
    if (messageKey === undefined || locale === undefined || text === undefined) return;
    entries.push({ messageKey, locale, text });
  });
  return entries.length === value.length ? entries : undefined;
}
