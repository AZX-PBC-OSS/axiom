import {
  Alert,
  Badge,
  Button,
  Card,
  Divider,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import {
  renderLayout,
  renderValueText,
  useField,
  useFieldArray,
  useFieldVisible,
  useFields,
  useForm,
  useFormState,
  useFormatMessage,
  useIdPrefix,
  useLayout,
  useSchema,
  useStep,
  useWizard,
} from '@azx-pbc/axiom-react';
import type {
  RenderCalloutNode,
  RenderGroupNode,
  RenderNode,
  RenderRecordsNode,
  RenderRecordNode,
  RenderSectionNode,
  RenderStepNode,
  RenderTranslate,
  RenderWizardNode,
  RowRef,
} from '@azx-pbc/axiom-react';
import type { CompiledField, WireValue } from '@azx-pbc/axiom-runtime';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { displayValue } from './artifact';
import { clearDraft, readDraft, receiptOf, saveDraft } from './draft';
import type { DraftRead, Receipt } from './draft';
import { useOnlineStatus } from './host-actions';
import { MantineControl } from './MantineControl';
import {
  HOST_COPY,
  blockerFieldId,
  blockerKeyOf,
  blockerSentence,
  labelKeysOf,
  labelOf,
} from './host-copy';

/**
 * The Mantine host: the artifact's own layout tree, painted with Mantine components.
 *
 * The page knows no field ids and no document shape. `useLayout` reports the presentation channel,
 * `renderLayout` turns it into nodes, and each field leaf is painted by `MantineControl`, which
 * binds it with `useField`. The wizard cursor and the step-readiness badge come from `useWizard`
 * and `useStep`; the submit bar reads `useFormState`; nothing here imports Axiom UI or CSS.
 */
export function MantineForm(): ReactElement {
  const layout = useLayout();
  const fields = useFields();
  const format = useFormatMessage();
  const nodes = renderLayout({ layout, fields, translate: format });
  const form = useForm();
  const [receipt, setReceipt] = useState<Receipt | undefined>(undefined);
  const submit = (): void => {
    void form.handleSubmit(
      (values) => {
        // The submission projection is the receipt's input: the host issues a receipt over the
        // exact bytes it would send, then drops the local draft because the record is submitted.
        setReceipt(receiptOf(values));
        clearDraft();
      },
      () => {
        setReceipt(undefined);
      },
    );
  };
  const title = format('form.title');
  return (
    <form
      noValidate
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Stack gap="lg" p="md" data-testid="mantine-form">
        <Title order={1}>{title}</Title>
        {nodes.map((node) => (
          <NodeView key={node.nodeId} node={node} translate={format} />
        ))}
        <DraftPanel key={receipt?.id ?? 'open'} />
        <SubmitBar receipt={receipt} />
        <RecordPanel />
      </Stack>
    </form>
  );
}

/** The current step, with the host-owned wizard cursor and the step's own readiness. */
function WizardView({
  node,
  translate,
}: {
  readonly node: RenderWizardNode;
  readonly translate: RenderTranslate;
}): ReactElement {
  const wizard = useWizard();
  const firstStepId = node.children[0]?.stepId;
  const step = useStep(wizard.stepId ?? firstStepId ?? '');
  const current = node.children.find((child) => child.stepId === wizard.stepId) ?? node.children[0];
  const first = wizard.visibleStepIds[0];
  const last = wizard.visibleStepIds[wizard.visibleStepIds.length - 1];
  return (
    <Stack gap="md" data-testid="wizard">
      <Group component="nav" gap="xs" aria-label="Steps">
        {node.children.map((child) => (
          <Button
            key={child.stepId}
            size="compact-sm"
            variant={child.stepId === current?.stepId ? 'filled' : 'default'}
            aria-current={child.stepId === current?.stepId ? 'step' : undefined}
            onClick={() => {
              wizard.setStepId(child.stepId);
            }}
          >
            {child.title}
          </Button>
        ))}
      </Group>
      <Badge
        data-testid="step-readiness"
        role="status"
        color={step.ready ? 'teal' : 'yellow'}
        variant="light"
      >
        {step.ready ? HOST_COPY.ready : HOST_COPY.needsAttention(step.blockers.length)}
      </Badge>
      {current === undefined ? (
        <Text c="dimmed">This form has no visible step.</Text>
      ) : (
        <StepView node={current} translate={translate} />
      )}
      <Group justify="space-between">
        <Button
          variant="default"
          disabled={wizard.stepId === undefined || wizard.stepId === first}
          onClick={wizard.previous}
        >
          {HOST_COPY.back}
        </Button>
        <Button
          disabled={wizard.stepId === undefined || wizard.stepId === last}
          onClick={wizard.next}
        >
          {HOST_COPY.next}
        </Button>
      </Group>
    </Stack>
  );
}

function StepView({
  node,
  translate,
}: {
  readonly node: RenderStepNode;
  readonly translate: RenderTranslate;
}): ReactElement {
  const prefix = useIdPrefix();
  const titleId = `${prefix}-${node.stepId}-title`;
  return (
    <Stack
      component="section"
      gap="md"
      aria-labelledby={titleId}
      data-testid={`step-${node.stepId}`}
    >
      <Title id={titleId} order={node.level}>
        {node.title}
      </Title>
      {node.description === undefined ? null : <Text c="dimmed">{node.description}</Text>}
      <SimpleGrid cols={node.columns} spacing="md">
        <ContainerChildren nodes={node.children} translate={translate} />
      </SimpleGrid>
    </Stack>
  );
}

/** One section or untitled group: a heading when it has one, then its children. */
function SectionView({
  node,
  translate,
}: {
  readonly node: RenderSectionNode | RenderGroupNode;
  readonly translate: RenderTranslate;
}): ReactElement {
  const prefix = useIdPrefix();
  const titleId = `${prefix}-${node.nodeId}-title`;
  const title = node.title;
  return (
    <Paper
      component="section"
      withBorder
      p="md"
      data-testid={`section-${node.nodeId}`}
      {...(title === undefined ? {} : { 'aria-labelledby': titleId })}
    >
      {title === undefined ? null : (
        <Title id={titleId} order={node.level}>
          {title}
        </Title>
      )}
      {node.description === undefined ? null : (
        <Text size="sm" c="dimmed" mt={4}>
          {node.description}
        </Text>
      )}
      <SimpleGrid cols={node.columns} spacing="md" mt="sm">
        <ContainerChildren nodes={node.children} translate={translate} />
      </SimpleGrid>
    </Paper>
  );
}

/** A section or step body: one grid cell per child, at the span the node declares. */
function ContainerChildren({
  nodes,
  translate,
}: {
  readonly nodes: readonly RenderNode[];
  readonly translate: RenderTranslate;
}): ReactElement {
  return (
    <>
      {nodes.map((child) => (
        <div
          key={child.nodeId}
          style={{ gridColumn: spanOf(child) }}
          {...(child.kind === 'field' ? { 'data-testid': `field-${child.fieldId}` } : {})}
        >
          <NodeView node={child} translate={translate} />
        </div>
      ))}
    </>
  );
}

/** A control's declared column span; chrome spans the whole row. */
function spanOf(node: RenderNode): string {
  switch (node.kind) {
    case 'field':
    case 'record':
    case 'records':
      return `span ${String(node.colSpan)}`;
    default:
      return '1 / -1';
  }
}

/** One node of the render tree, painted by kind. */
function NodeView({
  node,
  translate,
}: {
  readonly node: RenderNode;
  readonly translate: RenderTranslate;
}): ReactElement | null {
  switch (node.kind) {
    case 'wizard':
      return <WizardView node={node} translate={translate} />;
    case 'step':
      return <StepView node={node} translate={translate} />;
    case 'section':
    case 'group':
      return <SectionView node={node} translate={translate} />;
    case 'field':
      return <MantineControl node={node} translate={translate} />;
    case 'records':
      return <RecordsView node={node} translate={translate} />;
    case 'record':
      return <RecordView node={node} translate={translate} />;
    case 'heading':
      return (
        <Stack gap={4}>
          <Title order={node.level}>{node.title}</Title>
          {node.body === undefined ? null : <Text c="dimmed">{node.body}</Text>}
        </Stack>
      );
    case 'callout':
      return <CalloutView node={node} />;
    case 'divider':
      return <Divider my="xs" />;
    case 'sop_block':
      return (
        <Paper withBorder p="md" data-testid={`sop-${node.nodeId}`}>
          <Title order={3}>{node.title}</Title>
          {node.body === undefined ? null : <Text mt={4}>{node.body}</Text>}
        </Paper>
      );
    case 'summary_card':
      return <SummaryCard node={node} />;
    case 'error_summary':
      return <LayoutErrorSummary node={node} />;
    default:
      return assertNeverNode(node);
  }
}

function assertNeverNode(value: never): never {
  throw new Error(`unreachable layout node: ${JSON.stringify(value)}`);
}

function CalloutView({ node }: { readonly node: RenderCalloutNode }): ReactElement {
  return (
    <Alert color={toneColor(node.tone)} title={node.title} data-testid={`callout-${node.nodeId}`}>
      {node.body}
    </Alert>
  );
}

function toneColor(tone: RenderCalloutNode['tone']): string {
  switch (tone) {
    case 'info':
      return 'blue';
    case 'success':
      return 'teal';
    case 'warning':
      return 'yellow';
    case 'danger':
      return 'red';
    default:
      return assertNeverTone(tone);
  }
}

function assertNeverTone(value: never): never {
  throw new Error(`unreachable callout tone: ${JSON.stringify(value)}`);
}

/**
 * A computed readout, and the declared fields the card lists.
 *
 * `node.readouts` are the presentation channel's decided values, read live through `useLayout`'s
 * subscription. The `fields` list is read through `useField` so each listed control repaints only
 * when its own value moves.
 */
function SummaryCard({
  node,
}: {
  readonly node: Extract<RenderNode, { kind: 'summary_card' }>;
}): ReactElement {
  const prefix = useIdPrefix();
  const titleId = `${prefix}-${node.nodeId}-title`;
  return (
    <Card withBorder p="md" aria-labelledby={titleId} data-testid="summary-card">
      <Title id={titleId} order={3}>
        {node.title}
      </Title>
      {node.body === undefined ? null : <Text c="dimmed">{node.body}</Text>}
      <Table mt="sm" variant="vertical">
        <Table.Tbody>
          {node.readouts.map((readout, index) => (
            <Table.Tr key={`${String(index)}:${readout.label}`}>
              <Table.Th scope="row">{readout.label}</Table.Th>
              <Table.Td data-testid={`readout-${readoutId(readout.label)}`}>
                {readout.value === undefined ? '—' : renderValueText(readout.value, displayValue)}
              </Table.Td>
            </Table.Tr>
          ))}
          {node.fields.map((field) => (
            <SummaryField key={field.fieldId} fieldId={field.fieldId} label={field.label} />
          ))}
        </Table.Tbody>
      </Table>
    </Card>
  );
}

/** One declared field the summary card lists, read live from its binding. */
function SummaryField({
  fieldId,
  label,
}: {
  readonly fieldId: string;
  readonly label: string;
}): ReactElement {
  const field = useField(fieldId);
  return (
    <Table.Tr>
      <Table.Th scope="row">{label}</Table.Th>
      <Table.Td>{field.text === '' ? '—' : field.text}</Table.Td>
    </Table.Tr>
  );
}

/** A readout's label as a stable test id: lower-case words joined by hyphens. */
function readoutId(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-|-$/gu, '');
}

/**
 * A repeating record: one row per committed identity, edited through its own binding.
 *
 * The `key` is `row.renderKey` — the row's mounted lifetime — never the array index and never
 * `row.bindingKey`. An index key is how an edit lands on a different row after a removal, and
 * `bindingKey` is rewritten on every keystroke of the row's own natural key, so keying on it
 * remounts the row mid-typing.
 */
function RecordsView({
  node,
  translate,
}: {
  readonly node: RenderRecordsNode;
  readonly translate: RenderTranslate;
}): ReactElement {
  const rows = useFieldArray(node.fieldId);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const add = (): void => {
    setRefusal(undefined);
    const payload: Record<string, WireValue> = {};
    for (const member of node.members) {
      if (member.kind === 'field') payload[member.fieldId] = starterValue(member.declaration);
    }
    if (node.naturalKey !== undefined) payload[node.naturalKey] = freeNaturalKey(rows.rows);
    try {
      rows.append(payload);
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : HOST_COPY.rowAddFailed);
    }
  };
  const remove = (rowKey: string | number): void => {
    setRefusal(undefined);
    try {
      rows.remove(rowKey);
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : HOST_COPY.rowRemoveFailed);
    }
  };
  return (
    <Paper withBorder p="md" data-testid={`rows-${node.fieldId}`}>
      <Title order={3}>{node.label}</Title>
      {node.description === undefined ? null : (
        <Text size="sm" c="dimmed">
          {node.description}
        </Text>
      )}
      {rows.rows.length === 0 ? <Text c="dimmed">No lines yet.</Text> : null}
      {rows.rows.length === 0 ? null : (
        <Table mt="sm">
          <Table.Thead>
            <Table.Tr>
              {node.members.map((member) => (
                <Table.Th key={member.nodeId}>{member.label}</Table.Th>
              ))}
              <Table.Th>Actions</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.rows.map((row) => (
              <Table.Tr key={row.renderKey} data-testid={`row-${String(row.rowKey)}`}>
                {node.members.map((member) => (
                  <Table.Td key={member.nodeId}>
                    <MemberControl member={member} rowKey={row.rowKey} translate={translate} />
                  </Table.Td>
                ))}
                <Table.Td>
                  {rows.mutations.remove ? (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="red"
                      onClick={() => {
                        remove(row.rowKey);
                      }}
                    >
                      {HOST_COPY.removeRow(String(row.rowKey))}
                    </Button>
                  ) : null}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {rows.mutations.append ? (
        <Group mt="sm">
          <Button onClick={add}>{HOST_COPY.addRow}</Button>
        </Group>
      ) : null}
      {refusal === undefined ? null : (
        <Text size="sm" c="red" role="alert" mt="xs">
          {refusal}
        </Text>
      )}
    </Paper>
  );
}

/** A record member: a control, or a nested container the declaration places. */
function MemberControl({
  member,
  rowKey,
  translate,
}: {
  readonly member: RenderRecordsNode['members'][number];
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement | null {
  if (member.kind === 'field') {
    return (
      <MantineControl
        node={member}
        translate={translate}
        {...(rowKey === undefined ? {} : { rowKey })}
      />
    );
  }
  return (
    <VisibleContainerMemberControl
      member={member}
      translate={translate}
      {...(rowKey === undefined ? {} : { rowKey })}
    />
  );
}

/** A nested record or repeating-record member, omitted when its binding is not visible. */
function VisibleContainerMemberControl({
  member,
  rowKey,
  translate,
}: {
  readonly member: Exclude<RenderRecordsNode['members'][number], { readonly kind: 'field' }>;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement | null {
  const visible = useFieldVisible(member.fieldId, rowKey);
  if (!visible) return null;
  switch (member.kind) {
    case 'record':
      return (
        <RecordView
          node={member}
          translate={translate}
          {...(rowKey === undefined ? {} : { rowKey })}
        />
      );
    case 'records':
      if (rowKey !== undefined) {
        // v1 addresses no row for an array nested inside another array's row: the engine refuses
        // the binding (`IDENTITY_UNSUPPORTED`), so state that plainly instead of throwing out of render.
        return (
          <Text size="sm" c="dimmed" data-testid={`nested-records-${member.fieldId}`}>
            {HOST_COPY.nestedListRefused}
          </Text>
        );
      }
      return <RecordsView node={member} translate={translate} />;
  }
}

/** A single, non-repeating record: one group with one binding per member. */
function RecordView({
  node,
  rowKey,
  translate,
}: {
  readonly node: RenderRecordNode;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  return (
    <Paper withBorder p="md" data-testid={`single-record-${node.fieldId}`}>
      <Title order={3}>{node.label}</Title>
      {node.description === undefined ? null : (
        <Text size="sm" c="dimmed">
          {node.description}
        </Text>
      )}
      <Stack gap="sm" mt="sm">
        {node.members.map((member) => (
          <MemberControl
            key={member.nodeId}
            member={member}
            translate={translate}
            {...(rowKey === undefined ? {} : { rowKey })}
          />
        ))}
      </Stack>
    </Paper>
  );
}

/** Every declared member's starting value, for a host that adds a row. */
function starterValue(declaration: CompiledField): WireValue {
  switch (declaration.primitive) {
    case 'string':
      return '';
    case 'boolean':
      return false;
    case 'integer':
      return 1;
    case 'decimal':
      return '0';
    case 'date':
    case 'instant':
    case 'money':
    case 'quantity':
    case 'media_ref':
    case 'signature_ref':
    case 'timeslot':
    case 'time':
    case 'duration':
    case 'address':
    case 'coordinate':
    case 'record':
    case 'array':
      return null;
  }
}

/** The first `row_<n>` key the current rows do not already hold. */
function freeNaturalKey(rows: readonly RowRef[]): string {
  const taken = new Set(rows.map((row) => String(row.rowKey)));
  let candidate = 1;
  while (taken.has(`row_${String(candidate)}`)) candidate += 1;
  return `row_${String(candidate)}`;
}

/** The layout's own error-summary node, if a document places one. */
function LayoutErrorSummary({
  node,
}: {
  readonly node: Extract<RenderNode, { kind: 'error_summary' }>;
}): ReactElement | null {
  if (node.items.length === 0) return null;
  const seen = new Map<string, number>();
  return (
    <Alert color="red" title={HOST_COPY.submitBlocked} data-testid="layout-error-summary">
      <Stack gap={4}>
        {node.items.map((item) => {
          const base = `${item.targetId ?? 'record'}\u0000${item.message}`;
          const occurrence = seen.get(base) ?? 0;
          seen.set(base, occurrence + 1);
          const key = occurrence === 0 ? base : `${base}\u0000${String(occurrence)}`;
          return (
            <Text key={key}>
              {item.label === undefined ? item.message : `${item.label}: ${item.message}`}
            </Text>
          );
        })}
      </Stack>
    </Alert>
  );
}

/**
 * The submit bar: the one verdict a page gates on, and the sentences behind a refusal.
 *
 * It subscribes to the form summary, not to any field, so an edit to a control that changes no
 * summary fact does not repaint it. A refused submit is explained from the engine's blocker list
 * once a submission has been attempted; before that an empty required field is a question, not a
 * failure the user has been accused of.
 */
function SubmitBar({ receipt }: { readonly receipt: Receipt | undefined }): ReactElement {
  const summary = useFormState();
  const fields = useFields();
  const format = useFormatMessage();
  const labels = labelKeysOf(fields);
  const blocked = summary.submitCount > 0 && summary.verdict !== 'SUBMIT';
  return (
    <Paper withBorder p="md" data-testid="submit-bar">
      <Group justify="space-between" align="flex-start">
        <Stack gap={2}>
          <Button type="submit" loading={summary.isSubmitting}>
            Submit
          </Button>
          <Text size="xs" c="dimmed">
            {HOST_COPY.submitHint}
          </Text>
        </Stack>
        <Badge color={verdictColor(summary.verdict)}>{summary.verdict}</Badge>
      </Group>
      {blocked ? (
        <Alert color="red" title={HOST_COPY.submitBlocked} mt="md" data-testid="submit-blocked">
          <Stack gap={4}>
            {summary.blockers.map((blocker) => {
              const fieldId = blockerFieldId(blocker);
              const label = fieldId === undefined ? 'Record' : labelOf(labels, format, fieldId);
              return (
                <Text key={blockerKeyOf(blocker)}>{blockerSentence(blocker, label, format)}</Text>
              );
            })}
          </Stack>
        </Alert>
      ) : null}
      {receipt === undefined ? null : <ReceiptPanel receipt={receipt} />}
    </Paper>
  );
}

function verdictColor(verdict: 'SUBMIT' | 'BLOCKED' | 'UNDETERMINED'): string {
  switch (verdict) {
    case 'SUBMIT':
      return 'teal';
    case 'BLOCKED':
      return 'red';
    case 'UNDETERMINED':
      return 'yellow';
  }
}

/**
 * A live record, read one binding at a time.
 *
 * Every line is its own `useField` subscription, so typing in one control repaints that line and
 * the readout, not the whole panel. The panel is host chrome; it is not part of the artifact and
 * nothing in the submission depends on it.
 */
function RecordPanel(): ReactElement {
  const [opened, handlers] = useDisclosure(true);
  const fields = useFields();
  const format = useFormatMessage();
  const scalars = fields.filter(
    (field) => field.primitive !== 'array' && field.primitive !== 'record',
  );
  const arrays = fields.filter(
    (field) => field.primitive === 'array' && field.fields !== undefined,
  );
  // A scalar or attachment array (a multiselect, a tag list, a rank) has no rows to count; its
  // binding holds the list itself, so the panel shows its value the same way it shows a scalar.
  const itemArrays = fields.filter(
    (field) => field.primitive === 'array' && field.items !== undefined,
  );
  return (
    <Card withBorder p="md" data-testid="record-panel">
      <Group justify="space-between">
        <Title order={3}>{HOST_COPY.recordTitle}</Title>
        <Button size="compact-sm" variant="default" onClick={handlers.toggle}>
          {opened ? HOST_COPY.recordHide : HOST_COPY.recordToggle}
        </Button>
      </Group>
      {opened ? (
        <Stack gap={4} mt="sm">
          {scalars.map((field) => (
            <RecordLine
              key={field.fieldId}
              fieldId={field.fieldId}
              label={field.labelKey === undefined ? field.fieldId : format(field.labelKey)}
            />
          ))}
          {itemArrays.map((field) => (
            <RecordLine
              key={field.fieldId}
              fieldId={field.fieldId}
              label={field.labelKey === undefined ? field.fieldId : format(field.labelKey)}
            />
          ))}
          {arrays.map((field) => (
            <RecordRowCount
              key={field.fieldId}
              fieldId={field.fieldId}
              label={field.labelKey === undefined ? field.fieldId : format(field.labelKey)}
            />
          ))}
        </Stack>
      ) : null}
    </Card>
  );
}

/** One line of the live record, subscribed to its own binding. */
function RecordLine({
  fieldId,
  label,
}: {
  readonly fieldId: string;
  readonly label: string;
}): ReactElement {
  const field = useField(fieldId);
  return (
    <Group gap="xs">
      <Text size="sm" c="dimmed" w={180}>
        {label}
      </Text>
      <Text size="sm" data-testid={`record-${fieldId}`}>
        {field.text === '' ? '—' : field.text}
      </Text>
    </Group>
  );
}

/** An array binding's row count, from `useFieldArray` rather than from the values. */
function RecordRowCount({
  fieldId,
  label,
}: {
  readonly fieldId: string;
  readonly label: string;
}): ReactElement {
  const rows = useFieldArray(fieldId);
  return (
    <Group gap="xs">
      <Text size="sm" c="dimmed" w={180}>
        {label}
      </Text>
      <Text size="sm" data-testid={`record-rows-${fieldId}`}>
        {String(rows.rows.length)}
      </Text>
    </Group>
  );
}

/**
 * The host's draft panel: save the live record to this device, restore it, or discard it.
 *
 * Nothing here is Axiom's: the library owns the record and the submission projection, and the
 * page owns where a draft lives. The save is a local-storage write, so it works with no network;
 * the restore crosses the runtime's wire reader again (`readDraft`), so a stored record cannot
 * seed a session the boundary would refuse. A restore is a `reset`, which re-baselines the
 * session and clears the dirty and touched sets.
 */
function DraftPanel(): ReactElement {
  const form = useForm();
  const schema = useSchema();
  const online = useOnlineStatus();
  const [available, setAvailable] = useState<DraftRead>(() => readDraft(schema));
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const save = (): void => {
    setNotice(undefined);
    setFailure(undefined);
    const result = saveDraft(schema, form.getValues());
    if ('failure' in result) {
      setFailure(HOST_COPY.draftSaveFailed(result.failure));
      return;
    }
    setAvailable({ kind: 'ready', savedAt: result.savedAt, values: form.getValues() });
    setNotice(HOST_COPY.draftSaved(formatTime(result.savedAt)));
  };
  const restore = (): void => {
    if (available.kind !== 'ready') return;
    setNotice(undefined);
    setFailure(undefined);
    try {
      form.reset(available.values);
      setNotice(HOST_COPY.draftRestored);
    } catch (error) {
      setFailure(HOST_COPY.draftRestoreFailed(messageOf(error)));
    }
  };
  const discard = (): void => {
    clearDraft();
    setAvailable({ kind: 'none' });
    setNotice(HOST_COPY.draftDiscarded);
    setFailure(undefined);
  };
  return (
    <Paper withBorder p="md" data-testid="draft-panel">
      <Group justify="space-between" align="flex-start">
        <Title order={3}>{HOST_COPY.draftTitle}</Title>
        <Badge color={online ? 'teal' : 'yellow'} variant="light" role="status">
          {online ? HOST_COPY.online : HOST_COPY.offline}
        </Badge>
      </Group>
      <Text size="sm" c="dimmed" mt={4}>
        A draft is written to this browser&apos;s local storage; saving one makes no request.
      </Text>
      <Group mt="sm">
        <Button onClick={save}>{HOST_COPY.draftSave}</Button>
        {available.kind === 'ready' ? (
          <Button variant="default" onClick={restore}>
            {HOST_COPY.draftRestore}
          </Button>
        ) : null}
        {available.kind === 'ready' ? (
          <Button variant="subtle" color="red" onClick={discard}>
            {HOST_COPY.draftDiscard}
          </Button>
        ) : null}
      </Group>
      {available.kind === 'ready' ? (
        <Text size="sm" mt="xs" data-testid="draft-available">
          {HOST_COPY.draftAvailable(formatTime(available.savedAt))}
        </Text>
      ) : null}
      {available.kind === 'invalid' ? (
        <Text size="sm" c="red" role="alert" mt="xs">
          The stored draft was refused: {available.detail}.
        </Text>
      ) : null}
      {notice === undefined ? null : (
        <Text size="sm" c="teal" role="status" mt="xs" data-testid="draft-notice">
          {notice}
        </Text>
      )}
      {failure === undefined ? null : (
        <Text size="sm" c="red" role="alert" mt="xs">
          {failure}
        </Text>
      )}
    </Paper>
  );
}

/**
 * The receipt the host issues once the engine accepts a submission.
 *
 * It is the page's own record: an identifier derived from the RFC 8785 hash of the exact
 * projection `handleSubmit` handed over, the field count, and when this device accepted it. The
 * server still re-derives every decision, so the receipt says what was sent, never that it was
 * approved.
 */
function ReceiptPanel({ receipt }: { readonly receipt: Receipt }): ReactElement {
  return (
    <Alert color="teal" mt="md" title={HOST_COPY.receiptTitle} data-testid="receipt">
      <Stack gap={2}>
        <Text data-testid="receipt-id">{HOST_COPY.receiptIssued(receipt.id)}</Text>
        <Text size="sm">{HOST_COPY.receiptFields(receipt.fieldCount)}</Text>
        <Text size="xs" c="dimmed" style={{ wordBreak: 'break-all' }}>
          {HOST_COPY.receiptDigest(receipt.digest)}
        </Text>
      </Stack>
    </Alert>
  );
}

/** The host's own short date-and-time for a stored record. */
function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/** An error's message, without leaking a non-Error value as `[object Object]`. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
