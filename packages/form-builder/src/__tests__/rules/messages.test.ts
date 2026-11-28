import { describe, expect, it } from 'vitest';
import { renameMessageKey as renameMessageKeyFromDoor } from '@azx-pbc/axiom-form-builder';
import {
  copyMessageFromDefault,
  messageComplete,
  messageRows,
  missingMessageLocales,
  renameMessageKey,
  setMessageText,
  translateMessage,
} from '../../rules/messages.js';
import type { MessageCatalogue } from '../../rules/messages.js';

const CATALOGUE: MessageCatalogue = {
  locales: ['en', 'fr', 'de'],
  defaultLocale: 'en',
  messages: {
    'rule.amount': { en: 'The amount must be positive.', fr: 'Le montant doit être positif.' },
  },
};

describe('message translation helpers', () => {
  it('flags every missing locale', () => {
    expect(missingMessageLocales(CATALOGUE, 'rule.amount')).toEqual(['de']);
    expect(messageComplete(CATALOGUE, 'rule.amount')).toBe(false);
    expect(missingMessageLocales(CATALOGUE, 'rule.unknown')).toEqual(['en', 'fr', 'de']);
  });

  it('resolves text to the locale, then the language prefix, then the document default', () => {
    expect(translateMessage(CATALOGUE, 'rule.amount', 'fr')).toEqual({
      text: 'Le montant doit être positif.',
      source: 'locale',
      locale: 'fr',
    });
    expect(translateMessage(CATALOGUE, 'rule.amount', 'fr-CA')).toEqual({
      text: 'Le montant doit être positif.',
      source: 'locale',
      locale: 'fr',
    });
    expect(translateMessage(CATALOGUE, 'rule.amount', 'de')).toEqual({
      text: 'The amount must be positive.',
      source: 'default',
      locale: 'en',
    });
    expect(translateMessage(CATALOGUE, 'rule.unknown', 'fr')).toEqual({
      text: undefined,
      source: 'missing',
      locale: 'fr',
    });
  });

  it('copies the default into missing locales only', () => {
    const next = copyMessageFromDefault(CATALOGUE, 'rule.amount');
    expect(next.messages['rule.amount']).toEqual({
      en: 'The amount must be positive.',
      fr: 'Le montant doit être positif.',
      de: 'The amount must be positive.',
    });
    expect(messageComplete(next, 'rule.amount')).toBe(true);
    expect(messageRows(next, 'rule.amount').map((row) => row.missing)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('sets one locale without touching the others', () => {
    const next = setMessageText(CATALOGUE, 'rule.amount', 'de', 'Der Betrag muss positiv sein.');
    expect(next.messages['rule.amount']?.['fr']).toBe('Le montant doit être positif.');
    expect(next.messages['rule.amount']?.['de']).toBe('Der Betrag muss positiv sein.');
    expect(CATALOGUE.messages['rule.amount']?.['de']).toBeUndefined();
  });

  it('renames a key and refuses an empty or colliding name', () => {
    const renamed = renameMessageKey(CATALOGUE, 'rule.amount', 'rule.total');
    expect(renamed.ok).toBe(true);
    if (renamed.ok) {
      expect(renamed.catalogue.messages['rule.total']).toEqual(CATALOGUE.messages['rule.amount']);
      expect(renamed.catalogue.messages['rule.amount']).toBeUndefined();
    }
    expect(renameMessageKey(CATALOGUE, 'rule.amount', '  ')).toEqual({
      ok: false,
      reason: 'empty',
    });
    const colliding: MessageCatalogue = {
      ...CATALOGUE,
      messages: { ...CATALOGUE.messages, 'rule.total': { en: 'x' } },
    };
    expect(renameMessageKey(colliding, 'rule.amount', 'rule.total')).toEqual({
      ok: false,
      reason: 'collision',
    });
  });

  it('exposes the collision refusal on the package door', () => {
    // A host renames keys through the door, so the one function that states the collision rule
    // must reach it. Before the door carried it, every adopter had to re-implement the guard.
    const colliding: MessageCatalogue = {
      ...CATALOGUE,
      messages: { ...CATALOGUE.messages, 'rule.total': { en: 'x' } },
    };
    expect(renameMessageKeyFromDoor(colliding, 'rule.amount', 'rule.total')).toEqual({
      ok: false,
      reason: 'collision',
    });
    expect(renameMessageKeyFromDoor(CATALOGUE, 'rule.amount', 'rule.total')).toEqual({
      ok: true,
      catalogue: {
        ...CATALOGUE,
        messages: {
          'rule.total': { en: 'The amount must be positive.', fr: 'Le montant doit être positif.' },
        },
      },
    });
  });
});
