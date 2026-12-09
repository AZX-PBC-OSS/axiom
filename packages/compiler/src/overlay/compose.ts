import {
  MEDIA_EXTENSION_TYPES,
  canonicalMediaAcceptEntry,
  canonicalizeRestricted,
  isRecord,
  mediaAcceptEntryMatches,
  toContextRootKey,
} from '@azx-pbc/axiom-runtime';
import type { CompositionReport } from '@azx-pbc/axiom-runtime';
import { isUnknownArray, listAt, textAt } from '../document-read.js';
import {
  boundedDiagnosticLabel,
  boundedDiagnosticValue,
  boundedJsonValue,
} from '../expr/values/code-points.js';
import type { SchemaDiagnostic } from '../schema/diagnostic.js';
import type { OverlaySource } from './types.js';

/**
 * The composition rules of `spec/semantics/evolution-v1.md` section 4, applied to one base
 * document and one overlay at a time.
 *
 * The accumulator is a schema document in the authored vocabulary. Each overlay's members are
 * merged over it in the order supplied: base, then `overlays[0]`, then `overlays[1]`, and so on.
 * A later layer therefore sees every declaration an earlier one added, and its expressions may
 * name them because the composed document is compiled once at the end.
 *
 * What a layer may state:
 *
 * - `fields`: a new `fieldId` is appended; an existing one is composed member by member.
 *   Domain and identity members (`primitive`, `currency`, `scale`, `items`, `rowKey`,
 *   `optionSource`, `covers`) must equal the earlier value. An option list may only add codes,
 *   because dropping a code is a domain narrowing that could refuse a retained value. Safety
 *   bounds may only tighten. Every other member is last-writer-wins, which makes the overlay
 *   order part of the configuration identity the version report records.
 * - `rules`: an existing `ruleId` may not be redeclared. A replaced `block` rule could turn a
 *   safety shutoff into something weaker without a new base edition (`[EVOL-4.1.3]`), and a
 *   rule that must be narrowed is a new rule.
 * - `messages`, `context.roots`, `datasets`: the same key composes; a conflicting value is
 *   refused rather than silently chosen.
 * - `layout`: appended in order, so a later layer's sections follow the base's.
 * - `schemaId` must match; `schemaVersion` is the layer's own edition and is recorded, never
 *   merged; presentation designations and the hiding policy are last-writer-wins.
 * - `removeFields` and `renameFields` are refused for any field an earlier layer publishes.
 *   `[EVOL-4.1.2]` names a covered field, and `[EVOL-3.1.2]` forbids deleting or renaming a
 *   `fieldId` at all. The compiler cannot see a host's retained signatures, so the stricter
 *   reading refuses every published identifier and names the signature that covers it when the
 *   document declares one.
 */

/** The members an overlay may state. Anything else is a typo with no composition meaning. */
const OVERLAY_MEMBERS: ReadonlySet<string> = new Set([
  'schemaId',
  'schemaVersion',
  'exprVersion',
  'titleKey',
  'context',
  'fields',
  'rules',
  'primaryGateId',
  'primaryScreenId',
  'messages',
  'locales',
  'defaultLocale',
  'datasets',
  'layout',
  'onHide',
  'removeFields',
  'renameFields',
]);

/** The members that are one value rather than a list of declarations. */
const SCALAR_MEMBERS = [
  'titleKey',
  'locales',
  'defaultLocale',
  'primaryGateId',
  'primaryScreenId',
  'onHide',
] as const;

/** The field members a later layer may only tighten, never widen. */
const NARROW_ONLY_BOUNDS = [
  { member: 'minLength', direction: 'up' },
  { member: 'maxLength', direction: 'down' },
  { member: 'minimum', direction: 'up' },
  { member: 'maximum', direction: 'down' },
  { member: 'minItems', direction: 'up' },
  { member: 'maxItems', direction: 'down' },
  { member: 'maxScale', direction: 'down' },
  { member: 'minBytes', direction: 'up' },
  { member: 'maxBytes', direction: 'down' },
] as const;

interface Layer {
  readonly index: number;
  readonly overlayId: string;
  schemaVersion: number;
}

/** The layer, document path and field one merge refusal names. */
interface FieldEdit {
  readonly layer: Layer;
  readonly path: string;
  readonly fieldId: string;
}

interface OverlayRead {
  readonly layer: Layer;
  readonly document: Record<string, unknown>;
}

/** One refusal naming the layer that caused it. */
function refuse(layer: Layer, path: string, detail: string): SchemaDiagnostic {
  return {
    code: 'OVERLAY_REFUSED',
    path,
    detail: `overlay \`${layer.overlayId}\` (schemaVersion ${String(layer.schemaVersion)}) ${detail}`,
  };
}

/** Whether two restricted-JSON values are byte-for-byte the same canonical value. */
function sameValue(left: unknown, right: unknown): boolean {
  return canonicalizeRestricted(left) === canonicalizeRestricted(right);
}

/** The option codes a field declaration states, in declaration order. */
function optionCodes(options: unknown): readonly string[] {
  if (!Array.isArray(options)) return [];
  return options.flatMap((option) =>
    isRecord(option) && (typeof option['code'] === 'string' || typeof option['code'] === 'number')
      ? [String(option['code'])]
      : [],
  );
}

/** One field anywhere in a declaration tree, with the signature fields that cover it. */
interface LocatedField {
  readonly field: Record<string, unknown>;
  readonly signers: readonly string[];
}

/** Every field a declaration tree holds, indexed by `fieldId`, with signature coverage. */
function locateFields(fields: readonly unknown[]): Map<string, LocatedField> {
  const located = new Map<string, LocatedField>();
  const walk = (entries: readonly unknown[]): void => {
    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      const fieldId = textAt(entry, 'fieldId');
      if (fieldId === undefined) continue;
      located.set(fieldId, { field: entry, signers: [] });
      walk(listAt(entry, 'fields'));
    }
  };
  walk(fields);
  const covering = new Map<string, string[]>();
  const collect = (entries: readonly unknown[]): void => {
    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      const signerId = textAt(entry, 'fieldId');
      const covers = listAt(entry, 'covers').filter(
        (target): target is string => typeof target === 'string',
      );
      if (signerId !== undefined && covers.length > 0) {
        for (const target of covers) {
          const list = covering.get(target) ?? [];
          list.push(signerId);
          covering.set(target, list);
        }
      }
      collect(listAt(entry, 'fields'));
    }
  };
  collect(fields);
  for (const [fieldId, entry] of located) {
    located.set(fieldId, { field: entry.field, signers: covering.get(fieldId) ?? [] });
  }
  return located;
}

/** The signature fields a refusal can name, as a clause: `\`f_sign\` covers it`. */
function signerClause(signers: readonly string[]): string {
  if (signers.length === 0) return '';
  const names = signers.map((signer) => `\`${signer}\``).join(', ');
  return `; signature field ${names} covers it`;
}

/**
 * The domain and identity members a later declaration may not change.
 *
 * A change here is refused with the before and after values stated, so the author can see the
 * domain a retained value was recorded under and the one that would refuse it
 * (`[EVOL-4.1.3]`).
 */
function composeDomain(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  edit: FieldEdit,
): readonly SchemaDiagnostic[] {
  const diagnostics: SchemaDiagnostic[] = [];
  const members = [
    'primitive',
    'currency',
    'scale',
    'items',
    'rowKey',
    'optionSource',
    'covers',
  ] as const;
  for (const member of members) {
    if (!Object.hasOwn(incoming, member)) continue;
    if (!Object.hasOwn(existing, member)) continue;
    if (sameValue(existing[member], incoming[member])) continue;
    diagnostics.push(
      refuse(
        edit.layer,
        `${edit.path}.${member}`,
        `changes \`${boundedDiagnosticLabel(edit.fieldId)}\` ${member} from ${canonicalizeRestricted(
          existing[member],
        )} to ${canonicalizeRestricted(incoming[member])}; that is the field's domain or identity, so a value recorded under the base would no longer be admitted`,
      ),
    );
  }
  return diagnostics;
}

/** Option codes may be added; dropping one is a domain narrowing. */
function composeOptions(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  edit: FieldEdit,
): readonly SchemaDiagnostic[] {
  if (!Object.hasOwn(incoming, 'options') || !Object.hasOwn(existing, 'options')) return [];
  const before = optionCodes(existing['options']);
  const after = optionCodes(incoming['options']);
  const lost = before.filter((code) => !after.includes(code));
  if (lost.length === 0) return [];
  return [
    refuse(
      edit.layer,
      `${edit.path}.options`,
      `narrows \`${boundedDiagnosticLabel(edit.fieldId)}\` options from [${before.join(
        ', ',
      )}] to [${after.join(', ')}]; a retained value may hold a removed code`,
    ),
  ];
}

/** Whether one incoming `accept` entry is already admitted by the base's `accept` list. */
function acceptEntryCoveredBy(entry: string, base: readonly string[]): boolean {
  const canonical = canonicalMediaAcceptEntry(entry);
  if (canonical === undefined) return base.includes(entry);
  if (canonical.endsWith('/*')) {
    return base.some((allowed) => canonicalMediaAcceptEntry(allowed) === canonical);
  }
  const mime = canonical.startsWith('.') ? MEDIA_EXTENSION_TYPES.get(canonical) : canonical;
  if (mime === undefined) return base.includes(entry);
  return base.some((allowed) => {
    const allowedCanonical = canonicalMediaAcceptEntry(allowed);
    return allowedCanonical !== undefined && mediaAcceptEntryMatches(allowedCanonical, mime);
  });
}

/** An accepted-media list may only narrow; adding entries absent from the base widens a blocker. */
function composeAccept(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  edit: FieldEdit,
): readonly SchemaDiagnostic[] {
  if (!Object.hasOwn(incoming, 'accept') || !Object.hasOwn(existing, 'accept')) return [];
  const beforeRaw = existing['accept'];
  const afterRaw = incoming['accept'];
  if (!isUnknownArray(beforeRaw) || !isUnknownArray(afterRaw)) return [];
  const before = beforeRaw.filter((entry): entry is string => typeof entry === 'string');
  const after = afterRaw.filter((entry): entry is string => typeof entry === 'string');
  const added = after.filter((entry) => !acceptEntryCoveredBy(entry, before));
  if (added.length === 0) return [];
  return [
    refuse(
      edit.layer,
      `${edit.path}.accept`,
      `widens \`${boundedDiagnosticLabel(edit.fieldId)}\` \`accept\` by adding [${added.join(
        ', ',
      )}]; an overlay may narrow a safety bound, never relax it`,
    ),
  ];
}

/** A safety bound may only tighten; widening one is how a shutoff stops shutting. */
function composeBounds(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  edit: FieldEdit,
): readonly SchemaDiagnostic[] {
  const diagnostics: SchemaDiagnostic[] = [];
  for (const { member, direction } of NARROW_ONLY_BOUNDS) {
    if (!Object.hasOwn(incoming, member) || !Object.hasOwn(existing, member)) continue;
    const before = existing[member];
    const after = incoming[member];
    if (typeof before !== 'number' || typeof after !== 'number') continue;
    const widened = direction === 'up' ? after < before : after > before;
    if (!widened) continue;
    diagnostics.push(
      refuse(
        edit.layer,
        `${edit.path}.${member}`,
        `widens \`${boundedDiagnosticLabel(edit.fieldId)}\` \`${member}\` from ${String(
          before,
        )} to ${String(after)}; an overlay may narrow a safety bound, never relax it`,
      ),
    );
  }
  diagnostics.push(...composeAccept(existing, incoming, edit));
  return diagnostics;
}

/** `required: true` may be added; removing it relaxes the record. */
function composeRequired(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  edit: FieldEdit,
): readonly SchemaDiagnostic[] {
  if (existing['required'] !== true || incoming['required'] !== false) return [];
  return [
    refuse(
      edit.layer,
      `${edit.path}.required`,
      `removes \`required\` from \`${boundedDiagnosticLabel(edit.fieldId)}\`; an overlay may narrow a validation, never relax one`,
    ),
  ];
}

/** A condition may be added; replacing one changes which records it judges without a new edition. */
function composeCondition(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  edit: FieldEdit,
  member: 'requiredWhen' | 'visibleWhen',
): readonly SchemaDiagnostic[] {
  if (!Object.hasOwn(incoming, member) || !Object.hasOwn(existing, member)) return [];
  if (sameValue(existing[member], incoming[member])) return [];
  return [
    refuse(
      edit.layer,
      `${edit.path}.${member}`,
      `replaces \`${member}\` on \`${boundedDiagnosticLabel(
        edit.fieldId,
      )}\`; a replaced condition changes which records the field judges, so it is a new rule rather than an overlay edit`,
    ),
  ];
}

/** A retired field may stay retired; reviving one un-reserves an identifier. */
function composeDeprecation(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  edit: FieldEdit,
): readonly SchemaDiagnostic[] {
  const before = isRecord(existing['annotations']) ? existing['annotations'] : undefined;
  const after = isRecord(incoming['annotations']) ? incoming['annotations'] : undefined;
  if (before?.['deprecated'] !== true || after?.['deprecated'] !== false) return [];
  return [
    refuse(
      edit.layer,
      `${edit.path}.annotations.deprecated`,
      `revives deprecated field \`${boundedDiagnosticLabel(
        edit.fieldId,
      )}\`; a retired identifier stays reserved for the retention window`,
    ),
  ];
}

/** Merges one existing field with a later layer's declaration of the same `fieldId`. */
function composeField(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  edit: FieldEdit,
): { readonly field: Record<string, unknown>; readonly diagnostics: readonly SchemaDiagnostic[] } {
  const { layer, path } = edit;
  const diagnostics: SchemaDiagnostic[] = [
    ...composeDomain(existing, incoming, edit),
    ...composeOptions(existing, incoming, edit),
    ...composeBounds(existing, incoming, edit),
    ...composeRequired(existing, incoming, edit),
    ...composeCondition(existing, incoming, edit, 'requiredWhen'),
    ...composeCondition(existing, incoming, edit, 'visibleWhen'),
    ...composeDeprecation(existing, incoming, edit),
  ];
  const field: Record<string, unknown> = { ...existing };
  for (const [member, value] of Object.entries(incoming)) {
    if (member === 'fields') {
      if (!Array.isArray(value)) {
        diagnostics.push(refuse(layer, `${path}.fields`, 'states `fields` that is not a list'));
        continue;
      }
      const nested = composeFieldList(
        listAt(existing, 'fields'),
        listAt(incoming, 'fields'),
        layer,
        `${path}.fields`,
      );
      diagnostics.push(...nested.diagnostics);
      if (nested.fields.length > 0) field['fields'] = nested.fields;
      continue;
    }
    if (member === 'options' && !Array.isArray(value)) {
      diagnostics.push(refuse(layer, `${path}.options`, 'states `options` that is not a list'));
      continue;
    }
    if (member === 'annotations' && isRecord(existing['annotations']) && isRecord(value)) {
      field['annotations'] = { ...existing['annotations'], ...value };
      continue;
    }
    field[member] = value;
  }
  return { field, diagnostics };
}

/** Merges one layer's field list into the declarations an earlier layer published. */
function composeFieldList(
  existing: readonly unknown[],
  incoming: readonly unknown[],
  layer: Layer,
  path: string,
): { readonly fields: readonly unknown[]; readonly diagnostics: readonly SchemaDiagnostic[] } {
  const fields: unknown[] = [...existing];
  const diagnostics: SchemaDiagnostic[] = [];
  const indexById = new Map<string, number>();
  for (const [index, field] of fields.entries()) {
    if (!isRecord(field)) continue;
    const fieldId = textAt(field, 'fieldId');
    if (fieldId !== undefined) indexById.set(fieldId, index);
  }
  const seen = new Set<string>();
  for (const [position, entry] of incoming.entries()) {
    const at = `${path}[${String(position)}]`;
    if (!isRecord(entry)) {
      diagnostics.push(refuse(layer, at, 'states a field that is not an object'));
      continue;
    }
    const fieldId = textAt(entry, 'fieldId');
    if (fieldId === undefined) {
      diagnostics.push(refuse(layer, at, 'states a field with no `fieldId`'));
      continue;
    }
    if (seen.has(fieldId)) {
      diagnostics.push(
        refuse(
          layer,
          at,
          `names field \`${fieldId}\` twice in one layer; a field is declared once`,
        ),
      );
      continue;
    }
    seen.add(fieldId);
    const existingIndex = indexById.get(fieldId);
    if (existingIndex === undefined) {
      indexById.set(fieldId, fields.length);
      fields.push(entry);
      continue;
    }
    const previous = fields[existingIndex];
    if (!isRecord(previous)) {
      fields[existingIndex] = entry;
      continue;
    }
    const merged = composeField(previous, entry, { layer, path: at, fieldId });
    diagnostics.push(...merged.diagnostics);
    fields[existingIndex] = merged.field;
  }
  return { fields, diagnostics };
}

/** Merges one layer's rule list; an existing `ruleId` may not be replaced. */
function composeRuleList(
  existing: readonly unknown[],
  incoming: readonly unknown[],
  layer: Layer,
  path: string,
): { readonly rules: readonly unknown[]; readonly diagnostics: readonly SchemaDiagnostic[] } {
  const rules: unknown[] = [...existing];
  const diagnostics: SchemaDiagnostic[] = [];
  const byId = new Map<string, unknown>();
  for (const rule of rules) {
    if (!isRecord(rule)) continue;
    const ruleId = textAt(rule, 'ruleId');
    if (ruleId !== undefined) byId.set(ruleId, rule);
  }
  const seen = new Set<string>();
  for (const [position, entry] of incoming.entries()) {
    const at = `${path}[${String(position)}]`;
    if (!isRecord(entry)) {
      diagnostics.push(refuse(layer, at, 'states a rule that is not an object'));
      continue;
    }
    const ruleId = textAt(entry, 'ruleId');
    if (ruleId === undefined) {
      diagnostics.push(refuse(layer, at, 'states a rule with no `ruleId`'));
      continue;
    }
    if (seen.has(ruleId)) {
      diagnostics.push(
        refuse(layer, at, `names rule \`${ruleId}\` twice in one layer; a rule is declared once`),
      );
      continue;
    }
    seen.add(ruleId);
    const previous = byId.get(ruleId);
    if (previous === undefined) {
      byId.set(ruleId, entry);
      rules.push(entry);
      continue;
    }
    if (sameValue(previous, entry)) continue;
    diagnostics.push(
      refuse(
        layer,
        at,
        `redeclares rule \`${ruleId}\`; an overlay adds rules rather than replacing one, because a replaced block rule could weaken a safety shutoff without a new schema version`,
      ),
    );
  }
  return { rules, diagnostics };
}

/** Merges a message catalogue by key, then by locale; conflicting text is refused. */
function composeMessages(
  existing: unknown,
  incoming: unknown,
  layer: Layer,
  path: string,
): {
  readonly messages: Record<string, unknown>;
  readonly diagnostics: readonly SchemaDiagnostic[];
} {
  const diagnostics: SchemaDiagnostic[] = [];
  const messages: Record<string, unknown> = isRecord(existing) ? { ...existing } : {};
  if (!isRecord(incoming)) {
    diagnostics.push(refuse(layer, path, 'states `messages` that is not an object'));
    return { messages, diagnostics };
  }
  for (const [key, entry] of Object.entries(incoming)) {
    const previous = messages[key];
    if (previous === undefined) {
      messages[key] = entry;
      continue;
    }
    if (!isRecord(previous) || !isRecord(entry)) {
      diagnostics.push(
        refuse(layer, `${path}.${key}`, `states message \`${key}\` that is not a locale catalogue`),
      );
      continue;
    }
    const merged = { ...previous };
    for (const [locale, text] of Object.entries(entry)) {
      const before = merged[locale];
      if (before === undefined) {
        merged[locale] = text;
        continue;
      }
      if (sameValue(before, text)) continue;
      diagnostics.push(
        refuse(
          layer,
          `${path}.${key}.${locale}`,
          `replaces message \`${key}\` in locale \`${locale}\`; a message a retained report names stays resolvable, so an overlay adds a locale rather than rewriting one`,
        ),
      );
    }
    messages[key] = merged;
  }
  return { messages, diagnostics };
}

/** Whether two context root declarations state the same root domain, ignoring an optional `context.` prefix. */
function sameContextRoot(existing: unknown, incoming: Record<string, unknown>): boolean {
  if (!isRecord(existing)) return false;
  const existingPath = textAt(existing, 'path');
  const incomingPath = textAt(incoming, 'path');
  if (existingPath === undefined || incomingPath === undefined) return false;
  return sameValue(
    { ...existing, path: toContextRootKey(existingPath) },
    { ...incoming, path: toContextRootKey(incomingPath) },
  );
}

/** The context roots by normalized root key; a conflicting declaration is refused. */
function composeContext(
  existing: unknown,
  incoming: unknown,
  layer: Layer,
  path: string,
): {
  readonly context: Record<string, unknown> | undefined;
  readonly diagnostics: readonly SchemaDiagnostic[];
} {
  if (!isRecord(incoming)) {
    return {
      context: undefined,
      diagnostics: [refuse(layer, path, 'states `context` that is not an object')],
    };
  }
  const incomingRoots = listAt(incoming, 'roots');
  if (incomingRoots.length === 0 && !Array.isArray(incoming['roots'])) {
    return { context: undefined, diagnostics: [] };
  }
  const diagnostics: SchemaDiagnostic[] = [];
  const roots = isRecord(existing) ? [...listAt(existing, 'roots')] : [];
  const byPath = new Map<string, number>();
  for (const [index, root] of roots.entries()) {
    if (!isRecord(root)) continue;
    const rootPath = textAt(root, 'path');
    if (rootPath !== undefined) byPath.set(toContextRootKey(rootPath), index);
  }
  for (const [position, root] of incomingRoots.entries()) {
    const at = `${path}.roots[${String(position)}]`;
    if (!isRecord(root)) {
      diagnostics.push(refuse(layer, at, 'states a context root that is not an object'));
      continue;
    }
    const rootPath = textAt(root, 'path');
    if (rootPath === undefined) {
      diagnostics.push(refuse(layer, at, 'states a context root with no `path`'));
      continue;
    }
    const key = toContextRootKey(rootPath);
    const existingIndex = byPath.get(key);
    if (existingIndex === undefined) {
      byPath.set(key, roots.length);
      roots.push(root);
      continue;
    }
    if (sameContextRoot(roots[existingIndex], root)) continue;
    diagnostics.push(
      refuse(
        layer,
        at,
        `redeclares context root \`${rootPath}\` with a different declaration; a later layer may add a root but not redefine one an expression already reads`,
      ),
    );
  }
  return { context: { roots }, diagnostics };
}

/** The dataset pins by `tableId`; a conflicting pin is refused. */
function composeDatasets(
  existing: unknown,
  incoming: unknown,
  layer: Layer,
  path: string,
): { readonly datasets: readonly unknown[]; readonly diagnostics: readonly SchemaDiagnostic[] } {
  const diagnostics: SchemaDiagnostic[] = [];
  const datasets = isUnknownArray(existing) ? [...existing] : [];
  if (!Array.isArray(incoming)) {
    return {
      datasets,
      diagnostics: [refuse(layer, path, 'states `datasets` that is not a list')],
    };
  }
  const byId = new Map<string, number>();
  for (const [index, ref] of datasets.entries()) {
    if (!isRecord(ref)) continue;
    const tableId = textAt(ref, 'tableId');
    if (tableId !== undefined) byId.set(tableId, index);
  }
  for (const [position, ref] of incoming.entries()) {
    const at = `${path}[${String(position)}]`;
    if (!isRecord(ref)) {
      diagnostics.push(refuse(layer, at, 'states a dataset reference that is not an object'));
      continue;
    }
    const tableId = textAt(ref, 'tableId');
    if (tableId === undefined) {
      diagnostics.push(refuse(layer, at, 'states a dataset reference with no `tableId`'));
      continue;
    }
    const existingIndex = byId.get(tableId);
    if (existingIndex === undefined) {
      byId.set(tableId, datasets.length);
      datasets.push(ref);
      continue;
    }
    if (sameValue(datasets[existingIndex], ref)) continue;
    diagnostics.push(
      refuse(
        layer,
        at,
        `redeclares table \`${tableId}\` at a different version; a table version is a pin, so an overlay adds a table rather than moving an existing pin`,
      ),
    );
  }
  return { datasets, diagnostics };
}

/** Reads and validates one overlay's root before any member is merged. */
function readOverlay(
  entry: OverlaySource,
  index: number,
  parsed: unknown,
): { readonly overlay: OverlayRead } | { readonly diagnostics: readonly SchemaDiagnostic[] } {
  const layer: Layer = {
    index,
    overlayId: entry.overlayId,
    schemaVersion: 0,
  };
  if (typeof entry.overlayId !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(entry.overlayId)) {
    return {
      diagnostics: [
        {
          code: 'OVERLAY_REFUSED',
          path: `$.overlays[${String(index)}].overlayId`,
          detail: `the overlay name must be a lower-case document identifier, as \`tenant\`; received ${boundedJsonValue(entry.overlayId)}`,
        },
      ],
    };
  }
  if (!isRecord(parsed)) {
    return {
      diagnostics: [refuse(layer, '$', 'is not a JSON object')],
    };
  }
  const diagnostics: SchemaDiagnostic[] = [];
  for (const member of Object.keys(parsed)) {
    if (OVERLAY_MEMBERS.has(member)) continue;
    diagnostics.push(
      refuse(
        layer,
        `$.${member}`,
        `states \`${member}\`, which is not a composable schema member; an overlay states fields, rules, messages, context, layout, datasets, locales or presentation`,
      ),
    );
  }
  const schemaVersion = parsed['schemaVersion'];
  if (
    typeof schemaVersion !== 'number' ||
    !Number.isSafeInteger(schemaVersion) ||
    schemaVersion < 1
  ) {
    diagnostics.push(
      refuse(layer, '$.schemaVersion', 'must state its own positive integer `schemaVersion`'),
    );
  } else {
    layer.schemaVersion = schemaVersion;
  }
  if (parsed['exprVersion'] !== undefined && parsed['exprVersion'] !== 1) {
    diagnostics.push(refuse(layer, '$.exprVersion', 'states an `exprVersion` other than 1'));
  }
  for (const member of ['fields', 'rules', 'layout', 'datasets'] as const) {
    const value = parsed[member];
    if (value !== undefined && !Array.isArray(value)) {
      diagnostics.push(refuse(layer, `$.${member}`, `states \`${member}\` that is not a list`));
    }
  }
  for (const member of ['removeFields'] as const) {
    const value = parsed[member];
    if (value === undefined) continue;
    if (!Array.isArray(value) || value.some((fieldId) => typeof fieldId !== 'string')) {
      diagnostics.push(
        refuse(layer, `$.${member}`, `states \`${member}\` that is not a list of field ids`),
      );
    }
  }
  const renames = parsed['renameFields'];
  if (renames !== undefined) {
    if (
      !Array.isArray(renames) ||
      renames.some(
        (rename) =>
          !isRecord(rename) ||
          typeof rename['from'] !== 'string' ||
          typeof rename['to'] !== 'string' ||
          Object.keys(rename).length !== 2,
      )
    ) {
      diagnostics.push(
        refuse(
          layer,
          '$.renameFields',
          'states `renameFields` that is not a list of `{ "from": fieldId, "to": fieldId }` entries',
        ),
      );
    }
  }
  if (diagnostics.length > 0) return { diagnostics };
  return { overlay: { layer, document: parsed } };
}

/** The composition result before the base document is added to it. */
export interface CompositionOutcome {
  readonly document: Record<string, unknown>;
  readonly composition: CompositionReport;
}

/**
 * Composes the base document and every overlay into one authored document.
 *
 * `parsed` is each overlay's restricted-JSON value in the order supplied. The function is pure
 * and returns every refusal it found rather than the first, so one layered compile names every
 * layer that has to change.
 */
export function composeOverlays(
  base: Record<string, unknown>,
  loaded: readonly { readonly entry: OverlaySource; readonly parsed: unknown }[],
):
  | { readonly ok: true; readonly value: CompositionOutcome }
  | {
      readonly ok: false;
      readonly diagnostics: readonly SchemaDiagnostic[];
    } {
  const baseVersion = base['schemaVersion'];
  if (typeof baseVersion !== 'number') {
    throw new Error('the inspected base document lost its schemaVersion');
  }
  const document: Record<string, unknown> = { ...base };
  const diagnostics: SchemaDiagnostic[] = [];
  const overlays: { overlayId: string; schemaVersion: number }[] = [];
  const seenIds = new Set<string>();

  loaded.forEach(({ entry, parsed }, index) => {
    const read = readOverlay(entry, index, parsed);
    if ('diagnostics' in read) {
      diagnostics.push(...read.diagnostics);
      return;
    }
    const { layer } = read.overlay;
    const overlay = read.overlay.document;
    if (seenIds.has(layer.overlayId)) {
      diagnostics.push(
        refuse(
          layer,
          '$',
          `reuses the overlay name \`${layer.overlayId}\`; the version report identifies a layer by that name`,
        ),
      );
      return;
    }
    seenIds.add(layer.overlayId);
    overlays.push({ overlayId: layer.overlayId, schemaVersion: layer.schemaVersion });

    const schemaId = overlay['schemaId'];
    const baseSchemaId = textAt(base, 'schemaId') ?? '';
    if (schemaId !== undefined && schemaId !== baseSchemaId) {
      diagnostics.push(
        refuse(
          layer,
          '$.schemaId',
          `names schema \`${boundedDiagnosticValue(
            schemaId,
          )}\`, but the base document is \`${boundedDiagnosticValue(
            baseSchemaId,
          )}\`; an overlay composes one document`,
        ),
      );
    }

    // A removal or rename names an identifier a retained record or signature may bind. The
    // compiler cannot see the host's retained history, so every published field is protected.
    const located = locateFields(listAt(document, 'fields'));
    for (const [position, fieldId] of listAt(overlay, 'removeFields').entries()) {
      if (typeof fieldId !== 'string') continue;
      const target = located.get(fieldId);
      diagnostics.push(
        refuse(
          layer,
          `$.removeFields[${String(position)}]`,
          target === undefined
            ? `removes \`${fieldId}\`, which no earlier layer publishes`
            : `removes field \`${fieldId}\`${signerClause(
                target.signers,
              )}; a retained record or signature binds the identifier, so an overlay may hide a field but never remove it`,
        ),
      );
    }
    const renames = listAt(overlay, 'renameFields');
    for (const [position, rename] of renames.entries()) {
      if (!isRecord(rename)) continue;
      const from = rename['from'];
      const to = rename['to'];
      if (typeof from !== 'string' || typeof to !== 'string') continue;
      const target = located.get(from);
      diagnostics.push(
        refuse(
          layer,
          `$.renameFields[${String(position)}]`,
          target === undefined
            ? `renames \`${from}\` to \`${to}\`, but no earlier layer publishes \`${from}\``
            : `renames field \`${from}\` to \`${to}\`${signerClause(
                target.signers,
              )}; a renamed field is a new \`fieldId\` plus a deprecated old one, never an overlay edit`,
        ),
      );
    }

    const fields = composeFieldList(
      listAt(document, 'fields'),
      listAt(overlay, 'fields'),
      layer,
      '$.fields',
    );
    diagnostics.push(...fields.diagnostics);
    document['fields'] = fields.fields;

    const rules = composeRuleList(
      listAt(document, 'rules'),
      listAt(overlay, 'rules'),
      layer,
      '$.rules',
    );
    diagnostics.push(...rules.diagnostics);
    if (rules.rules.length > 0) document['rules'] = rules.rules;

    if (overlay['messages'] !== undefined) {
      const messages = composeMessages(
        document['messages'],
        overlay['messages'],
        layer,
        '$.messages',
      );
      diagnostics.push(...messages.diagnostics);
      document['messages'] = messages.messages;
    }
    if (overlay['context'] !== undefined) {
      const context = composeContext(document['context'], overlay['context'], layer, '$.context');
      diagnostics.push(...context.diagnostics);
      if (context.context !== undefined) document['context'] = context.context;
    }
    if (overlay['datasets'] !== undefined) {
      const datasets = composeDatasets(
        document['datasets'],
        overlay['datasets'],
        layer,
        '$.datasets',
      );
      diagnostics.push(...datasets.diagnostics);
      if (datasets.datasets.length > 0) document['datasets'] = datasets.datasets;
    }
    if (overlay['layout'] !== undefined) {
      const layout = [...listAt(document, 'layout'), ...listAt(overlay, 'layout')];
      if (layout.length > 0) document['layout'] = layout;
    }
    for (const member of SCALAR_MEMBERS) {
      if (overlay[member] !== undefined) document[member] = overlay[member];
    }
  });

  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return {
    ok: true,
    value: {
      document,
      composition: { baseVersion, overlays },
    },
  };
}
