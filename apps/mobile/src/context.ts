import { createContext, useContext } from "react";
import type { Runtime } from "./runtime.ts";

export interface AppContext {
  runtime: Runtime;
  /* Increments whenever settings or data change, so screens reload. */
  version: number;
  changed: () => void;
}

export const Ctx = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside <Ctx.Provider>");
  return c;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
