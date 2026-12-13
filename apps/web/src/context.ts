import { createContext, useContext } from "react";
import type { Runtime } from "./runtime.ts";

export interface AppContext {
  runtime: Runtime;
  /* Increments whenever settings or data change, so views reload. */
  version: number;
  changed: () => void;
}

export const Ctx = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside <App>");
  return c;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function formatWhen(iso: string, now = Date.now()) {
  const d = new Date(iso);
  const sameDay = new Date(now).toDateString() === d.toDateString();
  return sameDay ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

/* Save bytes as a file through the browser's download (nothing leaves the device). */
export function download(bytes: Uint8Array | string, name: string, type = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const fileStamp = () => new Date().toISOString().slice(0, 10);

export const safeFileName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, "").replace(/\s+/g, "-").slice(0, 80) || "export";

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
