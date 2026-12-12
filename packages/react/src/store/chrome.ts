import type { CompiledSchema, FormFieldState, LayoutNodeView } from '@azx-pbc/axiom-runtime';
import type { PreviewFormSource } from '../preview.js';
import type { SessionEngine, SessionFormState } from '../session-engine.js';
import type { SessionMount, SessionPresentation, SessionSource } from '../session-source.js';
import { compiledPresentation, previewPresentation } from '../session-source.js';
import type { DisplayOptions } from './derive.js';
import type { FieldFacts } from './fields.js';
import { fieldsByIdOf } from './form-state-index.js';
import { gateViewOf, sameGateView } from './gates.js';
import type { GateView } from './gates.js';
import { evaluationInputOf } from './inputs.js';
import type { SessionInputs } from './inputs.js';
import {
  findLayoutNode,
  findLayoutSection,
  layoutSliceOf,
  sameLayoutSlice,
  sameLayoutViews,
} from './layout.js';
import type { LayoutSlice } from './layout.js';

/**
 * The session facts one chrome read derives from.
 *
 * It is the structural slice of a session the chrome pass needs, named here so the caches stay
 * clear of a store reference: a candidate read and a committed read hand over their own
 * `(engine, inputs, display, presentation)`, and chrome never asks which one it was.
 */
export interface ChromeSession {
  readonly engine: SessionEngine;
  readonly inputs: SessionInputs;
  readonly display: DisplayOptions;
  readonly presentation: SessionPresentation;
}

/** What the artifact contributes to chrome derivation, besides the session a read names. */
export interface SessionChromeConfig {
  /** The artifact's ids and primary gate: the refusals and the default gate read from them. */
  readonly source: Pick<SessionSource, 'schemaId' | 'primaryGateId'>;
  /** Every declared field, so a slice resolves its member facts without walking the artifact. */
  readonly facts: ReadonlyMap<string, FieldFacts>;
}

/**
 * The presentation-keyed read channel of one session: the words it paints, its layout chrome and
 * its gates.
 *
 * Everything here is derived from one `(form, presentation)` pair and shared by every reader of
 * it. The caches are per-session state, not session facts: `clearDerived()` drops what a reset
 * invalidates, while the subscriptions and the per-mount presentation memo survive it, because a
 * mounted layout consumer keeps its registration and the mount keeps its words.
 */
export interface SessionChrome {
  /** The presentation one mount states, derived once per mount object. */
  presentationOf(mount: SessionMount): SessionPresentation;
  /** The layout chrome one session renders, identity-stable while the chrome holds. */
  layoutViews(session: ChromeSession): readonly LayoutNodeView[];
  /** One layout node's slice, by the node id the artifact states. */
  layoutNode(session: ChromeSession, nodeId: string): LayoutSlice;
  /** One layout section's slice, by the anchor its `sectionId` states. */
  layoutSection(session: ChromeSession, sectionId: string): LayoutSlice;
  /** Whether the layout declares one wizard step, so a starting step is seeded only when it exists. */
  declaresStep(session: ChromeSession, stepId: string | undefined): boolean;
  /** One gate's state: the named one, or the artifact's primary gate when none is named. */
  gateView(session: ChromeSession, gateId: string | undefined): GateView | undefined;
  /**
   * The declaration list indexed by field, shared by every read one publish makes of its form.
   *
   * A slice needs the `SessionFormState` entry of each field it places and an array view needs the
   * rows its container addresses, so indexing once per form keeps a host that reads many of them
   * from paying one pass per read.
   */
  fieldsById(form: SessionFormState): ReadonlyMap<string, FormFieldState>;
  /** Registers a listener for every publish that may move chrome; the release is idempotent. */
  subscribeLayout(listener: () => void): () => void;
  /** Notifies every layout listener once committed chrome may have moved. */
  publishLayout(): void;
  /**
   * Drops every view derived from a session that just ended, keeping the subscriptions and the
   * presentation memo: a mounted layout consumer keeps its registration, and the mount keeps the
   * words its next publish paints.
   */
  clearDerived(): void;
}

/**
 * Opens the chrome channel of one session.
 *
 * The channel owns the caches and the layout subscriptions; it holds no artifact and no engine,
 * so a read names the session it answers for and nothing here outlives the store that owns it.
 */
export function createSessionChrome(config: SessionChromeConfig): SessionChrome {
  const { source, facts } = config;
  /** The presentation derived for one mount object, so a repeated render reuses its identity. */
  let presentationMemo:
    | {
        readonly mount: CompiledSchema | PreviewFormSource;
        readonly presentation: SessionPresentation;
      }
    | undefined;
  /**
   * The last chrome pass one session's form and one presentation evaluated.
   *
   * Two identities, not one: a locale switch keeps the engine and its derived state while it
   * replaces the words and the layout apology, so a cache keyed by the form alone would repaint
   * the chrome in the language the session just stopped showing.
   */
  let layoutCache:
    | {
        readonly form: SessionFormState;
        readonly presentation: SessionPresentation;
        readonly views: readonly LayoutNodeView[];
      }
    | undefined;
  /** The declaration index shared by reads of one form, keyed by that form's identity. */
  let fieldIndex:
    | { readonly form: SessionFormState; readonly byId: ReadonlyMap<string, FormFieldState> }
    | undefined;
  /**
   * One slice per layout node and section id, per presentation the session has painted with.
   *
   * The keys are artifact identifiers, so the map is bounded by the artifact's chrome rather than
   * by a session; the group is the one presentation whose words those slices state, so a locale
   * switch starts a fresh group instead of reusing text the session no longer shows.
   */
  let sliceMemo:
    | {
        readonly presentation: SessionPresentation;
        readonly slices: Map<string, LayoutSlice>;
      }
    | undefined;
  /** One view per declared gate id: bounded by the artifact, like the slice map. */
  const gateMemo = new Map<string, GateView>();
  const layoutSubscriptions = new Set<() => void>();

  function presentationOf(mount: SessionMount): SessionPresentation {
    const key = 'preview' in mount ? mount.preview : mount.compiled;
    if (presentationMemo?.mount === key) return presentationMemo.presentation;
    const presentation =
      'preview' in mount
        ? previewPresentation(mount.preview)
        : compiledPresentation(mount.compiled);
    presentationMemo = { mount: key, presentation };
    return presentation;
  }

  function layoutViews(session: ChromeSession): readonly LayoutNodeView[] {
    const form = session.engine.getFormState();
    if (layoutCache?.form === form && layoutCache.presentation === session.presentation) {
      return layoutCache.views;
    }
    const input = evaluationInputOf(
      session.inputs,
      session.engine.values(),
      session.engine.sessionWrites(),
    );
    const views = session.presentation.evaluateLayout(input, session.inputs.env);
    const previous = layoutCache?.views;
    // An edit that moves no chrome keeps the array a `useLayout` consumer already rendered.
    const chosen = previous !== undefined && sameLayoutViews(previous, views) ? previous : views;
    layoutCache = { form, presentation: session.presentation, views: chosen };
    return chosen;
  }

  function layoutNode(session: ChromeSession, nodeId: string): LayoutSlice {
    const node = findLayoutNode(layoutViews(session), nodeId);
    if (node === undefined) {
      throw new Error(
        `@azx-pbc/axiom-react: layout node ${JSON.stringify(nodeId)} is not declared by schema ${source.schemaId}`,
      );
    }
    return sliceOf(session, `node\u0000${nodeId}`, node);
  }

  function layoutSection(session: ChromeSession, sectionId: string): LayoutSlice {
    const node = findLayoutSection(layoutViews(session), sectionId);
    if (node === undefined) {
      throw new Error(
        `@azx-pbc/axiom-react: layout section ${JSON.stringify(sectionId)} is not declared by schema ${source.schemaId}`,
      );
    }
    return sliceOf(session, `section\u0000${sectionId}`, node);
  }

  function declaresStep(session: ChromeSession, stepId: string | undefined): boolean {
    if (stepId === undefined) return false;
    return layoutViews(session).some(
      (node) => node.kind === 'wizard' && node.children.some((step) => step.stepId === stepId),
    );
  }

  function gateView(session: ChromeSession, gateId: string | undefined): GateView | undefined {
    const named = gateId ?? source.primaryGateId;
    if (named === undefined) return undefined;
    const form = session.engine.getFormState();
    const next = gateViewOf(source, form, gateId);
    if (next === undefined) return undefined;
    const previous = gateMemo.get(named);
    if (previous !== undefined && sameGateView(previous, next)) return previous;
    gateMemo.set(named, next);
    return next;
  }

  function fieldsById(form: SessionFormState): ReadonlyMap<string, FormFieldState> {
    if (fieldIndex !== undefined && fieldIndex.form === form) return fieldIndex.byId;
    const byId = fieldsByIdOf(form);
    fieldIndex = { form, byId };
    return byId;
  }

  /** The slice map one presentation paints into, replaced when the session starts painting anew. */
  function slicesFor(presentation: SessionPresentation): Map<string, LayoutSlice> {
    if (sliceMemo === undefined) {
      sliceMemo = { presentation, slices: new Map() };
      return sliceMemo.slices;
    }
    if (sliceMemo.presentation === presentation) return sliceMemo.slices;
    sliceMemo = { presentation, slices: new Map() };
    return sliceMemo.slices;
  }

  /** One node's slice, reusing the previous object while every fact it states holds. */
  function sliceOf(session: ChromeSession, key: string, node: LayoutNodeView): LayoutSlice {
    const form = session.engine.getFormState();
    const next = layoutSliceOf(
      node,
      session.presentation,
      session.engine,
      form,
      facts,
      fieldsById(form),
      session.display.onMissingArgument,
    );
    const slices = slicesFor(session.presentation);
    const previous = slices.get(key);
    if (previous !== undefined && sameLayoutSlice(previous, next)) return previous;
    slices.set(key, next);
    return next;
  }

  function subscribeLayout(listener: () => void): () => void {
    layoutSubscriptions.add(listener);
    return (): void => {
      layoutSubscriptions.delete(listener);
    };
  }

  function publishLayout(): void {
    for (const listener of [...layoutSubscriptions]) listener();
  }

  function clearDerived(): void {
    sliceMemo?.slices.clear();
    gateMemo.clear();
    layoutCache = undefined;
    fieldIndex = undefined;
  }

  return {
    presentationOf,
    layoutViews,
    layoutNode,
    layoutSection,
    declaresStep,
    gateView,
    fieldsById,
    subscribeLayout,
    publishLayout,
    clearDerived,
  };
}
