import type {
  MediaConstraint,
  RestatedBufferReason,
  SharedFormCopy,
} from '@azx-pbc/axiom-react/copy';
import type { TimeslotClockProjector, ValueDisplay } from '@azx-pbc/axiom-react';
import type { OfflineRefusal, PublishRefusal } from '@azx-pbc/axiom-runtime/cache';
import { displayFor } from './display.js';
import type { DisplayWords } from './display.js';
import type { HostCopyLocale } from '../locale.js';
import type { MediaWords } from './media.js';

/**
 * The host's copy for the failures an artifact states no message key for, and the machinery that
 * composes one language's catalogue.
 *
 * The runtime and the bindings deliberately invent no i18n key for `required`, `invalid-value`,
 * `access` or a refused screen, because an artifact that never declared one cannot be given one
 * here. A host must therefore supply the words, and must supply them *per locale*, or a Spanish
 * form shows a Spanish label inside an English sentence. This module is the host: one small
 * catalogue for the nine locales the shipped copy carries, and an English default for a locale it
 * has not been given.
 *
 * The sentences a browser and a device both state are composed from `@azx-pbc/axiom-react/copy`,
 * so a translation is written once and `test/a11y/copy-parity.test.ts` holds this catalogue to
 * the reference renderer's for every shared key. This renderer owns what only its surfaces say:
 * offered-option search, the wizard footer, the instant and time formats its confirmation panel
 * states, and the offline draft cache's sentences, together with the `display` port, which this
 * bundle writes without `Intl`. `HostCopy` is what a control reads.
 *
 * The file holds the shape and the registry, never a sentence: each language's words sit in its
 * own module beside the door that publishes them.
 */
export interface HostCopy extends SharedFormCopy {
  /** A captured media value outside its declared type or byte bound. */
  readonly mediaConstraint: MediaConstraint;
  /** Accessible label for a combobox option search input. */
  readonly searchOptions: (label: string) => string;
  /** A host option source whose prerequisite fields have not been answered yet. */
  readonly optionsNeedDependencies: (labels: readonly string[]) => string;
  /** The wizard button that moves to the previous visible step. */
  readonly stepPrevious: () => string;
  /** The wizard button that moves to the next visible step. */
  readonly stepNext: () => string;
  /** Clears a recorded coordinate value. */
  readonly positionClear: (label: string) => string;
  /** Format hint when a local time entry cannot be parsed. */
  readonly timeFormat: () => string;
  /** Format hint when a UTC instant entry cannot be parsed. */
  readonly instantFormat: () => string;
  /**
   * A block-severity screen that did not pass.
   *
   * Native-only: see the module docblock. The Web renderer states the screen's own message key;
   * this renderer states the screen id because it carries no artifact catalogue.
   */
  readonly screenUnavailable: (screenId: string) => string;
  /** The locale text for a value whose canonical spelling is not display text. */
  readonly display: ValueDisplay;
  /** The cached form's loading line, shown before the artifact is admitted. */
  readonly cacheLoading: () => string;
  /** The title shown when the cached copy cannot be opened at all. */
  readonly cacheOpenFailed: () => string;
  /** The sentence for a generic open failure, naming no code and no digest. */
  readonly cacheOpenFailedDetail: () => string;
  /**
   * A replacement store that could not take over, stated over the form it left standing.
   *
   * It is not `cacheOpenFailed`: the form is open and the answers are on screen, so the sentence
   * says the store could not be reopened and that nothing typed was lost. The retry control sits
   * beside it, so the sentence itself does not ask for one.
   */
  readonly cacheReopenFailed: () => string;
  /** The title shown when the offline gate refuses the held copy. */
  readonly cacheOffline: () => string;
  /** The retry control on the failed and refused branches. */
  readonly cacheRetry: () => string;
  /** The cached form's submit control. */
  readonly cacheSubmit: () => string;
  /** A submit whose queue, draft or report write was refused; input stays on screen. */
  readonly cacheSubmitWriteFailed: () => string;
  /** A submit the form's own validation blocks. */
  readonly cacheSubmitInvalid: () => string;
  /** A submission the device stored and will send when it is back online. */
  readonly cacheSavedQueued: () => string;
  /** A submission that was already stored, and will send when back online. */
  readonly cacheSavedExisting: () => string;
  /** The title of the saved-answers choice offered before the form mounts. */
  readonly cacheDraftTitle: () => string;
  /** The saved-answers choice, naming when the draft was kept. */
  readonly cacheDraftBody: (updatedAt: string) => string;
  /** The control that resumes the saved answers. */
  readonly cacheDraftResume: () => string;
  /** The control that discards the saved answers and starts fresh. */
  readonly cacheDraftDiscard: () => string;
  /**
   * A discard the store refused, so the saved answers are still on the device.
   *
   * It is not the submit-write sentence: nothing was submitted, and the work at risk is the
   * answers the reader asked to delete rather than the ones on screen.
   */
  readonly cacheDraftDiscardFailed: () => string;
  /**
   * The store could not answer whether saved answers exist, so the screen offers a retry.
   *
   * Opening an empty form here would overwrite them on the next submit, so the screen says the
   * answers could not be read rather than quietly treating them as absent.
   */
  readonly cacheDraftReadFailed: () => string;
  /** One offline-gate refusal, with per-reason action language and no code. */
  readonly cacheRefusal: (refusal: OfflineRefusal) => string;
  /** One publish refusal, with per-reason action language and no digest. */
  readonly cachePublishRefusal: (refusal: PublishRefusal) => string;
}

/** The sentences only this renderer states, which its per-locale tables must therefore cover. */
export type OwnedHostCopy = Omit<HostCopy, keyof SharedFormCopy | 'mediaConstraint' | 'display'>;

/** The published spelling of the reasons this renderer restates through the buffer door. */
export type ExtraBufferReason = RestatedBufferReason;

export type { BufferParams } from '@azx-pbc/axiom-react/copy';
export type { HostCopyLocale } from '../locale.js';

/** Everything one language's catalogue is composed from. */
export interface LocaleHostCopySpec {
  /** The language this catalogue states. */
  readonly locale: HostCopyLocale;
  /** This language's shared sentences, from `@azx-pbc/axiom-react/copy/<locale>`. */
  readonly shared: SharedFormCopy;
  /** This language's media constraint sentence, bound to this renderer's byte and type tables. */
  readonly mediaConstraint: MediaConstraint;
  /** The sentences only this renderer states. */
  readonly owned: OwnedHostCopy;
  /** This language's value vocabulary. */
  readonly display: DisplayWords;
  /** This language's media vocabulary. */
  readonly media: MediaWords;
}

/** What a shipped catalogue was composed for, and how it projects onto a display clock. */
interface HostCopyOrigin {
  /**
   * Rebuilds this catalogue's `display` for a projector, or `undefined` on a copy this module
   * already projected, whose port is bound to one clock. A host's own object has no entry here at
   * all, which is what keeps it out of the projection path.
   */
  readonly project: ((projectTimeslot: TimeslotClockProjector) => ValueDisplay) | undefined;
}

const HOST_COPY_ORIGINS: WeakMap<HostCopy, HostCopyOrigin> = new WeakMap();
const HOST_COPY_PROJECTIONS: WeakMap<
  HostCopy,
  WeakMap<TimeslotClockProjector, HostCopy>
> = new WeakMap();

/**
 * One language's catalogue, composed from the parts its door states.
 *
 * The result is registered as a base catalogue, so `useHostCopy` recognises it as one this module
 * shipped and can project it onto a provider's display clock rather than leaving its timeslots
 * unformatted. A host's own object literal is never registered.
 */
export function createLocaleHostCopy(spec: LocaleHostCopySpec): HostCopy {
  const copy: HostCopy = {
    ...spec.shared,
    mediaConstraint: spec.mediaConstraint,
    display: displayFor(spec.locale, spec.display, spec.media, spec.shared.signed),
    ...spec.owned,
  };
  HOST_COPY_ORIGINS.set(copy, {
    project: (projectTimeslot) =>
      displayFor(spec.locale, spec.display, spec.media, spec.shared.signed, projectTimeslot),
  });
  return copy;
}

/**
 * A base catalogue's copy bound to a projector, cached per base and projector.
 *
 * A catalogue the host composed itself is returned untouched: nothing here may replace a host's
 * words or its own `display`. A catalogue that is already projected is returned as it stands, so
 * a copy the page bound to its own clock is not silently rebound to the provider's.
 */
export function projectShippedHostCopy(
  copy: HostCopy,
  projectTimeslot: TimeslotClockProjector,
): HostCopy {
  const origin = HOST_COPY_ORIGINS.get(copy);
  if (origin?.project === undefined) return copy;
  let byProjector = HOST_COPY_PROJECTIONS.get(copy);
  if (byProjector === undefined) {
    byProjector = new WeakMap();
    HOST_COPY_PROJECTIONS.set(copy, byProjector);
  }
  const cached = byProjector.get(projectTimeslot);
  if (cached !== undefined) return cached;
  const projected: HostCopy = Object.freeze({ ...copy, display: origin.project(projectTimeslot) });
  HOST_COPY_ORIGINS.set(projected, { project: undefined });
  byProjector.set(projectTimeslot, projected);
  return projected;
}
