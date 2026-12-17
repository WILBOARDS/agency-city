/* Agency City — the city scene: buildings, residents, movement. */
(function () {
  "use strict";
  const A = window.Agency;
  const $ = (s) => document.querySelector(s);
  const chars = new Map();   // id -> { el, homeX, officeX, at }
  let tickerTimer = null;

  const reduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

  function setNight(on) {
    A.state.night = on;
    const city = $("#city");
    if (city) city.classList.toggle("night", on);
    const btn = $("#btn-night");
    if (btn) {
      const label = on ? "Switch to day" : "Switch to night";
      btn.textContent = on ? "☀️" : "🌙";
      btn.title = label;
      btn.setAttribute("aria-label", label);
    }
  }

  // Houses and HQ are clickable scenery. Give them button semantics so they
  // can be reached and used from the keyboard and named for a screen reader.
  function makeActionable(el, key, label, activate) {
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.setAttribute("aria-label", label);
    el.dataset.cityKey = key;
    el.onclick = activate;
    el.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activate();
      }
    };
  }

  function ticker(text) {
    const el = $("#city-ticker");
    if (!el) return;
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(tickerTimer);
    tickerTimer = setTimeout(() => el.classList.remove("show"), 4200);
  }

  function enterCity() {
    const cfg = A.state.config;
    if (!cfg) return;
    $("#app").classList.remove("hidden");
    $("#onboarding").classList.add("hidden");
    $("#chat-company").textContent = cfg.companyName;
    $("#chat-provider").textContent = A.state.providerSummary || cfg.provider || "Local simulation — 0 API tokens";
    $("#city-greeting").textContent = "Welcome to " + cfg.companyName;
    $("#chat-folder").textContent = A.state.workspaceRoot ? "📁 " + A.state.workspaceRoot : "";
    const h = new Date().getHours();
    setNight(h >= 19 || h < 6);
    buildCity();
    A.bus.emit("city:entered");
  }

  function makeTree(x, scale) {
    const t = document.createElement("div");
    t.className = "tree";
    t.style.left = x + "px";
    t.style.transform = "scale(" + (scale || 1) + ")";
    t.style.transformOrigin = "bottom center";
    t.innerHTML = '<i class="fol f2"></i><i class="fol f1"></i><i class="fol f3"></i><i class="trunk"></i>';
    return t;
  }

  function makeStreetlight(x) {
    const s = document.createElement("div");
    s.className = "streetlight";
    s.style.left = x + "px";
    s.innerHTML = '<i class="pole"></i><i class="arm"></i><i class="lamp"></i>';
    return s;
  }

  function makeCar(x, color, flip) {
    const c = document.createElement("div");
    c.className = "car" + (flip ? " flip" : "");
    c.style.left = x + "px";
    c.style.setProperty("--cc", color);
    c.innerHTML = '<i class="bd"></i><i class="cab"></i><i class="whl w1"></i><i class="whl w2"></i>';
    return c;
  }

  function buildCity() {
    const bwrap = $("#buildings");
    const cwrap = $("#chars");
    const pwrap = $("#props");
    const fwrap = $("#fireflies");
    if (!bwrap) return;
    // The street is rebuilt on every resize; keep keyboard focus on the same house.
    const focused = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.cityKey : null;
    bwrap.innerHTML = "";
    cwrap.innerHTML = "";
    pwrap.innerHTML = "";
    fwrap.innerHTML = "";
    chars.clear();

    const cfg = A.state.config;
    const crew = A.state.crew.length ? A.state.crew : (cfg.agents || []);
    const cityW = $("#city").clientWidth;
    const n = crew.length;
    const hqW = 280;
    // Shrink the terraces until the whole street — houses plus HQ — fits the
    // column, so HQ never gets pushed off the right edge.
    let HOUSE_W = 96;
    let GAP = 64;
    let totalHousesW = n * HOUSE_W + Math.max(0, n - 1) * GAP;
    const avail = cityW - hqW - 150;
    if (totalHousesW > avail && n > 0) {
      const k = avail / totalHousesW;
      HOUSE_W = Math.max(54, Math.round(HOUSE_W * k));
      GAP = Math.max(20, Math.round(GAP * k));
      totalHousesW = n * HOUSE_W + Math.max(0, n - 1) * GAP;
    }
    // If even the tightened street is wider than the column, shrink the
    // whole street as one piece so HQ stays on screen at any window size.
    const needed = totalHousesW + hqW + 60;
    const scale = needed > cityW ? Math.max(0.4, (cityW - 10) / needed) : 1;
    const leftMargin = scale < 1 ? 10 : Math.max(16, (cityW - needed) / 2);
    const hqX = leftMargin + totalHousesW + 56;
    $("#city").style.setProperty("--street-scale", String(scale));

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

    for (let i = 0; i < 9; i++) {
      const f = document.createElement("i");
      f.className = "firefly";
      f.style.left = 8 + ((i * 53) % 84) + "%";
      f.style.top = 60 + ((i * 29) % 14) + "%";
      f.style.animationDelay = -(i * 1.7) + "s";
      f.style.animationDuration = 9 + (i % 4) * 2 + "s";
      fwrap.appendChild(f);
    }

    const hq = document.createElement("div");
    hq.className = "hq";
    hq.style.left = hqX + "px";
    hq.innerHTML = [
      '<div class="hshadow"></div>', '<div class="antenna"></div>',
      '<div class="tower">', '<div class="roofline"></div>', '<div class="hvac"></div>',
      '<div class="hvac h2"></div>', '<div class="glass"></div>', '<div class="awning"></div>',
      '<div class="entrance"></div>', '</div>', '<div class="steps"></div>', '<div class="plate"></div>',
    ].join("");
    hq.querySelector(".plate").textContent = (cfg.companyName || "Agency") + " HQ";
    makeActionable(hq, "hq", (cfg.companyName || "Agency") + " HQ — message all agents",
      () => A.focusComposer("All hands — "));
    bwrap.appendChild(hq);

    crew.forEach((a, i) => {
      const x = leftMargin + i * (HOUSE_W + GAP);
      const house = document.createElement("div");
      house.className = "house" + (i % 2 === 0 ? " lit" : "");
      house.style.left = x + "px";
      house.style.width = HOUSE_W + "px";
      house.style.setProperty("--c", a.color || "#556");
      house.innerHTML = [
        '<div class="sign"></div>', '<div class="hshadow"></div>',
        '<div class="chimney"><i></i><i></i><i></i></div>', '<div class="roof"></div>',
        '<div class="walls">', '<div class="win"></div>', '<div class="door"><i></i></div>',
        '<div class="win"></div>', '</div>',
      ].join("");
      house.querySelector(".sign").textContent = (a.emoji || "") + " " + (a.displayName || a.id);
      house.title = a.displayName + " — " + (a.title || a.role || "");
      makeActionable(house, a.id, "Message " + (a.displayName || a.id),
        () => A.focusComposer("@" + String(a.displayName || a.id).replace(/\s+/g, "") + " "));
      bwrap.appendChild(house);

      const ch = document.createElement("div");
      ch.className = "char";
      ch.style.setProperty("--c", a.color || "#5b8cff");
      ch.style.left = x + HOUSE_W / 2 + "px";
      ch.style.bottom = "calc(22% + 14px)";
      ch.innerHTML = '<div class="badge"></div><div class="head"></div><div class="torso"></div><div class="legs"><i></i><i></i></div><div class="bubble"></div>';
      ch.querySelector(".head").textContent = a.emoji || "";
      cwrap.appendChild(ch);

      chars.set(a.id, {
        id: a.id, el: ch, displayName: a.displayName || a.id,
        homeX: x + HOUSE_W / 2,
        officeX: hqX + hqW / 2 - 24 + (i % 3) * 18,
        at: "home", walkToken: 0,
      });
    });

    const stars = $("#stars");
    stars.innerHTML = "";
    for (let i = 0; i < 70; i++) {
      const s = document.createElement("i");
      s.style.left = Math.random() * 100 + "%";
      s.style.top = Math.random() * 100 + "%";
      s.style.animationDelay = Math.random() * 3 + "s";
      stars.appendChild(s);
    }

    if (focused) {
      const again = bwrap.querySelector('[data-city-key="' + String(focused).replace(/["\\]/g, "") + '"]');
      if (again) again.focus({ preventScroll: true });
    }
  }

  function walkTo(agent, targetX, done) {
    const el = agent.el;
    agent.walkToken++;
    const token = agent.walkToken;
    const startX = parseFloat(el.style.left) || 0;
    const dist = Math.abs(targetX - startX);
    const speed = 55;
    const dur = Math.max(600, (dist / speed) * 1000);
    if (reduceMotion.matches) {
      // No travelling for people who ask for less motion: the resident moves
      // at once, and the bubble and ticker still say what is happening.
      el.style.left = targetX + "px";
      setTimeout(() => { if (token === agent.walkToken && done) done(); }, 700);
      return;
    }
    el.classList.add("walking");
    const t0 = performance.now();
    function frame(t) {
      if (token !== agent.walkToken) return;
      const p = Math.min(1, (t - t0) / dur);
      el.style.left = startX + (targetX - startX) * p + "px";
      if (p < 1) requestAnimationFrame(frame);
      else { el.classList.remove("walking"); done && done(); }
    }
    requestAnimationFrame(frame);
  }

  function setBubble(agent, text, sticky) {
    const b = agent.el.querySelector(".bubble");
    if (!b) return;
    if (!text) { b.classList.remove("show"); return; }
    b.textContent = text;
    b.classList.add("show");
    if (!sticky) setTimeout(() => b.classList.remove("show"), 3500);
  }

  function onAgentState(agentId, st) {
    const a = chars.get(agentId);
    if (!a) return;
    if (st === "walking") {
      if (a.at === "home") {
        a.at = "commuting";
        setBubble(a, "🚶 on my way to HQ", true);
        ticker(a.displayName + " is heading to HQ");
        walkTo(a, a.officeX, () => { a.at = "office"; setBubble(a, null); });
      }
    } else if (st === "working") {
      a.at = "office";
      a.el.classList.add("working");
      setBubble(a, "💼 working…", true);
      const hq = document.querySelector(".hq");
      if (hq) hq.classList.add("lit");
      a.el.classList.remove("walking");
      ticker(a.displayName + " clocked in at " + ((A.state.config || {}).companyName || "HQ"));
    } else if (st === "walkingHome") {
      a.el.classList.remove("working");
      setBubble(a, "🏠 heading home", true);
      walkTo(a, a.homeX, () => { a.at = "home"; setBubble(a, null); });
      if (![...chars.values()].some((x) => x.el.classList.contains("working"))) {
        const hq = document.querySelector(".hq");
        if (hq) hq.classList.remove("lit");
      }
    } else if (st === "home") {
      a.at = "home";
      a.el.classList.remove("working");
      setBubble(a, null);
    }
  }

  A.bus.on("ws:agentState", (ev) => onAgentState(ev.agentId, ev.state));
  A.bus.on("ws:loopRun", (ev) => {
    const a = A.state.agents.get(ev.agentId);
    ticker("🔁 " + (ev.name || "Loop") + " — " + ((a && a.displayName) || ev.agentId) + " is on it");
  });
  A.bus.on("crew:changed", () => { if (A.state.onboarded) buildCity(); });

  const nightBtn = document.getElementById("btn-night");
  if (nightBtn) nightBtn.onclick = () => setNight(!A.state.night);

  window.addEventListener("resize", () => { if (A.state.onboarded) buildCity(); });

  // The workbench opening or closing changes the city column width without
  // a window resize, so watch the column itself.
  let resizeTimer = null;
  const cityEl = document.getElementById("city");
  if (cityEl && typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => {
      if (!A.state.onboarded) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => buildCity(), 120);
    }).observe(cityEl);
  }
  A.bus.on("layout:changed", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => buildCity(), 140);
  });

  A.enterCity = enterCity;
  A.buildCity = buildCity;
  A.setNight = setNight;
})();
