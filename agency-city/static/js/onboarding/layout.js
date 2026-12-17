/* Agency City — Onboarding Layout & Draft State Coordinator */
(function () {
  "use strict";
  const A = window.Agency;
  const DRAFT_KEY = "agency_city_onboarding_draft_v2";

  const STAGES = [
    { id: "company", label: "Company", title: "Stage 1 — Company Setup", sub: "Establish your agency's name, mission, and how your team addresses you." },
    { id: "agents", label: "Workforce", title: "Stage 2 — Build Your AI Workforce", sub: "Inspect and recruit agents dynamically loaded from your agency directory." },
    { id: "providers", label: "Providers", title: "Stage 3 — Connect AI Providers", sub: "Bring your own API keys, connect coding-agent accounts, or run verified free models." },
    { id: "workfolder", label: "Work Folder", title: "Stage 4 — Work Folder", sub: "Choose the sandboxed directory for terminal, files, uploads, and optional GitHub." },
    { id: "tools", label: "Tools", title: "Stage 5 — Tools & Composio", sub: "Equip skills, detected Agent CLIs, MCP servers, and Composio integrations (optional)." },
    { id: "summary", label: "Launch HQ", title: "Final Stage — Initialize Your Agency", sub: "Review your agency configuration and open your virtual headquarters." },
  ];

  const draft = {
    step: 0,
    companyName: "",
    companyDescription: "",
    userName: "",
    picked: [], // ordered array of agent ids
    custom: {}, // id -> { displayName, emoji, color, title, archetype, traits, tone, verbosity, purpose, expanded }
    recommendations: [],
    recommendationsKey: "",
    providerTab: "byok", // "byok" | "coding" | "free" | "simulation"
    workspacePath: "",
    workspaceValidated: null,
    github: { connected: false, username: "", repoFullName: "", remoteUrl: "" },
    tools: {}, // name -> { kind, name, source, enabled }
    composio: { connected: false, keyHint: "", toolkitCount: 0 },
  };

  let namesMeta = null;
  let providersView = null;
  let toolsList = null;

  function loadDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && typeof saved === "object") {
        Object.assign(draft, saved);
        if (!Array.isArray(draft.picked)) draft.picked = [];
        if (!draft.custom || typeof draft.custom !== "object") draft.custom = {};
        if (!draft.tools || typeof draft.tools !== "object") draft.tools = {};
      }
    } catch (e) {
      console.warn("[onboarding] failed to restore draft:", e);
    }
  }

  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch (e) {
      /* ignore storage quota */
    }
  }

  function clearDraft() {
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  async function ensureNamesMeta() {
    if (namesMeta) return namesMeta;
    try {
      namesMeta = await A.api("/api/names");
    } catch {
      namesMeta = { names: ["Bob", "Ada", "Grace"], traits: [], archetypes: [], tones: ["neutral"], verbosity: ["brief", "normal", "detailed"] };
    }
    return namesMeta;
  }

  async function refreshProviders() {
    providersView = await A.api("/api/providers");
    return providersView;
  }

  async function refreshTools() {
    toolsList = await A.api("/api/skills");
    A.state.skills = toolsList;
    return toolsList;
  }

  function stageModules() {
    return window.Agency.OnboardingStages || {};
  }

  function renderStepper() {
    const host = document.getElementById("wizard-stepper");
    if (!host) return;
    host.innerHTML = "";
    STAGES.forEach((s, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wizard-step-tab" + (idx === draft.step ? " active" : idx < draft.step ? " done" : "");
      btn.innerHTML = '<span class="bar"></span><span class="lbl"></span>';
      btn.querySelector(".lbl").textContent = (idx < 5 ? (idx + 1) + ". " : "") + s.label;
      btn.onclick = () => {
        if (idx <= draft.step) goStep(idx);
      };
      host.appendChild(btn);
    });
  }

  function showError(msg) {
    const errEl = document.getElementById("wizard-error");
    if (!errEl) return;
    if (!msg) {
      errEl.textContent = "";
      errEl.classList.add("hidden");
    } else {
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
    }
  }

  async function goStep(idx) {
    draft.step = Math.max(0, Math.min(STAGES.length - 1, idx));
    saveDraft();
    showError("");

    const st = STAGES[draft.step];
    document.getElementById("wizard-title").textContent = st.title;
    document.getElementById("wizard-sub").textContent = st.sub;
    document.getElementById("wizard-stage-pill").textContent =
      draft.step < 5 ? "Stage " + (draft.step + 1) + " of 5" : "Final Confirmation";

    renderStepper();

    const backBtn = document.getElementById("btn-back");
    const nextBtn = document.getElementById("btn-next");
    const skipBtn = document.getElementById("btn-skip");
    const finishBtn = document.getElementById("btn-finish");

    backBtn.style.visibility = draft.step === 0 ? "hidden" : "visible";
    nextBtn.classList.toggle("hidden", draft.step === STAGES.length - 1);
    finishBtn.classList.toggle("hidden", draft.step !== STAGES.length - 1);
    skipBtn.classList.toggle("hidden", draft.step !== 4);

    const body = document.getElementById("wizard-body");
    body.innerHTML = '<div class="ob-hint" style="padding:18px 4px">Loading stage…</div>';
    const mod = stageModules()[st.id];
    if (mod && mod.render) {
      await mod.render(body, ctx);
    }
  }

  async function handleNext() {
    showError("");
    const st = STAGES[draft.step];
    const mod = stageModules()[st.id];
    if (mod && mod.validate) {
      const err = await mod.validate(ctx);
      if (err) {
        showError(err);
        return;
      }
    }
    saveDraft();
    await goStep(draft.step + 1);
  }

  function openModal(title, renderBodyFn) {
    closeModal();
    const wrap = document.createElement("div");
    wrap.className = "ob-modal-backdrop";
    wrap.id = "ob-modal-backdrop";
    wrap.innerHTML =
      '<div class="ob-modal"><div class="ob-card-head"><h3></h3><button type="button" class="btn ghost sm" id="ob-modal-close">✕</button></div><div id="ob-modal-body"></div></div>';
    wrap.querySelector("h3").textContent = title;
    wrap.querySelector("#ob-modal-close").onclick = closeModal;
    wrap.onclick = (e) => {
      if (e.target === wrap) closeModal();
    };
    document.body.appendChild(wrap);
    renderBodyFn(wrap.querySelector("#ob-modal-body"));
  }

  function closeModal() {
    const existing = document.getElementById("ob-modal-backdrop");
    if (existing) existing.remove();
  }

  const ctx = {
    draft,
    saveDraft,
    clearDraft,
    showError,
    goStep,
    ensureNamesMeta,
    getProviders: () => providersView,
    refreshProviders,
    getTools: () => toolsList,
    refreshTools,
    openModal,
    closeModal,
  };

  function startWizard(opts = {}) {
    loadDraft();
    if (!draft.workspacePath) {
      draft.workspacePath = A.state.workspaceRoot || "";
    }
    if (opts.fromReset && A.state.config) {
      const c = A.state.config;
      draft.companyName = c.companyName || "";
      draft.companyDescription = c.purpose || "";
      draft.userName = c.userName || "";
      draft.workspacePath = c.workspacePath || A.state.workspaceRoot || "";
      draft.picked = (c.agents || []).map((a) => a.id);
      draft.custom = {};
      (c.agents || []).forEach((a) => {
        draft.custom[a.id] = {
          displayName: a.displayName || "",
          emoji: a.emoji || "",
          color: a.color || "",
          title: (a.profile && a.profile.title) || "",
          archetype: (a.profile && a.profile.archetype) || "",
          traits: (a.profile && Array.isArray(a.profile.traits) && a.profile.traits.slice()) || [],
          tone: (a.profile && a.profile.tone) || "",
          verbosity: (a.profile && a.profile.verbosity) || "",
          greeting: (a.profile && a.profile.greeting) || "",
          catchphrase: (a.profile && a.profile.catchphrase) || "",
          purpose: (a.profile && a.profile.purpose) || "",
          expanded: false,
        };
      });
      draft.tools = {};
      (c.extensions || []).forEach((e) => {
        if (e && e.name && e.enabled !== false) {
          draft.tools[e.name] = { kind: e.kind || "skill", name: e.name, source: e.source || "", enabled: true };
        }
      });
      draft.step = 0;
      saveDraft();
    }

    document.getElementById("onboarding").classList.remove("hidden");
    document.getElementById("app").classList.add("hidden");
    goStep(draft.step || 0);
  }

  document.addEventListener("DOMContentLoaded", () => {
    const back = document.getElementById("btn-back");
    const next = document.getElementById("btn-next");
    const skip = document.getElementById("btn-skip");
    const finish = document.getElementById("btn-finish");
    const settingsBtn = document.getElementById("btn-settings");

    if (back) back.onclick = () => goStep(draft.step - 1);
    if (next) next.onclick = handleNext;
    if (skip) skip.onclick = () => goStep(draft.step + 1);
    if (finish) {
      finish.onclick = async () => {
        const mod = stageModules().summary;
        if (mod && mod.initialize) await mod.initialize(ctx);
      };
    }
    if (settingsBtn) {
      // The gear opens the settings page; the wizard is reachable from there.
      settingsBtn.onclick = () => {
        if (window.Agency.openSettings) window.Agency.openSettings();
      };
    }
  });

  window.Agency.OnboardingStages = window.Agency.OnboardingStages || {};
  window.Agency.OnboardingCtx = ctx;
  window.Agency.startWizard = startWizard;
})();
