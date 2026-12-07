# Agency City 🏙️

![Agency City](docs/preview-city.png)

An agent agency where your AI agents live as characters in a city. Each agent
has a house; when you call it in chat, the character walks to **company HQ**,
clocks in, does the work and streams its reply back to you.

Agent definitions come from an **agency folder** of `.md` files (name, emoji,
colour, vibe, personality — e.g. `agency-agents-main/engineering/engineering-frontend-developer.md`).

## Run

```powershell
cd agency-city
cargo run -- --agency ..\agency-agents-main --port 8787
```

Then open **http://localhost:8787**.

The server finds its own project folder (the one holding `static/`), so it
works no matter which directory you launch it from. Data lives in
`agency-city/data/` — delete `config.json` to redo onboarding, or press ⚙️.

## First launch

Interactive 5-stage + HQ Summary onboarding (`static/js/onboarding/`):

1. **Company Setup** — company name, free-text description, and what agents call you
2. **Build Your AI Workforce** — dynamic `agent.md` catalog, description-driven recommendations, agent inspection, and per-agent Name / Personality / Purpose customization
3. **Connect AI Providers** — BYOK (OpenAI-compatible, Anthropic-compatible, Gemini), Coding Agent Accounts (Kilo Code, Qwen Code, MiniMax, OpenCode, Qoder), verified Free Models Only mode, or Local Simulation mode
4. **Work Folder & GitHub** — readable/writable folder validation, folder browser, security boundary info, and optional GitHub PAT / OAuth Device Flow repo clone or remote link
5. **Tools & Composio** — optional Composio API key verification, local `SKILL.md` bundles, probed Agent CLIs, and MCP servers
6. **Initialize Your Agency** — summary screen & **Enter Your Agency HQ**

You can also run the companion terminal setup wizard before launching to pre-populate `.env` with external API keys and tokens:

```bash
./scripts/setup-wizard.sh
```

## Provider modes & token accounting

- **Local Simulation (0 API tokens)** — replies are composed locally from each agent's `.md` definition and personality (`0 API tokens · Local`).
- **Free Models Only** — discovers live zero-cost models from official catalogs (`api.kilo.ai`, `opencode.ai/zen`, and keyed Google Gemini free tier) and enforces the restriction in the backend.
- **BYOK / Coding Agent Providers** — streams real replies over OpenAI-compatible, Anthropic-compatible, or Gemini APIs with secrets stored in OS credential storage (`keyring`).

## Bring your own tools (optional)

At setup you can hand the agency extra capabilities. Nothing here is required —
the step can be skipped, and tools can be added later from **Crew ▸ Settings**.

- **Skills** — bundles with a `SKILL.md`, found in `~/.minimax/skills`,
  `~/.claude/skills`, a `skills/` folder in the work site, or any folder you
  import.
- **Agent CLIs** — the integrations in the agency folder: Codex, Claude Code,
  Qwen Code, Gemini CLI, Cursor, Copilot, OpenCode, Windsurf, Aider, Kimi,
  Zcode, OpenClaw, Antigravity, Vibe and more.
- **MCP servers** — e.g. `mcp-memory` from the agency folder.

Anything you pick is stored with the company and marked *in your agency* in the
Crew panel. Re-running onboarding keeps the tools you already had, and keeps
every agent's saved personality.

## The workbench 🧰

Press 🧰 in the chat header (or the dock tab strip) to open the right-hand
workbench. Six panels:

| Panel | What it does |
| --- | --- |
| **Terminal** | Runs shell commands inside the work site; output streams back live, with exit codes and command history. |
| **Browser** | Loads a local page over `http://` in a sandboxed frame, with quick links for `127.0.0.1`, `localhost` and your LAN IP. |
| **Files** | Tree of the work site; click a file to read it. |
| **Git** | Branch, changed files and per-file diffs. If git is not installed it says so instead of pretending the tree is clean. |
| **Usage** | Message/shift/loop counters, per-agent breakdown, and the zero-token statement. |
| **Loops** | Recurring work that fires on a schedule. |

## The composer

Modelled on the modern agent CLIs:

- **＋** menu — attach a file, attach a skill, create a loop, usage report
- **@** mentions an agent (or starts a file path)
- **/** opens a command menu: `/help /usage /loop /attach /skill /terminal
  /browser /git /files /crew /agents /clear /work`
- **!** sends the rest of the line to the terminal instead of the chat
- Files upload into `<work site>/.agency/uploads/` and travel with the message
- Skills (local capabilities found in `~/.minimax/skills`, `~/.claude/skills`,
  the work site or the agency's `integrations/`) attach to the message

## Loops 🔁

A loop is recurring work with no API cost. When it comes due the named agents
walk to HQ, work, and report back into the chat on their own — the city keeps
running without you typing. Create one from the composer (`/loop`) or the
Loops panel; every loop shows its interval and a live countdown.

## Crew 👥

Open **Crew** to give each resident their identity:

- **Name** — with a 🎲 button that suggests a friendly unused name
- **Emoji** and **colour** — they show on the house sign and the character
- **Job title**, **archetype**, **traits**, **tone**, **verbosity**
- **Greeting** and **catchphrase** — these change what the agent actually says

Traits, tone and verbosity feed straight into the reply, so a blunt agent
answers differently from a playful one. The same panel lists the skills on
hand and lets you set the work site, the git binary and the skills folder.

## How calling works

- Type a message — the server routes it to the best-matching agent by name,
  division and description keywords.
- `@Name` calls that specific agent (up to three at once). Each called agent
  gets its own bubble.
- Clicking a house or HQ pre-fills a mention in the composer.
- The character walks from its house to HQ, a window lights up, and the reply
  streams in word by word. Agents stay at their desk a while, then walk home.

## Server options

```
--agency <path>   agency folder to scan (default: ..\agency-agents-main)
--port <port>     HTTP port (default: 8787)
```

## API

```
GET  /api/state             onboarding state, work site, git availability, local IPs
GET  /api/agents            catalogue of every agent in the agency folder
GET  /api/crew              roster + saved personalities
GET  /api/names             name pool, trait, archetype, tone and verbosity lists
GET  /api/skills            discoverable skills and integrations
GET  /api/usage             usage report
GET  /api/loops             recurring tasks
POST /api/loops             create a loop
PATCH /api/loops/:id        update a loop
DELETE /api/loops/:id       delete a loop
POST /api/loops/:id/run     fire a loop now
GET  /api/files/tree        work-site tree
GET  /api/files/read        read one file
POST /api/terminal          run a command, output streams over /ws
GET  /api/git/status        branch + changed files
GET  /api/git/diff          unified diff for one file
GET  /api/browser           fetch a local http:// page
POST /api/upload            store an attached file in the work site
POST /api/agents/profile    save an agent's identity + personality
POST /api/settings          work site, git binary, skills folder
POST /api/skills/scan       import a skills folder
POST /api/onboarding        save the wizard result
POST /api/chat              send a message with attachments, skills and agents
WS   /ws                    live events: agent state, chat deltas, loops, terminal, usage
```

## Safety notes

- The terminal runs in the **work site** folder, on this machine, as you.
- File reads and the file tree refuse any path that escapes the work site.
- The browser preview only opens `http://` on localhost or a private-range IP.
- The server binds to `127.0.0.1` — it is not reachable from the network.


---

![The workbench](docs/preview-workbench.png)
