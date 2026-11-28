/**
 * Reading a located metaschema: the pointer grammar the validator reports in, and the
 * metaschema node a pointer names.
 *
 * The compiler's diagnostics need two things from a validator reason: where it happened in the
 * document, and what the metaschema says at the keyword that refused it. Both are pointer
 * walks, so they live together and neither the collapse nor the renderer owns a copy.
 */
import type { Schema } from '@cfworker/json-schema';
import { SCHEMA_V1 } from './schema-v1.generated.js';

/**
 * The JSON Pointer segments of a validator keyword or instance location: RFC 6901 tokens,
 * percent-decoded first and then pointer-unescaped, so a `/` inside a property name stays
 * one step. Numeric tokens stay text here; `documentPath` decides whether one is an index.
 */
export function pointerSegments(location: string): readonly string[] {
  const pointer = location.startsWith('#') ? location.slice(1) : location;
  if (pointer === '') return [];
  return pointer
    .split('/')
    .slice(1)
    .map((token) => decodeURIComponent(token).replaceAll('~1', '/').replaceAll('~0', '~'));
}

/**
 * The metaschema value one keyword location points at, for reading the keyword's own bound.
 *
 * The document's own schema is a parameter because the compiler reads two published contracts
 * — the schema document and a scenario suite — and a keyword location only means something
 * against the schema that emitted it.
 */
export function metaschemaAt(keywordLocation: string, schema: Schema = SCHEMA_V1): unknown {
  let current: unknown = schema;
  for (const segment of pointerSegments(keywordLocation)) {
    // A `$ref` step in a keyword location means the walk entered the referenced subschema,
    // which is a step no property lookup can take.
    if (segment === '$ref') {
      current = dereference(current, schema);
      continue;
    }
    if (typeof current !== 'object' || current === null) return undefined;
    current = Reflect.get(current, segment);
  }
  return dereference(current, schema);
}

/** Follows local `$ref` chains from one metaschema node to the node they name. */
function dereference(value: unknown, schema: Schema): unknown {
  let current = value;
  for (let hops = 0; hops < 32; hops += 1) {
    if (typeof current !== 'object' || current === null) return current;
    // The metaschema is an index-signature type, so a property read off it is `any`; it is
    // narrowed before use like any other untrusted value.
    const reference: unknown = Reflect.get(current, '$ref');
    if (typeof reference !== 'string' || !reference.startsWith('#/')) return current;
    let target: unknown = schema;
    for (const segment of pointerSegments(reference.slice(1))) {
      if (typeof target !== 'object' || target === null) return undefined;
      const next: unknown = Reflect.get(target, segment);
      target = next;
    }
    current = target;
  }
  return current;
}

/**
 * The identifier grammar the metaschema states, read from the metaschema itself so the
 * actionable wording and `expected` field cannot silently stop matching when the contract
 * changes. A hand-typed copy would fail open: the generic `pattern` diagnostic would be the
 * only trace.
 */
export const IDENTIFIER_PATTERN: string = (() => {
  const pattern = metaschemaAt('#/$defs/identifier/pattern');
  if (typeof pattern !== 'string') {
    throw new Error('the schema metaschema declares no identifier pattern');
  }
  return pattern;
})();
