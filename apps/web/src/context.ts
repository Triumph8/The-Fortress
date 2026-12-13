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
