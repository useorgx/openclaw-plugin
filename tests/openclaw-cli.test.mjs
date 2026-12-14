import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function importFreshModule() {
  const url = new URL("../dist/http/helpers/openclaw-cli.js", import.meta.url);
  url.searchParams.set("t", `${Date.now()}-${Math.random()}`);
  return import(url.href);
}

test("normalizeOpenClawProvider maps supported aliases", async () => {
  const mod = await importFreshModule();

  assert.equal(mod.normalizeOpenClawProvider("openai"), "openai");
  assert.equal(mod.normalizeOpenClawProvider("openai-codex"), "openai");
  assert.equal(mod.normalizeOpenClawProvider("open-router"), "openrouter");
  assert.equal(mod.normalizeOpenClawProvider("open_router"), "openrouter");
  assert.equal(mod.normalizeOpenClawProvider("claude"), "anthropic");
  assert.equal(mod.normalizeOpenClawProvider("auto"), null);
  assert.equal(mod.normalizeOpenClawProvider(""), null);
});

test("runCommandCollect terminates nested child process group on timeout", async (t) => {
  if (process.platform === "win32") {
    t.skip("POSIX process group termination test");
    return;
  }
  const mod = await importFreshModule();
  const dir = mkdtempSync(join(tmpdir(), "openclaw-cli-pgid-"));
  const pidFile = join(dir, "grandchild.pid");
  t.after(() => {
    try {
      const raw = readFileSync(pidFile, "utf8").trim();
      const pid = Number(raw);
      if (Number.isFinite(pid) && pid > 0) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // already gone
        }
      }
    } catch {
      // ignore
    }
    rmSync(dir, { recursive: true, force: true });
  });

  const parentScript = `
    const { spawn } = require("node:child_process");
    const { writeFileSync } = require("node:fs");
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
    setInterval(() => {}, 1000);
  `;

  await assert.rejects(
    mod.runCommandCollect({
      command: process.execPath,
      args: ["-e", parentScript],
      timeoutMs: 350,
    }),
    /Command timed out after 350ms/
  );

  const grandchildPid = Number(readFileSync(pidFile, "utf8").trim());
  assert.ok(Number.isFinite(grandchildPid) && grandchildPid > 0, "expected grandchild pid to be recorded");

  const deadline = Date.now() + 1500;
  while (Date.now() < deadline && mod.isPidAlive(grandchildPid)) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(
    mod.isPidAlive(grandchildPid),
    false,
    `expected grandchild pid ${grandchildPid} to be killed with process group`
  );
});
