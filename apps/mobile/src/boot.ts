/* Production start-up on the iPhone: the database file in the app's private storage (expo-sqlite),
   the schema brought up to date, Expo's fetch behind the gateway, IDs from the system's secure
   random source, Apple's on-device model, MLX models, the image model (D23), PDF text and text recognition, and sentence embeddings
   through the app's native modules (on-device, no network). Nothing here reaches the network: providers are only contacted when the user
   has added one and switched on the matching network setting. */

import { createUuidV7, type Hasher, isoFromMs } from "@fortress/core";
import { createNativeEgress, textDecoding } from "@fortress/egress-native";
import { migrate, SqliteStore } from "@fortress/storage";
import { openNativeDriver } from "@fortress/storage-native";
import { CryptoDigestAlgorithm, digest, getRandomValues } from "expo-crypto";
import { openDatabaseAsync } from "expo-sqlite";
import { readBuildInfo } from "./build-info.ts";
import { nativeFiles } from "./device-files.ts";
import { nativeDocuments } from "./documents.ts";
import { nativeEmbeddings } from "./embeddings.ts";
import { nativeFoundationModels } from "./foundation-models.ts";
import { expoGalleryFs, expoPhotoPicker, nativeImages } from "./images.ts";
import { expoModelFs, nativeMlx } from "./mlx.ts";
import { Runtime } from "./runtime.ts";

export const DATABASE_NAME = "fortress.sqlite3";

/* SHA-256 through the system's own implementation (CommonCrypto). */
export const nativeHash: Hasher = async (data) => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data.slice();
  return Array.from(new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
};

export async function bootNative(): Promise<Runtime> {
  const clock = { nowMs: () => Date.now() };
  const driver = await openNativeDriver(await openDatabaseAsync(DATABASE_NAME));
  await migrate(driver, isoFromMs(clock.nowMs()));
  const store = new SqliteStore(driver);
  const ids = createUuidV7(clock.nowMs, (n) => getRandomValues(new Uint8Array(n)));
  const pause = () => new Promise<void>((r) => setTimeout(r, 35));
  const foundationModels = nativeFoundationModels();
  const documents = nativeDocuments();
  const embeddings = nativeEmbeddings();
  const mlx = nativeMlx();
  const images = nativeImages();
  const runtime = new Runtime(store, clock, ids, { persistent: true }, {
    egress: (audit) => createNativeEgress({ settings: () => store.getSettings(), audit }),
    pause,
    build: () => readBuildInfo(driver, textDecoding(), foundationModels, documents, embeddings, mlx?.bridge ?? null, images?.bridge ?? null),
    foundationModels,
    mlx: mlx ? { bridge: mlx.bridge, fs: expoModelFs(mlx.excludeFromBackup) } : null,
    images: images ? { bridge: images.bridge, fs: expoModelFs(images.excludeFromBackup, "image-models"), gallery: expoGalleryFs(), photos: expoPhotoPicker() } : null,
    hash: nativeHash,
    ...(documents ? { pdf: documents.pdf, ocr: documents.ocr } : {}),
    files: nativeFiles,
    embeddings,
  });
  return runtime.init();
}
