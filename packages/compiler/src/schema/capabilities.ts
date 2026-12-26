import { CONTROLS, PRIMITIVES, isRecord } from '@azx-pbc/axiom-runtime';
import type { CompileCapabilities } from '../compile/types.js';
import { isUnknownArray, listAt, textAt } from '../document-read.js';
import { boundedDiagnosticLabel } from '../expr/values/code-points.js';
import { documentContextRoot, documentItem, fieldDeclarations } from './document.js';
import type { SchemaDiagnostic } from './diagnostic.js';

const PRIMITIVE_NAMES: ReadonlySet<string> = new Set(PRIMITIVES);
const CONTROL_NAMES: ReadonlySet<string> = new Set(CONTROLS);

/** The members a capability policy may state; every other own member is a configuration refusal. */
const CAPABILITY_MEMBERS: readonly string[] = [
  'primitives',
  'controls',
  'allowOptionSources',
  'allowDatasets',
];

const CAPABILITY_MEMBER_LABELS = CAPABILITY_MEMBERS.join(', ');

/** The policy after its allowlist names have been checked against the runtime vocabularies. */
interface CapabilityPolicy {
  readonly primitives: ReadonlySet<string> | undefined;
  readonly controls: ReadonlySet<string> | undefined;
  readonly allowOptionSources: boolean;
  readonly allowDatasets: boolean;
}

/** Whether `name` is one of the four documented capability policy members. */
function isCapabilityMember(name: string): boolean {
  return CAPABILITY_MEMBERS.includes(name);
}

/** One own member's data descriptor value, or a malformed-shape marker when it is absent or accessor. */
type CapabilityMemberReadout =
  | { readonly kind: 'absent' }
  | { readonly kind: 'accessor' }
  | { readonly kind: 'value'; readonly value: unknown };

/** Reads one policy member without invoking an accessor the caller may own. */
function ownCapabilityMember(
  capabilities: Record<string, unknown>,
  name: string,
): CapabilityMemberReadout {
  const descriptor = Object.getOwnPropertyDescriptor(capabilities, name);
  if (descriptor === undefined) return { kind: 'absent' };
  if (descriptor.get !== undefined || descriptor.set !== undefined) return { kind: 'accessor' };
  return { kind: 'value', value: descriptor.value };
}

/** A malformed policy member refusal at the root, naming the offending member or capability. */
function capabilityShapeRefusal(member: string | undefined, requirement: string): SchemaDiagnostic {
  return {
    code: 'SCHEMA_INVALID',
    path: '$',
    detail:
      member === undefined
        ? `capabilities ${requirement}`
        : `capabilities.${member} ${requirement}`,
  };
}

/**
 * The policy object's own shape, checked before any name or document walk so plain-JavaScript
 * hosts and JSON-loaded policies cannot throw or silently drop an intended restriction.
 */
function capabilityShapeDiagnostics(capabilities: unknown): readonly SchemaDiagnostic[] {
  if (capabilities === undefined) return [];
  if (!isRecord(capabilities)) {
    return [
      capabilityShapeRefusal(
        undefined,
        `must be a plain record with ${CAPABILITY_MEMBER_LABELS} members`,
      ),
    ];
  }
  const prototype = Reflect.getPrototypeOf(capabilities);
  if (prototype !== Object.prototype && prototype !== null) {
    return [
      capabilityShapeRefusal(
        undefined,
        `must be a plain record with ${CAPABILITY_MEMBER_LABELS} members`,
      ),
    ];
  }
  const diagnostics: SchemaDiagnostic[] = [];
  if (Object.getOwnPropertySymbols(capabilities).length > 0) {
    diagnostics.push(capabilityShapeRefusal(undefined, 'must not state symbol members'));
  }
  for (const name of Object.getOwnPropertyNames(capabilities)) {
    if (!isCapabilityMember(name)) {
      diagnostics.push(
        capabilityShapeRefusal(
          boundedDiagnosticLabel(name),
          `is not a capability member; allowed members are ${CAPABILITY_MEMBER_LABELS}`,
        ),
      );
      continue;
    }
    const member = ownCapabilityMember(capabilities, name);
    if (member.kind === 'absent') continue;
    if (member.kind === 'accessor') {
      diagnostics.push(capabilityShapeRefusal(name, 'must be an own data member'));
      continue;
    }
    const value = member.value;
    if (value === undefined) continue;
    if (name === 'primitives' || name === 'controls') {
      if (!isUnknownArray(value)) {
        diagnostics.push(capabilityShapeRefusal(name, 'must be an array when stated'));
        continue;
      }
      for (let index = 0; index < value.length; index += 1) {
        if (typeof value[index] !== 'string') {
          diagnostics.push(capabilityShapeRefusal(`${name}[${String(index)}]`, 'must be a string'));
        }
      }
      continue;
    }
    if (typeof value !== 'boolean') {
      diagnostics.push(capabilityShapeRefusal(name, 'must be a boolean when stated'));
    }
  }
  return diagnostics;
}

/** The policy a compile was given, with omitted members admitting everything. */
function policyOf(capabilities: CompileCapabilities): CapabilityPolicy {
  return {
    primitives:
      capabilities.primitives === undefined ? undefined : new Set(capabilities.primitives),
    controls: capabilities.controls === undefined ? undefined : new Set(capabilities.controls),
    allowOptionSources: capabilities.allowOptionSources ?? true,
    allowDatasets: capabilities.allowDatasets ?? true,
  };
}

/** The caller configuration refusals for allowlist names outside the runtime vocabularies. */
function unknownCapabilityNames(
  capabilities: CompileCapabilities | undefined,
): readonly SchemaDiagnostic[] {
  if (capabilities === undefined) return [];
  const diagnostics: SchemaDiagnostic[] = [];
  const seenPrimitives = new Set<string>();
  for (const name of capabilities.primitives ?? []) {
    if (PRIMITIVE_NAMES.has(name) || seenPrimitives.has(name)) continue;
    seenPrimitives.add(name);
    diagnostics.push({
      code: 'SCHEMA_INVALID',
      path: '$',
      detail: `capabilities.primitives names \`${boundedDiagnosticLabel(name)}\`, which is not a primitive; choose one of: ${PRIMITIVES.join(', ')}`,
    });
  }
  const seenControls = new Set<string>();
  for (const name of capabilities.controls ?? []) {
    if (CONTROL_NAMES.has(name) || seenControls.has(name)) continue;
    seenControls.add(name);
    diagnostics.push({
      code: 'SCHEMA_INVALID',
      path: '$',
      detail: `capabilities.controls names \`${boundedDiagnosticLabel(name)}\`, which is not a control; choose one of: ${CONTROLS.join(', ')}`,
    });
  }
  return diagnostics;
}

/** The allowed-set clause a capability refusal states in its detail. */
function allowedClause(kind: 'primitives' | 'controls', allowed: ReadonlySet<string>): string {
  return allowed.size === 0
    ? `the compile policy admits no ${kind}`
    : `the compile policy admits only: ${[...allowed].join(', ')}`;
}

/** The field label a capability detail names, falling back when an accepted document omits it. */
function fieldLabel(fieldId: string | undefined): string {
  return fieldId === undefined ? 'field' : `field \`${fieldId}\``;
}

/** One refused primitive on a field, array item or context root. */
function primitiveRefusal(
  primitive: string,
  path: string,
  owner: string,
  item: boolean,
  allowed: ReadonlySet<string>,
): SchemaDiagnostic {
  return {
    code: 'CAPABILITY_REFUSED',
    path,
    detail: `${owner} declares ${item ? 'array items ' : ''}primitive \`${primitive}\`; ${allowedClause('primitives', allowed)}`,
    capabilityReason: 'primitive',
  };
}

/**
 * The capability diagnostics an accepted document earns under an opt-in compile policy.
 *
 * Policy allowlist names are checked first against the runtime `PRIMITIVES` and `CONTROLS`
 * vocabularies, so an unknown name is a `SCHEMA_INVALID` refusal at the root rather than a
 * silently ignored entry. The document walk then reuses the field declaration and context root
 * readers so every nested field, array item, option source, dataset pin and context root is
 * reported at the path the rest of the compiler uses. Omitted policy admits everything.
 */
export function capabilityDiagnostics(
  document: Record<string, unknown>,
  capabilities: CompileCapabilities | undefined,
): readonly SchemaDiagnostic[] {
  const shape = capabilityShapeDiagnostics(capabilities);
  if (shape.length > 0) return shape;
  const unknown = unknownCapabilityNames(capabilities);
  if (unknown.length > 0) return unknown;
  if (capabilities === undefined) return [];
  const policy = policyOf(capabilities);
  const diagnostics: SchemaDiagnostic[] = [];

  for (const declaration of fieldDeclarations(document).values()) {
    const { field, path } = declaration;
    const owner = fieldLabel(textAt(field, 'fieldId'));
    const primitive = textAt(field, 'primitive');
    if (
      policy.primitives !== undefined &&
      primitive !== undefined &&
      !policy.primitives.has(primitive)
    ) {
      diagnostics.push(
        primitiveRefusal(primitive, `${path}.primitive`, owner, false, policy.primitives),
      );
    }
    const items = documentItem(field['items']);
    if (
      policy.primitives !== undefined &&
      items !== undefined &&
      !policy.primitives.has(items.primitive)
    ) {
      diagnostics.push(
        primitiveRefusal(
          items.primitive,
          `${path}.items.primitive`,
          owner,
          true,
          policy.primitives,
        ),
      );
    }
    const control = textAt(field, 'control');
    if (policy.controls !== undefined && control !== undefined && !policy.controls.has(control)) {
      diagnostics.push({
        code: 'CAPABILITY_REFUSED',
        path: `${path}.control`,
        detail: `${owner} declares control \`${control}\`; ${allowedClause('controls', policy.controls)}`,
        capabilityReason: 'control',
      });
    }
    if (!policy.allowOptionSources && field['optionSource'] !== undefined) {
      diagnostics.push({
        code: 'CAPABILITY_REFUSED',
        path: `${path}.optionSource`,
        detail: `${owner} declares an optionSource; the compile policy does not admit option sources`,
        capabilityReason: 'option_source',
      });
    }
  }

  if (!policy.allowDatasets && document['datasets'] !== undefined) {
    diagnostics.push({
      code: 'CAPABILITY_REFUSED',
      path: '$.datasets',
      detail: 'the document declares datasets; the compile policy does not admit datasets',
      capabilityReason: 'dataset',
    });
  }

  const context = document['context'];
  if (isRecord(context)) {
    listAt(context, 'roots').forEach((root, index) => {
      if (!isRecord(root)) return;
      const declaration = documentContextRoot(root);
      const owner = `context root \`${boundedDiagnosticLabel(declaration.path)}\``;
      if (policy.primitives !== undefined && !policy.primitives.has(declaration.primitive)) {
        diagnostics.push(
          primitiveRefusal(
            declaration.primitive,
            `$.context.roots[${String(index)}].primitive`,
            owner,
            false,
            policy.primitives,
          ),
        );
      }
      if (
        policy.primitives !== undefined &&
        declaration.items !== undefined &&
        !policy.primitives.has(declaration.items.primitive)
      ) {
        diagnostics.push(
          primitiveRefusal(
            declaration.items.primitive,
            `$.context.roots[${String(index)}].items.primitive`,
            owner,
            true,
            policy.primitives,
          ),
        );
      }
    });
  }

  return diagnostics;
}
