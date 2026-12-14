/* App tests (jest-expo, iOS flavour). The shared packages are compiled from ../../packages, and
   any other import resolves from this app's node_modules, as in the Metro config. */
module.exports = {
  preset: "jest-expo/ios",
  roots: ["<rootDir>/test"],
  moduleNameMapper: { "^@fortress/(.*)$": "<rootDir>/../../packages/$1/src/index.ts" },
  modulePaths: ["<rootDir>/node_modules"],
  watchman: false,
  haste: { forceNodeFilesystemAPI: true },
  testTimeout: 30_000, // a cold first run compiles the shared packages too
};
