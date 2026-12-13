/* DOM helpers. All user content is inserted as text, never as HTML. */
"use strict";

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

let toastTimer;
function toast(message, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.className = "toast show" + (isError ? " error" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = "toast"), isError ? 6000 : 2800);
}

/* Run an async action and report failures as a toast. */
async function attempt(fn, okMessage) {
  try {
    const r = await fn();
    if (okMessage) toast(okMessage);
    return r;
  } catch (err) {
    toast(err.message || String(err), true);
    return undefined;
  }
}

/* Generic form dialog.
   fields: [{name, label, type: text|textarea|select|number|checkbox, options:[{value,label}], hint, required}] */
function openForm({ title, fields, values = {}, submitLabel = "Save", onSubmit }) {
  const dialog = document.getElementById("dialog");
  const form = document.getElementById("dialog-form");
  const box = document.getElementById("dialog-fields");
  document.getElementById("dialog-title").textContent = title;
  document.getElementById("dialog-submit").textContent = submitLabel;
  box.replaceChildren();

  const inputs = {};
  for (const f of fields) {
    const v = values[f.name] ?? f.default ?? "";
    let input;
    if (f.type === "textarea") {
      input = h("textarea", { name: f.name, rows: f.rows || 5, required: f.required, placeholder: f.placeholder });
      input.value = v;
    } else if (f.type === "select") {
      input = h("select", { name: f.name },
        f.options.map(o => h("option", { value: String(o.value ?? "") }, o.label)));
      input.value = String(v ?? "");
    } else if (f.type === "checkbox") {
      input = h("input", { type: "checkbox", name: f.name });
      input.checked = Boolean(v);
      inputs[f.name] = input;
      box.append(h("label", { class: "check" }, input, f.label));
      continue;
    } else {
      input = h("input", { type: f.type || "text", name: f.name, required: f.required, placeholder: f.placeholder,
                           step: f.step, min: f.min, max: f.max });
      input.value = v;
    }
    inputs[f.name] = input;
    box.append(h("label", { class: "field" }, f.label, input, f.hint ? h("span", { class: "hint" }, f.hint) : null));
  }

  const close = () => { form.onsubmit = null; dialog.close(); };
  document.getElementById("dialog-cancel").onclick = close;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = {};
    for (const f of fields) {
      const el = inputs[f.name];
      if (f.type === "checkbox") data[f.name] = el.checked;
      else if (f.type === "number") data[f.name] = el.value === "" ? null : Number(el.value);
      else if (f.nullable && el.value === "") data[f.name] = null;
      else if (f.numeric) data[f.name] = el.value === "" ? null : Number(el.value);
      else data[f.name] = el.value;
    }
    try {
      await onSubmit(data);
      close();
    } catch (err) {
      toast(err.message || String(err), true);
    }
  };
  dialog.showModal();
  const first = box.querySelector("input, textarea, select");
  if (first) first.focus();
}

function confirmAction(message) {
  return window.confirm(message);
}

const CRYSTAL_SVG = () => {
  const tpl = document.querySelector(".brand .crystal");
  const svg = tpl.cloneNode(true);
  svg.removeAttribute("class");
  return svg;
};
