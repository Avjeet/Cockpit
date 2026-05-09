import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, dirname } from "node:path";

const PATH = join(homedir(), ".config", "cockpit", "settings.json");

export type Settings = {
  notifications: { tabTitle: boolean; desktop: boolean };
  pollIntervals: { jiraMs: number; gitlabMs: number; slackMs: number; mailMs: number };
  enabledSources: { jira: boolean; gitlab: boolean; claude: boolean; slack: boolean; mail: boolean };
  /** If set, cockpit always listens on this port. Otherwise random (port 0). */
  port?: number;
};

const DEFAULTS: Settings = {
  notifications: { tabTitle: true, desktop: false },
  pollIntervals: { jiraMs: 90_000, gitlabMs: 60_000, slackMs: 60_000, mailMs: 120_000 },
  enabledSources: { jira: true, gitlab: true, claude: true, slack: true, mail: true },
};

let cached: Settings | null = null;

export async function loadSettings(): Promise<Settings> {
  if (cached) return cached;
  try {
    const raw = await readFile(PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<Settings>;
    cached = mergeWithDefaults(parsed);
    return cached;
  } catch {
    cached = DEFAULTS;
    return cached;
  }
}

export async function writeSettings(s: Settings): Promise<void> {
  await mkdir(dirname(PATH), { recursive: true });
  await writeFile(PATH, JSON.stringify(s, null, 2));
  cached = s;
}

function mergeWithDefaults(p: Partial<Settings>): Settings {
  return {
    notifications: { ...DEFAULTS.notifications, ...(p.notifications ?? {}) },
    pollIntervals: { ...DEFAULTS.pollIntervals, ...(p.pollIntervals ?? {}) },
    enabledSources: { ...DEFAULTS.enabledSources, ...(p.enabledSources ?? {}) },
    ...(p.port ? { port: p.port } : {}),
  };
}
