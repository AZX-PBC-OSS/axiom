import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  createAuthoringStore,
  createEmptySchema,
  readDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type { AuthoringField } from '@azx-pbc/axiom-builder';
import { builderScriptArbitrary } from './builder-generators.js';
import { propertyOptions } from '../support/property.js';

/**
 * The authoring document survives its stored form byte for byte.
 *
 * The builder's constructors are the producer: each generated script is a sequence of commands the
 * store dispatches, never a JSON document a test mutated. Serialising that document, reading it
 * back through the one door a stored draft comes through, and serialising again must reproduce the
 * same bytes — a load that reordered a member or dropped one would change a stored draft's identity
 * on a round trip that changed nothing the author did.
 */

describe('the authoring document round-trips through its stored text', () => {
  it('reads back to the bytes it was serialised from', () => {
    fc.assert(
      fc.property(builderScriptArbitrary, (commands) => {
        const store = createAuthoringStore(
          createEmptySchema({ schemaId: 'property_roundtrip', defaultLocale: 'en' }),
        );
        for (const command of commands) {
          const outcome = store.dispatch(command);
          if (!outcome.ok) {
            throw new Error(
              `the generated ${command.kind} command was refused at ${outcome.refusal.path}: ${outcome.refusal.detail}`,
            );
          }
        }
        const document = store.getState().document;
        const text = serializeDocument(document);
        const read = readDocument(JSON.parse(text) as unknown);
        if (!read.ok) {
          throw new Error(
            `the document the store produced was refused at ${read.refusal.path}: ${read.refusal.detail}`,
          );
        }
        expect(read.document).toEqual(document);
        expect(serializeDocument(read.document)).toBe(text);
        // Reading the bytes the reader wrote is a fixpoint, not a second normalisation.
        expect(readDocument(JSON.parse(serializeDocument(read.document)) as unknown)).toMatchObject(
          {
            ok: true,
          },
        );
      }),
      propertyOptions(40),
    );
  }, 120_000);

  it('states one serialisation for two documents that differ only in member order', () => {
    // The prose above is a claim about canonical text, so this control moves one member and
    // demands the bytes stay put rather than merely the parsed value.
    const store = createAuthoringStore(
      createEmptySchema({ schemaId: 'property_roundtrip_order', defaultLocale: 'en' }),
    );
    const outcome = store.dispatch({
      kind: 'addField',
      field: { fieldId: 'f_text', label: 'Text', primitive: 'string', control: 'text' },
    });
    expect(outcome.ok).toBe(true);
    const document = store.getState().document;
    const field = document.fields[0];
    if (field === undefined) throw new Error('the store produced no field');
    const reorderedField: AuthoringField = {
      // A different insertion order for the same declaration.
      ...(field.control === undefined ? {} : { control: field.control }),
      primitive: field.primitive,
      ...(field.labelKey === undefined ? {} : { labelKey: field.labelKey }),
      fieldId: field.fieldId,
    };
    const reordered = {
      ...document,
      fields: [reorderedField],
    };
    expect(serializeDocument(reordered)).toBe(serializeDocument(document));
  });
});
