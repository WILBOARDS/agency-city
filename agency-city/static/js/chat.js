/* Agency City — chat module.
   Owns the transcript (#messages) and the composer (#composer-slot).

   Bubble key = chatId + "::" + agentId.
   One message can call several agents; each (chatId, agentId) pair gets its
   own bubble and its own stream, so two replies never merge.
*/
(function () {
  "use strict";

  const A = window.Agency;
  if (!A) {
    console.error("[agency] chat.js: window.Agency is missing");
    return;
  }

  /* ---------------- state ---------------- */
  const bubbles = new Map();   // "chatId::agentId" -> bubble record
  const notices = new Set();   // loop-notice dedupe keys
  const seenChats = new Set(); // every chat id we have seen (typed + loop fired)
  let attachments = [];        // [{ path, name, size, kind }]
  let skills = [];             // [skill name]
  let menu = null;             // { kind, items, index, meta }
  let dismissed = null;        // { kind, start, query } set when the user hits Escape
  let popKind = null;          // plus | skill | loop | menu

  /* ---------------- dom refs ---------------- */
  let msgs = null, slot = null, composer = null, ta = null, pop = null;
  let chips = null, pathEl = null, fileInput = null;

  /* ---------------- helpers ---------------- */
  function mk(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function wipe(n) {
    while (n && n.firstChild) n.removeChild(n.firstChild);
  }
  /* usage counters: the Rust struct is snake_case, the brief says camelCase */
  function pick(u, camel, snake) {
    if (!u) return 0;
    if (u[camel] !== undefined && u[camel] !== null) return Number(u[camel]) || 0;
    if (u[snake] !== undefined && u[snake] !== null) return Number(u[snake]) || 0;
    return 0;
  }
  function crewById(id) {
    const list = A.state.crew || [];
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    if (A.state.agents && A.state.agents.get) return A.state.agents.get(id) || null;
    return null;
  }
  function agentLabel(id) {
    const c = crewById(id);
    if (!c) return id;
    const nm = c.displayName || c.name || id;
    return c.emoji ? c.emoji + " " + nm : nm;
  }
  function workPath() {
    return A.state.workspacePath || A.state.workspaceRoot || "";
  }

  /* ---------------- transcript ---------------- */
  function scrollBottom() {
    if (msgs) msgs.scrollTop = msgs.scrollHeight;
  }
  function append(node) {
    if (!msgs) return node;
    msgs.appendChild(node);
    scrollBottom();
    return node;
  }
  function userMsg(text) {
    const w = mk("div", "msg user");
    w.appendChild(mk("div", "who", "You"));
    const b = mk("div", "bubble");
    b.textContent = text;
    w.appendChild(b);
    return w;
  }
  function noticeMsg(text) {
    const w = mk("div", "msg notice");
    const b = mk("div", "bubble");
    b.textContent = text;
    w.appendChild(b);
    return w;
  }
  /* small card used by the usage report, /help and /agents */
  function cardMsg(title, rows, foot) {
    const w = mk("div", "msg report");
    const b = mk("div", "bubble");
    const card = mk("div", "rep-card");
    card.appendChild(mk("div", "rep-title", title));
    const grid = mk("div", "rep-grid");
    rows.forEach(function (r) {
      const it = mk("div", "rep-row");
      it.appendChild(mk("span", "rep-k", r[0]));
      it.appendChild(mk("span", "rep-v", r[1]));
      grid.appendChild(it);
    });
    card.appendChild(grid);
    if (foot) card.appendChild(mk("div", "rep-foot", foot));
    b.appendChild(card);
    w.appendChild(b);
    return w;
  }
  /* one bubble per (chatId, agentId) */
  function agentBubble(chatId, agentId) {
    const key = chatId + "::" + agentId;
    let rec = bubbles.get(key);
    if (rec) return rec;
    const w = mk("div", "msg agent");
    w.setAttribute("aria-busy", "true");   // announced once, when the reply is complete
    w.appendChild(mk("div", "who", agentLabel(agentId)));
    const b = mk("div", "bubble");
    const txt = mk("span", "txt");
    const cur = mk("span", "cursor");
    cur.setAttribute("aria-hidden", "true");
    b.appendChild(txt);
    b.appendChild(cur);
    w.appendChild(b);
    append(w);
    rec = { key: key, chatId: chatId, agentId: agentId, wrap: w, bubble: b, txt: txt, cur: cur, status: null };
    bubbles.set(key, rec);
    return rec;
  }
  function setStatus(rec, text) {
    if (!rec.status) {
      rec.status = mk("span", "status");
      rec.bubble.insertBefore(rec.status, rec.cur);
    }
    rec.status.textContent = text;
  }
  function clearStatus(rec) {
    if (rec.status) {
      rec.status.parentNode.removeChild(rec.status);
      rec.status = null;
    }
  }

  /* ---------------- websocket handlers ---------------- */
  function onChatStart(ev) {
    seenChats.add(ev.chatId);
    const rec = agentBubble(ev.chatId, ev.agentId);
    if (!rec.txt.textContent) setStatus(rec, "📞 calling…");
  }
  function onChatDelta(ev) {
    const rec = agentBubble(ev.chatId, ev.agentId);
    clearStatus(rec);
    rec.txt.textContent += ev.text || "";
    scrollBottom();
  }
  function onChatEnd(ev) {
    const rec = bubbles.get(ev.chatId + "::" + ev.agentId);
    if (!rec) return;
    rec.wrap.setAttribute("aria-busy", "false");
    clearStatus(rec);
    if (rec.cur && rec.cur.parentNode) rec.cur.parentNode.removeChild(rec.cur);
  }
  /* A loop fires on a chat id we have never seen: leave a notice, remember the
     chat id, and let the chatStart that follows open a fresh agent bubble. */
  function onLoopRun(ev) {
    seenChats.add(ev.chatId);
    const key = "loop:" + ev.chatId + "::" + ev.agentId;
    if (notices.has(key)) return;
    notices.add(key);
    append(noticeMsg("🔁 Loop “" + (ev.name || "untitled") + "” fired — " + agentLabel(ev.agentId) + " is heading to HQ."));
  }

  /* ---------------- composer ---------------- */
  const SKELETON = [
    '<div class="composer" id="chat-composer">',
    '  <div class="pop-host" id="chat-pop" hidden></div>',
    '  <div class="chip-strip" id="chat-chips" hidden></div>',
    '  <div class="composer-row">',
    '    <button type="button" class="plus-btn" id="chat-plus" title="Add to this message" aria-label="Add to this message">＋</button>',
    '    <textarea id="chat-text" rows="1" spellcheck="false" aria-label="Message the agency" placeholder="Message the agency — @mention an agent, / for commands, ! for shell"></textarea>',
    '    <button type="button" class="send-btn" id="chat-send" title="Send (Enter)" aria-label="Send message">➤</button>',
    '  </div>',
    '  <div class="composer-bar">',
    '    <button type="button" class="tool" data-act="attach">📎 Attach</button>',
    '    <button type="button" class="tool" data-act="skill">🧩 Skill</button>',
    '    <button type="button" class="tool" data-act="loop">🔁 Loop</button>',
    '    <button type="button" class="tool" data-act="usage">📊 Usage</button>',
    '    <button type="button" class="tool" data-act="terminal">▶️ Terminal</button>',
    '    <button type="button" class="tool" data-act="browser">🌐 Browser</button>',
    '  </div>',
    '  <div class="composer-hint"><span class="hint-ic">⌂</span><span id="chat-path"></span></div>',
    '  <input type="file" id="chat-file" multiple hidden>',
    '</div>'
  ].join("");

  function renderComposer() {
    slot.innerHTML = SKELETON;
    composer = slot.querySelector(".composer");
    ta = slot.querySelector("#chat-text");
    pop = slot.querySelector("#chat-pop");
    chips = slot.querySelector("#chat-chips");
    pathEl = slot.querySelector("#chat-path");
    fileInput = slot.querySelector("#chat-file");
    const plus = slot.querySelector("#chat-plus");
    const sendBtn = slot.querySelector("#chat-send");

    plus.addEventListener("click", function () {
      if (popKind === "plus") closePop();
      else showPlusMenu();
    });
    sendBtn.addEventListener("click", function () { send(); });
    ta.addEventListener("input", function () {
      autoGrow();
      updateMenu();
    });
    ta.addEventListener("keydown", onKeyDown);
    ta.addEventListener("click", function () { updateMenu(); });
    slot.querySelector(".composer-bar").addEventListener("click", function (e) {
      const b = e.target.closest ? e.target.closest("[data-act]") : null;
      if (!b) return;
      toolbar(b.getAttribute("data-act"));
    });
    fileInput.addEventListener("change", function () {
      uploadFiles(fileInput.files);
      fileInput.value = "";
    });
    document.addEventListener("mousedown", function (e) {
      if (!pop || pop.hidden) return;
      if (composer && composer.contains(e.target)) return;
      closePop();
    });
    window.addEventListener("resize", autoGrow);
    renderChips();
    updatePath();
    autoGrow();
  }
  function autoGrow() {
    if (!ta) return;
    ta.style.height = "auto";
    const max = 180; /* 8 rows */
    const h = Math.min(ta.scrollHeight, max);
    ta.style.height = h + "px";
    ta.style.overflowY = ta.scrollHeight > max ? "auto" : "hidden";
  }
  function updatePath() {
    if (!pathEl) return;
    const p = workPath();
    pathEl.textContent = p || "no work site set yet";
    pathEl.title = p;
  }

  /* ---------------- attachment + skill chips ---------------- */
  function renderChips() {
    if (!chips) return;
    wipe(chips);
    attachments.forEach(function (a, i) {
      const c = mk("span", "chip");
      c.appendChild(mk("span", "chip-ic", "📎"));
      c.appendChild(mk("span", "chip-t", a.name || a.path));
      c.appendChild(mk("span", "chip-s", A.fmtBytes(a.size)));
      const x = mk("button", "chip-x", "×");
      x.title = "Remove";
      x.addEventListener("click", function () {
        attachments.splice(i, 1);
        renderChips();
      });
      c.appendChild(x);
      chips.appendChild(c);
    });
    skills.forEach(function (s, i) {
      const c = mk("span", "chip chip-skill");
      c.appendChild(mk("span", "chip-ic", "🧩"));
      c.appendChild(mk("span", "chip-t", s));
      const x = mk("button", "chip-x", "×");
      x.title = "Remove";
      x.addEventListener("click", function () {
        skills.splice(i, 1);
        renderChips();
      });
      c.appendChild(x);
      chips.appendChild(c);
    });
    chips.hidden = !(attachments.length || skills.length);
  }

  /* ---------------- popovers ---------------- */
  function openPop(kind) {
    if (!pop) return;
    popKind = kind;
    wipe(pop);
    pop.hidden = false;
  }
  function closePop() {
    if (!pop) return;
    pop.hidden = true;
    wipe(pop);
    popKind = null;
    menu = null;
  }
  function popRow(icon, title, sub, onPick) {
    const row = mk("div", "pop-item");
    row.appendChild(mk("span", "pop-ic", icon));
    const t = mk("div", "pop-txt");
    t.appendChild(mk("div", "pop-t", title));
    if (sub) t.appendChild(mk("div", "pop-d", sub));
    row.appendChild(t);
    row.addEventListener("mousedown", function (e) {
      e.preventDefault();
      onPick();
    });
    return row;
  }
  function showPlusMenu() {
    openPop("plus");
    const list = mk("div", "pop-list");
    list.appendChild(popRow("📎", "Attach file", "Send a file with your message", function () {
      closePop();
      fileInput.click();
    }));
    list.appendChild(popRow("🧩", "Attach skill", "Give the agent a skill", function () {
      showSkillPicker();
    }));
    list.appendChild(popRow("🔁", "Create a loop", "Run this on a schedule", function () {
      showLoopForm();
    }));
    list.appendChild(popRow("📊", "Usage report", "Post the numbers into chat", function () {
      closePop();
      postUsage();
    }));
    list.appendChild(popRow("▶️", "Open terminal", "Workbench → terminal", function () {
      closePop();
      A.openDock("terminal");
    }));
    list.appendChild(popRow("🌐", "Open browser", "Workbench → browser", function () {
      closePop();
      A.openDock("browser");
    }));
    pop.appendChild(list);
  }
  function showSkillPicker() {
    openPop("skill");
    const list = A.state.skills || [];
    if (!list.length) {
      pop.appendChild(mk("div", "pop-empty", "No skills found. Point Agency City at a skills folder in Settings."));
      return;
    }
    var attached = {};
    var exts = ((A.state.config || {}).extensions) || [];
    for (var i = 0; i < exts.length; i++) {
      if (exts[i] && exts[i].enabled !== false) attached[exts[i].name] = true;
    }
    var groups = {};
    var order = [];
    list.forEach(function (s) {
      var k = s.kind || "skill";
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(s);
    });
    var titles = { skill: "Skills", plugin: "Agent CLIs", mcp: "MCP servers", integration: "Integrations" };
    var icons = { skill: "🧩", plugin: "🔌", mcp: "🛰", integration: "🔌" };
    order.forEach(function (kind) {
      pop.appendChild(mk("div", "pop-sec", titles[kind] || kind));
      const box = mk("div", "pop-list");
      groups[kind].forEach(function (s) {
        const row = popRow(icons[kind] || "🧩", s.name, s.description || s.source || "", function () {
          addSkill(s.name);
        });
        if (skills.indexOf(s.name) >= 0) {
          const badge = mk("span", "pop-badge", "added");
          row.querySelector(".pop-t").appendChild(badge);
        } else if (attached[s.name]) {
          const badge = mk("span", "pop-badge", "agency");
          badge.title = "This tool is part of your agency";
          row.querySelector(".pop-t").appendChild(badge);
        }
        box.appendChild(row);
      });
      pop.appendChild(box);
    });
  }
  function addSkill(name) {
    if (skills.indexOf(name) < 0) {
      skills.push(name);
      renderChips();
      A.toast("Skill attached: " + name, "ok");
    }
    showSkillPicker();
  }
  function showLoopForm() {
    openPop("loop");
    const form = mk("div", "loop-form");
    const name = mk("input", "loop-in");
    name.type = "text";
    name.placeholder = "Loop name (optional)";
    const prompt = mk("textarea", "loop-in loop-ta");
    prompt.placeholder = "What should the agency do each time?";
    const agents = mk("div", "loop-agents");
    const crew = A.state.crew || [];
    if (!crew.length) agents.appendChild(mk("div", "pop-empty", "No agents on the roster yet."));
    crew.forEach(function (c) {
      const lbl = mk("label", "loop-agent");
      const cb = mk("input");
      cb.type = "checkbox";
      cb.value = c.id;
      lbl.appendChild(cb);
      lbl.appendChild(mk("span", "loop-em", c.emoji || "•"));
      lbl.appendChild(mk("span", "loop-nm", c.displayName || c.id));
      agents.appendChild(lbl);
    });
    const foot = mk("div", "loop-foot");
    const intWrap = mk("label", "loop-int");
    intWrap.appendChild(mk("span", null, "Every"));
    const numIn = mk("input", "loop-in loop-num");
    numIn.type = "number";
    numIn.min = "0.2";
    numIn.step = "0.5";
    numIn.value = "5";
    intWrap.appendChild(numIn);
    intWrap.appendChild(mk("span", null, "minutes"));
    const go = mk("button", "loop-go", "Create loop");
    foot.appendChild(intWrap);
    foot.appendChild(go);
    form.appendChild(name);
    form.appendChild(prompt);
    form.appendChild(agents);
    form.appendChild(foot);
    pop.appendChild(form);

    go.addEventListener("click", async function () {
      const ids = Array.prototype.slice.call(agents.querySelectorAll("input:checked")).map(function (i) { return i.value; });
      const text = prompt.value.trim();
      if (!text) { A.toast("A loop needs a prompt.", "err"); return; }
      if (!ids.length) { A.toast("Pick at least one agent for the loop.", "err"); return; }
      const mins = parseFloat(numIn.value) || 5;
      const sec = Math.max(10, Math.round(mins * 60)); /* backend clamps to 10s */
      go.disabled = true;
      try {
        await A.api("/api/loops", {
          body: { name: name.value.trim(), prompt: text, agentIds: ids, intervalSec: sec }
        });
        await A.refresh("loops");
        A.toast("Loop created.", "ok");
        closePop();
        ta.focus();
      } catch (e) {
        A.toast("Could not create the loop: " + e.message, "err");
      } finally {
        go.disabled = false;
      }
    });
  }

  /* ---------------- mention + slash menus ---------------- */
  function mentionHit() {
    const pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
    const before = ta.value.slice(0, pos);
    const m = before.match(/(^|\s)@([\w\-_]*)$/);
    if (!m) return null;
    return { start: pos - m[2].length - 1, end: pos, query: m[2] };
  }
  function slashHit() {
    const pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
    const before = ta.value.slice(0, pos);
    const m = before.match(/^\/([^\s]*)$/);
    if (!m) return null;
    return { start: 0, end: pos, query: m[1] };
  }
  function showMenu(kind, items, meta) {
    openPop("menu");
    menu = { kind: kind, items: items, index: 0, meta: meta };
    renderMenu();
  }
  function renderMenu() {
    if (!menu || !pop) return;
    wipe(pop);
    const list = mk("div", "pop-list");
    menu.items.forEach(function (it, i) {
      const row = mk("div", "pop-item" + (i === menu.index ? " hl" : ""));
      row.appendChild(mk("span", "pop-ic", it.icon || "•"));
      const t = mk("div", "pop-txt");
      t.appendChild(mk("div", "pop-t", it.title));
      if (it.sub) t.appendChild(mk("div", "pop-d", it.sub));
      row.appendChild(t);
      row.addEventListener("mousedown", function (e) {
        e.preventDefault();
        menu.index = i;
        selectMenu();
      });
      list.appendChild(row);
    });
    pop.appendChild(list);
    if (!menu.items.length) {
      pop.appendChild(mk("div", "pop-empty", menu.kind === "mention" ? "Nobody on the roster matches that." : "No such command."));
    }
  }
  function selectMenu() {
    if (!menu) return;
    const it = menu.items[menu.index];
    if (!it) return;
    if (menu.kind === "mention") {
      const m = menu.meta;
      const token = it.token; /* "@Name" without spaces — matches the backend */
      const v = ta.value;
      ta.value = v.slice(0, m.start) + token + " " + v.slice(m.end);
      const caret = m.start + token.length + 1;
      ta.setSelectionRange(caret, caret);
      dismissed = null;
      closePop();
      ta.focus();
      autoGrow();
      updateMenu();
      return;
    }
    const cmd = it.cmd;
    dismissed = null;
    closePop();
    ta.value = "";
    autoGrow();
    runCommand(cmd);
  }
  function updateMenu() {
    if (!ta) return;
    const m = mentionHit();
    if (m) {
      if (dismissed && dismissed.kind === "mention" && dismissed.start === m.start && dismissed.query === m.query) return;
      const crew = A.state.crew || [];
      const q = m.query.toLowerCase();
      const items = crew.map(function (c) {
        const nm = c.displayName || c.id;
        return {
          icon: c.emoji || "•",
          title: nm,
          sub: c.divisionLabel || c.title || "",
          token: "@" + nm.replace(/\s+/g, "")
        };
      }).filter(function (it) {
        if (!q) return true;
        return it.title.toLowerCase().indexOf(q) >= 0 || it.token.slice(1).toLowerCase().indexOf(q) >= 0;
      });
      showMenu("mention", items, m);
      return;
    }
    const s = slashHit();
    if (s) {
      if (dismissed && dismissed.kind === "slash" && dismissed.query === s.query) return;
      const q = s.query.toLowerCase();
      const items = COMMANDS.filter(function (c) { return c.cmd.slice(1).indexOf(q) === 0; }).map(function (c) {
        return { icon: "›", title: c.cmd, sub: c.desc, cmd: c.cmd };
      });
      showMenu("slash", items, s);
      return;
    }
    if (menu) closePop();
  }
  function onKeyDown(e) {
    if (menu) {
      if (e.key === "ArrowDown" && menu.items.length) {
        e.preventDefault();
        menu.index = (menu.index + 1) % menu.items.length;
        renderMenu();
        return;
      }
      if (e.key === "ArrowUp" && menu.items.length) {
        e.preventDefault();
        menu.index = (menu.index - 1 + menu.items.length) % menu.items.length;
        renderMenu();
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && menu.items.length) {
        e.preventDefault();
        selectMenu();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        dismissed = menu.meta ? { kind: menu.kind, start: menu.meta.start, query: menu.meta.query } : null;
        closePop();
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
      return;
    }
    if (e.key === "Escape") closePop();
  }

  /* ---------------- slash commands ---------------- */
  const COMMANDS = [
    { cmd: "/help", desc: "What this agency can do" },
    { cmd: "/usage", desc: "Post a usage report into the chat" },
    { cmd: "/loop", desc: "Create a scheduled loop" },
    { cmd: "/attach", desc: "Attach a file" },
    { cmd: "/skill", desc: "Attach a skill" },
    { cmd: "/terminal", desc: "Open the terminal" },
    { cmd: "/browser", desc: "Open the browser" },
    { cmd: "/git", desc: "Open Git" },
    { cmd: "/files", desc: "Open the files panel" },
    { cmd: "/crew", desc: "Open the crew panel" },
    { cmd: "/agents", desc: "List the roster here" },
    { cmd: "/clear", desc: "Clear this transcript" },
    { cmd: "/work", desc: "Show the work-site path" }
  ];
  function runCommand(cmd) {
    const c = String(cmd || "").trim();
    if (c === "/help") return cmdHelp();
    if (c === "/usage") return postUsage();
    if (c === "/loop") return showLoopForm();
    if (c === "/attach") { if (fileInput) fileInput.click(); return; }
    if (c === "/skill") return showSkillPicker();
    if (c === "/terminal") return A.openDock("terminal");
    if (c === "/browser") return A.openDock("browser");
    if (c === "/git") return A.openDock("git");
    if (c === "/files") return A.openDock("files");
    if (c === "/crew") return A.openDock("crew");
    if (c === "/agents") return cmdAgents();
    if (c === "/clear") return cmdClear();
    if (c === "/work") return cmdWork();
    A.toast("Unknown command: " + c, "err");
  }
  function cmdHelp() {
    append(cardMsg("🏙️ Agency City can…", [
      ["@mention", "Call a specific agent by name"],
      ["/command", "Run a command — type / to list them"],
      ["!shell", "Send the rest of the line to the terminal"],
      ["📎 Attach", "Send a file with your message"],
      ["🧩 Skill", "Give the agent a skill"],
      ["🔁 Loop", "Repeat a task on a schedule"],
      ["📊 Usage", "See what the agency has done"]
    ], "Tip: mention two agents at once and each one answers in its own bubble."));
  }
  function cmdAgents() {
    const crew = A.state.crew || [];
    if (!crew.length) { append(noticeMsg("Nobody is on the roster yet.")); return; }
    append(cardMsg("🧑‍🤝‍🧑 The roster (" + crew.length + ")", crew.map(function (c) {
      return [agentLabel(c.id), c.title || c.divisionLabel || c.role || ""];
    }), "Mention one by name to call them, e.g. @" + String(crew[0].displayName || crew[0].id).replace(/\s+/g, "") + "."));
  }
  function cmdClear() {
    if (msgs) msgs.innerHTML = "";
    bubbles.clear();
    notices.clear();
    A.toast("Transcript cleared.", "ok");
  }
  function cmdWork() {
    const p = workPath();
    append(noticeMsg("Work site: " + (p || "not set yet — finish onboarding or set a folder in Settings.")));
  }

  /* ---------------- usage report ---------------- */
  async function postUsage() {
    let u = A.state.usage;
    if (!u) {
      try {
        u = await A.api("/api/usage");
        A.state.usage = u;
      } catch (e) {
        append(noticeMsg("Could not read usage: " + e.message));
        return;
      }
    }
    const rows = [
      ["Messages", A.fmtNum(pick(u, "messages", "messages"))],
      ["Agent shifts", A.fmtNum(pick(u, "agentShifts", "agent_shifts"))],
      ["Loop runs", A.fmtNum(pick(u, "loopRuns", "loop_runs"))],
      ["Terminal runs", A.fmtNum(pick(u, "terminalRuns", "terminal_runs"))],
      ["Chars processed", A.fmtNum(pick(u, "charsProcessed", "chars_processed"))],
      ["Estimated tokens", A.fmtNum(pick(u, "estTokens", "est_tokens"))],
      ["API tokens spent", String(pick(u, "apiTokens", "api_tokens"))]
    ];
    const apiTok = pick(u, "apiTokens", "api_tokens");
    const foot = apiTok === 0 && (!A.state.providerSummary || A.state.providerSummary.toLowerCase().includes("simulation"))
      ? "API tokens spent = 0. Agency City is running in Local Simulation mode."
      : "Provider mode: " + (A.state.providerSummary || "Configured provider") + " · API tokens tracked: " + apiTok;
    append(cardMsg("📊 Usage report", rows, foot));
    A.openDock("usage");
  }

  /* ---------------- attachments ---------------- */
  function uploadFiles(files) {
    const list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    let pending = list.length;
    list.forEach(function (file) {
      uploadOne(file).then(function (r) {
        if (r) attachments.push(r);
        pending -= 1;
        if (pending <= 0) renderChips();
      });
    });
  }
  function uploadOne(file) {
    return new Promise(function (resolve) {
      const rd = new FileReader();
      rd.onerror = function () {
        A.toast("Could not read " + file.name, "err");
        resolve(null);
      };
      rd.onload = function () {
        const raw = String(rd.result || "");
        const comma = raw.indexOf(",");
        const b64 = comma >= 0 ? raw.slice(comma + 1) : raw;
        A.api("/api/upload", { body: { name: file.name, contentBase64: b64 } })
          .then(function (r) { resolve(r); })
          .catch(function (e) {
            A.toast("Upload failed: " + e.message, "err");
            resolve(null);
          });
      };
      rd.readAsDataURL(file);
    });
  }

  /* ---------------- shell prefix ---------------- */
  async function runShell(cmd) {
    const c = String(cmd || "").trim();
    if (!c) return;
    append(noticeMsg("⌨ Sent to the terminal: " + c));
    try {
      await A.api("/api/terminal", { body: { command: c } });
      A.openDock("terminal");
    } catch (e) {
      append(noticeMsg("The terminal refused that command: " + e.message));
      A.toast("Terminal: " + e.message, "err");
    }
  }

  /* ---------------- send ---------------- */
  async function send() {
    if (!ta) return;
    const text = ta.value.trim();
    if (!text && !attachments.length) return;
    closePop();
    dismissed = null;
    if (text.charAt(0) === "!") {
      ta.value = "";
      autoGrow();
      await runShell(text.slice(1));
      return;
    }
    const known = COMMANDS.filter(function (c) { return c.cmd === text; })[0];
    if (known) {
      ta.value = "";
      autoGrow();
      runCommand(known.cmd);
      return;
    }
    append(userMsg(text || "(files attached)"));
    ta.value = "";
    autoGrow();
    const payload = {
      message: text,
      attachments: attachments.slice(),
      skills: skills.slice()
    };
    try {
      const res = await A.api("/api/chat", { body: payload });
      attachments = [];
      skills = [];
      renderChips();
      const chatId = res && res.chatId ? res.chatId : "";
      if (chatId) seenChats.add(chatId);
      const ids = (res && res.agentIds) || [];
      ids.forEach(function (id) {
        const rec = agentBubble(chatId, id);
        if (!rec.txt.textContent) setStatus(rec, "📞 calling…");
      });
      if (!ids.length) append(noticeMsg("Nobody on the roster picked that up."));
    } catch (e) {
      append(noticeMsg("Could not send: " + e.message));
      A.toast("Could not send: " + e.message, "err");
    }
  }

  /* ---------------- toolbar ---------------- */
  function toolbar(act) {
    if (act === "attach") { if (fileInput) fileInput.click(); }
    else if (act === "skill") showSkillPicker();
    else if (act === "loop") showLoopForm();
    else if (act === "usage") postUsage();
    else if (act === "terminal") A.openDock("terminal");
    else if (act === "browser") A.openDock("browser");
  }

  /* ---------------- init ---------------- */
  function init() {
    msgs = document.getElementById("messages");
    slot = document.getElementById("composer-slot");
    if (!msgs || !slot) return;
    renderComposer();
    A.bus.on("composer:focus", function (prefill) {
      if (!ta) return;
      ta.focus();
      if (prefill) {
        ta.value = prefill;
        autoGrow();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      }
    });
    A.bus.on("settings:changed", updatePath);
    A.bus.on("state:refreshed", updatePath);
    A.bus.on("crew:changed", function () {
      if (menu && menu.kind === "mention") updateMenu();
    });
  }

  A.bus.on("ws:chatStart", onChatStart);
  A.bus.on("ws:chatDelta", onChatDelta);
  A.bus.on("ws:chatEnd", onChatEnd);
  A.bus.on("ws:loopRun", onLoopRun);

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
