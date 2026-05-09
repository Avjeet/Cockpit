import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, dirname } from "node:path";

const CONFIG_PATH = join(homedir(), ".config", "cockpit", "board.json");

export type BoardColumn = {
  id: string;
  label: string;
  match: string[];          // status names that map into this column (case-insensitive)
  windowDays?: number;      // optional age cutoff for leaves (e.g. Live = 14d)
};

export type BoardConfig = {
  columns: BoardColumn[];
};

const DEFAULTS: BoardConfig = {
  columns: [
    { id: "backlog",     label: "Backlog",         match: ["Backlog", "Open"] },
    { id: "prioritized", label: "Prioritized",     match: ["Prioritized", "Selected for Development", "To Do"] },
    { id: "in_dev",      label: "In Development",  match: ["In Progress", "In Development"] },
    { id: "qa",          label: "QA",              match: ["QA", "In QA", "In Review", "Code Review"] },
    { id: "ready_live",  label: "Ready for Live",  match: ["Ready for Live", "Ready to Deploy", "Bereit für Live"] },
    { id: "live",        label: "Live",            match: ["Live", "Released", "Done", "Closed", "Erledigt"], windowDays: 14 },
  ],
};

let cached: BoardConfig | null = null;

export async function loadBoardConfig(): Promise<BoardConfig> {
  if (cached) return cached;
  try {
    const raw = await readFile(CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw) as BoardConfig;
    if (Array.isArray(parsed.columns)) {
      cached = parsed;
      return parsed;
    }
  } catch {
    /* missing — write defaults */
  }
  await writeBoardConfig(DEFAULTS);
  cached = DEFAULTS;
  return DEFAULTS;
}

export async function writeBoardConfig(cfg: BoardConfig): Promise<void> {
  await mkdir(dirname(CONFIG_PATH), { recursive: true });
  await writeFile(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  cached = cfg;
}

export function bucketStatus(statusName: string, cfg: BoardConfig): BoardColumn | null {
  const norm = (statusName ?? "").trim().toLowerCase();
  for (const col of cfg.columns) {
    for (const m of col.match) {
      if (m.trim().toLowerCase() === norm) return col;
    }
  }
  return null;
}
