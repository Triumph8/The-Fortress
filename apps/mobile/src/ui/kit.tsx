/* Building blocks in the ice-crystal style: the sky with its spires, faceted panels, buttons,
   switches, tags and fields. Facets are drawn with SVG, since React Native has no clip-path. */
import { type ReactNode, useState } from "react";
import { type LayoutChangeEvent, Pressable, type StyleProp, StyleSheet, Switch, Text, TextInput, type TextInputProps, View, type ViewStyle } from "react-native";
import Svg, { Defs, LinearGradient, Polygon, Rect, Stop, SvgXml } from "react-native-svg";
import { SPIRES_SVG } from "../art/spires.ts";
import { color, cut, font } from "./theme.ts";

/* The background of every screen: bright sky over the glacier, crystal spires rising at the bottom. */
export function Sky({ children }: { children: ReactNode }) {
  return (
    <View style={styles.fill}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 10 10">
          <Defs>
            <LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color.bg1} /><Stop offset="0.55" stopColor="#e2f0fb" /><Stop offset="1" stopColor={color.bg0} />
            </LinearGradient>
          </Defs>
          <Rect width="10" height="10" fill="url(#sky)" />
        </Svg>
        <View style={styles.spires}>
          <SvgXml xml={SPIRES_SVG} width="100%" height="100%" />
        </View>
      </View>
      {children}
    </View>
  );
}

/* A frosted panel with two cut corners (top-left, bottom-right) and a lit top edge. */
export function Panel({ children, style, label }: { children: ReactNode; style?: StyleProp<ViewStyle>; label?: string }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const onLayout = (e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
  return (
    <View style={[styles.panel, style]} onLayout={onLayout} accessibilityLabel={label}>
      {size && (
        <Svg style={StyleSheet.absoluteFill} width={size.w} height={size.h} pointerEvents="none">
          <Defs>
            <LinearGradient id="panel" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#ffffff" stopOpacity={0.96} /><Stop offset="1" stopColor="#ffffff" stopOpacity={0.84} />
            </LinearGradient>
            <LinearGradient id="edge" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor="#5ab9ff" stopOpacity={0.75} /><Stop offset="1" stopColor="#5ab9ff" stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Polygon
            points={`${cut},0.5 ${size.w - 0.5},0.5 ${size.w - 0.5},${size.h - cut} ${size.w - cut},${size.h - 0.5} 0.5,${size.h - 0.5} 0.5,${cut}`}
            fill="url(#panel)" stroke={color.line} strokeWidth={1}
          />
          <Rect x={cut} y={0} width={Math.max(0, size.w * 0.7 - cut)} height={2} fill="url(#edge)" />
        </Svg>
      )}
      {children}
    </View>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <Text style={styles.sectionLabel} accessibilityRole="header">{children}</Text>;
}

export function Muted({ children, small }: { children: ReactNode; small?: boolean }) {
  return <Text style={[styles.muted, small && font.small]}>{children}</Text>;
}

type Tone = "primary" | "plain" | "ghost" | "danger";
export function Button({ title, onPress, tone = "plain", disabled, small, label }: {
  title: string; onPress: () => void; tone?: Tone; disabled?: boolean; small?: boolean; label?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label ?? title} accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.btn, small && styles.btnSmall, tone === "primary" && styles.btnPrimary, tone === "ghost" && styles.btnGhost,
        tone === "danger" && styles.btnDanger, pressed && styles.btnPressed, disabled && styles.btnDisabled]}
    >
      <Text style={[styles.btnText, small && styles.btnTextSmall, tone === "primary" && styles.btnTextPrimary, tone === "danger" && styles.btnTextDanger,
        tone === "ghost" && styles.btnTextGhost]}>{title}</Text>
    </Pressable>
  );
}

export function SwitchRow({ title, hint, value, onChange }: { title: string; hint: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.switchRow}>
      <View style={styles.flex}>
        <Text style={styles.strong}>{title}</Text>
        <Text style={[styles.muted, font.small]}>{hint}</Text>
      </View>
      <Switch accessibilityLabel={title} value={value} onValueChange={onChange} trackColor={{ true: color.cyan, false: "#c9d9e8" }} />
    </View>
  );
}

export function Tag({ children, tone }: { children: ReactNode; tone?: "ok" | "amber" | "cyan" }) {
  const c = tone === "ok" ? color.ok : tone === "amber" ? color.amber : tone === "cyan" ? color.cyan : color.muted;
  return <Text style={[styles.tag, { color: c, borderColor: c }]}>{children}</Text>;
}

export function Field({ label, hint, ...input }: { label: string; hint?: string } & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {hint ? <Text style={[styles.muted, font.small]}>{hint}</Text> : null}
      <TextInput accessibilityLabel={label} placeholderTextColor={color.muted} style={styles.input} autoCapitalize="none" autoCorrect={false} {...input} />
    </View>
  );
}

export function Notice({ children, tone = "amber" }: { children: ReactNode; tone?: "amber" | "danger" }) {
  return (
    <View style={[styles.notice, tone === "danger" && styles.noticeDanger]} accessibilityRole="alert">
      <Text style={[styles.noticeText, tone === "danger" && { color: color.danger }]}>{children}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1 },
  spires: { position: "absolute", left: 0, right: 0, bottom: 0, height: "46%", opacity: 0.9 },
  panel: { padding: 16, marginBottom: 14 },
  sectionLabel: { ...font.label, color: color.cyan, marginBottom: 8 },
  muted: { ...font.body, color: color.muted },
  strong: { ...font.body, color: color.ice, fontWeight: "600" },
  btn: { borderWidth: 1, borderColor: color.lineHi, borderRadius: 6, paddingVertical: 9, paddingHorizontal: 14, backgroundColor: "rgba(255,255,255,0.7)", alignItems: "center" },
  btnSmall: { paddingVertical: 6, paddingHorizontal: 10 },
  btnPrimary: { backgroundColor: color.primaryBottom, borderColor: color.primaryEdge },
  btnGhost: { borderColor: "transparent", backgroundColor: "transparent" },
  btnDanger: { borderColor: color.danger },
  btnPressed: { opacity: 0.75 },
  btnDisabled: { opacity: 0.45 },
  btnText: { ...font.label, color: color.ice },
  btnTextSmall: { fontSize: 10.5 },
  btnTextPrimary: { color: "#ffffff" },
  btnTextDanger: { color: color.danger },
  btnTextGhost: { color: color.muted },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
  tag: { ...font.label, fontSize: 10, borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
  field: { marginBottom: 10, gap: 4 },
  fieldLabel: { ...font.small, color: color.ice, fontWeight: "600" },
  input: { ...font.body, color: color.ice, backgroundColor: color.field, borderWidth: 1, borderColor: color.lineHi, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 9 },
  notice: { borderWidth: 1, borderColor: "rgba(200,130,20,0.5)", backgroundColor: "rgba(255,244,225,0.92)", borderRadius: 6, padding: 10, marginBottom: 10 },
  noticeDanger: { borderColor: color.danger, backgroundColor: "rgba(255,236,240,0.95)" },
  noticeText: { ...font.small, color: color.amber },
});
