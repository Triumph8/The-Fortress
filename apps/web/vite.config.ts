import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { mcpBridge } from "./dev/mcp-bridge.ts";

export default defineConfig({
  // mcpBridge: lets the page reach MCP servers on this computer, such as REA (dev/mcp-bridge.ts).
  plugins: [react(), mcpBridge()],
  // sqlite-wasm loads its .wasm file relative to its own module; pre-bundling breaks that.
  // pdf.js is imported lazily; listing it here stops the dev server reloading the page the
  // first time a PDF is imported. (Dev server only; the production build is unaffected.)
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"], include: ["pdfjs-dist"] },
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: true },
  server: { port: 5173, strictPort: true },
});
