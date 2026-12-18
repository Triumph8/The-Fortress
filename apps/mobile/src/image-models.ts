/* The on-device image model (D23, contracts/images-spec.md): Apple's Core ML conversion of
   Stable Diffusion 2.1 base, pinned to one commit, every file with its size and hash (SHA-256 for
   large files, Git's blob SHA-1 for small ones, as Hugging Face publishes them). Only what making
   an image from text needs: the text encoder, the U-Net, the image decoder and the tokenizer.
   Downloaded, checked and removed like the MLX models (ModelFiles), into image-models/<id>. */

import type { MlxCatalogFile } from "@fortress/providers";
import { type DownloadableModel, ModelFiles, type ModelFs } from "./mlx-models.ts";
import type { Egress } from "@fortress/core";

export interface ImageCatalogModel extends DownloadableModel {
  root: string; // the folder in the repository that holds the compiled model
  pixels: number; // images are pixels × pixels
  defaultSteps: number;
}

export const IMAGE_CATALOG: readonly ImageCatalogModel[] = [
  {
    id: "sd-2.1-base-coreml",
    title: "Stable Diffusion 2.1 base (Core ML)",
    repo: "apple/coreml-stable-diffusion-2-1-base-palettized",
    revision: "dca5f2fda9c5143c71aded72bbb4ce39f3c2cc9c",
    license: "CreativeML Open RAIL++-M",
    root: "split_einsum_v2/compiled",
    pixels: 512,
    defaultSteps: 20,
    runMemoryBytes: 1_400_000_000,
    note: "Makes 512 × 512 pictures from a description, on the Neural Engine, with no network. Its licence forbids some uses (for example harming people or deceiving them); read it before use. It has no filter for unsafe images.",
    files: [
      {path: "TextEncoder.mlmodelc/analytics/coremldata.bin", bytes: 207, sha256: "a26bdd792e919ca3412c0685e74ea507a6de835532f0ec58d780c99b0a7a0193"},
      {path: "TextEncoder.mlmodelc/coremldata.bin", bytes: 839, sha256: "2f0484a1a04e023da06787de4140cf215f9ccd67f93d916dc388b846d8607899"},
      {path: "TextEncoder.mlmodelc/metadata.json", bytes: 2792, gitSha1: "eee8273e8b4d93f5d4f7f3e42a0d81cc833c440f"},
      {path: "TextEncoder.mlmodelc/model.mil", bytes: 391100, gitSha1: "4c6da7c289c6ce1646e6b709f30ff732ea2414a4"},
      {path: "TextEncoder.mlmodelc/weights/weight.bin", bytes: 318860352, sha256: "3be3ff19e2ed53774d8c4c22f58bb4f9d37a44c2d6d34955e72decef86aa8615"},
      {path: "Unet.mlmodelc/analytics/coremldata.bin", bytes: 207, sha256: "7432befba40c728344d55ededaedcbeebf04eca023437afb4418e655515c066c"},
      {path: "Unet.mlmodelc/coremldata.bin", bytes: 1221, sha256: "5bc742d03b80b46feaa6f9e2159a5c89acda3ed2c1562f2b4f781bb7bfbce110"},
      {path: "Unet.mlmodelc/metadata.json", bytes: 3728, gitSha1: "0c9a76726c22fb096392193d90d099f98d27090a"},
      {path: "Unet.mlmodelc/model.mil", bytes: 3101782, gitSha1: "2b04c7ff6ba613a46a837074bcfe0047e3feccd5"},
      {path: "Unet.mlmodelc/weights/weight.bin", bytes: 649959936, sha256: "a4bfeb078744274ac2000593ae80522c8e3363bec8a4cf5e35ef93e3f7b14056"},
      {path: "VAEDecoder.mlmodelc/analytics/coremldata.bin", bytes: 207, sha256: "682f30dbd27b8c96fae9dd5d7cec36e85812e370cc2a920d9a6cef7a908e29d3"},
      {path: "VAEDecoder.mlmodelc/coremldata.bin", bytes: 769, sha256: "57555bee9ff5d60c5b6fd48564eac43523d954a2d34101273b8e3fa8f1aee3d0"},
      {path: "VAEDecoder.mlmodelc/metadata.json", bytes: 2493, gitSha1: "a6bfbccde38076e64a36a4a6e7f3354d50fade8a"},
      {path: "VAEDecoder.mlmodelc/model.mil", bytes: 181387, gitSha1: "b05b302363b3c8f90ad14a93c4ac9b7344fbab30"},
      {path: "VAEDecoder.mlmodelc/weights/weight.bin", bytes: 98993280, sha256: "2caef4ff7a13ebe71592e39aff32a93ad62f54fb9fd8ea68ce9239550c5ed63b"},
      {path: "merges.txt", bytes: 524657, gitSha1: "bbfec752c9a675946c6dce106def6f35c882dcc2"},
      {path: "vocab.json", bytes: 862328, gitSha1: "182766ce89b439768edadda342519f33802f5364"}
    ]
  }
];

/* Where a file comes from: the pinned commit, never "main". */
export const imageFileUrl = (m: ImageCatalogModel, f: MlxCatalogFile) => `https://huggingface.co/${m.repo}/resolve/${m.revision}/${m.root}/${f.path}`;

export class ImageModels extends ModelFiles<ImageCatalogModel> {
  constructor(d: { egress: Egress; fs: ModelFs; audit: (detail: Record<string, unknown>) => Promise<void>; catalog?: readonly ImageCatalogModel[] }) {
    super({ ...d, catalog: d.catalog ?? IMAGE_CATALOG, kind: "image", url: imageFileUrl });
  }

  /* The model pictures are made with: the first in the catalog (there is one today). */
  current(): ImageCatalogModel {
    return this.catalog[0]!;
  }
}
