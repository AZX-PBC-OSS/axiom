# @azx-pbc/axiom-web

Axiom's reference web renderer for React 19. `<RenderedForm>` paints a compiled artifact's layout
tree and every control in `CONTROLS`, with nine-locale copy, CSS design tokens, runtime theming,
capture panels, and override seams for controls and containers. It depends on `@azx-pbc/axiom-react`
and `@azx-pbc/axiom-runtime`, and peers on React 19.

## Install

```sh
pnpm add @azx-pbc/axiom-web @azx-pbc/axiom-react @azx-pbc/axiom-runtime react@^19 react-dom@^19
```

The package is ESM-only, targets Node `>=24` for tooling, and peers on `react@^19.0.0` and
`react-dom@^19.0.0`.

## Quickstart

Import the token and component stylesheets once at your application entry point, wrap your form in
`FormProvider`, and pass a formatter from `useFormatMessage`:

```tsx
import '@azx-pbc/axiom-web/tokens.css';
import '@azx-pbc/axiom-web/styles.css';

import type { ReactElement } from 'react';
import { FormProvider, useFormatMessage } from '@azx-pbc/axiom-react';
import type {
  AccessEntry,
  CompiledField,
  CompiledSchema,
  WireRecord,
} from '@azx-pbc/axiom-runtime';
import { FormCopyContext, HostActionsContext, RenderedForm, formCopy } from '@azx-pbc/axiom-web';
import type { HostActions } from '@azx-pbc/axiom-web';

declare const hostActions: HostActions;

function FormBody(props: { readonly fields: readonly CompiledField[] }): ReactElement {
  const translate = useFormatMessage('en');
  return <RenderedForm fields={props.fields} translate={translate} />;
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
          <FormBody fields={props.compiled.fields} />
        </FormProvider>
      </FormCopyContext.Provider>
    </HostActionsContext.Provider>
  );
}
```

`RenderedForm` paints the form body without its own submit button or `<form>` transport. Wire your
submit bar to `useForm().handleSubmit(save)`, which validates readiness and resolves when your save
callback completes.

## Key exports

- **Form rendering:** `RenderedForm`, `LayoutTree` (renders the projected layout tree directly for
  custom page chrome), and `ErrorSummary` (accessible jump-link summary of blocking errors).
- **Theming:** `applyTheme(options)` sets color scheme (`light`, `dark`, `system`) and density
  attributes on the document root (safe no-op during SSR); `applyBrandAccent(accent)` derives an
  accessible brand accent palette and enforces at least 4.5:1 contrast.
- **Capture panels:** `MediaCapture` and `SignatureCapture` provide interactive browser media and
  signature capture surfaces that emit typed metadata without uploading or storing raw bytes.
- **Scheduling helpers:** `ScheduleField`, `SchedulePicker`, `slotOf`, and `rangeLabel` render
  `timeslot` fields and format civil slot ranges deterministically.
- **Formatting subpath (`@azx-pbc/axiom-web/format`):** `resolveLocale`, `formatDecimal`,
  `formatMoney`, `formatCivilDate`, and digit policies using bundled locale tables with zero `Intl`
  calls.
- **Stylesheets:** `@azx-pbc/axiom-web/tokens.css` (CSS custom properties) and
  `@azx-pbc/axiom-web/styles.css` (component styles using `.ax-*` hooks).

## Extension seams

- `ControlComponents` replaces individual controls by key from the closed `Control` union plus
  capture hints (`signature`, `media`) while preserving labels, hints, error text, and wrappers.
- `LayoutComponents` wraps or replaces container kinds (`section`, `group`, `wizard`, `step`,
  `records`, `record`, `summary_card`, `heading`, `callout`, `divider`, `sop_block`,
  `error_summary`).
- `FormCopy` (also exported as `HostCopy`) supplies localized UI copy for engine-level errors and
  `display` formatters for booleans, lists, and currency placement.
- `HostActions` supplies device and backend capabilities the renderer does not own: signature
  signing, media picking/upload, and geolocation.

## Copy and locale

`FormCopyContext` defaults to packaged English (`formCopy(undefined)`). Built-in catalogues ship for
nine locales (`en`, `es`, `pt`, `fr`, `ar`, `de`, `it`, `ru`, and `zh`), with Arabic providing full
RTL copy and direction. Pass `formCopy(locale)` for those nine languages or supply your own
`FormCopy` object for additional locales.

Display formatting on both `.` and `@azx-pbc/axiom-web/format` uses bundled locale tables and never
reads the host's `Intl` APIs, including inside date pickers, so formatted strings stay identical
across Node, browsers, and Hermes.

## Server rendering

The renderer reads no DOM APIs during import or render, so `renderToString` works without a DOM.
`applyTheme` checks for `document` and returns without side effects on the server. Element ids come
from React's `useId()` via `FormProvider`, keeping server HTML and client hydration aligned. Hydrate
with the same compiled artifact, initial record, access overlay/entries, and locale used on the
server; async option loaders start after mount.

## Unavailable options and paging

When an option is refused by an `availableWhen` condition or marked `available: false` by a host
loader, `select`, `radio`, `combobox`, and `multiselect` render an accessible `role="listbox"`
(`.ax-choice-list` / `.ax-option`). Unavailable options carry `aria-disabled="true"`, stay in the
keyboard tab order so users can read the refusal reason via `aria-describedby`, and trigger
`FormProvider`'s `onWriteProposed` confirmation flow if configured.

For paginated host option sources, when the latest page includes a `nextCursor`, the control renders
a load-more button (`FormCopy.loadMoreOptions()`, `data-options-more`) that fetches and merges the
next page.

## What the host implements

`@azx-pbc/axiom-web` renders controls and formats values; your application owns artifact and record
storage, draft persistence, submission transport and retries, authentication and authorization, blob
storage and file uploads, and signature verification services.

## Links

- [Documentation home](https://azx-pbc-oss.github.io/axiom/)
- [Host a form guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/host-a-form.md)
- [Custom components guide](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/custom-components.md)
- [`@azx-pbc/axiom-react`](https://github.com/AZX-PBC-OSS/axiom/blob/main/packages/react/README.md) — headless React 19 hooks
- [Web example app](https://github.com/AZX-PBC-OSS/axiom/tree/main/examples/web)
