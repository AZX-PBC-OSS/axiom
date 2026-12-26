# @azx-pbc/axiom-web

Axiom's drop-in React 19 web renderer. `<RenderedForm>` renders a compiled schema's layout tree and every built-in control in `CONTROLS`, complete with nine-locale copy, CSS design tokens, runtime theming, media/signature capture panels, and override hooks for custom controls and containers. It builds on `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime` and requires React 19.

## Install

```sh
pnpm add @azx-pbc/axiom-web @azx-pbc/axiom-react @azx-pbc/axiom-runtime react@^19 react-dom@^19
```

The package is ESM-only, targets Node `>=24` for tooling, and lists `react@^19.0.0` and `react-dom@^19.0.0` as peer dependencies.

## Quickstart

Import the token and component stylesheets once at your app's entry point, wrap the form in `FormProvider`, and pass a formatter from `useFormatMessage`:

```tsx
import '@azx-pbc/axiom-web/tokens.css';
import '@azx-pbc/axiom-web/styles.css';

import type { ReactElement } from 'react';
import { FormProvider, useFormatMessage } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import {
  FormCopyContext,
  HostActionsContext,
  ErrorSummary,
  RenderedForm,
  formCopy,
} from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';

declare const hostActions: HostActions;

function FormBody(): ReactElement {
  const translate = useFormatMessage('en');
  // Both read the declarations the session was opened with, so the host threads no `fields` prop.
  return (
    <>
      <ErrorSummary translate={translate} />
      <RenderedForm translate={translate} />
    </>
  );
}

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
          <FormBody />
        </FormProvider>
      </FormCopyContext.Provider>
    </HostActionsContext.Provider>
  );
}
```

`RenderedForm` renders only the form body (no built-in submit button or `<form>` transport). Connect your submit button to `useForm().handleSubmit(save)`, which checks readiness and resolves when your save callback completes.

`ErrorSummary` is the companion to `RenderedForm`. Mount it above the form: it announces blocking failures as an alert once a failure is decided, links each item to its control, includes any host-stated `extraItems`, and moves focus to the first invalid control (or the summary itself) after a refused submit. A custom `LayoutTree` composition that includes an `error_summary` node already paints a summary inside the tree; mount only one, and note that the layout node alone does not perform the refused-submit focus handoff.

Both components take `fields` optionally. Omit it and each reads `useFormFields()` from the enclosing session, which is what lets the same markup render a compiled deployment and a draft mounted through `<PreviewFormProvider>`. Pass `fields` explicitly when your host holds a declaration array of its own; the prop still wins.

## Key exports

- **Form rendering**: `RenderedForm`, `LayoutTree` (renders the layout tree directly inside custom page chrome), and `ErrorSummary` (accessible jump-link list of blocking errors).
- **Render-error fallback**: `renderWebFormError` is the localized alert `RenderedForm` installs when the enclosing `FormProvider` states no `renderError` of its own; pass it explicitly to `FormProvider renderError` for a Web host painting a subtree outside `<RenderedForm>`.
- **Theming**: `applyTheme(root?, options)` sets color scheme (`light`, `dark`, `auto`), density, and validated token overrides on any subtree (returning `skipped` during SSR when no root exists). `scheme` defaults to `'auto'`, which sets `data-ax-scheme="auto"` (`color-scheme: light dark`, with the sheet's dark token values under `prefers-color-scheme: dark`): a host applying a token-only light palette passes `scheme: 'light'` explicitly so native user-agent controls stay light on dark-mode devices, while `<ThemeScope>` inherits the enclosing scheme when its `scheme` prop is omitted. A token may be a literal or a reference to your own custom property, such as `'--ax-accent': 'var(--ui-primary)'` or `'--ax-radius-md': 'var(--ui-radius, 0.5rem)'`; the reference grammar rejects nesting, delimiters, invalid fallbacks, and cycles. `clearTheme(root?)` unwinds the axis attributes, controlled token overrides, and brand accent roles Axiom wrote on a target, restoring prior host values (or removing attributes/properties that were absent), preserving any values the host wrote after `applyTheme` or `applyBrandAccent`, and acting as a safe no-op for `null` or SSR without `document`. `ThemeScope` provides the same controlled contract as a scoped React element. `applyBrandAccent(root, brand)` applies a brand palette only when every text-bearing pair meets at least 4.5:1 contrast.
- **Media lines**: `mediaLine` and `mediaDisplayLine` state a reference's host-supplied name, friendly type, and human size. The closed `media_ref` wire shape carries no display name, so a stored reference shows only the type and size: the internal storage `id` never reaches visible text, a `title`, or an accessible label. A reference your app names before it crosses the wire shows that name; the stored record itself cannot carry one.
- **Countries**: `ALPHA2_COUNTRY_CODES` is the frozen, alphabetically sorted ISO 3166-1 alpha-2 table the reference address control offers, for a custom address control that does not want to restate it.
- **Addresses**: the built-in `address` control and `FormCopy.display` both treat `postalCode` as optional, matching the wire shape `{ line1, line2?, city, region?, postalCode?, country }`. An address with no postal code commits a record without the key, and the postal code input is never marked required even when the enclosing field is; a country that issues no postal code therefore does not block the form.
- **Capture panels**: `MediaCapture` and `SignatureCapture` provide interactive browser capture UI that emits typed metadata while keeping file uploads and binary storage in your app.
- **Inline audio playback**: when you supply a preview URI through `HostActions.mediaSrc`, audio references (`audio/*`) render an inline `<audio controls>` player so recordings play back in place. A recording the browser cannot decode is replaced by the neutral type glyph and a link to the same URL, so a missing codec never leaves a silent control. A `media_ref[]` list keys its rows by the session's own row identity, so attaching or removing one file leaves the players of the others mounted and whatever was playing keeps playing. That also holds when the list holds the same reference twice and only one of them is removed.
- **Scheduling helpers**: `ScheduleField`, `SchedulePicker`, `slotOf`, and `rangeLabel` render `timeslot` fields and format civil slot ranges deterministically. `isTimeslotValue` is `@azx-pbc/axiom-runtime`'s canonical guard, re-exported rather than restated: it answers `true` only for a slot the wire would accept, so a host page offering an impossible civil date, a non-canonical instant, an empty or reversed range, an undeclared member, or a non-plain record offers nothing a reader can book.
- **Formatting subpath (`@azx-pbc/axiom-web/format`)**: `resolveLocale`, `formatDecimal`, `formatMoney`, `formatCivilDate`, and digit policies backed by bundled locale tables with zero `Intl` calls.
- **Offline storage subpath (`@azx-pbc/axiom-web/offline`)**: `openIndexedDbOfflineStore` returns a `ClosableOfflineStore` over the browser's IndexedDB for the `@azx-pbc/axiom-runtime/cache` contract: artifact and dataset pins, drafts, sealed reports, and a claim-safe submission queue. Pass the `IDBFactory` your host owns, so the door works in a tab, a worker, or a test. The module imports no React, renderer, stylesheet or locale table. See [Offline IndexedDB store](https://azx-pbc-oss.github.io/axiom/integration/offline-indexeddb/).
- **Stylesheets**: `@azx-pbc/axiom-web/tokens.css` (CSS custom properties) and `@azx-pbc/axiom-web/styles.css` (component rules using `.ax-*` classes).

## Customizing controls and containers

- `ControlComponents`: Replace individual controls by key from the `Control` union plus capture hints (`signature`, `media`) while keeping built-in labels, hints, error messages, and wrappers.
- `LayoutComponents`: Wrap or replace layout containers (`section`, `group`, `wizard`, `step`, `records`, `record`, `summary_card`, `heading`, `callout`, `divider`, `sop_block`, `error_summary`).
- `FormCopy` (also exported as `HostCopy`): Supply localized UI strings for engine-level errors and `display` formatters for booleans, lists, and currency placement.
- `HostActions`: Provide device and backend callbacks for signature signing, media picking/upload, barcode scanning, and geolocation. Capture requests (`MediaCaptureRequest`, `SignatureCaptureRequest`, `BarcodeScanRequest`, `PositionCaptureRequest`) forward `label` and, inside repeating records, `rowKey`. Each request also carries an optional `signal`: register an `'abort'` listener, check `signal?.aborted` before opening a camera, scanner, signing dialog or permission prompt, close the foreground UI or release the hardware when it fires, and remove the listener on every exit. The signal aborts when the control leaves the page or when the record resets; a normal answer never aborts it, and a host that ignores the member keeps working because the renderer still drops a late answer. An editable `barcode` binding renders a manual text entry; supplying the optional `scanBarcode` callback adds a scan button beside it that commits the decoded code, treats `undefined` or an empty string as a cancel, and shows localized failure copy if the scan throws.

## Copy and locales

`FormCopyContext` defaults to bundled English (`formCopy(undefined)`). Built-in catalogues ship for nine locales (`en`, `es`, `pt`, `fr`, `ar`, `de`, `it`, `ru`, and `zh`), including full RTL copy and direction for Arabic. Call `formCopy(locale)` for those nine locales, or pass your own `FormCopy` object for additional languages.

The package provides three copy composition shapes, so a host pays for the languages it can render:

- `@azx-pbc/axiom-web/copy` is the aggregate: `FORM_COPY_LOCALES`, `FormCopyContext`, `formCopy(locale, projectTimeslot?)`, `useFormCopy` and `useHostCopy`. It reaches all nine catalogues, so take it when the page resolves its language at runtime.
- One door per language (`./copy/en`, `./copy/es`, `./copy/pt`, `./copy/fr`, `./copy/ar`, `./copy/de`, `./copy/it`, `./copy/ru`, `./copy/zh`) publishes `formCopy(projectTimeslot?)`, `createFormCopy(options?)` and that language's `countryNames`. Each door isolates one sentence catalogue, one `date-fns` calendar and one region table, while small shared value and media formatting tables remain shared. `formCopy()` is the aggregate door's own catalogue for that language, so the two spellings are one object.
- `createFormCopy()` is the opt-out for a form with no address field: it composes a fresh catalogue with no region table, which lets a bundler drop `format/country-names/<locale>.js` entirely, and a country code it cannot name is painted as its code. Pass `{ countryNames }` to supply your own table. Any catalogue carrying a shipped unprojected `display` port (including `createFormCopy()` and `{ ...formCopy('de'), ... }`) follows `FormProvider`'s `projectTimeslot` clock while keeping host overrides, while a custom `display` function or a catalogue already bound to a clock stays as written.

Importing `RenderedForm` from the package root does not reach the aggregate or the eight other `FormCopy` catalogues: the renderer reads `FormCopyContext` and formats through the shipped English catalogue, and the root's `formCopy` re-export is the only edge to the aggregate.

The `valueDisplay` prop on `FormProvider` or `<PreviewFormProvider>` is the host's own value formatter. It answers first wherever a control paints a value, and for an offered option label it answers immediately after the artifact's own translated `labelKey`: `SchedulePicker`, the choice and readout controls (through `renderValueText` and `renderFieldText`), and every control whose static display goes through the composed port. `FormCopy.display` answers next, and a `timeslot` no host formatter labelled is named by its UTC window. That ordering is why a host with a zone-aware service label states it once on the provider instead of cloning `FormCopyContext` to reach the scheduler, and a host that provides no `valueDisplay` still gets the shipped catalogue.

Display formatting on both `.` and `@azx-pbc/axiom-web/format` reads bundled locale tables with zero `Intl` calls, including inside date pickers. That keeps formatted strings identical across Node, browsers, and Hermes.

## Server rendering

`@azx-pbc/axiom-web` avoids DOM APIs during import and render, so `renderToString` works cleanly on the server. `applyTheme` checks for `document` before running. Element ids come from React's `useId()` via `FormProvider`, keeping server HTML and client hydration aligned. Hydrate with the same compiled artifact, initial record, access overlay or entries, and locale used on the server. Async option loaders start after mount.

## Unavailable options and pagination

When an option is disabled by `availableWhen` or marked `available: false` by an async loader, `select`, `radio`, `combobox`, and `multiselect` render an accessible `role="listbox"` (`.ax-choice-list` and `.ax-option`). Unavailable options receive `aria-disabled="true"`, stay focusable so keyboard and screen-reader users can inspect the reason via `aria-describedby`, and trigger `FormProvider`'s `onWriteProposed` confirmation flow when configured.

For paginated option sources, controls render a load-more button (`FormCopy.loadMoreOptions()`, `data-options-more`) whenever the latest page includes a `nextCursor`, fetching and merging the next page on click.

## What your app owns

`@azx-pbc/axiom-web` renders controls and formats values. Your application owns artifact distribution and record retention policy, submission transport and retries, authentication and authorization, blob storage and file uploads, signature verification services, and the choice of durable medium: the browser store ships on `./offline`, and the SQLite store for Expo devices and Node services ships on `@azx-pbc/axiom-runtime/offline-sqlite`.

## Links

- [Documentation home](https://azx-pbc-oss.github.io/axiom/)
- [Host a form guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/host-a-form.md)
- [Custom components guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/custom-components.md)
- [`@azx-pbc/axiom-react`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/react/README.md): headless React 19 hooks
- [Web example app](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/web)
