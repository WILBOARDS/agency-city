---
name: new-panel
description: Scaffold a new frontend module for agency-city (an IIFE on window.Agency, its CSS file, and the index.html tags). Use when adding a new panel, overlay, or onboarding stage.
disable-model-invocation: true
argument-hint: <name> [onboarding]
---

Scaffold a new frontend module named `$ARGUMENTS` (first word = name, lowercase; optional second word `onboarding` for an onboarding stage).

First read `agency-city/static/index.html`, `agency-city/static/js/core.js`, and the closest existing module (`settings.js` for a panel/overlay, or a file in `static/js/onboarding/` for a stage) and mirror their structure and the `window.Agency` APIs they actually use (event bus, state, panel registry). Don't invent APIs.

Create:
1. `agency-city/static/js/<name>.js` (or `static/js/onboarding/<name>.js`) — a `"use strict"` IIFE attached to `window.Agency`, using `A = window.Agency` and `A.esc()` for escaping any interpolated text.
2. `agency-city/static/css/<name>.css` — only if the module needs its own styles; reuse existing CSS variables/classes from `style.css`.
3. In `agency-city/static/index.html`: add the `<link>`/`<script>` tags in the correct load order (after `core.js` and any module it depends on; onboarding stages go with the other `onboarding/*.js` tags). Use the same `?v=` string as the other tags.

Then run `node --check` on the new JS file and tell the user which files were created and where the module hooks into the app.
