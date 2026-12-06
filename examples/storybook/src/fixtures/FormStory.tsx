import { FormProvider, seededIdFactory, useFormState } from '@azx-pbc/axiom-react';
import type { OptionLoader, ShowErrorsPolicy } from '@azx-pbc/axiom-react';
import type {
  AccessEntry,
  CompiledSchema,
  EvaluationEnv,
  FieldRef,
  WireRecord,
} from '@azx-pbc/axiom-runtime';
import { ErrorSummary, HostActionsContext, RenderedForm, browserDefer } from '@azx-pbc/axiom-web';
import type { FormWidth, HostActions } from '@azx-pbc/axiom-web';
import type { ReactElement, ReactNode } from 'react';
import { useMemo } from 'react';
import { translateFor } from './artifacts.js';

/** The props a story passes to the one review-shell component. */
export interface FormStoryProps {
  readonly schema: CompiledSchema;
  readonly locale?: string;
  readonly initialValues?: WireRecord;
  readonly access?: readonly AccessEntry[];
  readonly redacted?: readonly FieldRef[];
  readonly sessionWrites?: readonly FieldRef[];
  readonly showErrors?: ShowErrorsPolicy;
  readonly maskedDisplay?: Readonly<Record<string, string>>;
  readonly optionSources?: Readonly<Record<string, OptionLoader>>;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly env?: EvaluationEnv;
  readonly width?: FormWidth;
  /** The host capabilities the story supplies, so a control with a port paints it. */
  readonly actions?: HostActions;
  readonly children?: ReactNode;
}

/**
 * One mounted session, with the adapter's error summary above the form.
 *
 * The shell is deliberately the shortest path a host writes: `FormProvider` over a compiled
 * artifact, then the package's `ErrorSummary` and `RenderedForm`. A story that needed more
 * than this would be proving the host's scaffolding rather than the package's surface.
 */
export function FormStory(props: FormStoryProps): ReactElement {
  const translate = useMemo(
    () => translateFor(props.schema, props.locale ?? props.schema.defaultLocale ?? 'en'),
    [props.schema, props.locale],
  );
  return (
    <HostActionsContext.Provider value={props.actions ?? NO_ACTIONS}>
      <FormProvider
        compiled={props.schema}
        initialValues={props.initialValues ?? emptyRecord()}
        idPrefix="story"
        idFactory={seededIdFactory('story')}
        showErrors={props.showErrors ?? 'always'}
        defer={browserDefer}
        {...(props.access === undefined ? {} : { access: props.access })}
        {...(props.redacted === undefined ? {} : { redacted: props.redacted })}
        {...(props.sessionWrites === undefined ? {} : { sessionWrites: props.sessionWrites })}
        {...(props.maskedDisplay === undefined ? {} : { maskedDisplay: props.maskedDisplay })}
        {...(props.optionSources === undefined ? {} : { optionSources: props.optionSources })}
        {...(props.context === undefined ? {} : { context: props.context })}
        {...(props.env === undefined ? {} : { env: props.env })}
      >
        <ErrorSummary fields={props.schema.fields} translate={translate} />
        <RenderedForm
          fields={props.schema.fields}
          translate={translate}
          {...(props.locale === undefined ? {} : { locale: props.locale })}
          {...(props.width === undefined ? {} : { width: props.width })}
        />
        {props.children}
      </FormProvider>
    </HostActionsContext.Provider>
  );
}

/** The capabilities of a story that supplies none, as one object so it is one identity. */
const NO_ACTIONS: HostActions = Object.freeze({});

/** The empty starting record, one identity so a story without values does not re-create it. */
const EMPTY: WireRecord = Object.freeze({});

function emptyRecord(): WireRecord {
  return EMPTY;
}

/** One line of the session's own verdict, so a deferred check is visible rather than implied. */
export function SessionInspector(): ReactElement {
  const state = useFormState();
  return (
    <dl className="sb-note" data-session-inspector="" style={{ marginTop: '1.25rem' }}>
      <dt>Verdict</dt>
      <dd data-verdict="">{state.verdict}</dd>
      <dt>Deferred checks</dt>
      <dd data-deferred="">{state.hasDeferredChecks ? 'yes — the server decides' : 'no'}</dd>
      <dt>Undetermined checks</dt>
      <dd data-undetermined="">{String(state.undeterminedChecks.length)}</dd>
    </dl>
  );
}
