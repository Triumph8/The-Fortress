import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/* The shared storage suite (packages/storage/test) runs once per SQLite driver: see its engines.ts. */
const storage = (engine: string) => ({
  test: {
    name: `storage (${engine})`,
    environment: "node" as const,
    include: ["packages/storage/test/**/*.test.ts"],
    env: { FORTRESS_SQL_ENGINE: engine },
  },
});

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "packages",
          environment: "node",
          include: ["packages/*/test/**/*.test.ts", "scripts/test/**/*.test.ts"],
          exclude: ["packages/storage/test/**", "**/node_modules/**"],
        },
      },
      storage("sqlite-wasm"),
      storage("expo-sqlite"),
      {
        plugins: [react()],
        test: {
          name: "web",
          environment: "jsdom",
          include: ["apps/web/test/**/*.test.{ts,tsx}"],
          setupFiles: ["apps/web/test/setup.ts"],
        },
      },
    ],
  },
});
