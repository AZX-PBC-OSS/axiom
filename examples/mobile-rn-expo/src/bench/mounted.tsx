import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  RenderedForm,
  nativeDefer,
  renderNativeFormError,
  useHostCopy,
  useNativeTheme,
} from '@azx-pbc/axiom-native';
import type { NativeTheme } from '@azx-pbc/axiom-native';
import { editableAccess } from '../form-config';
import { screenArtifact, screenValues } from './screen';

/** The documents one mounted scale screen paints, built once per mount. */
interface ScaleDocuments {
  readonly artifact: CompiledSchema;
  readonly values: Readonly<Record<string, WireValue>>;
  readonly access: readonly AccessEntry[];
}

/**
 * The scale screen, mounted through the real adapter.
 *
 * Five hundred fields in five sections, a twenty-row record and a thirty-thousand-item list, all
 * painted by `RenderedForm`, the same component every fixture uses. It is offered from the
 * application's picker so it is a screen a person can open, and the mounted-count test reads its
 * controls and rows from the rendered page rather than from the document that describes them.
 *
 * The documents are built once per mount. `FormProvider` treats its `compiled` artifact as the
 * session's identity and refuses a provider handed a different object, so rebuilding the artifact
 * on every render would make an ordinary width change or rotation throw; building the document
 * once also keeps the benchmark honest, because the 30,000-item list is a cost of opening the
 * screen rather than a cost of re-rendering it.
 */
export function ScaleScreen(): ReactElement {
  const active = useNativeTheme();
  const copy = useHostCopy();
  const styles = useMemo(() => createStyles(active), [active]);
  const documents = useMemo(() => scaleDocuments(), []);
  return (
    <FormProvider
      compiled={documents.artifact}
      initialValues={documents.values}
      idFactory={seededIdFactory('bench_screen')}
      access={documents.access}
      valueDisplay={copy.display}
      renderError={renderNativeFormError}
      defer={nativeDefer}
    >
      <View style={styles.screen} testID="scale-screen">
        <Text style={styles.text}>Scale screen</Text>
        <RenderedForm fields={documents.artifact.fields} translate={(key) => key} />
      </View>
    </FormProvider>
  );
}

/** The screen's document, its record and the access a screen that means to be editable states. */
function scaleDocuments(): ScaleDocuments {
  const artifact = screenArtifact();
  return {
    artifact,
    values: screenValues(),
    access: editableAccess(artifact),
  };
}

/** The screen's two styles, from the active palette. */
function createStyles(active: NativeTheme) {
  return StyleSheet.create({
    screen: { gap: active.space.small, padding: active.space.small },
    text: { fontSize: active.text.body, color: active.color.ink },
  });
}
