/* Final Stage — Initialize Your Agency */
(function () {
  "use strict";
  const A = window.Agency;
  const esc = (s) => A.esc(s);

  async function render(host, ctx) {
    const d = ctx.draft;
    const pv = await ctx.refreshProviders();
    const catalog = A.state.catalog || [];
    const enabledTools = Object.values(d.tools || {});

    host.innerHTML =
      '<div class="ob-summary-grid">' +
        '<div class="ob-card">' +
          '<div class="ob-card-head"><h3>Company Identity</h3></div>' +
          '<dl class="ob-summary-kv">' +
            "<dt>Company Name</dt><dd>" + esc(d.companyName) + "</dd>" +
            "<dt>Preferred Name</dt><dd>" + esc(d.userName) + "</dd>" +
            "<dt>Description</dt><dd>" + esc(d.companyDescription) + "</dd>" +
          "</dl>" +
        "</div>" +
        '<div class="ob-card">' +
          '<div class="ob-card-head"><h3>Providers & Workspace</h3></div>' +
          '<dl class="ob-summary-kv">' +
            "<dt>AI Provider Mode</dt><dd>" + esc(pv.activeSummary || pv.mode) + "</dd>" +
            "<dt>Free-Only Mode</dt><dd>" + (pv.freeOnly ? "Enabled (enforced in backend)" : "Disabled") + "</dd>" +
            "<dt>Work Folder</dt><dd><code>" + esc(d.workspacePath) + "</code></dd>" +
            "<dt>GitHub</dt><dd>" + (d.github && d.github.connected ? "Connected (@" + esc(d.github.username) + (d.github.repoFullName ? " · " + esc(d.github.repoFullName) : "") + ")" : "Not connected") + "</dd>" +
            "<dt>Composio & Tools</dt><dd>" + (d.composio && d.composio.connected ? "Composio verified (" + d.composio.toolkitCount + " items) · " : "") + enabledTools.length + " tool(s) enabled</dd>" +
          "</dl>" +
        "</div>" +
      "</div>" +
      '<div class="ob-card" style="margin-bottom:0">' +
        '<div class="ob-card-head"><h3>AI Workforce (' + d.picked.length + " Agents)</h3></div>" +
        '<div class="ob-grid-2">' +
          d.picked.map((id) => {
            const ag = catalog.find((a) => a.id === id) || {};
            const c = d.custom[id] || {};
            return (
              '<div class="ob-card" style="margin-bottom:0">' +
                '<div class="ob-row"><strong>' + esc((c.emoji || ag.emoji || "🤖") + " " + (c.displayName || ag.name || id)) + '</strong>' +
                  '<span class="ob-badge">' + esc(c.title || ag.name || "") + "</span></div>" +
                '<div class="ob-hint" style="margin-bottom:0">Tone: ' + esc(c.tone || "neutral") + " · Verbosity: " + esc(c.verbosity || "normal") +
                  (c.traits && c.traits.length ? " · Traits: " + esc(c.traits.join(", ")) : "") +
                  (c.purpose ? "<br>" + esc(c.purpose) : "") +
                "</div>" +
              "</div>"
            );
          }).join("") +
        "</div>" +
      "</div>";
  }

  async function initialize(ctx) {
    const d = ctx.draft;
    const finishBtn = document.getElementById("btn-finish");
    if (finishBtn) {
      finishBtn.disabled = true;
      finishBtn.textContent = "Initializing HQ…";
    }
    try {
      const payload = {
        companyName: d.companyName.trim(),
        userName: d.userName.trim(),
        purpose: d.companyDescription.trim(),
        category: "custom",
        workspacePath: d.workspacePath.trim(),
        provider: "",
        agents: d.picked.map((id) => {
          const c = d.custom[id] || {};
          return {
            id,
            displayName: c.displayName || "",
            emoji: c.emoji || "",
            color: c.color || null,
            profile: {
              title: c.title || "",
              archetype: c.archetype || "",
              traits: Array.isArray(c.traits) ? c.traits : [],
              tone: c.tone || "neutral",
              verbosity: c.verbosity || "normal",
              greeting: c.greeting || "",
              catchphrase: c.catchphrase || "",
              purpose: c.purpose || "",
            },
          };
        }),
        extensions: Object.values(d.tools || {}),
        github: d.github,
        composio: d.composio,
      };
      await A.api("/api/onboarding", { body: payload });
      const st = await A.api("/api/state");
      A.state.config = st.config;
      A.state.onboarded = true;
      A.state.workspaceRoot = st.workspaceRoot || "";
      A.state.providerSummary = st.providerSummary || "";
      A.state.freeOnly = !!st.freeOnly;
      await A.refresh("all");
      ctx.clearDraft();
      document.getElementById("onboarding").classList.add("hidden");
      A.enterCity();
    } catch (e) {
      ctx.showError(e.message);
    } finally {
      if (finishBtn) {
        finishBtn.disabled = false;
        finishBtn.textContent = "Enter Your Agency HQ 🏙️";
      }
    }
  }

  A.OnboardingStages.summary = { render, initialize };
})();
