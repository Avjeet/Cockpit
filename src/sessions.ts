import { createReadStream, watch as fsWatch, type FSWatcher } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";
import { extractTickets, extractMrRefs, flattenContent, type MrRef } from "./extract.ts";

const CACHE_DIR = join(homedir(), ".cockpit", "cache", "sessions");

// "working" = Claude is generating a response or running a tool (not blocked on you).
// "waiting_tool" = Claude paused for tool permission (you need to act).
// "waiting_prompt" = Claude finished a turn and is waiting for your next message (you need to act).
// "active" = file very recently flushed (kept for legacy callers; treated like "working" in the UI).
// "idle" = nothing recent.
export type SessionState =
  | "working"
  | "active"
  | "waiting_tool"
  | "waiting_prompt"
  | "idle";

export type SessionMeta = {
  sessionId: string;
  project: string;
  cwd: string;
  branch: string | null;
  model: string | null;
  startedAt: string;
  lastAt: string;
  messageCount: number;
  firstPrompt: string;
  lastPrompt: string;
  ticketRefs: string[];
  mrRefs: MrRef[];
  pinned: boolean;
  filePath: string | null;
  fileSize: number;
  fileMtime: number;
  promptHash: string;
  state?: SessionState;
};

type IndexEntry = {
  sessionId: string;
  project: string;
  firstPromptIndex: string;
  firstTimestampMs: number;
  lastTimestampMs: number;
  messageCount: number;
};

export async function indexHistory(historyPath: string): Promise<IndexEntry[]> {
  const grouped = new Map<string, IndexEntry>();

  try {
    await stat(historyPath);
  } catch {
    return [];
  }

  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(historyPath, { encoding: "utf8" });
    const rl = createInterface({ input: stream });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      try {
        const e = JSON.parse(line);
        const sid: string = e.sessionId;
        if (!sid) return;
        const ts: number = typeof e.timestamp === "number" ? e.timestamp : Date.parse(e.timestamp ?? "");
        const display: string = e.display ?? "";
        const project: string = e.project ?? "";
        let entry = grouped.get(sid);
        if (!entry) {
          entry = {
            sessionId: sid,
            project,
            firstPromptIndex: display,
            firstTimestampMs: ts,
            lastTimestampMs: ts,
            messageCount: 1,
          };
          grouped.set(sid, entry);
        } else {
          entry.messageCount += 1;
          if (ts < entry.firstTimestampMs) {
            entry.firstTimestampMs = ts;
            entry.firstPromptIndex = display;
          }
          if (ts > entry.lastTimestampMs) entry.lastTimestampMs = ts;
          if (project) entry.project = project;
        }
      } catch {
        /* skip malformed line */
      }
    });
    rl.on("close", () => resolve());
    rl.on("error", reject);
  });

  return [...grouped.values()].sort((a, b) => b.lastTimestampMs - a.lastTimestampMs);
}

export async function listSessionFiles(projectsRoot: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let projectDirs: string[] = [];
  try {
    projectDirs = await readdir(projectsRoot);
  } catch {
    return out;
  }
  for (const dir of projectDirs) {
    const dirPath = join(projectsRoot, dir);
    let files: string[] = [];
    try {
      files = await readdir(dirPath);
    } catch {
      continue;
    }
    for (const f of files) {
      if (f.endsWith(".jsonl")) {
        const sid = f.slice(0, -".jsonl".length);
        out.set(sid, join(dirPath, f));
      }
    }
  }
  return out;
}

export async function buildSessionMeta(
  entry: IndexEntry,
  filePath: string | null,
  pinnedProjects: string[]
): Promise<SessionMeta> {
  const projectBase = entry.project ? basename(entry.project) : "(unknown)";
  const cached = filePath ? await readCacheIfFresh(entry.sessionId, filePath) : null;
  if (cached) {
    return { ...cached, pinned: pinnedProjects.includes(cached.project) };
  }

  let cwd = entry.project;
  let branch: string | null = null;
  let model: string | null = null;
  let firstPrompt = entry.firstPromptIndex;
  let lastPrompt = "";
  let ticketRefsSet = new Set<string>();
  let mrRefsMap = new Map<string, MrRef>();
  let messageCount = entry.messageCount;
  let startedAt = new Date(entry.firstTimestampMs).toISOString();
  let lastAt = new Date(entry.lastTimestampMs).toISOString();
  let fileSize = 0;
  let fileMtime = 0;

  if (filePath) {
    try {
      const st = await stat(filePath);
      fileSize = st.size;
      fileMtime = Math.floor(st.mtimeMs);
    } catch {
      /* ignore */
    }

    if (filePath && fileSize > 0 && fileSize < 50 * 1024 * 1024) {
      const parsed = await parseSessionFile(filePath);
      cwd = parsed.cwd ?? cwd;
      branch = parsed.branch;
      model = parsed.model;
      firstPrompt = parsed.firstPrompt || firstPrompt;
      lastPrompt = parsed.lastPrompt || parsed.firstPrompt || firstPrompt;
      ticketRefsSet = parsed.ticketRefs;
      mrRefsMap = parsed.mrRefs;
      messageCount = parsed.messageCount || messageCount;
      if (parsed.startedAt) startedAt = parsed.startedAt;
      if (parsed.lastAt) lastAt = parsed.lastAt;
    } else {
      ticketRefsSet = new Set(extractTickets(firstPrompt));
      for (const r of extractMrRefs(firstPrompt)) mrRefsMap.set(r.url, r);
    }
  } else {
    ticketRefsSet = new Set(extractTickets(firstPrompt));
    for (const r of extractMrRefs(firstPrompt)) mrRefsMap.set(r.url, r);
  }

  if (!firstPrompt || !isRealUserPrompt(firstPrompt)) {
    firstPrompt = "(no user prompt detected)";
  }
  if (!lastPrompt || !isRealUserPrompt(lastPrompt)) {
    lastPrompt = firstPrompt;
  }

  const truncated = firstPrompt.slice(0, 500);
  const truncatedLast = lastPrompt.slice(0, 500);
  const promptHash = createHash("sha1").update(truncated).digest("hex").slice(0, 16);

  const meta: SessionMeta = {
    sessionId: entry.sessionId,
    project: projectBase,
    cwd: cwd || entry.project,
    branch,
    model,
    startedAt,
    lastAt,
    messageCount,
    firstPrompt: truncated,
    lastPrompt: truncatedLast,
    ticketRefs: [...ticketRefsSet],
    mrRefs: [...mrRefsMap.values()],
    pinned: pinnedProjects.includes(projectBase),
    filePath,
    fileSize,
    fileMtime,
    promptHash,
  };

  if (filePath) await writeCache(meta).catch(() => {});
  return meta;
}

const TAIL_BYTES = 8 * 1024;

export async function detectSessionState(filePath: string, fileSize: number, fileMtimeMs: number): Promise<SessionState> {
  const ageMs = Date.now() - fileMtimeMs;
  if (ageMs > 30 * 60 * 1000) return "idle";

  let lastEntry: any = null;
  try {
    const fh = await import("node:fs/promises").then((m) => m.open(filePath, "r"));
    try {
      const start = Math.max(0, fileSize - TAIL_BYTES);
      const len = fileSize - start;
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, start);
      const text = buf.toString("utf8");
      const lines = text.split("\n").filter((l) => l.trim());
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const e = JSON.parse(lines[i]);
          if (e.type === "user" || e.type === "assistant") {
            lastEntry = e;
            break;
          }
        } catch {
          /* ignore partial line */
        }
      }
    } finally {
      await fh.close();
    }
  } catch {
    return "idle";
  }

  if (!lastEntry) return "idle";

  if (lastEntry.type === "assistant") {
    const stopReason = lastEntry.message?.stop_reason ?? lastEntry.stop_reason;
    // Tool-use stop = Claude is paused asking for permission (or auto-running a tool).
    // If the file is very fresh, it's probably just transitioning to the tool result —
    // treat as "working" so we don't flicker to "waiting" between Claude's turns.
    if (stopReason === "tool_use") {
      if (ageMs < 5 * 1000) return "working";
      return "waiting_tool";
    }
    // Turn finished cleanly — Claude is waiting for the next prompt.
    if (stopReason === "end_turn" || stopReason == null) {
      // Short window where the file may still be flushing the next user turn.
      if (ageMs < 90 * 1000) return "waiting_prompt";
      return "idle";
    }
    // Other stop reasons (max_tokens, refusal, …): if very fresh, mid-stream.
    if (ageMs < 10 * 1000) return "working";
    return "idle";
  }

  // Last entry is a user message (a fresh prompt OR a tool_result coming back
  // from the just-approved tool). Either way, Claude is generating now.
  if (lastEntry.type === "user") {
    if (ageMs < 5 * 60 * 1000) return "working";
    return "idle";
  }

  return "idle";
}

async function parseSessionFile(filePath: string): Promise<{
  cwd: string | null;
  branch: string | null;
  model: string | null;
  firstPrompt: string;
  lastPrompt: string;
  ticketRefs: Set<string>;
  mrRefs: Map<string, MrRef>;
  messageCount: number;
  startedAt: string | null;
  lastAt: string | null;
}> {
  const ticketRefs = new Set<string>();
  const mrRefs = new Map<string, MrRef>();
  let cwd: string | null = null;
  let branch: string | null = null;
  let model: string | null = null;
  let firstPrompt = "";
  let lastPrompt = "";
  let messageCount = 0;
  let startedAt: string | null = null;
  let lastAt: string | null = null;

  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath, { encoding: "utf8" });
    const rl = createInterface({ input: stream });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      let e: any;
      try {
        e = JSON.parse(line);
      } catch {
        return;
      }
      if (e.cwd && !cwd) cwd = e.cwd;
      if (e.gitBranch && !branch) branch = e.gitBranch;
      if (!startedAt && e.timestamp) startedAt = e.timestamp;
      if (e.timestamp) lastAt = e.timestamp;

      const role = e.message?.role ?? e.type;
      if (role === "user" || e.type === "user") {
        messageCount += 1;
        const content = flattenContent(e.message?.content);
        if (content && isRealUserPrompt(content)) {
          if (!firstPrompt) firstPrompt = content;
          lastPrompt = content;
        }
        for (const t of extractTickets(content)) ticketRefs.add(t);
        for (const m of extractMrRefs(content)) mrRefs.set(m.url, m);
      } else if (role === "assistant") {
        if (e.message?.model) model = e.message.model;
      }
    });
    rl.on("close", () => resolve());
    rl.on("error", reject);
  });

  return { cwd, branch, model, firstPrompt, lastPrompt, ticketRefs, mrRefs, messageCount, startedAt, lastAt };
}

function isRealUserPrompt(content: string): boolean {
  const trimmed = content.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("<local-command-caveat>")) return false;
  if (trimmed.startsWith("<command-name>")) return false;
  if (trimmed.startsWith("<command-message>")) return false;
  if (trimmed.startsWith("<system-reminder>")) return false;
  if (trimmed.startsWith("<local-command-stdout>")) return false;
  if (trimmed.startsWith("<local-command-stderr>")) return false;
  if (trimmed.startsWith("Caveat:")) return false;
  return true;
}

async function readCacheIfFresh(sessionId: string, filePath: string): Promise<SessionMeta | null> {
  try {
    const st = await stat(filePath);
    const cachePath = join(CACHE_DIR, `${sessionId}.json`);
    const raw = await readFile(cachePath, "utf8");
    const cached = JSON.parse(raw) as SessionMeta;
    if (
      cached.fileSize === st.size &&
      cached.fileMtime === Math.floor(st.mtimeMs) &&
      typeof cached.lastPrompt === "string"
    ) {
      return cached;
    }
  } catch {
    /* miss */
  }
  return null;
}

async function writeCache(meta: SessionMeta): Promise<void> {
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(join(CACHE_DIR, `${meta.sessionId}.json`), JSON.stringify(meta));
}

export type SessionWatcher = { close: () => void };

export function watchSessions(
  historyPath: string,
  onChange: () => void
): SessionWatcher {
  let watcher: FSWatcher | null = null;
  let timer: NodeJS.Timeout | null = null;
  const debounced = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(onChange, 750);
  };
  try {
    watcher = fsWatch(historyPath, { persistent: false }, debounced);
  } catch {
    /* ignore — file may not exist yet */
  }
  return {
    close: () => {
      watcher?.close();
      if (timer) clearTimeout(timer);
    },
  };
}
