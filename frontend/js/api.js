/* Thin wrapper over the Fortress HTTP API. */
"use strict";

async function errorFrom(res) {
  const data = await res.json().catch(() => null);
  let msg = `Request failed (${res.status})`;
  if (data && typeof data.detail === "string") msg = data.detail;
  else if (data && Array.isArray(data.detail)) msg = data.detail.map(d => `${(d.loc || []).slice(-1)[0]}: ${d.msg}`).join("; ");
  return new Error(msg);
}

const api = {
  async request(method, path, body) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch("/api" + path, opts);
    if (res.status === 204) return null;
    if (!res.ok) throw await errorFrom(res);
    return res.json().catch(() => null);
  },
  get(path) { return this.request("GET", path); },
  post(path, body = {}) { return this.request("POST", path, body); },
  patch(path, body) { return this.request("PATCH", path, body); },
  put(path, body) { return this.request("PUT", path, body); },
  del(path) { return this.request("DELETE", path); },

  /* POST and read a server-sent-event stream. handlers: { eventName(data) }.
     Pass an AbortSignal to stop early. */
  async stream(path, body, handlers, signal) {
    const res = await fetch("/api" + path, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(body), signal,
    });
    if (!res.ok) throw await errorFrom(res);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const dispatch = (chunk) => {
      let event = "message", data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (handlers[event]) handlers[event](data ? JSON.parse(data) : null);
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      let i;
      while ((i = buffer.indexOf("\n\n")) >= 0) {
        dispatch(buffer.slice(0, i));
        buffer = buffer.slice(i + 2);
      }
    }
    if (buffer.trim()) dispatch(buffer);
  },
};

/* Start a file download from an API path (export, backup). */
function download(path) {
  const a = h("a", { href: "/api" + path, download: "" });
  document.body.append(a);
  a.click();
  a.remove();
}
