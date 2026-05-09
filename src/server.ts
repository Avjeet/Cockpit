import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { loadConfig } from "./config.ts";
import { JiraClient } from "./jira.ts";
import { GitLabClient } from "./gitlab.ts";
import { GitHubClient } from "./github.ts";
import { MailClient } from "./mail.ts";
import { SlackClient } from "./slack.ts";
import { JiraPoller, GitLabPoller, GitHubPoller, MailPoller, SlackPoller } from "./poller.ts";
import {
  setSlackCredentials,
  clearSlackCredentials,
  setJiraCredentials,
  clearJiraCredentials,
  setGitLabCredentials,
  clearGitLabCredentials,
  setGitHubCredentials,
  clearGitHubCredentials,
  setMailCredentials,
  clearMailCredentials,
} from "./connect-store.ts";
import { loadSettings, writeSettings } from "./settings-store.ts";
import { NotificationStore } from "./notifications.ts";
import { WsBus } from "./ws-bus.ts";
import {
  buildSessionMeta,
  detectSessionState,
  indexHistory,
  listSessionFiles,
  watchSessions,
  type SessionMeta,
} from "./sessions.ts";
import {
  listOpenCodeSessions,
  detectOpenCodeSessionState,
  watchOpenCodeSessions,
} from "./opencode-sessions.ts";
import { Summarizer } from "./summarize.ts";
import { writeSessionFile, removeSessionFile } from "./session-file.ts";
import { TreeStore, type TreeSnapshot } from "./tree.ts";
import { loadBoardConfig, writeBoardConfig, type BoardConfig } from "./board-config.ts";
import {
  findLinkedMrs,
  findLinkedIssue,
  suggestionsAfterTransition,
  suggestionsAfterMrOpened,
} from "./suggestions.ts";
import type { JiraProject } from "./jira.ts";
import { computeStale, DEFAULT_THRESHOLDS } from "./stale.ts";
import { buildActivity } from "./activity.ts";
import { loadRules, saveRules, DEFAULT_RULES } from "./notification-rules.ts";
import { openInTerminal } from "./session-resume.ts";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));

type TransitionResult = { ok: true; toStatus: string } | { ok: false; error: string };

async function transitionTicketToColumn(
  jiraClient: JiraClient,
  key: string,
  targetColumnId: string,
  cfg: BoardConfig,
): Promise<TransitionResult> {
  const col = cfg.columns.find((c) => c.id === targetColumnId);
  if (!col) return { ok: false, error: `unknown column ${targetColumnId}` };
  const transitions = await jiraClient.fetchTransitions(key);
  const matchSet = new Set(col.match.map((s) => s.trim().toLowerCase()));
  const found = transitions.find((t) => matchSet.has(t.toStatus.trim().toLowerCase()));
  if (!found) {
    const avail = transitions.map((t) => t.toStatus).join(", ") || "(none)";
    return { ok: false, error: `No transition from current status to "${col.label}". Available: ${avail}` };
  }
  await jiraClient.transitionIssue(key, found.id);
  return { ok: true, toStatus: found.toStatus };
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

export async function startServer(): Promise<{ port: number; url: string; close: () => void }> {
  const cfg = await loadConfig();
  for (const e of cfg.errors) console.warn(`[cockpit] ${e}`);

  const bus = new WsBus();
  // jiraClient / gitlabClient are `let` so the connect/disconnect endpoints
  // can swap them at runtime without restarting the server.
  let jiraClient: JiraClient | null = cfg.jira ? new JiraClient(cfg.jira) : null;
  let gitlabClient: GitLabClient | null = cfg.gitlab ? new GitLabClient(cfg.gitlab) : null;
  const summarizer = new Summarizer(cfg.anthropic);
  summarizer.setListener((sessionId, summary) =>
    bus.broadcast({ kind: "summary:ready", sessionId, summary })
  );

  const jiraPoller = new JiraPoller(jiraClient, bus, cfg.pollIntervals.jiraMs);
  const gitlabPoller = new GitLabPoller(gitlabClient, bus, cfg.pollIntervals.gitlabMs);

  let slackClient: SlackClient | null = cfg.slack ? new SlackClient(cfg.slack) : null;
  const slackPoller = new SlackPoller(slackClient, bus, 60_000);

  let githubClient: GitHubClient | null = cfg.github ? new GitHubClient(cfg.github) : null;
  const githubPoller = new GitHubPoller(githubClient, bus, cfg.pollIntervals.githubMs);

  let mailClient: MailClient | null = cfg.mail ? new MailClient(cfg.mail) : null;
  const mailPoller = new MailPoller(mailClient, bus, cfg.pollIntervals.mailMs);


  const treeStore = new TreeStore();
  let treeSnapshot: TreeSnapshot = { generatedAt: new Date().toISOString(), roots: [] };
  let jiraProjects: JiraProject[] = [];
  let boardConfig: BoardConfig = await loadBoardConfig();
  if (jiraClient) {
    jiraClient.fetchProjects().then((p) => {
      jiraProjects = p;
      rebuildTree();
    }).catch((err) => console.warn("[jira] fetchProjects:", err.message ?? err));
  }

  let sessionsCache: SessionMeta[] = [];
  const refreshSessions = async (): Promise<void> => {
    try {
      let metas: SessionMeta[];

      if (cfg.sessions.provider === "opencode") {
        metas = await listOpenCodeSessions(cfg.sessions.openCodeDataDir, cfg.pinnedProjects);
        for (const m of metas) {
          m.state = await detectOpenCodeSessionState(m);
          const cached = await summarizer.getCached(m.sessionId, m.promptHash);
          if (cached) {
            (m as any).summary = cached;
          } else {
            summarizer.enqueue(m);
          }
        }
      } else {
        const entries = await indexHistory(cfg.sessions.historyPath);
        const files = await listSessionFiles(cfg.sessions.projectsRoot);
        metas = [];
        for (const e of entries) {
          const filePath = files.get(e.sessionId) ?? null;
          const m = await buildSessionMeta(e, filePath, cfg.pinnedProjects);
          if (filePath && m.fileSize > 0) {
            try {
              m.state = await detectSessionState(filePath, m.fileSize, m.fileMtime);
            } catch {
              m.state = "idle";
            }
          }
          metas.push(m);

          const cached = await summarizer.getCached(m.sessionId, m.promptHash);
          if (cached) {
            (m as any).summary = cached;
          } else {
            summarizer.enqueue(m);
          }
        }
      }

      sessionsCache = metas;
      rebuildTree();
    } catch (err: any) {
      console.error("[sessions] refresh failed:", err.message ?? err);
    }
  };

  // Lightweight state-only poller. Sessions don't show progress through the
  // history.jsonl watcher (that file only changes on user prompts), so without
  // this, a session sits on whatever state we computed last and never advances
  // to "working" / "waiting_*" while Claude is mid-turn. This stat-only pass
  // re-detects state on the in-memory cache and only rebuilds the tree if
  // anything changed.
  const refreshSessionStates = async (): Promise<void> => {
    if (sessionsCache.length === 0) return;
    let anyChanged = false;
    for (const m of sessionsCache) {
      if (!m.filePath) continue;
      // Skip sessions whose file hasn't been touched in over 30 minutes —
      // detectSessionState would short-circuit to "idle" anyway.
      if (Date.now() - m.fileMtime > 30 * 60 * 1000) {
        if (m.state && m.state !== "idle") {
          m.state = "idle";
          anyChanged = true;
        }
        continue;
      }
      try {
        const st = await import("node:fs/promises").then((mod) => mod.stat(m.filePath!));
        const newMtime = Math.floor(st.mtimeMs);
        const newSize = st.size;
        if (newMtime !== m.fileMtime || newSize !== m.fileSize) {
          m.fileMtime = newMtime;
          m.fileSize = newSize;
          m.lastAt = new Date(newMtime).toISOString();
          anyChanged = true;
        }
        const newState = await detectSessionState(m.filePath, m.fileSize, m.fileMtime);
        if (newState !== m.state) {
          m.state = newState;
          anyChanged = true;
        }
      } catch {
        /* file vanished or unreadable; leave state as-is */
      }
    }
    if (anyChanged) rebuildTree();
  };
  const sessionStatePollMs = 3000;
  const sessionStatePollTimer = setInterval(() => {
    void refreshSessionStates();
  }, sessionStatePollMs);

  const rebuildTree = (): void => {
    treeSnapshot = treeStore.compose({
      jira: {
        mine: jiraPoller.state.mine,
        recent: jiraPoller.state.recent,
        configured: !!cfg.jira,
        lastError: jiraPoller.state.lastError,
        projects: jiraProjects,
        boardConfig,
      },
      gitlab: {
        assigned: gitlabPoller.state.assigned,
        mine: gitlabPoller.state.mine,
        merged: gitlabPoller.state.merged,
        configured: !!cfg.gitlab,
        lastError: gitlabPoller.state.lastError,
      },
      github: {
        reviewRequested: githubPoller.state.reviewRequested,
        mine: githubPoller.state.mine,
        merged: githubPoller.state.merged,
        issues: githubPoller.state.issues,
        configured: !!githubClient,
        lastError: githubPoller.state.lastError,
      },
      sessions: sessionsCache,
      slack: {
        configured: !!slackClient,
        lastError: slackPoller.state.lastError,
        channels: slackPoller.state.channels,
      },
      mail: {
        configured: !!mailClient,
        lastError: mailPoller.state.lastError,
        messages: mailPoller.state.messages,
      },
    });
    bus.broadcast({ kind: "tree:full", snapshot: treeSnapshot });
  };

  const sessionWatcher = cfg.sessions.provider === "opencode"
    ? watchOpenCodeSessions(cfg.sessions.openCodeDataDir, () => { void refreshSessions(); })
    : watchSessions(cfg.sessions.historyPath, () => { void refreshSessions(); });

  bus.onAny = (event) => {
    if (
      event.kind === "jira:full" ||
      event.kind === "jira:update" ||
      event.kind === "gitlab:full" ||
      event.kind === "gitlab:update" ||
      event.kind === "github:full" ||
      event.kind === "slack:full" ||
      event.kind === "mail:full" ||
      event.kind === "error"
    ) {
      rebuildTree();
    }
  };

  // Notification store, persisted to disk; relays to WS bus on new entries.
  const notifications = new NotificationStore();
  await notifications.load();
  await notifications.clearOlderThan(30);
  notifications.onNew((n) => bus.broadcast({ kind: "notification:new", notification: n }));
  jiraPoller.notifications = notifications;
  gitlabPoller.notifications = notifications;

  // Helper: broadcast a suggestion AND persist it as a notification so the bell
  // panel keeps a record (suggestions are otherwise ephemeral toasts).
  const emitSuggestion = async (s: any) => {
    bus.broadcast({ kind: "suggestion", suggestion: s });
    if (notifications) {
      // Map suggestion → notification ref. Use the first action's payload to
      // figure out which thing it relates to; default to gitlab merge actions.
      const a = (s.actions ?? []).find(
        (x: any) => x.kind === "jira:transition" || x.kind === "gitlab:merge" || x.kind === "open-jira" || x.kind === "open-mr"
      );
      let ref: any = null;
      let url = "";
      if (a?.kind === "jira:transition" || a?.kind === "open-jira") {
        ref = { kind: "jira", key: a.key ?? extractJiraKey(s.message) };
        url = a.url ?? "";
      } else if (a?.kind === "gitlab:merge" || a?.kind === "open-mr") {
        ref = { kind: "gitlab", projectId: a.projectId, iid: a.iid, mrId: 0 };
        url = a.url ?? "";
      }
      if (ref && (ref.key || ref.iid)) {
        await notifications.push({
          kind: ref.kind === "jira" ? "jira:status-changed" : "gitlab:merged",
          source: ref.kind,
          title: s.message,
          detail: s.detail,
          ref,
          url,
        });
      }
    }
  };

  // When the poller detects an MR transition to "merged" (regardless of where
  // the merge was performed), fire the suggestion engine to nudge the linked
  // Jira ticket forward.
  gitlabPoller.onMergeDetected = async (mr) => {
    try {
      const allIssues = [...jiraPoller.state.mine, ...jiraPoller.state.recent];
      const linkedIssue = findLinkedIssue(mr, allIssues);
      let autoMoved = false;
      if (linkedIssue && jiraClient) {
        const cfg = await loadBoardConfig();
        const bucketOfStatus = (statusName: string) => {
          const col = cfg.columns.find((c) =>
            c.match.some((m) => m.trim().toLowerCase() === statusName.trim().toLowerCase())
          );
          return col?.id ?? null;
        };
        const currentBucket = bucketOfStatus(linkedIssue.status.name);
        // Only auto-advance from In Development or Prioritized; if the ticket
        // already moved past dev (QA, Ready for Live, Live) or is still in
        // Backlog, leave it alone.
        if (currentBucket === "in_dev" || currentBucket === "prioritized") {
          const targetCol = cfg.columns.find((c) => c.id === "qa");
          if (targetCol) {
            const result = await transitionTicketToColumn(jiraClient, linkedIssue.key, "qa", cfg);
            if (result.ok) {
              autoMoved = true;
              void jiraPoller.run();
              if (notifications) {
                await notifications.push({
                  kind: "gitlab:merged",
                  source: "gitlab",
                  title: `MR !${mr.iid} merged — moved ${linkedIssue.key} to ${targetCol.label}`,
                  detail: mr.title.slice(0, 140),
                  ref: { kind: "gitlab", projectId: mr.projectId, iid: mr.iid, mrId: mr.id },
                  url: mr.webUrl,
                });
              }
            } else {
              console.error(`[auto-transition merge] ${linkedIssue.key}: ${result.error}`);
            }
          }
        }
      }
      // Either no linked ticket, ticket already past dev, or auto-move failed
      // — fall back to a plain "Merged · ..." notification so the merge still
      // shows up in the bell.
      if (!autoMoved && notifications) {
        await notifications.push({
          kind: "gitlab:merged",
          source: "gitlab",
          title: `Merged · ${mr.projectPath}!${mr.iid}`,
          detail: mr.title.slice(0, 140),
          ref: { kind: "gitlab", projectId: mr.projectId, iid: mr.iid, mrId: mr.id },
          url: mr.webUrl,
        });
      }
    } catch (err: any) {
      console.error("[auto-transition merge]", err.message ?? err);
    }
  };

  // When a new MR is opened, automatically advance the linked ticket to
  // In Development if it's still sitting in Backlog / Prioritized.
  gitlabPoller.onMrOpened = async (mr) => {
    try {
      const allIssues = [...jiraPoller.state.mine, ...jiraPoller.state.recent];
      let linkedIssue = findLinkedIssue(mr, allIssues);
      // Fallback: cached Jira state may not yet contain the ticket (e.g. it
      // was assigned right before the MR was opened, before the next 90s
      // Jira poll). Extract a ticket key from MR metadata and fetch directly.
      if (!linkedIssue && jiraClient) {
        const haystack = `${mr.title ?? ""} ${mr.sourceBranch ?? ""}`;
        const m = haystack.match(/\b[A-Z][A-Z0-9]+-\d+\b/);
        if (m) {
          linkedIssue = await jiraClient.fetchByKey(m[0]).catch((err) => {
            console.error(`[auto-transition mr-opened] direct Jira lookup for ${m[0]} failed:`, err?.message ?? err);
            return null;
          });
        }
      }
      if (!linkedIssue || !jiraClient) return;
      const cfg = await loadBoardConfig();
      const bucketOfStatus = (statusName: string) => {
        const col = cfg.columns.find((c) =>
          c.match.some((m) => m.trim().toLowerCase() === statusName.trim().toLowerCase())
        );
        return col?.id ?? null;
      };
      const currentBucket = bucketOfStatus(linkedIssue.status.name);
      if (currentBucket !== "backlog" && currentBucket !== "prioritized") return;
      const targetCol = cfg.columns.find((c) => c.id === "in_dev");
      if (!targetCol) return;

      const result = await transitionTicketToColumn(jiraClient, linkedIssue.key, "in_dev", cfg);
      if (result.ok) {
        void jiraPoller.run();
        if (notifications) {
          await notifications.push({
            kind: "jira:status-changed",
            source: "jira",
            title: `MR !${mr.iid} opened — moved ${linkedIssue.key} to ${targetCol.label}`,
            detail: linkedIssue.summary?.slice(0, 140),
            ref: { kind: "jira", key: linkedIssue.key },
            url: linkedIssue.url,
          });
        }
      } else {
        console.error(`[auto-transition mr-opened] ${linkedIssue.key}: ${result.error}`);
        // Auto-move failed (e.g. Jira workflow doesn't allow this transition);
        // fall back to the old confirmation suggestion so the user can still act.
        const sg = suggestionsAfterMrOpened({
          mr,
          linkedIssue,
          boardConfig: cfg,
          bucketOf: bucketOfStatus,
        });
        for (const s of sg) await emitSuggestion(s);
      }
    } catch (err: any) {
      console.error("[auto-transition mr-opened]", err.message ?? err);
    }
  };
  jiraPoller.currentUserName = cfg.jira?.email ?? null;
  let gitlabCurrentUser: any = null;
  if (gitlabClient) {
    gitlabClient
      .fetchCurrentUser()
      .then((u) => {
        gitlabCurrentUser = u;
        gitlabPoller.currentUserName = u.name ?? u.username;
      })
      .catch((err) => console.warn("[gitlab] fetchCurrentUser:", err.message ?? err));
  }

  await refreshSessions();
  // Load persisted prev snapshots so the first poll detects everything that
  // changed during downtime (tickets assigned, MRs approved/merged/commented).
  await Promise.all([
    jiraPoller.loadPersistedPrev(),
    gitlabPoller.loadPersistedPrev(),
  ]);
  jiraPoller.start();
  gitlabPoller.start();
  slackPoller.start();
  githubPoller.start();
  mailPoller.start();
  rebuildTree();

  // The persisted-prev mechanism above already triggers diff-based notifications
  // (and suggestions via onMergeDetected) on the first poll for everything that
  // changed during downtime. No separate startup scan needed.

  // Branch lookup cache: ticket key → {at, branches}. TTL 90s.
  const branchCache = new Map<string, { at: number; branches: any[] }>();
  const findBranchesForKey = async (key: string): Promise<any[]> => {
    const now = Date.now();
    const cached = branchCache.get(key);
    if (cached && now - cached.at < 90_000) return cached.branches;
    if (!gitlabClient) return [];
    // Collect unique project IDs from current MR poller state, cap at 25.
    const seen = new Set<number>();
    const projectIds: number[] = [];
    for (const mr of [
      ...gitlabPoller.state.assigned,
      ...gitlabPoller.state.mine,
      ...gitlabPoller.state.merged,
    ]) {
      if (!seen.has(mr.projectId)) {
        seen.add(mr.projectId);
        projectIds.push(mr.projectId);
        if (projectIds.length >= 25) break;
      }
    }
    const branches = await gitlabClient.fetchBranchesByQuery(key, projectIds);
    branchCache.set(key, { at: now, branches });
    return branches;
  };

  const server = createServer(async (req, res) => {
    try {
      await handleRequest(req, res, {
        cfg,
        jiraPoller,
        gitlabPoller,
        githubPoller,
        jiraClient,
        gitlabClient,
        githubClient,
        bus,
        sessionsCache: () => sessionsCache,
        summarizer,
        refreshSessions,
        triggerRefresh: () => {
          void jiraPoller.run();
          void gitlabPoller.run();
          void slackPoller.run();
          void refreshSessions();
        },
        getTree: () => treeSnapshot,
        getJiraProjects: () => jiraProjects,
        onBoardConfigChanged: () => {
          loadBoardConfig().then((c) => {
            boardConfig = c;
            rebuildTree();
          });
        },
        onSlackChanged: (newCfg) => {
          slackClient = newCfg ? new SlackClient(newCfg) : null;
          slackPoller.setClient(slackClient);
          rebuildTree();
        },
        onJiraChanged: async (newCfg) => {
          cfg.jira = newCfg;
          jiraClient = newCfg ? new JiraClient(newCfg) : null;
          jiraPoller.setClient(jiraClient);
          jiraPoller.currentUserName = newCfg?.email ?? null;
          if (jiraClient) {
            jiraClient.fetchProjects()
              .then((p) => { jiraProjects = p; rebuildTree(); })
              .catch((err) => console.warn("[jira] fetchProjects:", err.message ?? err));
          } else {
            jiraProjects = [];
          }
          rebuildTree();
        },
        onGitLabChanged: async (newCfg) => {
          cfg.gitlab = newCfg;
          gitlabClient = newCfg ? new GitLabClient(newCfg) : null;
          gitlabPoller.setClient(gitlabClient);
          if (gitlabClient) {
            gitlabClient.fetchCurrentUser()
              .then((u) => {
                gitlabCurrentUser = u;
                gitlabPoller.currentUserName = u.name ?? u.username;
              })
              .catch((err) => console.warn("[gitlab] fetchCurrentUser:", err.message ?? err));
          } else {
            gitlabCurrentUser = null;
          }
          rebuildTree();
        },
        onGitHubChanged: async (newCfg) => {
          cfg.github = newCfg;
          githubClient = newCfg ? new GitHubClient(newCfg) : null;
          githubPoller.setClient(githubClient);
          rebuildTree();
        },
        onMailChanged: async (newCfg) => {
          cfg.mail = newCfg;
          mailClient = newCfg ? new MailClient(newCfg) : null;
          mailPoller.setClient(mailClient);
          rebuildTree();
        },
        findBranchesForKey,
        getSlackConfigured: () => !!slackClient,
        getGitHubLastRun: () => githubPoller.state.lastRunAt,
        getGitHubLastError: () => githubPoller.state.lastError,
        getMailLastRun: () => mailPoller.state.lastRunAt,
        getMailLastError: () => mailPoller.state.lastError,
        getSlackLastRun: () => slackPoller.state.lastRunAt,
        getSlackLastError: () => slackPoller.state.lastError,
        slackPollerChannels: () => slackPoller.state.channels,
        notifications,
        getGitLabCurrentUser: () => gitlabCurrentUser,
        emitSuggestion,
        slackClient,
      });
    } catch (err: any) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: err.message ?? String(err) }));
    }
  });

  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (ws) => {
    bus.add(ws);
    ws.send(JSON.stringify({ kind: "hello", serverStartedAt: new Date().toISOString() }));
    ws.send(JSON.stringify({ kind: "tree:full", snapshot: treeSnapshot }));
  });

  // Pinned port via settings (for stable webhook URLs) or env COCKPIT_PORT;
  // otherwise OS-assigned random port.
  const settings = await loadSettings();
  const desiredPort = Number(process.env.COCKPIT_PORT) || settings.port || 0;
  await new Promise<void>((resolve, reject) => {
    server.once("error", (err: any) => {
      if (err.code === "EADDRINUSE" && desiredPort) {
        console.error(
          `[cockpit] port ${desiredPort} is already in use. ` +
          `Either stop the other process or change the port in ~/.config/cockpit/settings.json.`
        );
      }
      reject(err);
    });
    server.listen(desiredPort, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("server failed to bind");
  const port = addr.port;
  const url = `http://localhost:${port}`;

  await writeSessionFile({
    pid: process.pid,
    port,
    url,
    startedAt: new Date().toISOString(),
  });

  const close = () => {
    clearInterval(sessionStatePollTimer);
    sessionWatcher.close();
    jiraPoller.stop();
    gitlabPoller.stop();
    slackPoller.stop();
    githubPoller.stop();
    mailPoller.stop();
    wss.close();
    server.close();
    void removeSessionFile(process.pid);
  };

  process.on("SIGINT", () => {
    close();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    close();
    process.exit(0);
  });

  return { port, url, close };
}

type HandlerCtx = {
  cfg: Awaited<ReturnType<typeof loadConfig>>;
  jiraPoller: JiraPoller;
  gitlabPoller: GitLabPoller;
  githubPoller: GitHubPoller;
  jiraClient: JiraClient | null;
  gitlabClient: GitLabClient | null;
  githubClient: GitHubClient | null;
  bus: WsBus;
  sessionsCache: () => SessionMeta[];
  summarizer: Summarizer;
  refreshSessions: () => Promise<void>;
  triggerRefresh: () => void;
  getTree: () => TreeSnapshot;
  getJiraProjects: () => JiraProject[];
  onBoardConfigChanged?: () => void;
  onSlackChanged?: (cfg: { mode: "bot"; token: string; teamId: string } | null) => void;
  onJiraChanged?: (cfg: { url: string; email: string; token: string } | null) => Promise<void> | void;
  onGitLabChanged?: (cfg: { apiUrl: string; token: string } | null) => Promise<void> | void;
  onGitHubChanged?: (cfg: { apiUrl: string; token: string } | null) => Promise<void> | void;
  onMailChanged?: (cfg: { host: string; port: number; user: string; pass: string; secure: boolean } | null) => Promise<void> | void;
  findBranchesForKey?: (key: string) => Promise<any[]>;
  getSlackConfigured?: () => boolean;
  getSlackLastRun?: () => string | null;
  getSlackLastError?: () => string | null;
  slackPollerChannels?: () => any[];
  getGitHubLastRun?: () => string | null;
  getGitHubLastError?: () => string | null;
  getMailLastRun?: () => string | null;
  getMailLastError?: () => string | null;
  notifications?: NotificationStore;
  getGitLabCurrentUser?: () => any;
  emitSuggestion?: (s: any) => Promise<void>;
  slackClient?: SlackClient | null;
};

async function handleRequest(req: IncomingMessage, res: ServerResponse, ctx: HandlerCtx): Promise<void> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  const pathname = url.pathname;

  if (pathname === "/api/status") return json(res, statusPayload(ctx));
  if (pathname === "/api/tree") return json(res, ctx.getTree());
  if (pathname === "/api/jira/mine") return json(res, ctx.jiraPoller.state);
  if (pathname === "/api/gitlab/mine") return json(res, ctx.gitlabPoller.state);

  if (pathname === "/api/jira/projects") return json(res, ctx.getJiraProjects());

  if (pathname === "/api/jira/transitions" && req.method === "GET") {
    const key = url.searchParams.get("key");
    if (!key) return badRequest(res, "missing key");
    if (!ctx.jiraClient) return badRequest(res, "Jira not configured");
    try {
      const ts = await ctx.jiraClient.fetchTransitions(key);
      return json(res, ts);
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/jira/transition" && req.method === "POST") {
    if (!ctx.jiraClient) return badRequest(res, "Jira not configured");
    const body = await readJson(req);
    const { key, targetColumn, transitionId } = body ?? {};
    if (!key) return badRequest(res, "missing key");
    try {
      if (transitionId) {
        await ctx.jiraClient.transitionIssue(key, transitionId);
      } else {
        if (!targetColumn) return badRequest(res, "need targetColumn or transitionId");
        const cfg = await loadBoardConfig();
        const result = await transitionTicketToColumn(ctx.jiraClient, key, targetColumn, cfg);
        if (!result.ok) return errorJson(res, result.error);
      }
      // Wait for poller refresh BEFORE responding so the WS push (and the next
      // /api/tree fetch) reflects the new state by the time the client gets ok.
      await ctx.jiraPoller.run();
      // Emit suggestions if the transition implies follow-up work (e.g. ticket
      // moved past code-review but the linked MR is still open).
      const cfg = await loadBoardConfig();
      const issueAfter =
        ctx.jiraPoller.state.mine.find((i) => i.key === key) ??
        ctx.jiraPoller.state.recent.find((i) => i.key === key);
      if (issueAfter && targetColumn) {
        const allMrs = [
          ...ctx.gitlabPoller.state.assigned,
          ...ctx.gitlabPoller.state.mine,
          ...ctx.gitlabPoller.state.merged,
        ];
        const linkedMrs = findLinkedMrs(issueAfter.key, allMrs);
        const sg = suggestionsAfterTransition({
          issue: issueAfter,
          newColumnId: targetColumn,
          linkedMrs,
          boardConfig: cfg,
        });
        for (const s of sg) await ctx.emitSuggestion?.(s);
      }
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/test-suggestion" && req.method === "POST") {
    ctx.bus.broadcast({
      kind: "suggestion",
      suggestion: {
        id: `test-${Date.now()}`,
        level: "info",
        message: "Test suggestion — wiring works ✓",
        detail: "If you see this, the WebSocket suggestion path is healthy.",
        actions: [
          { kind: "dismiss", label: "Dismiss" },
        ],
        createdAt: new Date().toISOString(),
      },
    });
    return json(res, { ok: true });
  }

  if (pathname === "/api/jira/comment" && req.method === "POST") {
    if (!ctx.jiraClient) return badRequest(res, "Jira not configured");
    const body = await readJson(req);
    if (!body?.key || !body?.body?.trim()) return badRequest(res, "missing key or body");
    try {
      await ctx.jiraClient.addComment(body.key, body.body.trim());
      await ctx.jiraPoller.run();
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/gitlab/users/search" && req.method === "GET") {
    if (!ctx.gitlabClient) return badRequest(res, "GitLab not configured");
    const q = url.searchParams.get("q") ?? "";
    const projectId = Number(url.searchParams.get("projectId")) || undefined;
    if (q.length < 1) return json(res, []);
    try {
      const list = await ctx.gitlabClient.searchUsers(q, projectId);
      return json(res, list);
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/gitlab/request-review" && req.method === "POST") {
    if (!ctx.gitlabClient) return badRequest(res, "GitLab not configured");
    const body = await readJson(req);
    const projectId = Number(body?.projectId);
    const iid = Number(body?.iid);
    const reviewers = Array.isArray(body?.reviewers) ? body.reviewers : [];
    if (!projectId || !iid) return badRequest(res, "missing projectId or iid");
    if (reviewers.length === 0) return badRequest(res, "no reviewers specified");
    try {
      const { resolved, failed } = await ctx.gitlabClient.findUserIds(reviewers);
      if (resolved.length === 0) {
        return errorJson(res, `No users found for: ${failed.join(", ")}`);
      }
      const ids = resolved.map((r) => r.id);
      await ctx.gitlabClient.setReviewers(projectId, iid, ids);
      await ctx.gitlabPoller.run();
      return json(res, {
        ok: true,
        resolved: resolved.map((r) => ({ username: r.username, name: r.name })),
        failed,
      });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/gitlab/discussions" && req.method === "GET") {
    if (!ctx.gitlabClient) return badRequest(res, "GitLab not configured");
    const projectId = Number(url.searchParams.get("projectId"));
    const iid = Number(url.searchParams.get("iid"));
    if (!projectId || !iid) return badRequest(res, "missing projectId or iid");
    try {
      const discussions = await ctx.gitlabClient.fetchDiscussions(projectId, iid);
      return json(res, discussions);
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/gitlab/activity" && req.method === "GET") {
    if (!ctx.gitlabClient) return badRequest(res, "GitLab not configured");
    const projectId = Number(url.searchParams.get("projectId"));
    const iid = Number(url.searchParams.get("iid"));
    if (!projectId || !iid) return badRequest(res, "missing projectId or iid");
    try {
      const events = await ctx.gitlabClient.fetchActivity(projectId, iid);
      return json(res, events);
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/board-config" && req.method === "GET") {
    return json(res, await loadBoardConfig());
  }
  if (pathname === "/api/board-config" && req.method === "PUT") {
    const body = await readJson(req);
    if (!body?.columns) return badRequest(res, "missing columns");
    await writeBoardConfig(body);
    ctx.onBoardConfigChanged?.();
    return json(res, { ok: true });
  }

  if (pathname === "/api/settings" && req.method === "GET") {
    return json(res, await loadSettings());
  }
  if (pathname === "/api/settings" && req.method === "PUT") {
    const body = await readJson(req);
    if (!body || typeof body !== "object") return badRequest(res, "invalid body");
    await writeSettings(body);
    return json(res, { ok: true });
  }

  if (pathname === "/api/connect/jira" && req.method === "POST") {
    const body = await readJson(req);
    const url = String(body?.url ?? "").trim().replace(/\/+$/, "");
    const email = String(body?.email ?? "").trim();
    const token = String(body?.token ?? "").trim();
    if (!url || !email || !token) return badRequest(res, "missing url, email, or token");
    if (!/^https?:\/\//.test(url)) return badRequest(res, "url must start with http:// or https://");
    try {
      // Smoke-test by fetching the user's profile
      const probe = new JiraClient({ url, email, token });
      const myself = await probe.fetchSelf().catch((err: any) => { throw new Error(`Auth failed: ${err.message ?? err}`); });
      await setJiraCredentials({ url, email, token });
      await ctx.onJiraChanged?.({ url, email, token });
      return json(res, { ok: true, displayName: myself.displayName ?? email });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/disconnect/jira" && req.method === "POST") {
    try {
      await clearJiraCredentials();
      await ctx.onJiraChanged?.(null);
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/connect/gitlab" && req.method === "POST") {
    const body = await readJson(req);
    const apiUrl = String(body?.apiUrl ?? "https://gitlab.com/api/v4").trim().replace(/\/+$/, "");
    const token = String(body?.token ?? "").trim();
    if (!token) return badRequest(res, "missing token");
    if (!/^https?:\/\//.test(apiUrl)) return badRequest(res, "apiUrl must start with http:// or https://");
    try {
      const probe = new GitLabClient({ apiUrl, token });
      const me = await probe.fetchCurrentUser().catch((err: any) => { throw new Error(`Auth failed: ${err.message ?? err}`); });
      await setGitLabCredentials({ apiUrl, token });
      await ctx.onGitLabChanged?.({ apiUrl, token });
      return json(res, { ok: true, name: me.name, username: me.username });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/disconnect/gitlab" && req.method === "POST") {
    try {
      await clearGitLabCredentials();
      await ctx.onGitLabChanged?.(null);
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/connect/github" && req.method === "POST") {
    const body = await readJson(req);
    const apiUrl = String(body?.apiUrl ?? "https://api.github.com").trim().replace(/\/+$/, "");
    const token = String(body?.token ?? "").trim();
    if (!token) return badRequest(res, "missing token");
    if (!/^https?:\/\//.test(apiUrl)) return badRequest(res, "apiUrl must start with http:// or https://");
    try {
      const probe = new GitHubClient({ apiUrl, token });
      const me = await probe.fetchCurrentUser().catch((err: any) => { throw new Error(`Auth failed: ${err.message ?? err}`); });
      await setGitHubCredentials({ apiUrl, token });
      await ctx.onGitHubChanged?.({ apiUrl, token });
      return json(res, { ok: true, login: me.login, name: me.name });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/disconnect/github" && req.method === "POST") {
    try {
      await clearGitHubCredentials();
      await ctx.onGitHubChanged?.(null);
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/connect/mail" && req.method === "POST") {
    const body = await readJson(req);
    const host = String(body?.host ?? "imap.gmail.com").trim();
    const port = Number(body?.port ?? 993);
    const user = String(body?.user ?? "").trim();
    const pass = String(body?.pass ?? "").trim();
    const secure = body?.secure !== false;
    if (!host || !user || !pass) return badRequest(res, "missing host, user, or pass");
    try {
      const probe = new MailClient({ host, port, user, pass, secure });
      await probe.test().catch((err: any) => { throw new Error(`IMAP auth failed: ${err.message ?? err}`); });
      await setMailCredentials({ host, port, user, pass, secure });
      await ctx.onMailChanged?.({ host, port, user, pass, secure });
      return json(res, { ok: true, user });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/disconnect/mail" && req.method === "POST") {
    try {
      await clearMailCredentials();
      await ctx.onMailChanged?.(null);
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/connect/slack" && req.method === "POST") {
    const body = await readJson(req);
    try {
      if (!body?.token) return badRequest(res, "missing token");
      // Smoke-test the token via auth.test, which also returns the team ID —
      // so the user doesn't have to look it up.
      const probeCfg = { mode: "bot" as const, token: body.token, teamId: body.teamId ?? "" };
      const testClient = new SlackClient(probeCfg);
      const auth = await testClient.authTest();
      const teamId = body.teamId?.trim() || auth.teamId;
      if (body.teamId && body.teamId !== auth.teamId) {
        return errorJson(
          res,
          `Team ID mismatch: token is for ${auth.teamId} (${auth.team}), you entered ${body.teamId}`
        );
      }
      const cfg = { mode: "bot" as const, token: body.token, teamId };
      await setSlackCredentials(cfg);
      ctx.onSlackChanged?.(cfg);
      return json(res, { ok: true, user: auth.user, team: auth.team, teamId });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/disconnect/slack" && req.method === "POST") {
    try {
      await clearSlackCredentials();
      ctx.onSlackChanged?.(null);
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/slack/history" && req.method === "GET") {
    if (!ctx.slackClient) return badRequest(res, "Slack not configured");
    const channel = url.searchParams.get("channel");
    const limit = Number(url.searchParams.get("limit")) || 30;
    if (!channel) return badRequest(res, "missing channel");
    try {
      const messages = await ctx.slackClient.fetchHistory(channel, limit);
      return json(res, messages);
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/slack/post" && req.method === "POST") {
    if (!ctx.slackClient) return badRequest(res, "Slack not configured");
    const body = await readJson(req);
    if (!body?.channel || !body?.text?.trim()) return badRequest(res, "missing channel or text");
    try {
      await ctx.slackClient.postMessage(body.channel, body.text.trim(), body.threadTs);
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/slack/thread" && req.method === "GET") {
    if (!ctx.slackClient) return badRequest(res, "Slack not configured");
    const channel = url.searchParams.get("channel");
    const ts = url.searchParams.get("ts");
    if (!channel || !ts) return badRequest(res, "missing channel or ts");
    try {
      const messages = await ctx.slackClient.fetchThread(channel, ts);
      return json(res, messages);
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }


  if (pathname === "/api/slack/mark-read" && req.method === "POST") {
    if (!ctx.slackClient) return badRequest(res, "Slack not configured");
    const body = await readJson(req);
    if (!body?.channel || !body?.ts) return badRequest(res, "missing channel or ts");
    try {
      await ctx.slackClient.markRead(body.channel, body.ts);
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/notifications" && req.method === "GET") {
    return json(res, ctx.notifications?.list() ?? []);
  }
  if (pathname === "/api/notifications/mark-read" && req.method === "POST") {
    const body = await readJson(req);
    if (!body?.id) return badRequest(res, "missing id");
    const ok = (await ctx.notifications?.markRead(body.id)) ?? false;
    if (ok) ctx.bus.broadcast({ kind: "notification:read", id: body.id });
    return json(res, { ok });
  }
  if (pathname === "/api/notifications/mark-ref-read" && req.method === "POST") {
    const body = await readJson(req);
    if (!body?.ref) return badRequest(res, "missing ref");
    const count = (await ctx.notifications?.markRefRead(body.ref)) ?? 0;
    if (count > 0) ctx.bus.broadcast({ kind: "notification:read-all" });
    return json(res, { ok: true, count });
  }
  if (pathname === "/api/notifications/mark-all-read" && req.method === "POST") {
    const count = (await ctx.notifications?.markAllRead()) ?? 0;
    if (count > 0) ctx.bus.broadcast({ kind: "notification:read-all" });
    return json(res, { ok: true, count });
  }


  // GitLab inline actions
  if (pathname.startsWith("/api/gitlab/") && req.method === "POST") {
    if (!ctx.gitlabClient) return badRequest(res, "GitLab not configured");
    const action = pathname.slice("/api/gitlab/".length);
    const body = await readJson(req);
    const projectId = Number(body?.projectId);
    const iid = Number(body?.iid);
    if (!projectId || !iid) return badRequest(res, "missing projectId or iid");
    try {
      switch (action) {
        case "approve":
          await ctx.gitlabClient.approveMR(projectId, iid);
          break;
        case "unapprove":
          await ctx.gitlabClient.unapproveMR(projectId, iid);
          break;
        case "merge":
          await ctx.gitlabClient.mergeMR(projectId, iid, body?.options);
          break;
        case "rebase":
          await ctx.gitlabClient.rebaseMR(projectId, iid);
          break;
        case "comment":
          if (!body?.body) return badRequest(res, "missing comment body");
          await ctx.gitlabClient.commentMR(projectId, iid, body.body);
          break;
        default:
          return badRequest(res, `unknown action: ${action}`);
      }
      // Wait for poller refresh so client sees latest state on response.
      // Don't fail the whole action if the post-action refresh/suggestion
      // pipeline blows up — the action itself already succeeded against
      // GitLab, so the user shouldn't see "Merge failed" for a downstream
      // hiccup (board config load, suggestion engine, notification push, ...).
      // Awaiting the poller here serves two purposes:
      //   1. The client gets the freshest state on the response.
      //   2. For "merge", run() detects the opened→merged transition and
      //      fires gitlabPoller.onMergeDetected (server.ts:235), which is
      //      now the single owner of post-merge suggestions + notification.
      // We deliberately do NOT also run suggestionsAfterMerge here — that
      // used to produce a duplicate notification ("MR merged · move ticket
      // to QA" appearing twice).
      try {
        await ctx.gitlabPoller.run();
      } catch (postErr: any) {
        console.error(`[gitlab ${action}] !${iid} post-action error:`, postErr?.stack ?? postErr?.message ?? postErr);
      }
      return json(res, { ok: true });
    } catch (err: any) {
      console.error(`[gitlab ${action}] !${iid} project=${projectId}:`, err?.stack ?? err?.message ?? err);
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/stale" && req.method === "GET") {
    try {
      const items = computeStale({
        snapshot: ctx.getTree(),
        jira: { mine: ctx.jiraPoller.state.mine, recent: ctx.jiraPoller.state.recent },
        gitlab: { assigned: ctx.gitlabPoller.state.assigned, mine: ctx.gitlabPoller.state.mine },
        slack: { channels: ctx.slackPollerChannels?.() ?? [] },
        currentUserName: ctx.cfg.jira?.email ?? null,
        currentGitlabUsername: ctx.getGitLabCurrentUser?.()?.username ?? null,
        thresholds: DEFAULT_THRESHOLDS,
      });
      return json(res, { items });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/activity" && req.method === "GET") {
    try {
      const items = buildActivity({
        notifications: ctx.notifications?.list() ?? [],
        sessions: ctx.sessionsCache(),
        snapshot: ctx.getTree(),
      });
      return json(res, { items });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/jira/branches" && req.method === "GET") {
    if (!ctx.gitlabClient) return badRequest(res, "GitLab not configured");
    const key = url.searchParams.get("key");
    if (!key) return badRequest(res, "missing key");
    try {
      const branches = await ctx.findBranchesForKey?.(key) ?? [];
      return json(res, { branches });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/jira/activity" && req.method === "GET") {
    if (!ctx.jiraClient) return badRequest(res, "Jira not configured");
    const key = url.searchParams.get("key");
    if (!key) return badRequest(res, "missing key");
    try {
      const events = await ctx.jiraClient.fetchActivity(key);
      return json(res, events);
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/jira/attachment" && req.method === "GET") {
    if (!ctx.jiraClient) return badRequest(res, "Jira not configured");
    const target = url.searchParams.get("url");
    if (!target) return badRequest(res, "missing url");
    try {
      const { buffer, contentType } = await ctx.jiraClient.fetchAttachmentBytes(target);
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "private, max-age=300");
      res.end(buffer);
      return;
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/jira/worklog" && req.method === "POST") {
    if (!ctx.jiraClient) return badRequest(res, "Jira not configured");
    const body = await readJson(req);
    if (!body?.key || !body?.seconds) return badRequest(res, "missing key or seconds");
    try {
      await ctx.jiraClient.addWorklog(body.key, Number(body.seconds), body.comment);
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/notification-rules" && req.method === "GET") {
    return json(res, await loadRules());
  }
  if (pathname === "/api/notification-rules" && req.method === "PUT") {
    const body = await readJson(req);
    if (!body || typeof body !== "object") return badRequest(res, "invalid body");
    const rules = {
      enabled: { ...DEFAULT_RULES.enabled, ...(body.enabled ?? {}) },
      quietStart: typeof body.quietStart === "string" ? body.quietStart : null,
      quietEnd: typeof body.quietEnd === "string" ? body.quietEnd : null,
    };
    await saveRules(rules);
    return json(res, { ok: true });
  }

  if (pathname === "/api/session/open" && req.method === "POST") {
    const body = await readJson(req);
    if (!body?.cwd || !body?.sessionId) return badRequest(res, "missing cwd or sessionId");
    try {
      await openInTerminal({ cwd: body.cwd, sessionId: body.sessionId });
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  // GitHub PR actions
  if (pathname.startsWith("/api/github/") && req.method === "POST") {
    if (!ctx.githubClient) return badRequest(res, "GitHub not configured");
    const action = pathname.slice("/api/github/".length);
    const body = await readJson(req);
    const repo = String(body?.repoFullName ?? "");
    const number = Number(body?.number);
    if (!repo || !number) return badRequest(res, "missing repoFullName or number");
    try {
      switch (action) {
        case "approve":
          await ctx.githubClient.approvePR(repo, number, body?.body);
          break;
        case "merge":
          await ctx.githubClient.mergePR(repo, number, { method: body?.method ?? "squash" });
          break;
        case "comment":
          if (!body?.body) return badRequest(res, "missing comment body");
          await ctx.githubClient.commentPR(repo, number, body.body);
          break;
        default:
          return badRequest(res, `unknown action: ${action}`);
      }
      await ctx.githubPoller.run();
      return json(res, { ok: true });
    } catch (err: any) {
      return errorJson(res, err.message ?? String(err));
    }
  }

  if (pathname === "/api/sessions") {
    const metas = ctx.sessionsCache();
    const enriched = await Promise.all(
      metas.map(async (m) => ({
        ...m,
        summary: (await ctx.summarizer.getCached(m.sessionId, m.promptHash)) ?? null,
      }))
    );
    return json(res, enriched);
  }

  if (pathname === "/api/refresh" && req.method === "POST") {
    ctx.triggerRefresh();
    return json(res, { ok: true });
  }

  if (pathname === "/" || pathname === "/index.html") {
    return serveStatic(res, "index.html");
  }
  if (pathname.startsWith("/")) {
    const safe = normalize(pathname).replace(/^\//, "");
    if (safe.includes("..")) {
      res.statusCode = 400;
      res.end("bad path");
      return;
    }
    return serveStatic(res, safe);
  }

  res.statusCode = 404;
  res.end("not found");
}

function statusPayload(ctx: HandlerCtx) {
  return {
    jira: {
      configured: !!ctx.cfg.jira,
      lastRunAt: ctx.jiraPoller.state.lastRunAt,
      lastError: ctx.jiraPoller.state.lastError,
    },
    gitlab: {
      configured: !!ctx.cfg.gitlab,
      lastRunAt: ctx.gitlabPoller.state.lastRunAt,
      lastError: ctx.gitlabPoller.state.lastError,
      currentUser: ctx.getGitLabCurrentUser?.() ?? null,
    },
    github: {
      configured: !!ctx.cfg.github,
      lastRunAt: ctx.getGitHubLastRun?.() ?? null,
      lastError: ctx.getGitHubLastError?.() ?? null,
    },
    mail: {
      configured: !!ctx.cfg.mail,
      lastRunAt: ctx.getMailLastRun?.() ?? null,
      lastError: ctx.getMailLastError?.() ?? null,
    },
    slack: {
      configured: !!ctx.getSlackConfigured?.(),
      lastRunAt: ctx.getSlackLastRun?.() ?? null,
      lastError: ctx.getSlackLastError?.() ?? null,
    },
    pinnedProjects: ctx.cfg.pinnedProjects,
    errors: ctx.cfg.errors,
  };
}

function json(res: ServerResponse, payload: unknown): void {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

function extractJiraKey(text: string): string {
  const m = String(text).match(/\b([A-Z][A-Z0-9]+-\d+)\b/);
  return m?.[1] ?? "";
}

async function readJson(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function badRequest(res: ServerResponse, message: string): void {
  res.statusCode = 400;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ error: message }));
}

function errorJson(res: ServerResponse, message: string): void {
  res.statusCode = 500;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ error: message }));
}

async function serveStatic(res: ServerResponse, relPath: string): Promise<void> {
  const fullPath = join(PUBLIC_DIR, relPath);
  try {
    const st = await stat(fullPath);
    if (!st.isFile()) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    const ext = extname(fullPath);
    const buf = await readFile(fullPath);
    res.setHeader("Content-Type", MIME[ext] ?? "application/octet-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.end(buf);
  } catch {
    res.statusCode = 404;
    res.end("not found");
  }
}
