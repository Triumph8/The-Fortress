import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // sqlite-wasm loads its .wasm file relative to its own module; pre-bundling breaks that.
  // pdf.js is imported lazily; listing it here stops the dev server reloading the page the
  // first time a PDF is imported. (Dev server only; the production build is unaffected.)
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"], include: ["pdfjs-dist"] },
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: true },
  server: { port: 5173, strictPort: true },
});
