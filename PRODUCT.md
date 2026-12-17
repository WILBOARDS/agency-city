# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Non-technical operators who run a small agency of AI agents on their own computer. They want to hand work to the agents and see what happened, without writing code. Confirmed in the interview.

The operator installs and starts the app themselves, with no terminal. The intended delivery is a packaged launcher (installer or executable) that the operator double-clicks. Confirmed by the operator. It is not built: the current start command is `cargo run` in a terminal.

## Product Purpose

Agency City is a local workspace where AI agents live as residents of a small city. Each agent has a house. When the operator calls one in chat, it walks to company HQ, works, and streams its reply back. Loops let agents do recurring work on a schedule and report back without being asked.

Success is a daily habit built on Loops: operators come back every day and let Loops run recurring work on their own. Confirmed by the operator. No metric or target is set yet.

## Positioning

Agents are visible residents of a shared city, not rows in a settings dashboard. Simulated replies run locally at zero API-token cost, and real AI providers can be added with the operator's own keys. Confirmed by the operator.

## Operating Context

- Runs on the operator's own machine. The server binds to 127.0.0.1 and is opened in a browser at localhost.
- Works inside a chosen "work site" folder, which the terminal, file browser, and git panels use.
- Agent definitions come from a folder of persona `.md` files (`agency-agents-main/`, vendored upstream data).
- The three core jobs carry equal weight: calling an agent in chat and reading its reply; running recurring Loops; checking progress through status and Usage.
- Developer tools (Terminal, Browser preview, Files, Git) sit beside the chat and stay hidden until the operator opens them from the workbench or a `/` command.

## Capabilities and Constraints

- Built: office map with agent homes and HQ travel; chat with `@` mentions, `/` commands, `!` terminal passthrough, and file uploads; workbench panels (Terminal, Browser, Files, Git, Usage, Loops); Crew panel for each agent's identity; guided onboarding; BYOK provider support (OpenAI-compatible, Anthropic-compatible, Gemini) alongside Local Simulation.
- Backend: Rust with Axum 0.8. Frontend: vanilla JavaScript and CSS with no bundler or npm.
- Persistence: plain JSON files in `agency-city/data/`. The SQLite plan in `prompt v1.2.txt` is not built.
- Secrets: stored in the OS credential store and never sent to frontend JavaScript.
- Platform: Windows-oriented today (Git path probe, Windows Credential Manager). The shared release is meant to support Windows, macOS, and Linux. Confirmed by the operator. macOS and Linux support is not built.
- Distribution: a packaged launcher for each supported OS is the intended route. Not built.
- Terminology: residents, houses, HQ, work site, Loops, Crew.

## Brand Commitments

- Name: "Agency City" is the name to keep. Confirmed by the operator.
- Each resident has a name, emoji, colour, and personality, and those traits change how the agent replies.

## Evidence on Hand

- `agency-city/docs/preview-city.png` and `agency-city/docs/preview-workbench.png`: screenshots referenced by the README.
- `agency-agents-main/`: upstream agent persona definitions, about 29 top-level divisions.
- `LICENSE`: MIT, copyright 2026.
- `prompt v1.2.txt` and `onboarding.txt`: product and onboarding specs. Onboarding stages 3–5 are only partly built.
- No user research, testimonials, metrics, or deployment evidence exist yet.

## Product Principles

1. An operator never needs code or a terminal to call an agent and read its reply.
2. Calling agents, running Loops, and checking progress are equally central.
3. Simulated work is labelled as simulated. The app never claims an agent ran a command or finished a task it did not run.
4. Works with zero API keys and zero token cost by default. Real providers are optional.
5. Local by default: bound to localhost, with keys kept in the OS credential store.
