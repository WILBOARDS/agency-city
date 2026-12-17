---
name: verify-city
description: Build and test agency-city, then start the server and confirm it responds on 127.0.0.1:8787. Use to check a change works end to end.
disable-model-invocation: true
---

Verify the `agency-city` app from the repo root. Report each step's result plainly; stop at the first failure and show its output.

1. `cd agency-city && cargo build` — must succeed.
2. `cargo test` — report pass/fail counts. (Rust unit tests only; there are no JS tests.)
3. Start the server in the background: `cargo run -- --agency ..\agency-agents-main --port 8787`. If port 8787 is already in use, pick another free port with `--port` rather than stopping whatever holds it.
4. Request `http://127.0.0.1:<port>/` and check it returns 200 with the `index.html` content. Also request one static asset (e.g. `/static/js/core.js`) and confirm 200.
5. Stop only the server process you started.

Notes:
- The server binds 127.0.0.1 only and defaults to Local Simulation, so no API keys are needed.
- Static files are served from disk, so JS/CSS-only changes don't need a rebuild; steps 1–2 matter for Rust changes.
