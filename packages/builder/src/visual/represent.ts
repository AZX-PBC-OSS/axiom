import { AxiomError, canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { RecordIndex } from '@azx-pbc/axiom-runtime';
import { emitVisual, visualSource } from './emit.js';
import { toVisual } from './project.js';
import type { VisualExpr } from './vocabulary.js';

/**
 * Whether one visual expression may be stored for one rule, and the source to store.
 *
 * A visual expression is only meaningful inside a document: its paths name declared fields or
 * context roots, `$it` names a row only where the rule is item-scoped, and the form itself has to
 * be one the projection recognises. `representVisual` decides that by projecting the emission
 * back and comparing it with what it started from — the round trip is the check, so a hand-built
 * visual cannot store source the projection would read differently.
 *
 * The comparison is structural, through the runtime's canonicaliser, for the same reason the
 * printer's self-check compares canonical text: object member order is not part of a tree, and
 * one canonical form is already the repository's definition of two trees being equal.
 *
 * A visual that is in scope can still have no source form — a path segment that is an Expr v1
 * reserved word, or a tree past the expression budget — and that is the printer's refusal, not a
 * second check here.
 *
 * The visual is a value the type states: its literals are canonical JSON, which is what the store's
 * boundary read proves before a command reaches this function. A caller that builds one past the
 * type is outside the contract, and the canonical comparison reports the canonicaliser's own
 * refusal as `non_canonical` rather than throwing through the public door. Only that refusal is
 * translated: a value thrown by anything else — a throwing accessor, a broken invariant — is a
 * fault in this process and propagates unchanged, so it is never blamed on the author's form.
 */

/** Why a visual expression cannot be stored for a rule. */
export type VisualRefusalReason =
  /** The form reads a path this document declares nothing for, at this rule's scope. */
  | 'out_of_scope'
  /** The value is outside canonical JSON, so two forms cannot be compared through it. */
  | 'non_canonical'
  /** The emitted tree has no Expr v1 source form, and the printer states why. */
  | 'unspellable';

/** One refused visual, with the reason and the detail a host reports. */
export interface VisualRefusal {
  readonly reason: VisualRefusalReason;
  readonly detail: string;
}

/** The source a rule stores for its visual form, or the refusal that it stores none. */
export type VisualRepresentation =
  | { readonly ok: true; readonly source: string }
  | { readonly ok: false; readonly refusal: VisualRefusal };

function outOfScope(): VisualRepresentation {
  return {
    ok: false,
    refusal: {
      reason: 'out_of_scope',
      detail:
        'the form is not one this draft reads back at this rule’s scope: name a declared field or context root, write a row member through `$it` only on an item-scoped rule, and give a count, window or format check an operand of the type it measures',
    },
  };
}

/** Why a caller's value has no canonical form to compare a projection against. */
function nonCanonical(error: AxiomError): VisualRepresentation {
  return {
    ok: false,
    refusal: {
      reason: 'non_canonical',
      detail: `the form is not canonical JSON: ${error.message}`,
    },
  };
}

/**
 * Whether two visual values state the same tree, through one canonical spelling.
 *
 * One side is the caller's value; the other is the projection read back from that value's
 * emission. The restricted profile is closed, so a value the type admits but JSON cannot carry —
 * an `undefined` member, a prototype, a negative zero — is a refusal here rather than an exception
 * out of the public door. The refusal is the canonicaliser's `AxiomError`; the class is the
 * boundary because every profile refusal is that class and the runtime states no narrower
 * predicate for one, so anything else thrown here is this process's defect and is rethrown.
 */
function sameTree(left: VisualExpr, right: VisualExpr): boolean {
  return canonicalizeRestricted(left) === canonicalizeRestricted(right);
}

/** Stores one visual expression for a rule, or states why it cannot be stored. */
export function representVisual(
  visual: VisualExpr,
  index: RecordIndex,
  itemFieldId: string | undefined,
): VisualRepresentation {
  // The printer's self-check is also the canonical-profile and expression-budget read of the
  // emitted tree. It runs before projection and before canonicalising the editor's value, so an
  // over-budget tree, a lone surrogate or negative zero is a refusal rather than an exception.
  const source = visualSource(visual);
  if (!source.ok) {
    return {
      ok: false,
      refusal: { reason: 'unspellable', detail: `${source.reason}: ${source.detail}` },
    };
  }
  const emitted = emitVisual(visual);
  const projected = toVisual(emitted, index, itemFieldId);
  if (projected === undefined) return outOfScope();
  try {
    if (!sameTree(projected, visual)) return outOfScope();
  } catch (error) {
    // `AxiomError` is the canonicaliser's refusal, and the only throw this catch translates.
    // Anything else is this process's defect — a getter that throws, a broken invariant — and
    // must stay visible instead of being reported as the author's mistake.
    if (!(error instanceof AxiomError)) throw error;
    return nonCanonical(error);
  }
  return { ok: true, source: source.source };
}
