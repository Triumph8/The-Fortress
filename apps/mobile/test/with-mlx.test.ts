/* The native-packages config plugin (M6b, D23): the Swift packages are added to the app target, pinned, once. */
import { expect, test } from "@jest/globals";
import path from "node:path";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const xcode = require("xcode");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { addPackages, ENGINES, PACKAGES } = require("../plugins/with-mlx.js");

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
  expect(products).toEqual(["MLX", "MLXLLM", "MLXLMCommon", "Tokenizers", "StableDiffusion"]);

  const target = real(objects.PBXNativeTarget)[0]!;
  expect((target.packageProductDependencies as unknown[]).length).toBe(5);
  const phase = real(objects.PBXFrameworksBuildPhase)[0]!;
  expect((phase.files as unknown[]).length).toBe(5);
  expect((real(objects.PBXProject)[0]!.packageReferences as unknown[]).length).toBe(4);
  expect(text).toContain('version = 1.1.1;');

  // What Xcode reads back.
  expect(text).toContain('kind = exactVersion;');
  expect(text).toContain('version = 3.32.3;');
  expect(text).toMatch(/productRef = \w+ \/\* MLXLLM \*\//);
  expect(text).toContain('/* MLXLLM in Frameworks */');
});

test("each engine imports its Expo module as internal, as Expo's generated provider does (Swift 6 rejects a mix)", () => {
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  expect(ENGINES.map((e: { file: string }) => e.file)).toEqual(["FortressMLXEngineImpl.swift", "FortressImagesEngineImpl.swift"]);
  for (const [module, file, pod] of [["fortress-mlx", "FortressMLXEngineImpl.swift", "FortressMLX"], ["fortress-images", "FortressImagesEngineImpl.swift", "FortressImages"]]) {
    const swift = readFileSync(path.join(__dirname, `../modules/${module}/app/${file}`), "utf8");
    expect(swift).toMatch(new RegExp(`^internal import ${pod}$`, "m"));
    expect(swift).not.toMatch(new RegExp(`^import ${pod}$`, "m"));
    expect(swift).not.toMatch(/^\s*public /m);
  }
});
