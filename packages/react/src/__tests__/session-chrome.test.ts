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
 * The chrome channel caches the pass one `(form, presentation, env)` tuple evaluated, and a reset
 * drops exactly what that session derived.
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

  it('re-derives the slices of a recompiled mount, keeping identity while words match and replacing them when words change', () => {
    const chrome = openChrome();
    const first = open(compiledPresentation(ADVANCED_SCHEMA));
    // A recompiled mount with identical words states another presentation over the same record.
    const recompiled: ChromeSession = {
      ...first,
      presentation: compiledPresentation(ADVANCED_SCHEMA),
    };

    const firstSlice = chrome.layoutSection(first, 'sec_main');
    const views = chrome.layoutViews(first);
    const byId = chrome.fieldsById(first.engine.getFormState());

    // Identical chrome words reuse the rendered slice identity, layout array, and field index.
    expect(chrome.layoutSection(recompiled, 'sec_main')).toBe(firstSlice);
    expect(chrome.layoutViews(recompiled)).toBe(views);
    expect(chrome.fieldsById(recompiled.engine.getFormState())).toBe(byId);

    // Recompiling with changed presentation words produces a fresh slice with the updated text.
    const renamedSchema = {
      ...ADVANCED_SCHEMA,
      messages: {
        ...ADVANCED_SCHEMA.messages,
        'title.main': {
          en: {
            source: 'Primary',
            nodes: [{ kind: 'content' as const, value: 'Primary' }],
            locale: 'en',
          },
        },
      },
    };
    const renamed: ChromeSession = {
      ...first,
      presentation: compiledPresentation(renamedSchema),
    };
    const renamedSlice = chrome.layoutSection(renamed, 'sec_main');
    expect(renamedSlice).not.toBe(firstSlice);
    expect(renamedSlice.text).toBe('Primary');
  });

  it('re-evaluates layout views when the environment changes on an unchanged form', () => {
    const envSchema = {
      ...ADVANCED_SCHEMA,
      layout: [
        {
          kind: 'section' as const,
          sectionId: 'sec_env',
          titleKey: 'title.main',
          columns: 1,
          visibleWhen: {
            kind: 'call' as const,
            op: 'has_cap' as const,
            args: [{ kind: 'literal' as const, domain: 'string' as const, value: 'show_sec' }],
          },
          children: [{ kind: 'field' as const, fieldId: 'f_line', colSpan: 1 }],
        },
      ],
    };
    const chrome = createSessionChrome({
      source: sessionSourceOf({ compiled: envSchema }),
      facts: fieldFacts(envSchema.fields),
    });
    const engine = createEngine(envSchema, {
      input: { values: ADVANCED_VALUES, access: ADVANCED_ACCESS },
    });
    const presentation = compiledPresentation(envSchema);
    const withoutCap: ChromeSession = {
      engine,
      inputs: resolveSessionInputs({ access: ADVANCED_ACCESS, env: { capabilities: [] } }),
      display: DISPLAY,
      presentation,
    };
    const withCap: ChromeSession = {
      ...withoutCap,
      inputs: resolveSessionInputs({
        access: ADVANCED_ACCESS,
        env: { capabilities: ['show_sec'] },
      }),
    };

    expect(chrome.layoutSection(withoutCap, 'sec_env').visible).toBe(false);
    expect(chrome.layoutSection(withCap, 'sec_env').visible).toBe(true);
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
