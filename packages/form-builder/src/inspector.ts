import type { FieldPrimitiveSpec } from '@azx-pbc/axiom-builder';

/**
 * The vocabulary a host's inspector speaks.
 *
 * The inspector pane itself is the host's: this package ships the rule and reference surfaces and
 * the vocabulary around them, not a skin, so the selected-row rail in the reference Studio is a
 * host component and every edit it makes crosses into the store through the union below. Keeping
 * the union here — beside the rule editor that also edits a field's validation — is what lets two
 * different panes state one intent without either owning the store.
 *
 * Both draft types carry the `Palette` prefix because that is the name they were published under
 * while the palette was a component of this package; a host imports them by that name, so the
 * prefix stays even though the palette no longer ships. Renaming a published type is a break with
 * no benefit to the reader of a `change.draft`.
 */

/** One table column a host's inspector holds before it states the declaration. */
export type PaletteColumnType = 'text' | 'number' | 'money' | 'date' | 'boolean';

/** One table column the inspector holds. */
export interface PaletteColumnDraft {
  readonly name: string;
  readonly type: PaletteColumnType;
}

/** The comparison operators an inspector's validation row offers. */
export type PaletteValidationOperator =
  | 'is_empty'
  | 'is_not_empty'
  | 'equals'
  | 'not_equals'
  | 'greater_than'
  | 'less_than'
  | 'greater_or_equal'
  | 'less_or_equal'
  | 'contains'
  | 'starts_with'
  | 'ends_with'
  | 'one_of'
  | 'not_one_of'
  | 'matches_pattern'
  | 'between';

/** A validation the inspector hands to its host, with one message per declared locale. */
export interface PaletteValidationDraft {
  readonly fieldId: string;
  readonly operator: PaletteValidationOperator;
  /** The first operand; empty for a none-arity operator. */
  readonly value: string;
  /** The second operand, used only by `between`. */
  readonly secondValue: string;
  /** One value per line for the list operators. */
  readonly values: string;
  /** The pattern text for `matches_pattern`. */
  readonly pattern: string;
  readonly severity: 'block' | 'warn';
  readonly messageByLocale: Readonly<Record<string, string>>;
}

/** Every intent an inspector can hand its host. */
export type InspectorChange =
  | {
      readonly kind: 'text';
      readonly fieldId: string;
      readonly member: 'label' | 'help' | 'placeholder';
      readonly locale: string;
      readonly text: string;
      /** The key to mint when the member has none. */
      readonly messageKey: string;
    }
  | {
      readonly kind: 'translations';
      readonly fieldId: string;
      readonly entries: readonly {
        readonly member: 'label' | 'help' | 'placeholder';
        readonly locale: string;
        readonly text: string;
        readonly messageKey: string;
      }[];
    }
  | {
      readonly kind: 'message';
      readonly messageKey: string;
      readonly locale: string;
      readonly text: string;
    }
  | {
      readonly kind: 'required';
      readonly fieldId: string;
      readonly required: boolean;
      /** The key the required rule raises; the host mints it when the field has none. */
      readonly messageKey: string;
    }
  | {
      readonly kind: 'options';
      readonly fieldId: string;
      /**
       * The option domain as the row shows it. A code is the option's identity and is the value a
       * record stores, so a field whose values are numbers (a rating's points) keeps numeric
       * codes rather than spelling them as text.
       */
      readonly options: readonly {
        readonly code: string | number;
        readonly label: string;
      }[];
    }
  | {
      /**
       * Reorders one option by one position. The code is the identity; only the list moves.
       */
      readonly kind: 'optionMove';
      readonly fieldId: string;
      readonly code: string | number;
      readonly direction: 'up' | 'down';
    }
  | {
      readonly kind: 'columns';
      readonly fieldId: string;
      readonly columns: readonly PaletteColumnDraft[];
    }
  | { readonly kind: 'covers'; readonly fieldId: string; readonly covers: readonly string[] }
  | {
      readonly kind: 'money';
      readonly fieldId: string;
      readonly currency: string;
      readonly scale: number;
    }
  | {
      readonly kind: 'bounds';
      readonly fieldId: string;
      readonly bounds: {
        readonly minLength?: number | null | undefined;
        readonly maxLength?: number | null | undefined;
        readonly minimum?: number | string | null | undefined;
        readonly maximum?: number | string | null | undefined;
        readonly minItems?: number | null | undefined;
        readonly maxItems?: number | null | undefined;
      };
    }
  | {
      readonly kind: 'primitive';
      readonly fieldId: string;
      readonly primitive: FieldPrimitiveSpec;
    }
  | {
      readonly kind: 'locales';
      readonly locales: readonly string[];
      readonly defaultLocale: string;
    }
  | { readonly kind: 'validation'; readonly draft: PaletteValidationDraft };
