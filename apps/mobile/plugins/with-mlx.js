/* Adds MLX to the generated Xcode project (M6b). MLX is published only as Swift packages, which
   CocoaPods (and so an Expo module) cannot depend on, so the app target itself gets:
   - the Swift packages, each pinned to an exact version;
   - modules/fortress-mlx/app/FortressMLXEngineImpl.swift, the code that calls MLX. The FortressMLX
     Expo module finds it at run time by name.
   Runs on every `expo prebuild`; it changes nothing that is already there. */
const fs = require("fs");
const path = require("path");
const { withXcodeProject, IOSConfig } = require("@expo/config-plugins");

const PACKAGES = [
  { name: "mlx-swift", url: "https://github.com/ml-explore/mlx-swift", version: "0.32.3", products: ["MLX"] },
  { name: "mlx-swift-lm", url: "https://github.com/ml-explore/mlx-swift-lm", version: "3.32.3", products: ["MLXLLM", "MLXLMCommon"] },
  { name: "swift-transformers", url: "https://github.com/huggingface/swift-transformers", version: "1.3.0", products: ["Tokenizers"] },
];
const ENGINE = "FortressMLXEngineImpl.swift";

const q = (s) => `"${s}"`;

function section(project, name) {
  const objects = project.hash.project.objects;
  objects[name] = objects[name] || {};
  return objects[name];
}

function addPackages(project) {
  const projectSection = section(project, "PBXProject");
  const projectId = Object.keys(projectSection).find((k) => !k.endsWith("_comment"));
  const pbxProject = projectSection[projectId];
  const target = project.getFirstTarget();
  const native = target.firstTarget;
  const refs = section(project, "XCRemoteSwiftPackageReference");
  const deps = section(project, "XCSwiftPackageProductDependency");
  const buildFiles = section(project, "PBXBuildFile");
  pbxProject.packageReferences = pbxProject.packageReferences || [];
  native.packageProductDependencies = native.packageProductDependencies || [];

  const frameworksPhase = project.pbxFrameworksBuildPhaseObj(target.uuid);
  if (!frameworksPhase) throw new Error("with-mlx: the app target has no Frameworks build phase");

  for (const pkg of PACKAGES) {
    let refId = Object.keys(refs).find((k) => !k.endsWith("_comment") && refs[k].repositoryURL === q(pkg.url));
    if (!refId) {
      refId = project.generateUuid();
      refs[refId] = { isa: "XCRemoteSwiftPackageReference", repositoryURL: q(pkg.url), requirement: { kind: "exactVersion", version: pkg.version } };
      refs[`${refId}_comment`] = `XCRemoteSwiftPackageReference "${pkg.name}"`;
      pbxProject.packageReferences.push({ value: refId, comment: refs[`${refId}_comment`] });
    } else {
      refs[refId].requirement = { kind: "exactVersion", version: pkg.version };
    }
    for (const product of pkg.products) {
      if (Object.keys(deps).some((k) => !k.endsWith("_comment") && deps[k].productName === product && deps[k].package === refId)) continue;
      const depId = project.generateUuid();
      deps[depId] = { isa: "XCSwiftPackageProductDependency", package: refId, package_comment: refs[`${refId}_comment`], productName: product };
      deps[`${depId}_comment`] = product;
      native.packageProductDependencies.push({ value: depId, comment: product });
      const fileId = project.generateUuid();
      buildFiles[fileId] = { isa: "PBXBuildFile", productRef: depId, productRef_comment: product };
      buildFiles[`${fileId}_comment`] = `${product} in Frameworks`;
      frameworksPhase.files.push({ value: fileId, comment: `${product} in Frameworks` });
    }
  }
}

function addEngine(config, project) {
  const projectRoot = config.modRequest.projectRoot;
  const iosRoot = config.modRequest.platformProjectRoot;
  const name = IOSConfig.XcodeUtils.getProjectName(projectRoot);
  const source = path.join(projectRoot, "modules", "fortress-mlx", "app", ENGINE);
  fs.copyFileSync(source, path.join(iosRoot, name, ENGINE));
  const relative = `${name}/${ENGINE}`;
  if (!project.hasFile(relative)) {
    IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath: relative, groupName: name, project });
  }
}

module.exports = function withMlx(config) {
  return withXcodeProject(config, (config) => {
    addPackages(config.modResults);
    addEngine(config, config.modResults);
    return config;
  });
};
module.exports.PACKAGES = PACKAGES;
module.exports.addPackages = addPackages;
