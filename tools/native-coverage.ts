/**
 * The Native UI modules the device lane measures, stated once.
 *
 * The Native UI modules import `react-native`, whose Flow syntax only the device lane can execute
 * under its `react-native-web` alias. The root lane therefore excludes each one from coverage and
 * the device lane includes it. Two hand-maintained lists in two configurations could drift — a
 * module excluded from the root lane and not added to the device lane would be measured by
 * neither — so the module set is a value both configurations read.
 */

/** Each Native UI module measured in the device lane, relative to `packages/native/dist`. */
const NATIVE_DEVICE_MODULES: readonly string[] = [
  'capture',
  'configurator',
  'controls',
  'display',
  'fields',
  'fields/capture',
  'fields/choice',
  'fields/composite-buffered',
  'fields/control',
  'fields/list-rank',
  'fields/options-shared',
  'fields/shared',
  'host',
  'input-chain',
  'theme',
  'render/layout',
  'render/tree',
  'render/viewport',
];

/** The root lane's coverage exclusions, one emitted module each. */
export function rootNativeExclusions(): readonly string[] {
  return NATIVE_DEVICE_MODULES.map((module) => `packages/native/dist/${module}.js`);
}

/**
 * The device lane's coverage includes, as one brace glob.
 *
 * The device lane resolves through a symlinked `node_modules`, so the pattern allows any directory
 * prefix; the module ids inside the braces are the same set the root lane excludes.
 */
export function deviceNativeIncludes(): readonly string[] {
  return [`**/packages/native/dist/{${NATIVE_DEVICE_MODULES.join(',')}}.js`];
}
