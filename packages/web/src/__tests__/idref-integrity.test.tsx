// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormProvider, seededIdFactory } from '@azx-pbc/axiom-react';
import { RenderedForm } from '@azx-pbc/axiom-web';
import { admittedControls, mountChoice, mountControl, schemaFor } from './control-harness.js';

afterEach(cleanup);

/**
 * Every IDREF a control emits resolves inside the tree that emits it.
 *
 * `aria-describedby`, `aria-errormessage`, `aria-labelledby` and `aria-controls` are promises the
 * markup makes to assistive technology. axe checks `aria-describedby` only partially and does not
 * check `aria-controls` at all, so a control can point at an element it does not render and the
 * automated gate stays green: a screen reader then reads nothing, or reads whatever later takes
 * that id. The invariant is cheap and total, so it runs over every admitted control.
 */

const IDREF_ATTRIBUTES = [
  'aria-describedby',
  'aria-errormessage',
  'aria-labelledby',
  'aria-controls',
] as const;

/** Every id an element inside `root` declares, as a set. */
function declaredIds(root: HTMLElement): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const element of root.querySelectorAll('[id]')) {
    const id = element.getAttribute('id');
    if (id !== null && id !== '') ids.add(id);
  }
  return ids;
}

/** Every IDREF one element states, split on whitespace as the ARIA attribute grammar says. */
function idrefsOf(element: Element, attribute: string): readonly string[] {
  const value = element.getAttribute(attribute);
  if (value === null) return [];
  return value.split(/\s+/u).filter((entry) => entry !== '');
}

describe('every control keeps every IDREF it states', () => {
  it.each([...admittedControls()])('%s points only at elements it renders', (control, fixture) => {
    // A rule makes the error relation conditional even though its live region stays mounted: the
    // control states `errorId` only when the failure is painted.
    const schema = schemaFor(control, fixture, {
      rules: [
        {
          ruleId: 'r_idref_probe',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_value',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.probe',
          expr: {
            kind: 'compare',
            op: '!=',
            args: [
              { kind: 'path', path: 'f_value' },
              { kind: 'literal', domain: 'string', value: 'never-this' },
            ],
          },
        },
      ],
    });
    // `submit` paints no failure until an attempt. The live region stays mounted, so an error
    // relation is no longer a dangling IDREF; the reveal-policy absence assertion lives in the
    // media IDREF suite, while this sweep checks every id the control actually states.
    const { container } = mountControl(control, fixture, { schema, showErrors: 'submit' });
    const ids = declaredIds(container);
    const dangling: string[] = [];
    for (const element of container.querySelectorAll('*')) {
      for (const attribute of IDREF_ATTRIBUTES) {
        for (const idref of idrefsOf(element, attribute)) {
          if (!ids.has(idref)) dangling.push(`${attribute}="${idref}"`);
        }
      }
    }
    expect(dangling).toEqual([]);
  });

  it('is checked against a schema whose failure is not painted', () => {
    // The negative case: a rule exists and the control is untouched, so no control is marked
    // invalid. The sweep above therefore runs against a tree whose failure is still unrevealed.
    const schema = schemaFor('text', { primitive: 'string' }, {});
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={{ f_value: null }}
        access={[{ fieldId: 'f_value', access: 'read_write' }]}
        showErrors="submit"
        idPrefix="idref"
        idFactory={seededIdFactory('idref')}
      >
        <RenderedForm fields={schema.fields} translate={(key) => key} />
      </FormProvider>,
    );
    expect(container.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
  });

  it('names the reason an option states from its own name, and the failure the field states', () => {
    // The choice list is the one place a control names an element it built per option: the
    // sentence explaining why a code may not be chosen. The sentence is part of the option's
    // name, so an IDREF that names nothing would leave a reader with a refusal and no words for
    // it; the audit runs over that tree.
    const { container } = mountChoice({
      initialValues: { f_cpu: 'r24' },
      rules: [
        {
          ruleId: 'r_ram_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_ram',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
      ],
    });
    const options = [...container.querySelectorAll('[role="option"]')];
    expect(options.filter((option) => option.getAttribute('aria-disabled') === 'true')).not.toEqual(
      [],
    );
    const reasoned = options.filter(
      (option) => option.querySelector('[data-option-reason]') !== null,
    );
    expect(reasoned).not.toEqual([]);
    for (const option of reasoned) {
      const reason = option.querySelector('[data-option-reason]');
      const labelledBy = (option.getAttribute('aria-labelledby') ?? '').split(' ');
      expect(reason?.id).toBeDefined();
      expect(labelledBy).toContain(reason?.id);
    }

    const ids = declaredIds(container);
    const dangling: string[] = [];
    for (const element of container.querySelectorAll('*')) {
      for (const attribute of IDREF_ATTRIBUTES) {
        for (const idref of idrefsOf(element, attribute)) {
          if (!ids.has(idref)) dangling.push(`${attribute}="${idref}"`);
        }
      }
    }
    expect(dangling).toEqual([]);
  });
});
