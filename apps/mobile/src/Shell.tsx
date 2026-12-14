/* Shares the runtime with every screen and reloads them when data changes. */
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { Ctx } from "./context.ts";
import type { Runtime } from "./runtime.ts";

export function Shell({ runtime, children }: { runtime: Runtime; children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  const ctx = useMemo(() => ({ runtime, version, changed }), [runtime, version, changed]);
  return <Ctx.Provider value={ctx}>{children}</Ctx.Provider>;
}
