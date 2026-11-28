// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { memo } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessEntry } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import type { PublishTrace } from '@azx-pbc/axiom-react';
import { FormStore } from '../form-store.js';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';

afterEach(cleanup);

/**
 * A host that computes its declarative inputs inline — `access={resolveAccess(state)}`,
 * `env={{ recordDate }}` — hands the provider a fresh object on every render that states the
 * same answer. The session has to recognise that the answer did not move: re-opening the engine
 * evaluates the whole record again, and a new session identity re-renders every control.
 */

/** The fixture's projection, rebuilt entry by entry, as a host's resolver would. */
function freshAccess(): readonly AccessEntry[] {
  return ACCESS.map((entry) => ({ ...entry }));
}

describe('a fresh but equal input on every render', () => {
  it('reuses the open engine and the candidate the committed session holds', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: INITIAL_VALUES,
        access: freshAccess(),
      },
      'test',
    );

    const first = store.preview({ access: freshAccess() });
    const second = store.preview({ access: freshAccess() });

    expect(second.engine).toBe(first.engine);
    expect(second).toBe(first);
    // A derivation of the second read answers from the same committed state.
    expect(store.getCandidateFieldProps(second, 'f_a')).toBe(
      store.getCandidateFieldProps(first, 'f_a'),
    );
  });

  it('re-renders no consumer and publishes nothing when the host re-renders inline', () => {
    let renders = 0;
    const traces: PublishTrace[] = [];

    const Consumer = memo(function Consumer(): ReactElement {
      renders += 1;
      const field = useField('f_a');
      return <span data-testid="value">{typeof field.value === 'string' ? field.value : ''}</span>;
    });

    function Host({ access }: { readonly access: readonly AccessEntry[] }): ReactElement {
      return (
        <FormProvider
          compiled={SCHEMA}
          initialValues={INITIAL_VALUES}
          access={access}
          onPublish={(trace) => {
            traces.push(trace);
          }}
        >
          <Consumer />
        </FormProvider>
      );
    }

    const { rerender } = render(<Host access={freshAccess()} />);
    expect(renders).toBe(1);
    expect(traces).toHaveLength(0);

    rerender(<Host access={freshAccess()} />);

    expect(renders).toBe(1);
    expect(traces).toHaveLength(0);
  });

  it('still re-opens when a member of the projection actually moved', () => {
    const store = new FormStore(
      {
        compiled: SCHEMA,
        initialValues: INITIAL_VALUES,
        access: freshAccess(),
      },
      'test',
    );
    const before = store.preview({ access: freshAccess() });

    const narrowed = ACCESS.map(
      (entry): AccessEntry =>
        entry.fieldId === 'f_a' ? { fieldId: 'f_a', access: 'read_only' } : { ...entry },
    );
    const next = store.preview({ access: narrowed });
    expect(next.engine).not.toBe(before.engine);

    store.configure({ access: narrowed });
    expect(store.getFieldProps('f_a').access).toBe('read_only');
  });
});
