// @vitest-environment jsdom
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthoringStore,
  createEmptySchema,
  exportMissingTranslations,
  serializeDocument,
  translationGaps,
} from '@azx-pbc/axiom-builder';
import type { AuthoringCommand, AuthoringStore, TranslationEntry } from '@azx-pbc/axiom-builder';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import { RuleBuilder, defaultRuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import type { EmittedRule, RuleContext, RuleTemplateDraft } from '@azx-pbc/axiom-form-builder';
import {
  FormProvider,
  seededIdFactory,
  useFieldArray,
  useForm,
  useFormState,
  useFormatMessage,
} from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import {
  canonicalHash,
  createEngine,
  evaluate,
  sealReport,
  signatureBinding,
  verifySignature,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledSchema,
  EvaluationReport,
  LookupTableDocument,
  SchemaCatalogue,
  StoredSignature,
  WireRecord,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact, readSealedReport } from '@azx-pbc/axiom-runtime/cache';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { createSqliteOfflineStore, fromSyncSqlite } from '@azx-pbc/axiom-runtime/offline-sqlite';
import { HostActionsContext, RenderedForm } from '@azx-pbc/axiom-web';
import type {
  ControlComponentProps,
  ControlComponents,
  HostActions,
  HostPositionResult,
} from '@azx-pbc/axiom-web';

/**
 * Full-stack end-to-end equipment-inspection workflow across Axiom's public package doors:
 * authoring (`@azx-pbc/axiom-builder` + `@azx-pbc/axiom-form-builder`), compilation
 * (`@azx-pbc/axiom-compiler`), web rendering with custom controls and host capture actions
 * (`@azx-pbc/axiom-react` + `@azx-pbc/axiom-web`), durable SQLite draft and submission queue
 * persistence (`@azx-pbc/axiom-runtime/offline-sqlite`), sealed-report verification, and
 * authoritative server re-evaluation (`@azx-pbc/axiom-runtime`).
 */

const RECORD_DATE = '2026-09-15';
const DRAFT_UPDATED_AT = '2026-09-15T10:20:00.000Z';
const QUEUED_AT = '2026-09-15T10:25:00.000Z';
const CLAIMED_AT = '2026-09-15T10:26:00.000Z';
const SENT_AT = '2026-09-15T10:27:00.000Z';
const SIGNED_AT = '2026-09-15T10:24:00.000Z';

const OPEN_OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

const ALLOWED_ZONES: LookupTableDocument = {
  tableId: 't_site_zones',
  tableVersion: 1,
  binding: 'data',
  kind: 'set',
  values: ['north', 'central'],
  effectiveFrom: '2026-01-01',
  effectiveTo: '2027-01-01',
};

const SITE_PHOTO: WireRecord = {
  id: 'photo_site_402',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  byteSize: 2048,
  status: 'READY',
  tags: [],
};

const SITE_POSITION: HostPositionResult = {
  outcome: 'granted',
  latitude: 42.3601,
  longitude: -71.0589,
  accuracy: 4,
  capturedAt: '2026-09-15T10:15:00.000Z',
};

const SPANISH_COPY: Readonly<Record<string, string>> = {
  title: 'Inspeccion de equipos',
  'section.site': 'Detalles del sitio',
  'section.equipment': 'Lista de equipos',
  'section.evidence': 'Evidencia y firma',
  'field.f_site_code': 'Codigo del sitio',
  'field.f_zone': 'Zona de inspeccion',
  'option.f_zone.north': 'Norte',
  'option.f_zone.central': 'Central',
  'option.f_zone.south': 'Sur (inactiva)',
  'field.f_reading_bar': 'Presion principal (bar)',
  'field.f_hazard_found': 'Riesgo observado',
  'field.f_hazard_notes': 'Detalles del riesgo',
  'field.f_equipment': 'Unidades de equipo',
  'field.f_equipment.f_unit_tag': 'Etiqueta de unidad',
  'field.f_equipment.f_unit_pressure': 'Presion de unidad (bar)',
  'field.f_equipment.f_unit_ok': 'Revision aprobada',
  'field.f_photo': 'Foto del sitio',
  'field.f_gps': 'Coordenadas del sitio',
  'field.f_signoff': 'Firma del inspector',
  'rule.r_zone_active': 'La zona seleccionada no esta activa.',
  'rule.r_reading_non_negative': 'La presion principal debe ser cero o mayor.',
  'rule.r_reading_server_cap': 'La presion principal supera el limite del servidor.',
  'field.f_site_code.required': 'El codigo del sitio es obligatorio.',
};

const tempDirs: string[] = [];
const openDbs: DatabaseSync[] = [];

afterEach(() => {
  cleanup();
  for (const db of openDbs.splice(0)) {
    try {
      db.close();
    } catch {
      // Already closed during persistence reopen step.
    }
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function mustDispatch(store: AuthoringStore, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    throw new Error(
      `command ${command.kind} refused (${outcome.refusal.code}): ${outcome.refusal.detail}`,
    );
  }
}

function isWireRecord(value: unknown): value is WireRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWireValueMap(value: unknown): value is Readonly<Record<string, WireValue>> {
  return isWireRecord(value);
}

function isStoredSignature(value: unknown): value is StoredSignature {
  if (!isWireRecord(value)) return false;
  return (
    typeof value['id'] === 'string' &&
    typeof value['mediaRefId'] === 'string' &&
    typeof value['signerRole'] === 'string' &&
    typeof value['signedAt'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    typeof value['dataHash'] === 'string' &&
    typeof value['status'] === 'string' &&
    Array.isArray(value['coveredTargets'])
  );
}

function CustomTextareaControl({
  controlId,
  descriptionId,
  errorId,
  value,
  setValue,
  required,
  disabled,
  readOnly,
}: ControlComponentProps): ReactElement {
  const describedBy = [descriptionId, errorId]
    .filter((entry) => entry !== undefined && entry !== '')
    .join(' ');
  return (
    <div data-custom-control="textarea">
      <textarea
        id={controlId}
        value={typeof value === 'string' ? value : ''}
        required={required}
        disabled={disabled}
        readOnly={readOnly}
        aria-describedby={describedBy === '' ? undefined : describedBy}
        onChange={(event) => {
          setValue(event.currentTarget.value);
        }}
      />
    </div>
  );
}

const CUSTOM_CONTROLS: ControlComponents = {
  textarea: CustomTextareaControl,
};

function RuleBuilderHarness({
  initialDraft,
  context,
  messageKey,
  onCommit,
}: {
  readonly initialDraft: RuleTemplateDraft;
  readonly context: RuleContext;
  readonly messageKey?: string;
  readonly onCommit: (rule: EmittedRule) => void;
}): ReactElement {
  const [draft, setDraft] = useState<RuleTemplateDraft>(initialDraft);
  return (
    <RuleBuilder
      value={draft}
      context={context}
      messageKey={messageKey}
      onChange={setDraft}
      onCommit={onCommit}
    />
  );
}

interface SessionSnapshot {
  readonly handle: FormHandle;
  readonly equipmentRowKeys: readonly string[];
  readonly dirty: boolean;
  readonly valid: boolean;
}

function SessionObserver({
  onSnapshot,
}: {
  readonly onSnapshot: (snapshot: SessionSnapshot) => void;
}): ReactElement {
  const form = useForm();
  const state = useFormState();
  const equipment = useFieldArray('f_equipment');
  const rowKeys = equipment.rows.map((row) => String(row.rowKey));
  const rowKeysSignature = rowKeys.join('\u0000');

  useEffect(() => {
    onSnapshot({
      handle: form,
      equipmentRowKeys: rowKeysSignature === '' ? [] : rowKeysSignature.split('\u0000'),
      dirty: state.isDirty,
      valid: state.isValid,
    });
  }, [form, onSnapshot, rowKeysSignature, state.isDirty, state.isValid]);

  return (
    <div
      data-testid="session-state"
      data-valid={String(state.isValid)}
      data-dirty={String(state.isDirty)}
      data-row-count={String(equipment.rows.length)}
    />
  );
}

function InspectionFormSurface({
  compiled,
  initialValues,
  rowManifest,
  idSeed,
  locale,
  lookupTable,
  onSnapshot,
  readHandle,
}: {
  readonly compiled: CompiledSchema;
  readonly initialValues: Readonly<Record<string, WireValue>>;
  readonly rowManifest?: Readonly<Record<string, readonly string[]>>;
  readonly idSeed: string;
  readonly locale: string;
  readonly lookupTable: LookupTableDocument;
  readonly onSnapshot: (snapshot: SessionSnapshot) => void;
  readonly readHandle: () => FormHandle | undefined;
}): ReactElement {
  const [lookup] = useState(() => new MemoryLookupStore([lookupTable]));
  const [idFactory] = useState(() => seededIdFactory(idSeed));

  const actions: HostActions = {
    captureMedia: async () => SITE_PHOTO,
    capturePosition: async () => SITE_POSITION,
    captureSignature: async (fieldId) => {
      // Yield a microtask so tests exercise real async host settlement rather than synchronous writes.
      await Promise.resolve();
      const form = readHandle();
      if (form === undefined) return 'Session handle unavailable';
      const values = form.getValues();
      const coveredFields = ['f_site_code', 'f_zone', 'f_reading_bar'];
      const covered = coveredFields.map((coveredId) => ({
        target: { fieldId: coveredId },
        value: values[coveredId] ?? null,
      }));
      const dataHash = signatureBinding(covered, compiled.schemaVersion);
      const photoId = SITE_PHOTO['id'];
      const signature: WireRecord = {
        id: 'sig_insp_402',
        mediaRefId: typeof photoId === 'string' ? photoId : 'photo_site_402',
        signerRole: 'INSPECTOR',
        signedAt: SIGNED_AT,
        schemaVersion: compiled.schemaVersion,
        coveredTargets: coveredFields.map((coveredId) => ({ fieldId: coveredId })),
        dataHash,
        status: 'SIGNED',
      };
      // Signatures are host-captured system writes; user writes to signature_ref are refused.
      const outcome = form.batch([
        {
          kind: 'value',
          ref: { fieldId },
          value: signature,
          origin: 'system',
        },
      ]);
      if (outcome.outcome !== 'committed') {
        return `Signature write refused: ${outcome.outcome}`;
      }
      return undefined;
    },
  };

  return (
    <HostActionsContext.Provider value={actions}>
      <FormProvider
        compiled={compiled}
        initialValues={initialValues}
        {...(rowManifest === undefined ? {} : { rowManifest })}
        overlay={OPEN_OVERLAY}
        env={{ tier: 'client', recordDate: RECORD_DATE, lookup }}
        showErrors="always"
        idFactory={idFactory}
        idPrefix="insp"
      >
        <TranslatedForm compiled={compiled} locale={locale} />
        <SessionObserver onSnapshot={onSnapshot} />
      </FormProvider>
    </HostActionsContext.Provider>
  );
}

function TranslatedForm({
  compiled,
  locale,
}: {
  readonly compiled: CompiledSchema;
  readonly locale: string;
}): ReactElement {
  const translate = useFormatMessage(locale);
  return (
    <RenderedForm
      fields={compiled.fields}
      translate={translate}
      locale={locale}
      components={CUSTOM_CONTROLS}
    />
  );
}

function authorAndBuildRulesWithFormBuilder(store: AuthoringStore): {
  readonly visibilityRule: EmittedRule;
  readonly validationRule: EmittedRule;
} {
  const context: RuleContext = {
    fields: [
      {
        fieldId: 'f_site_code',
        label: 'Site code',
        primitive: 'string',
        sectionId: 'sec_site',
        sectionLabel: 'Site Details',
      },
      {
        fieldId: 'f_zone',
        label: 'Inspection zone',
        primitive: 'string',
        sectionId: 'sec_site',
        sectionLabel: 'Site Details',
      },
      {
        fieldId: 'f_reading_bar',
        label: 'Primary pressure (bar)',
        primitive: 'decimal',
        sectionId: 'sec_site',
        sectionLabel: 'Site Details',
      },
      {
        fieldId: 'f_hazard_found',
        label: 'Hazard observed',
        primitive: 'boolean',
        sectionId: 'sec_site',
        sectionLabel: 'Site Details',
      },
      {
        fieldId: 'f_hazard_notes',
        label: 'Hazard details',
        primitive: 'string',
        sectionId: 'sec_site',
        sectionLabel: 'Site Details',
      },
    ],
    tables: [
      {
        tableId: 't_site_zones',
        label: 'Active site zones',
        kind: 'set',
        binding: 'data',
      },
    ],
    sections: [
      {
        sectionId: 'sec_site',
        label: 'Site Details',
        fieldIds: ['f_site_code', 'f_zone', 'f_reading_bar', 'f_hazard_found', 'f_hazard_notes'],
      },
    ],
  };

  // 1) Author a visibility rule through RuleBuilder (show f_hazard_notes when f_hazard_found is true).
  const initialVisibility = defaultRuleTemplateDraft('show-hide', context);
  if (initialVisibility.template !== 'show-hide') {
    throw new Error('expected show-hide draft');
  }
  const configuredVisibility: RuleTemplateDraft = {
    ...initialVisibility,
    ruleId: 'r_show_hazard_notes',
    mode: 'show',
    target: { kind: 'field', fieldId: 'f_hazard_notes' },
    condition: {
      kind: 'predicate',
      predicate: {
        fieldId: 'f_hazard_found',
        operator: 'equals',
        operand: { kind: 'value', text: 'true' },
      },
    },
  };

  let visibilityRule: EmittedRule | undefined;
  const firstRender = render(
    <RuleBuilderHarness
      initialDraft={configuredVisibility}
      context={context}
      onCommit={(rule) => {
        visibilityRule = rule;
      }}
    />,
  );
  const addVisibilityButton = screen.getByRole('button', { name: 'Add check' });
  expect(addVisibilityButton).toHaveProperty('disabled', false);
  fireEvent.click(addVisibilityButton);
  firstRender.unmount();

  if (visibilityRule === undefined) {
    throw new Error('RuleBuilder did not emit the visibility rule');
  }

  mustDispatch(store, {
    kind: 'addRule',
    rule: {
      ruleId: visibilityRule.ruleId ?? 'r_show_hazard_notes',
      kind: visibilityRule.kind,
      scope: visibilityRule.scope,
      evaluateOn: visibilityRule.evaluateOn,
      expression: { mode: 'advanced', source: visibilityRule.expr },
      ...(visibilityRule.fieldId === undefined ? {} : { fieldId: visibilityRule.fieldId }),
      ...(visibilityRule.fieldIds === undefined ? {} : { fieldIds: visibilityRule.fieldIds }),
    },
  });

  // 2) Author a validation rule through RuleBuilder (f_reading_bar >= 0).
  const initialValidation = defaultRuleTemplateDraft('check', context);
  if (initialValidation.template !== 'check') {
    throw new Error('expected check draft');
  }
  const configuredValidation: RuleTemplateDraft = {
    ...initialValidation,
    ruleId: 'r_reading_non_negative',
    validation: {
      fieldId: 'f_reading_bar',
      operator: 'greater_or_equal',
      operand: { kind: 'value', text: '0' },
    },
  };

  let validationRule: EmittedRule | undefined;
  const secondRender = render(
    <RuleBuilderHarness
      initialDraft={configuredValidation}
      context={context}
      messageKey="rule.r_reading_non_negative"
      onCommit={(rule) => {
        validationRule = rule;
      }}
    />,
  );
  const addValidationButton = screen.getByRole('button', { name: 'Add check' });
  expect(addValidationButton).toHaveProperty('disabled', false);
  fireEvent.click(addValidationButton);
  secondRender.unmount();

  if (validationRule === undefined) {
    throw new Error('RuleBuilder did not emit the validation rule');
  }

  mustDispatch(store, {
    kind: 'addRule',
    rule: {
      ruleId: validationRule.ruleId ?? 'r_reading_non_negative',
      kind: validationRule.kind,
      scope: validationRule.scope,
      evaluateOn: validationRule.evaluateOn,
      severity: validationRule.severity ?? 'block',
      expression: { mode: 'advanced', source: validationRule.expr },
      ...(validationRule.fieldId === undefined ? {} : { fieldId: validationRule.fieldId }),
      message: 'Primary pressure must be zero or greater.',
    },
  });

  return { visibilityRule, validationRule };
}

function buildEquipmentInspectionDocument() {
  const empty = createEmptySchema({
    schemaId: 'equipment_inspection',
    defaultLocale: 'en',
    locales: ['en', 'es'],
  });
  const store = createAuthoringStore(empty);

  // Declare the first field first so the closed metaschema's non-empty `fields` constraint holds,
  // then create the three sections and place the field into section 0.
  mustDispatch(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_site_code',
      label: 'Site code',
      primitive: 'string',
      control: 'text',
      placement: 'none',
    },
  });

  mustDispatch(store, { kind: 'setDocumentTitle', text: 'Equipment Inspection' });

  // Three sections: Site Details, Equipment Checklist, Evidence and Sign-off.
  mustDispatch(store, {
    kind: 'addLayoutNode',
    node: { kind: 'section', titleKey: 'section.site', columns: 1, children: [] },
  });
  mustDispatch(store, {
    kind: 'addLayoutNode',
    node: {
      kind: 'section',
      titleKey: 'section.equipment',
      columns: 1,
      children: [],
    },
  });
  mustDispatch(store, {
    kind: 'addLayoutNode',
    node: {
      kind: 'section',
      titleKey: 'section.evidence',
      columns: 1,
      children: [],
    },
  });

  mustDispatch(store, {
    kind: 'setMessageText',
    messageKey: 'section.site',
    locale: 'en',
    text: 'Site Details',
  });
  mustDispatch(store, {
    kind: 'setMessageText',
    messageKey: 'section.equipment',
    locale: 'en',
    text: 'Equipment Checklist',
  });
  mustDispatch(store, {
    kind: 'setMessageText',
    messageKey: 'section.evidence',
    locale: 'en',
    text: 'Evidence and Sign-off',
  });

  // Section 0 fields.
  mustDispatch(store, {
    kind: 'placeField',
    fieldId: 'f_site_code',
    parent: [0],
  });
  mustDispatch(store, {
    kind: 'setFieldDeclaration',
    fieldId: 'f_site_code',
    declaration: {
      required: true,
      requiredMessageKey: 'field.f_site_code.required',
    },
  });
  mustDispatch(store, {
    kind: 'setMessageText',
    messageKey: 'field.f_site_code.required',
    locale: 'en',
    text: 'Site code is required.',
  });
  mustDispatch(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_zone',
      label: 'Inspection zone',
      primitive: 'string',
      control: 'select',
      options: [
        { code: 'north', label: 'North' },
        { code: 'central', label: 'Central' },
        { code: 'south', label: 'South (inactive)' },
      ],
      parent: [0],
    },
  });
  mustDispatch(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_reading_bar',
      label: 'Primary pressure (bar)',
      primitive: 'decimal',
      control: 'decimal',
      parent: [0],
    },
  });
  mustDispatch(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_hazard_found',
      label: 'Hazard observed',
      primitive: 'boolean',
      control: 'checkbox',
      parent: [0],
    },
  });
  mustDispatch(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_hazard_notes',
      label: 'Hazard details',
      primitive: 'string',
      control: 'textarea',
      parent: [0],
    },
  });

  // Section 1 repeating record array.
  mustDispatch(store, {
    kind: 'addRecordArray',
    array: {
      fieldId: 'f_equipment',
      label: 'Equipment units',
      rowKey: { mode: 'assigned' },
      parent: [1],
      members: [
        {
          kind: 'field',
          field: {
            fieldId: 'f_unit_tag',
            label: 'Unit tag',
            primitive: 'string',
            control: 'text',
          },
        },
        {
          kind: 'field',
          field: {
            fieldId: 'f_unit_pressure',
            label: 'Unit pressure (bar)',
            primitive: 'decimal',
            control: 'decimal',
          },
        },
        {
          kind: 'field',
          field: {
            fieldId: 'f_unit_ok',
            label: 'Passed check',
            primitive: 'boolean',
            control: 'checkbox',
          },
        },
      ],
    },
  });

  // Section 2 evidence and sign-off fields.
  mustDispatch(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_photo',
      label: 'Site photo',
      primitive: 'media_ref',
      control: 'media_capture',
      parent: [2],
    },
  });
  mustDispatch(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_gps',
      label: 'Site coordinates',
      primitive: 'coordinate',
      control: 'map',
      parent: [2],
    },
  });
  mustDispatch(store, {
    kind: 'addField',
    field: {
      fieldId: 'f_signoff',
      label: 'Inspector sign-off',
      primitive: 'signature_ref',
      control: 'signature_capture',
      covers: ['f_site_code', 'f_zone', 'f_reading_bar'],
      parent: [2],
    },
  });

  // Pin lookup dataset and add dataset-backed client validation rule plus a server-tier cap rule.
  mustDispatch(store, { kind: 'pinDataset', tableId: 't_site_zones', tableVersion: 1 });
  mustDispatch(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_zone_active',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_zone',
      severity: 'block',
      evaluateOn: 'client',
      expression: { mode: 'advanced', source: 'in_set(t_site_zones, f_zone)' },
      message: 'Selected zone is not active.',
    },
  });
  mustDispatch(store, {
    kind: 'addRule',
    rule: {
      ruleId: 'r_reading_server_cap',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_reading_bar',
      severity: 'block',
      evaluateOn: 'server',
      expression: { mode: 'advanced', source: 'f_reading_bar <= 250' },
      message: 'Primary pressure exceeds server limit.',
    },
  });

  // Author visibility and validation rules through @azx-pbc/axiom-form-builder's RuleBuilder.
  authorAndBuildRulesWithFormBuilder(store);

  // Fill every missing Spanish translation via the builder's i18n workflow.
  const missing = exportMissingTranslations(store.getState().document);
  expect(missing.length).toBeGreaterThan(0);
  const translations: TranslationEntry[] = missing.map((gap) => {
    const spanish = SPANISH_COPY[gap.messageKey];
    if (spanish === undefined) {
      throw new Error(`missing Spanish copy for key ${gap.messageKey}`);
    }
    return { messageKey: gap.messageKey, locale: gap.locale, text: spanish };
  });
  mustDispatch(store, { kind: 'importTranslations', translations });
  expect(translationGaps(store.getState().document)).toEqual([]);

  return store.getState().document;
}

describe('full-stack equipment inspection workflow across public package doors', () => {
  it('authors, compiles, renders, persists offline to SQLite, drains the queue, and re-evaluates on the server', async () => {
    // Step 1: Author dataset and multi-section, multi-locale inspection document.
    const compiledDataset = compileDataset({
      format: 'json',
      text: JSON.stringify(ALLOWED_ZONES),
    });
    expect(compiledDataset.ok).toBe(true);
    if (!compiledDataset.ok) return;

    const authoredDocument = buildEquipmentInspectionDocument();
    const serialized = serializeDocument(authoredDocument);

    // Step 2: Compile client and server artifacts with zero errors.
    const clientCompile = compile(serialized, {
      target: 'client',
      datasets: [compiledDataset.dataset.declaration],
    });
    expect(clientCompile.ok).toBe(true);
    if (!clientCompile.ok) return;
    expect(clientCompile.warnings).toEqual([]);
    const clientArtifact = clientCompile.schema;

    const serverCompile = compile(serialized, {
      target: 'server',
      datasets: [compiledDataset.dataset.declaration],
    });
    expect(serverCompile.ok).toBe(true);
    if (!serverCompile.ok) return;
    const serverArtifact = serverCompile.schema;

    // Step 3: Mount web renderer with custom ControlComponents override and HostActions.
    let firstSnapshot: SessionSnapshot | undefined;
    const onFirstSnapshot = (snapshot: SessionSnapshot): void => {
      firstSnapshot = snapshot;
    };
    const readFirstHandle = (): FormHandle | undefined => firstSnapshot?.handle;

    const initialValues: Readonly<Record<string, WireValue>> = {
      f_site_code: '',
      f_zone: 'north',
      f_reading_bar: '0',
      f_hazard_found: false,
      f_hazard_notes: null,
      f_equipment: [],
      f_photo: null,
      f_gps: null,
      f_signoff: null,
    };

    const firstMount = render(
      <InspectionFormSurface
        compiled={clientArtifact}
        initialValues={initialValues}
        idSeed="inspection-run-1"
        locale="en"
        lookupTable={ALLOWED_ZONES}
        onSnapshot={onFirstSnapshot}
        readHandle={readFirstHandle}
      />,
    );

    // Fill site code.
    const siteCodeInput = firstMount.container.querySelector<HTMLInputElement>('#insp-f_site_code');
    if (siteCodeInput === null) throw new Error('missing f_site_code input');
    fireEvent.change(siteCodeInput, { target: { value: 'SITE-402' } });
    expect(siteCodeInput.value).toBe('SITE-402');

    // Trigger dataset-backed rule refusal on inactive zone ('south'), then recover with 'north'.
    const zoneSelect = firstMount.container.querySelector<HTMLSelectElement>('#insp-f_zone');
    if (zoneSelect === null) throw new Error('missing f_zone select');
    fireEvent.change(zoneSelect, { target: { value: 'south' } });
    expect(firstMount.container.textContent).toContain('Selected zone is not active.');
    fireEvent.change(zoneSelect, { target: { value: 'north' } });
    expect(firstMount.container.textContent).not.toContain('Selected zone is not active.');

    // Trigger RuleBuilder-authored validation rule on negative reading, then set valid reading.
    const readingInput =
      firstMount.container.querySelector<HTMLInputElement>('#insp-f_reading_bar');
    if (readingInput === null) throw new Error('missing f_reading_bar input');
    fireEvent.change(readingInput, { target: { value: '-5' } });
    fireEvent.blur(readingInput);
    expect(firstMount.container.textContent).toContain('Primary pressure must be zero or greater.');
    fireEvent.change(readingInput, { target: { value: '120.5' } });
    fireEvent.blur(readingInput);
    expect(firstMount.container.textContent).not.toContain(
      'Primary pressure must be zero or greater.',
    );

    // Trigger RuleBuilder-authored visibility rule and verify custom ControlComponents override renders.
    expect(firstMount.container.querySelector('[data-custom-control="textarea"]')).toBeNull();
    const hazardCheckbox =
      firstMount.container.querySelector<HTMLInputElement>('#insp-f_hazard_found');
    if (hazardCheckbox === null) throw new Error('missing f_hazard_found checkbox');
    fireEvent.click(hazardCheckbox);
    const customTextareaWrapper = firstMount.container.querySelector(
      '[data-custom-control="textarea"]',
    );
    expect(customTextareaWrapper).not.toBeNull();
    const hazardTextarea = customTextareaWrapper?.querySelector('textarea');
    if (!(hazardTextarea instanceof HTMLTextAreaElement)) {
      throw new Error('custom textarea override did not render a textarea');
    }
    fireEvent.change(hazardTextarea, { target: { value: 'Loose valve guard on pump 2' } });
    expect(hazardTextarea.value).toBe('Loose valve guard on pump 2');

    // Add two repeating equipment rows and populate each row's controls.
    const addRowButton = screen.getByRole('button', { name: 'Add row' });
    fireEvent.click(addRowButton);
    fireEvent.click(addRowButton);
    expect(firstSnapshot?.equipmentRowKeys).toHaveLength(2);

    const equipmentRows = firstMount.container.querySelectorAll('[data-row]');
    expect(equipmentRows).toHaveLength(2);
    const rowValues = [
      { tag: 'PUMP-01', pressure: '60.0' },
      { tag: 'VALVE-02', pressure: '45.5' },
    ];
    for (const [index, entry] of rowValues.entries()) {
      const rowElement = equipmentRows[index];
      if (rowElement === undefined) throw new Error(`missing row ${String(index)}`);
      const tagInput = rowElement.querySelector<HTMLInputElement>('input[type="text"]');
      const numericInputs = rowElement.querySelectorAll<HTMLInputElement>('input');
      const pressureInput = [...numericInputs].find((input) =>
        input.id.includes('f_unit_pressure'),
      );
      const okCheckbox = rowElement.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (tagInput === null || pressureInput === undefined || okCheckbox === null) {
        throw new Error(`incomplete row controls at index ${String(index)}`);
      }
      fireEvent.change(tagInput, { target: { value: entry.tag } });
      fireEvent.change(pressureInput, { target: { value: entry.pressure } });
      fireEvent.blur(pressureInput);
      fireEvent.click(okCheckbox);
    }

    // Capture media attachment, GPS position, and inspector signature through HostActions.
    fireEvent.click(screen.getByRole('button', { name: 'Attach file' }));
    await waitFor(() => {
      // The row states the type and size; the internal reference id is not user-facing copy.
      expect(firstMount.container.textContent).toContain('JPEG · 2 KB');
      expect(firstMount.container.textContent).not.toContain('photo_site_402');
    });

    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    await waitFor(() => {
      expect(firstSnapshot?.handle.getValues()['f_gps']).not.toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Sign Inspector sign-off' }));
    await waitFor(() => {
      expect(firstSnapshot?.handle.getValues()['f_signoff']).not.toBeNull();
    });

    const draftValuesBeforePersist = firstSnapshot?.handle.getValues();
    if (draftValuesBeforePersist === undefined) throw new Error('missing form handle');
    const persistedRowKeys = [...(firstSnapshot?.equipmentRowKeys ?? [])];

    // Step 4: Persist artifact, dataset, and draft to a real temporary SQLite store, unmount, reopen.
    const scratchDir = mkdtempSync(path.join(tmpdir(), 'axiom-fullstack-'));
    tempDirs.push(scratchDir);
    const dbFile = path.join(scratchDir, 'inspection.sqlite');

    const db1 = new DatabaseSync(dbFile);
    openDbs.push(db1);
    const offlineStore1 = await createSqliteOfflineStore(fromSyncSqlite(db1));

    const clientSha256 = canonicalHash(clientArtifact);
    const published = await offlineStore1.publish({
      artifact: clientArtifact,
      expectedSha256: clientSha256,
      datasets: [ALLOWED_ZONES],
    });
    expect(published.kind).toBe('published');

    await offlineStore1.saveDraft({
      draftId: 'draft-site-402',
      schemaId: clientArtifact.schemaId,
      schemaVersion: clientArtifact.schemaVersion,
      values: draftValuesBeforePersist,
      rowKeys: { f_equipment: persistedRowKeys },
      updatedAt: DRAFT_UPDATED_AT,
    });

    // Unmount form and close SQLite connection to prove durable restart semantics.
    firstMount.unmount();
    await offlineStore1.close();

    // Reopen SQLite file, verify offline admission, and load draft back into a fresh FormProvider.
    const db2 = new DatabaseSync(dbFile);
    openDbs.push(db2);
    const offlineStore2 = await createSqliteOfflineStore(fromSyncSqlite(db2));

    const storedArtifact = await offlineStore2.readArtifact({
      artifactId: clientArtifact.schemaId,
      artifactVersion: clientArtifact.schemaVersion,
      sha256: clientSha256,
    });
    expect(storedArtifact).toBeDefined();
    if (storedArtifact === undefined) return;

    const datasetPins = (storedArtifact.document.datasets ?? []).map((ref) => ({
      tableId: ref.tableId,
      tableVersion: ref.tableVersion,
      sha256: ref.sha256,
    }));
    const storedDatasets = await offlineStore2.readDatasets(datasetPins);
    expect(storedDatasets).toHaveLength(1);

    const admission = admitOfflineArtifact({
      artifact: storedArtifact.document,
      expectedSha256: clientSha256,
      tables: storedDatasets.map((entry) => entry.document),
      recordDate: RECORD_DATE,
    });
    expect(admission).toEqual({ kind: 'admitted' });

    const reloadedDraft = await offlineStore2.readDraft('draft-site-402');
    expect(reloadedDraft).toBeDefined();
    if (reloadedDraft === undefined) return;
    if (!isWireValueMap(reloadedDraft.values)) {
      throw new Error('reloaded draft values are not a wire record');
    }
    const reloadedRowKeys = (reloadedDraft.rowKeys['f_equipment'] ?? []).map((key) => String(key));
    expect(reloadedRowKeys).toEqual(persistedRowKeys);

    let resumedSnapshot: SessionSnapshot | undefined;
    const onResumedSnapshot = (snapshot: SessionSnapshot): void => {
      resumedSnapshot = snapshot;
    };
    const readResumedHandle = (): FormHandle | undefined => resumedSnapshot?.handle;

    const secondMount = render(
      <InspectionFormSurface
        compiled={storedArtifact.document}
        initialValues={reloadedDraft.values}
        rowManifest={{ f_equipment: reloadedRowKeys }}
        idSeed="inspection-run-2"
        locale="es"
        lookupTable={storedDatasets[0]?.document ?? ALLOWED_ZONES}
        onSnapshot={onResumedSnapshot}
        readHandle={readResumedHandle}
      />,
    );

    // Spanish locale copy renders cleanly on the resumed session.
    expect(secondMount.container.textContent).toContain('Detalles del sitio');
    expect(resumedSnapshot?.equipmentRowKeys).toEqual(persistedRowKeys);

    // Edit an answer in Spanish locale ('135,25' parses to canonical wire decimal '135.25')
    // and re-sign so the signature covers the updated reading.
    const previousSignature = resumedSnapshot?.handle.getValues()['f_signoff'];
    expect(isStoredSignature(previousSignature)).toBe(true);
    if (!isStoredSignature(previousSignature)) return;
    const previousDataHash = previousSignature.dataHash;

    const resumedReading =
      secondMount.container.querySelector<HTMLInputElement>('#insp-f_reading_bar');
    if (resumedReading === null) throw new Error('missing resumed f_reading_bar input');
    fireEvent.change(resumedReading, { target: { value: '135,25' } });
    fireEvent.blur(resumedReading);

    const signButtonEs = secondMount.container.querySelector<HTMLButtonElement>(
      '[data-binding="f_signoff"] button',
    );
    if (signButtonEs === null) throw new Error('missing resumed sign button');
    fireEvent.click(signButtonEs);
    await waitFor(() => {
      const sig = resumedSnapshot?.handle.getValues()['f_signoff'];
      expect(isStoredSignature(sig) && sig.dataHash !== previousDataHash).toBe(true);
    });

    // Submit through the form handle.
    let submittedPayload: Readonly<Record<string, unknown>> | undefined;
    const onInvalid = vi.fn();
    await act(async () => {
      await resumedSnapshot?.handle.handleSubmit((values) => {
        submittedPayload = values;
      }, onInvalid);
    });
    expect(onInvalid).not.toHaveBeenCalled();
    expect(submittedPayload).toBeDefined();
    if (submittedPayload === undefined) return;
    expect(submittedPayload['f_site_code']).toBe('SITE-402');
    expect(submittedPayload['f_reading_bar']).toBe('135.25');

    // Evaluate on client, persist sealed report, and enqueue submission in SQLite.
    const clientReport = evaluate(
      storedArtifact.document,
      { values: submittedPayload, overlay: OPEN_OVERLAY },
      {
        tier: 'client',
        recordDate: RECORD_DATE,
        lookup: new MemoryLookupStore(storedDatasets.map((entry) => entry.document)),
      },
    );
    expect(clientReport.rules.find((rule) => rule.ruleId === 'r_reading_server_cap')?.status).toBe(
      'DEFERRED',
    );

    const reportSaved = await offlineStore2.saveReport({
      reportId: 'rep-site-402',
      schemaId: clientArtifact.schemaId,
      schemaVersion: clientArtifact.schemaVersion,
      reportHash: clientReport.reportHash,
      report: clientReport,
      sealedAt: QUEUED_AT,
    });
    expect(reportSaved).toBe(true);

    const reloadedReport = await offlineStore2.readReport('rep-site-402');
    expect(reloadedReport?.reportHash).toBe(clientReport.reportHash);

    const enqueueOutcome = await offlineStore2.enqueue({
      submissionId: 'sub-site-402',
      schemaId: clientArtifact.schemaId,
      schemaVersion: clientArtifact.schemaVersion,
      artifactSha256: clientSha256,
      reportId: 'rep-site-402',
      reportHash: clientReport.reportHash,
      payload: submittedPayload,
      queuedAt: QUEUED_AT,
      principal: 'inspector-7',
    });
    expect(enqueueOutcome).toBe('queued');

    // Claim and drain the queued submission atomically.
    const claim = await offlineStore2.claimNext({
      claimant: 'sync-worker-1',
      claimToken: 'tok-sync-402',
      claimedAt: CLAIMED_AT,
    });
    expect(claim).toBeDefined();
    if (claim === undefined) return;
    expect(claim.submission.submissionId).toBe('sub-site-402');
    expect(claim.submission.principal).toBe('inspector-7');

    // A second worker sees nothing to claim while the single submission is claimed.
    const competingClaim = await offlineStore2.claimNext({
      claimant: 'sync-worker-2',
      claimToken: 'tok-sync-403',
      claimedAt: CLAIMED_AT,
    });
    expect(competingClaim).toBeUndefined();

    const markedSent = await offlineStore2.markSent(claim.claimToken, SENT_AT);
    expect(markedSent).toBe(true);
    const allSubmissions = await offlineStore2.readSubmissions();
    expect(allSubmissions).toHaveLength(1);
    expect(allSubmissions[0]?.status).toBe('sent');

    // Authoritative server-side re-evaluation via createEngine + sealReport/readSealedReport + verifySignature.
    const serverEngine = createEngine(serverArtifact, {
      input: {
        values: claim.submission.payload,
        overlay: OPEN_OVERLAY,
      },
      env: {
        tier: 'server',
        recordDate: RECORD_DATE,
        lookup: new MemoryLookupStore([ALLOWED_ZONES]),
      },
      identity: { f_equipment: reloadedRowKeys },
      ports: { idFactory: seededIdFactory('server-replay') },
    });

    const serverReport = serverEngine.report();
    expect(serverReport.status).toBe('PASS');
    expect(serverReport.rules.find((rule) => rule.ruleId === 'r_reading_server_cap')?.status).toBe(
      'PASS',
    );
    expect(serverReport.rules.find((rule) => rule.ruleId === 'r_zone_active')?.status).toBe('PASS');
    expect(
      serverReport.rules.find((rule) => rule.ruleId === 'r_reading_non_negative')?.status,
    ).toBe('PASS');

    // Verify sealReport and readSealedReport round-trip and tamper detection.
    const { reportHash: expectedServerHash, ...serverReportBody } = serverReport;
    const resealed: EvaluationReport = sealReport(serverReportBody);
    expect(resealed.reportHash).toBe(expectedServerHash);

    const verifiedSeal = readSealedReport(resealed);
    expect(verifiedSeal.ok).toBe(true);
    if (verifiedSeal.ok) {
      expect(verifiedSeal.report.reportHash).toBe(expectedServerHash);
    }

    const tamperedSeal = readSealedReport({ ...resealed, status: 'FAIL' });
    expect(tamperedSeal.ok).toBe(false);

    // Verify the inspector's cryptographic signature binding on the server against submitted values.
    const storedSig = claim.submission.payload['f_signoff'];
    expect(isStoredSignature(storedSig)).toBe(true);
    if (!isStoredSignature(storedSig)) return;

    const catalogue: SchemaCatalogue = new Map([[serverArtifact.schemaVersion, serverArtifact]]);
    const sigCheck = verifySignature(
      catalogue,
      { values: serverEngine.values(), overlay: OPEN_OVERLAY },
      'f_signoff',
      storedSig,
    );
    expect(sigCheck).toEqual({ kind: 'verified', dataHash: storedSig.dataHash });

    // Confirm signature verification detects tampering on a covered field.
    const tamperedSigCheck = verifySignature(
      catalogue,
      {
        values: { ...serverEngine.values(), f_reading_bar: '999.99' },
        overlay: OPEN_OVERLAY,
      },
      'f_signoff',
      storedSig,
    );
    expect(tamperedSigCheck.kind).toBe('tampered');

    secondMount.unmount();
    await offlineStore2.close();
  });
});
