/* The home-screen icon (assets/icon.png, drawn by scripts/make-icon.cjs): what iOS requires of it,
   and that it is the shield on the glacier background. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@jest/globals";
// pngjs comes with Expo and has no type declarations: only what this test reads.
type Image = { width: number; height: number; alpha: boolean; data: Uint8Array };
const { PNG } = require("pngjs") as { PNG: { sync: { read(bytes: Buffer): Image } } };

const app = JSON.parse(readFileSync(join(__dirname, "../app.json"), "utf8"));
const icon = PNG.sync.read(readFileSync(join(__dirname, "..", app.expo.icon)));
const at = (x: number, y: number): [number, number, number] => {
  const i = (y * icon.width + x) * 4;
  return [icon.data[i] ?? 0, icon.data[i + 1] ?? 0, icon.data[i + 2] ?? 0];
};

it("is a 1024 × 1024 opaque PNG, as the App Store icon size requires", () => {
  expect(app.expo.icon).toBe("./assets/icon.png");
  expect([icon.width, icon.height]).toEqual([1024, 1024]);
  expect(icon.alpha).toBe(false); // iOS shows transparent icon pixels as black
});

it("shows the shield, lit on the left and shaded on the right, on a pale background", () => {
  const [bg, lit, shade] = [at(20, 20), at(400, 450), at(624, 450)];
  expect(Math.min(...bg)).toBeGreaterThan(230); // near-white glacier sky
  expect(lit[2]).toBeGreaterThan(lit[0] + 100); // blue
  expect(shade[2]).toBeGreaterThan(shade[0] + 80);
  expect(lit[0] + lit[1] + lit[2]).toBeGreaterThan(shade[0] + shade[1] + shade[2]); // the lit facet is lighter
  expect(Math.min(...at(512, 950))).toBeGreaterThan(180); // below the point: background again
});
