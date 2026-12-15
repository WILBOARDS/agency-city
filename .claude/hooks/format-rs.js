// PostToolUse hook: rustfmt the edited Rust file (repo is rustfmt-clean, edition 2021).
const { spawnSync } = require("child_process");
let raw = "";
process.stdin.on("data", (d) => (raw += d));
process.stdin.on("end", () => {
  let input;
  try { input = JSON.parse(raw); } catch { return; }
  const f = (input.tool_response && input.tool_response.filePath) ||
            (input.tool_input && input.tool_input.file_path) || "";
  if (!/[\\/]agency-city[\\/]src[\\/].*\.rs$/.test(f)) return;
  const r = spawnSync("rustfmt", ["--edition", "2021", f], { encoding: "utf8" });
  if (r.status !== 0) {
    // Usually a syntax error mid-edit; report it back without blocking.
    process.stderr.write("rustfmt failed on " + f + ":\n" + (r.stderr || r.stdout || r.error));
    process.exit(2);
  }
});
