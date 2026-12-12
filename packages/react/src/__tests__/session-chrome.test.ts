import { createEngine } from '@azx-pbc/axiom-runtime';
import { describe, expect, it, vi } from 'vitest';
import { createSessionChrome } from '../store/chrome.js';
import type { ChromeSession, SessionChrome } from '../store/chrome.js';
import type { DisplayOptions } from '../store/derive.js';
import { fieldFacts } from '../store/fields.js';
import { resolveSessionInputs } from '../store/inputs.js';
import { DEFAULT_POLICY } from '../store/visibility.js';
import { compiledPresentation, sessionSourceOf } from '../session-source.js';
import type { SessionPresentation } from '../session-source.js';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';

/**
 * The chrome channel caches the pass one `(form, presentation)` pair evaluated, and a reset drops
 * exactly what that pair derived.
 *
 * A mounted layout consumer keeps its registration across a reset, and the mount keeps the words
 * it paints with; the layout pass, the slices, the gate views and the declaration index all
 * belong to the session that just ended.
 */

const DISPLAY = {
  reveal: DEFAULT_POLICY,
  maskedDisplay: undefined,
  valueDisplay: undefined,
  onMissingArgument: undefined,
  idPrefix: 'test',
} satisfies DisplayOptions;

/** One session opened over the advanced fixture: its engine, inputs and presentation. */
function open(
  presentation: SessionPresentation = compiledPresentation(ADVANCED_SCHEMA),
): ChromeSession {
  const inputs = resolveSessionInputs({ access: ADVANCED_ACCESS });
  return {
    engine: createEngine(ADVANCED_SCHEMA, {
      input: {
        values: ADVANCED_VALUES,
        access: ADVANCED_ACCESS,
      },
    }),
    inputs,
    display: DISPLAY,
    presentation,
  };
}

/** One chrome channel over the advanced fixture, with its own caches per case. */
function openChrome(): SessionChrome {
  return createSessionChrome({
    source: sessionSourceOf({ compiled: ADVANCED_SCHEMA }),
    facts: fieldFacts(ADVANCED_SCHEMA.fields),
  });
}

describe('session chrome', () => {
  it('keeps the layout pass, its slices, the gates and the declaration index stable while the session holds', () => {
    const session = open();
    const chrome = openChrome();

    const views = chrome.layoutViews(session);
    expect(chrome.layoutViews(session)).toBe(views);

    const section = chrome.layoutSection(session, 'sec_main');
    expect(chrome.layoutSection(session, 'sec_main')).toBe(section);

    const gate = chrome.gateView(session, 'g_line');
    expect(chrome.gateView(session, 'g_line')).toBe(gate);
    // The artifact's primary gate is the unnamed one, and it is cached under that name.
    expect(chrome.gateView(session, undefined)).toBe(gate);

    const byId = chrome.fieldsById(session.engine.getFormState());
    expect(chrome.fieldsById(session.engine.getFormState())).toBe(byId);
    expect(byId.get('f_line')?.fieldId).toBe('f_line');
  });

  it('re-derives every view a reset invalidates while the subscriptions and the mount presentation hold', () => {
    const session = open();
    const chrome = openChrome();
    let notified = 0;
    chrome.subscribeLayout(() => {
      notified += 1;
    });
    const presentation = chrome.presentationOf({ compiled: ADVANCED_SCHEMA });

    const views = chrome.layoutViews(session);
    const section = chrome.layoutSection(session, 'sec_main');
    const gate = chrome.gateView(session, 'g_line');
    const byId = chrome.fieldsById(session.engine.getFormState());

    chrome.clearDerived();

    expect(chrome.layoutViews(session)).not.toBe(views);
    expect(chrome.layoutViews(session)).toEqual(views);
    expect(chrome.layoutSection(session, 'sec_main')).not.toBe(section);
    expect(chrome.layoutSection(session, 'sec_main')).toEqual(section);
    expect(chrome.gateView(session, 'g_line')).not.toBe(gate);
    expect(chrome.gateView(session, 'g_line')).toEqual(gate);
    expect(chrome.fieldsById(session.engine.getFormState())).not.toBe(byId);
    // A mounted layout consumer keeps its registration across the reset.
    chrome.publishLayout();
    expect(notified).toBe(1);
    // The mount keeps the words it paints with, so the first render after the reset adopts none.
    expect(chrome.presentationOf({ compiled: ADVANCED_SCHEMA })).toBe(presentation);
  });

  it('re-derives the slices of a recompiled mount without replacing the chrome pass a consumer rendered', () => {
    const chrome = openChrome();
    const first = open(compiledPresentation(ADVANCED_SCHEMA));
    // A recompiled mount states another presentation over the same record and engine.
    const recompiled: ChromeSession = {
      ...first,
      presentation: compiledPresentation(ADVANCED_SCHEMA),
    };

    const firstSlice = chrome.layoutSection(first, 'sec_main');
    const views = chrome.layoutViews(first);
    const byId = chrome.fieldsById(first.engine.getFormState());

    // The slice group is the presentation's, so a recompiled mount derives its own slices even
    // where every word they state reads the same.
    expect(chrome.layoutSection(recompiled, 'sec_main')).not.toBe(firstSlice);
    expect(chrome.layoutSection(recompiled, 'sec_main')).toEqual(firstSlice);
    // The chrome pass keeps the array a layout consumer already rendered while every node holds.
    expect(chrome.layoutViews(recompiled)).toBe(views);
    // The declaration index is keyed by the form, which a locale switch does not replace.
    expect(chrome.fieldsById(recompiled.engine.getFormState())).toBe(byId);
  });

  it('releases a layout listener idempotently', () => {
    const chrome = openChrome();
    const listener = vi.fn();
    const release = chrome.subscribeLayout(listener);

    release();
    release();
    chrome.publishLayout();

    expect(listener).not.toHaveBeenCalled();
  });

  it('publishes to the subscriptions present when notification starts', () => {
    const chrome = openChrome();
    const added = vi.fn();
    const removed = vi.fn();
    let releaseRemoved: (() => void) | undefined;
    const first = vi.fn(() => {
      releaseRemoved?.();
      chrome.subscribeLayout(added);
    });
    chrome.subscribeLayout(first);
    releaseRemoved = chrome.subscribeLayout(removed);

    chrome.publishLayout();
    expect(first).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledTimes(1);
    expect(added).not.toHaveBeenCalled();

    chrome.publishLayout();
    expect(first).toHaveBeenCalledTimes(2);
    expect(removed).toHaveBeenCalledTimes(1);
    expect(added).toHaveBeenCalledTimes(1);
  });
});
