/* Agency City — frontend. Vanilla JS, no build step. */

const state = {
  catalog: [],
  config: null,
  onboarded: false,
  agents: new Map(),   // id -> { id, displayName, emoji, color, x, el, homeX, officeX, at: "home"|"office", walkingTo }
  chats: new Map(),    // chatId -> { el, bubble, agentId, text }
  provider: "simulation",
};

const $ = (s) => document.querySelector(s);

/* ---------------- boot ---------------- */

async function boot() {
  const st = await fetch("/api/state").then((r) => r.json());
  state.config = st.config;
  state.onboarded = st.onboarded;
  state.catalog = await fetch("/api/agents").then((r) => r.json());

  if (st.onboarded) {
    enterCity();
  } else {
    startWizard();
  }
  connectWS();
}

/* ---------------- websocket ---------------- */

let ws = null;
function connectWS() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === "agentState") onAgentState(ev.agentId, ev.state);
    else if (ev.type === "chatStart") onChatStart(ev.chatId, ev.agentId);
    else if (ev.type === "chatDelta") onChatDelta(ev.chatId, ev.text);
    else if (ev.type === "chatEnd") onChatEnd(ev.chatId);
  };
  ws.onclose = () => setTimeout(connectWS, 2000);
}

/* ---------------- onboarding wizard ---------------- */

const wizard = {
  step: 0,
  category: null,           // chosen industry id, or "custom"
  picked: new Set(),        // agent ids
  divisionFilter: null,
  search: "",
  names: new Map(),         // id -> { displayName, emoji }
  provider: "simulation",
  appliedCategory: null,    // category whose recommendations are in `picked`
  packs: new Set(),         // suggested extension ids
  customExts: [],           // { kind, name, source }
};

// Industry presets. `agents` are agent ids from the agency repo; anything
// missing from the catalog is dropped, and keyword hits backfill the rest.
const CATEGORIES = [
  {
    id: "software", ic: "💻", label: "Software Company", desc: "Apps, SaaS, web products",
    agents: [
      "engineering-frontend-developer", "engineering-backend-architect",
      "engineering-devops-automator", "engineering-code-reviewer",
      "testing-test-automation-engineer", "product-manager",
    ],
    keywords: ["frontend", "backend", "devops", "code review", "test", "product manager", "software"],
  },
  {
    id: "content", ic: "🎬", label: "Content Creation", desc: "Video, social, posts",
    agents: [
      "marketing-content-creator", "marketing-social-media-strategist",
      "marketing-video-optimization-specialist", "marketing-short-video-editing-coach",
      "design-image-prompt-engineer",
    ],
    keywords: ["content", "social media", "video", "creator", "short video"],
  },
  {
    id: "education", ic: "🎓", label: "Education / Teaching", desc: "Courses, training",
    agents: [
      "corporate-training-designer", "academic-historian",
      "academic-statistician", "academic-psychologist", "research-synthesist",
    ],
    keywords: ["training", "teach", "tutor", "curriculum", "learning"],
  },
  {
    id: "game", ic: "🎮", label: "Game Studio", desc: "Games, levels, worlds",
    agents: [
      "game-designer", "level-designer",
      "narrative-designer", "game-audio-engineer",
      "technical-artist", "economy-designer",
    ],
    keywords: ["game", "level", "narrative", "audio", "artist", "economy"],
  },
  {
    id: "marketing", ic: "📣", label: "Marketing Agency", desc: "Campaigns, growth, brand",
    agents: [
      "marketing-social-media-strategist", "marketing-content-creator",
      "sales-outbound-strategist", "design-ui-designer",
      "product-trend-researcher",
    ],
    keywords: ["marketing", "brand", "seo", "growth", "campaign"],
  },
  {
    id: "data", ic: "📊", label: "Data & AI", desc: "ML, analytics, pipelines",
    agents: [
      "engineering-ai-engineer", "engineering-data-engineer",
      "engineering-data-visualization-engineer", "research-synthesist",
      "academic-statistician",
    ],
    keywords: ["data", "ai", "machine learning", "analytics", "statistic", "visualization"],
  },
  {
    id: "security", ic: "🛡️", label: "Cybersecurity", desc: "Defense, audits, response",
    agents: [
      "security-architect", "security-appsec-engineer",
      "security-penetration-tester", "security-incident-responder",
      "security-compliance-auditor",
    ],
    keywords: ["security", "appsec", "penetration", "incident", "compliance"],
  },
  {
    id: "finance", ic: "💰", label: "Finance / Business", desc: "Books, strategy, CFO work",
    agents: [
      "finance-financial-analyst", "finance-bookkeeper-controller",
      "finance-tax-strategist", "chief-financial-officer",
      "business-strategist",
    ],
    keywords: ["finance", "bookkeep", "tax", "invest", "strategy", "cfo"],
  },
  {
    id: "custom", ic: "✨", label: "Custom", desc: "No recommendations — pick anyone",
    agents: [],
    keywords: [],
  },
];

function recommendedFor(cat) {
  if (!cat || cat.id === "custom") return new Set();
  const out = new Set();
  for (const id of cat.agents) {
    if (state.catalog.some((a) => a.id === id)) out.add(id);
  }
  // backfill by keyword so the crew is never tiny if ids drifted
  for (const kw of cat.keywords) {
    if (out.size >= 6) break;
    for (const a of state.catalog) {
      if (out.size >= 6) break;
      const hay = `${a.name} ${a.description}`.toLowerCase();
      if (!out.has(a.id) && hay.includes(kw.toLowerCase())) out.add(a.id);
    }
  }
  return out;
}

const PROVIDERS = [
  { id: "simulation", label: "Simulation (built-in)", note: "no API key needed — active today" },
  { id: "openai", label: "OpenAI", note: "plugs in later" },
  { id: "anthropic", label: "Anthropic", note: "plugs in later" },
  { id: "mistral", label: "Mistral AI", note: "plugs in later" },
  { id: "google", label: "Google", note: "plugs in later" },
  { id: "openrouter", label: "OpenRouter", note: "plugs in later" },
];

const STEP_TITLES = [
  "Welcome to Agency City",
  "What does your company do?",
  "Who moves in?",
  "Name your residents",
  "And you are…?",
  "The mission",
  "The work site",
  "Extra gear (optional)",
  "Under the hood",
];

// Suggested extensions on the "Extra gear" step. Purely opt-in; everything
// here is stored and only wired up when real providers connect.
const PACKS = [
  { id: "superpowers", ic: "🦸", label: "Superpowers", kind: "skill", desc: "Skill library of power-ups for every agent" },
  { id: "web-search", ic: "🔎", label: "Web Search", kind: "mcp", desc: "Let agents search the live web" },
  { id: "filesystem", ic: "📁", label: "Filesystem", kind: "mcp", desc: "Read/write files in the work folder" },
  { id: "github", ic: "🐙", label: "GitHub", kind: "mcp", desc: "Repos, PRs and issues from chat" },
  { id: "memory", ic: "🧠", label: "Memory", kind: "plugin", desc: "Agents remember between sessions" },
];

function startWizard() {
  $("#onboarding").classList.remove("hidden");
  $("#app").classList.add("hidden");
  renderSteps();
  renderProviderList();
  renderAgentList();
  goStep(0);
}

function renderSteps() {
  $("#wizard-steps").innerHTML = STEP_TITLES.map((_, i) => `<i class="${i <= wizard.step ? "on" : ""}"></i>`).join("");
}

function goStep(i) {
  wizard.step = i;
  document.querySelectorAll(".step").forEach((el) => {
    el.style.display = Number(el.dataset.step) === i ? "" : "none";
  });
  $("#wizard-title").textContent = STEP_TITLES[i];
  renderSteps();
  $("#btn-back").style.visibility = i === 0 ? "hidden" : "visible";
  $("#btn-next").classList.toggle("hidden", i === 8);
  $("#btn-finish").classList.toggle("hidden", i !== 8);
  if (i === 1) renderCategoryList();
  if (i === 2) {
    applyRecommendationIfNeeded();
    renderAgentList();
  }
  if (i === 3) renderNameList();
  if (i === 7) {
    renderPacks();
    renderExtList();
  }
}

function renderCategoryList() {
  const wrap = $("#category-list");
  wrap.innerHTML = "";
  const company = $("#inp-company").value.trim();
  $("#category-label").textContent = company
    ? `What does ${company} do?`
    : "What does your company do?";
  for (const cat of CATEGORIES) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "category-card" + (wizard.category === cat.id ? " on" : "");
    card.innerHTML = `<span class="ic"></span><span class="lb"></span><span class="ds"></span>`;
    card.querySelector(".ic").textContent = cat.ic;
    card.querySelector(".lb").textContent = cat.label;
    card.querySelector(".ds").textContent = cat.desc;
    card.onclick = () => {
      wizard.category = cat.id;
      wrap.querySelectorAll(".category-card").forEach((x) => x.classList.remove("on"));
      card.classList.add("on");
    };
    wrap.appendChild(card);
  }
}

// Entering the picker applies the category's recommendations exactly once,
// so wandering back and forth doesn't wipe the user's manual tweaks.
function applyRecommendationIfNeeded() {
  if (wizard.appliedCategory === wizard.category) return;
  wizard.appliedCategory = wizard.category;
  const cat = CATEGORIES.find((c) => c.id === wizard.category);
  wizard.picked = recommendedFor(cat);
  const banner = $("#recommend-banner");
  if (cat && cat.id !== "custom" && wizard.picked.size > 0) {
    banner.textContent = `⭐ Recommended starter crew for ${cat.label} — preselected below, adjust freely.`;
    banner.classList.remove("hidden");
  } else {
    banner.textContent = "";
    banner.classList.add("hidden");
  }
  updatePickCount();
}

function filteredCatalog() {
  return state.catalog.filter((a) => {
    if (wizard.divisionFilter && a.division !== wizard.divisionFilter) return false;
    if (wizard.search) {
      const q = wizard.search.toLowerCase();
      if (!a.name.toLowerCase().includes(q) && !a.description.toLowerCase().includes(q)) return false;
    }
    return true;
  });
}

function renderAgentList() {
  const list = $("#agent-list");
  list.innerHTML = "";
  for (const a of filteredCatalog()) {
    const row = document.createElement("div");
    row.className = "agent-row" + (wizard.picked.has(a.id) ? " sel" : "");
    row.innerHTML = `<span class="em"></span><span class="nm"></span>
      <span class="ds"></span><span class="dot"></span><span class="tick">✓</span>`;
    row.querySelector(".em").textContent = a.emoji;
    row.querySelector(".nm").textContent = a.name;
    row.querySelector(".ds").textContent = a.description;
    row.querySelector(".dot").style.background = a.divisionColor;
    row.onclick = () => {
      wizard.picked.has(a.id) ? wizard.picked.delete(a.id) : wizard.picked.add(a.id);
      row.classList.toggle("sel");
      updatePickCount();
    };
    list.appendChild(row);
  }
  updatePickCount();
}

function updatePickCount() {
  $("#pick-count").textContent = `${wizard.picked.size} selected`;
  $("#btn-next").disabled = wizard.step === 2 && wizard.picked.size === 0;
}

function renderNameList() {
  const wrap = $("#name-list");
  wrap.innerHTML = "";
  for (const id of wizard.picked) {
    const a = state.catalog.find((x) => x.id === id);
    const cur = wizard.names.get(id) || { displayName: a.name, emoji: a.emoji };
    wizard.names.set(id, cur);
    const row = document.createElement("div");
    row.className = "name-row";
    row.innerHTML = `<input class="em-in" maxlength="4"><input class="nm-in" maxlength="24"><small></small>`;
    const em = row.querySelector(".em-in");
    const nm = row.querySelector(".nm-in");
    em.value = cur.emoji;
    nm.value = cur.displayName;
    row.querySelector("small").textContent = a.divisionLabel;
    em.oninput = () => (cur.emoji = em.value);
    nm.oninput = () => (cur.displayName = nm.value);
    wrap.appendChild(row);
  }
}

function renderPacks() {
  const wrap = $("#pack-list");
  wrap.innerHTML = "";
  for (const p of PACKS) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "pack-card" + (wizard.packs.has(p.id) ? " on" : "");
    card.innerHTML = `<span class="ic"></span><span><span class="lb"></span><span class="ds"></span></span>`;
    card.querySelector(".ic").textContent = p.ic;
    card.querySelector(".lb").textContent = p.label;
    card.querySelector(".ds").textContent = p.desc;
    card.onclick = () => {
      wizard.packs.has(p.id) ? wizard.packs.delete(p.id) : wizard.packs.add(p.id);
      card.classList.toggle("on");
    };
    wrap.appendChild(card);
  }
}

function collectExtensions() {
  const exts = [];
  for (const id of wizard.packs) {
    const p = PACKS.find((x) => x.id === id);
    if (p) exts.push({ kind: p.kind, name: p.label, source: "" });
  }
  for (const e of wizard.customExts) exts.push({ ...e });
  return exts;
}

function renderExtList() {
  const wrap = $("#ext-list");
  wrap.innerHTML = "";
  for (const e of collectExtensions()) {
    const row = document.createElement("div");
    row.className = "ext-row";
    row.innerHTML = `<span class="k"></span><span class="nm"></span><span class="src"></span>`;
    row.querySelector(".k").textContent = e.kind;
    row.querySelector(".nm").textContent = e.name;
    row.querySelector(".src").textContent = e.source || "";
    wrap.appendChild(row);
  }
}

function renderProviderList() {
  const wrap = $("#provider-list");
  wrap.innerHTML = "";
  for (const p of PROVIDERS) {
    const el = document.createElement("div");
    el.className = "provider-opt" + (p.id === wizard.provider ? " on" : "");
    el.innerHTML = `<span></span><small></small>`;
    el.children[0].textContent = p.label;
    el.children[1].textContent = p.note;
    el.onclick = () => {
      wizard.provider = p.id;
      wrap.querySelectorAll(".provider-opt").forEach((x) => x.classList.remove("on"));
      el.classList.add("on");
    };
    wrap.appendChild(el);
  }
}

async function finishWizard() {
  const payload = {
    companyName: $("#inp-company").value.trim(),
    userName: $("#inp-user").value.trim(),
    purpose: $("#inp-purpose").value.trim(),
    provider: wizard.provider,
    category: wizard.category || "custom",
    workspacePath: $("#inp-folder").value.trim(),
    extensions: collectExtensions(),
    agents: [...wizard.picked].map((id) => {
      const n = wizard.names.get(id) || {};
      return { id, displayName: n.displayName || "", emoji: n.emoji || "" };
    }),
  };
  const res = await fetch("/api/onboarding", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    alert(await res.text());
    return;
  }
  state.config = await (await fetch("/api/state")).json().then((s) => s.config);
  $("#onboarding").classList.add("hidden");
  enterCity();
}

$("#btn-next").onclick = () => {
  if (wizard.step === 0 && !$("#inp-company").value.trim()) {
    $("#inp-company").focus();
    return;
  }
  if (wizard.step === 1 && !wizard.category) {
    $("#category-list").classList.add("shake");
    setTimeout(() => $("#category-list").classList.remove("shake"), 400);
    return;
  }
  goStep(Math.min(wizard.step + 1, 8));
};
$("#btn-back").onclick = () => goStep(Math.max(wizard.step - 1, 0));
$("#btn-finish").onclick = finishWizard;
$("#inp-search").oninput = (e) => {
  wizard.search = e.target.value;
  renderAgentList();
};
$("#inp-company").addEventListener("keydown", (e) => e.key === "Enter" && $("#btn-next").click());
$("#inp-user").addEventListener("keydown", (e) => e.key === "Enter" && $("#btn-next").click());

/* ---------------- city ---------------- */

function setNight(on) {
  state.night = on;
  $("#city").classList.toggle("night", on);
  $("#btn-night").textContent = on ? "☀️" : "🌙";
}

$("#btn-night").onclick = () => setNight(!state.night);

function enterCity() {
  $("#app").classList.remove("hidden");
  $("#chat-company").textContent = state.config.companyName;
  $("#chat-provider").textContent =
    state.config.provider === "simulation" ? "simulation mode" : `${state.config.provider} (simulation fallback)`;
  $("#city-greeting").textContent = `Welcome to ${state.config.companyName}`;
  $("#chat-folder").textContent = state.config.workspacePath
    ? `📁 ${state.config.workspacePath}` : "";
  const extCount = (state.config.extensions || []).length;
  $("#chat-ext").textContent = extCount ? `🧩 ${extCount} extra${extCount > 1 ? "s" : ""}` : "";
  const h = new Date().getHours();
  setNight(h >= 19 || h < 6); // follow the real clock until toggled
  buildCity();
  addSystemMessage(
    `Welcome back, ${state.config.user_name ?? state.config.userName}. Type a message — I'll route it to the right agent — or @mention someone by name. You can also click a house.`
  );
}

function makeTree(x, scale) {
  const t = document.createElement("div");
  t.className = "tree";
  t.style.left = x + "px";
  t.style.transform = `scale(${scale || 1})`;
  t.style.transformOrigin = "bottom center";
  t.innerHTML = `<i class="fol f2"></i><i class="fol f1"></i><i class="fol f3"></i><i class="trunk"></i>`;
  return t;
}

function makeStreetlight(x) {
  const s = document.createElement("div");
  s.className = "streetlight";
  s.style.left = x + "px";
  s.innerHTML = `<i class="pole"></i><i class="arm"></i><i class="lamp"></i>`;
  return s;
}

function makeCar(x, color, flip) {
  const c = document.createElement("div");
  c.className = "car" + (flip ? " flip" : "");
  c.style.left = x + "px";
  c.style.setProperty("--cc", color);
  c.innerHTML = `<i class="bd"></i><i class="cab"></i><i class="whl w1"></i><i class="whl w2"></i>`;
  return c;
}

function buildCity() {
  const bwrap = $("#buildings");
  const cwrap = $("#chars");
  const pwrap = $("#props");
  const fwrap = $("#fireflies");
  bwrap.innerHTML = "";
  cwrap.innerHTML = "";
  pwrap.innerHTML = "";
  fwrap.innerHTML = "";
  state.agents.clear();

  const cityW = $("#city").clientWidth;
  const n = state.config.agents.length;
  const HOUSE_W = 96;
  const GAP = 64;
  const hqW = 280;
  const totalHousesW = n * HOUSE_W + Math.max(0, n - 1) * GAP;
  const leftMargin = Math.max(48, (cityW - totalHousesW - hqW - 110) / 2);
  const hqX = leftMargin + totalHousesW + 80;

  /* --- street props --- */
  const cross = document.createElement("div");
  cross.className = "crosswalk";
  cross.style.left = (hqX - 30) + "px";
  pwrap.appendChild(cross);

  for (let i = 0; i <= n; i++) {
    const tx = Math.max(10, leftMargin - 52 + i * (HOUSE_W + GAP));
    pwrap.appendChild(makeTree(tx, 0.8 + ((i * 37) % 30) / 100));
  }
  for (let i = 0; i < n; i++) {
    const lx = leftMargin + i * (HOUSE_W + GAP) + HOUSE_W + GAP / 2 - 15;
    pwrap.appendChild(makeStreetlight(lx));
  }
  pwrap.appendChild(makeCar(Math.max(20, leftMargin * 0.4), "#b8443c"));
  pwrap.appendChild(makeCar(Math.max(110, leftMargin * 0.4 + 100), "#3f6ad1", true));

  /* --- fireflies (visible at night) --- */
  for (let i = 0; i < 9; i++) {
    const f = document.createElement("i");
    f.className = "firefly";
    f.style.left = 8 + ((i * 53) % 84) + "%";
    f.style.top = 60 + ((i * 29) % 14) + "%";
    f.style.animationDelay = -(i * 1.7) + "s";
    f.style.animationDuration = 9 + (i % 4) * 2 + "s";
    fwrap.appendChild(f);
  }

  /* --- HQ --- */
  const hq = document.createElement("div");
  hq.className = "hq";
  hq.style.left = hqX + "px";
  hq.innerHTML = `
    <div class="hshadow"></div>
    <div class="antenna"></div>
    <div class="tower">
      <div class="roofline"></div>
      <div class="hvac"></div>
      <div class="hvac h2"></div>
      <div class="glass"></div>
      <div class="awning"></div>
      <div class="entrance"></div>
    </div>
    <div class="steps"></div>
    <div class="plate"></div>`;
  hq.querySelector(".plate").textContent = `${state.config.companyName} HQ`;
  hq.onclick = () => focusComposer("All hands —");
  bwrap.appendChild(hq);

  /* --- houses + residents --- */
  state.config.agents.forEach((a, i) => {
    const x = leftMargin + i * (HOUSE_W + GAP);
    const house = document.createElement("div");
    house.className = "house" + (i % 2 === 0 ? " lit" : "");
    house.style.left = x + "px";
    house.style.setProperty("--c", a.color);
    house.innerHTML = `
      <div class="sign"></div>
      <div class="hshadow"></div>
      <div class="chimney"><i></i><i></i><i></i></div>
      <div class="roof"></div>
      <div class="walls">
        <div class="win"></div>
        <div class="door"><i></i></div>
        <div class="win"></div>
      </div>`;
    house.querySelector(".sign").textContent = `${a.emoji} ${a.displayName}`;
    house.onclick = () => focusComposer(`@${a.displayName.replace(/\s+/g, "")} `);
    bwrap.appendChild(house);

    const ch = document.createElement("div");
    ch.className = "char";
    ch.style.setProperty("--c", a.color);
    ch.style.left = x + HOUSE_W / 2 + "px";
    ch.style.bottom = `calc(22% + 14px)`;
    ch.innerHTML = `
      <div class="badge"></div>
      <div class="head"></div>
      <div class="torso"></div>
      <div class="legs"><i></i><i></i></div>
      <div class="bubble"></div>`;
    ch.querySelector(".head").textContent = a.emoji;
    cwrap.appendChild(ch);

    state.agents.set(a.id, {
      ...a,
      el: ch,
      homeX: x + HOUSE_W / 2,
      officeX: hqX + hqW / 2 - 24 + (i % 3) * 18,
      at: "home",
      walkToken: 0,
    });
  });

  // stars for night mode
  const stars = $("#stars");
  stars.innerHTML = "";
  for (let i = 0; i < 70; i++) {
    const s = document.createElement("i");
    s.style.left = Math.random() * 100 + "%";
    s.style.top = Math.random() * 100 + "%";
    s.style.animationDelay = Math.random() * 3 + "s";
    stars.appendChild(s);
  }
}

/* -------- movement -------- */

function walkTo(agent, targetX, done) {
  const el = agent.el;
  agent.walkToken++;
  const token = agent.walkToken;
  const startX = parseFloat(el.style.left);
  const dist = Math.abs(targetX - startX);
  const speed = 55; // px per second
  const dur = Math.max(600, (dist / speed) * 1000);
  el.classList.add("walking");
  const t0 = performance.now();
  function frame(t) {
    if (token !== agent.walkToken) return; // superseded
    const p = Math.min(1, (t - t0) / dur);
    el.style.left = startX + (targetX - startX) * p + "px";
    if (p < 1) requestAnimationFrame(frame);
    else {
      el.classList.remove("walking");
      done && done();
    }
  }
  requestAnimationFrame(frame);
}

function setBubble(agent, text, sticky = false) {
  const b = agent.el.querySelector(".bubble");
  if (!text) {
    b.classList.remove("show");
    return;
  }
  b.textContent = text;
  b.classList.add("show");
  if (!sticky) setTimeout(() => b.classList.remove("show"), 3500);
}

function onAgentState(agentId, st) {
  const a = state.agents.get(agentId);
  if (!a) return;
  if (st === "walking") {
    if (a.at === "home") {
      a.at = "commuting";
      setBubble(a, "🚶 on my way to HQ", true);
      walkTo(a, a.officeX, () => {
        a.at = "office";
        setBubble(a, null);
      });
    }
  } else if (st === "working") {
    a.at = "office";
    a.el.classList.add("working");
    setBubble(a, "💼 working…", true);
    document.querySelector(".hq").classList.add("lit");
    a.el.classList.remove("walking");
  } else if (st === "walkingHome") {
    a.el.classList.remove("working");
    setBubble(a, "🏠 heading home", true);
    walkTo(a, a.homeX, () => {
      a.at = "home";
      setBubble(a, null);
    });
    if (![...state.agents.values()].some((x) => x.el.classList.contains("working"))) {
      document.querySelector(".hq").classList.remove("lit");
    }
  } else if (st === "home") {
    a.at = "home";
    a.el.classList.remove("working");
    setBubble(a, null);
  }
}

/* ---------------- chat ---------------- */

function addSystemMessage(text) {
  const m = document.createElement("div");
  m.className = "msg system";
  m.style.cssText = "align-self:center;text-align:center;color:var(--muted);font-size:12.5px;max-width:100%;";
  m.textContent = text;
  $("#messages").appendChild(m);
  scrollChat();
}

function scrollChat() {
  const box = $("#messages");
  box.scrollTop = box.scrollHeight;
}

function focusComposer(prefill) {
  const inp = $("#inp-message");
  inp.value = prefill;
  inp.focus();
}

async function sendMessage() {
  const inp = $("#inp-message");
  const text = inp.value.trim();
  if (!text) return;
  inp.value = "";
  const m = document.createElement("div");
  m.className = "msg user";
  m.innerHTML = `<div class="who">You</div><div class="bubble"></div>`;
  m.querySelector(".bubble").textContent = text;
  $("#messages").appendChild(m);
  scrollChat();

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text }),
    });
    if (!res.ok) {
      addSystemMessage(await res.text());
      return;
    }
    const { chatId, agentIds } = await res.json();
    // pre-create bubbles with a "calling" status until chatStart arrives
    for (const id of agentIds) {
      const a = state.agents.get(id);
      const el = document.createElement("div");
      el.className = "msg agent";
      el.innerHTML = `<div class="who"></div><div class="bubble"><span class="status">📞 calling…</span></div>`;
      el.querySelector(".who").textContent = a ? `${a.emoji} ${a.displayName}` : id;
      $("#messages").appendChild(el);
      scrollChat();
      state.chats.set(chatId, { el, bubble: el.querySelector(".bubble"), text: "", done: false });
    }
  } catch (e) {
    addSystemMessage("Could not reach the server: " + e.message);
  }
}

function onChatStart(chatId, agentId) {
  const c = state.chats.get(chatId);
  if (!c) return;
  const a = state.agents.get(agentId);
  if (a) c.el.querySelector(".who").textContent = `${a.emoji} ${a.displayName}`;
  c.bubble.innerHTML = `<span class="cursor"></span>`;
  c.text = "";
}

function onChatDelta(chatId, text) {
  const c = state.chats.get(chatId);
  if (!c) return;
  c.text += text;
  c.bubble.textContent = c.text;
  const cur = document.createElement("span");
  cur.className = "cursor";
  c.bubble.appendChild(cur);
  scrollChat();
}

function onChatEnd(chatId) {
  const c = state.chats.get(chatId);
  if (!c) return;
  c.bubble.textContent = c.text;
  c.done = true;
  scrollChat();
}

$("#btn-send").onclick = sendMessage;

/* ---------------- @mention autocomplete ---------------- */

const mention = { open: false, items: [], hl: 0 };

const mentionPopup = $("#mention-popup");
const messageInput = $("#inp-message");

function normName(s) {
  return s.toLowerCase().replace(/[\s\-_.]/g, "");
}

// Find the @token the caret is inside, e.g. "call @fro|" -> "fro"
function activeMentionQuery() {
  const pos = messageInput.selectionStart ?? messageInput.value.length;
  const before = messageInput.value.slice(0, pos);
  const m = before.match(/(^|\s)@([\w\-_]*)$/);
  return m ? { start: pos - m[2].length - 1, query: m[2].toLowerCase() } : null;
}

function updateMentionPopup() {
  const hit = activeMentionQuery();
  if (!hit) {
    closeMentionPopup();
    return;
  }
  const agents = state.config ? state.config.agents : [];
  const q = normName(hit.query);
  const items = agents.filter((a) => {
    const n = normName(a.displayName);
    return q === "" || n.startsWith(q) || n.includes(q);
  });
  if (!items.length) {
    mention.open = true;
    mention.items = [];
    mention.hl = 0;
    mentionPopup.innerHTML = `<div class="mention-empty">No one on the roster matches “${hit.query}”</div>`;
    mentionPopup.classList.remove("hidden");
    return;
  }
  mention.open = true;
  mention.items = items;
  mention.hitStart = hit.start;
  mention.queryLen = hit.query.length;
  mention.hl = 0;
  mentionPopup.innerHTML = "";
  items.forEach((a, i) => {
    const el = document.createElement("div");
    el.className = "mention-item" + (i === 0 ? " hl" : "");
    el.innerHTML = `<span class="em"></span><span class="nm"></span><span class="rl"></span>`;
    el.querySelector(".em").textContent = a.emoji;
    el.querySelector(".nm").textContent = a.displayName;
    el.querySelector(".rl").textContent = a.divisionLabel;
    el.onmousedown = (e) => {
      e.preventDefault(); // keep input focus
      pickMention(a);
    };
    mentionPopup.appendChild(el);
  });
  mentionPopup.classList.remove("hidden");
}

function closeMentionPopup() {
  mention.open = false;
  mention.items = [];
  mentionPopup.classList.add("hidden");
}

function highlightMention() {
  mentionPopup.querySelectorAll(".mention-item").forEach((el, i) => {
    el.classList.toggle("hl", i === mention.hl);
    if (i === mention.hl) el.scrollIntoView({ block: "nearest" });
  });
}

function pickMention(agent) {
  const pos = messageInput.selectionStart ?? messageInput.value.length;
  const before = messageInput.value.slice(0, pos);
  const after = messageInput.value.slice(pos);
  // strip the partial @token, insert the full mention (no spaces — matches
  // how the backend resolves @mentions)
  const trimmed = before.replace(/@([\w\-_]*)$/, "");
  messageInput.value = trimmed + "@" + agent.displayName.replace(/\s+/g, "") + " " + after;
  closeMentionPopup();
  messageInput.focus();
  const caret = (trimmed + "@" + agent.displayName.replace(/\s+/g, "") + " ").length;
  messageInput.setSelectionRange(caret, caret);
}

messageInput.addEventListener("input", updateMentionPopup);
messageInput.addEventListener("click", updateMentionPopup);

messageInput.addEventListener("keydown", (e) => {
  if (mention.open && mention.items.length) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      mention.hl = (mention.hl + 1) % mention.items.length;
      highlightMention();
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      mention.hl = (mention.hl - 1 + mention.items.length) % mention.items.length;
      highlightMention();
      return;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      pickMention(mention.items[mention.hl]);
      return;
    }
    if (e.key === "Escape") {
      closeMentionPopup();
      return;
    }
  }
  if (e.key === "Enter") sendMessage();
});

$("#ext-add").onclick = () => {
  const name = $("#ext-name").value.trim();
  if (!name) {
    $("#ext-name").focus();
    return;
  }
  wizard.customExts.push({
    kind: $("#ext-kind").value,
    name,
    source: $("#ext-source").value.trim(),
  });
  $("#ext-name").value = "";
  $("#ext-source").value = "";
  renderExtList();
};

document.addEventListener("click", (e) => {
  if (!mentionPopup.contains(e.target) && e.target !== messageInput) closeMentionPopup();
});

/* ---------------- reset / re-onboard ---------------- */

$("#btn-reset").onclick = async () => {
  if (!confirm("Redo onboarding? Your current company, agents and names will be replaced.")) return;
  // reuse the wizard with existing values prefilled
  state.onboarded = false;
  startWizard();
  if (state.config) {
    $("#inp-company").value = state.config.companyName;
    $("#inp-user").value = state.config.userName;
    $("#inp-purpose").value = state.config.purpose;
    $("#inp-folder").value = state.config.workspacePath || "";
    wizard.provider = state.config.provider;
    renderProviderList();
    wizard.packs = new Set();
    wizard.customExts = [];
    for (const e of state.config.extensions || []) {
      const pack = PACKS.find((p) => p.label === e.name);
      if (pack) wizard.packs.add(pack.id);
      else wizard.customExts.push({ kind: e.kind, name: e.name, source: e.source || "" });
    }
    wizard.category = state.config.category || "custom";
    wizard.appliedCategory = wizard.category; // don't re-recommend over saved picks
    wizard.picked = new Set(state.config.agents.map((a) => a.id));
    for (const a of state.config.agents) {
      wizard.names.set(a.id, { displayName: a.displayName, emoji: a.emoji });
    }
  }
};

window.addEventListener("resize", () => {
  if (state.onboarded) buildCity();
});

boot();
