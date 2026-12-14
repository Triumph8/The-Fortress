/* The iPhone's spires are the same artwork as the web app's (both made by scripts/make-spires.cjs). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@jest/globals";
import { SPIRES_SVG } from "../src/art/spires.ts";

it("matches apps/web/src/assets/spires.svg", () => {
  const web = readFileSync(join(__dirname, "../../web/src/assets/spires.svg"), "utf8").replace(/\r\n/g, "\n");
  expect(SPIRES_SVG).toBe(web);
});
