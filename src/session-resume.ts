// Open a Claude Code session in the user's terminal of choice.
// macOS-first: uses `open -a` for known terminal apps; falls back to /usr/bin/open
// which respects the user's default handler for the file URL.

import { spawn } from "node:child_process";
import { platform } from "node:os";

export async function openInTerminal(opts: {
  cwd: string;
  sessionId: string;
}): Promise<void> {
  if (!opts.cwd || !opts.sessionId) {
    throw new Error("cwd and sessionId required");
  }
  // Quote shell-specials defensively
  const safeCwd = JSON.stringify(opts.cwd);
  const safeSid = JSON.stringify(opts.sessionId);
  const cmd = `cd ${safeCwd} && claude --resume ${safeSid}`;

  const os = platform();
  if (os === "darwin") {
    // Tell Terminal.app to open a new window and run the command
    const escaped = cmd.replace(/"/g, '\\"').replace(/\\/g, "\\\\");
    const script = `tell application "Terminal" to do script "${escaped}"\nactivate application "Terminal"`;
    await new Promise<void>((resolve, reject) => {
      const child = spawn("osascript", ["-e", script], { stdio: "ignore", detached: true });
      child.on("error", reject);
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`osascript exit ${code}`))));
    });
    return;
  }
  if (os === "linux") {
    // Try common terminals in order
    const candidates: [string, string[]][] = [
      ["x-terminal-emulator", ["-e", "bash", "-c", `${cmd}; exec bash`]],
      ["gnome-terminal", ["--", "bash", "-c", `${cmd}; exec bash`]],
      ["xterm", ["-e", `${cmd}; exec bash`]],
    ];
    for (const [bin, args] of candidates) {
      try {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(bin, args, { stdio: "ignore", detached: true });
          child.on("error", reject);
          child.unref();
          // resolve right after spawn — terminal stays open
          setTimeout(resolve, 50);
        });
        return;
      } catch {
        /* try next */
      }
    }
    throw new Error("No terminal emulator found (tried x-terminal-emulator, gnome-terminal, xterm)");
  }
  throw new Error(`Unsupported platform: ${os}. Copy the command manually.`);
}
