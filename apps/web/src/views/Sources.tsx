/* The library passages retrieved for a reply. Shown apart from the AI's words: these are
   verbatim quotations from the user's documents, each with its citation. */

import type { Chunk, RetrievalResultRef } from "@fortress/core";
import { useEffect, useState } from "react";
import { useApp } from "../context.ts";

export interface SourceList {
  refs: RetrievalResultRef[];
  included: number | null; // how many fitted the model's context, when known
  semanticNote: string | null;
}

export function Sources({ list }: { list: SourceList }) {
  const { runtime } = useApp();
  const [open, setOpen] = useState(false);
  const [chunks, setChunks] = useState<Map<string, Chunk>>(new Map());

  useEffect(() => {
    if (!open || chunks.size) return;
    void runtime.store.getChunks(list.refs.map((r) => r.chunk_id)).then((cs) => setChunks(new Map(cs.map((c) => [c.id, c]))));
  }, [open, list, runtime, chunks.size]);

  if (list.refs.length === 0) {
    return <div className="sources empty-sources" aria-label="Sources">No library passages matched this message.{list.semanticNote && ` ${list.semanticNote}`}</div>;
  }
  const n = list.refs.length;
  return (
    <details className="sources" aria-label="Sources" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>
        Sources from your library · {n} passage{n === 1 ? "" : "s"}
        {list.included !== null && list.included < n && <> · {list.included} fitted the model's context</>}
      </summary>
      <p className="hint">Quoted from your documents. The reply above is the AI's own words; check it against these.{list.semanticNote && ` ${list.semanticNote}`}</p>
      <ol>
        {list.refs.map((r, i) => (
          <li key={r.chunk_id} className={list.included !== null && i >= list.included ? "dropped" : ""}>
            <div className="hit-head"><span className="rank">[{r.rank}]</span> <span className="cite">{r.citation}</span></div>
            {chunks.get(r.chunk_id)
              ? <blockquote className="passage">{chunks.get(r.chunk_id)!.text}</blockquote>
              : open && <p className="hint">{chunks.size ? "This passage has since been removed from the library." : "Loading…"}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}
