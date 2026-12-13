/* Builds the small sample library in samples/ (run: node scripts/make-samples.ts).
   Every text here was written for this project, except Psalm 23, which is the public-domain
   King James Version. One file per supported format, plus one that needs OCR and one that is
   refused, so import, status reporting and errors can be demonstrated. Not a bulk import. */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeDocx, makeEpub, makePdf, OLE_DOC_HEADER, PNG_1X1 } from "../packages/ingest/test/fixtures.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "samples");
const lib = join(root, "library");
const bad = join(root, "unsupported");
mkdirSync(lib, { recursive: true });
mkdirSync(bad, { recursive: true });
const write = (dir: string, name: string, data: string | Uint8Array) => {
  writeFileSync(join(dir, name), data);
  console.log("wrote", join(dir === lib ? "library" : "unsupported", name));
};

write(lib, "the-fortress-charter.md", `---
title: The Fortress Charter
author: The Fortress project
---

# The Fortress Charter

## Purpose

The Fortress is a personal assistant that runs on hardware you own. It helps you think, plan and
learn, and it keeps what you tell it on your own device.

## Privacy

Nothing leaves this device unless you switch a connection on. When a local model fails, the
Fortress says so; it never quietly sends your words to a cloud service instead.

## Honesty

The Fortress keeps a consistent character, but it is software. It does not claim to be conscious,
and it says plainly when it does not know something or when a source does not support a claim.

## Your control

You can inspect, export, edit and delete everything the Fortress stores: conversations, memories,
library documents and its own personality.
`);

write(lib, "psalm-23-kjv.txt", `Psalm 23 (King James Version)

The LORD is my shepherd; I shall not want.

He maketh me to lie down in green pastures: he leadeth me beside the still waters.

He restoreth my soul: he leadeth me in the paths of righteousness for his name's sake.

Yea, though I walk through the valley of the shadow of death, I will fear no evil: for thou art with me; thy rod and thy staff they comfort me.

Thou preparest a table before me in the presence of mine enemies: thou anointest my head with oil; my cup runneth over.

Surely goodness and mercy shall follow me all the days of my life: and I will dwell in the house of the LORD for ever.
`);

write(lib, "kettlebell-swing-basics.html", `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8">
<title>Kettlebell Swing Basics</title>
<meta name="author" content="The Fortress project">
<style>body { font-family: sans-serif; }</style>
<script>console.log("scripts are ignored on import");</script>
</head><body>
<nav>Home | Training | Contact</nav>
<article>
<h1>Kettlebell Swing Basics</h1>
<p>The two-handed swing is a hip hinge, not a squat and not a front raise. The power comes from
driving the hips forward; the arms only guide the bell.</p>
<h2>Set-up</h2>
<ul>
<li>Stand with feet a little wider than shoulder width, the bell about a foot in front of you.</li>
<li>Hinge at the hips with a flat back and grip the handle with both hands.</li>
</ul>
<h2>The swing</h2>
<p>Hike the bell back between the thighs, then stand up sharply by squeezing the glutes. The bell
floats to about chest height. Let it fall back and hinge again as the forearms meet the thighs.</p>
<h2>Common faults</h2>
<p>Squatting the movement, lifting with the shoulders, and over-arching the back at the top.
Start light, and stop if anything hurts: this card is not a substitute for a qualified coach.</p>
</article>
<footer>Sample document for the Fortress library.</footer>
</body></html>
`);

write(lib, "sourdough-starter.docx", makeDocx([
  { text: "Keeping a Sourdough Starter", style: "Title" },
  { text: "Feeding", style: "Heading1" },
  { text: "Feed the starter equal weights of flour and water. A common rhythm is once a day at room temperature, or once a week when it is kept in the refrigerator." },
  { text: "Signs it is ready", style: "Heading1" },
  { text: "A lively starter roughly doubles within four to eight hours of feeding, smells pleasantly sour and is full of bubbles." },
  { text: "Problems", style: "Heading1" },
  { text: "A layer of grey liquid on top means it is hungry: pour it off and feed. Pink or orange streaks mean spoilage: throw it away and start again." },
], { title: "Keeping a Sourdough Starter", creator: "The Fortress project", modified: "2026-12-01T09:00:00Z" }));

write(lib, "knots-field-card.pdf", makePdf([
  ["Knots Field Card", "", "Bowline", "Makes a fixed loop at the end of a rope that will not slip or jam.", "It is easy to untie after loading, but check it before trusting weight to it."],
  ["Clove hitch", "", "Two half hitches around a post or rail.", "Quick to tie and adjust, but it can slip when the load changes direction."],
  ["Reef knot", "", "Joins two ends of the same cord, as when tying a bundle.", "Never use it to join two ropes that will carry a load."],
], { title: "Knots Field Card", author: "The Fortress project", modDate: "D:20261201090000Z" }));

write(lib, "alphabet-history.epub", makeEpub([
  { title: "From Pictures to Letters", paragraphs: [
    "The alphabet that English uses descends from a script written by Semitic-speaking peoples in the second millennium BC, which used simplified pictures to stand for consonant sounds.",
    "The Phoenicians, a trading people of the eastern Mediterranean, spread a version of this consonant script around the sea.",
  ] },
  { title: "Vowels and the Romans", paragraphs: [
    "Greek writers adapted the Phoenician letters and repurposed some of them to write vowels, which made it a full alphabet.",
    "Through the Etruscans the letters reached Rome, and the Latin alphabet that resulted is the one used across much of the world today.",
  ] },
], { title: "A Short History of the Alphabet", creator: "The Fortress project" }));

write(lib, "notebook-photo.png", PNG_1X1);
write(bad, "legacy-notes.doc", OLE_DOC_HEADER);
