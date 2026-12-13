import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { bootBrowser } from "./runtime.ts";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
bootBrowser()
  .then((runtime) => root.render(<StrictMode><App runtime={runtime} /></StrictMode>))
  .catch((e: unknown) => {
    const p = document.createElement("p");
    p.className = "boot-error";
    p.textContent = `The Fortress could not start: ${e instanceof Error ? e.message : String(e)}`;
    document.body.replaceChildren(p);
  });
