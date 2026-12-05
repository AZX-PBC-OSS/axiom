import { FormProvider, useFormState, useWizard } from '@azx-pbc/axiom-react';
import type { OptionLoader } from '@azx-pbc/axiom-react';
import { Configurator, useConfirmationStage } from '@azx-pbc/example-shared/configurator';
import { ErrorSummary, RenderedForm, browserDefer } from '@azx-pbc/axiom-web';
import { assertNever } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationEnv, WireRecord } from '@azx-pbc/axiom-runtime';
import type { ReactElement, ReactNode } from 'react';
import { useEffect, useMemo, useRef } from 'react';
import { editableAccess, translateFor } from './artifacts.js';

/** The props one configurator story passes to the one mounted surface. */
export interface ConfiguratorStoryProps {
  readonly schema: CompiledSchema;
  readonly initialValues: WireRecord;
  readonly locale?: string;
  readonly env?: EvaluationEnv;
  readonly optionSources?: Readonly<Record<string, OptionLoader>>;
  /** The declared wizard step the story opens, rather than a step fixed by the shell. */
  readonly step?: string;
  /** The sentence the story states about itself, above the form. */
  readonly note: string;
  readonly children?: ReactNode;
}

/**
 * One configurator, mounted with the confirmation journey a host wires.
 *
 * It is the same three pieces the Web example mounts — `useConfirmationStage` above the
 * provider, `onWriteProposed` on it, and `Configurator` below — so what a reviewer accepts or
 * declines here is the reference path, not a story-only re-enactment. The live readiness line
 * inside the note states the verdict the action moved.
 */
export function ConfiguratorStory(props: ConfiguratorStoryProps): ReactElement {
  const translate = useMemo(
    () => translateFor(props.schema, props.locale ?? props.schema.defaultLocale ?? 'en'),
    [props.schema, props.locale],
  );
  const stage = useConfirmationStage();
  return (
    <FormProvider
      compiled={props.schema}
      initialValues={props.initialValues}
      idPrefix="configurator"
      access={editableAccess(props.schema)}
      showErrors="always"
      defer={browserDefer}
      onWriteProposed={stage.onWriteProposed}
      {...(props.optionSources === undefined ? {} : { optionSources: props.optionSources })}
      {...(props.env === undefined ? {} : { env: props.env })}
    >
      {/* The note carries the live verdict as well as the sentence, because the claim a story
          makes is what accepting or declining did to the record. */}
      <div className="sb-note">
        <h2>What this story demonstrates</h2>
        <p>{props.note}</p>
        <LiveVerdict />
      </div>
      <div className="sb-surface">
        <ErrorSummary fields={props.schema.fields} translate={translate} />
        <RenderedForm
          fields={props.schema.fields}
          translate={translate}
          {...(props.locale === undefined ? {} : { locale: props.locale })}
        />
        <WizardActions {...(props.step === undefined ? {} : { step: props.step })} />
        <Configurator
          stage={stage}
          fields={props.schema.fields}
          {...(props.locale === undefined ? {} : { locale: props.locale })}
        />
        {props.children}
      </div>
    </FormProvider>
  );
}

/** The wizard movement a host owns, so a multi-step story can reach every scenario it names. */
function WizardActions({ step }: { readonly step?: string }): ReactElement | null {
  const wizard = useWizard();
  const requested = useRef<string | undefined>(undefined);
  useEffect(() => {
    // An arg selects the step when it changes; it does not pin the reader there after they press
    // Next or Previous. The ref records the request, not the session's current step.
    if (step === undefined || requested.current === step) return;
    requested.current = step;
    wizard.setStepId(step);
  }, [step, wizard]);
  if (wizard.stepIds.length === 0) return null;
  const index = wizard.visibleStepIds.indexOf(wizard.stepId ?? '');
  return (
    <div className="ax-actions">
      {index <= 0 ? null : (
        <button type="button" className="ax-button ax-button--secondary" onClick={wizard.previous}>
          Previous
        </button>
      )}
      {index < 0 || index >= wizard.visibleStepIds.length - 1 ? null : (
        <button
          type="button"
          className="ax-button"
          disabled={!wizard.canAdvance}
          onClick={wizard.next}
        >
          Next
        </button>
      )}
    </div>
  );
}

/** The session's own verdict, so the consequence of accepting or declining is on screen. */
function LiveVerdict(): ReactElement {
  const state = useFormState();
  return (
    <dl className="sb-picked" data-live-verdict="" style={{ marginTop: '0.75rem' }}>
      <dt>Verdict</dt>
      <dd data-verdict="">{state.verdict}</dd>
      <dt>Pending confirmation</dt>
      <dd data-pending="">
        {state.pendingProposal === undefined ? 'none' : state.pendingProposal.binding.fieldId}
      </dd>
      <dt>Blockers</dt>
      <dd data-blockers="">{String(state.blockers.length)}</dd>
      <dt>Deferred checks</dt>
      <dd data-deferred="">{state.hasDeferredChecks ? 'yes — the server decides' : 'no'}</dd>
    </dl>
  );
}

/**
 * The host's delivery area, in the three states a remote source can be in.
 *
 * A story that assumed a loaded domain would hide the two states a phone or a browser actually
 * meets, so the laptop story takes the state as an arg: `ready` answers the list, `pending`
 * never settles, `rejecting` fails, and `empty` answers a page that offers nothing.
 */
export type SourceState = 'ready' | 'pending' | 'rejecting' | 'empty';

/** The states a story offers, in the order a reviewer wants to meet them. */
export const SOURCE_STATES: readonly SourceState[] = ['ready', 'pending', 'rejecting', 'empty'];

const STATES: readonly string[] = ['Alaska', 'California', 'Hawaii', 'New York', 'Oregon', 'Texas'];

const CODES: readonly string[] = ['AK', 'CA', 'HI', 'NY', 'OR', 'TX'];

/** One loader that answers the way the chosen state says. */
export function deliveryLoader(state: SourceState): OptionLoader {
  return async () => {
    switch (state) {
      case 'ready':
        return {
          items: STATES.map((name, index) => ({ value: CODES[index] ?? name, labelKey: name })),
          nextCursor: null,
        };
      case 'pending':
        return new Promise(() => undefined);
      case 'rejecting':
        throw new Error('the delivery area could not be loaded');
      case 'empty':
        return { items: [], nextCursor: null };
      default:
        return assertNever(state);
    }
  };
}
