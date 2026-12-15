// PostToolUse hook: syntax-check edited frontend JS (no bundler/linter in this repo).
// Reads the hook JSON from stdin; exits 2 (stderr fed back to Claude) on a syntax error.
const { spawnSync } = require("child_process");
let raw = "";
process.stdin.on("data", (d) => (raw += d));
process.stdin.on("end", () => {
  let input;
  try { input = JSON.parse(raw); } catch { return; }
  const f = (input.tool_response && input.tool_response.filePath) ||
            (input.tool_input && input.tool_input.file_path) || "";
  const p = f.replace(/\\/g, "/");
  if (!/\/agency-city\/static\/js\/.*\.js$/.test(p)) return;
  const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
  if (r.status !== 0) {
    process.stderr.write("JS syntax error in " + f + ":\n" + (r.stderr || r.stdout));
    process.exit(2);
  }
});
