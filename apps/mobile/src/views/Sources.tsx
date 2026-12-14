/* The library passages retrieved for a reply. Shown apart from the AI's words: these are verbatim
   quotations from the user's documents, each with its citation. Folded until opened. */
import type { Chunk, RetrievalResultRef } from "@fortress/core";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useApp } from "../context.ts";
import { Muted, Passage } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

export interface SourceList {
  refs: RetrievalResultRef[];
  included: number | null; // how many fitted the model's context, when known
  semanticNote: string | null;
}

export function Sources({ list }: { list: SourceList }) {
  const { runtime } = useApp();
  const [open, setOpen] = useState(false);
  const [chunks, setChunks] = useState<Map<string, Chunk> | null>(null);

  useEffect(() => {
    if (!open || chunks) return;
    void runtime.store.getChunks(list.refs.map((r) => r.chunk_id)).then((cs) => setChunks(new Map(cs.map((c) => [c.id, c]))));
  }, [open, list, runtime, chunks]);

  if (list.refs.length === 0) {
    return <View style={s.box} accessibilityLabel="Sources"><Muted small>{`No library passages matched this message.${list.semanticNote ? ` ${list.semanticNote}` : ""}`}</Muted></View>;
  }
  const n = list.refs.length;
  const title = `Sources from your library · ${n} passage${n === 1 ? "" : "s"}${list.included !== null && list.included < n ? ` · ${list.included} fitted the model's context` : ""}`;
  return (
    <View style={s.box} accessibilityLabel="Sources">
      <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }} onPress={() => setOpen((o) => !o)}>
        <Text style={s.summary}>{`${open ? "▾" : "▸"} ${title}`}</Text>
      </Pressable>
      {open && (
        <>
          <Muted small>{`Quoted from your documents. The reply above is the AI's own words; check it against these.${list.semanticNote ? ` ${list.semanticNote}` : ""}`}</Muted>
          {list.refs.map((r, i) => {
            const c = chunks?.get(r.chunk_id);
            return (
              <View key={r.chunk_id} style={[s.item, list.included !== null && i >= list.included && s.dropped]}>
                <Text style={s.cite}>{`[${r.rank}] ${r.citation}`}</Text>
                {c ? <Passage>{c.text}</Passage> : <Muted small>{chunks ? "This passage has since been removed from the library." : "Loading…"}</Muted>}
              </View>
            );
          })}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box: { alignSelf: "stretch", gap: 6, borderWidth: 1, borderColor: color.line, borderRadius: 8, padding: 8, backgroundColor: "rgba(246,251,255,0.92)" },
  summary: { ...font.small, color: "#0d4f8f", fontWeight: "600" },
  item: { gap: 4 },
  dropped: { opacity: 0.55 },
  cite: { ...font.small, color: color.ice, fontWeight: "600" },
});
