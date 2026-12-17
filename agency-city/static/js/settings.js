/* Agency City — Settings overlay.
   The gear opens this instead of re-running onboarding: everything configured
   during onboarding (company, work folder, workforce, tools) is pre-filled
   from the saved config and editable here. Saved via /api/settings.
   Navigation is a sidebar; "Tools & Extensions" shows the Composio key input
   on top and every skill/MCP/plugin as an installable square card below.
*/
(function () {
  "use strict";
  const A = window.Agency;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => A.esc(s);

  const SECTIONS = [
    { id: "company", title: "Company", sub: "Your agency's identity." },
    { id: "paths", title: "Work Folder", sub: "Where agents work and where git & skills live." },
    { id: "workforce", title: "Agents", sub: "Your agent team — choose the advisor and the subagents." },
    { id: "tools", title: "Tools & Extensions", sub: "Composio connection plus every skill, MCP server and plugin." },
  ];

  let draft = null;          // working copy while settings is open
  let active = "company";    // current sidebar section
  let namesMeta = null;      // { tones, verbosity } for workforce selects
  let toolsList = null;      // /api/skills result (catalog + composio merged)
  let comp = null;           // /api/composio/status result
  let toolFilter = "";

  async function ensureNamesMeta() {
    if (namesMeta) return namesMeta;
    try {
      namesMeta = await A.api("/api/names");
    } catch {
      namesMeta = { tones: ["neutral"], verbosity: ["brief", "normal", "detailed"] };
    }
    return namesMeta;
  }

  async function ensureTools(force) {
    if (toolsList && !force) return;
    const [skills, status] = await Promise.allSettled([
      A.api("/api/skills"),
      A.api("/api/composio/status"),
    ]);
    if (skills.status === "fulfilled") toolsList = skills.value;
    if (status.status === "fulfilled") comp = status.value;
  }

  /* ---------------- draft ---------------- */

  function draftFromConfig(cfg) {
    return {
      companyName: cfg.companyName || "",
      userName: cfg.userName || "",
      purpose: cfg.purpose || "",
      workspacePath: cfg.workspacePath || "",
      gitPath: cfg.gitPath || "",
      skillsPath: cfg.skillsPath || "",
      agents: (cfg.agents || []).map((a) => ({
        id: a.id,
        displayName: a.displayName || "",
        emoji: a.emoji || "",
        color: a.color || "",
        division: a.division || "",
        divisionLabel: a.divisionLabel || "",
        role: a.role === "advisor" ? "advisor" : "subagent",
        profile: {
          title: (a.profile && a.profile.title) || "",
          archetype: (a.profile && a.profile.archetype) || "",
          traits: (a.profile && Array.isArray(a.profile.traits)) ? a.profile.traits.slice() : [],
          tone: (a.profile && a.profile.tone) || "neutral",
          verbosity: (a.profile && a.profile.verbosity) || "normal",
          greeting: (a.profile && a.profile.greeting) || "",
          catchphrase: (a.profile && a.profile.catchphrase) || "",
          purpose: (a.profile && a.profile.purpose) || "",
        },
      })),
      extensions: (cfg.extensions || []).map((e) => ({
        kind: e.kind || "skill",
        name: e.name || "",
        source: e.source || "",
        enabled: e.enabled !== false,
      })),
    };
  }

  function extByName(name) {
    return draft.extensions.find((e) => e.name === name);
  }

  /* ---------------- render helpers ---------------- */

  function input(id, value, attrs) {
    return `<input id="${id}" class="ob-input" value="${esc(value)}" ${attrs || ""}>`;
  }

  function sectionHead(icon, title, extra) {
    return `<div class="ob-card-head"><h3>${icon} ${esc(title)}</h3>${extra || ""}</div>`;
  }

  /* ---------------- section: company ---------------- */

  function renderCompany() {
    return `<div class="ob-card">
      ${sectionHead("🏙️", "Company")}
      <div class="ob-grid-2">
        <div>
          <label class="ob-hint" style="margin:0 0 4px">Company name</label>
          ${input("set-company", draft.companyName, 'maxlength="60"')}
        </div>
        <div>
          <label class="ob-hint" style="margin:0 0 4px">Your preferred name</label>
          ${input("set-user", draft.userName, 'maxlength="40"')}
        </div>
      </div>
      <label class="ob-hint" style="margin:10px 0 4px">What the company does</label>
      <textarea id="set-purpose" class="ob-textarea" rows="2" placeholder="Describe the mission…">${esc(draft.purpose)}</textarea>
    </div>`;
  }

  /* ---------------- section: paths ---------------- */

  function renderPaths() {
    return `<div class="ob-card">
      ${sectionHead("📁", "Work Folder & Paths")}
      <div>
        <label class="ob-hint" style="margin:0 0 4px">Work folder</label>
        <div class="ob-row">
          ${input("set-workspace", draft.workspacePath, 'style="flex:1;min-width:200px" spellcheck="false"')}
          <button type="button" class="btn ghost sm" id="set-wf-browse">📁 Browse…</button>
          <button type="button" class="btn primary sm" id="set-wf-validate">Validate</button>
        </div>
        <div id="set-wf-msg" class="ob-hint"></div>
      </div>
      <div class="ob-grid-2" style="margin-top:8px">
        <div>
          <label class="ob-hint" style="margin:0 0 4px">Git binary (empty = PATH)</label>
          ${input("set-git", draft.gitPath)}
        </div>
        <div>
          <label class="ob-hint" style="margin:0 0 4px">Extra skills folder (empty = built-ins only)</label>
          ${input("set-skills", draft.skillsPath)}
        </div>
      </div>
    </div>`;
  }

  /* ---------------- work folder browse & validate ---------------- */

  function bindPaths(host) {
    const browse = host.querySelector("#set-wf-browse");
    if (browse) browse.onclick = () => openFolderBrowser(draft.workspacePath, host);
    const validate = host.querySelector("#set-wf-validate");
    if (validate) validate.onclick = async () => {
      const msg = host.querySelector("#set-wf-msg");
      try {
        const res = await A.api("/api/workspace/validate", {
          body: { path: draft.workspacePath.trim(), createIfMissing: false },
        });
        if (res.exists && res.readable && res.writable) {
          draft.workspacePath = res.path;
          const inp = host.querySelector("#set-workspace");
          if (inp) inp.value = res.path;
          msg.innerHTML = '<span class="ob-badge ok" style="margin-top:6px">Verified readable & writable ✓</span>';
        } else if (res.exists) {
          msg.innerHTML = '<span class="ob-badge warn" style="margin-top:6px">' + esc(res.message || "Folder problem") + "</span>";
        } else {
          msg.innerHTML = '<span class="ob-badge warn" style="margin-top:6px">' + esc(res.message || "Folder does not exist") +
            ' <button type="button" class="btn sm primary" id="set-wf-create" style="margin-left:8px">Create Folder</button></span>';
          msg.querySelector("#set-wf-create").onclick = async () => {
            try {
              const created = await A.api("/api/workspace/validate", {
                body: { path: draft.workspacePath.trim(), createIfMissing: true },
              });
              draft.workspacePath = created.path || draft.workspacePath;
              renderBody();
            } catch (e) {
              msg.textContent = e.message;
            }
          };
        }
      } catch (e) {
        msg.textContent = e.message;
      }
    };
  }

  // Folder shortcut: pick the work folder from a modal directory browser
  // (same /api/workspace/dirs browser the onboarding stage uses).
  function openFolderBrowser(startPath, host) {
    const ctx = A.OnboardingCtx;
    if (!ctx || !ctx.openModal) return;
    ctx.openModal("Choose Work Folder", async (body) => {
      const loadDir = async (p) => {
        body.innerHTML = '<div class="ob-hint">Loading folders…</div>';
        try {
          const listing = await A.api("/api/workspace/dirs?path=" + encodeURIComponent(p || ""));
          body.innerHTML =
            '<div class="ob-row" style="justify-content:space-between">' +
              "<code>" + esc(listing.current) + "</code>" +
              '<div class="ob-row">' +
                (listing.parent ? '<button type="button" class="btn sm ghost" data-up>↑ Up</button>' : "") +
                '<button type="button" class="btn sm primary" data-pick>Select This Folder</button>' +
              "</div>" +
            "</div>" +
            '<div class="ob-dir-list">' +
              (listing.dirs.length
                ? listing.dirs.map((dir) => '<button type="button" class="ob-dir-item" data-dir="' + esc(dir.path) + '">📁 ' + esc(dir.name) + "</button>").join("")
                : '<div class="ob-hint" style="padding:12px">No subfolders here.</div>') +
            "</div>";
          const up = body.querySelector("[data-up]");
          if (up) up.onclick = () => loadDir(listing.parent);
          body.querySelector("[data-pick]").onclick = () => {
            draft.workspacePath = listing.current;
            ctx.closeModal();
            renderBody();
          };
          body.querySelectorAll("[data-dir]").forEach((btn) => {
            btn.onclick = () => loadDir(btn.dataset.dir);
          });
        } catch (e) {
          body.innerHTML = '<div class="ob-error">' + esc(e.message) + "</div>";
        }
      };
      await loadDir(startPath);
    });
  }

  /* ---------------- section: workforce ---------------- */

  function renderWorkforce() {
    const tones = (namesMeta && namesMeta.tones) || ["neutral"];
    const verb = (namesMeta && namesMeta.verbosity) || ["brief", "normal", "detailed"];
    const advisors = draft.agents.filter((a) => a.role === "advisor").length;
    const rows = draft.agents.map((a, i) => `
      <div class="set-agent" data-i="${i}">
        <div class="set-agent-top">
          <input class="ob-input em-in" aria-label="Emoji for ${esc(a.displayName)}" maxlength="4" value="${esc(a.emoji)}" data-i="${i}" data-f="emoji">
          <input class="ob-input nm-in" aria-label="Display name for ${esc(a.displayName)}" maxlength="24" value="${esc(a.displayName)}" data-i="${i}" data-f="displayName">
          <span class="ob-badge">${esc(a.divisionLabel || a.division || "")}</span>
          <span class="ob-badge ${a.role === "advisor" ? "ok" : ""}">${a.role === "advisor" ? "★ Advisor" : "Subagent"}</span>
          <button type="button" class="remove" data-remove="${i}" title="Remove from the team">✕ Remove</button>
        </div>
        <div class="set-agent-grid">
          <div>
            <label class="ob-hint" style="margin:0 0 2px">Team role</label>
            <select class="ob-select" data-i="${i}" data-f="role">
              <option value="subagent" ${a.role !== "advisor" ? "selected" : ""}>Subagent — does the work</option>
              <option value="advisor" ${a.role === "advisor" ? "selected" : ""}>Advisor — guides & reviews</option>
            </select>
          </div>
          <div>
            <label class="ob-hint" style="margin:0 0 2px">Tone</label>
            <select class="ob-select" data-i="${i}" data-f="tone">
              ${tones.map((t) => `<option value="${esc(t)}" ${a.profile.tone === t ? "selected" : ""}>${esc(t)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="ob-hint" style="margin:0 0 2px">Verbosity</label>
            <select class="ob-select" data-i="${i}" data-f="verbosity">
              ${verb.map((v) => `<option value="${esc(v)}" ${a.profile.verbosity === v ? "selected" : ""}>${esc(v)}</option>`).join("")}
            </select>
          </div>
          <div style="grid-column:1/-1">
            <label class="ob-hint" style="margin:0 0 2px">Role & objectives</label>
            <textarea class="ob-textarea" rows="2" data-i="${i}" data-f="purpose">${esc(a.profile.purpose)}</textarea>
          </div>
        </div>
      </div>`).join("");

    const onRoster = new Set(draft.agents.map((a) => a.id));
    const candidates = (A.state.catalog || []).filter((a) => !onRoster.has(a.id));
    const addList = candidates.length
      ? `<div class="set-add-list">` + candidates.map((a) => `
          <div class="set-add-item" data-add="${esc(a.id)}">
            <span>${esc(a.emoji)}</span>
            <strong>${esc(a.name)}</strong>
            <span class="ds">${esc(a.description)}</span>
            <span class="add-tag">+ Add</span>
          </div>`).join("") + `</div>`
      : `<div class="ob-hint">Everyone in the directory is already on the team.</div>`;

    return `<div class="ob-card">
      ${sectionHead("👥", "Agent Team (" + draft.agents.length + ")",
        `<span class="ob-badge info">${advisors ? advisors + " advisor" + (advisors > 1 ? "s" : "") : "no advisor yet"} · ${draft.agents.length - advisors} subagent${draft.agents.length - advisors === 1 ? "" : "s"}</span>`)}
      ${rows || '<div class="ob-hint">No agents on the team — add at least one below.</div>'}
      <label class="ob-hint" style="margin:12px 0 0;font-weight:600">Add from the agency directory</label>
      ${addList}
    </div>`;
  }

  /* ---------------- section: tools & extensions ---------------- */

  function toolIcon(t) {
    if (t.source === "Composio") return "☁️";
    if (t.kind === "mcp") return "🔌";
    if (t.kind === "plugin") return "🛠️";
    return "🧩";
  }

  function renderComposioCard() {
    const c = comp || { connected: false, hasKey: false, keyHint: "" };
    return `<div class="ob-card">
      ${sectionHead("☁️", "Composio (composio.dev)",
        '<span class="ob-badge ' + (c.connected ? "ok" : "") + '">' +
        (c.connected ? "Connected · " + esc(c.keyHint || "key saved") : "Not connected") + "</span>")}
      <p class="ob-hint" style="margin-top:0">Connect Composio to unlock cloud toolkits & MCP endpoints alongside local tools. The key is stored in OS credential storage.</p>
      <div class="ob-row">
        <input id="set-comp-key" aria-label="Composio API key" class="ob-input" style="flex:1;min-width:200px" type="password" autocomplete="off"
          placeholder="${c.hasKey ? "Key saved (" + esc(c.keyHint || "") + ") — enter a new key to update" : "Enter your Composio API key"}">
        <button type="button" class="btn primary sm" id="set-comp-verify">Verify connection</button>
        ${c.hasKey ? '<button type="button" class="btn ghost sm" id="set-comp-del">Remove</button>' : ""}
      </div>
      <div id="set-comp-msg" class="ob-hint" style="margin-bottom:0"></div>
    </div>`;
  }

  function renderToolCard(t) {
    const enabled = !!extByName(t.name);
    const st = t.installed ? "installed" : "not installed";
    return `<div class="set-tool-card">
      <div class="set-tool-head">
        <div class="set-tool-ic">${toolIcon(t)}</div>
        <div style="min-width:0">
          <div class="nm" title="${esc(t.name)}">${esc(t.name)}</div>
          <div class="src">${esc(t.source || t.kind)}</div>
        </div>
      </div>
      <div class="ds">${esc(t.description || "")} <span class="st${t.installed ? "" : " warn"}">· ${st}</span></div>
      <button type="button" class="btn-install${enabled ? " on" : ""}" data-install="${esc(t.name)}">
        ${enabled ? "✓ Installed" : "Quick Install"}
      </button>
    </div>`;
  }

  function renderTools() {
    if (!toolsList) {
      return `<div class="ob-card">${renderComposioCard()}</div>
        <div class="ob-hint" style="padding:14px 4px">Loading tools…</div>`;
    }

    const q = toolFilter.toLowerCase();
    const cards = toolsList.filter((t) => {
      if (!q) return true;
      return [t.name, t.description, t.source, t.kind].join(" ").toLowerCase().includes(q);
    });

    // Tools saved in the config that the catalog doesn't list (e.g. custom entries).
    const known = new Set(toolsList.map((t) => t.name));
    const custom = draft.extensions.filter((e) => !known.has(e.name));
    const customRows = custom.map((e, i) => {
      const idx = draft.extensions.indexOf(e);
      return `<div class="set-ext">
        <input type="checkbox" data-ext="${idx}" ${e.enabled !== false ? "checked" : ""}>
        <span class="ob-badge">${esc(e.kind || "skill")}</span>
        <span class="nm">${esc(e.name)}</span>
        <span class="src">${esc(e.source || "")}</span>
        <button type="button" class="remove" data-extremove="${idx}" title="Remove tool">✕</button>
      </div>`;
    }).join("");

    return `<div class="ob-card">${renderComposioCard()}</div>
      <div class="ob-card">
        ${sectionHead("🧩", "Tools Catalog", `<input id="set-tool-search" aria-label="Filter tools" class="ob-input" style="width:200px;padding:6px 10px" placeholder="Filter tools…" value="${esc(toolFilter)}">`)}
        ${cards.length
          ? `<div class="set-tool-grid">${cards.map(renderToolCard).join("")}</div>`
          : '<div class="ob-hint" style="padding:8px 0">No matching tools discovered yet.</div>'}
        ${customRows ? `<label class="ob-hint" style="margin:14px 0 6px;font-weight:600">Custom tools (from your config)</label>${customRows}` : ""}
        <div class="ob-row" style="margin-top:12px">
          <select id="set-ext-kind" class="ob-select" aria-label="Extension type" style="width:auto">
            <option value="skill">skill</option>
            <option value="plugin">plugin</option>
            <option value="mcp">mcp</option>
          </select>
          ${input("set-ext-name", "", 'aria-label="Extension name" placeholder="Tool name" style="flex:1;min-width:140px"')}
          ${input("set-ext-source", "", 'aria-label="Extension source" placeholder="Source (optional)" style="flex:1;min-width:140px"')}
          <button type="button" class="btn ghost sm" id="set-ext-add">+ Add</button>
        </div>
      </div>`;
  }

  /* ---------------- section dispatch ---------------- */

  function renderBody() {
    const sec = SECTIONS.find((s) => s.id === active) || SECTIONS[0];
    $("#settings-title").textContent = sec.title;
    $("#settings-sub").textContent = sec.sub;
    document.querySelectorAll(".set-nav-item").forEach((b) => {
      const on = b.getAttribute("data-sec") === active;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });
    const host = $("#settings-body");
    if (active === "company") host.innerHTML = renderCompany();
    else if (active === "paths") {
      host.innerHTML = renderPaths();
      bindPaths(host);
    }
    else if (active === "workforce") host.innerHTML = renderWorkforce();
    else {
      host.innerHTML = renderTools();
      bindTools(host);
    }
  }

  /* ---------------- tools section wiring ---------------- */

  function bindTools(host) {
    const verify = host.querySelector("#set-comp-verify");
    if (verify) {
      verify.onclick = async () => {
        const key = host.querySelector("#set-comp-key").value.trim();
        const msg = host.querySelector("#set-comp-msg");
        msg.textContent = "Verifying with Composio API…";
        try {
          const res = await A.api("/api/composio/verify", { body: { apiKey: key } });
          comp = { connected: true, hasKey: true, keyHint: res.keyHint || "", items: res.items || [] };
          await ensureTools(true);
          renderBody();
        } catch (e) {
          msg.textContent = e.message;
        }
      };
    }
    const del = host.querySelector("#set-comp-del");
    if (del) {
      del.onclick = async () => {
        try { await A.api("/api/composio/key", { method: "DELETE" }); } catch { /* optional */ }
        comp = { connected: false, hasKey: false, keyHint: "", items: [] };
        await ensureTools(true);
        renderBody();
      };
    }
    const search = host.querySelector("#set-tool-search");
    if (search) {
      search.oninput = () => {
        toolFilter = search.value;
        const grid = host.querySelector(".set-tool-grid");
        if (grid) {
          const q = toolFilter.toLowerCase();
          const cards = toolsList.filter((t) =>
            !q || [t.name, t.description, t.source, t.kind].join(" ").toLowerCase().includes(q));
          grid.outerHTML = cards.length
            ? `<div class="set-tool-grid">${cards.map(renderToolCard).join("")}</div>`
            : '<div class="ob-hint" style="padding:8px 0">No matching tools discovered yet.</div>';
        } else {
          renderBody();
        }
      };
      // keep caret in the box across repaints
      search.focus();
    }
    // async catalog load on first visit
    if (!toolsList) {
      ensureTools().then(() => {
        if (draft && active === "tools") renderBody();
      });
    }
  }

  /* ---------------- events ---------------- */

  function showError(msg) {
    const el = $("#settings-error");
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.classList.remove("hidden");
    } else {
      el.textContent = "";
      el.classList.add("hidden");
    }
  }

  function onInput(ev) {
    const t = ev.target;
    const i = t.getAttribute && t.getAttribute("data-i");
    const f = t.getAttribute && t.getAttribute("data-f");
    if (i !== null && f) {
      const a = draft.agents[Number(i)];
      if (!a) return;
      if (f === "role") a.role = t.value === "advisor" ? "advisor" : "subagent";
      else if (f === "tone" || f === "verbosity" || f === "purpose") a.profile[f] = t.value;
      else a[f] = t.value;
      // keep the row badge in sync with the role select
      if (f === "role") {
        const badge = t.closest(".set-agent").querySelector(".set-agent-top .ob-badge.ok, .set-agent-top .ob-badge:last-of-type");
        if (badge) {
          badge.classList.toggle("ok", a.role === "advisor");
          badge.textContent = a.role === "advisor" ? "★ Advisor" : "Subagent";
        }
      }
    }
    if (t.id === "set-company") draft.companyName = t.value;
    if (t.id === "set-user") draft.userName = t.value;
    if (t.id === "set-purpose") draft.purpose = t.value;
    if (t.id === "set-workspace") draft.workspacePath = t.value;
    if (t.id === "set-git") draft.gitPath = t.value;
    if (t.id === "set-skills") draft.skillsPath = t.value;
  }

  function onClick(ev) {
    if (ev.target.id === "set-ext-add") {
      addExtension();
      return;
    }
    const install = ev.target.closest("[data-install]");
    if (install) {
      const name = install.getAttribute("data-install");
      const t = (toolsList || []).find((x) => x.name === name);
      const existing = extByName(name);
      if (existing) {
        draft.extensions = draft.extensions.filter((e) => e !== existing);
      } else {
        draft.extensions.push({
          kind: (t && t.kind) || "skill",
          name,
          source: (t && t.source) || "",
          enabled: true,
        });
      }
      // repaint just the button state
      install.classList.toggle("on", !existing);
      install.textContent = existing ? "Quick Install" : "✓ Installed";
      return;
    }
    const t = ev.target.closest("[data-remove],[data-add],[data-extremove]");
    if (!t) return;
    if (t.hasAttribute("data-remove")) {
      draft.agents.splice(Number(t.getAttribute("data-remove")), 1);
      renderBody();
    } else if (t.hasAttribute("data-add")) {
      const def = (A.state.catalog || []).find((a) => a.id === t.getAttribute("data-add"));
      if (!def) return;
      draft.agents.push({
        id: def.id,
        displayName: def.name,
        emoji: def.emoji,
        color: def.divisionColor || "",
        division: def.division || "",
        divisionLabel: def.divisionLabel || "",
        role: "subagent",
        profile: {
          title: def.defaultTitle || "",
          archetype: "",
          traits: Array.isArray(def.defaultTraits) ? def.defaultTraits.slice() : [],
          tone: "neutral",
          verbosity: "normal",
          greeting: "",
          catchphrase: "",
          purpose: def.description || "",
        },
      });
      renderBody();
    } else if (t.hasAttribute("data-extremove")) {
      draft.extensions.splice(Number(t.getAttribute("data-extremove")), 1);
      renderBody();
    }
  }

  function onChange(ev) {
    const t = ev.target;
    const idx = t.getAttribute && t.getAttribute("data-ext");
    if (idx !== null && t.type === "checkbox") {
      const e = draft.extensions[Number(idx)];
      if (e) e.enabled = t.checked;
    }
  }

  function addExtension() {
    const name = $("#set-ext-name").value.trim();
    if (!name) {
      $("#set-ext-name").focus();
      return;
    }
    draft.extensions.push({
      kind: $("#set-ext-kind").value,
      name,
      source: $("#set-ext-source").value.trim(),
      enabled: true,
    });
    renderBody();
  }

  /* ---------------- save ---------------- */

  async function save() {
    if (!draft.companyName.trim()) { showError("Company name is required."); if (active !== "company") { active = "company"; renderBody(); } $("#set-company").focus(); return; }
    if (!draft.userName.trim()) { showError("Your preferred name is required."); if (active !== "company") { active = "company"; renderBody(); } $("#set-user").focus(); return; }
    if (!draft.agents.length) {
      showError("Keep at least one agent on the roster.");
      if (active !== "workforce") { active = "workforce"; renderBody(); }
      return;
    }
    const saveBtn = $("#settings-save");
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving…";
    showError("");
    try {
      await A.saveSettings({
        companyName: draft.companyName.trim(),
        userName: draft.userName.trim(),
        purpose: draft.purpose.trim(),
        workspacePath: draft.workspacePath.trim(),
        gitPath: draft.gitPath.trim(),
        skillsPath: draft.skillsPath.trim(),
        agents: draft.agents.map((a) => ({
          id: a.id,
          displayName: a.displayName.trim(),
          emoji: a.emoji.trim(),
          color: a.color || null,
          role: a.role === "advisor" ? "advisor" : "subagent",
          profile: a.profile,
        })),
        extensions: draft.extensions,
      });
      // saveSettings already refreshed crew (the city rebuilds itself) —
      // just bring the chat header in line with the new config.
      const cfg = A.state.config;
      const companyEl = $("#chat-company");
      const folderEl = $("#chat-folder");
      if (companyEl) companyEl.textContent = cfg.companyName;
      if (folderEl) folderEl.textContent = A.state.workspaceRoot ? "📁 " + A.state.workspaceRoot : "";
      close();
      A.toast("Settings saved.", "ok");
    } catch (e) {
      showError(e.message);
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Changes";
    }
  }

  /* ---------------- open / close ---------------- */

  let openedFrom = null;

  function open() {
    if (!A.state.onboarded || !A.state.config) return;
    draft = draftFromConfig(A.state.config);
    active = "company";
    toolFilter = "";
    toolsList = null;
    comp = null;
    openedFrom = document.activeElement;
    $("#settings").classList.remove("hidden");
    // Everything behind the dialog is out of reach while it is open.
    const appEl = document.getElementById("app");
    if (appEl) appEl.setAttribute("inert", "");
    showError("");
    renderBody();
    const here = document.querySelector(".set-nav-item.on");
    if (here) here.focus();
    ensureNamesMeta().then(() => {
      if (draft && active === "workforce") renderBody();
    });
  }

  function close() {
    $("#settings").classList.add("hidden");
    draft = null;
    const appEl = document.getElementById("app");
    if (appEl) appEl.removeAttribute("inert");
    // Put the keyboard back where it was before the dialog opened.
    const back = openedFrom && document.contains(openedFrom) ? openedFrom : document.getElementById("btn-settings");
    openedFrom = null;
    if (back && back.focus && !appEl.classList.contains("hidden")) back.focus();
  }

  function isOpen() {
    return draft !== null;
  }

  document.addEventListener("DOMContentLoaded", () => {
    // The sidebar lives outside .settings-body, so it gets its own listener.
    const nav = document.querySelector(".settings-nav");
    if (nav) {
      nav.addEventListener("click", (e) => {
        const item = e.target.closest(".set-nav-item");
        if (!item || !draft) return;
        active = item.getAttribute("data-sec") || "company";
        renderBody();
      });
    }
    const body = document.querySelector(".settings-body");
    if (body) {
      body.addEventListener("input", onInput);
      body.addEventListener("change", onChange);
      body.addEventListener("click", onClick);
    }
    const openBtn = document.getElementById("btn-settings");
    if (openBtn) openBtn.onclick = open;
    const closeBtn = document.getElementById("settings-close");
    if (closeBtn) closeBtn.onclick = close;
    const cancelBtn = document.getElementById("settings-cancel");
    if (cancelBtn) cancelBtn.onclick = close;
    const saveBtn = document.getElementById("settings-save");
    if (saveBtn) saveBtn.onclick = save;
    const rerun = document.getElementById("settings-rerun");
    if (rerun) {
      rerun.onclick = () => {
        close();
        if (A.startWizard) A.startWizard({ fromReset: true });
      };
    }
    const overlay = document.getElementById("settings");
    if (overlay) {
      overlay.addEventListener("mousedown", (e) => {
        if (e.target === overlay) close();
      });
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isOpen()) close();
    });
  });

  A.openSettings = open;
})();
