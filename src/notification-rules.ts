// Notification rules — filter what gets surfaced via toast / desktop notifications.
// Persisted to ~/.config/cockpit/notification-rules.json.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Notification, NotificationKind } from "./notifications.ts";

const RULES_PATH = join(homedir(), ".config", "cockpit", "notification-rules.json");

export type NotificationRules = {
  // Per-kind on/off
  enabled: Record<NotificationKind, boolean>;
  // Quiet hours: HH:MM..HH:MM (local time). When set, notifications still log
  // but no toast/desktop fires.
  quietStart: string | null; // "22:00"
  quietEnd: string | null;   // "08:00"
};

export const DEFAULT_RULES: NotificationRules = {
  enabled: {
    "jira:assigned": true,
    "jira:status-changed": true,
    "jira:commented": true,
    "gitlab:approved": true,
    "gitlab:commented": true,
    "gitlab:merged": true,
    "gitlab:pipeline-failed": true,
    "gitlab:review-requested": true,
  },
  quietStart: null,
  quietEnd: null,
};

export async function loadRules(): Promise<NotificationRules> {
  try {
    const raw = await readFile(RULES_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return {
      enabled: { ...DEFAULT_RULES.enabled, ...(parsed.enabled ?? {}) },
      quietStart: parsed.quietStart ?? null,
      quietEnd: parsed.quietEnd ?? null,
    };
  } catch {
    return { ...DEFAULT_RULES };
  }
}

export async function saveRules(rules: NotificationRules): Promise<void> {
  await mkdir(join(homedir(), ".config", "cockpit"), { recursive: true });
  await writeFile(RULES_PATH, JSON.stringify(rules, null, 2));
}

/** True if notification should be surfaced (toast/desktop). Storage is unaffected. */
export function shouldSurface(n: Notification, rules: NotificationRules, now = new Date()): boolean {
  if (rules.enabled[n.kind] === false) return false;
  if (rules.quietStart && rules.quietEnd && inQuietHours(now, rules.quietStart, rules.quietEnd))
    return false;
  return true;
}

function inQuietHours(now: Date, start: string, end: string): boolean {
  const m = (s: string) => {
    const [h, mm] = s.split(":").map(Number);
    return (h ?? 0) * 60 + (mm ?? 0);
  };
  const cur = now.getHours() * 60 + now.getMinutes();
  const s = m(start);
  const e = m(end);
  if (s === e) return false;
  if (s < e) return cur >= s && cur < e;
  // Overnight window (e.g. 22:00..08:00)
  return cur >= s || cur < e;
}
