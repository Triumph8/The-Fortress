// Draws The Fortress app icon: a solid, faceted ice-blue pentagon shield on a glacier background.
// Writes a 1024x1024 opaque PNG (iOS masks the corners itself) and, with --preview, a copy with
// iOS-like rounded corners to look at. An original design: a plain shield, no letters or emblem.
// Run from apps/mobile: node scripts/make-icon.cjs (writes assets/icon.png). pngjs comes with Expo.
const path = require("path");
const fs = require("fs");
const { PNG } = require("pngjs");
const OUT = path.join(__dirname, "..", "assets");
const S = 1024;

// Shield: flat top, shoulders flaring slightly outward, tapering to a point.
const SHIELD = [[252, 196], [772, 196], [852, 330], [512, 880], [172, 330]];
const R = 34; // corner rounding
const CX = 512;

const C = {
  sky: [0xf6, 0xfb, 0xff], glacier: [0xc4, 0xe0, 0xf6],
  litTop: [0x6c, 0xc4, 0xff], litBot: [0x16, 0x6e, 0xc0],
  shadeTop: [0x23, 0x78, 0xc6], shadeBot: [0x07, 0x28, 0x4a],
  rim: [0xe8, 0xf5, 0xff], shadow: [0x07, 0x28, 0x4a],
};
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));

// Signed distance to a convex polygon (negative inside), then rounded by shrinking and adding R.
function inset(poly, d) {
  const n = poly.length, lines = [];
  for (let i = 0; i < n; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % n];
    const len = Math.hypot(x2 - x1, y2 - y1);
    let nx = (y2 - y1) / len, ny = -(x2 - x1) / len; // normal
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    if ((CX - mx) * nx + (500 - my) * ny > 0) { nx = -nx; ny = -ny; } // make it point outward
    lines.push([x1 - nx * d, y1 - ny * d, nx, ny]);
  }
  return lines.map((l, i) => { // intersect consecutive offset lines
    const p = lines[(i + n - 1) % n];
    const [ax, ay, anx, any] = p, [bx, by, bnx, bny] = l;
    const adx = -any, ady = anx, bdx = -bny, bdy = bnx;
    const den = adx * bdy - ady * bdx;
    const t = ((bx - ax) * bdy - (by - ay) * bdx) / den;
    return [ax + adx * t, ay + ady * t];
  });
}
function sdPoly(poly, x, y) {
  let d = Infinity, inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x1, y1] = poly[j], [x2, y2] = poly[i];
    const ex = x2 - x1, ey = y2 - y1, wx = x - x1, wy = y - y1;
    const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey));
    d = Math.min(d, Math.hypot(wx - ex * t, wy - ey * t));
    if ((y1 > y) !== (y2 > y) && x < x1 + ((y - y1) * ex) / ey) inside = !inside;
  }
  return inside ? -d : d;
}
const CORE = inset(SHIELD, R);
const sd = (x, y) => sdPoly(CORE, x, y) - R;
const top = 196, bot = 880;

const png = new PNG({ width: S, height: S, colorType: 2, inputHasAlpha: true });
const preview = new PNG({ width: S, height: S });
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const px = x + 0.5, py = y + 0.5;
    let c = mix(C.sky, C.glacier, py / S);
    // soft shadow under the shield
    const ds = sd(px, py - 22);
    c = mix(c, C.shadow, 0.22 * clamp(1 - Math.max(ds, 0) / 46) ** 2);
    // shield: left facet lit, right facet in shade, gradients top to bottom
    const d = sd(px, py);
    const a = clamp(0.5 - d);
    if (a > 0) {
      const t = clamp((py - top) / (bot - top));
      let s = px < CX ? mix(C.litTop, C.litBot, t) : mix(C.shadeTop, C.shadeBot, t);
      const seam = clamp(1.5 - Math.abs(px - CX)); // a crisp, light ridge down the middle
      s = mix(s, C.rim, 0.55 * seam * clamp((py - top) / 60));
      const rim = clamp(1 - Math.abs(d + 10) / 4); // thin frost line just inside the edge
      s = mix(s, C.rim, 0.7 * rim);
      c = mix(c, s, a);
    }
    const i = (y * S + x) * 4;
    png.data[i] = Math.round(c[0]); png.data[i + 1] = Math.round(c[1]); png.data[i + 2] = Math.round(c[2]); png.data[i + 3] = 255;
    // preview: iOS-like rounded mask (radius ~22.4% of the side) on white
    const r = 0.2237 * S, qx = Math.max(Math.abs(px - S / 2) - (S / 2 - r), 0), qy = Math.max(Math.abs(py - S / 2) - (S / 2 - r), 0);
    const m = clamp(0.5 - (Math.hypot(qx, qy) - r));
    for (let k = 0; k < 3; k++) preview.data[i + k] = Math.round(255 + (c[k] - 255) * m);
    preview.data[i + 3] = 255;
  }
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "icon.png"), PNG.sync.write(png, { colorType: 2 }));
if (process.argv.includes("--preview")) fs.writeFileSync(path.join(OUT, "icon-preview.png"), PNG.sync.write(preview));
console.log("wrote", path.join(OUT, "icon.png"));
