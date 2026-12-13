/* Router and status bar. */
"use strict";

const App = {
  current: null,
  renderToken: 0,

  async show(name) {
    const view = VIEWS[name] || VIEWS.command;
    name = VIEWS[name] ? name : "command";
    this.current = name;
    const token = ++this.renderToken;

    document.querySelectorAll(".nav a").forEach(a => a.classList.toggle("active", a.dataset.view === name));
    document.getElementById("view-title").textContent = view.title;
    document.getElementById("view-sub").textContent = view.sub || "";
    document.title = `${view.title} · The Fortress`;
    const actions = document.getElementById("view-actions");
    actions.replaceChildren();
    const root = document.getElementById("view");
    root.className = "view" + (view.flush ? " flush" : "");
    // restart the entrance animation
    void root.offsetWidth;

    try {
      await view.render(root, actions);
    } catch (err) {
      if (token !== this.renderToken) return;
      root.replaceChildren(h("div", { class: "empty" },
        h("div", { class: "big" }, "Signal lost"), `Could not load this section: ${err.message}`));
    }
  },

  async refreshStatus() {
    const set = (id, cls, text) => {
      document.getElementById("dot-" + id).className = "dot " + cls;
      document.getElementById("val-" + id).textContent = text;
    };
    try {
      const hth = await api.get("/health");
      state.health = hth;
      set("core", hth.status === "ok" ? "ok" : "warn", hth.status === "ok" ? "online" : hth.status);
      set("ai", hth.ai_provider.configured ? "ok" : "warn", hth.ai_provider.configured ? hth.ai_provider.name : "not connected");
      document.getElementById("version").textContent = `v${hth.version}`;
    } catch {
      set("core", "bad", "offline");
      set("ai", "", "—");
    }
  },

  async start() {
    try {
      window.fortressSettings = await api.get("/settings");
      document.body.classList.toggle("reduce-motion", !!window.fortressSettings.reduce_motion);
    } catch { window.fortressSettings = {}; }
    const route = () => this.show((location.hash.replace(/^#\/?/, "") || "command").split("/")[0]);
    window.addEventListener("hashchange", route);
    route();
    this.refreshStatus();
    setInterval(() => { if (!document.hidden) this.refreshStatus(); }, 20000);
  },
};

App.start();
