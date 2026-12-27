import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  createCancellationPort,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import type {
  CancellationPort,
  CancellationSignal,
  OptionDomain,
  OptionDomainEntry,
  OptionItem,
  OptionPage,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormStore } from '../form-store.js';
import { asyncOptionListOf, OptionPages } from '../store/option-pages.js';
import type { OptionRequest } from '../store/option-pages.js';
import { ADVANCED_ACCESS, ADVANCED_SCHEMA, ADVANCED_VALUES } from './advanced-fixture.js';

/**
 * The page machine and the basis it is keyed by: bounded pages, one request at a time, and a
 * load started by a change to any declared member of the basis.
 */

/** One resolved page from a fake source that records every request it received. */
function countingLoader(
  total: number,
  itemsOf: (request: OptionRequest) => readonly OptionItem[] = () => [],
): {
  readonly requests: OptionRequest[];
  readonly load: (request: OptionRequest) => Promise<OptionPage>;
} {
  const requests: OptionRequest[] = [];
  return {
    requests,
    load: (request) => {
      requests.push(request);
      const from = request.cursor === null ? 0 : Number(request.cursor);
      const to = Math.min(from + request.pageSize, total);
      const items = Array.from({ length: to - from }, (_, index) => ({
        value: `option-${String(from + index)}`,
        labelKey: 'option.a',
      }));
      return Promise.resolve({
        items: [...items, ...itemsOf(request)],
        nextCursor: to >= total ? null : String(to),
      });
    },
  };
}

/** Drains the promise chain a load runs through: start, call, settle. */
async function settle(): Promise<void> {
  for (let hop = 0; hop < 8; hop += 1) await Promise.resolve();
}

describe('pagination over a 30k-row source', () => {
  it('requests bounded pages, reports has-more through the last one, and stops', async () => {
    const source = countingLoader(30_000);
    const pages = new OptionPages({ s_choice: source.load }, createCancellationPort);
    pages.ensure(
      'f_choice',
      {
        fieldId: 'f_choice',
        sourceId: 's_choice',
        dependsOn: {},
        context: {},
        readable: true,
        signature: 'basis-1',
      },
      50,
    );
    await settle();

    expect(source.requests).toHaveLength(1);
    expect(source.requests[0]?.cursor).toBeNull();
    expect(pages.stateOf('f_choice').items).toHaveLength(50);
    expect(pages.stateOf('f_choice').hasMore).toBe(true);
    expect(pages.stateOf('f_choice').cursor).toBe('50');

    pages.controls('f_choice').loadMore();
    await settle();
    expect(source.requests[1]?.cursor).toBe('50');
    let loaded = 2;
    expect(pages.stateOf('f_choice').hasMore).toBe(true);
    expect(Object.isFrozen(pages.stateOf('f_choice').items)).toBe(true);

    while (pages.stateOf('f_choice').hasMore && loaded < 700) {
      pages.controls('f_choice').loadMore();
      await settle();
      loaded += 1;
    }

    // 30 000 rows at 50 a page is 600 pages, and has-more stayed true through the 599th.
    expect(loaded).toBe(600);
    expect(source.requests).toHaveLength(600);
    expect(pages.stateOf('f_choice').items).toHaveLength(30_000);
    expect(pages.stateOf('f_choice').hasMore).toBe(false);
    expect(pages.stateOf('f_choice').cursor).toBeNull();

    // A load-more past the end asks the host for nothing.
    pages.controls('f_choice').loadMore();
    await settle();
    expect(source.requests).toHaveLength(600);
  });
});

describe('search timer configuration', () => {
  it('refuses to retain a query without a timer while its basis is unreadable', async () => {
    const source = countingLoader(0);
    const pages = new OptionPages({ s_choice: source.load }, createCancellationPort);
    const basis = (signature: string, readable: boolean): Parameters<OptionPages['ensure']>[1] => ({
      fieldId: 'f_choice',
      sourceId: 's_choice',
      dependsOn: {},
      context: {},
      readable,
      signature,
    });
    pages.ensure('f_choice', basis('withheld', false), 50);

    expect(() => pages.controls('f_choice').search('bo')).toThrow(/defer/u);

    // No invisible query may survive to fire without a debounce when access returns.
    pages.ensure('f_choice', basis('readable', true), 50);
    await settle();
    expect(source.requests.map((request) => request.query)).toEqual(['']);
  });
});

describe('option source configuration', () => {
  it('reads the loader registry at construction rather than retaining caller mutations', async () => {
    const requests: string[] = [];
    const registry: Record<string, (request: OptionRequest) => Promise<OptionPage>> = {
      s_choice: () => {
        requests.push('original');
        return Promise.resolve({ items: [], nextCursor: null });
      },
    };
    const pages = new OptionPages(registry, createCancellationPort);
    registry['s_choice'] = () => {
      requests.push('replacement');
      return Promise.resolve({ items: [], nextCursor: null });
    };

    pages.ensure(
      'f_choice',
      {
        fieldId: 'f_choice',
        sourceId: 's_choice',
        dependsOn: {},
        context: {},
        readable: true,
        signature: 'basis',
      },
      50,
    );
    await settle();

    expect(requests).toEqual(['original']);
  });
});

describe('option list snapshots', () => {
  it('does not reuse another session’s controls for an equal empty snapshot', () => {
    const left = new OptionPages({}, createCancellationPort);
    const right = new OptionPages({}, createCancellationPort);
    const leftControls = left.controls('f_choice');
    const rightControls = right.controls('f_choice');
    const leftList = asyncOptionListOf(left.stateOf('f_choice'), leftControls, 'same-basis', true);
    const rightList = asyncOptionListOf(
      right.stateOf('f_choice'),
      rightControls,
      'same-basis',
      true,
    );

    expect(rightList.loadMore).toBe(rightControls.loadMore);
    expect(rightList.reload).toBe(rightControls.reload);
    expect(rightList.loadMore).not.toBe(leftList.loadMore);
    expect(asyncOptionListOf(left.stateOf('f_choice'), leftControls, 'same-basis', true)).toBe(
      leftList,
    );
    expect(asyncOptionListOf(right.stateOf('f_choice'), rightControls, 'same-basis', true)).toBe(
      rightList,
    );
    const unreadable = asyncOptionListOf(
      left.stateOf('f_choice'),
      leftControls,
      'same-basis',
      false,
    );
    expect(unreadable).not.toBe(leftList);
    expect(unreadable.readable).toBe(false);
    expect(leftList.readable).toBe(true);
    expect(Object.isFrozen(leftList.dependsOn)).toBe(true);
    expect(unreadable.dependsOn).toBe(leftList.dependsOn);
  });

  it('rejects non-positive or non-safe-integer page sizes in OptionPages.ensure', () => {
    const pages = new OptionPages({}, createCancellationPort);
    const basis = {
      fieldId: 'f_choice',
      sourceId: 's_choice',
      dependsOn: {},
      context: {},
      readable: true,
      signature: 'sig',
    };
    for (const invalid of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(() => pages.ensure('f_choice', basis, invalid)).toThrow(RangeError);
    }
  });
});

describe('staleness', () => {
  it('discards a resolve that arrives after a newer request began', async () => {
    const resolvers: ((page: OptionPage) => void)[] = [];
    const pages = new OptionPages(
      {
        s_choice: () =>
          new Promise<OptionPage>((resolve) => {
            resolvers.push(resolve);
          }),
      },
      createCancellationPort,
    );
    const basis = (signature: string): Parameters<OptionPages['ensure']>[1] => ({
      fieldId: 'f_choice',
      sourceId: 's_choice',
      dependsOn: {},
      context: {},
      readable: true,
      signature,
    });
    pages.ensure('f_choice', basis('one'), 50);
    // Let the first host call start before superseding it; an already-aborted call that was
    // never started has no stale response to discard.
    await settle();
    expect(resolvers).toHaveLength(1);
    pages.ensure('f_choice', basis('two'), 50);
    await settle();
    expect(resolvers).toHaveLength(2);

    resolvers[1]?.({ items: [{ value: 'new', labelKey: 'option.a' }], nextCursor: null });
    await settle();
    resolvers[0]?.({ items: [{ value: 'stale', labelKey: 'option.b' }], nextCursor: null });
    await settle();

    expect(pages.stateOf('f_choice').items.map((item) => item.value)).toEqual(['new']);
  });

  it('discards a rejection that arrives after a newer request began', async () => {
    const rejecters: ((error: Error) => void)[] = [];
    const resolvers: ((page: OptionPage) => void)[] = [];
    const pages = new OptionPages(
      {
        s_choice: () =>
          new Promise<OptionPage>((resolve, reject) => {
            resolvers.push(resolve);
            rejecters.push(reject);
          }),
      },
      createCancellationPort,
    );
    const basis = (signature: string): Parameters<OptionPages['ensure']>[1] => ({
      fieldId: 'f_choice',
      sourceId: 's_choice',
      dependsOn: {},
      context: {},
      readable: true,
      signature,
    });
    pages.ensure('f_choice', basis('one'), 50);
    await settle();
    pages.ensure('f_choice', basis('two'), 50);
    await settle();

    rejecters[0]?.(new Error('stale failure'));
    await settle();
    expect(pages.stateOf('f_choice').error).toBeUndefined();
    expect(pages.stateOf('f_choice').loading).toBe(true);

    resolvers[1]?.({ items: [{ value: 'new', labelKey: 'option.a' }], nextCursor: null });
    await settle();
    expect(pages.stateOf('f_choice').items.map((item) => item.value)).toEqual(['new']);
  });

  it.each(['resolve', 'reject'] as const)(
    'commits nothing after the last consumer released the list and the request settles by %s',
    async (arm) => {
      const failures: unknown[] = [];
      const settleLate: (() => void)[] = [];
      const pages = new OptionPages(
        {
          s_choice: () =>
            new Promise<OptionPage>((resolve, reject) => {
              settleLate.push(
                arm === 'resolve'
                  ? () =>
                      resolve({
                        items: [{ value: 'late', labelKey: 'option.a' }],
                        nextCursor: null,
                      })
                  : () => reject(new Error('late failure')),
              );
            }),
        },
        createCancellationPort,
      );
      pages.subscribe(() => {
        failures.push('notified');
      });
      const release = pages.retain('f_choice', 'f_choice', undefined);
      pages.ensure(
        'f_choice',
        {
          fieldId: 'f_choice',
          sourceId: 's_choice',
          dependsOn: {},
          context: {},
          readable: true,
          signature: 'one',
        },
        50,
      );
      await settle();
      expect(settleLate).toHaveLength(1);
      release();
      const afterRelease = failures.length;

      settleLate[0]?.();
      await settle();

      expect(pages.stateOf('f_choice').items).toEqual([]);
      expect(pages.stateOf('f_choice').error).toBeUndefined();
      expect(failures.length).toBe(afterRelease);
    },
  );
});

describe('domain completeness', () => {
  function isOptionDomain(entry: OptionDomainEntry | undefined): entry is OptionDomain {
    return entry !== undefined && !Array.isArray(entry);
  }

  function domainOf(pages: OptionPages): OptionDomain {
    const entry = pages.domains().get('f_choice');
    if (!isOptionDomain(entry)) {
      throw new Error('expected the page machine to publish an OptionDomain');
    }
    return entry;
  }

  const basis = (signature: string): Parameters<OptionPages['ensure']>[1] => ({
    fieldId: 'f_choice',
    sourceId: 's_choice',
    dependsOn: {},
    context: {},
    readable: true,
    signature,
  });

  function itemOf(value: string): OptionItem {
    return { value, labelKey: 'option.a' };
  }

  it('tracks completeness from unanswered through nonterminal, empty final page, and reload', async () => {
    const resolvers: ((page: OptionPage) => void)[] = [];
    const pages = new OptionPages(
      {
        s_choice: () =>
          new Promise<OptionPage>((resolve) => {
            resolvers.push(resolve);
          }),
      },
      createCancellationPort,
    );

    expect(pages.stateOf('f_choice').domainComplete).toBe(false);
    expect(pages.domains().has('f_choice')).toBe(false);

    pages.ensure('f_choice', basis('one'), 50);
    expect(pages.stateOf('f_choice').loading).toBe(true);
    expect(pages.stateOf('f_choice').domainComplete).toBe(false);
    await settle();
    expect(resolvers).toHaveLength(1);

    resolvers[0]?.({ items: [itemOf('option-a')], nextCursor: 'next' });
    await settle();
    const incomplete = pages.stateOf('f_choice');
    expect(incomplete.domainComplete).toBe(false);
    expect(incomplete.hasMore).toBe(true);
    const incompleteDomain = domainOf(pages);
    expect(incompleteDomain).toEqual({
      items: [itemOf('option-a')],
      complete: false,
    });
    expect(Object.isFrozen(incompleteDomain)).toBe(true);
    expect(incompleteDomain.items).toBe(incomplete.offered);

    pages.controls('f_choice').loadMore();
    await settle();
    expect(resolvers).toHaveLength(2);
    resolvers[1]?.({ items: [], nextCursor: null });
    await settle();
    const complete = pages.stateOf('f_choice');
    expect(complete.domainComplete).toBe(true);
    expect(complete.hasMore).toBe(false);
    const completeDomain = domainOf(pages);
    expect(completeDomain).toEqual({
      items: [itemOf('option-a')],
      complete: true,
    });
    expect(Object.isFrozen(completeDomain)).toBe(true);
    expect(completeDomain).not.toBe(incompleteDomain);

    pages.controls('f_choice').reload();
    await settle();
    expect(resolvers).toHaveLength(3);
    expect(pages.stateOf('f_choice').domainComplete).toBe(false);
    expect(pages.domains().has('f_choice')).toBe(false);
    resolvers[2]?.({ items: [itemOf('option-a')], nextCursor: null });
    await settle();
    expect(pages.stateOf('f_choice').domainComplete).toBe(true);
    expect(domainOf(pages).complete).toBe(true);
  });

  it.each([
    ['an omitted terminal page', { items: [], nextCursor: null }, true, false],
    [
      'an empty terminal page the host marks incomplete',
      { items: [], nextCursor: null, domainComplete: false },
      false,
      false,
    ],
    ['an empty nonterminal page', { items: [], nextCursor: 'next' }, false, true],
    [
      'a populated terminal page the host marks complete',
      { items: [itemOf('option-a')], nextCursor: null, domainComplete: true },
      true,
      false,
    ],
  ] as const)(
    'records completeness and an answered empty domain for %s',
    async (_name, page, complete, hasMore) => {
      const pages = new OptionPages(
        { s_choice: () => Promise.resolve(page as OptionPage) },
        createCancellationPort,
      );
      pages.ensure('f_choice', basis('one'), 50);
      await settle();
      const state = pages.stateOf('f_choice');
      expect(state.domainComplete).toBe(complete);
      expect(state.hasMore).toBe(hasMore);
      expect(state.resolved).toBe(true);
      const domain = domainOf(pages);
      expect(domain.complete).toBe(complete);
      expect(domain.items).toBe(state.offered);
      expect(Object.isFrozen(domain)).toBe(true);
      expect(domain.items).toHaveLength(page.items.length);
    },
  );

  it.each(['reject', 'refuse'] as const)(
    'keeps completeness false and the prior domain entry when a later page %s',
    async (arm) => {
      let calls = 0;
      const pages = new OptionPages(
        {
          s_choice: () => {
            calls += 1;
            if (calls === 1) {
              return Promise.resolve({
                items: [itemOf('option-a')],
                nextCursor: 'next',
              });
            }
            return arm === 'reject'
              ? Promise.reject(new Error('source unavailable'))
              : Promise.resolve({
                  items: [],
                  nextCursor: null,
                  domainComplete: 'yes',
                } as unknown as OptionPage);
          },
        },
        createCancellationPort,
      );
      pages.ensure('f_choice', basis('one'), 50);
      await settle();
      const beforeDomain = pages.domains().get('f_choice');
      expect(pages.stateOf('f_choice').domainComplete).toBe(false);

      pages.controls('f_choice').loadMore();
      await settle();
      const state = pages.stateOf('f_choice');
      expect(state.error).toBeDefined();
      if (arm === 'refuse') {
        expect(state.error?.message).toBe(
          'an option page states `domainComplete` as a boolean when it states it',
        );
      }
      expect(state.domainComplete).toBe(false);
      expect(state.hasMore).toBe(false);
      expect(pages.domains().get('f_choice')).toBe(beforeDomain);
    },
  );

  it.each([
    [
      'a non-boolean domainComplete',
      { items: [], nextCursor: null, domainComplete: 'yes' },
      'an option page states `domainComplete` as a boolean when it states it',
    ],
    [
      'domainComplete true with a non-null nextCursor',
      { items: [], nextCursor: 'next', domainComplete: true },
      'an option page cannot state `domainComplete: true` with a non-null `nextCursor`',
    ],
  ] as const)('refuses %s while preserving prior completeness', async (_name, badPage, detail) => {
    let calls = 0;
    const pages = new OptionPages(
      {
        s_choice: () => {
          calls += 1;
          return Promise.resolve(
            calls === 1
              ? { items: [itemOf('option-a')], nextCursor: null }
              : (badPage as unknown as OptionPage),
          );
        },
      },
      createCancellationPort,
      (callback) => {
        callback();
        return () => {};
      },
    );
    pages.ensure('f_choice', basis('one'), 50);
    await settle();
    expect(pages.stateOf('f_choice').domainComplete).toBe(true);
    const beforeDomains = pages.domains();
    const beforeDomain = beforeDomains.get('f_choice');

    pages.controls('f_choice').search('bo');
    await settle();

    const state = pages.stateOf('f_choice');
    expect(state.error?.message).toBe(detail);
    expect(state.domainComplete).toBe(true);
    expect(pages.domains()).toBe(beforeDomains);
    expect(pages.domains().get('f_choice')).toBe(beforeDomain);
  });

  it('resets completeness on basis moves, reconcile, and session reset', async () => {
    const source = countingLoader(20);
    const pages = new OptionPages({ s_choice: source.load }, createCancellationPort);
    pages.ensure('f_choice', basis('one'), 10);
    await settle();
    expect(pages.stateOf('f_choice').domainComplete).toBe(false);
    pages.controls('f_choice').loadMore();
    await settle();
    expect(pages.stateOf('f_choice').domainComplete).toBe(true);
    expect(domainOf(pages).complete).toBe(true);

    pages.ensure('f_choice', basis('two'), 10);
    expect(pages.stateOf('f_choice').domainComplete).toBe(false);
    expect(pages.domains().has('f_choice')).toBe(false);
    await settle();
    pages.controls('f_choice').loadMore();
    await settle();
    expect(pages.stateOf('f_choice').domainComplete).toBe(true);

    pages.reconcile(() => false);
    expect(pages.stateOf('f_choice').domainComplete).toBe(false);
    expect(pages.stateOf('f_choice').offered).toEqual([]);
    expect(pages.domains().has('f_choice')).toBe(false);

    pages.ensure('f_choice', basis('three'), 10);
    await settle();
    pages.controls('f_choice').loadMore();
    await settle();
    expect(pages.stateOf('f_choice').domainComplete).toBe(true);
    expect(pages.resetSession()).toBe(true);
    expect(pages.stateOf('f_choice').domainComplete).toBe(false);
    expect(pages.stateOf('f_choice').offered).toEqual([]);
    expect(pages.domains().size).toBe(0);
  });

  it.each(['resolve', 'reject'] as const)(
    'leaves completeness unchanged when a superseded request settles by %s',
    async (arm) => {
      const pending: {
        readonly resolve: (page: OptionPage) => void;
        readonly reject: (cause: Error) => void;
      }[] = [];
      const pages = new OptionPages(
        {
          s_choice: () =>
            new Promise<OptionPage>((resolve, reject) => {
              pending.push({ resolve, reject });
            }),
        },
        createCancellationPort,
      );
      pages.ensure('f_choice', basis('one'), 50);
      await settle();
      pages.ensure('f_choice', basis('two'), 50);
      await settle();
      expect(pending).toHaveLength(2);
      pending[1]?.resolve({ items: [itemOf('option-new')], nextCursor: null });
      await settle();
      const beforeDomains = pages.domains();
      const beforeDomain = beforeDomains.get('f_choice');
      expect(pages.stateOf('f_choice').domainComplete).toBe(true);

      if (arm === 'resolve') {
        pending[0]?.resolve({ items: [itemOf('option-stale')], nextCursor: 'next' });
      } else {
        pending[0]?.reject(new Error('stale failure'));
      }
      await settle();
      expect(pages.stateOf('f_choice').domainComplete).toBe(true);
      expect(pages.stateOf('f_choice').items.map((item) => item.value)).toEqual(['option-new']);
      expect(pages.domains()).toBe(beforeDomains);
      expect(pages.domains().get('f_choice')).toBe(beforeDomain);
    },
  );

  it('projects domainsFor without mutating entries or cached domains', async () => {
    const source = countingLoader(20);
    const pages = new OptionPages({ s_choice: source.load }, createCancellationPort);
    pages.retain('f_choice', 'f_choice', undefined);
    pages.ensure('f_choice', basis('one'), 10);
    await settle();
    const beforeState = pages.stateOf('f_choice');
    const beforeDomains = pages.domains();
    const beforeDomain = beforeDomains.get('f_choice');
    expect(beforeState.domainComplete).toBe(false);
    expect(beforeDomain).toMatchObject({ complete: false });
    expect(Object.isFrozen(beforeDomain)).toBe(true);

    const projected = pages.domainsFor(() => true);
    expect(projected).toBe(beforeDomains);
    expect(pages.stateOf('f_choice')).toBe(beforeState);
    expect(pages.domains().get('f_choice')).toBe(beforeDomain);

    const selected = pages.domainsFor((entry) => entry.key === 'f_choice');
    expect(selected.size).toBe(1);
    expect(selected.get('f_choice')).toBe(beforeDomain);

    const none = pages.domainsFor(() => false);
    expect(none.size).toBe(0);
    expect(pages.stateOf('f_choice')).toBe(beforeState);
    expect(pages.domains()).toBe(beforeDomains);
    expect(pages.domains().get('f_choice')).toBe(beforeDomain);
  });
});

describe('page metadata', () => {
  const basis: Parameters<OptionPages['ensure']>[1] = {
    fieldId: 'f_choice',
    sourceId: 's_choice',
    dependsOn: {},
    context: {},
    readable: true,
    signature: 'basis',
  };

  it('surfaces metadata in an immutable, identity-stable private copy', async () => {
    const hostMeta: Record<string, WireValue> = { eventZone: 'America/New_York', dayCount: 7 };
    const pages = new OptionPages(
      {
        s_choice: () =>
          Promise.resolve({
            items: [{ value: 'a', labelKey: 'option.a' }],
            nextCursor: null,
            meta: hostMeta,
          }),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    expect(pages.stateOf('f_choice').meta).toBeUndefined();
    await settle();

    const snapshot = pages.stateOf('f_choice');
    const meta = snapshot.meta;
    expect(meta).toEqual({ eventZone: 'America/New_York', dayCount: 7 });
    expect(Object.isFrozen(meta)).toBe(true);

    // A later mutation of the host's record cannot change what the store states, and reading
    // unchanged state reuses both the snapshot and the private metadata copy.
    hostMeta['dayCount'] = 99;
    expect(pages.stateOf('f_choice')).toBe(snapshot);
    expect(pages.stateOf('f_choice').meta).toBe(meta);
    expect(pages.stateOf('f_choice').meta).toEqual({ eventZone: 'America/New_York', dayCount: 7 });
  });

  it('accepts a metadata record with no prototype', async () => {
    const hostMeta: Record<string, WireValue> = { eventZone: 'America/New_York' };
    Object.setPrototypeOf(hostMeta, null);
    const pages = new OptionPages(
      {
        s_choice: () =>
          Promise.resolve({
            items: [{ value: 'a', labelKey: 'option.a' }],
            nextCursor: null,
            meta: hostMeta,
          }),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();

    expect(pages.stateOf('f_choice').error).toBeUndefined();
    expect(pages.stateOf('f_choice').meta).toEqual({ eventZone: 'America/New_York' });
  });

  it('deep-copies and freezes nested wire metadata and round-trips canonical JSON', async () => {
    const hostDays = [1, 2];
    const hostNested = { open: true };
    const hostMeta: Record<string, WireValue> = {
      eventZone: 'America/New_York',
      days: hostDays,
      nested: hostNested,
    };
    const pages = new OptionPages(
      {
        s_choice: () =>
          Promise.resolve({
            items: [{ value: 'a', labelKey: 'option.a' }],
            nextCursor: null,
            meta: hostMeta,
          }),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();

    const meta = pages.stateOf('f_choice').meta;
    expect(meta).toEqual({
      eventZone: 'America/New_York',
      days: [1, 2],
      nested: { open: true },
    });
    expect(Object.isFrozen(meta)).toBe(true);
    expect(Object.isFrozen(meta?.['days'])).toBe(true);
    expect(Object.isFrozen(meta?.['nested'])).toBe(true);

    hostDays.push(3);
    hostNested.open = false;
    hostMeta['eventZone'] = 'Europe/Paris';
    expect(pages.stateOf('f_choice').meta).toEqual({
      eventZone: 'America/New_York',
      days: [1, 2],
      nested: { open: true },
    });

    const canonical = canonicalizeRestricted(meta);
    expect(parseRestrictedJson(canonical)).toEqual(meta);
  });

  it('answers a page that omits metadata with none, not an error', async () => {
    const source = countingLoader(5);
    const pages = new OptionPages({ s_choice: source.load }, createCancellationPort);
    pages.ensure('f_choice', basis, 50);
    await settle();

    expect(pages.stateOf('f_choice').meta).toBeUndefined();
    expect(pages.stateOf('f_choice').error).toBeUndefined();
    expect(pages.stateOf('f_choice').items).toHaveLength(5);
  });

  it('keeps the prior metadata while an appended page loads and replaces it when it resolves', async () => {
    const resolvers: ((page: OptionPage) => void)[] = [];
    const pages = new OptionPages(
      {
        s_choice: () =>
          new Promise<OptionPage>((resolve) => {
            resolvers.push(resolve);
          }),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();
    resolvers[0]?.({
      items: [{ value: 'first', labelKey: 'option.a' }],
      nextCursor: 'next',
      meta: { eventZone: 'America/New_York' },
    });
    await settle();
    const committed = pages.stateOf('f_choice');

    pages.controls('f_choice').loadMore();
    await settle();
    expect(resolvers).toHaveLength(2);
    // The appended page has not answered, so the prior response's metadata still stands.
    expect(pages.stateOf('f_choice').meta).toEqual({ eventZone: 'America/New_York' });
    // Loading rebuilt the snapshot, and a consumer that keys an effect on the metadata must not
    // be woken by a rebuild that changed no metadata: the copy survives it by identity.
    expect(pages.stateOf('f_choice')).not.toBe(committed);
    expect(pages.stateOf('f_choice').meta).toBe(committed.meta);

    resolvers[1]?.({
      items: [{ value: 'second', labelKey: 'option.b' }],
      nextCursor: null,
      meta: { eventZone: 'Europe/Paris' },
    });
    await settle();
    expect(pages.stateOf('f_choice').meta).toEqual({ eventZone: 'Europe/Paris' });
  });

  it('keeps prior metadata when an appended page omits it, replaces on non-empty, and clears on empty object', async () => {
    let calls = 0;
    const pages = new OptionPages(
      {
        s_choice: () => {
          calls += 1;
          if (calls === 1) {
            return Promise.resolve({
              items: [{ value: 'option-1', labelKey: 'option.a' }],
              nextCursor: 'p2',
              meta: { eventZone: 'America/New_York' },
            });
          }
          if (calls === 2) {
            // Omitted `meta` keeps the prior page's metadata and its identity.
            return Promise.resolve({
              items: [{ value: 'option-2', labelKey: 'option.a' }],
              nextCursor: 'p3',
            });
          }
          if (calls === 3) {
            // Non-empty `meta` replaces the prior metadata.
            return Promise.resolve({
              items: [{ value: 'option-3', labelKey: 'option.a' }],
              nextCursor: 'p4',
              meta: { eventZone: 'Europe/Paris' },
            });
          }
          // Empty `{}` explicitly clears metadata back to undefined.
          return Promise.resolve({
            items: [{ value: 'option-4', labelKey: 'option.a' }],
            nextCursor: null,
            meta: {},
          });
        },
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();
    const initialMeta = pages.stateOf('f_choice').meta;
    expect(initialMeta).toEqual({ eventZone: 'America/New_York' });

    pages.controls('f_choice').loadMore();
    await settle();
    expect(pages.stateOf('f_choice').meta).toBe(initialMeta);
    expect(pages.stateOf('f_choice').items.map((item) => item.value)).toEqual([
      'option-1',
      'option-2',
    ]);

    pages.controls('f_choice').loadMore();
    await settle();
    expect(pages.stateOf('f_choice').meta).toEqual({ eventZone: 'Europe/Paris' });

    pages.controls('f_choice').loadMore();
    await settle();
    expect(pages.stateOf('f_choice').meta).toBeUndefined();
    expect(pages.stateOf('f_choice').items.map((item) => item.value)).toEqual([
      'option-1',
      'option-2',
      'option-3',
      'option-4',
    ]);
  });

  it.each([
    [
      'the basis moves',
      (pages: OptionPages): void => pages.ensure('f_choice', { ...basis, signature: 'moved' }, 50),
    ],
    [
      'the dependency is withheld',
      (pages: OptionPages): void => pages.ensure('f_choice', { ...basis, readable: false }, 50),
    ],
    [
      'a search resets the query',
      (pages: OptionPages): void => pages.controls('f_choice').search('an'),
    ],
    ['a reload starts', (pages: OptionPages): void => pages.controls('f_choice').reload()],
  ] as const)('clears the metadata at once when %s', async (_name, move) => {
    // The search case needs a host timer; answering at once keeps the test on the machine's
    // own clearing rather than on the debounce wait.
    const pages = new OptionPages(
      {
        s_choice: () =>
          Promise.resolve({
            items: [{ value: 'a', labelKey: 'option.a' }],
            nextCursor: null,
            meta: { eventZone: 'America/New_York' },
          }),
      },
      createCancellationPort,
      (callback) => {
        callback();
        return () => {};
      },
    );
    pages.ensure('f_choice', basis, 50);
    await settle();
    expect(pages.stateOf('f_choice').meta).toEqual({ eventZone: 'America/New_York' });

    move(pages);
    expect(pages.stateOf('f_choice').meta).toBeUndefined();
  });

  it('states no metadata after the last consumer releases and a fresh mount re-asks', async () => {
    const resolvers: ((page: OptionPage) => void)[] = [];
    const pages = new OptionPages(
      {
        s_choice: () =>
          new Promise<OptionPage>((resolve) => {
            resolvers.push(resolve);
          }),
      },
      createCancellationPort,
    );
    const release = pages.retain('f_choice', 'f_choice', undefined);
    pages.ensure('f_choice', basis, 50);
    await settle();
    resolvers[0]?.({
      items: [{ value: 'a', labelKey: 'option.a' }],
      nextCursor: 'next',
      meta: { eventZone: 'America/New_York' },
    });
    await settle();
    expect(pages.stateOf('f_choice').meta).toEqual({ eventZone: 'America/New_York' });
    pages.controls('f_choice').loadMore();
    await settle();
    expect(resolvers).toHaveLength(2);

    release();
    expect(pages.stateOf('f_choice').meta).toBeUndefined();
    pages.retain('f_choice', 'f_choice', undefined);
    pages.ensure('f_choice', basis, 50);
    // The fresh mount's request is in flight: neither the prior committed response nor its
    // outstanding append may stand in for it.
    expect(pages.stateOf('f_choice').meta).toBeUndefined();

    await settle();
    expect(resolvers).toHaveLength(3);
    resolvers[2]?.({
      items: [{ value: 'new', labelKey: 'option.a' }],
      nextCursor: null,
      meta: { eventZone: 'Europe/Paris' },
    });
    await settle();
    resolvers[1]?.({
      items: [{ value: 'stale', labelKey: 'option.b' }],
      nextCursor: null,
      meta: { eventZone: 'America/New_York' },
    });
    await settle();
    expect(pages.stateOf('f_choice').items.map((item) => item.value)).toEqual(['new']);
    expect(pages.stateOf('f_choice').meta).toEqual({ eventZone: 'Europe/Paris' });
  });

  it('cannot revive the metadata from a response a newer request superseded', async () => {
    const resolvers: ((page: OptionPage) => void)[] = [];
    const pages = new OptionPages(
      {
        s_choice: () =>
          new Promise<OptionPage>((resolve) => {
            resolvers.push(resolve);
          }),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();
    pages.ensure('f_choice', { ...basis, signature: 'moved' }, 50);
    await settle();
    expect(resolvers).toHaveLength(2);

    resolvers[1]?.({
      items: [{ value: 'new', labelKey: 'option.a' }],
      nextCursor: null,
      meta: { eventZone: 'Europe/Paris' },
    });
    await settle();
    resolvers[0]?.({
      items: [{ value: 'stale', labelKey: 'option.b' }],
      nextCursor: null,
      meta: { eventZone: 'America/New_York' },
    });
    await settle();

    expect(pages.stateOf('f_choice').items.map((item) => item.value)).toEqual(['new']);
    expect(pages.stateOf('f_choice').meta).toEqual({ eventZone: 'Europe/Paris' });
  });

  it('refuses an appended page with malformed metadata without replacing the committed page', async () => {
    const pages = new OptionPages(
      {
        s_choice: (request) =>
          Promise.resolve(
            request.cursor === null
              ? {
                  items: [{ value: 'first', labelKey: 'option.a' }],
                  nextCursor: 'next',
                  meta: { eventZone: 'America/New_York' },
                }
              : ({
                  items: [{ value: 'second', labelKey: 'option.b' }],
                  nextCursor: null,
                  meta: ['unexpected'],
                } as unknown as OptionPage),
          ),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();
    pages.controls('f_choice').loadMore();
    await settle();

    expect(pages.stateOf('f_choice').error?.message).toBe(
      'an option page states `meta` as a record of wire values when it states it',
    );
    expect(pages.stateOf('f_choice').items.map((item) => item.value)).toEqual(['first']);
    expect(pages.stateOf('f_choice').meta).toEqual({ eventZone: 'America/New_York' });
    expect(pages.stateOf('f_choice').hasMore).toBe(false);
  });

  const NON_WIRE_META: readonly (readonly [string, () => unknown])[] = [
    ['an array', () => ['unexpected']],
    ['a primitive', () => 'unexpected'],
    ['a non-plain object', () => new Map([['eventZone', 'America/New_York']])],
    ['a Date', () => new Date(0)],
    ['a function', () => () => 'unexpected'],
    ['NaN', () => ({ dayCount: Number.NaN })],
    ['negative zero', () => ({ offset: -0 })],
    ['an out-of-range number', () => ({ dayCount: Number.MAX_SAFE_INTEGER + 1 })],
    ['a custom prototype', () => Object.create({ inherited: true })],
    ['a sparse array', () => ({ days: Array(1) })],
    [
      'a cycle',
      () => {
        const cyclic: Record<string, unknown> = {};
        cyclic['self'] = cyclic;
        return cyclic;
      },
    ],
  ];

  it.each(NON_WIRE_META)(
    'refuses a page whose metadata is %s with the wire-record detail',
    async (_shape, buildMeta) => {
      const pages = new OptionPages(
        {
          s_choice: () =>
            Promise.resolve({
              items: [{ value: 'a', labelKey: 'option.a' }],
              nextCursor: null,
              meta: buildMeta(),
            } as unknown as OptionPage),
        },
        createCancellationPort,
      );
      pages.ensure('f_choice', basis, 50);
      await settle();

      expect(pages.stateOf('f_choice').error?.message).toBe(
        'an option page states `meta` as a record of wire values when it states it',
      );
      expect(pages.stateOf('f_choice').items).toEqual([]);
      expect(pages.stateOf('f_choice').resolved).toBe(false);
      expect(pages.stateOf('f_choice').meta).toBeUndefined();
      expect(pages.stateOf('f_choice').loading).toBe(false);
    },
  );

  it('refuses an own accessor in metadata without invoking its getter', async () => {
    let invoked = false;
    const badMeta: Record<string, unknown> = {};
    Object.defineProperty(badMeta, 'eventZone', {
      enumerable: true,
      get: () => {
        invoked = true;
        return 'America/New_York';
      },
    });
    const pages = new OptionPages(
      {
        s_choice: () =>
          Promise.resolve({
            items: [{ value: 'a', labelKey: 'option.a' }],
            nextCursor: null,
            meta: badMeta,
          } as unknown as OptionPage),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();

    expect(invoked).toBe(false);
    expect(pages.stateOf('f_choice').error?.message).toBe(
      'an option page states `meta` as a record of wire values when it states it',
    );
    expect(pages.stateOf('f_choice').items).toEqual([]);
    expect(pages.stateOf('f_choice').meta).toBeUndefined();
  });
});

describe('page size boundary', () => {
  const basis: Parameters<OptionPages['ensure']>[1] = {
    fieldId: 'f_choice',
    sourceId: 's_choice',
    dependsOn: {},
    context: {},
    readable: true,
    signature: 'page-size-basis',
  };

  function items(count: number): readonly OptionItem[] {
    return Array.from({ length: count }, (_, index) => ({
      value: `option-${String(index)}`,
      labelKey: 'option.a',
    }));
  }

  it('accepts a page carrying exactly the requested page size', async () => {
    const pages = new OptionPages(
      {
        s_choice: () => Promise.resolve({ items: items(2), nextCursor: null }),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 2);
    await settle();

    expect(pages.stateOf('f_choice').error).toBeUndefined();
    expect(pages.stateOf('f_choice').items.map((item) => item.value)).toEqual([
      'option-0',
      'option-1',
    ]);
    expect(pages.stateOf('f_choice').resolved).toBe(true);
  });

  it('refuses a page carrying one more item than the requested page size and commits nothing', async () => {
    const pages = new OptionPages(
      {
        s_choice: () =>
          Promise.resolve({ items: items(3), nextCursor: 'next', meta: { zone: 'UTC' } }),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 2);
    await settle();

    const state = pages.stateOf('f_choice');
    expect(state.error?.message).toBe(
      'an option page carries more items than the requested page size of 2',
    );
    expect(state.error?.message).toContain('2');
    expect(state.items).toEqual([]);
    expect(state.offered).toEqual([]);
    expect(state.resolved).toBe(false);
    expect(state.hasMore).toBe(false);
    expect(state.cursor).toBeNull();
    expect(state.meta).toBeUndefined();
    expect(state.loading).toBe(false);
    expect(pages.domains().has('f_choice')).toBe(false);
  });

  it('reports the page size refusal before validating a malformed item in an oversized page', async () => {
    const malformed = { labelKey: 'option.a' } as unknown as OptionItem;
    const pages = new OptionPages(
      {
        s_choice: () =>
          Promise.resolve({
            items: [...items(2), malformed],
            nextCursor: 'next',
            meta: { zone: 'UTC' },
          }),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 2);
    await settle();

    const state = pages.stateOf('f_choice');
    expect(state.error?.message).toBe(
      'an option page carries more items than the requested page size of 2',
    );
    expect(state.items).toEqual([]);
    expect(state.offered).toEqual([]);
    expect(state.loading).toBe(false);
    expect(state.resolved).toBe(false);
    expect(state.meta).toBeUndefined();
  });

  it('reloads from the first page when the requested page size changes', async () => {
    const requests: OptionRequest[] = [];
    const pages = new OptionPages(
      {
        s_choice: (request) => {
          requests.push(request);
          return Promise.resolve({ items: items(1), nextCursor: null });
        },
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 2);
    await settle();
    expect(requests).toHaveLength(1);

    pages.ensure('f_choice', basis, 3);
    await settle();

    expect(requests).toHaveLength(2);
    expect(requests[1]?.pageSize).toBe(3);
    expect(requests[1]?.cursor).toBeNull();
    expect(pages.stateOf('f_choice').error).toBeUndefined();
  });
});

describe('load failures', () => {
  const basis: Parameters<OptionPages['ensure']>[1] = {
    fieldId: 'f_choice',
    sourceId: 's_choice',
    dependsOn: {},
    context: {},
    readable: true,
    signature: 'basis',
  };

  it.each(['reject', 'throw'] as const)('surfaces an active %s failure', async (mode) => {
    const pages = new OptionPages(
      {
        s_choice: () => {
          if (mode === 'throw') throw new Error('source unavailable');
          return Promise.reject(new Error('source unavailable'));
        },
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();

    expect(pages.stateOf('f_choice').error?.message).toBe('source unavailable');
    expect(pages.stateOf('f_choice').loading).toBe(false);
  });

  it('surfaces a malformed page instead of accepting it', async () => {
    const pages = new OptionPages(
      {
        s_choice: () =>
          Promise.resolve({
            items: [{ labelKey: 'option.a' }],
            nextCursor: null,
          } as unknown as OptionPage),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();

    expect(pages.stateOf('f_choice').error?.message).toMatch(/carries a `value`/u);
    expect(pages.stateOf('f_choice').items).toEqual([]);
    expect(pages.stateOf('f_choice').loading).toBe(false);
  });

  it('stops a paginated domain when a further page is malformed', async () => {
    const requests: (string | null)[] = [];
    const pages = new OptionPages(
      {
        s_choice: (request) => {
          requests.push(request.cursor);
          return Promise.resolve(
            request.cursor === null
              ? {
                  items: [{ value: 'first', labelKey: 'option.a' }],
                  nextCursor: 'next',
                }
              : ({
                  items: [{ labelKey: 'option.a' }],
                  nextCursor: null,
                } as unknown as OptionPage),
          );
        },
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();
    pages.controls('f_choice').loadMore();
    await settle();

    expect(pages.stateOf('f_choice').error?.message).toMatch(/carries a `value`/u);
    expect(pages.stateOf('f_choice').hasMore).toBe(false);
    pages.controls('f_choice').loadMore();
    await settle();
    expect(requests).toEqual([null, 'next']);
  });

  it.each(['cycle', 'sparse array'] as const)(
    'refuses a %s in an option value instead of recursing past the boundary',
    async (shape) => {
      const cyclic: Record<string, unknown> = {};
      cyclic['self'] = cyclic;
      const value = shape === 'cycle' ? cyclic : Array(1);
      const pages = new OptionPages(
        {
          s_choice: () =>
            Promise.resolve({
              items: [{ value, labelKey: 'option.a' }],
              nextCursor: null,
            } as unknown as OptionPage),
        },
        createCancellationPort,
      );
      pages.ensure('f_choice', basis, 50);
      await settle();

      expect(pages.stateOf('f_choice').error?.message).toMatch(/`value` is a wire value/u);
      expect(pages.stateOf('f_choice').items).toEqual([]);
      expect(pages.stateOf('f_choice').loading).toBe(false);
    },
  );

  it('stores a private copy of an option value the host still owns', async () => {
    const amount: Record<string, WireValue> = { minor: '100', currency: 'USD', scale: 2 };
    const pages = new OptionPages(
      {
        s_choice: () =>
          Promise.resolve({
            items: [{ value: amount, labelKey: 'option.a' }],
            nextCursor: null,
          }),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();

    const stored = pages.stateOf('f_choice').items[0]?.value;
    expect(stored).toEqual({ minor: '100', currency: 'USD', scale: 2 });
    expect(stored).not.toBe(amount);
    expect(Object.isFrozen(stored)).toBe(true);

    // A later mutation of the host's object cannot change the domain the session derived.
    amount['minor'] = '999';
    expect(pages.stateOf('f_choice').items[0]?.value).toEqual({
      minor: '100',
      currency: 'USD',
      scale: 2,
    });
  });

  it('replaces duplicate canonical values within a single page at their first-seen position in offered', async () => {
    const pages = new OptionPages(
      {
        s_choice: () =>
          Promise.resolve({
            items: [
              { value: 'slot-a', labelKey: 'option.a', available: true },
              { value: 'slot-b', labelKey: 'option.b', available: true },
              {
                value: 'slot-a',
                labelKey: 'option.a',
                available: false,
                unavailableMessageKey: 'reason.taken',
              },
            ],
            nextCursor: null,
          }),
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();

    expect(pages.stateOf('f_choice').offered).toEqual([
      {
        value: 'slot-a',
        labelKey: 'option.a',
        available: false,
        unavailableMessageKey: 'reason.taken',
      },
      { value: 'slot-b', labelKey: 'option.b', available: true },
    ]);
  });
});

describe('the reload basis', () => {
  it('keys one load per declared basis and reloads only when it moved', async () => {
    const source = countingLoader(10);
    // No access prop: the session's own `setAccess` is the authority, so an access version
    // can move it. A provider that supplies one is the authority instead and this call yields.
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: ADVANCED_VALUES,
        optionSources: { s_choice: source.load },
      },
      'test',
    );
    store.handle().setAccess({ accessVersion: 1, defaultAccess: 'read_write', rules: [] });
    const ensure = (): void => {
      store.ensureOptions('f_choice', undefined, 50);
    };
    ensure();
    await settle();
    expect(source.requests).toHaveLength(1);
    expect(source.requests[0]?.dependsOn).toEqual({ f_kind: 'a' });

    // An unchanged basis re-keys nothing.
    ensure();
    await settle();
    expect(source.requests).toHaveLength(1);

    // An unrelated field's edit moves no member of the basis.
    store.setValueFor('f_other')('changed');
    ensure();
    await settle();
    expect(source.requests).toHaveLength(1);

    // A declared dependency's edit starts exactly one load naming the new value.
    store.setValueFor('f_kind')('b');
    ensure();
    await settle();
    expect(source.requests).toHaveLength(2);
    expect(source.requests[1]?.dependsOn).toEqual({ f_kind: 'b' });

    // The session record date is part of the basis.
    store.handle().setEnv({ recordDate: '2026-03-01' });
    ensure();
    await settle();
    expect(source.requests).toHaveLength(3);

    // So is the access version: a new overlay re-derives the domain.
    store.handle().setAccess({ accessVersion: 2, defaultAccess: 'read_write', rules: [] });
    ensure();
    await settle();
    expect(source.requests).toHaveLength(4);

    // A manual reload with no change starts one more request.
    store.optionControls('f_choice').reload();
    await settle();
    expect(source.requests).toHaveLength(5);
    expect(source.requests[4]?.cursor).toBeNull();
  });

  it('judges a write by the pages already loaded, not the domain the session opened with', async () => {
    const source = countingLoader(20);
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: { ...ADVANCED_VALUES, f_choice: 'option-0' },
        access: ADVANCED_ACCESS,
        optionSources: { s_choice: source.load },
      },
      'test',
    );
    const traces: string[] = [];
    store.observePublishes((trace) => traces.push(trace.bindings.join(',')));
    store.ensureOptions('f_choice', undefined, 10);
    await settle();
    traces.length = 0;

    store.optionControls('f_choice').loadMore();
    await settle();
    expect(store.optionState('f_choice').items).toHaveLength(20);
    // A page that arrived is a derivation input, so the domain the next write is judged by
    // includes it. Skipping this pass made a value from the new page report `invalid-value`.
    expect(traces.length).toBeGreaterThan(0);

    store.setValueFor('f_choice')('option-15');
    await settle();
    expect(store.getFieldProps('f_choice').value).toBe('option-15');
    expect(store.getFieldProps('f_choice').errors).toEqual([]);
  });

  it('does not refuse a selection the loaded pages do not offer until they complete', async () => {
    const source = countingLoader(20);
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: { ...ADVANCED_VALUES, f_choice: 'option-0' },
        access: ADVANCED_ACCESS,
        optionSources: { s_choice: source.load },
      },
      'test',
    );
    store.ensureOptions('f_choice', undefined, 10);
    await settle();
    store.setValueFor('f_choice')('missing');
    await settle();
    expect(store.optionState('f_choice').domainComplete).toBe(false);
    expect(store.optionState('f_choice').hasMore).toBe(true);
    expect(
      store.getFieldProps('f_choice').errors.some((error) => error.kind === 'invalid-value'),
    ).toBe(false);

    store.optionControls('f_choice').loadMore();
    await settle();
    expect(store.optionState('f_choice').domainComplete).toBe(true);
    expect(store.optionState('f_choice').hasMore).toBe(false);
    expect(
      store.getFieldProps('f_choice').errors.some((error) => error.kind === 'invalid-value'),
    ).toBe(true);
  });

  it('does not ask a loader for a dependency it may not read', async () => {
    const source = countingLoader(10);
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: ADVANCED_VALUES,
        access: [
          ...ADVANCED_ACCESS.filter((entry) => entry.fieldId !== 'f_kind'),
          // The dependency resolves to read-only, which is still readable; a withheld one is not.
          { fieldId: 'f_kind', access: 'masked' },
        ],
        optionSources: { s_choice: source.load },
      },
      'test',
    );
    const basis = store.optionBasis('f_choice');
    expect(basis.readable).toBe(false);
    store.ensureOptions('f_choice', undefined, 50);
    await settle();
    expect(source.requests).toHaveLength(0);
    expect(store.optionState('f_choice').items).toEqual([]);
  });

  it('keys one row of an array without loading its siblings', async () => {
    const source = countingLoader(10);
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: ADVANCED_VALUES,
        access: ADVANCED_ACCESS,
        optionSources: { s_row_choice: source.load },
      },
      'test',
    );
    store.ensureOptions('f_row_choice', 'r2', 50);
    await settle();
    expect(source.requests).toHaveLength(1);
    expect(source.requests[0]?.rowKey).toBe('r2');
    expect(source.requests[0]?.dependsOn).toEqual({ f_row_kind: 'a' });
    expect(store.optionState('f_row_choice', 'r1').items).toEqual([]);
  });

  it('keeps frozen loader dependsOn identity across loadMore and clears page state on release', async () => {
    const source = countingLoader(100);
    const store = new FormStore(
      {
        compiled: ADVANCED_SCHEMA,
        initialValues: ADVANCED_VALUES,
        access: ADVANCED_ACCESS,
        optionSources: { s_row_choice: source.load },
      },
      'test',
    );
    const release = store.retainOptions('f_row_choice', 'r2');
    store.ensureOptions('f_row_choice', 'r2', 2);
    await settle();
    store.optionControls('f_row_choice', 'r2').loadMore();
    await settle();
    expect(source.requests).toHaveLength(2);
    expect(source.requests[0]?.dependsOn).toBe(source.requests[1]?.dependsOn);
    expect(Object.isFrozen(source.requests[0]?.dependsOn)).toBe(true);
    expect(store.optionState('f_row_choice', 'r2').items).toHaveLength(4);

    release();
    expect(store.optionState('f_row_choice', 'r2').items).toEqual([]);
  });
});

describe('OptionRequest.abortSignal', () => {
  const basis: Parameters<OptionPages['ensure']>[1] = {
    fieldId: 'f_choice',
    sourceId: 's_choice',
    dependsOn: {},
    context: {},
    readable: true,
    signature: 'abort-basis',
  };

  it('forwards the platform AbortSignal from the cancellation signal and aborts it on superseding reload', async () => {
    const requests: OptionRequest[] = [];
    const pages = new OptionPages(
      {
        s_choice: (request) => {
          requests.push(request);
          return new Promise<OptionPage>(() => {});
        },
      },
      createCancellationPort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();

    expect(requests).toHaveLength(1);
    const first = requests[0];
    expect(first?.abortSignal).toBeDefined();
    expect(first?.abortSignal).toBe(first?.signal.abortSignal);
    expect(first?.abortSignal).toBeInstanceOf(AbortSignal);
    expect(first?.abortSignal?.aborted).toBe(false);
    expect(first?.signal.aborted).toBe(false);

    let abortEvents = 0;
    first?.abortSignal?.addEventListener('abort', () => {
      abortEvents += 1;
    });

    pages.controls('f_choice').reload();
    await settle();

    expect(first?.signal.aborted).toBe(true);
    expect(first?.abortSignal?.aborted).toBe(true);
    expect(abortEvents).toBe(1);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.abortSignal).toBeInstanceOf(AbortSignal);
    expect(requests[1]?.abortSignal?.aborted).toBe(false);

    pages.unmount();
    expect(requests[1]?.signal.aborted).toBe(true);
    expect(requests[1]?.abortSignal?.aborted).toBe(true);
  });

  it('omits abortSignal from OptionRequest when the cancellation port provides none', async () => {
    const barePort = (): CancellationPort => {
      let current: { aborted: boolean; readonly listeners: Set<() => void> } | undefined;
      return {
        begin(): CancellationSignal {
          if (current !== undefined && !current.aborted) {
            current.aborted = true;
            for (const listener of [...current.listeners]) listener();
            current.listeners.clear();
          }
          const state = { aborted: false, listeners: new Set<() => void>() };
          current = state;
          return {
            get aborted(): boolean {
              return state.aborted;
            },
            onAbort(listener: () => void): () => void {
              if (state.aborted) {
                listener();
                return () => {};
              }
              state.listeners.add(listener);
              return () => {
                state.listeners.delete(listener);
              };
            },
            abort(): void {
              if (state.aborted) return;
              state.aborted = true;
              for (const listener of [...state.listeners]) listener();
              state.listeners.clear();
            },
          };
        },
      };
    };

    const requests: OptionRequest[] = [];
    const pages = new OptionPages(
      {
        s_choice: (request) => {
          requests.push(request);
          return new Promise<OptionPage>(() => {});
        },
      },
      barePort,
    );
    pages.ensure('f_choice', basis, 50);
    await settle();

    expect(requests).toHaveLength(1);
    const first = requests[0];
    expect(first).toBeDefined();
    expect(first?.abortSignal).toBeUndefined();
    expect(first !== undefined && 'abortSignal' in first).toBe(false);
    expect(first?.signal.abortSignal).toBeUndefined();
    expect(first !== undefined && 'abortSignal' in first.signal).toBe(false);
    expect(first?.signal.aborted).toBe(false);

    pages.unmount();
    expect(first?.signal.aborted).toBe(true);
  });
});
