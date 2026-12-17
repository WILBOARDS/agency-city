/* Stage 4 — Work Folder & Optional GitHub Connection */
(function () {
  "use strict";
  const A = window.Agency;
  const esc = (s) => A.esc(s);

  let devicePollTimer = null;
  let deviceInfo = null;
  let reposList = [];

  async function render(host, ctx) {
    const d = ctx.draft;
    const defaultFolder = A.state.workspaceRoot || "";
    if (!d.workspacePath) d.workspacePath = defaultFolder;

    let ghStatus = { connected: false, link: {}, clientIdConfigured: false };
    try {
      ghStatus = await A.api("/api/github/status");
      if (ghStatus.connected && ghStatus.user) {
        d.github.connected = true;
        d.github.username = ghStatus.user.login;
        if (ghStatus.link) {
          d.github.repoFullName = ghStatus.link.repoFullName || d.github.repoFullName || "";
          d.github.remoteUrl = ghStatus.link.remoteUrl || d.github.remoteUrl || "";
        }
        ctx.saveDraft();
      }
    } catch {
      /* optional */
    }

    const v = d.workspaceValidated;
    const vBadge = v
      ? v.readable && v.writable
        ? '<span class="ob-badge ok">Verified readable & writable ✓</span>'
        : '<span class="ob-badge warn">' + esc(v.message) + "</span>"
      : '<span class="ob-badge">Not validated yet</span>';

    host.innerHTML =
      '<div class="ob-card">' +
        '<div class="ob-card-head"><h3>Work Folder Selection</h3>' + vBadge + "</div>" +
        '<div class="ob-hint" style="margin-top:0">Detected default folder: <code>' + esc(defaultFolder || "workspace") + "</code></div>" +
        '<div class="ob-row" style="margin-bottom:10px">' +
          '<input id="ob-wf-path" class="ob-input" aria-label="Work folder path" style="flex:1" type="text" spellcheck="false" value=""' + esc(d.workspacePath) + '">' +
          '<button type="button" class="btn ghost sm" id="ob-wf-browse">Browse…</button>' +
          '<button type="button" class="btn primary sm" id="ob-wf-validate">Validate</button>' +
        "</div>" +
        '<div id="ob-wf-msg"></div>' +
        '<div class="ob-warn" style="margin-top:10px;margin-bottom:0">' +
          "<strong>Used for:</strong> terminal commands, the file tree, Git status & diffs, and uploaded attachments.<br>" +
          "<strong>Security boundary:</strong> file reads, the file tree, and terminal execution are strictly restricted to this folder — any path that escapes it is refused." +
        "</div>" +
      "</div>" +
      '<div class="ob-card" id="ob-gh-card">' +
        '<div class="ob-card-head"><h3>Connect GitHub (Optional)</h3>' +
          '<span class="ob-badge ' + (ghStatus.connected ? "ok" : "") + '">' +
            (ghStatus.connected ? "Connected as @" + esc(ghStatus.user ? ghStatus.user.login : d.github.username) : "Optional · Skippable") +
          "</span>" +
        "</div>" +
        '<div id="ob-gh-body"></div>' +
      "</div>";

    const pathInp = host.querySelector("#ob-wf-path");
    pathInp.oninput = () => {
      d.workspacePath = pathInp.value;
      d.workspaceValidated = null;
      ctx.saveDraft();
    };

    const runValidate = async (createIfMissing) => {
      try {
        const res = await A.api("/api/workspace/validate", {
          body: { path: pathInp.value.trim(), createIfMissing: !!createIfMissing },
        });
        d.workspaceValidated = res;
        if (res.exists) d.workspacePath = res.path;
        ctx.saveDraft();
        if (!res.exists) {
          host.querySelector("#ob-wf-msg").innerHTML =
            '<div class="ob-warn" style="margin-bottom:0">' + esc(res.message) +
            ' <button type="button" class="btn sm primary" id="ob-wf-create" style="margin-left:8px">Create Folder</button></div>';
          host.querySelector("#ob-wf-create").onclick = () => runValidate(true);
        } else {
          await render(host, ctx);
        }
      } catch (e) {
        ctx.showError(e.message);
      }
    };

    host.querySelector("#ob-wf-validate").onclick = () => runValidate(false);
    host.querySelector("#ob-wf-browse").onclick = () => openFolderBrowser(pathInp.value.trim(), host, ctx);

    renderGitHubBody(host.querySelector("#ob-gh-body"), host, ctx, ghStatus);
  }

  async function openFolderBrowser(startPath, parentHost, ctx) {
    ctx.openModal("Choose Work Folder", async (body) => {
      const loadDir = async (p) => {
        body.innerHTML = '<div class="ob-hint">Loading folders…</div>';
        try {
          const listing = await A.api("/api/workspace/dirs?path=" + encodeURIComponent(p || ""));
          body.innerHTML =
            '<div class="ob-row" style="justify-content:space-between">' +
              '<code>' + esc(listing.current) + "</code>" +
              '<div class="ob-row">' +
                (listing.parent ? '<button type="button" class="btn sm ghost" id="ob-dir-up">↑ Up</button>' : "") +
                '<button type="button" class="btn sm primary" id="ob-dir-pick">Select This Folder</button>' +
              "</div>" +
            "</div>" +
            '<div class="ob-dir-list">' +
              (listing.dirs.length
                ? listing.dirs.map((dir) => '<button type="button" class="ob-dir-item" data-dir="' + esc(dir.path) + '">📁 ' + esc(dir.name) + "</button>").join("")
                : '<div class="ob-hint" style="padding:12px">No subfolders here.</div>') +
            "</div>";

          if (listing.parent) {
            body.querySelector("#ob-dir-up").onclick = () => loadDir(listing.parent);
          }
          body.querySelector("#ob-dir-pick").onclick = async () => {
            ctx.draft.workspacePath = listing.current;
            ctx.draft.workspaceValidated = null;
            ctx.saveDraft();
            ctx.closeModal();
            await render(parentHost, ctx);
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

  function renderGitHubBody(container, parentHost, ctx, ghStatus) {
    const d = ctx.draft;
    if (ghStatus.connected) {
      container.innerHTML =
        '<p class="ob-hint" style="margin-top:0">Minimum scopes: repository read/write. ' +
          (d.github.repoFullName ? 'Selected repo: <strong>' + esc(d.github.repoFullName) + "</strong>" : "Pick a repository to clone or link to your work folder.") +
        "</p>" +
        '<div class="ob-row" style="margin-bottom:10px">' +
          '<button type="button" class="btn sm primary" id="ob-gh-load-repos">Load My Repositories</button>' +
          '<button type="button" class="btn sm danger" id="ob-gh-disconnect">Disconnect</button>' +
        "</div>" +
        '<div id="ob-gh-repos"></div>';

      const paintRepos = () => {
        const box = container.querySelector("#ob-gh-repos");
        if (!reposList.length) return;
        box.innerHTML =
          '<div class="ob-row" style="margin-bottom:8px">' +
            '<select id="ob-gh-repo-sel" class="ob-select" style="flex:1">' +
              reposList.map((r) => '<option value="' + esc(r.fullName) + '">' + esc(r.fullName) + (r.private ? " (private)" : "") + "</option>").join("") +
            "</select>" +
            '<button type="button" class="btn sm ghost" id="ob-gh-clone">Clone into Work Folder</button>' +
            '<button type="button" class="btn sm ghost" id="ob-gh-link">Link as Origin</button>' +
          "</div>";

        const selRepo = () => reposList.find((r) => r.fullName === box.querySelector("#ob-gh-repo-sel").value);
        box.querySelector("#ob-gh-clone").onclick = async () => {
          const r = selRepo();
          if (!r) return;
          try {
            const res = await A.api("/api/github/clone", {
              body: { workspacePath: d.workspacePath, cloneUrl: r.cloneUrl, fullName: r.fullName },
            });
            d.github.repoFullName = r.fullName;
            d.github.remoteUrl = r.cloneUrl;
            ctx.saveDraft();
            A.toast(res.message || "Cloned repository.", "ok");
            await render(parentHost, ctx);
          } catch (e) {
            ctx.showError(e.message);
          }
        };
        box.querySelector("#ob-gh-link").onclick = async () => {
          const r = selRepo();
          if (!r) return;
          try {
            const res = await A.api("/api/github/link", {
              body: { workspacePath: d.workspacePath, cloneUrl: r.cloneUrl, fullName: r.fullName },
            });
            d.github.repoFullName = r.fullName;
            d.github.remoteUrl = r.cloneUrl;
            ctx.saveDraft();
            A.toast(res.message || "Connected remote origin.", "ok");
            await render(parentHost, ctx);
          } catch (e) {
            ctx.showError(e.message);
          }
        };
      };
      if (reposList.length) paintRepos();

      container.querySelector("#ob-gh-load-repos").onclick = async () => {
        try {
          reposList = await A.api("/api/github/repos");
          paintRepos();
        } catch (e) {
          ctx.showError(e.message);
        }
      };
      container.querySelector("#ob-gh-disconnect").onclick = async () => {
        await A.api("/api/github/disconnect", { method: "POST" });
        d.github = { connected: false, username: "", repoFullName: "", remoteUrl: "" };
        reposList = [];
        ctx.saveDraft();
        await render(parentHost, ctx);
      };
      return;
    }

    container.innerHTML =
      '<p class="ob-hint" style="margin-top:0">Agency City works fully without GitHub. If you want to clone or push repositories, connect with a Personal Access Token (<code>repo</code> scope) or OAuth Device Flow. A failed connection never blocks onboarding.</p>' +
      '<div class="ob-row" style="margin-bottom:10px">' +
        '<input id="ob-gh-pat" aria-label="GitHub personal access token" class="ob-input" style="flex:1" type="password" autocomplete="off" placeholder="ghp_... (Personal Access Token with repo scope)">' +
        '<button type="button" class="btn sm primary" id="ob-gh-pat-btn">Verify PAT</button>' +
      "</div>" +
      '<div class="ob-row">' +
        '<input id="ob-gh-cid" aria-label="GitHub OAuth app client ID" class="ob-input" style="flex:1" type="text" placeholder="' + (ghStatus.clientIdConfigured ? "OAuth App Client ID configured via .env" : "Optional: GitHub OAuth App Client ID for Device Flow") + '">' +
        '<button type="button" class="btn sm ghost" id="ob-gh-device-btn">Start OAuth Device Flow</button>' +
      "</div>" +
      '<div id="ob-gh-device-box" style="margin-top:8px"></div>';

    container.querySelector("#ob-gh-pat-btn").onclick = async () => {
      const token = container.querySelector("#ob-gh-pat").value.trim();
      try {
        await A.api("/api/github/pat", { body: { token } });
        A.toast("GitHub connected!", "ok");
        await render(parentHost, ctx);
      } catch (e) {
        ctx.showError(e.message);
      }
    };

    container.querySelector("#ob-gh-device-btn").onclick = async () => {
      const clientId = container.querySelector("#ob-gh-cid").value.trim();
      try {
        deviceInfo = await A.api("/api/github/device/start", { body: { clientId } });
        const box = container.querySelector("#ob-gh-device-box");
        box.innerHTML =
          '<div class="ob-banner"><span>Visit <a href="' + esc(deviceInfo.verificationUri) + '" target="_blank" rel="noreferrer">' + esc(deviceInfo.verificationUri) + '</a> and enter code <code>' + esc(deviceInfo.userCode) + '</code></span></div>';
        clearInterval(devicePollTimer);
        devicePollTimer = setInterval(async () => {
          try {
            const p = await A.api("/api/github/device/poll", { body: { clientId, deviceCode: deviceInfo.deviceCode } });
            if (p.status === "complete") {
              clearInterval(devicePollTimer);
              A.toast("GitHub connected via Device Flow!", "ok");
              await render(parentHost, ctx);
            } else if (p.status === "error") {
              clearInterval(devicePollTimer);
              ctx.showError(p.error);
            }
          } catch (err) {
            clearInterval(devicePollTimer);
            ctx.showError(err.message);
          }
        }, Math.max(5, deviceInfo.interval || 5) * 1000);
      } catch (e) {
        ctx.showError(e.message);
      }
    };
  }

  async function validate(ctx) {
    const d = ctx.draft;
    const p = String(d.workspacePath || "").trim();
    if (!p) return "Choose a work folder before continuing.";
    if (!d.workspaceValidated) {
      const res = await A.api("/api/workspace/validate", { body: { path: p, createIfMissing: false } });
      if (!res.exists) return "That work folder does not exist yet — click Validate and confirm Create Folder.";
      if (!res.readable || !res.writable) return res.message;
      d.workspaceValidated = res;
      d.workspacePath = res.path;
      ctx.saveDraft();
    } else if (!d.workspaceValidated.readable || !d.workspaceValidated.writable) {
      return d.workspaceValidated.message;
    }
    return null;
  }

  A.OnboardingStages.workfolder = { render, validate };
})();
