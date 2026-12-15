import { APP_VERSION, NETWORK_SETTINGS, PROGRESSION_SETTING, type Settings } from "@fortress/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Ctx } from "./context.ts";
import { Crystal } from "./Crystal.tsx";
import type { Runtime } from "./runtime.ts";
import { CommandView } from "./views/Command.tsx";
import { DashboardView } from "./views/Dashboard.tsx";
import { LibraryView } from "./views/Library.tsx";
import { MemoryView } from "./views/Memory.tsx";
import { PersonalityView } from "./views/Personality.tsx";
import { ProgressView } from "./views/Progress.tsx";
import { SettingsView } from "./views/Settings.tsx";

const ROUTES = {
  command: { title: "Command", sub: "Talk with the Fortress", glyph: "◇" },
  library: { title: "Library", sub: "Your reference documents, searched on this device", glyph: "▤" },
  memory: { title: "Memory", sub: "What the Fortress remembers about you, kept apart from the library", glyph: "◉" },
  personality: { title: "Personality", sub: "Identity, principles and agents, independent of any model", glyph: "✦" },
  progress: { title: "Progress", sub: "Tracks, skills and quests you choose; nothing counts until you confirm it", glyph: "▲" },
  dashboard: { title: "Dashboard", sub: "How the Fortress is doing: models, network, storage and backup", glyph: "◎" },
  settings: { title: "Settings", sub: "Providers, network, your data and the audit log", glyph: "⚙" },
} as const;
type Route = keyof typeof ROUTES;

const routeFromHash = (): Route => {
  const r = location.hash.replace(/^#\/?/, "").split("/")[0]!;
  return r in ROUTES ? (r as Route) : "command";
};

function View({ route }: { route: Route }) {
  switch (route) {
    case "command": return <section className="view flush"><CommandView /></section>;
    case "library": return <section className="view"><LibraryView /></section>;
    case "memory": return <section className="view"><MemoryView /></section>;
    case "personality": return <section className="view"><PersonalityView /></section>;
    case "progress": return <section className="view"><ProgressView /></section>;
    case "dashboard": return <section className="view"><DashboardView /></section>;
    default: return <section className="view"><SettingsView /></section>;
  }
}

export function App({ runtime }: { runtime: Runtime }) {
  const [route, setRoute] = useState<Route>(routeFromHash);
  const [version, setVersion] = useState(0);
  const [settings, setSettings] = useState<Settings | null>(null);
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  const ctx = useMemo(() => ({ runtime, version, changed }), [runtime, version, changed]);

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    void runtime.settings().then(setSettings);
  }, [runtime, version]);

  useEffect(() => {
    document.body.classList.toggle("reduce-motion", settings?.reduce_motion === true);
  }, [settings]);

  const progressOn = settings?.[PROGRESSION_SETTING] === true;
  const lan = settings?.[NETWORK_SETTINGS.localNetwork] === true;
  const web = settings?.[NETWORK_SETTINGS.internet] === true;
  const network = lan && web ? "Local + internet" : lan ? "Local network" : web ? "Internet" : "Offline";
  const page = ROUTES[route];

  return (
    <Ctx.Provider value={ctx}>
      <div className="app">
        <aside className="sidebar" aria-label="Main navigation">
          <div className="brand">
            <Crystal className="crystal" />
            <div className="brand-text"><span className="brand-the">The</span><span className="brand-name">Fortress</span></div>
          </div>
          <nav className="nav">
            {(Object.keys(ROUTES) as Route[]).filter((r) => r !== "progress" || progressOn || route === "progress").map((r) => (
              <a key={r} href={`#/${r}`} className={r === route ? "active" : ""} aria-current={r === route ? "page" : undefined}>
                <span className="glyph" aria-hidden="true">{ROUTES[r].glyph}</span><span>{ROUTES[r].title}</span>
              </a>
            ))}
          </nav>
          <div className="status" aria-label="Status">
            <div className="status-row">
              <span className={`dot ${runtime.storage.persistent ? "ok" : "warn"}`} />
              <span>Storage</span>
              <span className="status-val">{runtime.storage.persistent ? "Saved locally" : "Memory only"}</span>
            </div>
            <div className="status-row">
              <span className={`dot ${lan || web ? "warn" : "ok"}`} />
              <span>Network</span>
              <span className="status-val">{network}</span>
            </div>
            <div className="version">v{APP_VERSION} · prototype</div>
          </div>
        </aside>
        <main className="main">
          <header className="topbar">
            <div><h1>{page.title}</h1><p className="sub">{page.sub}</p></div>
          </header>
          {runtime.storage.note && <div className="notice storage-note" role="status">{runtime.storage.note}</div>}
          <View route={route} />
        </main>
      </div>
    </Ctx.Provider>
  );
}
