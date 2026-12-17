/* Stage 2 — Build Your AI Workforce (Dynamic Catalog, Recommendations, Inspection, Customization) */
(function () {
  "use strict";
  const A = window.Agency;
  const esc = (s) => A.esc(s);

  let searchQuery = "";
  let divisionFilter = "";
  let activeSubView = "select"; // "select" | "customize"

  function ensureCustomDefaults(agent, customMap) {
    if (!customMap[agent.id]) {
      customMap[agent.id] = {
        displayName: agent.name || agent.id,
        emoji: agent.emoji || "🤖",
        color: agent.divisionColor || agent.color || "#5b8cff",
        title: agent.defaultTitle || agent.name || "",
        archetype: "",
        traits: Array.isArray(agent.defaultTraits) ? agent.defaultTraits.slice() : [],
        tone: "neutral",
        verbosity: "normal",
        greeting: "",
        catchphrase: "",
        purpose: agent.description || "",
        expanded: false,
      };
    }
    return customMap[agent.id];
  }

  function inspectAgentModal(agent, ctx) {
    ctx.openModal(agent.emoji + " " + agent.name, (body) => {
      const listHtml = (title, items) =>
        items && items.length
          ? '<div class="ob-field"><label>' + esc(title) + '</label><ul style="margin:0;padding-left:18px;font-size:12.5px;color:var(--muted);line-height:1.55">' +
            items.map((x) => "<li>" + esc(x) + "</li>").join("") +
            "</ul></div>"
          : "";
      const tagsHtml = (title, items) =>
        items && items.length
          ? '<div class="ob-field"><label>' + esc(title) + '</label><div class="ob-trait-grid">' +
            items.map((x) => '<span class="ob-badge info">' + esc(x) + "</span>").join("") +
            "</div></div>"
          : "";

      body.innerHTML =
        '<p class="ob-hint" style="margin-top:0"><span class="ob-badge">' + esc(agent.divisionLabel || agent.division) + "</span></p>" +
        '<p style="font-size:13.5px;line-height:1.5">' + esc(agent.description || "No description provided.") + "</p>" +
        (agent.vibe ? '<p class="ob-hint"><em>“' + esc(agent.vibe) + '”</em></p>' : "") +
        listHtml("Responsibilities", agent.responsibilities) +
        tagsHtml("Skills", agent.skills) +
        tagsHtml("Available Tools", agent.tools) +
        tagsHtml("Capabilities", agent.capabilities) +
        '<div class="ob-row" style="justify-content:flex-end;margin-top:14px">' +
          '<button type="button" class="btn primary sm" id="ob-modal-toggle"></button>' +
        "</div>";

      const btn = body.querySelector("#ob-modal-toggle");
      const syncBtn = () => {
        const picked = ctx.draft.picked.includes(agent.id);
        btn.textContent = picked ? "Remove from Agency" : "Add to Agency";
      };
      syncBtn();
      btn.onclick = () => {
        const idx = ctx.draft.picked.indexOf(agent.id);
        if (idx >= 0) {
          ctx.draft.picked.splice(idx, 1);
        } else {
          ctx.draft.picked.push(agent.id);
          ensureCustomDefaults(agent, ctx.draft.custom);
        }
        ctx.saveDraft();
        ctx.closeModal();
        const host = document.getElementById("wizard-body");
        if (host) render(host, ctx);
      };
    });
  }

  async function render(host, ctx) {
    const d = ctx.draft;
    const catalog = A.state.catalog || [];
    const namesMeta = await ctx.ensureNamesMeta();

    const recKey = (d.companyName || "") + "::" + (d.companyDescription || "");
    if (d.recommendationsKey !== recKey) {
      try {
        d.recommendations = await A.api("/api/agents/recommend", {
          body: { companyName: d.companyName || "", description: d.companyDescription || "" },
        });
        d.recommendationsKey = recKey;
        if (!d.picked.length && d.recommendations.length) {
          d.picked = d.recommendations.map((r) => r.id);
          d.picked.forEach((id) => {
            const ag = catalog.find((a) => a.id === id);
            if (ag) ensureCustomDefaults(ag, d.custom);
          });
        }
        ctx.saveDraft();
      } catch (e) {
        console.warn("[agents] recommend failed:", e);
      }
    }

    d.picked.forEach((id) => {
      const ag = catalog.find((a) => a.id === id);
      if (ag) ensureCustomDefaults(ag, d.custom);
    });

    host.innerHTML =
      '<div class="ob-row" style="justify-content:space-between;margin-bottom:14px">' +
        '<div class="ob-tabs" style="margin-bottom:0">' +
          '<button type="button" class="ob-tab' + (activeSubView === "select" ? " on" : "") + '" data-sub="select">1. Select Agents (' + catalog.length + ')</button>' +
          '<button type="button" class="ob-tab' + (activeSubView === "customize" ? " on" : "") + '" data-sub="customize">2. Customize Selected (' + d.picked.length + ')</button>' +
        "</div>" +
        '<span class="ob-badge info">' + d.picked.length + " selected</span>" +
      "</div>" +
      '<div id="ob-agents-slot"></div>';

    host.querySelectorAll("[data-sub]").forEach((b) => {
      b.onclick = () => {
        activeSubView = b.dataset.sub;
        render(host, ctx);
      };
    });

    const slot = host.querySelector("#ob-agents-slot");
    if (activeSubView === "customize") {
      renderCustomize(slot, host, ctx, catalog, namesMeta);
    } else {
      renderSelection(slot, host, ctx, catalog);
    }
  }

  function renderSelection(slot, parentHost, ctx, catalog) {
    const d = ctx.draft;
    const recMap = new Map((d.recommendations || []).map((r) => [r.id, r]));
    const divisions = [...new Set(catalog.map((a) => a.division))].sort();

    const recAgents = catalog.filter((a) => recMap.has(a.id));
    const filteredAll = catalog.filter((a) => {
      if (divisionFilter && a.division !== divisionFilter) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const hay = [a.name, a.description, a.divisionLabel, ...(a.skills || []), ...(a.capabilities || [])].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    let html = "";
    if (recAgents.length) {
      html +=
        '<div class="ob-banner">' +
          '<span>⭐ <strong>Recommended for ' + esc(d.companyName || "your company") + "</strong> — matched from your company description and available in your directory.</span>" +
          '<button type="button" class="btn sm primary" id="ob-select-all-rec">Select All Recommended</button>' +
        "</div>" +
        '<div class="ob-agent-grid" id="ob-rec-grid"></div>';
    }

    html +=
      '<div class="ob-card">' +
        '<div class="ob-card-head"><h3>Browse All Agents</h3><span class="ob-hint" style="margin:0">Click a card to select/deselect, or Inspect to view full .md details.</span></div>' +
        '<div class="ob-row" style="margin-bottom:10px">' +
          '<input id="ob-agent-search" class="ob-input" aria-label="Search agents" style="flex:1;min-width:200px" type="text" placeholder=""Search by role, skill, responsibility…">' +
          '<select id="ob-agent-div" class="ob-select" aria-label="Filter by category" style="width:210px">' +
            '<option value="">All Categories (' + catalog.length + ")</option>" +
            divisions.map((div) => {
              const def = catalog.find((a) => a.division === div);
              return '<option value="' + esc(div) + '"' + (divisionFilter === div ? " selected" : "") + ">" + esc(def ? def.divisionLabel : div) + "</option>";
            }).join("") +
          "</select>" +
        "</div>" +
        '<div class="ob-agent-grid" id="ob-all-grid" style="max-height:330px;overflow-y:auto;padding-right:4px"></div>' +
      "</div>";

    slot.innerHTML = html;

    const buildCard = (agent, isRec) => {
      const selected = d.picked.includes(agent.id);
      const card = document.createElement("div");
      card.className = "ob-agent-card" + (selected ? " selected" : "") + (isRec ? " recommended" : "");
      const rec = recMap.get(agent.id);
      card.innerHTML =
        '<div class="ob-agent-top">' +
          '<span class="ob-agent-em"></span>' +
          '<div class="ob-agent-title"><strong></strong><small></small></div>' +
          '<span class="ob-badge ' + (selected ? "ok" : "") + '">' + (selected ? "✓ Selected" : "Select") + "</span>" +
        "</div>" +
        '<div class="ob-agent-desc"></div>' +
        '<div class="ob-agent-foot">' +
          '<span class="ob-hint" style="margin:0;font-size:11px">' + esc(isRec && rec ? rec.reason : (agent.skills || []).slice(0, 2).join(" · ")) + "</span>" +
          '<button type="button" class="btn ghost sm ob-inspect-btn">Inspect</button>' +
        "</div>";
      card.querySelector(".ob-agent-em").textContent = agent.emoji || "🤖";
      card.querySelector(".ob-agent-title strong").textContent = agent.name;
      card.querySelector(".ob-agent-title small").textContent = agent.divisionLabel || agent.division;
      card.querySelector(".ob-agent-desc").textContent = agent.description;
      card.querySelector(".ob-inspect-btn").onclick = (e) => {
        e.stopPropagation();
        inspectAgentModal(agent, ctx);
      };
      card.onclick = () => {
        const idx = d.picked.indexOf(agent.id);
        if (idx >= 0) d.picked.splice(idx, 1);
        else {
          d.picked.push(agent.id);
          ensureCustomDefaults(agent, d.custom);
        }
        ctx.saveDraft();
        render(parentHost, ctx);
      };
      return card;
    };

    const recGrid = slot.querySelector("#ob-rec-grid");
    if (recGrid) {
      recAgents.forEach((a) => recGrid.appendChild(buildCard(a, true)));
      slot.querySelector("#ob-select-all-rec").onclick = () => {
        recAgents.forEach((a) => {
          if (!d.picked.includes(a.id)) d.picked.push(a.id);
          ensureCustomDefaults(a, d.custom);
        });
        ctx.saveDraft();
        render(parentHost, ctx);
      };
    }

    const allGrid = slot.querySelector("#ob-all-grid");
    if (!filteredAll.length) {
      allGrid.innerHTML = '<div class="ob-hint" style="grid-column:1/-1;padding:12px">No agents matched your filter.</div>';
    } else {
      filteredAll.forEach((a) => allGrid.appendChild(buildCard(a, recMap.has(a.id))));
    }

    const searchEl = slot.querySelector("#ob-agent-search");
    searchEl.value = searchQuery;
    searchEl.oninput = () => {
      searchQuery = searchEl.value;
      renderSelection(slot, parentHost, ctx, catalog);
      const refocused = slot.querySelector("#ob-agent-search");
      if (refocused) {
        refocused.focus();
        refocused.setSelectionRange(searchQuery.length, searchQuery.length);
      }
    };
    slot.querySelector("#ob-agent-div").onchange = (e) => {
      divisionFilter = e.target.value;
      renderSelection(slot, parentHost, ctx, catalog);
    };
  }

  function renderCustomize(slot, parentHost, ctx, catalog, namesMeta) {
    const d = ctx.draft;
    if (!d.picked.length) {
      slot.innerHTML = '<div class="ob-warn">Select at least one agent first, then customize their name, personality, and purpose here.</div>';
      return;
    }

    slot.innerHTML =
      '<p class="ob-hint" style="margin-top:0">Optional customization: every field is pre-filled from the agent\'s <code>agent.md</code> definition. Expand any agent to tune its name, personality, or company purpose.</p>' +
      '<div id="ob-custom-list"></div>';

    const list = slot.querySelector("#ob-custom-list");
    const traitsPool = namesMeta.traits || [];
    const archetypes = namesMeta.archetypes || [];
    const tones = namesMeta.tones || ["neutral", "warm", "direct", "formal", "playful", "blunt"];
    const verbs = namesMeta.verbosity || ["brief", "normal", "detailed"];
    const namePool = namesMeta.names || ["Bob", "Ada", "Grace"];

    d.picked.forEach((id) => {
      const agent = catalog.find((a) => a.id === id);
      if (!agent) return;
      const c = ensureCustomDefaults(agent, d.custom);

      const panel = document.createElement("div");
      panel.className = "ob-custom-panel";
      panel.innerHTML =
        '<div class="ob-custom-head">' +
          '<div class="ob-row">' +
            '<span style="font-size:20px">' + esc(c.emoji || agent.emoji) + "</span>" +
            '<div><strong>' + esc(c.displayName || agent.name) + '</strong> <small class="ob-hint" style="margin:0">· ' + esc(c.title || agent.name) + "</small></div>" +
          "</div>" +
          '<span class="ob-badge">' + (c.expanded ? "Collapse ▲" : "Customize ▼") + "</span>" +
        "</div>";

      panel.querySelector(".ob-custom-head").onclick = () => {
        c.expanded = !c.expanded;
        ctx.saveDraft();
        render(parentHost, ctx);
      };

      if (c.expanded) {
        const body = document.createElement("div");
        body.className = "ob-custom-body";
        body.innerHTML =
          '<div class="ob-grid-2">' +
            '<div class="ob-field">' +
              "<label>Display Name (used in @mentions & home sign)</label>" +
              '<div class="ob-row">' +
                '<input class="ob-input" data-k="emoji" aria-label="Emoji for ' + esc(c.displayName) + '" style="width:62px;text-align:center" maxlength="4" value="' + esc(c.emoji) + '">' +
                '<input class="ob-input" data-k="displayName" aria-label="Display name for ' + esc(c.displayName) + '" style="flex:1" maxlength="24" value="' + esc(c.displayName) + '">' +
                '<button type="button" class="btn sm ghost" data-act="dice" title="Suggest friendly name">🎲</button>' +
              "</div>" +
            "</div>" +
            '<div class="ob-field">' +
              "<label>Job Title</label>" +
              '<input class="ob-input" data-k="title" value="' + esc(c.title) + '">' +
            "</div>" +
          "</div>" +
          '<div class="ob-grid-3">' +
            '<div class="ob-field">' +
              "<label>Archetype</label>" +
              '<select class="ob-select" data-k="archetype"><option value="">Default</option>' +
                archetypes.map((ar) => '<option value="' + esc(ar) + '"' + (c.archetype === ar ? " selected" : "") + ">" + esc(ar) + "</option>").join("") +
              "</select>" +
            "</div>" +
            '<div class="ob-field">' +
              "<label>Tone</label>" +
              '<select class="ob-select" data-k="tone">' +
                tones.map((t) => '<option value="' + esc(t) + '"' + (c.tone === t ? " selected" : "") + ">" + esc(t) + "</option>").join("") +
              "</select>" +
            "</div>" +
            '<div class="ob-field">' +
              "<label>Verbosity</label>" +
              '<select class="ob-select" data-k="verbosity">' +
                verbs.map((v) => '<option value="' + esc(v) + '"' + (c.verbosity === v ? " selected" : "") + ">" + esc(v) + "</option>").join("") +
              "</select>" +
            "</div>" +
          "</div>" +
          '<div class="ob-field">' +
            "<label>Traits (multi-select — shapes replies)</label>" +
            '<div class="ob-trait-grid">' +
              traitsPool.map((t) => '<button type="button" class="ob-trait-chip' + (c.traits.includes(t) ? " on" : "") + '" data-trait="' + esc(t) + '">' + esc(t) + "</button>").join("") +
            "</div>" +
          "</div>" +
          '<div class="ob-field" style="margin-bottom:0">' +
            "<label>Purpose in your company (used for routing & context)</label>" +
            '<textarea class="ob-textarea" rows="2" data-k="purpose">' + esc(c.purpose) + "</textarea>" +
          "</div>";

        body.querySelectorAll("[data-k]").forEach((inp) => {
          inp.oninput = () => {
            c[inp.dataset.k] = inp.value;
            ctx.saveDraft();
          };
          inp.onchange = () => {
            c[inp.dataset.k] = inp.value;
            ctx.saveDraft();
          };
        });
        body.querySelector("[data-act='dice']").onclick = () => {
          const used = new Set(Object.values(d.custom).map((x) => String(x.displayName || "").toLowerCase()));
          const avail = namePool.filter((n) => !used.has(n.toLowerCase()));
          const pool = avail.length ? avail : namePool;
          const pick = pool[Math.floor(Math.random() * pool.length)];
          c.displayName = pick;
          body.querySelector("[data-k='displayName']").value = pick;
          ctx.saveDraft();
        };
        body.querySelectorAll("[data-trait]").forEach((chip) => {
          chip.onclick = () => {
            const tr = chip.dataset.trait;
            const i = c.traits.indexOf(tr);
            if (i >= 0) c.traits.splice(i, 1);
            else c.traits.push(tr);
            chip.classList.toggle("on");
            ctx.saveDraft();
          };
        });

        panel.appendChild(body);
      }

      list.appendChild(panel);
    });
  }

  function validate(ctx) {
    if (!ctx.draft.picked.length) {
      return "Pick at least one agent to move into your agency.";
    }
    return null;
  }

  A.OnboardingStages.agents = { render, validate };
})();
