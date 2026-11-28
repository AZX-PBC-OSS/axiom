import { AxiomError, wireDeclarationOf, WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type { SessionRefusal, WireDeclaration } from '@azx-pbc/axiom-runtime';
import type { BindingWriters } from './derive.js';
import type { FieldFacts } from './fields.js';

/**
 * The declaration one binding's value is read against.
 *
 * A field is read against its own declaration, a member of a row against the member's, and a
 * row of an array against the array's item domain — the same domain the engine validates the
 * write with. Reading it here keeps the parse that refuses a half-typed decimal on the side
 * that holds the error, so a refusal carries the message and path the host can act on.
 */
export function declarationFor(
  facts: FieldFacts,
  rowKey: string | number | undefined,
): WireDeclaration {
  if (rowKey === undefined || facts.arrayContainerId !== undefined) {
    return wireDeclarationOf(facts.field);
  }
  return itemDeclarationFor(facts);
}

/**
 * The declaration one element of an array is read against: a structural append or insert
 * writes an element, never the container, so the array's item domain is the authority.
 */
export function itemDeclarationFor(facts: FieldFacts): WireDeclaration {
  const items = facts.field.items;
  if (items === undefined) return { primitive: 'record', fields: facts.field.fields ?? [] };
  return {
    primitive: items.primitive,
    ...(items.currency === undefined ? {} : { currency: items.currency }),
    ...(items.scale === undefined ? {} : { scale: items.scale }),
  };
}

/**
 * The error a refused session write is thrown as.
 *
 * A guard refusal keeps its code, so the control that rendered the state and the writer that
 * tried to change it agree about why (`[ACCESS-1.2.4]`). `INVALID_VALUE` is a write code too: a
 * value outside its declaration is the session refusing the write, not a programmer error, and
 * the handle reports it tagged. Every remaining code is a value or an identity the session would
 * not commit — a row key or a basis, not one of the four write codes — and is raised as the
 * runtime's own error naming the code and the reference, because inventing a message for a
 * reason only the session knows would put wording in a layer that does not own it.
 */
export function writeRefusalError(refusal: SessionRefusal, cause?: unknown): Error {
  switch (refusal.code) {
    case 'ACCESS_DENIED':
    case 'DISABLED':
    case 'ROW_UNADDRESSABLE':
    case 'INVALID_VALUE':
      return new WriteRefusedError(
        {
          outcome: 'refused',
          code: refusal.code,
          origin: refusal.origin ?? 'user',
          fieldId: refusal.fieldId ?? '',
          ...(refusal.rowKey === undefined ? {} : { rowKey: refusal.rowKey }),
        },
        cause === undefined ? undefined : { cause },
      );
    default:
      return new AxiomError(
        'ENGINE_ERROR',
        `the session refused this write with ${refusal.code}`,
        refusal.path ?? refusal.fieldId ?? '',
      );
  }
}

/**
 * The stable callbacks one binding is handed.
 *
 * The identity is owned here rather than derived during a render, so a control may pass
 * `setValue` to a memoised child or an effect dependency and never see it change.
 */
export class FieldWriters {
  private readonly writers = new Map<string, BindingWriters>();

  /** The same object on every call for one binding key. */
  for(key: string, build: () => BindingWriters): BindingWriters {
    const cached = this.writers.get(key);
    if (cached !== undefined) return cached;
    const writers = build();
    this.writers.set(key, writers);
    return writers;
  }

  /**
   * Drops one binding's callbacks. A removed row's writers close over its reference; the next
   * control bound at that key builds its own.
   */
  retire(key: string): void {
    this.writers.delete(key);
  }

  /** How many bindings currently hold callbacks, so a churned list can be counted. */
  retained(): number {
    return this.writers.size;
  }

  /** Drops every callback; a reset starts a session whose bindings have written nothing. */
  clear(): void {
    this.writers.clear();
  }
}
