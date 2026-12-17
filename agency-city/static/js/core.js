/* Agency City — core.
   Shared state, API bridge, event bus, panel registry, websocket.
   Other modules (wizard.js, city.js, chat.js, dock.js, crew.js) attach to
   window.Agency. No build step, no framework.
*/
(function () {
  "use strict";

  /* ---------------- event bus ---------------- */
  const map = new Map();
  const bus = {
    on(type, fn) {
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
      return () => bus.off(type, fn);
    },
    off(type, fn) {
      const a = map.get(type);
      if (!a) return;
      const i = a.indexOf(fn);
      if (i >= 0) a.splice(i, 1);
    },
    emit(type, data) {
      (map.get(type) || []).slice().forEach((fn) => {
        try { fn(data); } catch (e) { console.error("[agency]", type, e); }
      });
    },
  };

  /* ---------------- shared state ---------------- */
  const state = {
    onboarded: false,
    config: null,
    catalog: [],
    crew: [],
    skills: [],
    loops: [],
    usage: null,
    git: { available: false, reason: "" },
    workspaceRoot: "",
    workspacePath: "",
    localIps: [],
    providerSummary: "",
    freeOnly: false,
    agents: new Map(),   // id -> crew member
    night: false,
  };

  /* ---------------- helpers ---------------- */
  async function api(path, opts = {}) {
    const init = { method: opts.method || (opts.body !== undefined ? "POST" : "GET") };
    if (opts.body !== undefined) {
      init.headers = { "Content-Type": "application/json" };
      init.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, init);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error((text || res.statusText || "request failed").trim());
    }
    const ct = res.headers.get("content-type") || "";
    return ct.includes("application/json") ? res.json() : res.text();
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }

  function fmtNum(n) {
    n = Number(n) || 0;
    return n >= 10000 ? (n / 1000).toFixed(1) + "k" : String(n);
  }

  function relTime(sec) {
    const d = Math.max(0, Math.floor(sec));
    if (d < 60) return d + "s";
    if (d < 3600) return Math.floor(d / 60) + "m";
    if (d < 86400) return Math.floor(d / 3600) + "h";
    return Math.floor(d / 86400) + "d";
  }

  /* ---------------- dock + panel registry ---------------- */
  const panels = new Map();
  let activePanel = null;

  function renderTabs() {
    const host = document.getElementById("dock-tabs");
    if (!host) return;
    // Tabs are rebuilt on every change; keep keyboard focus on the same tab.
    const focused = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.panel : null;
    host.innerHTML = "";
    for (const p of panels.values()) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "dock-tab" + (p.id === activePanel ? " on" : "");
      b.dataset.panel = p.id;
      b.setAttribute("aria-pressed", p.id === activePanel ? "true" : "false");
      b.title = p.title;
      const ic = document.createElement("span");
      ic.className = "ic";
      ic.textContent = p.icon || "";
      const lb = document.createElement("span");
      lb.className = "lb";
      lb.textContent = p.title || p.id;
      b.appendChild(ic);
      b.appendChild(lb);
      b.onclick = () => openDock(p.id);
      host.appendChild(b);
      if (focused === p.id) b.focus({ preventScroll: true });
    }
  }

  function mountPanel(id) {
    const host = document.getElementById("dock-body");
    if (!host) return;
    const p = panels.get(id);
    host.innerHTML = "";
    if (!p) return;
    const el = document.createElement("div");
    el.className = "panel panel-" + id;
    host.appendChild(el);
    try {
      p.mount(el);
    } catch (e) {
      console.error(e);
      el.innerHTML = '<div class="panel-error">This panel failed to load: ' + esc(e.message) + "</div>";
    }
  }

  function registerPanel(def) {
    panels.set(def.id, def);
    renderTabs();
    if (activePanel === def.id) mountPanel(def.id);
  }

  function openDock(id) {
    if (!panels.has(id)) return;
    activePanel = id;
    const dock = document.getElementById("dock");
    if (dock) dock.classList.remove("collapsed");
    const dockBtn = document.getElementById("btn-dock");
    if (dockBtn) dockBtn.setAttribute("aria-expanded", "true");
    renderTabs();
    mountPanel(id);
    bus.emit("dock:opened", id);
  }

  function toggleDock() {
    const dock = document.getElementById("dock");
    if (!dock) return;
    dock.classList.toggle("collapsed");
    const dockBtn = document.getElementById("btn-dock");
    if (dockBtn) dockBtn.setAttribute("aria-expanded", dock.classList.contains("collapsed") ? "false" : "true");
    if (!dock.classList.contains("collapsed") && !activePanel) {
      const first = panels.keys().next();
      if (!first.done) openDock(first.value);
    }
    // The city column just changed width — let it lay its street out again.
    bus.emit("layout:changed");
  }

  /* ---------------- toast ---------------- */
  function toast(msg, kind = "info") {
    const host = document.getElementById("toasts");
    if (!host) return;
    const t = document.createElement("div");
    t.className = "toast " + kind;
    t.textContent = msg;
    host.appendChild(t);
    setTimeout(() => {
      t.classList.add("out");
      setTimeout(() => t.remove(), 320);
    }, 3400);
  }

  /* ---------------- refresh ---------------- */
  async function refresh(what = "all") {
    try {
      if (what === "all" || what === "crew") {
        state.crew = await api("/api/crew");
        state.crew.forEach((c) => state.agents.set(c.id, c));
        bus.emit("crew:changed", state.crew);
      }
      if (what === "all" || what === "skills") state.skills = await api("/api/skills");
      if (what === "all" || what === "loops") state.loops = await api("/api/loops");
      if (what === "all" || what === "usage") {
        state.usage = await api("/api/usage");
        bus.emit("usage", state.usage);
      }
      bus.emit("state:refreshed", what);
    } catch (e) {
      console.error(e);
    }
  }

  /* ---------------- websocket ---------------- */
  let ws = null;
  function connectWS() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    try {
      ws = new WebSocket(proto + "://" + location.host + "/ws");
    } catch (e) {
      setTimeout(connectWS, 2000);
      return;
    }
    ws.onmessage = (e) => {
      let ev;
      try { ev = JSON.parse(e.data); } catch { return; }
      bus.emit("ws:" + ev.type, ev);
      bus.emit("ws", ev);
      if (ev.type === "usage" && ev.usage) {
        state.usage = ev.usage;
        bus.emit("usage", ev.usage);
        updateTokenBadge();
      }
    };
    ws.onclose = () => setTimeout(connectWS, 2000);
    ws.onerror = () => {};
  }

  function updateTokenBadge() {
    const el = document.getElementById("token-badge");
    if (!el) return;
    const n = state.usage ? state.usage.apiTokens || 0 : 0;
    if (state.freeOnly) {
      el.textContent = "Free-only · " + fmtNum(n) + " tokens";
      el.title = "Free Models Only mode is active and enforced in the backend";
      el.classList.add("zero");
    } else if (!state.providerSummary || state.providerSummary.toLowerCase().includes("simulation")) {
      el.textContent = n + " API tokens · Local";
      el.title = "Agency City is running in Local Simulation mode";
      el.classList.toggle("zero", n === 0);
    } else {
      el.textContent = fmtNum(n) + " API tokens";
      el.title = "Active provider: " + state.providerSummary;
      el.classList.toggle("zero", n === 0);
    }
  }

  /* ---------------- misc actions ---------------- */
  function focusComposer(prefill) {
    bus.emit("composer:focus", prefill || "");
  }

  async function saveProfile(id, patch) {
    await api("/api/agents/profile", { body: Object.assign({ id: id }, patch) });
    await refresh("crew");
    toast("Saved.", "ok");
  }

  async function saveSettings(patch) {
    await api("/api/settings", { body: patch });
    const st = await api("/api/state");
    state.config = st.config;
    state.workspaceRoot = st.workspaceRoot || "";
    state.workspacePath = (st.config && st.config.workspacePath) || "";
    state.git = { available: !!st.gitAvailable, reason: st.gitReason || "" };
    state.localIps = st.localIps || [];
    state.providerSummary = st.providerSummary || "";
    state.freeOnly = !!st.freeOnly;
    updateTokenBadge();
    // The roster may have changed — pull crew, skills, loops and usage again.
    await refresh("all");
    bus.emit("settings:changed", state);
    return state;
  }

  /* ---------------- boot ---------------- */
  async function boot() {
    try {
      const st = await api("/api/state");
      state.config = st.config;
      state.onboarded = st.onboarded;
      state.workspaceRoot = st.workspaceRoot || "";
      state.workspacePath = (st.config && st.config.workspacePath) || "";
      state.git = { available: !!st.gitAvailable, reason: st.gitReason || "" };
      state.localIps = st.localIps || [];
      state.providerSummary = st.providerSummary || "";
      state.freeOnly = !!st.freeOnly;
      state.catalog = await api("/api/agents");
      state.crew = await api("/api/crew");
      state.crew.forEach((c) => state.agents.set(c.id, c));
      state.skills = await api("/api/skills");
      state.loops = await api("/api/loops");
      state.usage = await api("/api/usage");
      updateTokenBadge();
      bus.emit("state:refreshed", "all");

      if (st.onboarded) {
        if (window.Agency.enterCity) window.Agency.enterCity();
      } else if (window.Agency.startWizard) {
        window.Agency.startWizard();
      }
      connectWS();
    } catch (e) {
      console.error(e);
      toast("Could not reach the agency server: " + e.message, "err");
    }
  }

  /* Give every form control an accessible name. Most fields sit next to a
     visible <label> or .crew-lab that is not linked to them; this reads that
     text, so templates keep their markup and screen readers still get a
     name. Controls that already have a name (aria-label, a wrapping or
     for= label) are left alone. */
  const UNNAMED = "input:not([aria-label]):not([aria-labelledby]):not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio])," +
    "select:not([aria-label]):not([aria-labelledby]),textarea:not([aria-label]):not([aria-labelledby])";

  function labelFor(ctl) {
    for (let node = ctl, depth = 0; node && depth < 2; node = node.parentElement, depth++) {
      for (let s = node.previousElementSibling; s; s = s.previousElementSibling) {
        if (s.matches("input, select, textarea")) break; // that label belongs to another field
        if (s.matches("label, .crew-lab")) {
          const t = (s.textContent || "").replace(/\s+/g, " ").trim();
          if (t) return t;
        }
      }
    }
    return "";
  }

  function nameFields(root) {
    (root || document).querySelectorAll(UNNAMED).forEach((c) => {
      if (c.labels && c.labels.length) return;
      const name = labelFor(c) || c.getAttribute("title") || c.getAttribute("placeholder") || "";
      if (name) c.setAttribute("aria-label", name);
    });
  }

  function watchFields() {
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; nameFields(document); });
    }).observe(document.body, { childList: true, subtree: true });
    nameFields(document);
  }

  const Agency = {
    state, bus, api, esc, fmtBytes, fmtNum, relTime,
    registerPanel, openDock, toggleDock, toast, refresh,
    focusComposer, saveProfile, saveSettings, updateTokenBadge, nameFields,
    enterCity: null,
    startWizard: null,
  };
  window.Agency = Agency;
  if (document.body) watchFields();
  else document.addEventListener("DOMContentLoaded", watchFields);

  const dockBtn = document.getElementById("btn-dock");
  if (dockBtn) dockBtn.onclick = toggleDock;

  window.addEventListener("load", boot);
})();
