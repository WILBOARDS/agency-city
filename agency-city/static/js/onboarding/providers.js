/* Stage 3 — Connect AI Providers (BYOK, Coding Agent Accounts, Free Models Only, Local Simulation) */
(function () {
  "use strict";
  const A = window.Agency;
  const esc = (s) => A.esc(s);

  let statusBanner = "";
  let freeFetchErrors = [];

  async function render(host, ctx) {
    const pv = await ctx.refreshProviders();
    const d = ctx.draft;
    if (pv.freeOnly) d.providerTab = "free";
    else if (!d.providerTab) d.providerTab = "byok";

    const modeBadge = pv.freeOnly
      ? '<span class="ob-badge ok">Free Models Only (enforced)</span>'
      : pv.mode === "simulation"
      ? '<span class="ob-badge warn">Local Simulation · 0 API tokens</span>'
      : '<span class="ob-badge info">' + esc(pv.activeSummary || pv.mode) + "</span>";

    host.innerHTML =
      '<div class="ob-switch-card">' +
        '<div>' +
          '<strong>Free Models Only</strong>' +
          '<div class="ob-hint" style="margin:2px 0 0">Use currently available free AI models without requiring paid API access. Enforced in the backend across all agents.</div>' +
        "</div>" +
        '<div class="ob-row">' +
          modeBadge +
          '<button type="button" class="btn sm ' + (pv.freeOnly ? "primary" : "ghost") + '" id="ob-toggle-free">' +
            (pv.freeOnly ? "Enabled ✓" : "Enable Free-Only") +
          "</button>" +
        "</div>" +
      "</div>" +
      (statusBanner ? '<div class="ob-banner">' + esc(statusBanner) + "</div>" : "") +
      '<div class="ob-tabs">' +
        '<button type="button" class="ob-tab' + (d.providerTab === "byok" ? " on" : "") + '" data-ptab="byok">Option A · Bring Your Own Key (BYOK)</button>' +
        '<button type="button" class="ob-tab' + (d.providerTab === "coding" ? " on" : "") + '" data-ptab="coding">Option B · Coding Agent Accounts</button>' +
        '<button type="button" class="ob-tab' + (d.providerTab === "free" ? " on" : "") + '" data-ptab="free">Option C · Free Models Catalog</button>' +
        '<button type="button" class="ob-tab' + (d.providerTab === "simulation" ? " on" : "") + '" data-ptab="simulation">Demo / Local Simulation</button>' +
      "</div>" +
      '<div id="ob-prov-slot"></div>';

    host.querySelector("#ob-toggle-free").onclick = async () => {
      const next = !pv.freeOnly;
      try {
        if (next && (!pv.freeCatalog || !pv.freeCatalog.length)) {
          await A.api("/api/providers/free-models?refresh=1");
        }
        const nextDefault = next
          ? (pv.defaultModel && (pv.freeCatalog || []).some((m) => m.providerId === pv.defaultModel.providerId && m.modelId === pv.defaultModel.modelId)
              ? pv.defaultModel
              : null)
          : pv.defaultModel;
        // Never silently switch an agent to a paid model when toggling free-only.
        const nextAgents = {};
        if (next) {
          for (const [aid, m] of Object.entries(pv.agentModels || {})) {
            if ((pv.freeCatalog || []).some((f) => f.providerId === m.providerId && f.modelId === m.modelId)) {
              nextAgents[aid] = m;
            }
          }
        }
        await A.api("/api/providers/settings", {
          body: {
            mode: next ? "free_only" : (pv.byok.some((b) => b.verified) ? "byok" : "simulation"),
            freeOnly: next,
            defaultModel: nextDefault,
            agentModels: next ? nextAgents : pv.agentModels,
          },
        });
        statusBanner = next
          ? "Free Models Only enabled — paid models hidden and blocked in backend."
          : "Free Models Only disabled — connected provider models restored (no silent switch to paid models).";
        if (next) d.providerTab = "free";
        await render(host, ctx);
      } catch (e) {
        ctx.showError(e.message);
      }
    };

    host.querySelectorAll("[data-ptab]").forEach((btn) => {
      btn.onclick = () => {
        if (pv.freeOnly && btn.dataset.ptab === "byok") {
          ctx.showError("Disable Free Models Only above to configure or select paid BYOK models.");
          return;
        }
        d.providerTab = btn.dataset.ptab;
        ctx.saveDraft();
        render(host, ctx);
      };
    });

    const slot = host.querySelector("#ob-prov-slot");
    if (d.providerTab === "byok") renderByok(slot, host, ctx, pv);
    else if (d.providerTab === "coding") renderCoding(slot, host, ctx, pv);
    else if (d.providerTab === "free") await renderFree(slot, host, ctx, pv);
    else renderSimulation(slot, host, ctx, pv);
  }

  function openByokModal(existing, parentHost, ctx) {
    ctx.openModal(existing ? "Edit Provider" : "Add BYOK Provider", (body) => {
      const headersStr = existing && existing.customHeaders
        ? Object.entries(existing.customHeaders).map(([k, v]) => k + ": " + v).join("\n")
        : "";
      body.innerHTML =
        '<div class="ob-grid-2">' +
          '<div class="ob-field"><label>Protocol</label>' +
            '<select id="bm-kind" class="ob-select">' +
              '<option value="openai">OpenAI-Compatible API</option>' +
              '<option value="anthropic">Anthropic-Compatible API</option>' +
              '<option value="gemini">Google Gemini API</option>' +
            "</select>" +
          "</div>" +
          '<div class="ob-field"><label>Provider Name</label><input id="bm-name" class="ob-input" placeholder="e.g. OpenAI / OpenRouter / Groq"></div>' +
        "</div>" +
        '<div class="ob-field"><label>API Base URL / Endpoint</label><input id="bm-url" class="ob-input" placeholder="https://api.openai.com/v1"></div>' +
        '<div class="ob-field"><label>API Key ' + (existing && existing.hasKey ? '(leave blank to keep existing ' + esc(existing.keyHint) + ')' : '') + '</label>' +
          '<input id="bm-key" class="ob-input" type="password" autocomplete="off" placeholder="sk-...">' +
        "</div>" +
        '<div class="ob-grid-2">' +
          '<div class="ob-field"><label>Default Model Identifier</label><input id="bm-model" class="ob-input" placeholder="e.g. gpt-4o-mini or claude-3-5-sonnet-latest"></div>' +
          '<div class="ob-field" id="bm-ver-wrap"><label>Anthropic API Version</label><input id="bm-ver" class="ob-input" value="2023-06-01"></div>' +
        "</div>" +
        '<div class="ob-field"><label>Custom Headers (optional, one Key: Value per line)</label>' +
          '<textarea id="bm-headers" class="ob-textarea" rows="2" placeholder="HTTP-Referer: https://example.com"></textarea>' +
        "</div>" +
        '<div class="ob-row" style="justify-content:flex-end">' +
          '<button type="button" class="btn primary sm" id="bm-save">Save Provider</button>' +
        "</div>";

      const kindEl = body.querySelector("#bm-kind");
      const urlEl = body.querySelector("#bm-url");
      const nameEl = body.querySelector("#bm-name");
      const keyEl = body.querySelector("#bm-key");
      const modelEl = body.querySelector("#bm-model");
      const verEl = body.querySelector("#bm-ver");
      const hdrEl = body.querySelector("#bm-headers");

      if (existing) {
        kindEl.value = existing.kind || "openai";
        urlEl.value = existing.baseUrl || "";
        nameEl.value = existing.name || "";
        modelEl.value = existing.modelId || "";
        verEl.value = existing.apiVersion || "2023-06-01";
        hdrEl.value = headersStr;
      }

      const syncKindDefaults = () => {
        body.querySelector("#bm-ver-wrap").style.display = kindEl.value === "anthropic" ? "" : "none";
        if (!existing && !urlEl.value) {
          if (kindEl.value === "anthropic") urlEl.value = "https://api.anthropic.com";
          else if (kindEl.value === "gemini") urlEl.value = "https://generativelanguage.googleapis.com/v1beta";
          else urlEl.value = "https://api.openai.com/v1";
        }
      };
      syncKindDefaults();
      kindEl.onchange = syncKindDefaults;

      body.querySelector("#bm-save").onclick = async () => {
        const customHeaders = {};
        hdrEl.value.split("\n").forEach((line) => {
          const idx = line.indexOf(":");
          if (idx > 0) customHeaders[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        });
        try {
          await A.api("/api/providers/byok", {
            body: {
              id: existing ? existing.id : "",
              kind: kindEl.value,
              name: nameEl.value.trim(),
              baseUrl: urlEl.value.trim(),
              apiKey: keyEl.value.trim() || null,
              modelId: modelEl.value.trim(),
              apiVersion: verEl.value.trim(),
              customHeaders,
            },
          });
          ctx.closeModal();
          statusBanner = "Provider saved. Click 'Test & Fetch Models' to verify.";
          await render(parentHost, ctx);
        } catch (e) {
          A.toast(e.message, "err");
        }
      };
    });
  }

  function renderByok(slot, parentHost, ctx, pv) {
    if (pv.freeOnly) {
      slot.innerHTML = '<div class="ob-warn">Free Models Only is active — paid BYOK models are hidden. Disable Free Models Only above to switch to BYOK.</div>';
      return;
    }

    const byok = pv.byok || [];
    let html =
      '<div class="ob-row" style="justify-content:space-between;margin-bottom:12px">' +
        '<span class="ob-hint" style="margin:0">Connect OpenAI-compatible, Anthropic-compatible, or custom API endpoints. Keys are stored in OS credential storage.</span>' +
        '<button type="button" class="btn primary sm" id="ob-add-byok">+ Add Provider</button>' +
      "</div>";

    if (!byok.length) {
      html += '<div class="ob-card"><p class="ob-hint" style="margin:0">No BYOK providers added yet. Click <strong>+ Add Provider</strong> or run <code>scripts/setup-wizard.sh</code> to pre-seed keys.</p></div>';
    } else {
      html += byok.map((p) =>
        '<div class="ob-card">' +
          '<div class="ob-card-head">' +
            '<div><strong>' + esc(p.name) + '</strong> <span class="ob-badge">' + esc(p.kind) + '</span> ' +
              (p.verified ? '<span class="ob-badge ok">Verified ✓</span>' : '<span class="ob-badge warn">Unverified</span>') +
            "</div>" +
            '<div class="ob-row">' +
              '<button type="button" class="btn sm primary" data-test="' + esc(p.id) + '">Test & Fetch Models</button>' +
              '<button type="button" class="btn sm ghost" data-edit="' + esc(p.id) + '">Edit</button>' +
              '<button type="button" class="btn sm danger" data-del="' + esc(p.id) + '">Delete</button>' +
            "</div>" +
          "</div>" +
          '<div class="ob-hint" style="margin:0">Endpoint: <code>' + esc(p.baseUrl) + '</code> · Key: ' + (p.hasKey ? esc(p.keyHint) : "missing") +
            (p.models && p.models.length ? " · " + p.models.length + " models fetched" : "") + "</div>" +
          (p.lastError ? '<div class="ob-error" style="margin-top:8px;margin-bottom:0">' + esc(p.lastError) + "</div>" : "") +
        "</div>"
      ).join("");
    }

    html += renderModelAssignmentHtml(ctx, pv, false);
    slot.innerHTML = html;

    slot.querySelector("#ob-add-byok").onclick = () => openByokModal(null, parentHost, ctx);
    slot.querySelectorAll("[data-edit]").forEach((b) => {
      b.onclick = () => {
        const p = byok.find((x) => x.id === b.dataset.edit);
        if (p) openByokModal(p, parentHost, ctx);
      };
    });
    slot.querySelectorAll("[data-del]").forEach((b) => {
      b.onclick = async () => {
        await A.api("/api/providers/byok/" + encodeURIComponent(b.dataset.del), { method: "DELETE" });
        await render(parentHost, ctx);
      };
    });
    slot.querySelectorAll("[data-test]").forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        b.textContent = "Testing…";
        try {
          const res = await A.api("/api/providers/byok/" + encodeURIComponent(b.dataset.test) + "/test", { method: "POST" });
          const p = byok.find((x) => x.id === b.dataset.test);
          const firstModel = (res.models && res.models[0] && res.models[0].id) || (p && p.modelId);
          if (firstModel) {
            await A.api("/api/providers/settings", {
              body: { mode: "byok", freeOnly: false, defaultModel: { providerId: b.dataset.test, modelId: firstModel } },
            });
          }
          statusBanner = "Connection verified! Fetched " + (res.models ? res.models.length : 0) + " model(s).";
          await render(parentHost, ctx);
        } catch (e) {
          ctx.showError(e.message);
          await render(parentHost, ctx);
        }
      };
    });

    bindModelAssignmentHandlers(slot, parentHost, ctx, pv, false);
  }

  function renderCoding(slot, parentHost, ctx, pv) {
    const cards = pv.codingAgents || [];
    slot.innerHTML =
      '<p class="ob-hint" style="margin-top:0">Connect existing AI coding-agent accounts. Each card strictly separates <strong>Account Authentication</strong>, <strong>Model API Access</strong>, and <strong>Coding-Agent Execution</strong> based on real local & endpoint checks.</p>' +
      '<div class="ob-grid-2">' +
      cards.map((c) =>
        '<div class="ob-card">' +
          '<div class="ob-card-head">' +
            '<div><strong>' + esc(c.name) + "</strong></div>" +
            '<span class="ob-badge ' + (c.accountAuthenticated ? "ok" : c.cliInstalled ? "info" : "") + '">' +
              (c.accountAuthenticated ? "Connected ✓" : c.cliInstalled ? "CLI Installed" : "Disconnected") +
            "</span>" +
          "</div>" +
          '<p class="ob-hint" style="margin-top:0">' + esc(c.description) + "</p>" +
          '<div class="ob-row" style="margin-bottom:8px">' +
            '<span class="ob-badge ' + (c.accountAuthenticated ? "ok" : "") + '">Auth: ' + (c.accountAuthenticated ? "Yes" : "No") + "</span>" +
            '<span class="ob-badge ' + (c.modelApiAccess ? "ok" : "") + '">Model API: ' + (c.modelApiAccess ? "Yes" : "No") + "</span>" +
            '<span class="ob-badge ' + (c.codingExecutionAccess ? "ok" : "") + '">CLI Exec: ' + (c.codingExecutionAccess ? "Yes" : "No") + "</span>" +
          "</div>" +
          '<div class="ob-hint" style="margin-bottom:8px">Method: ' + esc(c.authMethod) + "<br>Setup: <code>" + esc(c.installHint) + "</code></div>" +
          '<div class="ob-row">' +
            '<input class="ob-input" style="flex:1" type="password" data-ckey="' + esc(c.id) + '" placeholder="' + (c.hasKey ? "Key saved (" + esc(c.keyHint) + ")" : "Paste API key / PAT if applicable") + '">' +
            '<button type="button" class="btn sm primary" data-cverify="' + esc(c.id) + '">Verify</button>' +
          "</div>" +
          '<div class="ob-hint" style="margin-bottom:0">' + esc(c.statusNote) + "</div>" +
        "</div>"
      ).join("") +
      "</div>";

    slot.querySelectorAll("[data-cverify]").forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.cverify;
        const keyInp = slot.querySelector('[data-ckey="' + id + '"]');
        btn.disabled = true;
        btn.textContent = "Verifying…";
        try {
          await A.api("/api/providers/coding-agents/" + encodeURIComponent(id) + "/connect", {
            body: { apiKey: keyInp ? keyInp.value.trim() : "" },
          });
          statusBanner = "Verified " + id + ".";
          await render(parentHost, ctx);
        } catch (e) {
          ctx.showError(e.message);
          await render(parentHost, ctx);
        }
      };
    });
  }

  async function renderFree(slot, parentHost, ctx, pv) {
    if (!pv.freeCatalog || !pv.freeCatalog.length) {
      slot.innerHTML = '<div class="ob-card">Fetching live free-model catalogs from Kilo Gateway and OpenCode Zen…</div>';
      try {
        const res = await A.api("/api/providers/free-models?refresh=1");
        freeFetchErrors = res.errors || [];
        pv = await ctx.refreshProviders();
      } catch (e) {
        freeFetchErrors = [e.message];
      }
    }

    const models = pv.freeCatalog || [];
    let html =
      '<div class="ob-row" style="justify-content:space-between;margin-bottom:10px">' +
        '<span class="ob-hint" style="margin:0">Live verified zero-cost models from official catalogs (Kilo AI Gateway, OpenCode Zen, and keyed Google AI Studio free tier). Promotional trials/subscriptions are excluded.</span>' +
        '<button type="button" class="btn sm ghost" id="ob-refresh-free">↻ Refresh Catalog</button>' +
      "</div>";

    if (freeFetchErrors.length) {
      html += '<div class="ob-warn">' + esc(freeFetchErrors.join(" · ")) + "</div>";
    }

    if (!models.length) {
      html += '<div class="ob-card"><p class="ob-hint" style="margin:0">No verified free models could be fetched right now. Check network access or click Refresh.</p></div>';
    } else {
      html += '<div style="max-height:240px;overflow-y:auto;border:1px solid var(--line);border-radius:10px;margin-bottom:14px">' +
        models.map((m) => {
          const isDef = pv.defaultModel && pv.defaultModel.providerId === m.providerId && pv.defaultModel.modelId === m.modelId;
          return (
            '<div class="ob-custom-head" style="border-bottom:1px solid rgba(38,48,74,.5);cursor:default">' +
              '<div>' +
                '<strong>' + esc(m.name || m.modelId) + '</strong> <span class="ob-badge info">' + esc(m.providerName) + "</span> " +
                (m.contextWindow ? '<span class="ob-badge">' + Math.round(m.contextWindow / 1000) + "k ctx</span>" : "") +
                '<div class="ob-hint" style="margin:2px 0 0">' + esc(m.rateLimits) + "</div>" +
              "</div>" +
              '<button type="button" class="btn sm ' + (isDef ? "primary" : "ghost") + '" data-pick-free="' + esc(m.providerId + "::" + m.modelId) + '">' +
                (isDef ? "Default ✓" : "Use as Default") +
              "</button>" +
            "</div>"
          );
        }).join("") +
      "</div>";
    }

    html += renderModelAssignmentHtml(ctx, pv, true);
    slot.innerHTML = html;

    slot.querySelector("#ob-refresh-free").onclick = async () => {
      const res = await A.api("/api/providers/free-models?refresh=1");
      freeFetchErrors = res.errors || [];
      await render(parentHost, ctx);
    };
    slot.querySelectorAll("[data-pick-free]").forEach((btn) => {
      btn.onclick = async () => {
        const [providerId, modelId] = btn.dataset.pickFree.split("::");
        await A.api("/api/providers/settings", {
          body: { mode: "free_only", freeOnly: true, defaultModel: { providerId, modelId } },
        });
        statusBanner = "Selected free model: " + modelId;
        await render(parentHost, ctx);
      };
    });

    bindModelAssignmentHandlers(slot, parentHost, ctx, pv, true);
  }

  function renderSimulation(slot, parentHost, ctx, pv) {
    slot.innerHTML =
      '<div class="ob-card">' +
        '<div class="ob-card-head"><h3>Demo / Local Simulation Mode</h3><span class="ob-badge warn">Simulated Replies · 0 API tokens</span></div>' +
        '<p class="ob-hint">Every agent composes replies locally from its <code>agent.md</code> definition, traits, tone, verbosity, and company purpose. No external API calls or tokens are spent.</p>' +
        '<button type="button" class="btn primary sm" id="ob-use-sim">' + (pv.mode === "simulation" && !pv.freeOnly ? "Active ✓" : "Activate Local Simulation Mode") + "</button>" +
      "</div>";

    slot.querySelector("#ob-use-sim").onclick = async () => {
      await A.api("/api/providers/settings", {
        body: { mode: "simulation", freeOnly: false },
      });
      statusBanner = "Local simulation mode active (0 API tokens).";
      await render(parentHost, ctx);
    };
  }

  function collectAllowedModels(pv, freeOnlyView) {
    const out = [];
    if (freeOnlyView || pv.freeOnly) {
      (pv.freeCatalog || []).forEach((m) => out.push({ providerId: m.providerId, modelId: m.modelId, label: m.providerName + " · " + m.modelId }));
    } else {
      (pv.byok || []).forEach((p) => {
        if (p.models && p.models.length) {
          p.models.forEach((m) => out.push({ providerId: p.id, modelId: m.id, label: p.name + " · " + m.id }));
        } else if (p.modelId) {
          out.push({ providerId: p.id, modelId: p.modelId, label: p.name + " · " + p.modelId });
        }
      });
      (pv.freeCatalog || []).forEach((m) => out.push({ providerId: m.providerId, modelId: m.modelId, label: "[Free] " + m.providerName + " · " + m.modelId }));
    }
    return out;
  }

  function renderModelAssignmentHtml(ctx, pv, freeOnlyView) {
    const allowed = collectAllowedModels(pv, freeOnlyView);
    if (!allowed.length) return "";
    const picked = ctx.draft.picked || [];
    const catalog = A.state.catalog || [];
    const defVal = pv.defaultModel ? pv.defaultModel.providerId + "::" + pv.defaultModel.modelId : "";

    return (
      '<div class="ob-card">' +
        '<div class="ob-card-head"><h3>Model Assignments</h3><span class="ob-hint" style="margin:0">Set a default model or override per agent.</span></div>' +
        '<div class="ob-field"><label>Default Model</label>' +
          '<select id="ob-def-model" class="ob-select">' +
            '<option value="">— Select default model —</option>' +
            allowed.map((m) => {
              const val = m.providerId + "::" + m.modelId;
              return '<option value="' + esc(val) + '"' + (val === defVal ? " selected" : "") + ">" + esc(m.label) + "</option>";
            }).join("") +
          "</select>" +
        "</div>" +
        (picked.length
          ? '<div class="ob-grid-2">' + picked.map((aid) => {
              const ag = catalog.find((x) => x.id === aid);
              const custom = ctx.draft.custom[aid] || {};
              const cur = pv.agentModels && pv.agentModels[aid];
              const curVal = cur ? cur.providerId + "::" + cur.modelId : "";
              return (
                '<div class="ob-field" style="margin-bottom:6px"><label>' + esc((custom.displayName || (ag && ag.name) || aid)) + "</label>" +
                  '<select class="ob-select ob-agent-model" data-aid="' + esc(aid) + '">' +
                    '<option value="">Use Default</option>' +
                    allowed.map((m) => {
                      const val = m.providerId + "::" + m.modelId;
                      return '<option value="' + esc(val) + '"' + (val === curVal ? " selected" : "") + ">" + esc(m.label) + "</option>";
                    }).join("") +
                  "</select>" +
                "</div>"
              );
            }).join("") + "</div>"
          : "") +
      "</div>"
    );
  }

  function bindModelAssignmentHandlers(slot, parentHost, ctx, pv, freeOnlyView) {
    const defSel = slot.querySelector("#ob-def-model");
    if (defSel) {
      defSel.onchange = async () => {
        const v = defSel.value;
        const defaultModel = v ? { providerId: v.split("::")[0], modelId: v.split("::")[1] } : null;
        await A.api("/api/providers/settings", {
          body: {
            mode: (freeOnlyView || pv.freeOnly) ? "free_only" : "byok",
            freeOnly: freeOnlyView || pv.freeOnly,
            defaultModel,
          },
        });
        await render(parentHost, ctx);
      };
    }
    slot.querySelectorAll(".ob-agent-model").forEach((sel) => {
      sel.onchange = async () => {
        const nextAgents = Object.assign({}, pv.agentModels || {});
        if (!sel.value) delete nextAgents[sel.dataset.aid];
        else {
          const [providerId, modelId] = sel.value.split("::");
          nextAgents[sel.dataset.aid] = { providerId, modelId };
        }
        await A.api("/api/providers/settings", { body: { agentModels: nextAgents } });
        await render(parentHost, ctx);
      };
    });
  }

  async function validate(ctx) {
    const pv = ctx.getProviders() || (await ctx.refreshProviders());
    if (pv.mode === "simulation" && !pv.freeOnly) return null;
    if (pv.freeOnly && !pv.defaultModel) {
      return "Free Models Only is enabled — select a verified free model as your default (or switch to Demo / Local Simulation Mode).";
    }
    if (pv.mode === "byok" && !pv.defaultModel && !pv.byok.some((b) => b.verified)) {
      return "Test at least one BYOK provider, choose a verified free model, or select Demo / Local Simulation Mode.";
    }
    return null;
  }

  A.OnboardingStages.providers = { render, validate };
})();
