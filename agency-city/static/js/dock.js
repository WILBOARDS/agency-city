/* Agency City — dock workbench.
   Six panels: terminal, browser, files, git, usage, loops.
   Everything goes through the shared bridge (window.Agency): state, api,
   events and the panel registry. No build step, no framework.
*/
(function () {
  "use strict";

  const A = window.Agency;
  if (!A) {
    console.error("[dock] window.Agency is missing — the workbench is offline");
    return;
  }

  /* ---------------- small helpers ---------------- */

  const esc = (s) => A.esc(s);

  function h(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }

  function q(root, sel) {
    return (root || document).querySelector(sel);
  }

  function toast(msg, kind) {
    A.toast(msg, kind || "info");
  }

  function errText(e) {
    return String((e && e.message) || e || "something went wrong");
  }

  /* The usage endpoint serialises its counters with snake_case names while
     the rest of the API is camelCase — read both so the panel works either way. */
  function num(obj, camel, snake) {
    if (!obj) return 0;
    if (obj[camel] !== undefined && obj[camel] !== null) return Number(obj[camel]) || 0;
    if (obj[snake] !== undefined && obj[snake] !== null) return Number(obj[snake]) || 0;
    return 0;
  }

  function obj(objIn, camel, snake) {
    if (!objIn) return {};
    if (objIn[camel] && typeof objIn[camel] === "object") return objIn[camel];
    if (objIn[snake] && typeof objIn[snake] === "object") return objIn[snake];
    return {};
  }

  function fmtInterval(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    if (!sec) return "—";
    if (sec < 60) return sec + "s";
    if (sec < 3600) {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return s ? m + "m " + s + "s" : m + "m";
    }
    const hrs = Math.floor(sec / 3600);
    const m = Math.round((sec % 3600) / 60);
    return m ? hrs + "h " + m + "m" : hrs + "h";
  }

  function fmtStamp(sec) {
    if (!sec) return "never";
    try {
      return new Date(Number(sec) * 1000).toLocaleString();
    } catch (e) {
      return String(sec);
    }
  }

  function fmtCountdown(nextRun) {
    const secs = Math.floor(Date.now() / 1000);
    const delta = Number(nextRun || 0) - secs;
    if (!delta) return "now";
    return A.relTime(delta);
  }

  /* ---------------- terminal ---------------- */

  const term = {
    lines: [],       // flushed lines of the current session
    pending: "",     // text still waiting for its newline
    pendingCls: "out",
    history: [],     // commands typed this session
    hIdx: -1,
    out: null,       // mounted output element
    live: null,      // the line being written right now
    input: null,
  };

  function termScroll() {
    if (term.out) term.out.scrollTop = term.out.scrollHeight;
  }

  function termAppend(text, cls) {
    term.lines.push({ text: text, cls: cls || "out" });
    if (!term.out) return;
    const line = h("div", "terminal-line " + (cls || "out"), text);
    if (term.live) term.out.insertBefore(line, term.live);
    else term.out.appendChild(line);
    termScroll();
  }

  function termDropLive() {
    if (term.live && term.live.parentNode) term.live.parentNode.removeChild(term.live);
    term.live = null;
  }

  function termPaintPending() {
    if (!term.out) return;
    if (!term.live) {
      term.live = h("div", "terminal-line out");
      term.out.appendChild(term.live);
    }
    term.live.textContent = term.pending;
    term.live.className = "terminal-line " + term.pendingCls;
    termScroll();
  }

  function termFlush() {
    if (!term.pending) {
      termDropLive();
      return;
    }
    const text = term.pending;
    const cls = term.pendingCls;
    term.pending = "";
    termDropLive();
    termAppend(text, cls);
  }

  /* Split the streamed chunk into whole lines; the tail stays "live". */
  function termStream(text, cls) {
    if (!text) return;
    term.pending += text;
    term.pendingCls = cls || "out";
    let i;
    while ((i = term.pending.indexOf("\n")) >= 0) {
      let line = term.pending.slice(0, i);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      term.pending = term.pending.slice(i + 1);
      termDropLive();
      termAppend(line, cls);
    }
    termPaintPending();
  }

  async function termRun(raw) {
    const cmd = String(raw || "").trim();
    if (!cmd) return;
    term.history = [cmd].concat(term.history.filter((c) => c !== cmd)).slice(0, 80);
    term.hIdx = -1;
    termFlush();
    termAppend("> " + cmd, "cmd");
    try {
      const res = await A.api("/api/terminal", { body: { command: cmd } });
      if (res && res.sessionId) term.session = res.sessionId;
    } catch (e) {
      termAppend(errText(e), "err");
    }
  }

  function termHistory(dir) {
    if (!term.history.length || !term.input) return;
    if (dir > 0) term.hIdx = Math.min(term.hIdx + 1, term.history.length - 1);
    else term.hIdx = Math.max(-1, term.hIdx - 1);
    term.input.value = term.hIdx < 0 ? "" : term.history[term.hIdx];
    const caret = term.input.value.length;
    try {
      term.input.setSelectionRange(caret, caret);
    } catch (e) {
      /* older browsers ignore selection in some inputs */
    }
  }

  A.bus.on("ws:terminal", (ev) => {
    if (!ev) return;
    termStream(String(ev.text || ""), ev.stream === "stderr" ? "err" : "out");
  });

  A.bus.on("ws:terminalEnd", (ev) => {
    termFlush();
    const code = Number((ev && ev.exitCode) || 0);
    termAppend("exit " + code, code === 0 ? "ok" : "err");
  });

  function mountTerminal(root) {
    root.innerHTML = [
      '<div class="panel-head">',
      '  <div class="panel-title"><span class="panel-ic">▶</span> Terminal</div>',
      '  <div class="panel-tools"><button class="dbtn tiny terminal-clear" type="button">Clear</button></div>',
      "</div>",
      '<div class="terminal-cwd" title="The work site"></div>',
      '<div class="terminal-out" tabindex="0"></div>',
      '<div class="terminal-prompt">',
      '  <span class="terminal-sigil">&gt;</span>',
      '  <input class="terminal-in" aria-label="Terminal command" type="text" spellcheck="false" autocomplete="off" placeholder="type a command, then press Enter">',
      '  <button class="dbtn tiny terminal-run" type="button">Run</button>',
      "</div>",
      '<p class="panel-note">Commands run locally in the work site folder on this machine.</p>',
    ].join("\n");

    q(root, ".terminal-cwd").textContent = A.state.workspaceRoot || "(work site not set yet)";

    const out = q(root, ".terminal-out");
    term.out = out;
    term.live = null;
    term.lines.forEach((l) => out.appendChild(h("div", "terminal-line " + l.cls, l.text)));
    if (term.pending) {
      term.live = h("div", "terminal-line " + term.pendingCls, term.pending);
      out.appendChild(term.live);
    }
    termScroll();

    const input = q(root, ".terminal-in");
    term.input = input;
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const v = input.value;
        input.value = "";
        termRun(v);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        termHistory(1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        termHistory(-1);
      }
    };

    q(root, ".terminal-run").onclick = () => {
      const v = input.value;
      input.value = "";
      termRun(v);
    };

    q(root, ".terminal-clear").onclick = () => {
      term.lines = [];
      term.pending = "";
      termDropLive();
      out.innerHTML = "";
    };
  }
  /* ---------------- browser ---------------- */

  const browse = { url: "", page: null, error: "", loading: false, root: null };

  function browseQuickLinks() {
    const out = ["http://127.0.0.1:8787", "http://localhost:8787"];
    (A.state.localIps || []).forEach((ip) => {
      const url = "http://" + ip + ":8787";
      if (out.indexOf(url) < 0) out.push(url);
    });
    return out;
  }

  /* Links come back as raw href values — resolve them against the page URL. */
  function browseResolve(href, base) {
    try {
      return new URL(href, base).href;
    } catch (e) {
      return null;
    }
  }

  async function browseLoad(url) {
    const target = String(url || "").trim();
    if (!target) return;
    browse.url = target;
    browse.error = "";
    browse.loading = true;
    browseRender();
    try {
      const page = await A.api("/api/browser?url=" + encodeURIComponent(target));
      browse.page = page || null;
      if (page && page.url) browse.url = page.url;
    } catch (e) {
      browse.page = null;
      browse.error = errText(e);
    }
    browse.loading = false;
    browseRender();
  }

  function browseRender() {
    const root = browse.root;
    if (!root) return;

    const input = q(root, ".browser-url");
    if (input && document.activeElement !== input) input.value = browse.url;

    const err = q(root, ".browser-error");
    if (err) {
      err.textContent = browse.error;
      err.classList.toggle("hidden", !browse.error);
    }

    const page = browse.page;

    const meta = q(root, ".browser-meta");
    if (meta) {
      if (!page) {
        meta.innerHTML = browse.loading ? "<span class=\"browser-chip\">loading…</span>" : "";
      } else {
        const bits = [];
        bits.push('<span class="browser-chip">status ' + esc(page.status) + "</span>");
        bits.push('<span class="browser-chip">' + esc(page.contentType || "unknown type") + "</span>");
        bits.push('<span class="browser-chip">' + esc(String(page.body || "").length) + " bytes</span>");
        if (page.truncated) bits.push('<span class="browser-chip warn">truncated preview</span>');
        meta.innerHTML = bits.join("");
      }
    }

    const frame = q(root, ".browser-frame");
    if (frame && page) {
      const doc = String(page.body || "");
      if (frame.getAttribute("srcdoc") !== doc) frame.setAttribute("srcdoc", doc);
    }

    const quick = q(root, ".browser-quick");
    if (quick) {
      quick.innerHTML = "";
      browseQuickLinks().forEach((url) => {
        const btn = h("button", "browser-chip quick", url.replace(/^https?:\/\//, ""));
        btn.type = "button";
        btn.title = url;
        btn.onclick = () => browseLoad(url);
        quick.appendChild(btn);
      });
    }

    const links = q(root, ".browser-links");
    if (links) {
      links.innerHTML = "";
      const list = page && Array.isArray(page.links) ? page.links : [];
      if (!list.length) {
        links.appendChild(h("p", "panel-note", "No links on this page."));
      } else {
        list.forEach((href) => {
          const resolved = browseResolve(href, browse.url);
          const btn = h("button", "browser-link", resolved || String(href));
          btn.type = "button";
          btn.title = String(href);
          if (resolved) btn.onclick = () => browseLoad(resolved);
          else btn.disabled = true;
          links.appendChild(btn);
        });
      }
    }
  }

  function mountBrowser(root) {
    browse.root = root;
    if (!browse.url) browse.url = location.origin;
    root.innerHTML = [
      '<div class="panel-head">',
      '  <div class="panel-title"><span class="panel-ic">🌐</span> Browser</div>',
      '  <div class="panel-tools"><span class="panel-note">local preview only</span></div>',
      "</div>",
      '<div class="browser-bar">',
      '  <input class="browser-url" aria-label="Address" type="text" spellcheck="false" autocomplete="off" placeholder="http://localhost:8787">',
      '  <button class="dbtn tiny primary browser-go" type="button">Go</button>',
      "</div>",
      '<div class="browser-quick"></div>',
      '<div class="browser-meta"></div>',
      '<div class="browser-error hidden"></div>',
      '<iframe class="browser-frame" sandbox="allow-same-origin" title="Preview"></iframe>',
      '<div class="browser-links"></div>',
    ].join("\n");

    const input = q(root, ".browser-url");
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        browseLoad(input.value);
      }
    };
    q(root, ".browser-go").onclick = () => browseLoad(input.value);

    browseRender();
  }

  /* ---------------- files ---------------- */

  const files = {
    root: [],       // top level of the work site
    cache: {},      // directory path -> its children
    open: {},       // directory path -> true when expanded
    selected: null, // { path, name, size, content, error, loading }
    wrap: false,
    error: "",
    rootEl: null,
  };

  /* The tree endpoint returns paths relative to the directory it was asked
     for, so re-root them on the work site before showing or reading them. */
  function filesPrefix(node, prefix) {
    const out = Object.assign({}, node);
    out.path = prefix + "/" + node.path;
    if (Array.isArray(node.children)) {
      out.children = node.children.map((c) => filesPrefix(c, prefix));
    }
    return out;
  }

  function filesFind(path) {
    const scan = (list) => {
      for (let i = 0; i < (list || []).length; i++) {
        const n = list[i];
        if (n.path === path) return n;
        if (Array.isArray(n.children)) {
          const r = scan(n.children);
          if (r) return r;
        }
      }
      return null;
    };
    let found = scan(files.root);
    if (found) return found;
    const keys = Object.keys(files.cache);
    for (let i = 0; i < keys.length; i++) {
      found = scan(files.cache[keys[i]]);
      if (found) return found;
    }
    return null;
  }

  async function filesLoadRoot() {
    files.error = "";
    try {
      const res = await A.api("/api/files/tree?path=&depth=2");
      files.root = Array.isArray(res) ? res : [];
      files.cache = {};
      files.open = {};
      files.root.forEach((n) => {
        if (Array.isArray(n.children)) files.cache[n.path] = n.children;
      });
    } catch (e) {
      files.root = [];
      files.error = errText(e);
    }
    filesRenderTree();
  }

  async function filesToggle(path) {
    if (files.open[path]) {
      delete files.open[path];
      filesRenderTree();
      return;
    }
    let kids = files.cache[path];
    if (!kids) {
      try {
        const res = await A.api("/api/files/tree?path=" + encodeURIComponent(path) + "&depth=2");
        kids = (Array.isArray(res) ? res : []).map((n) => filesPrefix(n, path));
        files.cache[path] = kids;
      } catch (e) {
        files.error = errText(e);
        filesRenderTree();
        return;
      }
    }
    files.open[path] = true;
    filesRenderTree();
  }

  function filesTreeHtml(nodes) {
    let out = "";
    (nodes || []).forEach((n) => {
      const dir = n.kind === "dir";
      const isOpen = !!files.open[n.path];
      out += '<div class="files-row ' + (dir ? "dir" : "file") + '">';
      out += '<button class="files-name" type="button" data-path="' + esc(n.path) + '" data-kind="' + (dir ? "dir" : "file") + '">';
      out += '<span class="files-ic">' + (dir ? (isOpen ? "▾" : "▸") : "·") + "</span>";
      out += '<span class="files-label">' + esc(n.name) + "</span>";
      out += "</button>";
      if (!dir) out += '<span class="files-size">' + esc(A.fmtBytes(n.size)) + "</span>";
      out += "</div>";
      if (dir && isOpen) {
        out += '<div class="files-children">' + filesTreeHtml(files.cache[n.path] || []) + "</div>";
      }
    });
    return out;
  }

  function filesRenderTree() {
    const root = files.rootEl;
    if (!root) return;
    const err = q(root, ".files-error");
    if (err) {
      err.textContent = files.error;
      err.classList.toggle("hidden", !files.error);
    }
    const tree = q(root, ".files-tree");
    if (tree) tree.innerHTML = filesTreeHtml(files.root);
  }

  async function filesOpen(path) {
    const node = filesFind(path);
    files.selected = {
      path: path,
      name: node ? node.name : path,
      size: node ? node.size : 0,
      content: "",
      error: "",
      loading: true,
    };
    filesRenderViewer();
    try {
      const res = await A.api("/api/files/read?path=" + encodeURIComponent(path));
      files.selected.content = String((res && res.content) || "");
      files.selected.loading = false;
    } catch (e) {
      files.selected.error = errText(e);
      files.selected.loading = false;
    }
    filesRenderViewer();
  }

  function filesRenderViewer() {
    const root = files.rootEl;
    if (!root) return;
    const head = q(root, ".files-view-head");
    const body = q(root, ".files-view");
    const sel = files.selected;
    if (head) {
      head.innerHTML = sel
        ? '<span class="files-view-name">' + esc(sel.name) + "</span>" +
          '<span class="files-size">' + esc(A.fmtBytes(sel.size)) + "</span>"
        : '<span class="files-view-name">Pick a file to read it</span>';
    }
    if (!body) return;
    body.innerHTML = "";
    if (!sel) {
      body.appendChild(h("p", "panel-note", "Nothing selected."));
      return;
    }
    if (sel.loading) {
      body.appendChild(h("p", "panel-note", "Reading…"));
      return;
    }
    if (sel.error) {
      body.appendChild(h("p", "files-error-text", sel.error));
      return;
    }
    body.appendChild(h("pre", "files-pre" + (files.wrap ? " wrap" : ""), sel.content));
  }

  async function filesCopy(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = h("textarea");
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      toast("Copied " + text.length + " characters.", "ok");
    } catch (e) {
      toast("Could not copy: " + errText(e), "err");
    }
  }

  function mountFiles(root) {
    files.rootEl = root;
    root.innerHTML = [
      '<div class="panel-head">',
      '  <div class="panel-title"><span class="panel-ic">📁</span> Files</div>',
      '  <div class="panel-tools">',
      '    <button class="dbtn tiny files-wrap" type="button">Wrap</button>',
      '    <button class="dbtn tiny files-copy" type="button">Copy</button>',
      '    <button class="dbtn tiny files-refresh" type="button">Refresh</button>',
      "  </div>",
      "</div>",
      '<div class="terminal-cwd files-root-path" title="The work site"></div>',
      '<div class="files-error hidden"></div>',
      '<div class="files-split">',
      '  <div class="files-tree"></div>',
      '  <div class="files-viewer">',
      '    <div class="files-view-head"></div>',
      '    <div class="files-view"></div>',
      "  </div>",
      "</div>",
    ].join("\n");

    q(root, ".files-root-path").textContent = A.state.workspaceRoot || "(work site not set yet)";

    const tree = q(root, ".files-tree");
    tree.onclick = (e) => {
      const btn = e.target && e.target.closest ? e.target.closest(".files-name") : null;
      if (!btn) return;
      const path = btn.getAttribute("data-path");
      const kind = btn.getAttribute("data-kind");
      if (kind === "dir") filesToggle(path);
      else filesOpen(path);
    };

    q(root, ".files-refresh").onclick = () => filesLoadRoot();
    q(root, ".files-wrap").onclick = () => {
      files.wrap = !files.wrap;
      q(root, ".files-wrap").classList.toggle("on", files.wrap);
      filesRenderViewer();
    };
    q(root, ".files-copy").onclick = () => {
      if (!files.selected || files.selected.error) {
        toast("Open a file first.", "info");
        return;
      }
      filesCopy(files.selected.content);
    };

    filesRenderTree();
    filesRenderViewer();
    filesLoadRoot();
  }
  /* ---------------- git ---------------- */

  const GIT_STATUS = {
    modified: { letter: "M", cls: "modified" },
    added: { letter: "A", cls: "added" },
    deleted: { letter: "D", cls: "deleted" },
    renamed: { letter: "R", cls: "renamed" },
    untracked: { letter: "??", cls: "untracked" },
  };

  const git = {
    status: null,
    diffPath: "",
    diffText: "",
    error: "",
    rootEl: null,
  };

  async function gitLoad() {
    git.error = "";
    try {
      git.status = await A.api("/api/git/status");
    } catch (e) {
      git.status = null;
      git.error = errText(e);
    }
    gitRender();
  }

  async function gitDiff(file) {
    git.diffPath = file.path;
    git.diffText = "";
    gitRender();
    try {
      const res = await A.api("/api/git/diff?path=" + encodeURIComponent(file.path));
      git.diffText = String((res && res.diff) || "");
    } catch (e) {
      git.diffText = "";
      toast(errText(e), "err");
    }
    gitRender();
  }

  function gitRender() {
    const root = git.rootEl;
    if (!root) return;
    const body = q(root, ".git-body");
    if (!body) return;
    body.innerHTML = "";

    const s = git.status;
    if (!s) {
      body.appendChild(h("p", "panel-note", git.error || "Loading…"));
      return;
    }

    /* No git binary — say so plainly, never fake a clean working tree. */
    if (!s.available) {
      const box = h("div", "git-unavailable");
      box.appendChild(h("div", "git-unavail-title", "⎇ Git unavailable"));
      box.appendChild(h("p", "git-unavail-reason", s.reason || "git was not found on PATH"));
      box.appendChild(h("p", "git-hint", "Point Agency City at the git executable in Crew ▸ Settings, then press Refresh."));
      box.appendChild(h("p", "git-note", "Nothing can be shown until git is available — this is not a clean working tree."));
      body.appendChild(box);
      return;
    }

    /* Git is there, but the work site is not a repository. */
    if (!s.inRepo) {
      const box = h("div", "git-unavailable");
      box.appendChild(h("div", "git-unavail-title", "Not a git repository"));
      box.appendChild(h("p", "git-unavail-reason", s.reason || "the work site is not a git repository"));
      box.appendChild(h("p", "git-hint", "Start tracking the work site as a git repository to see changes here."));
      const act = h("div", "git-actions");
      const initBtn = h("button", "dbtn tiny primary", "Initialize repository");
      initBtn.type = "button";
      initBtn.onclick = async () => {
        initBtn.disabled = true;
        initBtn.textContent = "Initializing…";
        try {
          await A.api("/api/git/init", { method: "POST" });
          toast("Repository created in the work site.", "ok");
        } catch (e) {
          toast(errText(e), "err");
        }
        await gitLoad();
      };
      act.appendChild(initBtn);
      if (s.version) {
        act.appendChild(h("span", "git-chip", "git " + s.version.replace(/^git version /i, "")));
      }
      box.appendChild(act);
      body.appendChild(box);
      return;
    }

    const bar = h("div", "git-bar");
    bar.appendChild(h("span", "git-branch", s.branch || "(no branch)"));
    bar.appendChild(h("span", "git-chip", s.ahead + " ahead"));
    bar.appendChild(h("span", "git-chip", s.behind + " behind"));
    bar.appendChild(h("span", "git-chip", (s.files || []).length + " changed"));
    if (s.version) {
      bar.appendChild(h("span", "git-chip", "git " + s.version.replace(/^git version /i, "")));
    }
    body.appendChild(bar);

    const list = h("div", "git-list");
    const changed = s.files || [];
    if (!changed.length) {
      list.appendChild(h("p", "panel-note", "Working tree clean — no changed files."));
    } else {
      changed.forEach((f) => {
        const meta = GIT_STATUS[f.status] || { letter: "?", cls: "" };
        const btn = h("button", "git-file");
        btn.type = "button";
        btn.appendChild(h("span", "git-letter " + meta.cls, meta.letter));
        btn.appendChild(h("span", "git-path", f.path));
        if (f.staged) btn.appendChild(h("span", "git-staged", "staged"));
        btn.onclick = () => gitDiff(f);
        list.appendChild(btn);
      });
    }
    body.appendChild(list);

    const diff = h("div", "git-diff");
    if (git.diffPath) diff.appendChild(h("div", "git-diff-head", git.diffPath));
    const view = h("div", "git-diff-body");
    if (git.diffText) {
      git.diffText.split("\n").forEach((line) => {
        let cls = "";
        if (line.indexOf("@@") === 0) cls = "hunk";
        else if (line.indexOf("diff ") === 0 || line.indexOf("index ") === 0) cls = "meta";
        else if (line.indexOf("+++") === 0 || line.indexOf("---") === 0) cls = "meta";
        else if (line.indexOf("+") === 0) cls = "add";
        else if (line.indexOf("-") === 0) cls = "del";
        view.appendChild(h("div", "git-diff-line " + cls, line));
      });
    } else {
      view.appendChild(h("p", "panel-note", git.diffPath ? "No diff for this file." : "Click a file to see its diff."));
    }
    diff.appendChild(view);
    body.appendChild(diff);
  }

  function mountGit(root) {
    git.rootEl = root;
    root.innerHTML = [
      '<div class="panel-head">',
      '  <div class="panel-title"><span class="panel-ic">⎇</span> Git</div>',
      '  <div class="panel-tools"><button class="dbtn tiny git-refresh" type="button">Refresh</button></div>',
      "</div>",
      '<div class="git-body"></div>',
    ].join("\n");
    q(root, ".git-refresh").onclick = () => gitLoad();
    gitRender();
    gitLoad();
  }

  /* ---------------- usage ---------------- */

  const usage = { rootEl: null };

  function usageRender() {
    const root = usage.rootEl;
    if (!root) return;
    const u = A.state.usage || {};
    const perAgent = obj(u, "perAgent", "per_agent");
    const perDay = obj(u, "perDay", "per_day");
    const crew = A.state.crew || [];

    const tiles = [
      ["Messages", num(u, "messages", "messages")],
      ["Agent shifts", num(u, "agentShifts", "agent_shifts")],
      ["Loop runs", num(u, "loopRuns", "loop_runs")],
      ["Terminal runs", num(u, "terminalRuns", "terminal_runs")],
      ["Chars processed", A.fmtNum(num(u, "charsProcessed", "chars_processed"))],
      ["Est. tokens", A.fmtNum(num(u, "estTokens", "est_tokens"))],
    ];

    const html = [];
    const apiTok = num(u, "apiTokens", "api_tokens");
    const why = apiTok === 0 && (!A.state.providerSummary || A.state.providerSummary.toLowerCase().includes("simulation"))
      ? "Local simulation mode — every reply is composed locally from each agent's own definition file."
      : "Active provider mode: " + (A.state.providerSummary || "Configured provider") + ".";
    html.push('<div class="usage-banner">');
    html.push('<div class="usage-banner-big">API tokens spent: ' + esc(apiTok) + "</div>");
    html.push('<div class="usage-banner-why">' + esc(why) + "</div>");
    html.push("</div>");

    html.push('<div class="usage-tiles">');
    tiles.forEach((t) => {
      html.push('<div class="usage-tile"><div class="v">' + esc(t[1]) + '</div><div class="k">' + esc(t[0]) + "</div></div>");
    });
    html.push("</div>");

    html.push('<div class="usage-scroll">');
    html.push('<div><div class="usage-h">Per agent</div><div class="usage-agents"></div></div>');
    html.push('<div><div class="usage-h">Per day</div><div class="usage-days"></div></div>');
    html.push("</div>");
    root.innerHTML = html.join("\n");

    /* per agent — names and faces come from the crew roster */
    const agentsBox = q(root, ".usage-agents");
    const ids = crew.map((m) => m.id);
    Object.keys(perAgent).forEach((id) => {
      if (ids.indexOf(id) < 0) ids.push(id);
    });
    let maxChars = 0;
    ids.forEach((id) => {
      const a = perAgent[id] || {};
      const chars = num(a, "chars", "chars");
      if (chars > maxChars) maxChars = chars;
    });
    if (!ids.length) {
      agentsBox.appendChild(h("p", "panel-note", "No agents on the roster yet."));
    }
    ids.forEach((id) => {
      const member = crew.filter((m) => m.id === id)[0];
      const a = perAgent[id] || {};
      const chars = num(a, "chars", "chars");
      const messages = num(a, "messages", "messages");
      const shifts = num(a, "shifts", "shifts");
      const label = member ? (member.emoji || "") + " " + (member.displayName || id) : id;
      const row = h("div", "usage-agent-row");
      row.appendChild(h("span", "usage-agent-name", label));
      const bar = h("span", "usage-bar");
      const fill = h("i");
      fill.style.width = (maxChars ? Math.round((chars / maxChars) * 100) : 0) + "%";
      bar.appendChild(fill);
      row.appendChild(bar);
      row.appendChild(h("span", "usage-agent-num", messages + " msg · " + shifts + " shifts"));
      agentsBox.appendChild(row);
    });

    /* per day */
    const daysBox = q(root, ".usage-days");
    const days = Object.keys(perDay).sort().reverse();
    if (!days.length) {
      daysBox.appendChild(h("p", "panel-note", "Nothing recorded yet."));
    }
    days.forEach((day) => {
      const d = perDay[day] || {};
      const row = h("div", "usage-day");
      row.appendChild(h("span", "usage-day-date", day));
      row.appendChild(h("span", "usage-day-num",
        num(d, "messages", "messages") + " msg · " +
        num(d, "shifts", "shifts") + " shifts · " +
        num(d, "loopRuns", "loop_runs") + " loops · " +
        A.fmtNum(num(d, "chars", "chars")) + " chars"));
      daysBox.appendChild(row);
    });
  }

  function mountUsage(root) {
    usage.rootEl = root;
    usageRender();
    if (!A.state.usage) {
      A.api("/api/usage")
        .then((u) => {
          A.state.usage = u;
          usageRender();
        })
        .catch(() => { /* the panel keeps showing the zeroed view */ });
    }
  }

  /* ---------------- loops ---------------- */

  const loops = { rootEl: null, picked: {} };

  function crewMember(id) {
    return (A.state.crew || []).filter((m) => m.id === id)[0] || null;
  }

  function crewLabel(id) {
    const m = crewMember(id);
    return m ? (m.emoji || "") + " " + (m.displayName || id) : id;
  }

  function loopsRender() {
    const root = loops.rootEl;
    if (!root) return;
    const list = q(root, ".loops-list");
    if (!list) return;
    list.innerHTML = "";
    const data = A.state.loops || [];
    if (!data.length) {
      list.appendChild(h("p", "panel-note", "No loops yet — create one below."));
      return;
    }
    data.forEach((lp) => list.appendChild(loopsCard(lp)));
  }

  function loopsCard(lp) {
    const card = h("div", "loop-card");
    const top = h("div", "loop-top");
    top.appendChild(h("span", "loop-name", lp.name || "(unnamed loop)"));
    top.appendChild(h("span", "loop-chip " + (lp.enabled ? "on" : "off"), lp.enabled ? "enabled" : "disabled"));
    card.appendChild(top);
    card.appendChild(h("p", "loop-prompt", lp.prompt || ""));

    const meta = h("div", "loop-meta");
    meta.appendChild(h("span", null, "every " + fmtInterval(lp.intervalSec)));
    meta.appendChild(h("span", null, "next " + (lp.nextIn || fmtCountdown(lp.nextRun))));
    meta.appendChild(h("span", null, lp.runs + " runs"));
    meta.appendChild(h("span", null, "last " + fmtStamp(lp.lastRun)));
    const who = (lp.agentIds || []).map(crewLabel).join(" · ");
    if (who) meta.appendChild(h("span", null, who));
    card.appendChild(meta);

    const actions = h("div", "loop-actions");
    const toggle = h("button", "dbtn tiny", lp.enabled ? "Disable" : "Enable");
    toggle.type = "button";
    toggle.onclick = () => loopsToggle(lp);
    const run = h("button", "dbtn tiny primary", "Run now");
    run.type = "button";
    run.onclick = () => loopsRunNow(lp);
    const del = h("button", "dbtn tiny danger", "Delete");
    del.type = "button";
    del.onclick = () => loopsDelete(lp);
    actions.appendChild(toggle);
    actions.appendChild(run);
    actions.appendChild(del);
    card.appendChild(actions);
    return card;
  }

  async function loopsToggle(lp) {
    const want = !lp.enabled;
    try {
      const res = await A.api("/api/loops/" + encodeURIComponent(lp.id), {
        method: "PATCH",
        body: { enabled: want },
      });
      const applied = !!(res && res.enabled);
      if (applied === want) {
        toast(lp.name + (want ? " enabled" : " disabled"), "ok");
      } else {
        toast("This backend ignores the enabled flag — it can only edit name, prompt, agents and interval.", "err");
      }
      await A.refresh("loops");
    } catch (e) {
      toast(errText(e), "err");
    }
  }

  async function loopsRunNow(lp) {
    try {
      await A.api("/api/loops/" + encodeURIComponent(lp.id) + "/run", { method: "POST" });
      toast("\"" + lp.name + "\" is running now.", "ok");
      await A.refresh("loops");
    } catch (e) {
      toast(errText(e), "err");
    }
  }

  async function loopsDelete(lp) {
    if (!window.confirm("Delete the loop \"" + lp.name + "\"?")) return;
    try {
      await A.api("/api/loops/" + encodeURIComponent(lp.id), { method: "DELETE" });
      toast("Loop deleted.", "ok");
      await A.refresh("loops");
    } catch (e) {
      toast(errText(e), "err");
    }
  }

  function loopsRenderAgents() {
    const root = loops.rootEl;
    if (!root) return;
    const box = q(root, ".loop-agents");
    if (!box) return;
    box.innerHTML = "";
    const crew = A.state.crew || [];
    if (!crew.length) {
      box.appendChild(h("span", "panel-note", "No crew yet."));
      return;
    }
    crew.forEach((m) => {
      const label = h("label", "loop-agent" + (loops.picked[m.id] ? " on" : ""));
      const cb = h("input");
      cb.type = "checkbox";
      cb.value = m.id;
      cb.checked = !!loops.picked[m.id];
      cb.onchange = () => {
        if (cb.checked) loops.picked[m.id] = true;
        else delete loops.picked[m.id];
        label.classList.toggle("on", cb.checked);
      };
      label.appendChild(cb);
      label.appendChild(h("span", null, (m.emoji || "") + " " + (m.displayName || m.id)));
      box.appendChild(label);
    });
  }

  function loopsMountForm(root) {
    const form = q(root, ".loop-form");
    form.onsubmit = (e) => {
      e.preventDefault();
      const name = q(form, ".loop-name-in").value.trim();
      const prompt = q(form, ".loop-prompt-in").value.trim();
      const minutes = parseFloat(q(form, ".loop-interval-in").value);
      const ids = Object.keys(loops.picked);
      if (!prompt) {
        toast("Give the loop a prompt.", "err");
        return;
      }
      if (!ids.length) {
        toast("Pick at least one agent for the loop.", "err");
        return;
      }
      const intervalSec = Math.max(10, Math.round((isNaN(minutes) ? 5 : minutes) * 60));
      A.api("/api/loops", {
        body: { name: name, prompt: prompt, agentIds: ids, intervalSec: intervalSec },
      })
        .then(async () => {
          toast("Loop created.", "ok");
          q(form, ".loop-name-in").value = "";
          q(form, ".loop-prompt-in").value = "";
          loops.picked = {};
          loopsRenderAgents();
          await A.refresh("loops");
        })
        .catch((e) => toast(errText(e), "err"));
    };
  }

  function mountLoops(root) {
    loops.rootEl = root;
    root.innerHTML = [
      '<div class="panel-head">',
      '  <div class="panel-title"><span class="panel-ic">🔁</span> Loops</div>',
      "</div>",
      '<p class="panel-note loops-note">A loop fires locally on a schedule: the named agents walk to HQ and report back — no API tokens are spent.</p>',
      '<div class="loops-list"></div>',
      '<form class="loop-form">',
      '  <input class="loop-name-in" aria-label="Loop name" type="text" placeholder="Loop name (optional)" maxlength="60" autocomplete="off">',
      '  <textarea class="loop-prompt-in" aria-label="What the agents should report" rows="2" placeholder="What should the agents report?"></textarea>',
      '  <div class="loop-agents"></div>',
      '  <div class="loop-form-row">',
      '    <label class="loop-interval-label">every <input class="loop-interval-in" type="number" min="0.2" step="0.5" value="5"> minutes</label>',
      '    <button class="dbtn primary" type="submit">Create loop</button>',
      "  </div>",
      '  <p class="panel-note">The server clamps the interval to at least 10 seconds.</p>',
      "</form>",
    ].join("\n");

    loopsRenderAgents();
    loopsMountForm(root);
    loopsRender();
    A.refresh("loops");
  }

  /* ---------------- wiring ---------------- */

  A.bus.on("usage", () => usageRender());
  A.bus.on("ws:usage", () => usageRender());
  A.bus.on("state:refreshed", (what) => {
    if (what === "loops" || what === "all") loopsRender();
    if (what === "all") usageRender();
  });

  A.registerPanel({ id: "terminal", title: "Terminal", icon: "▶", mount: mountTerminal });
  A.registerPanel({ id: "browser", title: "Browser", icon: "🌐", mount: mountBrowser });
  A.registerPanel({ id: "files", title: "Files", icon: "📁", mount: mountFiles });
  A.registerPanel({ id: "git", title: "Git", icon: "⎇", mount: mountGit });
  A.registerPanel({ id: "usage", title: "Usage", icon: "📊", mount: mountUsage });
  A.registerPanel({ id: "loops", title: "Loops", icon: "🔁", mount: mountLoops });
})();
