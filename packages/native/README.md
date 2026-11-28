# @azx-pbc/axiom-native

Axiom's reference React Native renderer for React 19 and React Native (`>=0.78`, verified on 0.88). One `<RenderedForm>` paints a compiled artifact's layout tree and every control in `Control`, with nine-locale copy, runtime theming (`NativeThemeProvider` and `createNativeTheme`), control and layout override seams (`ControlComponents` and `LayoutComponents`), native accessibility projection, and typed capture action ports over `@azx-pbc/axiom-react` and `@azx-pbc/axiom-runtime`.

## Install

```sh
pnpm add @azx-pbc/axiom-native @azx-pbc/axiom-react @azx-pbc/axiom-runtime react@^19 react-native
```

From a checkout, `pnpm install` links the workspace packages. The published package is ESM-only and peers on `react` (`^19.0.0`), `react-native` (`>=0.78.0`), and optionally `expo` (`>=53.0.0`).

The manifest states Node `>=24`; the renderer targets React Native `>=0.78` on Hermes (ES2023) with zero `Intl` calls and zero DOM or Node imports.

## Use

```tsx
import type { ReactElement } from 'react';
import { FormProvider } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireRecord } from '@azx-pbc/axiom-runtime';
import {
  ErrorSummary,
  HostActionsContext,
  HostCopyContext,
  NativeThemeProvider,
  RenderedForm,
  createNativeTheme,
  hostCopy,
} from '@azx-pbc/axiom-native';
import type { ControlComponents, HostActions, LayoutComponents } from '@azx-pbc/axiom-native';

declare const hostActions: HostActions;
declare const translate: (key: string) => string;
declare const customControls: ControlComponents;
declare const customLayout: LayoutComponents;

const darkTheme = createNativeTheme({
  color: {
    background: '#101216',
    surface: '#1c2026',
    ink: '#f5f7fa',
    muted: '#9aa4b2',
    border: '#323842',
    accent: '#4dabf7',
  },
});

export function Screen(props: {
  readonly compiled: CompiledSchema;
  readonly record: WireRecord;
  readonly access: readonly AccessEntry[];
}): ReactElement {
  const copy = hostCopy('en');
  return (
    <NativeThemeProvider theme={darkTheme}>
      <HostActionsContext.Provider value={hostActions}>
        <HostCopyContext.Provider value={copy}>
          <FormProvider
            compiled={props.compiled}
            initialValues={props.record}
            access={props.access}
            valueDisplay={copy.display}
          >
            <ErrorSummary fields={props.compiled.fields} translate={translate} />
            <RenderedForm
              fields={props.compiled.fields}
              translate={translate}
              components={customControls}
              layout={customLayout}
            />
          </FormProvider>
        </HostCopyContext.Provider>
      </HostActionsContext.Provider>
    </NativeThemeProvider>
  );
}
```

## Subpath doors

- `@azx-pbc/axiom-native` exports the React Native components (`RenderedForm`, `LayoutTree`, `ErrorSummary`, `Control`, `NativeConfigurator`), runtime theming (`theme`, `createNativeTheme`, `NativeThemeContext`, `NativeThemeProvider`, `useNativeTheme`), override seams (`ControlComponentsContext`, `useControlComponents`, `LayoutComponentsContext`, `useLayoutComponents`), copy, host action ports, and native accessibility projection.
- `@azx-pbc/axiom-native/copy` exports the nine-locale copy catalogue (`HOST_COPY_LOCALES`, `hostCopy`, `HostCopyContext`, `useHostCopy`) without importing `react-native`.
- `@azx-pbc/axiom-native/projection` exports the pure accessibility and column-width projector (`toNativeProps`, `columnStyle`, `controlA11yProps`) without importing `react-native`.

## The seams

- **Runtime theming:** `theme` exposes the default light color, spacing, radius, touch-target (`44pt`), typography, and weight tokens. `createNativeTheme(overrides?, base?)` builds a complete merged `NativeTheme` without mutating `theme` or `base`, `NativeThemeProvider` composes partial overrides over any parent theme context, and `useNativeTheme()` reads the active tokens inside controls, containers, and host overrides.
- **Control overrides:** `ControlComponents` (supplied via `ControlComponentsContext.Provider` or the `components` prop on `RenderedForm` / `LayoutTree`) replaces individual control entries while keeping `<Control>`'s label, hint, withheld notice, and error banner intact. Custom controls receive `ControlComponentProps` (`node`, `field`, `translate`, `a11y`, `theme`, `value`, `setValue`, `trySetValue`, `error`, `required`, `disabled`, `readOnly`, `mayWrite`, `options`, `constraints`).
- **Layout container overrides:** `LayoutComponents` (supplied via `LayoutComponentsContext.Provider` or the `layout` prop on `RenderedForm` / `LayoutTree`) wraps or replaces any non-field container (`section`, `group`, `wizard`, `step`, `records`, `record`, `summary_card`, `heading`, `callout`, `divider`, `sop_block`, `error_summary`) with `LayoutSlotProps` (`node`, `translate`, `level`, `children`, `theme`).
- **Host copy:** `HostCopy` carries nine shipped languages (`en`, `es`, `pt`, `fr`, `ar`, `de`, `it`, `ru`, and `zh`), falling back to English for an unshipped locale. `HostCopy.display` formats booleans and lists for `FormProvider`'s `valueDisplay`.
- **Host actions:** `HostActions` supplies device capabilities the renderer does not own: `captureSignature`, `captureMedia`, `mediaSrc`, and `capturePosition`. Without a capability supplied, its control paints the recorded value read-only rather than offering an action that could only fail.
- **Confirmation journey:** `NativeConfigurator` and `useConfirmationStage` mount the inline confirmation journey when a document declares option availability or rule alternatives.

## What the host implements

The package renders forms and projects accessibility props; it does not store or transport data. The host owns artifact and dataset storage, draft persistence, submission queuing, authentication, file upload and media storage, signature ceremonies, and location permissions. See [`docs/integration/react-native.md`](https://github.com/AZX-PBC-OSS/axiom/blob/main/docs/integration/react-native.md) for the full React Native integration guide.
