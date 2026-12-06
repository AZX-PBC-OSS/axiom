// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CompiledMessage, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import {
  FormProvider,
  useField,
  useFieldValue,
  useFormValueDisplay,
  useFormatMessage,
  useMessage,
  useOptionalFormValueDisplay,
} from '@azx-pbc/axiom-react';
import type { FieldProps, FieldValue, ValueDisplay } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * The host's display port, and where a message comes from when there is no port.
 *
 * The library ships no English words and no locale database: a boolean and a list render as
 * empty text without `valueDisplay`, while a money amount and a date keep their canonical
 * spelling. A message's plural category is the artifact catalogue's registry, never the host's
 * `Intl`: the same record must render the same text on Node, a browser and Hermes.
 */

const FIELDS: CompiledSchema['fields'] = [
  { fieldId: 'f_money', primitive: 'money', currency: 'AUD', scale: 2, control: 'money' },
  { fieldId: 'f_date', primitive: 'date', control: 'date' },
  { fieldId: 'f_bool', primitive: 'boolean', control: 'checkbox' },
  {
    fieldId: 'f_list',
    primitive: 'array',
    control: 'multiselect',
    items: { primitive: 'string' },
  },
  { fieldId: 'f_text', primitive: 'string', control: 'text' },
  { fieldId: 'f_media', primitive: 'media_ref', control: 'media_capture' },
];

const ACCESS = [
  { fieldId: 'f_money', access: 'read_write' },
  { fieldId: 'f_date', access: 'read_write' },
  { fieldId: 'f_bool', access: 'read_write' },
  { fieldId: 'f_list', access: 'read_write' },
  { fieldId: 'f_text', access: 'read_write' },
  { fieldId: 'f_media', access: 'read_write' },
] as const;

const VALUES: Readonly<Record<string, WireValue>> = {
  f_money: { minor: '1250', currency: 'AUD', scale: 2 },
  f_date: '2026-03-01',
  f_bool: true,
  f_list: ['one', 'two'],
  f_text: 'plain',
  f_media: {
    id: 'm_internal_99',
    sha256: 'a'.repeat(64),
    mime: 'image/jpeg',
    byteSize: 4100,
    tags: [],
    status: 'CAPTURED',
  },
};

const SCHEMA: CompiledSchema = {
  schemaId: 'react_display_port_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
};

interface Snapshot {
  readonly field: FieldProps;
  readonly value: FieldValue;
}

function mount(display?: ValueDisplay): Map<string, Snapshot> {
  const log = new Map<string, Snapshot>();
  function FieldReader({ fieldId }: { readonly fieldId: string }): ReactElement {
    const field = useField(fieldId);
    log.set(fieldId, { field, value: useFieldValue(fieldId) });
    return <span data-testid={fieldId}>{field.text}</span>;
  }
  render(
    <FormProvider
      compiled={SCHEMA}
      initialValues={VALUES}
      access={ACCESS}
      {...(display === undefined ? {} : { valueDisplay: display })}
    >
      {FIELDS.map((field) => (
        <FieldReader key={field.fieldId} fieldId={field.fieldId} />
      ))}
    </FormProvider>,
  );
  return log;
}

describe('the host’s valueDisplay port', () => {
  it('formats a money amount, a date, a boolean and a list for display', () => {
    const log = mount((value) => {
      if (typeof value === 'boolean') return value ? 'Yes' : 'No';
      if (Array.isArray(value)) return value.join(', ');
      if (typeof value === 'object' && value !== null && 'minor' in value) return 'A$12.50';
      if (value === '2026-03-01') return '1 March 2026';
      return undefined;
    });

    expect(log.get('f_money')?.field.text).toBe('A$12.50');
    expect(log.get('f_date')?.field.text).toBe('1 March 2026');
    expect(log.get('f_bool')?.field.text).toBe('Yes');
    expect(log.get('f_list')?.field.text).toBe('one, two');
    // A port that answers `undefined` falls back to the canonical text.
    expect(log.get('f_text')?.field.text).toBe('plain');
  });

  it('tags each domain for a control that edits it, independently of the port', () => {
    const log = mount();
    expect(log.get('f_money')?.value).toEqual({
      kind: 'money',
      minor: '1250',
      currency: 'AUD',
      scale: 2,
    });
    expect(log.get('f_bool')?.value).toEqual({ kind: 'boolean', value: true });
    expect(log.get('f_list')?.value).toEqual({ kind: 'list', items: ['one', 'two'] });
    expect(log.get('f_text')?.value).toEqual({ kind: 'text', text: 'plain' });
  });
});

describe('without a display port', () => {
  it('renders empty text for a boolean and a list rather than inventing English', () => {
    const log = mount();
    // These are locale decisions, so the library states no word and no separator.
    expect(log.get('f_bool')?.field.text).toBe('');
    expect(log.get('f_list')?.field.text).toBe('');
    // A scalar keeps its canonical spelling; a money amount keeps its declared scale.
    expect(log.get('f_money')?.field.text).toBe('12.50');
    expect(log.get('f_date')?.field.text).toBe('2026-03-01');
    expect(log.get('f_text')?.field.text).toBe('plain');
    // A stored media reference never leaks its internal storage id into field text.
    expect(log.get('f_media')?.field.text).toBe('JPEG');
    expect(log.get('f_media')?.field.text).not.toContain('m_internal_99');
  });
});

/** A renderer reading the port the nearest provider was given, as a readout would. */
function ValueDisplayReader({
  seen,
}: {
  readonly seen: (ValueDisplay | undefined)[];
}): ReactElement {
  seen.push(useFormValueDisplay());
  return <span data-testid="value-display-port" />;
}

describe('the display port a renderer reads', () => {
  function session(seen: (ValueDisplay | undefined)[], display?: ValueDisplay): ReactElement {
    return (
      <FormProvider
        compiled={SCHEMA}
        initialValues={VALUES}
        access={ACCESS}
        {...(display === undefined ? {} : { valueDisplay: display })}
      >
        <ValueDisplayReader seen={seen} />
      </FormProvider>
    );
  }

  it('answers the port the provider was given, and follows a changed one', () => {
    const seen: (ValueDisplay | undefined)[] = [];
    const first: ValueDisplay = (value) =>
      typeof value === 'boolean' ? (value ? 'Yes' : 'No') : undefined;
    const second: ValueDisplay = () => 'second';
    const view = render(session(seen));
    expect(seen.at(-1)).toBeUndefined();

    view.rerender(session(seen, first));
    expect(seen.at(-1)).toBe(first);

    // The port is a live prop: a host that swaps its formatter must not leave a readout
    // formatting with the one it replaced.
    view.rerender(session(seen, second));
    expect(seen.at(-1)).toBe(second);
  });

  it('refuses a call outside a provider', () => {
    function Stray(): ReactElement {
      useFormValueDisplay();
      return <span />;
    }
    expect(() => render(<Stray />)).toThrow(/must be called inside a FormProvider/);
  });

  it('follows a provider port and answers none outside a provider for a host-built tree', () => {
    const seen: (ValueDisplay | undefined)[] = [];
    function AdapterReader(): ReactElement {
      seen.push(useOptionalFormValueDisplay());
      return <span />;
    }
    const first: ValueDisplay = (value) => (typeof value === 'boolean' ? 'Yes' : undefined);
    const second: ValueDisplay = () => 'second';

    // A host-built readout painted through a public tree entry has no session above it, and that
    // absence is an answer the adapter falls back from, not a wiring mistake to throw on.
    const view = render(<AdapterReader />);
    expect(seen).toEqual([undefined]);

    // The adapter's optional reader follows the same live prop as the required reader.
    view.rerender(
      <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS} valueDisplay={first}>
        <AdapterReader />
      </FormProvider>,
    );
    expect(seen.at(-1)).toBe(first);
    view.rerender(
      <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS} valueDisplay={second}>
        <AdapterReader />
      </FormProvider>,
    );
    expect(seen.at(-1)).toBe(second);
  });
});

/** A two-branch count message, compiled as the artifact carries it. */
const LINES: CompiledMessage = {
  source: '{count, plural, one{# line} other{# lines}}',
  locale: 'en',
  nodes: [
    {
      kind: 'plural',
      name: 'count',
      offset: 0,
      cases: {
        one: [{ kind: 'pound' }, { kind: 'content', value: ' line' }],
        other: [{ kind: 'pound' }, { kind: 'content', value: ' lines' }],
      },
    },
  ],
};

const FRENCH_TITLE: CompiledMessage = {
  source: 'Titre',
  locale: 'fr',
  nodes: [{ kind: 'content', value: 'Titre' }],
};

const MESSAGES: CompiledSchema = {
  schemaId: 'react_messages_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en', 'fr'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_open', primitive: 'string', control: 'text' }],
  messages: {
    'msg.lines': { en: LINES },
    'msg.title': {
      en: { source: 'Title', locale: 'en', nodes: [{ kind: 'content', value: 'Title' }] },
      fr: FRENCH_TITLE,
    },
  },
};

const MESSAGE_ACCESS = [{ fieldId: 'f_open', access: 'read_write' }] as const;

function Messages({ log }: { readonly log: Map<string, string> }): ReactElement {
  log.set('one', useMessage('msg.lines', { count: 1 }));
  log.set('two', useMessage('msg.lines', { count: 2 }));
  const format = useFormatMessage();
  log.set('title', format('msg.title'));
  log.set('unknown', format('option.from.the.server'));
  const french = useFormatMessage('fr');
  log.set('french', french('msg.title'));
  const regional = useFormatMessage('fr-CA');
  log.set('regional', regional('msg.title'));
  const unlisted = useFormatMessage('de');
  log.set('unlisted', unlisted('msg.title'));
  return <span />;
}

describe('messages and locale', () => {
  const originalIntl = Reflect.get(globalThis, 'Intl') as unknown;

  beforeAll(() => {
    // A host whose ICU data disagrees with the bundled registry: `PluralRules` puts every
    // count in `other`. If the library consulted it, 1 would render "1 lines".
    const hostile = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(hostile, 'PluralRules', {
      value: class {
        select(): string {
          return 'other';
        }
      },
    });
    Reflect.set(globalThis, 'Intl', hostile);
  });

  afterAll(() => {
    Reflect.set(globalThis, 'Intl', originalIntl);
  });

  it('takes the plural category from the bundled registry, not the host’s Intl', () => {
    const log = new Map<string, string>();
    render(
      <FormProvider compiled={MESSAGES} initialValues={{ f_open: 'x' }} access={MESSAGE_ACCESS}>
        <Messages log={log} />
      </FormProvider>,
    );
    // `en` puts 1 in `one`; the host's `PluralRules` would have said `other` for both.
    expect(log.get('one')).toBe('1 line');
    expect(log.get('two')).toBe('2 lines');
  });

  it('resolves a locale request and falls back to the document default', () => {
    const log = new Map<string, string>();
    render(
      <FormProvider compiled={MESSAGES} initialValues={{ f_open: 'x' }} access={MESSAGE_ACCESS}>
        <Messages log={log} />
      </FormProvider>,
    );
    expect(log.get('title')).toBe('Title');
    expect(log.get('french')).toBe('Titre');
    // A regional request resolves into the declared language it names.
    expect(log.get('regional')).toBe('Titre');
    // An undeclared request is not an error: the artifact's default answers it.
    expect(log.get('unlisted')).toBe('Title');
    // A key the catalogue does not declare renders as itself rather than throwing.
    expect(log.get('unknown')).toBe('option.from.the.server');
  });

  it('refuses an undeclared key through useMessage, the artifact’s strict path', () => {
    function Unknown(): ReactElement {
      // `useMessage` is only handed keys the artifact declared: a missing one is a compiler
      // bug, so it is refused rather than silently rendered as the key.
      useMessage('msg.absent');
      return <span />;
    }
    expect(() =>
      render(
        <FormProvider compiled={MESSAGES} initialValues={{ f_open: 'x' }} access={MESSAGE_ACCESS}>
          <Unknown />
        </FormProvider>,
      ),
    ).toThrow(/not in the catalogue/);
  });
});
