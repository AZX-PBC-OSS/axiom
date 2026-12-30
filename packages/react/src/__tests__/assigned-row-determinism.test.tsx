// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { StrictMode, createElement } from 'react';
import type { ReactElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEngine, SessionRefusedError } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledSchema,
  Engine,
  IdFactory,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { FormProvider } from '../FormProvider.js';
import { FormStore } from '../form-store.js';
import type { FormHandle } from '../form-store.js';
import type { FieldArray } from '../store/array-bindings.js';
import { seededIdFactory } from '../store/ids.js';
import { useField } from '../useField.js';
import { useFieldArray } from '../useFieldArray.js';
import { useForm } from '../useForm.js';

/**
 * Row identity is the host's, and it is the one fact a merge turns on.
 *
 * Two independent sessions over two copies of a record must not mint the same persistent keys,
 * or merging the rows collides; two renders of one record must mint the same keys, or the
 * hydrated page disagrees with the server's markup and the same input seals a different
 * `reportHash`. The store therefore mints nothing itself: it asks the host's factory, and only
 * replays the ids a candidate session has to keep. `seededIdFactory` is the deterministic source
 * a server render and its hydration both build over one seed, and `rowManifest` is how a resumed
 * record keeps the ids it was written with.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_assigned_determinism',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_line', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_line',
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_line',
      evaluateOn: 'client',
      expr: {
        kind: 'call',
        op: '*',
        args: [
          { kind: 'path', path: '$it.f_qty' },
          { kind: 'literal', domain: 'integer', value: 2 },
        ],
      },
    },
  ],
};

const ACCESS = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_qty', access: 'read_write' },
  { fieldId: 'f_line', access: 'read_write' },
] as const;

const VALUES = { f_rows: [{ f_qty: 1 }, { f_qty: 2 }] };

const OPEN = { accessVersion: 0, defaultAccess: 'read_write' as const, rules: [] };

interface OpenOptions {
  readonly idFactory?: IdFactory;
  readonly rowManifest?: Readonly<Record<string, readonly string[]>>;
}

function openStore(options: OpenOptions = {}): FormStore {
  return new FormStore(
    { compiled: SCHEMA, initialValues: VALUES, access: ACCESS, ...options },
    'test',
  );
}

function rowIds(store: FormStore): readonly (string | number)[] {
  return store.handle().getField('f_rows').addressableRows ?? [];
}

/** One engine over the same record, minting from `seed` exactly as a host would. */
function openEngine(seed: string): Engine {
  return createEngine(SCHEMA, {
    input: { values: VALUES, overlay: OPEN },
    ports: { idFactory: seededIdFactory(seed) },
  });
}

/** The identity manifest one engine's committed state already holds for `f_rows`. */
function manifestOf(engine: Engine): Readonly<Record<string, readonly string[]>> {
  return engine.rowManifest();
}

function Screen(): ReactElement {
  const array = useFieldArray('f_rows');
  return createElement(
    'ul',
    null,
    array.rows.map((row) => createElement('li', { key: row.renderKey }, String(row.rowKey))),
  );
}

function RowMembers(): ReactElement {
  const array = useFieldArray('f_rows');
  return createElement(
    'ul',
    null,
    array.rows.map((row) => createElement(RowMember, { key: row.renderKey, rowKey: row.rowKey })),
  );
}

function RowMember({ rowKey }: { readonly rowKey: string | number }): ReactElement {
  const field = useField('f_qty', rowKey);
  return createElement('li', null, `${String(rowKey)}|${field.a11y.controlId}`);
}

function linesOf(container: HTMLElement): readonly string[] {
  return [...container.querySelectorAll('li')].map((item) => item.textContent ?? '');
}

function Page({ seed }: { readonly seed: string }): ReactElement {
  return createElement(
    FormProvider,
    {
      compiled: SCHEMA,
      initialValues: VALUES,
      access: ACCESS,
      idFactory: seededIdFactory(seed),
    },
    createElement(Screen),
  );
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('a host-owned row identity', () => {
  it('refuses to open an assigned array with no host factory', () => {
    expect(() => openStore()).toThrow(SessionRefusedError);
    let refusal: unknown;
    try {
      openStore();
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toMatchObject({
      name: 'SessionRefusedError',
      refusal: { outcome: 'refused', code: 'ID_FACTORY_REQUIRED', fieldId: 'f_rows' },
    });
  });

  it('mints different keys for two sessions that choose different seeds', () => {
    const first = rowIds(openStore({ idFactory: seededIdFactory('session-a') }));
    const second = rowIds(openStore({ idFactory: seededIdFactory('session-b') }));

    expect(first).toHaveLength(2);
    expect(second).toHaveLength(2);
    expect(first.filter((key) => second.includes(key))).toEqual([]);
  });

  it('mints the same keys for two sessions over one seed', () => {
    const first = rowIds(openStore({ idFactory: seededIdFactory('draft-7') }));
    const second = rowIds(openStore({ idFactory: seededIdFactory('draft-7') }));

    expect(first).toEqual(['draft_7_1', 'draft_7_2']);
    expect(second).toEqual(first);
  });
});

describe('replaying a manifest', () => {
  it('keeps the row keys and the report hash a record was written with', () => {
    const source = openEngine('session-a');
    const manifest = manifestOf(source);

    const replayed = openEngine('session-b');
    expect(replayed.hydrate(VALUES, manifest).outcome).toBe('committed');
    expect(manifestOf(replayed)).toEqual(manifest);
    expect(replayed.report().reportHash).toBe(source.report().reportHash);

    // Without the manifest the same record acquires a second session's keys, so the hash is a
    // statement about identity rather than about the values alone.
    expect(openEngine('session-b').report().reportHash).not.toBe(source.report().reportHash);
  });

  it('opens a provider over the ids the resumed record carries', () => {
    const manifest = manifestOf(openEngine('session-a'));

    const store = openStore({ idFactory: seededIdFactory('session-b'), rowManifest: manifest });

    expect(rowIds(store)).toEqual(manifest['f_rows']);
  });

  it('keeps the replayed ids across a re-derived session', () => {
    const manifest = manifestOf(openEngine('session-a'));
    const store = openStore({ idFactory: seededIdFactory('session-b'), rowManifest: manifest });

    // An access change opens a candidate session over the same record; it must replay the ids
    // the committed one holds rather than ask the factory again.
    store.configure({
      access: ACCESS.map((entry) =>
        entry.fieldId === 'f_qty' ? { ...entry, access: 'read_only' as const } : entry,
      ),
    });

    expect(rowIds(store)).toEqual(manifest['f_rows']);
  });

  it('keeps an assigned array its manifest omits unaddressable across a re-open', () => {
    const store = openStore({ idFactory: seededIdFactory('session-b'), rowManifest: {} });
    expect(store.handle().getField('f_rows').rowAddressing).toBe('unsupported');
    expect(store.handle().getRowManifest()).toEqual({});

    store.configure({
      access: ACCESS.map((entry) =>
        entry.fieldId === 'f_qty' ? { ...entry, access: 'read_only' as const } : entry,
      ),
    });

    expect(store.handle().getField('f_rows').rowAddressing).toBe('unsupported');
    expect(store.handle().getRowManifest()).toEqual({});
    expect(rowIds(store)).toEqual([]);
    expect(store.handle().setValue('f_qty', 3, 'session_b_1')).toMatchObject({
      outcome: 'refused',
      code: 'IDENTITY_UNSUPPORTED',
      fieldId: 'f_rows',
    });
  });

  it('keeps assigned row ids when access hides and then reveals their container', () => {
    const store = openStore({ idFactory: seededIdFactory('draft-7') });
    const initial = rowIds(store);
    const expectedManifest = { f_rows: ['draft_7_1', 'draft_7_2'] };
    expect(store.handle().getRowManifest()).toEqual(expectedManifest);
    const hidden = ACCESS.map((entry) =>
      entry.fieldId === 'f_rows' ? { ...entry, access: 'hidden' as const } : entry,
    );

    store.configure({ access: hidden });
    expect(rowIds(store)).toEqual([]);
    expect(store.handle().getRowManifest()).toEqual(expectedManifest);
    store.configure({ access: ACCESS });

    expect(rowIds(store)).toEqual(initial);
    expect(store.handle().getRowManifest()).toEqual(expectedManifest);
  });

  it.each([
    ['a count the record does not hold', { f_rows: ['replayed-1'] }, 'IDENTITY_UNSUPPORTED'],
    ['one id naming two rows', { f_rows: ['replayed-1', 'replayed-1'] }, 'ROW_KEY_DUPLICATE'],
  ])('refuses a manifest with %s', (_name, manifest, code) => {
    let refusal: unknown;
    try {
      openStore({ idFactory: seededIdFactory('session-b'), rowManifest: manifest });
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toMatchObject({ name: 'SessionRefusedError', refusal: { code } });
  });
});

describe('element identity beside row identity', () => {
  it('keeps two providers’ element ids apart when they mint one record’s row keys', () => {
    const page = (idPrefix: string): ReactElement =>
      createElement(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          idFactory: seededIdFactory('draft-7'),
          idPrefix,
        },
        createElement(RowMembers),
      );

    const first = render(page('one'));
    const firstLines = linesOf(first.container);
    first.unmount();
    const second = render(page('two'));
    const secondLines = linesOf(second.container);

    const keysOf = (lines: readonly string[]): readonly string[] =>
      lines.map((line) => line.slice(0, line.indexOf('|')));
    const idsOf = (lines: readonly string[]): readonly string[] =>
      lines.map((line) => line.slice(line.indexOf('|') + 1));

    // The row keys are one record's, so both providers state the same rows...
    expect(keysOf(firstLines)).toEqual(['draft_7_1', 'draft_7_2']);
    expect(keysOf(secondLines)).toEqual(keysOf(firstLines));
    // ...and each provider still names its own elements: DOM identity is not row identity.
    expect(idsOf(firstLines).every((id) => id.startsWith('one-'))).toBe(true);
    expect(idsOf(secondLines).every((id) => id.startsWith('two-'))).toBe(true);
    const ids = [...idsOf(firstLines), ...idsOf(secondLines)];
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('a server render and its hydration', () => {
  it('renders byte-identical markup for two server renders over one seed', () => {
    expect(renderToString(createElement(Page, { seed: 'draft-7' }))).toBe(
      renderToString(createElement(Page, { seed: 'draft-7' })),
    );
  });

  it('hydrates the server markup without a mismatch when each render builds the same seed', () => {
    const html = renderToString(createElement(Page, { seed: 'draft-7' }));
    const container = document.createElement('div');
    container.innerHTML = html;
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    let root: Root | undefined;
    act(() => {
      root = hydrateRoot(container, createElement(Page, { seed: 'draft-7' }));
    });

    expect(reported.mock.calls).toEqual([]);
    expect(container.innerHTML).toBe(html);
    act(() => {
      root?.unmount();
    });
  });

  it('mints the seed’s first ids when the client mount is double-rendered', () => {
    // StrictMode is the dev-mode render every host may have on; the deterministic source has to
    // survive it, or the client's first mount disagrees with the server's markup.
    const view = render(createElement(StrictMode, null, createElement(Page, { seed: 'draft-7' })));

    expect(linesOf(view.container)).toEqual(['draft_7_1', 'draft_7_2']);
  });
});

/** An assigned list with a stored `write_only` column, the shape a resumed draft carries. */
const SECRET_SCHEMA: CompiledSchema = {
  schemaId: 'react_assigned_resume',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    },
  ],
};

const SECRET_ACCESS = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_qty', access: 'read_write' },
  { fieldId: 'f_secret', access: 'write_only' },
] as const;

describe('a resumed record that carries its session writes', () => {
  it('replays a sealed snapshot’s session writes when re-baselining in place', () => {
    const store = new FormStore(
      {
        compiled: SECRET_SCHEMA,
        initialValues: { f_rows: [{ f_qty: 1, f_secret: 'stored' }] },
        access: SECRET_ACCESS,
        idFactory: seededIdFactory('draft-9'),
        rowManifest: { f_rows: ['replayed-1'] },
      },
      'test',
    );
    const handle = store.handle();
    handle.setValue('f_secret', 'typed', 'replayed-1');
    const savedValues = handle.getValues();
    const savedManifest = handle.getRowManifest();
    const savedWrites = handle.getSessionWrites();
    expect(savedWrites).toEqual([{ fieldId: 'f_secret', rowKey: 'replayed-1' }]);

    handle.reset(savedValues, savedManifest, savedWrites);
    store.configure({ access: SECRET_ACCESS });

    expect(handle.getField('f_secret', 'replayed-1').value).toEqual({
      kind: 'value',
      value: 'typed',
    });
    expect(handle.getSessionWrites()).toEqual(savedWrites);
  });

  it('keeps a write_only row readable when the identity is replayed', () => {
    const openSecret = (sessionWrites: readonly { fieldId: string; rowKey: string }[] = []) =>
      new FormStore(
        {
          compiled: SECRET_SCHEMA,
          initialValues: { f_rows: [{ f_qty: 1, f_secret: 'stored' }] },
          access: SECRET_ACCESS,
          idFactory: seededIdFactory('draft-9'),
          rowManifest: { f_rows: ['replayed-1'] },
          sessionWrites,
        },
        'test',
      );

    const resumed = openSecret([{ fieldId: 'f_secret', rowKey: 'replayed-1' }]);
    expect(resumed.handle().getField('f_rows').addressableRows).toEqual(['replayed-1']);
    expect(resumed.handle().getField('f_secret', 'replayed-1').value).toEqual({
      kind: 'value',
      value: 'stored',
    });

    // The unlock is the session write's: without it the same record withholds the value.
    expect(openSecret().handle().getField('f_secret', 'replayed-1').value).toEqual({
      kind: 'withheld',
      reason: 'write_only',
    });
  });
});

interface ProviderLog {
  readonly handles: Map<string, FormHandle>;
  readonly arrays: Map<string, FieldArray>;
}

function createProviderLog(): ProviderLog {
  return { handles: new Map(), arrays: new Map() };
}

function HandleReader({ log }: { readonly log: ProviderLog }): ReactElement {
  log.handles.set('form', useForm());
  return createElement('span');
}

function ArraySessionReader({ log }: { readonly log: ProviderLog }): ReactElement {
  log.handles.set('form', useForm());
  log.arrays.set('f_rows', useFieldArray('f_rows'));
  return createElement(Screen);
}

function formHandleOf(log: ProviderLog): FormHandle {
  const handle = log.handles.get('form');
  if (handle === undefined) throw new Error('expected FormHandle to render');
  return handle;
}

function arrayOf(log: ProviderLog): FieldArray {
  const array = log.arrays.get('f_rows');
  if (array === undefined) throw new Error('expected FieldArray to render');
  return array;
}

describe('FormHandle.getRowManifest()', () => {
  it('starts empty for an empty assigned array and tracks append, move, remove, and reset', () => {
    const log = createProviderLog();
    render(
      createElement(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: { f_rows: [] },
          access: ACCESS,
          idFactory: seededIdFactory('draft-empty'),
        },
        createElement(ArraySessionReader, { log }),
      ),
    );

    expect(formHandleOf(log).getRowManifest()).toEqual({ f_rows: [] });

    act(() => {
      arrayOf(log).append({ f_qty: 1 });
      arrayOf(log).append({ f_qty: 2 });
    });
    expect(formHandleOf(log).getRowManifest()).toEqual({
      f_rows: ['draft_empty_1', 'draft_empty_2'],
    });

    act(() => {
      arrayOf(log).move(0, 1);
    });
    expect(formHandleOf(log).getRowManifest()).toEqual({
      f_rows: ['draft_empty_2', 'draft_empty_1'],
    });

    act(() => {
      arrayOf(log).remove('draft_empty_2');
    });
    expect(formHandleOf(log).getRowManifest()).toEqual({ f_rows: ['draft_empty_1'] });

    act(() => {
      formHandleOf(log).reset();
    });
    expect(formHandleOf(log).getRowManifest()).toEqual({ f_rows: [] });

    act(() => {
      formHandleOf(log).reset({ f_rows: [{ f_qty: 9 }] });
    });
    expect(formHandleOf(log).getRowManifest()).toEqual({ f_rows: ['draft_empty_3'] });
  });

  it('reconciles an empty assigned array when opened with an empty rowManifest', () => {
    const log = createProviderLog();
    render(
      createElement(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: { f_rows: [] },
          access: ACCESS,
          idFactory: seededIdFactory('draft-empty'),
          rowManifest: {},
        },
        createElement(HandleReader, { log }),
      ),
    );

    expect(formHandleOf(log).getRowManifest()).toEqual({ f_rows: [] });
  });

  it('returns a defensive copy so mutating the record or row array does not affect the session', () => {
    const log = createProviderLog();
    render(
      createElement(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          idFactory: seededIdFactory('draft-7'),
        },
        createElement(HandleReader, { log }),
      ),
    );

    const first = formHandleOf(log).getRowManifest();
    const rows = first['f_rows'];
    expect(rows).toEqual(['draft_7_1', 'draft_7_2']);
    if (rows === undefined) throw new Error('expected f_rows manifest entry');

    Reflect.set(rows, 0, 'tampered');
    Array.prototype.push.call(rows, 'injected');
    Reflect.set(first, 'f_rows', ['replaced']);
    Reflect.set(first, 'f_extra', ['extra']);

    const next = formHandleOf(log).getRowManifest();
    expect(next).not.toBe(first);
    expect(next).toEqual({ f_rows: ['draft_7_1', 'draft_7_2'] });
  });

  it('round-trips a full draft saved from getValues() and getRowManifest() into a fresh FormProvider', () => {
    const first = createProviderLog();
    const mounted = render(
      createElement(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          idFactory: seededIdFactory('session-a'),
        },
        createElement(ArraySessionReader, { log: first }),
      ),
    );

    act(() => {
      arrayOf(first).append({ f_qty: 3 });
      arrayOf(first).remove('session_a_1');
    });
    const savedValues: Readonly<Record<string, WireValue>> = formHandleOf(first).getValues();
    const savedManifest = formHandleOf(first).getRowManifest();
    expect(savedManifest).toEqual({ f_rows: ['session_a_2', 'session_a_3'] });
    mounted.unmount();

    const resumed = createProviderLog();
    render(
      createElement(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: savedValues,
          access: ACCESS,
          idFactory: seededIdFactory('session-b'),
          rowManifest: savedManifest,
        },
        createElement(ArraySessionReader, { log: resumed }),
      ),
    );

    expect(formHandleOf(resumed).getRowManifest()).toEqual(savedManifest);
    expect(formHandleOf(resumed).getField('f_rows').addressableRows).toEqual([
      'session_a_2',
      'session_a_3',
    ]);
    expect(formHandleOf(resumed).getValues()).toEqual(savedValues);

    act(() => {
      arrayOf(resumed).append({ f_qty: 4 });
    });
    expect(formHandleOf(resumed).getRowManifest()).toEqual({
      f_rows: ['session_a_2', 'session_a_3', 'session_b_1'],
    });
  });

  it('re-baselines a session from a saved record and its row manifest without minting new ids', () => {
    const log = createProviderLog();
    render(
      createElement(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          idFactory: seededIdFactory('reset-manifest'),
        },
        createElement(ArraySessionReader, { log }),
      ),
    );
    const handle = formHandleOf(log);
    act(() => {
      arrayOf(log).append({ f_qty: 3 });
    });
    const savedValues = handle.getValues();
    const savedManifest = handle.getRowManifest();
    expect(savedManifest).toEqual({
      f_rows: ['reset_manifest_1', 'reset_manifest_2', 'reset_manifest_3'],
    });

    act(() => {
      arrayOf(log).remove('reset_manifest_1');
    });
    expect(handle.getRowManifest()).toEqual({
      f_rows: ['reset_manifest_2', 'reset_manifest_3'],
    });

    act(() => {
      handle.reset(savedValues, savedManifest);
    });
    expect(handle.getValues()).toEqual(savedValues);
    expect(handle.getRowManifest()).toEqual(savedManifest);
    expect(handle.getField('f_rows').addressableRows).toEqual(savedManifest['f_rows']);
  });

  it.each(['hidden', 'masked', 'write_only'] as const)(
    'retains assigned row ids when the container is %s while addressableRows stays withheld',
    (containerAccess) => {
      const log = createProviderLog();
      const withheldAccess: readonly AccessEntry[] = ACCESS.map((entry) =>
        entry.fieldId === 'f_rows' ? { ...entry, access: containerAccess } : entry,
      );
      render(
        createElement(
          FormProvider,
          {
            compiled: SCHEMA,
            initialValues: VALUES,
            access: withheldAccess,
            idFactory: seededIdFactory('draft-7'),
          },
          createElement(HandleReader, { log }),
        ),
      );

      const handle = formHandleOf(log);
      expect(handle.getValues()).toEqual(VALUES);
      expect(handle.getRowManifest()).toEqual({ f_rows: ['draft_7_1', 'draft_7_2'] });
      expect(handle.getField('f_rows').addressableRows).toEqual([]);
    },
  );
});
