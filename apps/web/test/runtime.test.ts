import { describe, expect, it } from "vitest";
import { storageNote } from "../src/runtime.ts";

describe("storage warning", () => {
  it("names the other tab when the database is locked", () => {
    const real = "Failed to execute 'createSyncAccessHandle' on 'FileSystemFileHandle': Access Handles cannot be created if there is another open Access Handle or Writable stream associated with the same file.";
    expect(storageNote(real)).toMatch(/already open in another tab/);
  });
  it("otherwise says storage is unavailable and suggests exporting", () => {
    expect(storageNote("SecurityError")).toMatch(/unavailable in this browser \(SecurityError\).*export/);
  });
});
