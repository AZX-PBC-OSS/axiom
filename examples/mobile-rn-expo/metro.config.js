const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

/**
 * Metro resolves the workspace's packages from the repository root: `@azx-pbc/axiom-runtime`
 * publishes `react-native`, `browser` and `default` export conditions, which Metro reads
 * only with package exports enabled. The app itself imports only the runtime and the
 * bindings — the compiler is a build-time dependency and never reaches this graph.
 */
const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];
config.resolver.unstable_enablePackageExports = true;

module.exports = config;
