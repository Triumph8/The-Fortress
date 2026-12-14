/* Production start-up on the iPhone: the database file in the app's private storage (expo-sqlite),
   the schema brought up to date, Expo's fetch behind the gateway, IDs from the system's secure
   random source, and Apple's on-device model through the app's native module (on-device, no
   network). Nothing here reaches the network: providers are only contacted when the user
   has added one and switched on the matching network setting. */

import { createUuidV7, isoFromMs } from "@fortress/core";
import { createNativeEgress, textDecoding } from "@fortress/egress-native";
import { migrate, SqliteStore } from "@fortress/storage";
import { openNativeDriver } from "@fortress/storage-native";
import { getRandomValues } from "expo-crypto";
import { openDatabaseAsync } from "expo-sqlite";
import { readBuildInfo } from "./build-info.ts";
import { nativeFoundationModels } from "./foundation-models.ts";
import { Runtime } from "./runtime.ts";

export const DATABASE_NAME = "fortress.sqlite3";

export async function bootNative(): Promise<Runtime> {
  const clock = { nowMs: () => Date.now() };
  const driver = await openNativeDriver(await openDatabaseAsync(DATABASE_NAME));
  await migrate(driver, isoFromMs(clock.nowMs()));
  const store = new SqliteStore(driver);
  const ids = createUuidV7(clock.nowMs, (n) => getRandomValues(new Uint8Array(n)));
  const pause = () => new Promise<void>((r) => setTimeout(r, 35));
  const foundationModels = nativeFoundationModels();
  const runtime = new Runtime(store, clock, ids, { persistent: true }, {
    egress: (audit) => createNativeEgress({ settings: () => store.getSettings(), audit }),
    pause,
    build: () => readBuildInfo(driver, textDecoding(), foundationModels),
    foundationModels,
  });
  return runtime.init();
}
