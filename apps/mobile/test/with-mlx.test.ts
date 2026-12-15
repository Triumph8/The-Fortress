/* The MLX config plugin (M6b): the Swift packages are added to the app target, pinned, once. */
import { expect, test } from "@jest/globals";
import path from "node:path";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const xcode = require("xcode");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { addPackages, PACKAGES } = require("../plugins/with-mlx.js");

function load() {
  const project = xcode.project(path.join(__dirname, "fixtures", "minimal.pbxproj"));
  project.parseSync();
  return project;
}

const real = (o: Record<string, unknown>) => Object.entries(o).filter(([k]) => !k.endsWith("_comment")).map(([, v]) => v as Record<string, unknown>);

test("adds each Swift package pinned to an exact version, links its products, and is safe to run twice", () => {
  const project = load();
  addPackages(project);
  addPackages(project);
  const text: string = project.writeSync();
  const objects = project.hash.project.objects;

  const refs = real(objects.XCRemoteSwiftPackageReference);
  expect(refs.map((r) => [r.repositoryURL, r.requirement])).toEqual(
    PACKAGES.map((p: { url: string; version: string }) => [`"${p.url}"`, { kind: "exactVersion", version: p.version }]),
  );
  const products = real(objects.XCSwiftPackageProductDependency).map((d) => d.productName);
  expect(products).toEqual(["MLX", "MLXLLM", "MLXLMCommon", "Tokenizers"]);

  const target = real(objects.PBXNativeTarget)[0]!;
  expect((target.packageProductDependencies as unknown[]).length).toBe(4);
  const phase = real(objects.PBXFrameworksBuildPhase)[0]!;
  expect((phase.files as unknown[]).length).toBe(4);
  expect((real(objects.PBXProject)[0]!.packageReferences as unknown[]).length).toBe(3);

  // What Xcode reads back.
  expect(text).toContain('kind = exactVersion;');
  expect(text).toContain('version = 3.32.3;');
  expect(text).toMatch(/productRef = \w+ \/\* MLXLLM \*\//);
  expect(text).toContain('/* MLXLLM in Frameworks */');
});

test("the engine imports FortressMLX as internal, as Expo's generated provider does (Swift 6 rejects a mix)", () => {
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  const swift = readFileSync(path.join(__dirname, "../modules/fortress-mlx/app/FortressMLXEngineImpl.swift"), "utf8");
  expect(swift).toMatch(/^internal import FortressMLX$/m);
  expect(swift).not.toMatch(/^import FortressMLX$/m);
  expect(swift).not.toMatch(/^\s*public /m);
});
