import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { RenderedForm, useNativeTheme } from '@azx-pbc/axiom-native';
import type { NativeTheme } from '@azx-pbc/axiom-native';
import { screenArtifact, screenValues, SCREEN_COLUMNS } from './screen';

/**
 * The scale screen, mounted through the real adapter.
 *
 * Five hundred fields in five sections, a twenty-row record and a thirty-thousand-item list, all
 * painted by `RenderedForm` — the same component every fixture uses. It is offered from the
 * application's picker so it is a screen a person can open, and the mounted-count test reads its
 * controls and rows from the rendered page rather than from the document that describes them.
 *
 * The two captions are the screen's own text, so they read the active palette: unstyled they
 * render black, which is unreadable in a dark scheme.
 */
export function ScaleScreen(): ReactElement {
  const active = useNativeTheme();
  const styles = useMemo(() => createStyles(active), [active]);
  return (
    <FormProvider
      compiled={screenArtifact()}
      initialValues={screenValues()}
      idFactory={seededIdFactory('bench_screen')}
      access={screenArtifact().fields.map((field) => ({
        fieldId: field.fieldId,
        access: 'read_write' as const,
      }))}
    >
      <View style={styles.screen} testID="scale-screen">
        <Text style={styles.text}>Scale screen</Text>
        <RenderedForm fields={screenArtifact().fields} translate={(key) => key} />
        <Text testID="scale-columns" style={styles.text}>
          {String(SCREEN_COLUMNS)}
        </Text>
      </View>
    </FormProvider>
  );
}

/** The screen's two styles, from the active palette. */
function createStyles(active: NativeTheme) {
  return StyleSheet.create({
    screen: { gap: active.space.small, padding: active.space.small },
    text: { fontSize: active.text.body, color: active.color.ink },
  });
}
