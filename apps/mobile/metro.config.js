/* Metro (React Native's bundler) for the app inside the repository. The shared packages live in
   ../../packages and the schemas in ../../contracts, so Metro watches them; @fortress/* names map to
   those folders, and any other package (expo, fflate) resolves from this app's own node_modules,
   so the app builds without the repository root being installed. */
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const repo = path.resolve(__dirname, "../..");
const config = getDefaultConfig(__dirname);

const SHARED = ["core", "storage", "storage-native", "egress", "egress-native", "providers", "mcp", "ingest"];
config.watchFolders = [...SHARED.map((p) => path.join(repo, "packages", p)), path.join(repo, "contracts")];
config.resolver.nodeModulesPaths = [path.join(__dirname, "node_modules")];
config.resolver.extraNodeModules = Object.fromEntries(SHARED.map((p) => [`@fortress/${p}`, path.join(repo, "packages", p)]));
config.resolver.disableHierarchicalLookup = false;

module.exports = config;
