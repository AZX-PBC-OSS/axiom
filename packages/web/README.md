# @azx-pbc/axiom-web

Axiom's reference web renderer for React 19. One `<RenderedForm>` paints a compiled artifact's
layout tree and every control in `CONTROLS`, with the copy, host-action and theme contracts a host
fills in. It depends on `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime`, and peers on React.

## Install

```sh
pnpm add @azx-pbc/axiom-web @azx-pbc/axiom-react @azx-pbc/axiom-runtime react@^19 react-dom@^19
```

From a checkout, `pnpm install` links the workspace packages. The published package is ESM-only and
peers on React and `react-dom`.

The manifest states Node `>=24`; the renderer mounts wherever React 19 and a DOM run.

## Use

```tsx
import type { ReactElement } from 'react';
import { FormProvider } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import { FormCopyContext, HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';

declare const hostActions: HostActions;
declare const translate: (key: string) => string;

export function Page(props: {
  readonly compiled: CompiledSchema;
  readonly record: WireRecord;
  readonly access: readonly AccessEntry[];
}): ReactElement {
  const copy = formCopy('en');
  return (
    <HostActionsContext.Provider value={hostActions}>
      <FormCopyContext.Provider value={copy}>
        <FormProvider
          compiled={props.compiled}
          initialValues={props.record}
          access={props.access}
          valueDisplay={copy.display}
        >
          <RenderedForm fields={props.compiled.fields} translate={translate} />
        </FormProvider>
      </FormCopyContext.Provider>
    </HostActionsContext.Provider>
  );
}
```

`RenderedForm` paints the body; it has no submit button and no `onSubmit`. The host's bar calls
`useForm().handleSubmit(save)`, which performs the submit and returns the `Promise<void>` that
settles when it finishes, and the API that authorises the write is the host's. The deprecated
`submitHandler(save)` returns the same call as a thunk for a handler that is bound directly.
The two stylesheets are asset doors, imported where a bundler resolves CSS:
`@azx-pbc/axiom-web/tokens.css` and `@azx-pbc/axiom-web/styles.css`.

## The seams

- `ControlComponents` replaces one control, keyed by the closed `Control` union plus the two
  capture hints (`signature`, `media`). The adapter keeps the label, hint, error and wrapper.
- `LayoutComponents` replaces one container kind (`section`, `group`, `wizard`, `step`, `records`,
  `record`, `summary_card`, `heading`, `callout`, `divider`, `sop_block`, `error_summary`). The
  slot receives the adapter's own rendering as `children`, so it can wrap it or replace it.
- `FormCopy` (also exported as the earlier `HostCopy`) is the host's words for failures the
  artifact states no message key for, plus `display` for values whose wire spelling is not prose.
- `HostActions` supplies the capabilities the device cannot perform: a signature service, a media
  picker and a position reading.

`react-dom` is a peer because the form mounts in a browser tree; the renderer itself imports only
`react`, and never `react-dom`.

## Copy and locale

`FormCopyContext` **defaults to packaged English**: the context is created with
`formCopy(undefined)`, which returns the `en` catalogue. A tree under no provider therefore paints
English, not empty strings. `formCopy(locale)` carries all nine shipped languages (`en`, `es`,
`pt`, `fr`, `ar`, `de`, `it`, `ru` and `zh`); an unshipped locale falls back to English. Override
the provider with `formCopy(locale)` for those nine, or with your own full `FormCopy` object for
any other language. Arabic is a shipped right-to-left catalogue, so a host that declares `ar`
inherits its text and direction. `useFormCopy()` reads the value in force.
`FormCopy.display` is the port the provider passes as `valueDisplay`, because a boolean and a list
have no locale-neutral spelling. It also owns where a currency mark sits relative to the amount.

The `@azx-pbc/axiom-web/format` door carries the vendored locale mechanics for a host that
formats outside a control: `resolveLocale`, `formatDecimal`, `formatMoney`, `formatCivilDate`,
the digit policies and the bare `date-fns` calendar table the readout uses. The pickers read a
picker-only table that spreads those same objects and adds DayPicker's labels, so the two share
one `localize` source without making a readout-only host pay for the labels.
`formatMoney` returns the grouped amount and the currency code, never a symbol or a placement:
the copy layer's `FormCopy.display` writes the mark and its side, so an amount and its sentence
cannot disagree. No function on either door consults `Intl` or a host locale database.

The package's own modules are also clean of host formatters, but `react-day-picker` contains
`Intl` paths of its own: its month/year formatter uses `Intl.DateTimeFormat` for the year-first
locales, Chinese included. The picker overrides that caption and grid label with the vendored
month table, and `picker-locale.test.tsx` renders the Chinese calendar with
`Intl.DateTimeFormat` and `Intl.NumberFormat` stubbed to throw, so a dependency reintroducing the
call fails the suite rather than only escaping the dist scan.

## Server rendering

The renderer reads no DOM API during render, so `renderToString` works; `applyTheme` probes for
`document` and returns without touching a global when there is none. Element ids come from React's
`useId()` through `FormProvider`, so the server string and the browser's first render agree
(`src/__tests__/theme-ssr.test.ts` covers the theme call). Host option loaders start after mount, so
a server string is in the idle state and the first client paint may be `loading`; that is an update,
not a mismatch. Hydrate with the same artifact, record, access answer and locale that produced the
string.

## Testing

There are **no host-facing test utilities**: this package publishes no `./testing` door, no render
helper and no fixture. Test your own components with your own runner. `@azx-pbc/axiom-runtime/testing`
and `@azx-pbc/axiom-compiler/testing` exist for this repository's own suites and carry no host
compatibility guarantee.

## What the host implements

The package renders and formats; it does not store or transport. **The host implements** the
artifact and record stores, the draft store, the submit queue and retries, offline durability,
authentication and authorisation, file upload and media storage, and the signature service. The
`HostActions` you supply are the seams for the last two: the library never opens a file, uploads
bytes, keeps a copy, or calls `navigator.geolocation`.

## Unavailable options

An artifact can state that an option may not be chosen, and why: a declared `availableWhen`
condition, or a host page item marked `available: false`. The runtime decides that answer per code
and the renderer paints it once, so a `select`, a `radio` group, a `combobox` and a `multiselect`
(painted as a checkbox group by default) render the same choice list. `rank` and `timeslot` keep their own
affordance: a ranking is an order rather than a selection, and a timeslot page holds slot records
the runtime states no option code for. While any offered code may not be chosen, the field is
painted as the choice list of focusable `option` elements. An entry the record
refuses carries `aria-disabled="true"` and the sentence explaining why, named by its
`aria-describedby`, and never the HTML `disabled` attribute: it stays in the tab order, so its reason
can be read, and a press still calls the binding's `setValue`. An entry whose availability is not
decided yet stays operable and states its cause.

That write is the host's to judge. Pass `FormProvider`'s `onWriteProposed` to stage a refused choice
as a proposal instead of committing it, and answer with `applyProposal` or `discardProposal`. A
field-level refusal keeps its own answer: a read-only field paints the value and no affordance, and
a disabled one paints the list while no press reaches the session.

The list is `role="listbox"`, with `aria-multiselectable` for a multiple selection, and it keeps the
field's legend, description, failure and requirement. Focus moves with the arrow keys, `Home` and
`End`; `Enter` and `Space` press the focused entry. The class hooks are `.ax-choice-list` for the
group and `.ax-option` for an entry, with `data-option-state="unavailable"` or `"undetermined"` and
`aria-selected` stating the rest.

A host domain may arrive in pages. While the last resolved page states a `nextCursor`, the renderer
paints `FormCopy.loadMoreOptions()` under the control (`data-options-more`); the press asks the page
machine for one more page and the field re-reads the merged domain, so a code a later page refuses is
painted as unavailable exactly like one the first page refused. One page is in flight at a time, and
a page that rejects stops the action and states the failure rather than retrying it.

## Styles

`./tokens.css` is the token contract and `./styles.css` is the component sheet. A host with its own
design system keeps the `.ax-*` class hooks and state attributes and imports neither.
