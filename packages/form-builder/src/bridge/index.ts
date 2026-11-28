/**
 * The document-bridge module's door.
 *
 * Pure, stateless helpers that project an `@azx-pbc/axiom-builder` document into the descriptors
 * the authoring surfaces read and map their emitted rules and inspector changes back into builder
 * commands.
 */
export {
  capabilityRuleId,
  commandsForRule,
  freshRuleId,
  readableRulesOf,
  ruleContextOf,
} from './rule-context.js';
export type { RuleCommandOptions, RuleContextOptions } from './rule-context.js';
export { commandsForInspectorChange } from './inspector-commands.js';
export type {
  GeneratedDeclarationMessages,
  InspectorCommandNotes,
  InspectorCommandOptions,
  InspectorOutcome,
} from './inspector-commands.js';
