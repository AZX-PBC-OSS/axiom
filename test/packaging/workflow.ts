import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';

/**
 * A GitHub workflow, parsed rather than indentation-guessed.
 *
 * A workflow is YAML, and `yaml` is the parser this repository already ships. Reading it as text —
 * searching for a needle, slicing a job's block by its indentation, stripping comment lines before
 * ordering two commands — makes the answer depend on how the document is spelled rather than on
 * what it says: a folded scalar, a flow mapping, a reordered key or an inserted comment changes the
 * verdict without changing the workflow. This module hands every gate the same parsed document.
 *
 * The shell inside a `run:` block is still text, because it *is* text: the runner hands those bytes
 * to a shell. A gate that executes or orders a step reads the parsed `steps` array to identify the
 * step and the run block to identify the command.
 */

/** The repository root, resolved from this module rather than from the caller's cwd. */
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

/** A JSON-like value, as `yaml` and `JSON.parse` hand it over. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One step, with the fields a lane is held to. */
export interface WorkflowStep {
  /** The step's position in the job, so an order claim names a position rather than a byte offset. */
  readonly index: number;
  readonly name: string | undefined;
  readonly uses: string | undefined;
  readonly run: string | undefined;
  readonly env: Readonly<Record<string, unknown>>;
  readonly with: Readonly<Record<string, unknown>>;
  readonly raw: Readonly<Record<string, unknown>>;
}

/** One job, with its steps already ordered as the runner will execute them. */
export interface WorkflowJob {
  /** The mapping key under `jobs:` — the id `needs:` names. */
  readonly id: string;
  /** The `name:` a run displays, when the job states one. */
  readonly name: string | undefined;
  readonly needs: readonly string[];
  readonly env: Readonly<Record<string, unknown>>;
  readonly permissions: unknown;
  readonly steps: readonly WorkflowStep[];
  readonly raw: Readonly<Record<string, unknown>>;
}

/** One workflow file, parsed. */
export interface Workflow {
  readonly file: string;
  readonly document: Readonly<Record<string, unknown>>;
  readonly jobs: readonly WorkflowJob[];
}

function recordAt(value: unknown): Readonly<Record<string, unknown>> {
  return isRecord(value) ? value : {};
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function stepOf(value: unknown, index: number): WorkflowStep | undefined {
  if (!isRecord(value)) return undefined;
  return {
    index,
    name: stringOf(value['name']),
    uses: stringOf(value['uses']),
    run: stringOf(value['run']),
    env: recordAt(value['env']),
    with: recordAt(value['with']),
    raw: value,
  };
}

function needsOf(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value];
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function jobOf(id: string, value: unknown): WorkflowJob | undefined {
  if (!isRecord(value)) return undefined;
  const stepsValue = value['steps'];
  const steps = Array.isArray(stepsValue)
    ? stepsValue.flatMap((step, index) => {
        const parsed = stepOf(step, index);
        return parsed === undefined ? [] : [parsed];
      })
    : [];
  return {
    id,
    name: stringOf(value['name']),
    needs: needsOf(value['needs']),
    env: recordAt(value['env']),
    permissions: value['permissions'],
    steps,
    raw: value,
  };
}

/**
 * Parse workflow text.
 *
 * A document that is not a mapping, or that declares no `jobs:` mapping, is a failure rather than
 * an empty workflow: every rule below is phrased over jobs, and a silent empty list would satisfy
 * each one.
 */
export function parseWorkflowText(file: string, text: string): Workflow {
  const parsed: unknown = parseYaml(text);
  if (!isRecord(parsed)) throw new Error(`${file} is not a YAML mapping`);
  const jobsValue = parsed['jobs'];
  if (!isRecord(jobsValue)) throw new Error(`${file} declares no jobs mapping`);
  const jobs = Object.entries(jobsValue).flatMap(([id, value]) => {
    const job = jobOf(id, value);
    return job === undefined ? [] : [job];
  });
  if (jobs.length !== Object.keys(jobsValue).length) {
    throw new Error(`${file} has a job that is not a YAML mapping`);
  }
  return { file, document: parsed, jobs };
}

/** Read and parse one repository-relative workflow file. */
export function readWorkflow(relative: string): Workflow {
  return parseWorkflowText(relative, readFileSync(path.join(REPO_ROOT, relative), 'utf8'));
}

/** One job by id. A missing job is an error, never an empty block a rule can pass over. */
export function jobNamed(workflow: Workflow, id: string): WorkflowJob {
  const job = workflow.jobs.find((candidate) => candidate.id === id);
  if (job === undefined) throw new Error(`${workflow.file} declares no job "${id}"`);
  return job;
}

/** One step by its displayed name. Missing and ambiguous names are both errors. */
export function stepNamed(job: WorkflowJob, name: string): WorkflowStep {
  const matches = job.steps.filter((step) => step.name === name);
  const step = matches[0];
  if (step === undefined) throw new Error(`job "${job.id}" declares no step "${name}"`);
  if (matches.length > 1) throw new Error(`job "${job.id}" names the step "${name}" twice`);
  return step;
}

/** Every run block in a workflow, with the job that owns it. */
export function runBlocks(workflow: Workflow): readonly {
  readonly job: WorkflowJob;
  readonly step: WorkflowStep;
  readonly run: string;
}[] {
  return workflow.jobs.flatMap((job) =>
    job.steps.flatMap((step) => (step.run === undefined ? [] : [{ job, step, run: step.run }])),
  );
}

/** Every string value inside a value, at any depth. */
export function stringsIn(value: unknown): readonly string[] {
  const found: string[] = [];
  const visit = (candidate: unknown): void => {
    if (typeof candidate === 'string') {
      found.push(candidate);
      return;
    }
    if (Array.isArray(candidate)) {
      for (const entry of candidate) visit(entry);
      return;
    }
    if (isRecord(candidate)) {
      for (const entry of Object.values(candidate)) visit(entry);
    }
  };
  visit(value);
  return found;
}

/** A workflow's `on:` value, still unparsed into an event shape. */
function workflowTrigger(workflow: Workflow): unknown {
  return workflow.document['on'];
}

/** The trigger configuration for one event, or `undefined` when the event is not declared. */
export function triggerOf(workflow: Workflow, event: string): unknown {
  const trigger = workflowTrigger(workflow);
  return isRecord(trigger) ? trigger[event] : undefined;
}

/** A `workflow_dispatch` input mapping, or an empty one when the workflow declares no dispatch. */
export function workflowDispatchInputs(workflow: Workflow): Readonly<Record<string, unknown>> {
  const dispatch = triggerOf(workflow, 'workflow_dispatch');
  if (!isRecord(dispatch)) return {};
  const inputs = dispatch['inputs'];
  return isRecord(inputs) ? inputs : {};
}

/** Every event name the workflow responds to. */
export function triggerEvents(workflow: Workflow): readonly string[] {
  const trigger = workflowTrigger(workflow);
  if (typeof trigger === 'string') return [trigger];
  if (Array.isArray(trigger)) {
    return trigger.filter((event): event is string => typeof event === 'string');
  }
  return isRecord(trigger) ? Object.keys(trigger) : [];
}

/** The tag patterns a `push:` trigger names, read from the parsed trigger mapping. */
export function pushTags(workflow: Workflow): readonly string[] {
  const trigger = workflowTrigger(workflow);
  if (!isRecord(trigger) || !isRecord(trigger['push'])) return [];
  const tags = trigger['push']['tags'];
  if (typeof tags === 'string') return [tags];
  if (!Array.isArray(tags)) return [];
  return tags.filter((tag): tag is string => typeof tag === 'string');
}
