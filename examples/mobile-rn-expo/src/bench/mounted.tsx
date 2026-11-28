import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { RenderedForm } from '@azx-pbc/axiom-native';
import { screenArtifact, screenValues, SCREEN_COLUMNS } from './screen';

/**
 * The scale screen, mounted through the real adapter.
 *
 * Five hundred fields in five sections, a twenty-row record and a thirty-thousand-item list, all
 * painted by `RenderedForm` — the same component every fixture uses. It is offered from the
 * application's picker so it is a screen a person can open, and the mounted-count test reads its
 * controls and rows from the rendered page rather than from the document that describes them.
 */
export function ScaleScreen(): ReactElement {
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
        <Text>Scale screen</Text>
        <RenderedForm fields={screenArtifact().fields} translate={(key) => key} />
        <Text testID="scale-columns">{String(SCREEN_COLUMNS)}</Text>
      </View>
    </FormProvider>
  );
}

const styles = StyleSheet.create({ screen: { gap: 8, padding: 8 } });
