/* The six sections of the interface. Each view: { title, sub, flush?, render(root, actions) }. */
"use strict";

const state = { conversationId: null, health: null, highlightId: null };

const btn = (label, onclick, cls = "") => h("button", { class: `btn ${cls}`, type: "button", onclick }, label);
const tagFor = (text, cls = "") => h("span", { class: `tag ${cls}` }, text);
const optionList = (rows, labelKey = "name", none = null) =>
  (none ? [{ value: "", label: none }] : []).concat(rows.map(r => ({ value: r.id, label: r[labelKey] })));

/* ============================================================== COMMAND */
const CommandView = {
  title: "Command",
  sub: "Converse with The Fortress",
  flush: true,
  query: "",
  active: null,   // the reply being streamed: { conversationId, controller, text, model, node, paint }

  async render(root) {
    const [conversations, agents, health] = await Promise.all([
      api.get("/conversations"), api.get("/agents"), api.get("/health"),
    ]);
    state.health = health;
    this.root = root;
    const enabledAgents = agents.filter(a => a.enabled);
    if (state.conversationId && !conversations.some(c => c.id === state.conversationId)) state.conversationId = null;

    const list = h("div", { class: "threads-list" });
    const search = h("input", { type: "search", class: "thread-search", placeholder: "Search conversations…",
                                "aria-label": "Search conversations", value: this.query });
    const messages = h("div", { class: "messages" });
    const noticeBox = h("div");
    const headTitle = h("div", { class: "title" });
    const agentSelect = h("select", { title: "Agent for this conversation", "aria-label": "Agent" },
      h("option", { value: "" }, "No agent"),
      enabledAgents.map(a => h("option", { value: String(a.id) }, a.name)));
    const deleteBtn = btn("Delete", () => this.remove(), "small ghost danger");
    const renameBtn = btn("Rename", () => this.rename(), "small ghost");
    const exportBtn = btn("Export", () => download(`/conversations/${state.conversationId}/export?format=md`), "small ghost");
    exportBtn.title = "Download this conversation as Markdown";
    const input = h("textarea", { placeholder: "Speak to the Fortress…  (Enter to send, Shift+Enter for a new line)", rows: 2, "aria-label": "Message" });
    const send = btn("Send", () => (this.isStreamingHere() ? this.stop() : this.send()), "primary");
    this.el = { list, search, messages, noticeBox, headTitle, agentSelect, input, send, deleteBtn, renameBtn, exportBtn };

    let searchTimer;
    search.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { this.query = search.value.trim(); this.refreshList(); }, 250);
    });
    search.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { search.value = ""; this.query = ""; this.refreshList(); }
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!this.active) this.send(); }
    });
    input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 200) + "px"; });
    agentSelect.addEventListener("change", () => {
      if (!state.conversationId) return;
      attempt(() => api.patch(`/conversations/${state.conversationId}`, { agent_id: agentSelect.value ? Number(agentSelect.value) : null }),
              "Agent assigned");
    });

    root.replaceChildren(h("div", { class: "command" },
      h("div", { class: "threads" },
        h("div", { class: "threads-head" },
          btn("+ New conversation", () => { state.conversationId = null; this.render(root); }, "primary"),
          search),
        list),
      h("div", { class: "chat" },
        h("div", { class: "chat-head" }, headTitle, agentSelect, exportBtn, renameBtn, deleteBtn),
        noticeBox, messages,
        h("div", { class: "composer" }, input, send))));

    this.renderList(conversations);
    if (this.query) await this.refreshList();

    if (!health.ai_provider.configured) {
      this.notice("No AI provider connected. Conversations are still saved — connect LM Studio in Settings when ready.");
    }

    const current = conversations.find(c => c.id === state.conversationId);
    if (current) {
      headTitle.textContent = current.title;
      agentSelect.value = current.agent_id ? String(current.agent_id) : "";
      const msgs = await api.get(`/conversations/${current.id}/messages`);
      msgs.forEach(m => this.addMessage(m));
      if (!msgs.length) this.welcome();
      if (this.isStreamingHere() && this.active.paint) {
        // A reply is still arriving for this conversation: show it live again.
        this.active.node = this.addMessage({ role: "assistant", content: "" }, "streaming");
        this.active.paint();
      }
      this.highlight();
    } else {
      headTitle.textContent = "New conversation";
      agentSelect.value = enabledAgents[0] ? String(enabledAgents[0].id) : "";
      deleteBtn.disabled = renameBtn.disabled = exportBtn.disabled = true;
      this.welcome();
    }
    this.syncSendButton();
    input.focus();
  },

  isStreamingHere() {
    return !!this.active && this.active.conversationId === state.conversationId;
  },

  syncSendButton() {
    const { send } = this.el;
    const here = this.isStreamingHere();
    send.textContent = here ? "Stop" : "Send";
    send.classList.toggle("danger", here);
    send.disabled = !here && !!this.active;   // one reply at a time
    send.title = here ? "Stop the reply (what has arrived is kept)" : this.active ? "Waiting for another reply to finish" : "";
  },

  threadButton(c) {
    return h("button", {
      class: "thread" + (c.id === state.conversationId ? " active" : ""), type: "button",
      onclick: () => { state.conversationId = c.id; this.render(this.root); },
    }, h("span", { class: "t" }, c.title), h("span", { class: "d" }, fmtDate(c.updated_at)));
  },

  renderList(conversations) {
    this.el.list.replaceChildren(...conversations.map(c => this.threadButton(c)));
    if (!conversations.length) this.el.list.append(h("div", { class: "empty" }, "No conversations yet."));
  },

  async refreshList() {
    if (this.query.length < 2) return this.renderList(await api.get("/conversations"));
    const { results } = await api.get(`/search?q=${encodeURIComponent(this.query)}`);
    this.el.list.replaceChildren(...results.map(r => h("button", {
      class: "thread result" + (r.conversation_id === state.conversationId ? " active" : ""), type: "button",
      onclick: () => {
        state.conversationId = r.conversation_id;
        state.highlightId = r.matches.length ? r.matches[0].message_id : null;
        this.render(this.root);
      },
    },
      h("span", { class: "t" }, r.title),
      h("span", { class: "d" }, r.match_count ? `${r.match_count} match${r.match_count > 1 ? "es" : ""}` : "title"),
      r.matches.map(m => h("span", { class: "snip" }, (m.role === "user" ? "You: " : "") + m.snippet)))));
    if (!results.length) this.el.list.append(h("div", { class: "empty" }, `Nothing found for “${this.query}”.`));
  },

  highlight() {
    if (!state.highlightId) return;
    const node = this.el.messages.querySelector(`[data-id="${state.highlightId}"]`);
    state.highlightId = null;
    if (!node) return;
    node.scrollIntoView({ block: "center" });
    node.classList.add("flash");
    setTimeout(() => node.classList.remove("flash"), 2400);
  },

  welcome() {
    const name = (window.fortressSettings || {}).user_display_name;
    this.el.messages.append(h("div", { class: "welcome" }, CRYSTAL_SVG(),
      h("h2", {}, name ? `Welcome, ${name}` : "The Fortress awaits"),
      h("p", {}, "Your conversations, memories and knowledge stay on this machine.")));
  },

  notice(text) {
    this.el.noticeBox.replaceChildren(text ? h("div", { class: "notice" }, text) : "");
  },

  setBody(node, role, content) {
    const body = node.querySelector(".body");
    if (role === "assistant") body.replaceChildren(...Markdown.render(content));
    else body.textContent = content;
  },

  addMessage(m, extraClass = "") {
    const welcome = this.el.messages.querySelector(".welcome");
    if (welcome) welcome.remove();
    const who = m.role === "user" ? ((window.fortressSettings || {}).user_display_name || "You") : "Fortress";
    const node = h("div", { class: `msg ${m.role} ${extraClass}`, "data-id": m.id },
      h("div", { class: "who" }, who),
      h("div", { class: "body" + (m.role === "assistant" ? " md" : "") }),
      h("div", { class: "model" }, m.model ? `${m.provider} · ${m.model}` : ""));
    this.setBody(node, m.role, m.content);
    this.el.messages.append(node);
    this.el.messages.scrollTop = this.el.messages.scrollHeight;
    return node;
  },

  async send() {
    const { input, agentSelect } = this.el;
    const content = input.value.trim();
    if (!content || this.active) return;

    const active = { conversationId: null, controller: new AbortController(), text: "", model: "", node: null, queued: false, paint: null };
    this.active = active;
    this.syncSendButton();
    try {
      if (!state.conversationId) {
        const conv = await api.post("/conversations", { agent_id: agentSelect.value ? Number(agentSelect.value) : null });
        state.conversationId = conv.id;
      }
      active.conversationId = state.conversationId;
      this.syncSendButton();
      input.value = "";
      input.style.height = "auto";
      this.notice(null);
      this.addMessage({ role: "user", content });
      const live = state.health && state.health.ai_provider.configured;
      active.node = live ? this.addMessage({ role: "assistant", content: "" }, "streaming") : null;

      // The view may be re-rendered mid-reply, so always look up the current elements.
      active.paint = () => {
        active.queued = false;
        if (!active.node || !active.node.isConnected) return;
        const box = this.el.messages;
        const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
        this.setBody(active.node, "assistant", active.text);
        active.node.querySelector(".model").textContent = [active.model, active.stopped && "stopped"].filter(Boolean).join(" · ");
        if (atBottom) box.scrollTop = box.scrollHeight;
      };
      const schedule = () => { if (!active.queued) { active.queued = true; requestAnimationFrame(active.paint); } };

      let finalMessage = null;
      await api.stream(`/conversations/${active.conversationId}/messages/stream`, { content }, {
        user: (m) => {
          const userNode = [...this.el.messages.querySelectorAll(".msg.user:not([data-id])")].pop();
          if (userNode) userNode.dataset.id = m.id;
        },
        meta: (d) => { active.model = `${d.provider} · ${d.model}`; schedule(); },
        delta: (d) => { active.text += d.text; schedule(); },
        notice: (d) => { if (active.conversationId === state.conversationId) this.notice(d.message); },
        done: (d) => { finalMessage = d.assistant_message; },
      }, active.controller.signal);

      if (active.node && active.node.isConnected) {
        if (finalMessage) {
          active.text = finalMessage.content;
          active.paint();
          active.node.dataset.id = finalMessage.id;
          active.node.classList.remove("streaming");
        } else {
          active.node.remove();
        }
      }
    } catch (err) {
      if (err.name === "AbortError") {
        if (active.node && active.node.isConnected) {
          active.node.classList.remove("streaming");
          active.stopped = true;
          if (active.text.trim()) active.paint();
          else active.node.remove();
        }
      } else {
        toast(err.message, true);
        if (active.node && active.node.isConnected) active.node.remove();
      }
    } finally {
      this.active = null;
      if (this.el.input.isConnected) {
        this.syncSendButton();
        this.el.deleteBtn.disabled = this.el.renameBtn.disabled = this.el.exportBtn.disabled = !state.conversationId;
        // titles and ordering may have changed
        const conversations = await api.get("/conversations").catch(() => null);
        const current = conversations && conversations.find(c => c.id === state.conversationId);
        if (current) this.el.headTitle.textContent = current.title;
        if (conversations && this.query.length < 2) this.renderList(conversations);
        this.el.input.focus();
      }
    }
  },

  stop() {
    if (this.active) this.active.controller.abort();
  },

  rename() {
    const id = state.conversationId;
    openForm({
      title: "Rename conversation",
      fields: [{ name: "title", label: "Title", required: true }],
      values: { title: this.el.headTitle.textContent },
      onSubmit: async (d) => { await api.patch(`/conversations/${id}`, d); this.render(this.root); },
    });
  },

  async remove() {
    if (!state.conversationId || !confirmAction("Delete this conversation and all its messages? This cannot be undone.")) return;
    if (this.isStreamingHere()) this.stop();
    await attempt(() => api.del(`/conversations/${state.conversationId}`), "Conversation deleted");
    state.conversationId = null;
    this.render(this.root);
  },
};

/* ============================================================= PROJECTS */
const PROJECT_STATUSES = ["active", "paused", "completed", "archived"];
const ProjectsView = {
  title: "Projects",
  sub: "Endeavours under way",
  filter: "",

  async render(root, actions) {
    actions.append(btn("+ New project", () => this.edit(root), "primary"));
    const projects = await api.get("/projects" + (this.filter ? `?status=${this.filter}` : ""));
    const filter = h("select", { "aria-label": "Filter by status", style: "max-width:200px" },
      h("option", { value: "" }, "All statuses"), PROJECT_STATUSES.map(s => h("option", { value: s }, s)));
    filter.value = this.filter;
    filter.onchange = () => { this.filter = filter.value; App.show("projects"); };

    const grid = h("div", { class: "grid" }, projects.map(p => h("div", { class: "panel card" },
      h("h3", {}, p.name),
      h("div", { class: "meta" },
        tagFor(p.status, p.status === "active" ? "cyan" : p.status === "completed" ? "ok" : ""),
        h("span", {}, `${p.conversation_count} conversations`),
        h("span", {}, `${p.document_count} documents`)),
      p.description ? h("p", {}, p.description) : null,
      h("div", { class: "row-actions" },
        btn("Edit", () => this.edit(root, p), "small"),
        btn("Delete", async () => {
          if (!confirmAction(`Delete project "${p.name}"? Linked conversations and documents are kept.`)) return;
          await attempt(() => api.del(`/projects/${p.id}`), "Project deleted");
          App.show("projects");
        }, "small ghost danger")))));

    root.replaceChildren(h("div", { class: "toolbar" }, filter),
      projects.length ? grid : h("div", { class: "empty" }, h("div", { class: "big" }, "No projects"), "Create one to organise conversations and knowledge."));
  },

  edit(root, p = null) {
    openForm({
      title: p ? "Edit project" : "New project",
      fields: [
        { name: "name", label: "Name", required: true },
        { name: "description", label: "Description", type: "textarea" },
        { name: "status", label: "Status", type: "select", options: PROJECT_STATUSES.map(s => ({ value: s, label: s })), default: "active" },
      ],
      values: p || {},
      onSubmit: async (d) => {
        await (p ? api.patch(`/projects/${p.id}`, d) : api.post("/projects", d));
        toast(p ? "Project updated" : "Project created");
        App.show("projects");
      },
    });
  },
};

/* ============================================================ KNOWLEDGE */
const KnowledgeView = {
  title: "Knowledge",
  sub: "The library of the Fortress",
  query: "",

  async render(root, actions) {
    actions.append(btn("+ New document", () => this.edit(), "primary"));
    const [docs, projects] = await Promise.all([
      api.get("/knowledge" + (this.query ? `?q=${encodeURIComponent(this.query)}` : "")),
      api.get("/projects"),
    ]);
    this.projects = projects;
    const projectName = Object.fromEntries(projects.map(p => [p.id, p.name]));

    const search = h("input", { type: "search", placeholder: "Search titles, content and tags…", value: this.query, "aria-label": "Search knowledge" });
    let t;
    search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { this.query = search.value; this.render(root, h("div")); }, 250); });

    const grid = h("div", { class: "grid" }, docs.map(d => h("div", { class: "panel card" },
      h("h3", {}, d.title),
      h("div", { class: "meta" },
        tagFor(d.doc_type, "cyan"),
        d.project_id ? h("span", {}, "◇ " + (projectName[d.project_id] || "project")) : null,
        h("span", {}, fmtDate(d.updated_at))),
      d.content ? h("p", {}, d.content.length > 220 ? d.content.slice(0, 220) + "…" : d.content) : null,
      d.tags ? h("div", { class: "meta" }, d.tags.split(",").map(s => s.trim()).filter(Boolean).map(s => tagFor(s))) : null,
      h("div", { class: "row-actions" },
        btn("Open", () => this.edit(d), "small"),
        btn("Delete", async () => {
          if (!confirmAction(`Delete "${d.title}" from the library? This cannot be undone.`)) return;
          await attempt(() => api.del(`/knowledge/${d.id}`), "Document deleted");
          App.show("knowledge");
        }, "small ghost danger")))));

    const body = docs.length ? grid : h("div", { class: "empty" },
      h("div", { class: "big" }, this.query ? "Nothing found" : "The library is empty"),
      this.query ? "Try a different search." : "Add notes, references and documents for the Fortress to draw on.");
    const toolbar = h("div", { class: "toolbar" }, search);
    root.replaceChildren(toolbar, body);
    if (this.query) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
  },

  edit(d = null) {
    openForm({
      title: d ? "Document" : "New document",
      fields: [
        { name: "title", label: "Title", required: true },
        { name: "content", label: "Content", type: "textarea", rows: 12 },
        { name: "doc_type", label: "Type", type: "select", default: "note",
          options: ["note", "reference", "article", "procedure", "journal", "other"].map(v => ({ value: v, label: v })) },
        { name: "tags", label: "Tags", hint: "Comma-separated" },
        { name: "source", label: "Source", hint: "Where it came from (URL, book, person…)" },
        { name: "project_id", label: "Project", type: "select", nullable: true, numeric: true, options: optionList(this.projects || [], "name", "— none —") },
      ],
      values: d || {},
      onSubmit: async (data) => {
        if (data.project_id === "") data.project_id = null;
        await (d ? api.patch(`/knowledge/${d.id}`, data) : api.post("/knowledge", data));
        toast(d ? "Document saved" : "Document added");
        App.show("knowledge");
      },
    });
  },
};

/* =============================================================== MEMORY */
const MEMORY_TABS = [
  { key: "explicit", label: "Stated facts", q: "source_type=explicit&status=active" },
  { key: "pending", label: "Inferred · awaiting review", q: "source_type=inferred&status=pending_review" },
  { key: "confirmed", label: "Inferred · confirmed", q: "source_type=inferred&status=active" },
  { key: "archived", label: "Archived", q: "status=archived" },
];

const MemoryView = {
  title: "Memory",
  sub: "What the Fortress knows about you — and how it knows it",
  tab: "explicit",

  async render(root, actions) {
    actions.append(btn("+ Add a fact", () => this.edit(), "primary"));
    const all = await api.get("/memories");
    const counts = {
      explicit: all.filter(m => m.source_type === "explicit" && m.status === "active").length,
      pending: all.filter(m => m.source_type === "inferred" && m.status === "pending_review").length,
      confirmed: all.filter(m => m.source_type === "inferred" && m.status === "active").length,
      archived: all.filter(m => m.status === "archived").length,
    };
    const tab = MEMORY_TABS.find(t => t.key === this.tab);
    const memories = await api.get("/memories?" + tab.q);

    const tabs = h("div", { class: "tabs", role: "tablist" }, MEMORY_TABS.map(t => h("button", {
      class: t.key === this.tab ? "active" : "", type: "button", role: "tab",
      onclick: () => { this.tab = t.key; App.show("memory"); },
    }, t.label, h("span", { class: "count" }, counts[t.key]))));

    const principle = h("div", { class: "panel", style: "margin-bottom:18px" },
      h("p", { style: "margin:0;color:var(--muted)" },
        "Stated facts are things you told the Fortress directly. Inferred memories are derived from conversation, always cite their source message, " +
        "and are never used until you confirm them. The Fortress does not invent memories."));

    const grid = h("div", { class: "grid" }, memories.map(m => h("div", { class: "panel card" },
      h("p", { style: "color:var(--ice)" }, m.content),
      h("div", { class: "meta" },
        tagFor(m.source_type === "explicit" ? "stated" : "inferred", m.source_type === "explicit" ? "cyan" : "amber"),
        tagFor(m.category),
        m.confidence !== null ? h("span", {}, `confidence ${Math.round(m.confidence * 100)}%`) : null,
        m.source_message_id ? h("span", {}, `from message #${m.source_message_id}`) : null,
        h("span", {}, fmtDate(m.updated_at))),
      h("div", { class: "row-actions" },
        m.status === "pending_review" ? btn("Confirm", () => this.act(m, "confirm", "Memory confirmed"), "small primary") : null,
        m.status === "pending_review" ? btn("Reject", () => this.act(m, "archive", "Memory rejected"), "small") : null,
        m.status === "archived" ? btn("Restore", () => this.act(m, "confirm", "Memory restored"), "small") : null,
        m.status === "active" ? btn("Edit", () => this.edit(m), "small") : null,
        m.status === "active" ? btn("Archive", () => this.act(m, "archive", "Memory archived"), "small ghost") : null,
        btn("Delete", async () => {
          if (!confirmAction("Permanently delete this memory? This cannot be undone.")) return;
          await attempt(() => api.del(`/memories/${m.id}`), "Memory deleted");
          App.show("memory");
        }, "small ghost danger")))));

    const emptyText = {
      explicit: "Tell the Fortress something about yourself with “Add a fact”.",
      pending: "Nothing to review. Inferred memories will appear here once memory extraction is enabled in a later phase.",
      confirmed: "No confirmed inferences yet.",
      archived: "Nothing archived.",
    }[this.tab];
    root.replaceChildren(principle, tabs, memories.length ? grid : h("div", { class: "empty" }, emptyText));
  },

  async act(m, action, msg) {
    await attempt(() => api.post(`/memories/${m.id}/${action}`), msg);
    App.show("memory");
  },

  edit(m = null) {
    openForm({
      title: m ? "Edit memory" : "Add a fact about yourself",
      fields: [
        { name: "content", label: "Fact", type: "textarea", rows: 3, required: true, placeholder: "e.g. I prefer metric units." },
        { name: "category", label: "Category", type: "select", default: "general",
          options: ["general", "preference", "person", "place", "work", "health", "goal", "other"].map(v => ({ value: v, label: v })) },
      ],
      values: m || {},
      onSubmit: async (d) => {
        await (m ? api.patch(`/memories/${m.id}`, d) : api.post("/memories", d));
        toast(m ? "Memory updated" : "Fact stored");
        if (!m) this.tab = "explicit";
        App.show("memory");
      },
    });
  },
};

/* =============================================================== AGENTS */
const AgentsView = {
  title: "Agents",
  sub: "Specialists you can assign to conversations",

  async render(root, actions) {
    actions.append(btn("+ New agent", () => this.edit(), "primary"));
    const [agents, providers] = await Promise.all([api.get("/agents"), api.get("/providers")]);
    this.providers = providers;
    const providerName = Object.fromEntries(providers.map(p => [p.id, p.name]));

    root.replaceChildren(h("div", { class: "grid" }, agents.map(a => h("div", { class: "panel card" },
      h("h3", {}, a.name),
      h("div", { class: "meta" },
        tagFor(a.enabled ? "enabled" : "disabled", a.enabled ? "ok" : ""),
        h("span", {}, a.provider_id ? "⬡ " + (providerName[a.provider_id] || "provider") : "uses active provider"),
        a.model ? h("span", {}, a.model) : null,
        h("span", {}, `temp ${a.temperature}`)),
      a.description ? h("p", {}, a.description) : null,
      h("div", { class: "row-actions" },
        btn("Edit", () => this.edit(a), "small"),
        btn(a.enabled ? "Disable" : "Enable", async () => {
          await attempt(() => api.patch(`/agents/${a.id}`, { enabled: !a.enabled }));
          App.show("agents");
        }, "small ghost"),
        btn("Delete", async () => {
          if (!confirmAction(`Delete agent "${a.name}"?`)) return;
          await attempt(() => api.del(`/agents/${a.id}`), "Agent deleted");
          App.show("agents");
        }, "small ghost danger"))))));
    if (!agents.length) root.replaceChildren(h("div", { class: "empty" }, h("div", { class: "big" }, "No agents"), "Create one to give the Fortress a specialised role."));
  },

  edit(a = null) {
    openForm({
      title: a ? "Edit agent" : "New agent",
      fields: [
        { name: "name", label: "Name", required: true },
        { name: "description", label: "Description", type: "textarea", rows: 2 },
        { name: "system_prompt", label: "Instructions", type: "textarea", rows: 6, hint: "Added to the system prompt when this agent is active." },
        { name: "provider_id", label: "Provider", type: "select", nullable: true, numeric: true,
          options: optionList(this.providers || [], "name", "Use the active provider") },
        { name: "model", label: "Model", hint: "Leave blank to use the provider's default or loaded model." },
        { name: "temperature", label: "Temperature", type: "number", step: "0.1", min: "0", max: "2", default: 0.7 },
        { name: "enabled", label: "Enabled", type: "checkbox", default: true },
      ],
      values: a || {},
      onSubmit: async (d) => {
        await (a ? api.patch(`/agents/${a.id}`, d) : api.post("/agents", d));
        toast(a ? "Agent updated" : "Agent created");
        App.show("agents");
      },
    });
  },
};

/* ============================================================= SETTINGS */
const SettingsView = {
  title: "Settings",
  sub: "Configure the Fortress",

  async render(root) {
    const [settings, providers, kinds, personalities, health] = await Promise.all([
      api.get("/settings"), api.get("/providers"), api.get("/providers/kinds"),
      api.get("/settings/personalities"), api.get("/health"),
    ]);
    this.kinds = kinds;
    window.fortressSettings = settings;

    // ---- general
    const name = h("input", { value: settings.user_display_name || "", placeholder: "How should the Fortress address you?" });
    const persona = h("select", {}, personalities.map(p => h("option", { value: p.name }, p.display_name)));
    persona.value = settings.personality;
    const limit = h("input", { type: "number", min: "1", max: "200", value: settings.context_message_limit });
    const motion = h("input", { type: "checkbox" });
    motion.checked = !!settings.reduce_motion;

    const saveGeneral = async () => {
      await attempt(async () => {
        await api.put("/settings/user_display_name", { value: name.value.trim() });
        await api.put("/settings/personality", { value: persona.value });
        await api.put("/settings/context_message_limit", { value: Number(limit.value) });
        const s = await api.put("/settings/reduce_motion", { value: motion.checked });
        window.fortressSettings = s;
        document.body.classList.toggle("reduce-motion", s.reduce_motion);
      }, "Settings saved");
    };

    const general = h("div", { class: "panel" },
      h("h2", { class: "section-label" }, "General"),
      h("label", { class: "field" }, "Your name", name),
      h("label", { class: "field" }, "Personality", persona),
      h("label", { class: "field" }, "Conversation context", limit,
        h("span", { class: "hint" }, "How many recent messages are sent to the model. Lower is faster on modest hardware.")),
      h("label", { class: "check" }, motion, "Reduce motion (disable interface animations)"),
      btn("Save settings", saveGeneral, "primary"));

    // ---- providers
    const kindLabel = Object.fromEntries(kinds.map(k => [k.kind, k.label]));
    const rows = providers.map(p => {
      const active = settings.active_provider_id === p.id;
      const result = h("div", { class: "meta", style: "margin-top:4px" });
      return h("div", { class: "panel card", style: "margin-bottom:12px" },
        h("h3", {}, p.name),
        h("div", { class: "meta" },
          tagFor(kindLabel[p.kind] || p.kind, "cyan"),
          active ? tagFor("active", "ok") : null,
          tagFor(p.enabled ? "enabled" : "disabled", p.enabled ? "" : "amber"),
          h("span", { style: "font-family:var(--font-mono)" }, p.base_url),
          p.default_model ? h("span", {}, "model: " + p.default_model) : null,
          p.api_key_env ? h("span", {}, "key from $" + p.api_key_env) : null),
        result,
        h("div", { class: "row-actions" },
          btn("Test connection", async (e) => {
            e.target.disabled = true;
            result.replaceChildren(h("span", {}, "Contacting…"));
            const r = await attempt(() => api.post(`/providers/${p.id}/test`));
            e.target.disabled = false;
            if (!r) return result.replaceChildren();
            result.replaceChildren(r.ok
              ? h("span", { style: "color:var(--ok)" }, `Online · ${r.models.length} model(s): ${r.models.slice(0, 4).join(", ") || "none loaded"}`)
              : h("span", { style: "color:var(--danger)" }, r.error));
          }, "small"),
          active
            ? btn("Disconnect", async () => { await attempt(() => api.put("/settings/active_provider_id", { value: null }), "Provider disconnected"); App.show("settings"); App.refreshStatus(); }, "small ghost")
            : btn("Make active", async () => {
                if (!p.enabled) await api.patch(`/providers/${p.id}`, { enabled: true });
                await attempt(() => api.put("/settings/active_provider_id", { value: p.id }), `${p.name} is now active`);
                App.show("settings"); App.refreshStatus();
              }, "small primary"),
          btn("Edit", () => this.editProvider(p), "small ghost"),
          btn("Delete", async () => {
            if (!confirmAction(`Remove provider "${p.name}"?`)) return;
            await attempt(() => api.del(`/providers/${p.id}`), "Provider removed");
            App.show("settings"); App.refreshStatus();
          }, "small ghost danger")));
    });

    const providersPanel = h("div", {},
      h("div", { class: "toolbar", style: "justify-content:space-between;margin-bottom:12px" },
        h("h2", { class: "section-label", style: "margin:0" }, "AI providers"),
        btn("+ Add provider", () => this.editProvider(), "small")),
      h("p", { style: "margin:0 0 14px;color:var(--muted)" },
        "The Fortress works without any AI connected. To enable conversation replies, start LM Studio's local server " +
        "(Developer → Start Server), load a model, then press “Make active”. API keys are never stored: give the name of an environment variable instead."),
      rows.length ? rows : h("div", { class: "empty" }, "No providers configured."));

    const about = h("div", { class: "panel" },
      h("h2", { class: "section-label" }, "About"),
      h("div", { class: "meta" },
        h("span", {}, `${health.app} v${health.version}`),
        h("span", {}, `schema v${health.database.schema_version}`),
        h("a", { href: "/api/docs", target: "_blank", rel: "noopener" }, "API documentation")));

    root.replaceChildren(h("div", { class: "stack" }, general, providersPanel, await this.dataPanel(), about));
  },

  async dataPanel() {
    const backups = await api.get("/backups");
    const size = (n) => n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
    const list = backups.length
      ? h("div", { class: "backup-list" }, backups.map(b => h("div", { class: "backup-row" },
          h("span", { style: "font-family:var(--font-mono)" }, b.name),
          h("span", { class: "muted" }, `${size(b.size)} · ${fmtDate(b.created_at)}`),
          h("span", { class: "row-actions" },
            btn("Download", () => download(`/backups/${encodeURIComponent(b.name)}`), "small ghost"),
            btn("Delete", async () => {
              if (!confirmAction(`Delete backup ${b.name}? This cannot be undone.`)) return;
              await attempt(() => api.del(`/backups/${encodeURIComponent(b.name)}`), "Backup deleted");
              App.show("settings");
            }, "small ghost danger")))))
      : h("div", { class: "muted" }, "No backups yet.");
    return h("div", { class: "panel" },
      h("h2", { class: "section-label" }, "Your data"),
      h("p", { class: "md", style: "margin:0 0 12px;color:var(--muted)" },
        "Everything lives in one SQLite file on this machine. A backup is a complete copy of it, saved to the backups folder " +
        "beside the database (set ", h("code", {}, "FORTRESS_BACKUP_DIR"), " in .env to put it elsewhere, e.g. your external drive). " +
        "To restore, stop the Fortress and copy a backup over ", h("code", {}, "database/fortress.db"), "."),
      h("div", { class: "row-actions", style: "margin-bottom:12px" },
        btn("Back up now", async (e) => {
          e.target.disabled = true;
          const r = await attempt(() => api.post("/backups"));
          e.target.disabled = false;
          if (r) { toast(`Saved ${r.name}`); App.show("settings"); }
        }, "small primary"),
        btn("Export everything (JSON)", () => download("/export"), "small")),
      list);
  },

  editProvider(p = null) {
    const kinds = this.kinds || [];
    openForm({
      title: p ? "Edit provider" : "Add provider",
      fields: [
        { name: "name", label: "Name", required: true },
        { name: "kind", label: "Type", type: "select", options: kinds.map(k => ({ value: k.kind, label: k.label })), default: "lmstudio" },
        { name: "base_url", label: "Base URL", required: true, default: "http://localhost:1234/v1",
          hint: "LM Studio: http://localhost:1234/v1 · llama.cpp: http://localhost:8080/v1 · Ollama: http://localhost:11434/v1" },
        { name: "default_model", label: "Default model", hint: "Optional. Blank = whichever model the server has loaded." },
        { name: "api_key_env", label: "API key environment variable", hint: "Optional, for external providers — e.g. OPENAI_API_KEY. Set it in your .env file." },
        { name: "enabled", label: "Enabled", type: "checkbox", default: true },
      ],
      values: p || {},
      onSubmit: async (d) => {
        await (p ? api.patch(`/providers/${p.id}`, d) : api.post("/providers", d));
        toast(p ? "Provider updated" : "Provider added");
        App.show("settings");
      },
    });
  },
};

const VIEWS = {
  command: CommandView,
  projects: ProjectsView,
  knowledge: KnowledgeView,
  memory: MemoryView,
  agents: AgentsView,
  settings: SettingsView,
};
