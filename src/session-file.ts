import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const SESSIONS_DIR = join(homedir(), ".cockpit", "sessions");

export type CockpitSession = {
  pid: number;
  port: number;
  url: string;
  startedAt: string;
};

export async function ensureSessionsDir(): Promise<void> {
  await mkdir(SESSIONS_DIR, { recursive: true });
}

export async function writeSessionFile(s: CockpitSession): Promise<string> {
  await ensureSessionsDir();
  const path = join(SESSIONS_DIR, `${s.pid}.json`);
  await writeFile(path, JSON.stringify(s, null, 2));
  return path;
}

export async function listLiveSessions(): Promise<CockpitSession[]> {
  await ensureSessionsDir();
  let entries: string[] = [];
  try {
    entries = await readdir(SESSIONS_DIR);
  } catch {
    return [];
  }

  const live: CockpitSession[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    const path = join(SESSIONS_DIR, entry);
    try {
      const data = JSON.parse(await readFile(path, "utf8")) as CockpitSession;
      if (isProcessAlive(data.pid)) {
        live.push(data);
      } else {
        await unlink(path).catch(() => {});
      }
    } catch {
      await unlink(path).catch(() => {});
    }
  }
  return live;
}

export async function removeSessionFile(pid: number): Promise<void> {
  await unlink(join(SESSIONS_DIR, `${pid}.json`)).catch(() => {});
}

function isProcessAlive(pid: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err.code === "EPERM";
  }
}
