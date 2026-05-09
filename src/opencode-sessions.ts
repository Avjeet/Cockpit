/**
 * OpenCode session adapter.
 *
 * OpenCode stores sessions as JSON files under:
 *   ~/.local/share/opencode/session/<id>.json   — session metadata
 *   ~/.local/share/opencode/message/<id>.json   — messages keyed by session id prefix
 *
 * This adapter maps OpenCode's format to cockpit's SessionMeta shape.
 */

import { watch as fsWatch, type FSWatcher } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { extractTickets, extractMrRefs, type MrRef } from "./extract.ts";
import type { SessionMeta, SessionState } from "./sessions.ts";

export function openCodeDataDir(): string {
  const home = homedir();
  if (platform() === "win32") {
    return join(process.env.APPDATA ?? join(home, "AppData", "Roaming"), "opencode");
  }
  // XDG_DATA_HOME or ~/.local/share
  const xdg = process.env.XDG_DATA_HOME ?? join(home, ".local", "share");
  return join(xdg, "opencode");
}

type OpenCodeSession = {
  id: string;
  title?: string;
  path?: string;
  model?: string;
  createdAt?: number | string;
  updatedAt?: number | string;
  messageCount?: number;
};

type OpenCodeMessage = {
  id?: string;
  sessionID?: string;
  role?: "user" | "assistant";
  content?: string | { type: string; text?: string }[];
  createdAt?: number | string;
  model?: string;
};

function flattenContent(content: OpenCodeMessage["content"]): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  return content
    .filter((p) => p.type === "text")
    .map((p) => p.text ?? "")
    .join("\n")
    .trim();
}

function toMs(ts: number | string | undefined): number {
  if (!ts) return 0;
  if (typeof ts === "number") return ts > 1e12 ? ts : ts * 1000;
  return Date.parse(ts) || 0;
}

function isRealPrompt(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && !t.startsWith("<");
}

export async function listOpenCodeSessions(
  dataDir: string,
  pinnedProjects: string[]
): Promise<SessionMeta[]> {
  const sessionDir = join(dataDir, "session");
  const messageDir = join(dataDir, "message");

  let sessionFiles: string[] = [];
  try {
    sessionFiles = (await readdir(sessionDir)).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }

  const metas: SessionMeta[] = [];

  for (const sf of sessionFiles) {
    try {
      const raw = await readFile(join(sessionDir, sf), "utf8");
      const session: OpenCodeSession = JSON.parse(raw);
      if (!session.id) continue;

      const startMs = toMs(session.createdAt);
      let lastMs = toMs(session.updatedAt) || startMs;
      let firstPrompt = session.title ?? "";
      let lastPrompt = firstPrompt;
      let model = session.model ?? null;
      let msgCount = session.messageCount ?? 0;
      const ticketSet = new Set<string>();
      const mrMap = new Map<string, MrRef>();

      // Read messages for this session
      const msgFile = join(messageDir, `${session.id}.json`);
      try {
        const msgRaw = await readFile(msgFile, "utf8");
        // Messages may be an array or a newline-delimited JSON
        let messages: OpenCodeMessage[] = [];
        const trimmed = msgRaw.trim();
        if (trimmed.startsWith("[")) {
          messages = JSON.parse(trimmed);
        } else {
          messages = trimmed
            .split("\n")
            .filter((l) => l.trim())
            .map((l) => {
              try { return JSON.parse(l); } catch { return null; }
            })
            .filter(Boolean);
        }

        let foundFirst = false;
        msgCount = messages.length || msgCount;

        for (const msg of messages) {
          const ts = toMs(msg.createdAt);
          if (ts && ts > lastMs) lastMs = ts;
          if (msg.model) model = msg.model;
          if (msg.role === "user") {
            const text = flattenContent(msg.content);
            if (text && isRealPrompt(text)) {
              if (!foundFirst) { firstPrompt = text; foundFirst = true; }
              lastPrompt = text;
            }
            for (const t of extractTickets(text)) ticketSet.add(t);
            for (const r of extractMrRefs(text)) mrMap.set(r.url, r);
          }
        }
      } catch {
        // No message file — use session metadata only
      }

      const cwd = session.path ?? "";
      const projectBase = cwd ? cwd.split("/").pop() ?? cwd : "(unknown)";
      const truncated = firstPrompt.slice(0, 500);
      const promptHash = createHash("sha1").update(truncated).digest("hex").slice(0, 16);

      metas.push({
        sessionId: session.id,
        project: projectBase,
        cwd,
        branch: null,
        model,
        startedAt: startMs ? new Date(startMs).toISOString() : new Date().toISOString(),
        lastAt: lastMs ? new Date(lastMs).toISOString() : new Date().toISOString(),
        messageCount: msgCount,
        firstPrompt: truncated || "(no user prompt detected)",
        lastPrompt: lastPrompt.slice(0, 500) || truncated || "(no user prompt detected)",
        ticketRefs: [...ticketSet],
        mrRefs: [...mrMap.values()],
        pinned: pinnedProjects.includes(projectBase),
        filePath: join(sessionDir, sf),
        fileSize: 0,
        fileMtime: lastMs,
        promptHash,
      });
    } catch {
      continue;
    }
  }

  return metas.sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
}

export async function detectOpenCodeSessionState(
  session: SessionMeta
): Promise<SessionState> {
  const ageMs = Date.now() - session.fileMtime;
  if (ageMs > 30 * 60 * 1000) return "idle";
  if (ageMs < 5 * 60 * 1000) return "working";
  return "idle";
}

export type SessionWatcher = { close: () => void };

export function watchOpenCodeSessions(
  dataDir: string,
  onChange: () => void
): SessionWatcher {
  const sessionDir = join(dataDir, "session");
  let watcher: FSWatcher | null = null;
  let timer: NodeJS.Timeout | null = null;
  const debounced = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(onChange, 750);
  };
  try {
    watcher = fsWatch(sessionDir, { persistent: false, recursive: false }, debounced);
  } catch {
    // Directory may not exist yet
  }
  return {
    close: () => {
      watcher?.close();
      if (timer) clearTimeout(timer);
    },
  };
}
