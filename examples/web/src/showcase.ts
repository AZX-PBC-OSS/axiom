import type { CompiledField, CompiledSchema, LayoutNode } from '@azx-pbc/axiom-runtime';

/**
 * What the landing page says about each fixture, and what the compiled artifact itself says.
 *
 * The hand-written half is a title and one sentence: a business reader needs to know what the
 * form is for before they know what it proves. The derived half is read from the compiled
 * artifact — field kinds present, rule kinds present, layout depth, tables referenced, locales
 * and signature coverage — so the capability tags cannot claim something the document does not
 * contain. A fixture added to the corpus appears with a generic title and its own honest tags
 * without an edit here.
 */

/**
 * The jobs a non-technical reader is looking for. This is the page's primary grouping: a card is
 * filed under the job someone would open the form to do, and the capability chips beside it are
 * secondary detail read from the artifact.
 */
export const JOB_GROUPS = [
  {
    id: 'collect',
    title: 'Collect a request',
    description: 'Capture who is asking, what they need and how to reach them.',
  },
  {
    id: 'assess',
    title: 'Assess a site',
    description: 'Record what was found, what it means and whether the work can close out.',
  },
  {
    id: 'quote',
    title: 'Quote with line items',
    description: 'Price a job line by line and reconcile the total.',
  },
  {
    id: 'configure',
    title: 'Configure a product',
    description:
      'Choose the parts, watch the price the choice computes, and be told when a part does not fit.',
  },
  {
    id: 'feedback',
    title: 'Get feedback',
    description: 'Ask for a rating and a reason, with follow-up questions that matter.',
  },
  {
    id: 'book',
    title: 'Book a time',
    description: 'Turn a requested window into an offered slot.',
  },
  {
    id: 'branch',
    title: 'Ask a follow-up',
    description: 'Show the next question only when the answer calls for it.',
  },
] as const;

export type JobId = (typeof JOB_GROUPS)[number]['id'];

/** The job a fixture is filed under, and the sentence a reader sees first. */
const JOB_BY_NAME: Readonly<Record<string, JobId>> = {
  signup: 'collect',
  project: 'collect',
  'lead-form': 'collect',
  'intake-request': 'branch',
  'pet-branch': 'branch',
  'home-inspection': 'assess',
  'site-visit': 'assess',
  'site-evidence': 'assess',
  'case-review': 'assess',
  'access-handover': 'assess',
  'request-assessment': 'assess',
  'quote-lines': 'quote',
  'cost-list': 'quote',
  'row-totals': 'quote',
  'rate-table': 'quote',
  'row-checks': 'assess',
  laptop: 'configure',
  car: 'configure',
  'home-upgrade': 'configure',
  'branching-form': 'branch',
  'topic-list': 'feedback',
  'request-info': 'feedback',
  'feedback-form': 'feedback',
  'bug-report': 'feedback',
  scheduling: 'book',
  'book-visit': 'book',
  'booking-form': 'book',
};

export function jobOf(name: string): JobId {
  return JOB_BY_NAME[name] ?? 'collect';
}

export function jobGroupOf(id: JobId): (typeof JOB_GROUPS)[number] {
  const group = JOB_GROUPS.find((entry) => entry.id === id);
  if (group === undefined) throw new Error(`unknown job group ${id}`);
  return group;
}

/**
 * The order a group shows its cards in: strongest example first, the rest after it. A fixture
 * this list does not name sorts after the named ones, so a new corpus entry is visible without
 * an edit here even before its copy is written.
 */
export const JOB_STRONGEST: Readonly<Record<JobId, readonly string[]>> = {
  collect: ['signup', 'project'],
  assess: ['home-inspection', 'site-visit', 'row-checks', 'site-evidence', 'case-review'],
  quote: ['quote-lines', 'row-totals', 'cost-list', 'rate-table'],
  configure: ['laptop', 'car', 'home-upgrade'],
  feedback: ['request-info', 'topic-list'],
  book: ['scheduling'],
  branch: ['branching-form', 'intake-request'],
};

export function jobRankOf(job: JobId, name: string): number {
  const index = JOB_STRONGEST[job].indexOf(name);
  return index === -1 ? JOB_STRONGEST[job].length : index;
}

/** The capability groups the landing page is organised by, in display order. */
export const CAPABILITY_GROUPS = [
  {
    id: 'scheduling',
    title: 'Scheduling',
    description: 'A requested window becomes a host-offered time slot.',
  },
  {
    id: 'feedback',
    title: 'Feedback',
    description: 'Ratings, rankings and comment, with follow-up questions.',
  },
  {
    id: 'assessment',
    title: 'Assessment',
    description: 'Checks, gates and screens folded into one decision.',
  },
  {
    id: 'rows_money',
    title: 'Rows and money',
    description: 'Repeating records, typed money and computed totals.',
  },
  {
    id: 'conditional_fields',
    title: 'Conditional fields',
    description: 'Fields that appear only when an earlier answer makes them relevant.',
  },
  {
    id: 'branching_pages',
    title: 'Branching pages',
    description: 'A page or step that appears only when the record needs it.',
  },
] as const;

export type Capability = (typeof CAPABILITY_GROUPS)[number]['id'];

/** The groups in a lookup shape, derived from the one tuple above. */
const GROUP_BY_ID = new Map<Capability, (typeof CAPABILITY_GROUPS)[number]>(
  CAPABILITY_GROUPS.map((group) => [group.id, group] as const),
);

/** One fixture's title, purpose, job and the one thing a reader should try. */
export interface FixtureShowcase {
  readonly title: string;
  readonly summary: string;
  readonly tryThis: string;
}

/** The entries this repository writes by hand, keyed by the fixture directory's name. */
const SHOWCASE: Readonly<Record<string, FixtureShowcase>> = {
  signup: {
    title: 'Sign-up',
    summary:
      'Identity, contact and consent for a new account, with every validation class in one place.',
    tryThis: 'Type an invalid email, then fix it and watch the summary clear.',
  },
  scheduling: {
    title: 'Service visit',
    summary: 'A requested window becomes an offered slot, with a price and a signature.',
    tryThis: 'Choose a slot for the requested window and submit the visit.',
  },
  'home-inspection': {
    title: 'Site close-out',
    summary:
      'A multipage safety inspection that folds seven checks into one close-out gate and seals a signed report.',
    tryThis: 'Clear a safety answer and watch the close-out gate block submission.',
  },
  'site-visit': {
    title: 'Measure totals',
    summary:
      'Rooms and measures with per-row eligibility from a decision table and a total that must reconcile.',
    tryThis: 'Clear a room in a measure row and watch that row fail.',
  },
  'request-info': {
    title: 'Feedback request',
    summary:
      'A rating and a ranking whose pet branch is excluded from the submission, with a signature that cannot shrink.',
    tryThis: 'Turn off “There is a pet” and watch the pet fields disappear.',
  },
  'intake-request': {
    title: 'Site request',
    summary:
      'A request for site work with contact details and an access section that appears only when access is needed.',
    tryThis: 'Choose “Installation” to reveal site access, then “Repair” to hide it.',
  },
  'case-review': {
    title: 'Case review',
    summary: 'A supervisor review of a visit, with a summary length check and a decision gate.',
    tryThis: 'Type a one-word visit summary and watch the length check fail.',
  },
  'quote-lines': {
    title: 'Quote with line items',
    summary: 'Line items with quantity, unit price and computed totals that must reconcile.',
    tryThis: 'Change a line quantity and watch the line total and quote total follow.',
  },
  'site-evidence': {
    title: 'Site evidence',
    summary: 'Photographic evidence with a captured time and a minimum count gate.',
    tryThis: 'Remove a photo or clear the site reference and watch the gate block.',
  },
  project: {
    title: 'Project brief',
    summary: 'A short project request with a minimum-length summary.',
    tryThis: 'Type a one-word summary and watch the minimum length fail.',
  },
  'request-assessment': {
    title: 'Assessment request',
    summary:
      'An applicant and a property with a tenure branch, an appliance list and progressive access notes.',
    tryThis: 'Change the tenure answer and watch the landlord fields appear.',
  },
  'book-visit': {
    title: 'Visit booking',
    summary:
      'An offered slot, a window rule, a dispatch-only field and a computed countdown to the visit.',
    tryThis: 'Choose a slot and watch the countdown to the visit update.',
  },
  'lead-form': {
    title: 'Lead capture',
    summary:
      'Contact details, consent, a budget range and fields that appear only when they are relevant.',
    tryThis: 'Choose “Referral” and watch the referrer field appear.',
  },
  'booking-form': {
    title: 'Group booking',
    summary:
      'A dated slot, guest rows with dietary choices and capacity read from a decision table.',
    tryThis: 'Add a guest and watch capacity respond.',
  },
  'feedback-form': {
    title: 'Service feedback',
    summary: 'A bounded rating and comment, with contact details only when consent is given.',
    tryThis: 'Choose a low rating and watch the comment become required.',
  },
  'pet-branch': {
    title: 'Household details',
    summary:
      'A closed multiselect with an other option that reveals its own text field when chosen.',
    tryThis: 'Choose “Other” and watch the text field appear.',
  },
  'cost-list': {
    title: 'Cost list',
    summary:
      'A typed list of money amounts in one currency, with a running total computed from the list.',
    tryThis: 'Add an amount and watch the total change.',
  },
  'topic-list': {
    title: 'Topic list',
    summary:
      'A closed list of review topics that must be published and unique, with a distinct count.',
    tryThis: 'Add the same topic twice, then add one outside the list, and watch the page refuse.',
  },
  'row-totals': {
    title: 'Row totals',
    summary:
      'A table of rows with an amount and an approval flag, and totals computed from the rows.',
    tryThis: 'Change a row’s amount and watch the total and approved count move.',
  },
  'row-checks': {
    title: 'Row checks',
    summary: 'One condition tested against every row, with the page gate reading the answer.',
    tryThis: 'Set one item’s Ready to off and see the page refuse to submit.',
  },
  'branching-form': {
    title: 'Branching form',
    summary: 'A follow-up page that appears only when the request asks for a follow-up.',
    tryThis: 'Turn on “Does this need a follow-up?” and watch the Follow-up page appear.',
  },
  'rate-table': {
    title: 'Decision table',
    summary: 'The rate is chosen by a lookup from a published table using band and region.',
    tryThis: 'Change the region and watch the rate the table picks change.',
  },
  'bug-report': {
    title: 'Bug report',
    summary:
      'A severity, the affected platforms, reproduction steps and a blocker that must state the user impact.',
    tryThis: 'Choose “Blocker”, shorten the actual result, and watch the impact rule fail.',
  },
  laptop: {
    title: 'Laptop configurator',
    summary:
      'Parts, a computed price, and a sales tax resolved from the ZIP code against a demonstration table.',
    tryThis:
      'Choose 128 GB of memory with the 24 core processor, then follow the alternative the dialog offers.',
  },
  car: {
    title: 'Car configurator',
    summary:
      'Trim, wheels and a computed price, where the 21 inch wheels are offered only with the Sport trim.',
    tryThis: 'Choose 19 inch wheels, then 21 inch, and take one of the three alternatives.',
  },
  'home-upgrade': {
    title: 'Home upgrade grant',
    summary:
      'Heating, income band and a grant some households cannot claim, decided again by the server.',
    tryThis:
      'Choose a gas boiler while the grant is claimed, keep the answer, then follow the heating alternative in the readiness summary.',
  },
  'access-handover': {
    title: 'Case handover',
    summary:
      'A record the backend partly holds: a redacted client name, a masked case reference, a stored write-only note, a capability-gated staff section and a server check.',
    tryThis:
      'Open it as the referrer, fill the summary the page can still ask for, then submit and read what the server settled. Switch to the supervisor to see the capability-gated section.',
  },
};

/**
 * The title and purpose of one fixture, falling back to its directory name.
 *
 * The fallback is deliberate: another agent may add a fixture to the corpus before anyone
 * writes a sentence for it, and a card with its own machine name is more useful than a card
 * that says nothing. No entry is required for the page to list a fixture.
 */
export const GENERIC_SUMMARY =
  'A committed business-process fixture. Its capabilities are read from the compiled artifact at run time.';
export const GENERIC_TRY = 'Open the form and change one answer.';

/**
 * The fallback is for a name that is not in the registry at all (a test mock, a stale link).
 * A fixture in the registry must have hand-written copy: `showcase.test.ts` fails the suite if
 * any one of them reaches this function without an entry.
 */
export function hasShowcaseEntry(name: string): boolean {
  return SHOWCASE[name] !== undefined;
}

export function showcaseOf(name: string): FixtureShowcase {
  const written = SHOWCASE[name];
  if (written !== undefined) return written;
  return {
    title: humanise(name),
    summary: GENERIC_SUMMARY,
    tryThis: GENERIC_TRY,
  };
}

/** `site-visit` becomes `Site visit`; an empty name stays empty. */
export function humanise(name: string): string {
  const words = name.replaceAll('_', ' ').replaceAll('-', ' ').trim();
  if (words === '') return name;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** One capability a fixture exercises, with the evidence the artifact states for it. */
export interface CapabilityEvidence {
  readonly id: Capability;
  readonly evidence: readonly string[];
}

/** A fact the card states beside the groups it belongs to. */
export interface FixtureSignal {
  readonly label: string;
}

/** Everything the landing page derives from one compiled artifact. */
export interface FixtureCoverage {
  readonly capabilities: readonly CapabilityEvidence[];
  readonly signals: readonly FixtureSignal[];
  readonly fields: number;
  readonly rules: number;
}

/** One field declaration, its repeating-record members included. */
function visitFields(
  fields: readonly CompiledField[],
  visit: (field: CompiledField) => void,
): void {
  for (const field of fields) {
    visit(field);
    if (field.fields !== undefined) visitFields(field.fields, visit);
  }
}

interface LayoutFacts {
  readonly sections: number;
  readonly steps: number;
  readonly conditionalSteps: number;
  readonly depth: number;
  readonly wizard: boolean;
}

/** What the layout grammar uses, read in one walk of the tree. */
function layoutFactsOf(nodes: readonly LayoutNode[]): LayoutFacts {
  let sections = 0;
  let steps = 0;
  let conditionalSteps = 0;
  let depth = 0;
  let wizard = false;
  const walk = (children: readonly LayoutNode[], level: number): void => {
    depth = Math.max(depth, level);
    for (const node of children) {
      switch (node.kind) {
        case 'section':
          sections += 1;
          walk(node.children, level + 1);
          break;
        case 'group':
          walk(node.children, level + 1);
          break;
        case 'wizard':
          wizard = true;
          walk(node.children, level + 1);
          break;
        case 'step':
          steps += 1;
          if (node.visibleWhen !== undefined) conditionalSteps += 1;
          walk(node.children, level + 1);
          break;
        case 'field':
        case 'heading':
        case 'callout':
        case 'divider':
        case 'sop_block':
        case 'summary_card':
          break;
      }
    }
  };
  walk(nodes, 1);
  return { sections, steps, conditionalSteps, depth, wizard };
}

/** The controls that ask for an opinion rather than a fact. */
const FEEDBACK_CONTROLS: ReadonlySet<string> = new Set(['rating', 'likert', 'rank']);

/**
 * The capabilities one compiled artifact really exercises.
 *
 * Every branch reads declarations, rule kinds or layout nodes. Nothing here consults the
 * fixture's name, so a renamed directory cannot change what the page says the document does,
 * and a document that loses its gate loses its assessment tag on the next build.
 */
export function coverageOf(artifact: CompiledSchema): FixtureCoverage {
  let fields = 0;
  let timeslots = 0;
  let hostSources = 0;
  let feedbackControls = 0;
  let lists = 0;
  let money = 0;
  let signatures = 0;
  visitFields(artifact.fields, (field) => {
    fields += 1;
    if (field.primitive === 'timeslot' || field.control === 'timeslot') timeslots += 1;
    if (field.optionSource?.kind === 'host') hostSources += 1;
    if (field.control !== undefined && FEEDBACK_CONTROLS.has(field.control)) feedbackControls += 1;
    if (field.primitive === 'array') lists += 1;
    if (field.primitive === 'money' || field.items?.primitive === 'money') money += 1;
    if (field.covers !== undefined) signatures += 1;
  });

  const rules = artifact.rules ?? [];
  const gates = rules.filter((rule) => rule.kind === 'gate').length;
  const screens = rules.filter((rule) => rule.kind === 'screen').length;
  const visibility = rules.filter((rule) => rule.kind === 'visible').length;
  const layout = layoutFactsOf(artifact.layout ?? []);
  const locales = artifact.locales ?? [];
  const tables = artifact.datasets ?? [];

  const capabilities: CapabilityEvidence[] = [];
  if (timeslots > 0 || hostSources > 0) {
    capabilities.push({
      id: 'scheduling',
      evidence: [
        ...(timeslots > 0 ? [`${String(timeslots)} time-slot field`] : []),
        ...(hostSources > 0 ? [`${String(hostSources)} host option source`] : []),
      ],
    });
  }
  if (feedbackControls > 0) {
    capabilities.push({
      id: 'feedback',
      evidence: [`${String(feedbackControls)} rating or ranking control`],
    });
  }
  if (gates > 0 || screens > 0) {
    capabilities.push({
      id: 'assessment',
      evidence: [
        ...(gates > 0 ? [`${String(gates)} gate`] : []),
        ...(screens > 0 ? [`${String(screens)} screen`] : []),
      ],
    });
  }
  if (lists > 1 || money >= 2) {
    capabilities.push({
      id: 'rows_money',
      evidence: [
        ...(lists > 0 ? [`${String(lists)} list field`] : []),
        ...(money > 0 ? [`${String(money)} money field`] : []),
      ],
    });
  }
  if (visibility > 0) {
    capabilities.push({
      id: 'conditional_fields',
      evidence: [`${String(visibility)} field visibility rule`],
    });
  }
  if (layout.conditionalSteps > 0) {
    capabilities.push({
      id: 'branching_pages',
      evidence: [`${String(layout.conditionalSteps)} conditional page`],
    });
  }

  const signals: FixtureSignal[] = [
    { label: `${String(fields)} fields` },
    ...(locales.length > 1 ? [{ label: `${String(locales.length)} locales` }] : []),
    ...(tables.length > 0
      ? [{ label: `${String(tables.length)} ${tables.length === 1 ? 'table' : 'tables'}` }]
      : []),
    ...(signatures > 0 ? [{ label: 'signature coverage' }] : []),
    ...(layout.depth > 2 ? [{ label: `${String(layout.depth)} layout levels` }] : []),
  ];

  return {
    capabilities,
    signals,
    fields,
    rules: rules.length,
  };
}

/** The heading and sentence a capability group shows. */
export function groupOf(id: Capability): (typeof CAPABILITY_GROUPS)[number] {
  const group = GROUP_BY_ID.get(id);
  if (group === undefined) throw new Error(`unknown capability group ${id}`);
  return group;
}
