/* Agency City — Crew panel.
   Roster, personality editor, skills list and workspace settings.
   Registered with the shared bridge as panel id "crew" (icon 👥).
   No build step, no framework — plain DOM + event delegation. */
(function () {
  "use strict";

  const A = window.Agency;
  if (!A) {
    console.warn("[crew] window.Agency is missing — crew panel not registered.");
    return;
  }

  /* ---------------- lazily fetched catalogs (module level cache) ---------------- */
  let namesCache = null;     // { names, traits, archetypes, tones, verbosity }
  let namesPromise = null;
  let skillsCache = null;    // [{ name, kind, source, description }]
  let skillsPromise = null;

  /* ---------------- module state ---------------- */
  let root = null;
  let draft = null;          // editable copy of the selected agent
  let suggestion = "";       // pending name suggestion
  let dirty = false;
  let lastSuggested = "";
  let settings = { workspacePath: "", gitPath: "", skillsPath: "" };

  const EMOJI_PRESETS = [
    "🤖", "🧠", "🦊", "🐼", "🐙", "🦉", "🐝", "🦄", "🐢", "🦅", "🐳", "🎯",
    "🛠️", "📐", "🧪", "💡", "🧩", "📊", "🚀", "⭐", "🔬", "⚙️", "🎨", "📣",
  ];
  const COLOR_PRESETS = [
    "#5b8cff", "#3b82f6", "#22c55e", "#f59e0b", "#f97316",
    "#ef4444", "#ec4899", "#d946ef", "#a855f7", "#06b6d4",
  ];
  const FALLBACK_VERBOSITY = ["brief", "normal", "detailed"];

  /* ---------------- small helpers ---------------- */
  const esc = (s) => A.esc(s);

  function safeColor(v) {
    const s = String(v || "").trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s : "#5b8cff";
  }

  function member(id) {
    const list = A.state.crew || [];
    for (const c of list) if (c.id === id) return c;
    return null;
  }

  function draftFrom(c) {
    return {
      id: c.id,
      displayName: c.displayName || "",
      emoji: c.emoji || "",
      color: safeColor(c.color),
      profile: {
        title: c.title || "",
        archetype: c.archetype || "",
        traits: Array.isArray(c.traits) ? c.traits.slice() : [],
        tone: c.tone || "",
        verbosity: c.verbosity || "",
        greeting: c.greeting || "",
        catchphrase: c.catchphrase || "",
        purpose: c.purpose || "",
      },
    };
  }

  function syncSettings() {
    const cfg = A.state.config || {};
    settings = {
      workspacePath: cfg.workspacePath || "",
      gitPath: cfg.gitPath || "",
      skillsPath: cfg.skillsPath || "",
    };
  }

  /* ---------------- lazy API loads ---------------- */
  function ensureNames() {
    if (namesCache) return Promise.resolve(namesCache);
    if (!namesPromise) {
      namesPromise = A.api("/api/names").then((n) => {
        namesCache = n || {};
        return namesCache;
      }).catch((e) => {
        namesPromise = null;
        console.warn("[crew] could not load /api/names:", e && e.message);
        namesCache = {};
        return namesCache;
      });
    }
    return namesPromise;
  }

  function ensureSkills() {
    if (skillsCache) return Promise.resolve(skillsCache);
    if (A.state.skills && A.state.skills.length) {
      skillsCache = A.state.skills;
      return Promise.resolve(skillsCache);
    }
    if (!skillsPromise) {
      skillsPromise = A.api("/api/skills").then((s) => {
        skillsCache = Array.isArray(s) ? s : [];
        return skillsCache;
      }).catch((e) => {
        skillsPromise = null;
        console.warn("[crew] could not load /api/skills:", e && e.message);
        skillsCache = [];
        return skillsCache;
      });
    }
    return skillsPromise;
  }

  /* ---------------- markup builders ---------------- */
  function rosterHtml() {
    const crew = A.state.crew || [];
    const head =
      '<div class="crew-head"><h3 class="crew-h">Roster</h3>' +
      '<span class="crew-count">' + crew.length + (crew.length === 1 ? " agent" : " agents") + "</span></div>";
    if (!crew.length) {
      return (
        head +
        '<div class="crew-empty"><div class="crew-empty-ico">🏙️</div>' +
        "<p>Finish onboarding to hire your crew.</p>" +
        '<span class="crew-note">Everyone you pick during onboarding shows up here, ready to be renamed and given a personality.</span></div>'
      );
    }
    return head + '<div class="crew-roster">' + crew.map(rosterRow).join("") + "</div>";
  }

  function rosterRow(c) {
    const traits = (c.traits || [])
      .map((t) => '<i class="crew-chip">' + esc(t) + "</i>")
      .join("");
    return (
      '<button type="button" class="crew-row" data-act="edit" data-id="' + esc(c.id) + '">' +
        '<span class="crew-av" style="--c:' + safeColor(c.color) + '">' + esc(c.emoji || "🤖") + "</span>" +
        '<span class="crew-row-main">' +
          '<span class="crew-row-top">' +
            '<span class="crew-name">' + esc(c.displayName || c.id) + "</span>" +
            '<span class="crew-div">' + esc(c.divisionLabel || c.division || "") + "</span>" +
          "</span>" +
          '<span class="crew-job">' + esc(c.title || c.role || "—") + "</span>" +
          (traits ? '<span class="crew-traits">' + traits + "</span>" : "") +
        "</span>" +
      "</button>"
    );
  }

  function optionList(values, current) {
    const out = ['<option value="">—</option>'];
    const seen = {};
    (values || []).forEach((v) => {
      seen[v] = true;
      out.push(
        '<option value="' + esc(v) + '"' + (current === v ? " selected" : "") + ">" + esc(v) + "</option>"
      );
    });
    if (current && !seen[current]) {
      out.push('<option value="' + esc(current) + '" selected>' + esc(current) + "</option>");
    }
    return out.join("");
  }

  function editorHtml() {
    const c = member(draft.id);
    if (!c) {
      return '<div class="crew-empty"><p>That agent is no longer on the roster.</p></div>';
    }
    const cat = namesCache || {};
    const p = draft.profile;
    const verbs = cat.verbosity && cat.verbosity.length ? cat.verbosity : FALLBACK_VERBOSITY;
    const traitsHtml = (cat.traits || []).length
      ? '<div class="crew-traitset">' +
          (cat.traits || [])
            .map((t) => {
              const on = p.traits.indexOf(t) >= 0;
              return (
                '<button type="button" class="crew-trait' + (on ? " on" : "") +
                '" data-act="trait" data-val="' + esc(t) + '">' + esc(t) + "</button>"
              );
            })
            .join("") +
        "</div>"
      : '<span class="crew-note">Trait list unavailable — the server did not answer /api/names.</span>';

    const emojiGrid = EMOJI_PRESETS.map(
      (e) =>
        '<button type="button" class="crew-emoji' + (draft.emoji === e ? " on" : "") +
        '" data-act="emoji" data-val="' + esc(e) + '">' + esc(e) + "</button>"
    ).join("");

    const swatches = COLOR_PRESETS.map(
      (col) =>
        '<button type="button" class="crew-swatch' +
        (draft.color.toLowerCase() === col.toLowerCase() ? " on" : "") +
        '" style="--c:' + col + '" data-act="color" data-val="' + col + '" title="' + col + '"></button>'
    ).join("");

    const verbHtml = verbs
      .map(
        (v) =>
          '<button type="button" class="crew-seg' + (p.verbosity === v ? " on" : "") +
          '" data-act="verb" data-val="' + esc(v) + '">' + esc(v) + "</button>"
      )
      .join("");

    return (
      '<div class="crew-editor">' +
        '<div class="crew-ed-head">' +
          '<span class="crew-av lg" style="--c:' + safeColor(draft.color) + '">' + esc(draft.emoji || "🤖") + "</span>" +
          '<span class="crew-ed-id"><strong>' + esc(draft.displayName || c.id) + "</strong>" +
            "<small>" + esc(c.divisionLabel || c.division || "") + " · " + esc(p.title || c.role || "") + "</small></span>" +
          '<button type="button" class="crew-x" data-act="close" title="Back to the roster">✕</button>' +
        "</div>" +

        '<div class="crew-origin">' +
          '<div class="crew-origin-head"><span class="crew-origin-t">Origin</span>' +
            '<span class="crew-ro">read-only</span></div>' +
          '<p class="crew-origin-note">Taken from this agent\'s own definition file in the agency folder. Only the fields below are yours to change.</p>' +
          '<dl class="crew-dl">' +
            "<div><dt>Role</dt><dd>" + esc(c.role || "—") + "</dd></div>" +
            "<div><dt>Division</dt><dd>" + esc(c.divisionLabel || c.division || "—") + "</dd></div>" +
            "<div><dt>Description</dt><dd>" + esc(c.description || "—") + "</dd></div>" +
            "<div><dt>Vibe</dt><dd>" + esc(c.vibe || "—") + "</dd></div>" +
          "</dl>" +
        "</div>" +

        '<div class="crew-form">' +
          '<div class="crew-field">' +
            '<span class="crew-lab">Name</span>' +
            '<div class="crew-inline">' +
              '<input class="crew-in" data-field="displayName" type="text" maxlength="24" value="' + esc(draft.displayName) + '" placeholder="e.g. Bob">' +
              '<button type="button" class="crew-mini" data-act="suggest">🎲 Suggest</button>' +
            "</div>" +
            '<div class="crew-suggest' + (suggestion ? "" : " hidden") + '" data-suggest>' +
              (suggestion
                ? '<span class="crew-suggest-t">Try <strong>' + esc(suggestion) + "</strong>?</span>" +
                  '<button type="button" class="crew-mini" data-act="keep-name">Keep</button>' +
                  '<button type="button" class="crew-mini ghost" data-act="drop-name">Discard</button>'
                : "") +
            "</div>" +
            '<span class="crew-note">How the town and the chat will call them.</span>' +
          "</div>" +

          '<div class="crew-field">' +
            '<span class="crew-lab">Emoji</span>' +
            '<div class="crew-inline">' +
              '<input class="crew-in narrow" data-field="emoji" type="text" maxlength="4" value="' + esc(draft.emoji) + '">' +
            "</div>" +
            '<div class="crew-emojis">' + emojiGrid + "</div>" +
          "</div>" +

          '<div class="crew-field">' +
            '<span class="crew-lab">Colour</span>' +
            '<div class="crew-inline">' +
              '<div class="crew-swatches">' + swatches + "</div>" +
              '<input class="crew-color" data-field="color" type="color" value="' + safeColor(draft.color) + '" title="Pick a colour">' +
            "</div>" +
          "</div>" +

          '<div class="crew-field">' +
            '<span class="crew-lab">Job title</span>' +
            '<input class="crew-in" data-field="title" type="text" value="' + esc(p.title) + '" placeholder="' + esc(c.role || "Frontend Lead") + '">' +
            '<span class="crew-note">Shown on their office door. Leave empty to fall back to “' + esc(c.role || "their role") + "”.</span>" +
          "</div>" +

          '<div class="crew-field">' +
            '<span class="crew-lab">Archetype</span>' +
            '<select class="crew-sel" data-field="archetype">' + optionList(cat.archetypes, p.archetype) + "</select>" +
          "</div>" +

          '<div class="crew-field">' +
            '<span class="crew-lab">Traits</span>' + traitsHtml +
            '<span class="crew-note">Filled chips are the ones this agent has.</span>' +
          "</div>" +

          '<div class="crew-field">' +
            '<span class="crew-lab">Tone</span>' +
            '<select class="crew-sel" data-field="tone">' + optionList(cat.tones, p.tone) + "</select>" +
          "</div>" +

          '<div class="crew-field">' +
            '<span class="crew-lab">Verbosity</span>' +
            '<div class="crew-segs">' + verbHtml + "</div>" +
          "</div>" +

          '<div class="crew-field">' +
            '<span class="crew-lab">Greeting</span>' +
            '<input class="crew-in" data-field="greeting" type="text" value="' + esc(p.greeting) + '" placeholder="e.g. Morning, {user}! {name} is on it.">' +
            '<span class="crew-note">The line they say when they clock in. <code>{user}</code> becomes your name, <code>{name}</code> theirs.</span>' +
          "</div>" +

          '<div class="crew-field">' +
            '<span class="crew-lab">Catchphrase</span>' +
            '<input class="crew-in" data-field="catchphrase" type="text" value="' + esc(p.catchphrase) + '" placeholder="e.g. Ship it, then sleep.">' +
          "</div>" +
          '<div class="crew-field">' +
            '<span class="crew-lab">Purpose in company</span>' +
            '<textarea class="crew-in" data-field="purpose" rows="2" placeholder="Role and objectives inside your company (used for routing)">' + esc(p.purpose) + "</textarea>" +
          "</div>" +
        "</div>" +

        '<div class="crew-actions">' +
          '<button type="button" class="crew-btn primary" data-act="save">Save</button>' +
          '<button type="button" class="crew-btn ghost" data-act="cancel">Cancel</button>' +
        "</div>" +
        '<p class="crew-note save-note">Saving updates the city straight away — your residents pick up the new name and personality on their next breath.</p>' +
      "</div>"
    );
  }

  function skillsHtml() {
    const list = skillsCache || [];
    const attached = new Set(
      (((A.state.config || {}).extensions) || [])
        .filter((e) => e.enabled !== false)
        .map((e) => e.name)
    );
    const groups = { skill: [], plugin: [], mcp: [], integration: [] };
    list.forEach((s) => {
      const k = s.kind || "skill";
      if (!groups[k]) groups[k] = [];
      groups[k].push(s);
    });
    const label = { skill: "Skills", plugin: "Agent CLIs", mcp: "MCP servers", integration: "Integrations" };
    let body = "";
    ["skill", "plugin", "mcp", "integration"].forEach((k) => {
      const items = groups[k];
      if (!items.length) return;
      body +=
        '<div class="crew-sgroup"><h4 class="crew-h4">' + label[k] +
        '<span class="crew-count">' + items.length + "</span></h4>" +
        '<ul class="crew-skills">' +
        items
          .map(
            (s) =>
              "<li" + (attached.has(s.name) ? ' class="on"' : "") +
              "><div class=\"crew-skill-top\"><strong>" + esc(s.name) + "</strong>" +
              (attached.has(s.name) ? '<span class="crew-on">in your agency</span>' : "") +
              '<span class="crew-src">' + esc(s.source || "") + "</span></div>" +
              '<p class="crew-skill-d">' + esc(s.description || "") + "</p></li>"
          )
          .join("") +
        "</ul></div>";
    });
    if (!body) body = '<p class="crew-note">No skills found yet.</p>';
    return (
      '<div class="crew-sec">' +
        '<div class="crew-head"><h3 class="crew-h">Skills</h3>' +
        '<span class="crew-count">' + list.length + (list.length === 1 ? " skill" : " skills") + "</span></div>" +
        '<p class="crew-note">A skill is a local capability you can hand an agent for a task — a folder of instructions the agent picks up and follows.</p>' +
        body +
      "</div>"
    );
  }

  function settingsHtml() {
    const cfg = A.state.config;
    const git = A.state.git || { available: false, reason: "" };
    const gitStatus = git.available
      ? '<span class="crew-ok">● git detected</span>' +
        (git.reason ? ' <span class="crew-note">' + esc(git.reason) + "</span>" : "")
      : '<span class="crew-warn">● git not detected</span> <span class="crew-note">' +
        esc(git.reason || "git was not found on PATH") + "</span>";
    return (
      '<div class="crew-sec">' +
        '<div class="crew-head"><h3 class="crew-h">Settings</h3></div>' +
        '<div class="crew-field">' +
          '<span class="crew-lab">Work site</span>' +
          '<input class="crew-in" data-set="workspacePath" type="text" spellcheck="false" value="' + esc(settings.workspacePath) + '" placeholder="C:\\Users\\you\\Projects\\Podios">' +
          '<span class="crew-note">The work site. The terminal, files, Git and browser panels all operate inside it — it is created if it does not exist yet.</span>' +
        "</div>" +
        '<div class="crew-resolved"><span>Resolved work site</span><code>' +
          esc(A.state.workspaceRoot || "—") + "</code></div>" +
        '<div class="crew-field">' +
          '<span class="crew-lab">Git binary</span>' +
          '<input class="crew-in" data-set="gitPath" type="text" spellcheck="false" value="' + esc(settings.gitPath) + '" placeholder="C:\\Program Files\\Git\\cmd\\git.exe">' +
          '<div class="crew-gitstat">' + gitStatus + "</div>" +
          '<span class="crew-note">Git is not installed on this machine. Point this field at a git.exe and the Git panel starts working.</span>' +
        "</div>" +
        '<div class="crew-field">' +
          '<span class="crew-lab">Skills folder</span>' +
          '<input class="crew-in" data-set="skillsPath" type="text" spellcheck="false" value="' + esc(settings.skillsPath) + '" placeholder="extra folder scanned for skills">' +
          '<span class="crew-note">An extra folder scanned for skills on top of the ones already found.</span>' +
        "</div>" +
        '<div class="crew-actions">' +
          '<button type="button" class="crew-btn primary" data-act="save-settings">Save settings</button>' +
          (cfg ? "" : '<span class="crew-note">Finish onboarding first.</span>') +
        "</div>" +
        '<div class="crew-field" style="margin-top:14px">' +
          '<span class="crew-lab">Application ▸ Providers</span>' +
          '<div class="crew-resolved"><span>Active mode</span><code>' + esc(A.state.providerSummary || "Local simulation") + "</code></div>" +
          '<div class="crew-actions" style="margin-top:8px">' +
            '<button type="button" class="crew-btn ' + (A.state.freeOnly ? "primary" : "ghost") + '" data-act="toggle-free-only">' +
              (A.state.freeOnly ? "Free Models Only: ON ✓" : "Free Models Only: OFF") +
            "</button>" +
            '<button type="button" class="crew-btn ghost" data-act="reopen-providers">Configure Providers / GitHub / Composio</button>' +
          "</div>" +
          '<span class="crew-note">Toggling Free Models Only is enforced in the backend and never silently switches an agent to a paid model.</span>' +
        "</div>" +
      "</div>"
    );
  }

  /* ---------------- render ---------------- */
  function render() {
    if (!root || !root.isConnected) return;
    const act = document.activeElement;
    const field = act && root.contains(act) ? act.getAttribute("data-field") : null;
    const setKey = act && root.contains(act) ? act.getAttribute("data-set") : null;
    const caret = field && act.selectionStart != null ? act.selectionStart : null;

    root.innerHTML =
      '<div class="crew-top">' + (draft ? editorHtml() : rosterHtml()) + "</div>" +
      skillsHtml() +
      settingsHtml();

    if (field || setKey) {
      const again = root.querySelector(
        field ? '[data-field="' + field + '"]' : '[data-set="' + setKey + '"]'
      );
      if (again) {
        again.focus();
        if (caret != null && again.setSelectionRange) {
          try { again.setSelectionRange(caret, caret); } catch (e) { /* colour input */ }
        }
      }
    }
  }

  /* ---------------- name suggestion ---------------- */
  function suggestName() {
    const names = (namesCache && namesCache.names) || [];
    if (!names.length) return "";
    const used = {};
    (A.state.crew || []).forEach((c) => {
      used[String(c.displayName || "").trim().toLowerCase()] = true;
    });
    if (draft) used[String(draft.displayName || "").trim().toLowerCase()] = true;
    let pool = names.filter((n) => !used[String(n).trim().toLowerCase()]);
    if (!pool.length) {
      pool = names.filter((n) => String(n).toLowerCase() !== String(lastSuggested).toLowerCase());
    }
    if (!pool.length) return "";
    const pick = pool[Math.floor(Math.random() * pool.length)];
    lastSuggested = pick;
    return pick;
  }

  function paintSuggestion() {
    const strip = root && root.querySelector("[data-suggest]");
    if (!strip) return;
    if (!suggestion) {
      strip.classList.add("hidden");
      strip.innerHTML = "";
      return;
    }
    strip.classList.remove("hidden");
    strip.innerHTML =
      '<span class="crew-suggest-t">Try <strong>' + esc(suggestion) + "</strong>?</span>" +
      '<button type="button" class="crew-mini" data-act="keep-name">Keep</button>' +
      '<button type="button" class="crew-mini ghost" data-act="drop-name">Discard</button>';
  }

  /* ---------------- actions ---------------- */
  function selectAgent(id) {
    const c = member(id);
    if (!c) return;
    draft = draftFrom(c);
    suggestion = "";
    dirty = false;
    render();
  }

  function closeEditor() {
    draft = null;
    suggestion = "";
    dirty = false;
    render();
  }

  function cancelEdits() {
    if (!draft) return;
    const c = member(draft.id);
    if (c) draft = draftFrom(c);
    suggestion = "";
    dirty = false;
    render();
  }

  async function saveProfile() {
    if (!draft) return;
    const c = member(draft.id);
    if (!c) {
      A.toast("That agent is not on the roster.", "err");
      return;
    }
    try {
      await A.saveProfile(draft.id, {
        displayName: draft.displayName,
        emoji: draft.emoji,
        color: draft.color,
        profile: {
          title: draft.profile.title,
          archetype: draft.profile.archetype,
          traits: draft.profile.traits.slice(),
          tone: draft.profile.tone,
          verbosity: draft.profile.verbosity,
          greeting: draft.profile.greeting,
          catchphrase: draft.profile.catchphrase,
          purpose: draft.profile.purpose,
        },
      });
      dirty = false;
      suggestion = "";
    } catch (e) {
      A.toast(e && e.message ? e.message : "Could not save this agent.", "err");
    }
  }

  async function saveSettingsNow() {
    try {
      await A.saveSettings({
        workspacePath: settings.workspacePath,
        gitPath: settings.gitPath,
        skillsPath: settings.skillsPath,
      });
      A.toast("Settings saved.", "ok");
      syncSettings();
      render();
    } catch (e) {
      A.toast(e && e.message ? e.message : "Could not save settings.", "err");
    }
  }

  /* ---------------- events ---------------- */
  function onClick(ev) {
    const btn = ev.target.closest ? ev.target.closest("[data-act]") : null;
    if (!btn || !root.contains(btn)) return;
    const act = btn.getAttribute("data-act");
    const val = btn.getAttribute("data-val");

    if (act === "edit") {
      selectAgent(btn.getAttribute("data-id"));
      return;
    }
    if (act === "close") { closeEditor(); return; }
    if (act === "cancel") { cancelEdits(); return; }
    if (act === "save") { saveProfile(); return; }
    if (act === "save-settings") { saveSettingsNow(); return; }
    if (act === "toggle-free-only") {
      (async () => {
        try {
          const next = !A.state.freeOnly;
          if (next) await A.api("/api/providers/free-models?refresh=1");
          const pv = await A.api("/api/providers");
          const nextAgents = {};
          if (next) {
            for (const [aid, m] of Object.entries(pv.agentModels || {})) {
              if ((pv.freeCatalog || []).some((f) => f.providerId === m.providerId && f.modelId === m.modelId)) {
                nextAgents[aid] = m;
              }
            }
          }
          const nextDefault = next
            ? (pv.defaultModel && (pv.freeCatalog || []).some((f) => f.providerId === pv.defaultModel.providerId && f.modelId === pv.defaultModel.modelId)
                ? pv.defaultModel
                : null)
            : pv.defaultModel;
          const updated = await A.api("/api/providers/settings", {
            body: {
              mode: next ? "free_only" : (pv.byok.some((b) => b.verified) ? "byok" : "simulation"),
              freeOnly: next,
              defaultModel: nextDefault,
              agentModels: next ? nextAgents : pv.agentModels,
            },
          });
          A.state.freeOnly = !!updated.freeOnly;
          A.state.providerSummary = updated.activeSummary || "";
          A.updateTokenBadge();
          const cp = document.getElementById("chat-provider");
          if (cp) cp.textContent = A.state.providerSummary || "Local simulation";
          A.toast(next ? "Free Models Only enabled." : "Free Models Only disabled.", "ok");
          render();
        } catch (e) {
          A.toast(e.message, "err");
        }
      })();
      return;
    }
    if (act === "reopen-providers") {
      if (A.startWizard) {
        A.startWizard({ fromReset: true });
        if (A.OnboardingCtx) A.OnboardingCtx.goStep(2);
      }
      return;
    }
    if (!draft) return;

    if (act === "suggest") {
      const n = suggestName();
      if (!n) { A.toast("No unused names left — type one yourself.", "info"); return; }
      suggestion = n;
      paintSuggestion();
      return;
    }
    if (act === "keep-name") {
      if (suggestion) {
        draft.displayName = suggestion;
        dirty = true;
        const inp = root.querySelector('[data-field="displayName"]');
        if (inp) inp.value = draft.displayName;
      }
      suggestion = "";
      paintSuggestion();
      return;
    }
    if (act === "drop-name") {
      suggestion = "";
      paintSuggestion();
      return;
    }
    if (act === "emoji") {
      draft.emoji = val;
      dirty = true;
      const inp = root.querySelector('[data-field="emoji"]');
      if (inp) inp.value = val;
      render();
      return;
    }
    if (act === "color") {
      draft.color = safeColor(val);
      dirty = true;
      const inp = root.querySelector('[data-field="color"]');
      if (inp) inp.value = draft.color;
      render();
      return;
    }
    if (act === "trait") {
      const i = draft.profile.traits.indexOf(val);
      if (i >= 0) draft.profile.traits.splice(i, 1);
      else draft.profile.traits.push(val);
      dirty = true;
      render();
      return;
    }
    if (act === "verb") {
      draft.profile.verbosity = val;
      dirty = true;
      render();
    }
  }

  function setField(name, value) {
    if (!draft) return;
    if (name === "displayName" || name === "emoji" || name === "color") {
      draft[name] = name === "color" ? safeColor(value) : value;
    } else if (name === "title") {
      draft.profile.title = value;
    } else if (name === "archetype") {
      draft.profile.archetype = value;
    } else if (name === "tone") {
      draft.profile.tone = value;
    } else if (name === "greeting") {
      draft.profile.greeting = value;
    } else if (name === "catchphrase") {
      draft.profile.catchphrase = value;
    } else if (name === "purpose") {
      draft.profile.purpose = value;
    } else {
      return;
    }
    dirty = true;
  }

  function onInput(ev) {
    const t = ev.target;
    const field = t.getAttribute && t.getAttribute("data-field");
    if (field) { setField(field, t.value); return; }
    const setKey = t.getAttribute && t.getAttribute("data-set");
    if (setKey && settings[setKey] !== undefined) settings[setKey] = t.value;
  }

  function onChange(ev) {
    const t = ev.target;
    const field = t.getAttribute && t.getAttribute("data-field");
    if (field) setField(field, t.value);
  }

  /* ---------------- panel registration ---------------- */
  A.registerPanel({
    id: "crew",
    title: "Crew",
    icon: "👥",
    mount(el) {
      root = el;
      syncSettings();
      el.addEventListener("click", onClick);
      el.addEventListener("input", onInput);
      el.addEventListener("change", onChange);
      render();
      ensureNames().then(render);
      ensureSkills().then(render);
    },
  });

  /* ---------------- keep in sync with the rest of the app ---------------- */
  A.bus.on("crew:changed", () => {
    if (draft) {
      const c = member(draft.id);
      if (!c) { draft = null; dirty = false; }
      else if (!dirty) draft = draftFrom(c);
    }
    render();
  });

  A.bus.on("state:refreshed", (what) => {
    if (what === "skills" || what === "all") {
      if (A.state.skills && A.state.skills.length) skillsCache = A.state.skills;
      render();
    }
  });

  A.bus.on("settings:changed", () => {
    syncSettings();
    render();
  });
})();
