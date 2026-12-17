/* Stage 5 — Tools & Composio Connection (Optional & Skippable) */
(function () {
  "use strict";
  const A = window.Agency;
  const esc = (s) => A.esc(s);

  let toolFilter = "";
  let kindFilter = "all";

  async function render(host, ctx) {
    const d = ctx.draft;
    let comp = { connected: false, hasKey: false, keyHint: "", items: [] };
    try {
      comp = await A.api("/api/composio/status");
      d.composio = {
        connected: !!comp.connected,
        keyHint: comp.keyHint || "",
        toolkitCount: (comp.items || []).length,
      };
      ctx.saveDraft();
    } catch {
      /* optional */
    }

    const tools = await ctx.refreshTools();

    host.innerHTML =
      '<div class="ob-card">' +
        '<div class="ob-card-head">' +
          '<div><h3>Composio (composio.dev)</h3></div>' +
          '<span class="ob-badge ' + (comp.connected ? "ok" : "") + '">' +
            (comp.connected ? "Verified · " + comp.items.length + " toolkits/MCPs ✓" : "Optional · Skippable") +
          "</span>" +
        "</div>" +
        '<p class="ob-hint" style="margin-top:0">Connect Composio to unlock cloud toolkits & MCP endpoints alongside local tools. Stored in OS credential storage. A failed or empty key never blocks continuing.</p>' +
        '<div class="ob-row">' +
          '<input id="ob-comp-key" aria-label="Composio API key" class="ob-input" style="flex:1" type="password" autocomplete="off" placeholder="' + (comp.hasKey ? "Key saved (" + esc(comp.keyHint) + ") — enter new key to update" : "Enter your Composio API key") + '">' +
          '<button type="button" class="btn primary sm" id="ob-comp-verify">Verify connection</button>' +
          (comp.hasKey ? '<button type="button" class="btn danger sm" id="ob-comp-del">Remove</button>' : "") +
        "</div>" +
        '<div id="ob-comp-msg" class="ob-hint" style="margin-bottom:0"></div>' +
      "</div>" +
      '<div class="ob-card">' +
        '<div class="ob-card-head">' +
          '<h3>Tools Catalog <span class="ob-badge info">' + Object.keys(d.tools).length + " enabled</span></h3>" +
          '<div class="ob-row">' +
            '<input id="ob-skill-dir" aria-label="Skills folder to import" class="ob-input" style="width:220px;padding:6px 10px" placeholder="Import local skills folder…">' +
            '<button type="button" class="btn ghost sm" id="ob-skill-scan">Import Folder</button>' +
          "</div>" +
        "</div>" +
        '<div class="ob-row" style="justify-content:space-between;margin-bottom:10px">' +
          '<div class="ob-tabs" style="margin-bottom:0">' +
            ['all', 'skill', 'plugin', 'mcp', 'composio'].map((k) => {
              const labels = { all: "All", skill: "Skills", plugin: "Agent CLIs", mcp: "MCP Servers", composio: "Composio" };
              return '<button type="button" class="ob-tab' + (kindFilter === k ? " on" : "") + '" data-kf="' + k + '">' + labels[k] + "</button>";
            }).join("") +
          "</div>" +
          '<input id="ob-tool-search" aria-label="Filter tools" class="ob-input" style="width:210px;padding:6px 10px" placeholder="Filter tools…" value="' + esc(toolFilter) + '">' +
        "</div>" +
        '<div id="ob-tools-grid" style="max-height:260px;overflow-y:auto"></div>' +
        '<p class="ob-hint" style="margin-bottom:0">Optional — you can skip this stage entirely or add tools later from Settings.</p>' +
      "</div>";

    host.querySelector("#ob-comp-verify").onclick = async () => {
      const key = host.querySelector("#ob-comp-key").value.trim();
      const msg = host.querySelector("#ob-comp-msg");
      msg.textContent = "Verifying with Composio API…";
      try {
        const res = await A.api("/api/composio/verify", { body: { apiKey: key } });
        d.composio = { connected: true, keyHint: res.keyHint || "", toolkitCount: (res.items || []).length };
        ctx.saveDraft();
        await render(host, ctx);
      } catch (e) {
        msg.textContent = e.message;
        ctx.showError(e.message);
      }
    };

    const delBtn = host.querySelector("#ob-comp-del");
    if (delBtn) {
      delBtn.onclick = async () => {
        await A.api("/api/composio/key", { method: "DELETE" });
        d.composio = { connected: false, keyHint: "", toolkitCount: 0 };
        ctx.saveDraft();
        await render(host, ctx);
      };
    }

    host.querySelector("#ob-skill-scan").onclick = async () => {
      const path = host.querySelector("#ob-skill-dir").value.trim();
      if (!path) return;
      try {
        const found = await A.api("/api/skills/scan", { body: { path, remember: true } });
        A.toast("Imported " + found.length + " skill(s).", "ok");
        await render(host, ctx);
      } catch (e) {
        ctx.showError(e.message);
      }
    };

    host.querySelectorAll("[data-kf]").forEach((b) => {
      b.onclick = () => { kindFilter = b.dataset.kf; paintToolList(host, ctx, tools); host.querySelectorAll("[data-kf]").forEach((x) => x.classList.toggle("on", x.dataset.kf === kindFilter)); };
    });

    const searchInp = host.querySelector("#ob-tool-search");
    searchInp.oninput = () => { toolFilter = searchInp.value; paintToolList(host, ctx, tools); };

    paintToolList(host, ctx, tools);
  }

  function paintToolList(host, ctx, tools) {
    const grid = host.querySelector("#ob-tools-grid");
    const d = ctx.draft;
    const filtered = (tools || []).filter((t) => {
      if (kindFilter === "composio" && t.source !== "Composio") return false;
      if (kindFilter !== "all" && kindFilter !== "composio" && t.kind !== kindFilter) return false;
      if (toolFilter) {
        const q = toolFilter.toLowerCase();
        if (![t.name, t.description, t.source].join(" ").toLowerCase().includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      grid.innerHTML = '<div class="ob-hint" style="padding:12px">No matching tools discovered yet.</div>';
      return;
    }

    grid.innerHTML = "";
    filtered.forEach((t) => {
      const enabled = !!d.tools[t.name];
      const icon = t.kind === "mcp" ? "🔌" : t.kind === "plugin" ? "🛠️" : "🧩";
      const row = document.createElement("label");
      row.className = "ob-custom-head";
      row.style.borderBottom = "1px solid rgba(38,48,74,.45)";
      row.innerHTML =
        '<div class="ob-row" style="flex:1;min-width:0">' +
          '<input type="checkbox" ' + (enabled ? "checked" : "") + ">" +
          '<span>' + icon + "</span>" +
          '<div style="min-width:0;flex:1">' +
            '<strong>' + esc(t.name) + "</strong> " +
            '<span class="ob-badge ' + (t.source === "Composio" ? "info" : "") + '">' + esc(t.source) + "</span> " +
            '<span class="ob-badge ' + (t.installed ? "ok" : "warn") + '">' + esc(t.status || (t.installed ? "available" : "not installed")) + "</span>" +
            '<div class="ob-hint" style="margin:2px 0 0">' + esc(t.description || "") + (t.authMethod ? " · Auth: " + esc(t.authMethod) : "") + "</div>" +
          "</div>" +
        "</div>";
      row.querySelector("input").onchange = (e) => {
        if (e.target.checked) d.tools[t.name] = { kind: t.kind, name: t.name, source: t.source, enabled: true };
        else delete d.tools[t.name];
        ctx.saveDraft();
        const badge = host.querySelector(".ob-card h3 .ob-badge");
        if (badge) badge.textContent = Object.keys(d.tools).length + " enabled";
      };
      grid.appendChild(row);
    });
  }

  A.OnboardingStages.tools = { render };
})();
