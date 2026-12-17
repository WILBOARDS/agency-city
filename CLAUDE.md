# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Layout

- `agency-city/` — the app (Rust axum server + vanilla JS frontend). All code work happens here.
- `agency-agents-main/` — vendored upstream agent persona `.md` files. It is data passed to the server via `--agency`; don't edit it as part of app work.
- `skills/` — gitignored third-party skill repo clones, each with its own `.git`. Not part of this repo's code; ignore their CLAUDE.md/AGENTS.md files.
- `prompt v1.2.txt` is the source of truth for what the app should be (v1.0/v1.1 are history). `onboarding.txt` specs the onboarding flow. The spec lists SQLite/SQLx, but state is actually JSON files in `agency-city/data/`.

## Run and test (from `agency-city/`)

- Run: `cargo run -- --agency ..\agency-agents-main --port 8787`, then open http://localhost:8787 (binds 127.0.0.1 only).
- Test: `cargo test` — Rust unit tests only (`#[cfg(test)]` in agents, credentials, main, providers, workspace). There are no JS tests.
- Default provider is Local Simulation, so no API keys or external services are needed to run.
- Delete `agency-city/data/config.json` to redo onboarding.

## Frontend conventions

- Static files are served from disk, not embedded. Editing `static/` needs no Rust rebuild, only a reload.
- No bundler, no npm. Scripts are plain `<script>` tags in `static/index.html`, and load order matters. Each module is a `"use strict"` IIFE attached to the global `window.Agency` (event bus, shared state, API bridge, panel registry, websocket). Use `A.esc()` for HTML escaping.
- Every `<script>`/`<link>` in `index.html` carries the same `?v=` cache-bust string (currently `0.8`). When you change any static JS/CSS, bump it on all tags together.
- A new JS or CSS file needs its tag added to `index.html` in the right order.
- `static/css/a11y.css` loads last and owns keyboard focus, reduced motion, and touch-target rules. Put any new focus or motion override there. Shared colour, radius, and font tokens live in `:root` in `static/style.css`.

## Gotchas

- The code is Windows-oriented: `git.rs` probes hardcoded `C:\Program Files\Git\...` paths, and secrets saved via the UI go to the OS keyring (Windows Credential Manager).
- `.env` is read from `agency-city/` and its parent and never overrides existing env vars.
- The Terminal panel runs arbitrary shell commands in the user's work site, so keep path-escape protections intact when touching it.

## Git

- Use a feature branch per change and open a PR. Don't commit to `main`.
