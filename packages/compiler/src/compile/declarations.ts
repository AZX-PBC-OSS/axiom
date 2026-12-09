import { isRecord } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  DatasetDeclaration,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';
import { declaredFields } from '../schema/validate.js';
import { documentContextRoots } from './artifact.js';
import { declaredTablesOf } from './datasets.js';
import { listAt, textAt } from '../document-read.js';

/** The declarations an expression is checked against, built from the document itself. */
export function declarationsOf(
  document: Record<string, unknown>,
  datasets: readonly DatasetDeclaration[],
): ExpressionDeclarations {
  const fields = [...declaredFields(document).values()];
  const roots = documentContextRoots(document);
  const declaredTables = declaredTablesOf(document);
  return {
    fields,
    ...(roots.length === 0 ? {} : { context: { roots } }),
    ...(declaredTables.size === 0
      ? {}
      : { datasets: datasets.filter((dataset) => declaredTables.has(dataset.tableId)) }),
  };
}

/**
 * Every `annotations.sectionId` a declared field states, at any nesting level.
 *
 * Section access is owned by the field annotation, so a layout `sectionId` is only a
 * presentation anchor that must resolve to one of these; the layout walk never treats a
 * missing anchor as a grant.
 */
export function declaredSectionIds(document: Record<string, unknown>): ReadonlySet<string> {
  const ids = new Set<string>();
  const visit = (fields: readonly unknown[]): void => {
    for (const field of fields) {
      if (!isRecord(field)) continue;
      const annotations = field['annotations'];
      if (isRecord(annotations)) {
        const sectionId = textAt(annotations, 'sectionId');
        if (sectionId !== undefined) ids.add(sectionId);
      }
      visit(listAt(field, 'fields'));
    }
  };
  visit(listAt(document, 'fields'));
  return ids;
}

/**
 * The coverage each `signature_capture` field declares, keyed by `fieldId`.
 * The metaschema admits the member only on such a field; this index is what the expression
 * cross-check compares a verifying `digest(...)` against.
 */
export function declaredSignatureCovers(
  document: Record<string, unknown>,
): ReadonlyMap<string, readonly string[]> {
  const covers = new Map<string, readonly string[]>();
  const visit = (fields: readonly unknown[]): void => {
    for (const field of fields) {
      if (!isRecord(field)) continue;
      const fieldId = textAt(field, 'fieldId');
      const targets = listAt(field, 'covers').filter(
        (target): target is string => typeof target === 'string',
      );
      if (fieldId !== undefined && targets.length > 0) covers.set(fieldId, targets);
      visit(listAt(field, 'fields'));
    }
  };
  visit(listAt(document, 'fields'));
  return covers;
}

/**
 * The fields whose option domain is declared dynamically (`optionSource`).
 *
 * Their branches cannot be checked against a list the compiler does not have, but the domain is
 * real, so a `select` on one is admitted rather than refused as if the field declared nothing.
 */
export function dynamicOptionFields(document: Record<string, unknown>): ReadonlySet<string> {
  const dynamic = new Set<string>();
  const visit = (fields: readonly unknown[]): void => {
    for (const field of fields) {
      if (!isRecord(field)) continue;
      const fieldId = textAt(field, 'fieldId');
      if (fieldId !== undefined && field['optionSource'] !== undefined) dynamic.add(fieldId);
      visit(listAt(field, 'fields'));
    }
  };
  visit(listAt(document, 'fields'));
  return dynamic;
}

/** The option codes declared per field, keyed by the immutable `fieldId`. */
export function declaredOptions(
  document: Record<string, unknown>,
): ReadonlyMap<string, readonly string[]> {
  const codes = new Map<string, readonly string[]>();
  const visit = (fields: readonly unknown[]): void => {
    for (const field of fields) {
      if (!isRecord(field)) continue;
      const fieldId = textAt(field, 'fieldId');
      const options = listAt(field, 'options');
      if (fieldId !== undefined && options.length > 0) {
        codes.set(
          fieldId,
          options.filter(isRecord).flatMap((option) => {
            const code = option['code'];
            if (typeof code === 'string') return [code];
            if (typeof code === 'number') return [String(code)];
            return [];
          }),
        );
      }
      visit(listAt(field, 'fields'));
    }
  };
  visit(listAt(document, 'fields'));
  return codes;
}

/**
 * Every declared field by its dotted path, so a message parameter's path resolves to the
 * declaration it reads: a top-level id, a record member `f_record.f_code`, or an item
 * member reached through the rule's own row scope `$it.f_code`.
 */
export function fieldsByPath(fields: readonly CompiledField[]): ReadonlyMap<string, CompiledField> {
  const byPath = new Map<string, CompiledField>();
  const visit = (members: readonly CompiledField[], prefix: string): void => {
    for (const member of members) {
      const path = prefix === '' ? member.fieldId : `${prefix}.${member.fieldId}`;
      byPath.set(path, member);
      visit(member.fields ?? [], path);
    }
  };
  visit(fields, '');
  return byPath;
}

/** Every declared field by its immutable `fieldId`, at any nesting level. */
export function fieldsById(fields: readonly CompiledField[]): ReadonlyMap<string, CompiledField> {
  const byId = new Map<string, CompiledField>();
  const visit = (members: readonly CompiledField[]): void => {
    for (const member of members) {
      byId.set(member.fieldId, member);
      visit(member.fields ?? []);
    }
  };
  visit(fields);
  return byId;
}

/**
 * The array each declared field sits inside, by its immutable `fieldId`.
 *
 * A member of an array holds one value per row and none of its own, so a write to it has to name
 * the row. The nearest enclosing array is the one a row key belongs to, whether the member is
 * declared directly on the array or inside a record the row holds. A top-level value or array sits
 * inside no array; a nested array names the enclosing array whose row holds it.
 */
export function rowContainers(fields: readonly CompiledField[]): ReadonlyMap<string, string> {
  const containers = new Map<string, string>();
  const visit = (members: readonly CompiledField[], inside: string | undefined): void => {
    for (const member of members) {
      if (inside !== undefined) containers.set(member.fieldId, inside);
      visit(member.fields ?? [], member.primitive === 'array' ? member.fieldId : inside);
    }
  };
  visit(fields, undefined);
  return containers;
}
