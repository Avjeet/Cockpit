#!/usr/bin/env node
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { copyFile, mkdir, access } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { listLiveSessions, type CockpitSession } from "../src/session-file.ts";

const SCRIPT = fileURLToPath(import.meta.url);
const PROJECT_ROOT = fileURLToPath(new URL("../", import.meta.url));

async function main(): Promise<void> {
  const cmd = process.argv[2] ?? "open";
  switch (cmd) {
    case "serve":
      return runServe();
    case "open":
      return runOpen();
    case "status":
      return runStatus();
    case "menu-bar":
      return runMenuBar(process.argv[3]);
    case "--help":
    case "-h":
    case "help":
      printHelp();
      return;
    default:
      console.error(`unknown command: ${cmd}`);
      printHelp();
      process.exitCode = 1;
  }
}

async function runMenuBar(sub: string | undefined): Promise<void> {
  const dest = join(homedir(), "Library", "Application Support", "xbar", "plugins");
  const pluginPath = join(dest, "cockpit.30s.sh");
  const sourcePath = join(PROJECT_ROOT, "menu-bar", "cockpit.30s.sh");

  if (sub === "uninstall") {
    try {
      const { unlink } = await import("node:fs/promises");
      await unlink(pluginPath);
      console.log("Removed:", pluginPath);
    } catch {
      console.log("Nothing to remove at", pluginPath);
    }
    return;
  }

  // Default: install
  // Check that xbar is installed
  let xbarInstalled = false;
  for (const dir of ["/Applications/xbar.app", join(homedir(), "Applications", "xbar.app")]) {
    try { await access(dir); xbarInstalled = true; break; } catch {}
  }
  if (!xbarInstalled) {
    console.log("xbar isn't installed yet. To install:");
    console.log();
    console.log("  brew install --cask xbar");
    console.log();
    console.log("Or download from https://xbarapp.com/");
    console.log();
    console.log("After installing xbar, run `cockpit menu-bar` again to install the cockpit plugin.");
    return;
  }

  await mkdir(dest, { recursive: true });
  await copyFile(sourcePath, pluginPath);
  // Make sure it's executable
  await import("node:fs/promises").then((m) => m.chmod(pluginPath, 0o755));
  console.log("Installed cockpit plugin to:");
  console.log("  ", pluginPath);
  console.log();
  console.log("Open xbar (or refresh xbar if it's already running) — the cockpit icon will appear in your menu bar.");
  console.log("It refreshes every 30 seconds automatically.");
  console.log();
  console.log("To remove later:");
  console.log("  cockpit menu-bar uninstall");
}

async function runServe(): Promise<void> {
  const { startServer } = await import("../src/server.ts");
  const { url } = await startServer();
  console.log(`cockpit listening at ${url}`);
}

async function runOpen(): Promise<void> {
  const live = await listLiveSessions();
  let session: CockpitSession;

  if (live.length > 0) {
    session = live[0];
    console.log(`reusing existing cockpit at ${session.url}`);
  } else {
    session = await spawnDetachedServer();
    console.log(`started cockpit at ${session.url}`);
  }

  openBrowser(session.url);
}

async function runStatus(): Promise<void> {
  const live = await listLiveSessions();
  if (live.length === 0) {
    console.log("no cockpit servers running");
    return;
  }
  for (const s of live) {
    console.log(`pid=${s.pid} port=${s.port} url=${s.url} startedAt=${s.startedAt}`);
  }
}

async function spawnDetachedServer(): Promise<CockpitSession> {
  const child = spawn(process.execPath, [SCRIPT, "serve"], {
    detached: true,
    stdio: "ignore",
    env: process.env,
  });
  child.unref();

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const live = await listLiveSessions();
    const found = live.find((s) => s.pid === child.pid);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("cockpit server did not start within 5s; run `cockpit serve` directly to see errors");
}

function openBrowser(url: string): void {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "start"
        : "xdg-open";
  spawn(cmd, [url], { stdio: "ignore", detached: true }).unref();
}

function printHelp(): void {
  console.log(`cockpit — personal dashboard

usage:
  cockpit open                     open the dashboard (reuse running server, else spawn one)
  cockpit serve                    run the server in the foreground (logs to stdout)
  cockpit status                   list running cockpit servers
  cockpit menu-bar                 install the macOS menu-bar plugin (requires xbar)
  cockpit menu-bar uninstall       remove the menu-bar plugin
`);
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
