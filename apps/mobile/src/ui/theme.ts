/* The ice-crystal look, ported from the design tokens at the top of apps/web/src/styles.css.
   Text colours keep at least 4.5:1 contrast on the panel white, as on the web. */

export const color = {
  bg0: "#cde5f7", // glacier floor
  bg1: "#f1f8fe", // bright sky
  panel: "rgba(255,255,255,0.86)",
  panelHi: "rgba(255,255,255,0.96)",
  well: "rgba(236,246,254,0.92)",
  field: "#ffffff",
  line: "rgba(40,110,180,0.2)",
  lineHi: "rgba(40,110,180,0.42)",
  ice: "#07284a", // strongest text and headings
  text: "#1b3a5c",
  muted: "#3f5874",
  cyan: "#1268b8", // crystal blue
  cyanSoft: "rgba(40,140,225,0.11)",
  amber: "#8a4f00",
  danger: "#b0213a",
  ok: "#11704b",
  primaryTop: "#1f74c2",
  primaryBottom: "#0f548f",
  primaryEdge: "#0c4a80",
} as const;

export const cut = 14; // crystalline corner cut

export const font = {
  /* The web uses Bahnschrift/Segoe; iOS has no such fonts, so the system font with wide tracking. */
  label: { fontSize: 11.5, letterSpacing: 1.6, textTransform: "uppercase" as const, fontWeight: "600" as const },
  body: { fontSize: 15, lineHeight: 22 },
  small: { fontSize: 13, lineHeight: 18 },
};
