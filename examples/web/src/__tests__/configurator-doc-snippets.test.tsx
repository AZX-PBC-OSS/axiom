// @vitest-environment jsdom
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement, useEffect, useState } from 'react';
import type { ComponentType, ReactElement } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FormProvider, useForm } from '@azx-pbc/axiom-react';
import type {
  FormHandle,
  OptionLoader,
  Proposal,
  RenderTranslate,
  ValueDisplay,
  WriteProposal,
} from '@azx-pbc/axiom-react';
import type {
  CompiledSchema,
  EvaluationEnv,
  EvaluatedSuggestion,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { isWireValue } from '@azx-pbc/axiom-runtime';
import { RenderedForm } from '@azx-pbc/axiom-web';
import { FIXTURES, admitFixture } from '@azx-pbc/example-shared/fixtures';
import type { AdmittedFixture } from '@azx-pbc/example-shared/fixtures';
import { Configurator, useConfirmationStage } from '@azx-pbc/example-shared/configurator';
import { usStatesLoader } from '../host-options.js';

/**
 * The configurator guide's components, executed rather than only typechecked.
 *
 * The modules are imported from the fenced source itself. A copied component here would keep
 * passing if the guide dropped a provider port, left a declined dialog painted, or proposed an
 * alternative without the staged choice it was meant to repair.
 */

const REPOSITORY = join(import.meta.dirname, '../../../..');

interface ConfirmationWording {
  readonly title: string;
  readonly accept: string;
  readonly decline: string;
  readonly previous: string;
  readonly next: string;
  readonly withheld: string;
  readonly changes: (added: number, cleared: number) => string;
  readonly refused: (code: string) => string;
}

interface LaptopProps {
  readonly compiled: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly env: EvaluationEnv;
  readonly optionSources: Readonly<Record<string, OptionLoader>>;
  readonly translate: RenderTranslate;
  readonly display: ValueDisplay;
  readonly wording: ConfirmationWording;
}

interface AlternativeProps {
  readonly suggestion: EvaluatedSuggestion;
  readonly from: WriteProposal | undefined;
  readonly onProposed: (proposal: Proposal) => void;
  readonly refusalSentence: (code: string) => string;
}

interface GuideModule {
  readonly LaptopConfigurator: ComponentType<LaptopProps>;
  readonly AlternativeButton: ComponentType<AlternativeProps>;
}

interface HostGuideModule {
  readonly useStagedWrite: () => {
    readonly proposal: WriteProposal | undefined;
    readonly onWriteProposed: (proposal: WriteProposal) => void;
  };
  readonly Confirmation: ComponentType<{
    readonly proposal: WriteProposal;
    readonly wording: (key: 'title' | 'accept' | 'decline') => string;
    readonly refusalSentence: (code: string) => string;
  }>;
}

/** Imports one extracted block selected by an exported declaration, with no copy in this suite. */
async function importSnippet<T>(file: string, exportedName: string): Promise<T> {
  const corpus = JSON.parse(
    readFileSync(join(REPOSITORY, 'spec/corpus/integration/snippets.json'), 'utf8'),
  ) as {
    readonly snippets: readonly { readonly file: string; readonly source: string }[];
  };
  const snippet = corpus.snippets.find(
    (entry) => entry.file === file && entry.source.includes(`export function ${exportedName}`),
  );
  if (snippet === undefined) throw new Error(`${file} exports no ${exportedName} snippet`);
  const directory = mkdtempSync(join(REPOSITORY, '.guide-example-'));
  try {
    const target = join(directory, 'snippet.tsx');
    writeFileSync(target, snippet.source, 'utf8');
    return (await import(pathToFileURL(target).href)) as T;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

let guide: GuideModule;
let hostGuide: HostGuideModule;

beforeAll(async () => {
  const file = 'docs/authoring/configurators.md';
  const laptop = await importSnippet<Pick<GuideModule, 'LaptopConfigurator'>>(
    file,
    'LaptopConfigurator',
  );
  const alternative = await importSnippet<Pick<GuideModule, 'AlternativeButton'>>(
    file,
    'AlternativeButton',
  );
  guide = { ...laptop, ...alternative };
  hostGuide = await importSnippet<HostGuideModule>(
    'docs/integration/host-a-form.md',
    'useStagedWrite',
  );
});

afterEach(cleanup);

function namedFixture(name: string): AdmittedFixture {
  const source = FIXTURES.find((fixture) => fixture.name === name);
  if (source === undefined) throw new Error(`the committed ${name} fixture is missing`);
  const admitted = admitFixture(source);
  if (admitted.kind !== 'ready') throw new Error(`the committed ${name} fixture was refused`);
  return admitted;
}

function laptop(): AdmittedFixture {
  return namedFixture('laptop');
}

const TRANSLATE: RenderTranslate = (key) => key;
const DISPLAY: ValueDisplay = () => undefined;
const WORDING: ConfirmationWording = {
  title: 'Confirm change',
  accept: 'Accept',
  decline: 'Decline',
  previous: 'Previous',
  next: 'Next',
  withheld: 'Withheld',
  changes: (added, cleared) => `${String(added)} added, ${String(cleared)} cleared`,
  refused: (code) => `Refused: ${code}`,
};

/** The vector reader checks the document boundary; this checks each value's wire domain. */
function wireValuesOf(fixture: AdmittedFixture): Readonly<Record<string, WireValue>> {
  return Object.fromEntries(
    Object.entries(fixture.vector.input.values).map(([fieldId, value]) => {
      if (!isWireValue(value)) throw new Error(`${fieldId} is not a wire value`);
      return [fieldId, value];
    }),
  );
}

function laptopProps(fixture: AdmittedFixture): LaptopProps {
  return {
    compiled: fixture.artifact,
    initialValues: wireValuesOf(fixture),
    env: { ...fixture.vector.env, lookup: fixture.store },
    optionSources: { us_states: usStatesLoader },
    translate: TRANSLATE,
    display: DISPLAY,
    wording: WORDING,
  };
}

function renderLaptop(): void {
  render(createElement(guide.LaptopConfigurator, laptopProps(laptop())));
}

/** The host guide's hook and dialog mounted in the same canonical laptop session. */
function HostGuideConfirmation(props: { readonly fixture: AdmittedFixture }): ReactElement {
  const stage = hostGuide.useStagedWrite();
  return (
    <FormProvider
      compiled={props.fixture.artifact}
      initialValues={wireValuesOf(props.fixture)}
      access={[
        { fieldId: 'f_cpu', access: 'read_write' },
        { fieldId: 'f_ram', access: 'read_write' },
      ]}
      env={{ ...props.fixture.vector.env, lookup: props.fixture.store }}
      optionSources={{ us_states: usStatesLoader }}
      onWriteProposed={stage.onWriteProposed}
    >
      <RenderedForm fields={props.fixture.artifact.fields} translate={TRANSLATE} />
      {stage.proposal === undefined ? null : (
        <hostGuide.Confirmation
          proposal={stage.proposal}
          wording={(key) => WORDING[key]}
          refusalSentence={WORDING.refused}
        />
      )}
    </FormProvider>
  );
}

function renderHostGuideConfirmation(): void {
  render(<HostGuideConfirmation fixture={laptop()} />);
}

function memoryOption(code: 16 | 128): HTMLElement {
  return screen.getByRole('option', { name: new RegExp(`option\\.ram\\.gb_${String(code)}`, 'u') });
}

function stageMemory(): void {
  const trigger = memoryOption(128);
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByRole('dialog', { name: 'Confirm change' })).not.toBeNull();
}

describe('the configurator guide provider', () => {
  it('supplies the dataset environment that computes the documented California total', () => {
    renderLaptop();

    expect(screen.getByText('1552.98')).not.toBeNull();
  });

  it('supplies the host loader that offers the laptop state domain', async () => {
    renderLaptop();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('option', { name: 'California' })).not.toBeNull();
  });

  it('moves focus to the heading of the step the reader opens', async () => {
    renderLaptop();
    const next = screen.getByRole('button', { name: 'Next' });
    next.focus();
    fireEvent.click(next);

    const heading = await screen.findByRole('heading', { name: 'layout.delivery' });
    expect(document.activeElement).toBe(heading);
  });
});

describe('the configurator guide confirmation', () => {
  it('moves focus into the dialog when a staged write opens it', () => {
    renderLaptop();
    stageMemory();

    const dialog = screen.getByRole('dialog', { name: 'Confirm change' });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('closes on decline and retains the committed memory choice', () => {
    renderLaptop();
    stageMemory();

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));

    expect(memoryOption(16).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(memoryOption(128));
  });

  it('closes on accept after committing the exact staged choice', () => {
    renderLaptop();
    stageMemory();

    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));

    expect(memoryOption(128).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(memoryOption(128));
  });
});

interface AlternativeHostProps {
  readonly fixture: AdmittedFixture;
  readonly onCommitted: (
    values: Readonly<Record<string, WireValue>>,
    outcome: ReturnType<FormHandle['applyProposal']>,
  ) => void;
}

/** The host half of the alternative journey: derive first, then retire and apply on acceptance. */
function AlternativeHost(props: AlternativeHostProps): ReactElement {
  const [staged, setStaged] = useState<WriteProposal | undefined>(undefined);
  const [alternative, setAlternative] = useState<Proposal | undefined>(undefined);
  return (
    <FormProvider
      compiled={props.fixture.artifact}
      initialValues={wireValuesOf(props.fixture)}
      access={[
        { fieldId: 'f_cpu', access: 'read_write' },
        { fieldId: 'f_ram', access: 'read_write' },
      ]}
      env={{ ...props.fixture.vector.env, lookup: props.fixture.store }}
      optionSources={{ us_states: usStatesLoader }}
      onWriteProposed={setStaged}
    >
      <RenderedForm fields={props.fixture.artifact.fields} translate={TRANSLATE} />
      <AlternativeChoice
        staged={staged}
        alternative={alternative}
        labelKey="suggest.cpu_40"
        onProposed={setAlternative}
        onCommitted={props.onCommitted}
      />
    </FormProvider>
  );
}

function AlternativeChoice(props: {
  readonly staged: WriteProposal | undefined;
  readonly alternative: Proposal | undefined;
  readonly labelKey: string;
  readonly onProposed: (proposal: Proposal) => void;
  readonly onCommitted: AlternativeHostProps['onCommitted'];
}): ReactElement {
  const form = useForm();
  const suggestion = props.staged?.addedBlockers
    .flatMap((blocker) =>
      blocker.kind === 'rule' || blocker.kind === 'unavailableOption'
        ? (blocker.suggestions ?? [])
        : [],
    )
    .find((entry) => entry.labelKey === props.labelKey);
  return (
    <>
      {suggestion === undefined ? null : (
        <guide.AlternativeButton
          suggestion={suggestion}
          from={props.staged}
          onProposed={props.onProposed}
          refusalSentence={(code) => code}
        />
      )}
      {props.alternative === undefined ? null : (
        <button
          type="button"
          onClick={() => {
            const alternative = props.alternative;
            if (alternative !== undefined) {
              applyAlternative(form, props.staged, alternative, props.onCommitted);
            }
          }}
        >
          Apply alternative
        </button>
      )}
    </>
  );
}

/** A real multi-operation user write: add a quoted row and claim the grant in one batch. */
function StageStructuralBatch(props: {
  readonly workCode: 'heat_pump_install' | 'solar_thermal';
}): ReactElement {
  const form = useForm();
  return (
    <button
      type="button"
      onClick={() => {
        form.batch([
          {
            kind: 'append',
            fieldId: 'f_works',
            value: {
              f_work_code: props.workCode,
              f_work_cost: { minor: '100000', currency: 'GBP', scale: 2 },
            },
            origin: 'user',
          },
          {
            kind: 'value',
            ref: { fieldId: 'f_subsidy' },
            value: true,
            origin: 'user',
          },
        ]);
      }}
    >
      Stage batch
    </button>
  );
}

interface StructuralScenario {
  readonly fixture: AdmittedFixture;
  readonly stagedWorkCode: 'heat_pump_install' | 'solar_thermal';
  readonly alternativeLabel: string;
  readonly initialWorks?: WireValue;
}

interface StructuralAlternativeHostProps extends StructuralScenario {
  readonly onCommitted: AlternativeHostProps['onCommitted'];
}

/** The row-scoped alternative must compose with, rather than erase, the batch's other row write. */
function StructuralAlternativeHost(props: StructuralAlternativeHostProps): ReactElement {
  const [staged, setStaged] = useState<WriteProposal | undefined>(undefined);
  const [alternative, setAlternative] = useState<Proposal | undefined>(undefined);
  const overlay = props.fixture.vector.input.overlay;
  if (overlay === undefined) throw new Error('the home fixture has no access overlay');
  return (
    <FormProvider
      compiled={props.fixture.artifact}
      initialValues={{
        ...wireValuesOf(props.fixture),
        f_subsidy: false,
        ...(props.initialWorks === undefined ? {} : { f_works: props.initialWorks }),
      }}
      overlay={overlay}
      env={{ ...props.fixture.vector.env, lookup: props.fixture.store }}
      onWriteProposed={setStaged}
    >
      <StageStructuralBatch workCode={props.stagedWorkCode} />
      <AlternativeChoice
        staged={staged}
        alternative={alternative}
        labelKey={props.alternativeLabel}
        onProposed={setAlternative}
        onCommitted={props.onCommitted}
      />
    </FormProvider>
  );
}

function HandleCapture(props: { readonly onHandle: (form: FormHandle) => void }): null {
  const form = useForm();
  const onHandle = props.onHandle;
  useEffect(() => {
    onHandle(form);
  }, [form, onHandle]);
  return null;
}

/** The production Web/Storybook journey over the same staged structural batch. */
function SharedStructuralAlternativeHost(
  props: StructuralScenario & {
    readonly onHandle: (form: FormHandle) => void;
  },
): ReactElement {
  const stage = useConfirmationStage();
  const overlay = props.fixture.vector.input.overlay;
  if (overlay === undefined) throw new Error('the home fixture has no access overlay');
  return (
    <FormProvider
      compiled={props.fixture.artifact}
      initialValues={{
        ...wireValuesOf(props.fixture),
        f_subsidy: false,
        ...(props.initialWorks === undefined ? {} : { f_works: props.initialWorks }),
      }}
      overlay={overlay}
      env={{ ...props.fixture.vector.env, lookup: props.fixture.store }}
      onWriteProposed={stage.onWriteProposed}
    >
      <StageStructuralBatch workCode={props.stagedWorkCode} />
      <Configurator stage={stage} fields={props.fixture.artifact.fields} />
      <HandleCapture onHandle={props.onHandle} />
    </FormProvider>
  );
}

/** The production confirmation journey with its committed-state publish observer attached. */
function SharedPublishHost(props: {
  readonly fixture: AdmittedFixture;
  readonly onPublish: () => void;
  readonly onHandle: (form: FormHandle) => void;
}): ReactElement {
  const stage = useConfirmationStage();
  return (
    <FormProvider
      compiled={props.fixture.artifact}
      initialValues={wireValuesOf(props.fixture)}
      access={[
        { fieldId: 'f_cpu', access: 'read_write' },
        { fieldId: 'f_ram', access: 'read_write' },
      ]}
      env={{ ...props.fixture.vector.env, lookup: props.fixture.store }}
      optionSources={{ us_states: usStatesLoader }}
      onWriteProposed={stage.onWriteProposed}
      onPublish={props.onPublish}
    >
      <RenderedForm fields={props.fixture.artifact.fields} translate={TRANSLATE} />
      <Configurator stage={stage} fields={props.fixture.artifact.fields} />
      <HandleCapture onHandle={props.onHandle} />
    </FormProvider>
  );
}

function sharedStructuralRecord(
  props: StructuralScenario & {
    readonly alternativeText: string;
  },
): Readonly<Record<string, WireValue>> {
  let handle: FormHandle | undefined;
  render(
    <SharedStructuralAlternativeHost
      {...props}
      onHandle={(form) => {
        handle = form;
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Stage batch' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: props.alternativeText }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Apply this change' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  if (handle === undefined) throw new Error('the shared configurator did not mount');
  return handle.getValues();
}

function workCodesOf(values: Readonly<Record<string, WireValue>>): readonly unknown[] {
  const works = values['f_works'];
  if (!Array.isArray(works)) throw new Error('the committed record has no quoted-work list');
  return works.map((row) =>
    typeof row === 'object' && row !== null && !Array.isArray(row) ? row['f_work_code'] : undefined,
  );
}

function applyAlternative(
  form: FormHandle,
  staged: WriteProposal | undefined,
  alternative: Proposal,
  onCommitted: AlternativeHostProps['onCommitted'],
): void {
  if (staged === undefined) {
    const outcome = form.applyProposal(alternative);
    onCommitted(form.getValues(), outcome);
    return;
  }
  // The guide's accept spelling: the derived proposal's own members, `delta` left a getter so
  // accepting seals no report the confirmation did not already read, and the staged write's
  // sequence and binding so this one apply retires it and commits with one publish.
  const sequenced: WriteProposal = {
    outcome: alternative.outcome,
    operations: alternative.operations,
    candidate: alternative.candidate,
    addedBlockers: alternative.addedBlockers,
    get delta() {
      return alternative.delta;
    },
    sequence: staged.sequence,
    binding: staged.binding,
  };
  const outcome = form.applyProposal(sequenced);
  onCommitted(form.getValues(), outcome);
}

describe('the host guide confirmation', () => {
  it('moves focus into the dialog when a staged write opens it', () => {
    renderHostGuideConfirmation();
    stageMemory();

    const dialog = screen.getByRole('dialog', { name: 'Confirm change' });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('closes on decline and retains the committed memory choice', () => {
    renderHostGuideConfirmation();
    stageMemory();

    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));

    expect(memoryOption(16).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(memoryOption(128));
  });

  it('closes on accept after committing the exact staged choice', () => {
    renderHostGuideConfirmation();
    stageMemory();

    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));

    expect(memoryOption(128).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(memoryOption(128));
  });
});

describe('the shared configurator alternative composition', () => {
  it('publishes once when an alternative retires and applies its staged change', () => {
    let publishes = 0;
    let handle: FormHandle | undefined;
    render(
      <SharedPublishHost
        fixture={laptop()}
        onPublish={() => {
          publishes += 1;
        }}
        onHandle={(form) => {
          handle = form;
        }}
      />,
    );
    fireEvent.click(memoryOption(128));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to the 40 core processor' }));
    publishes = 0;

    fireEvent.click(screen.getByRole('button', { name: 'Apply this change' }));

    expect(handle?.getValues()).toMatchObject({ f_cpu: 'core_40', f_ram: 128 });
    expect(publishes).toBe(1);
  });

  it('keeps an unrelated append when the host removes a different row', () => {
    const values = sharedStructuralRecord({
      fixture: namedFixture('home-upgrade'),
      stagedWorkCode: 'heat_pump_install',
      alternativeLabel: 'suggest.remove_work',
      alternativeText: 'Remove this quoted work',
    });
    expect(workCodesOf(values)).toEqual(['loft_insulation', 'heat_pump_install']);
  });

  it('keeps an unrelated append when the host appends the missing quote', () => {
    const values = sharedStructuralRecord({
      fixture: namedFixture('home-upgrade'),
      initialWorks: [
        {
          f_work_code: 'loft_insulation',
          f_work_cost: { minor: '120000', currency: 'GBP', scale: 2 },
        },
      ],
      stagedWorkCode: 'solar_thermal',
      alternativeLabel: 'suggest.add_heat_pump',
      alternativeText: 'Add the heat pump installation to the quoted works',
    });
    expect(workCodesOf(values)).toEqual(['loft_insulation', 'solar_thermal', 'heat_pump_install']);
  });
});

describe('the configurator guide alternative', () => {
  it('keeps an unrelated append when a row-removal alternative joins its staged batch', () => {
    let committed:
      | {
          readonly values: Readonly<Record<string, WireValue>>;
          readonly outcome: ReturnType<FormHandle['applyProposal']>;
        }
      | undefined;
    render(
      <StructuralAlternativeHost
        fixture={namedFixture('home-upgrade')}
        stagedWorkCode="heat_pump_install"
        alternativeLabel="suggest.remove_work"
        onCommitted={(values, outcome) => {
          committed = { values, outcome };
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stage batch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove this quoted work' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply alternative' }));

    expect(committed?.outcome.outcome).toBe('committed');
    expect(workCodesOf(committed?.values ?? {})).toEqual(['loft_insulation', 'heat_pump_install']);
  });

  it('keeps an unrelated append when an append alternative joins its staged batch', () => {
    let committed:
      | {
          readonly values: Readonly<Record<string, WireValue>>;
          readonly outcome: ReturnType<FormHandle['applyProposal']>;
        }
      | undefined;
    render(
      <StructuralAlternativeHost
        fixture={namedFixture('home-upgrade')}
        initialWorks={[
          {
            f_work_code: 'loft_insulation',
            f_work_cost: { minor: '120000', currency: 'GBP', scale: 2 },
          },
        ]}
        stagedWorkCode="solar_thermal"
        alternativeLabel="suggest.add_heat_pump"
        onCommitted={(values, outcome) => {
          committed = { values, outcome };
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stage batch' }));
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Add the heat pump installation to the quoted works',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Apply alternative' }));

    expect(committed?.outcome.outcome).toBe('committed');
    expect(workCodesOf(committed?.values ?? {})).toEqual([
      'loft_insulation',
      'solar_thermal',
      'heat_pump_install',
    ]);
  });

  it('applies the processor repair together with the staged memory choice', () => {
    let committed:
      | {
          readonly values: Readonly<Record<string, WireValue>>;
          readonly outcome: ReturnType<FormHandle['applyProposal']>;
        }
      | undefined;
    render(
      <AlternativeHost
        fixture={laptop()}
        onCommitted={(values, outcome) => {
          committed = { values, outcome };
        }}
      />,
    );
    fireEvent.click(memoryOption(128));

    fireEvent.click(screen.getByRole('button', { name: 'Switch to the 40 core processor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply alternative' }));

    expect(committed?.outcome.outcome).toBe('committed');
    expect(committed?.values).toMatchObject({ f_cpu: 'core_40', f_ram: 128 });
  });
});
