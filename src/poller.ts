import type { JiraClient, JiraIssue } from "./jira.ts";
import type { GitLabClient, GitLabMR } from "./gitlab.ts";
import type { GitHubClient, GitHubPR, GitHubIssue } from "./github.ts";
import type { MailClient } from "./mail.ts";
import type { MailHeader } from "./tree.ts";
import type { SlackClient, SlackChannel } from "./slack.ts";
import type { WsBus } from "./ws-bus.ts";
import type { NotificationStore } from "./notifications.ts";
import {
  generateJiraNotifications,
  generateGitLabNotifications,
} from "./notifications.ts";
import { loadState, saveState } from "./poller-state.ts";

export class JiraPoller {
  private timer: NodeJS.Timeout | null = null;
  private prev = new Map<string, JiraIssue>();
  private hasLoadedPrev = false;
  state: { mine: JiraIssue[]; recent: JiraIssue[]; lastError: string | null; lastRunAt: string | null } = {
    mine: [],
    recent: [],
    lastError: null,
    lastRunAt: null,
  };

  private client: JiraClient | null;
  private bus: WsBus;
  private intervalMs: number;
  notifications: NotificationStore | null = null;
  currentUserName: string | null = null;

  constructor(client: JiraClient | null, bus: WsBus, intervalMs: number) {
    this.client = client;
    this.bus = bus;
    this.intervalMs = intervalMs;
  }

  /** Load persisted prev snapshot so the next poll diffs against on-disk state
   * (catches changes that happened while cockpit was offline). */
  async loadPersistedPrev(): Promise<void> {
    const persisted = await loadState<{ issues: JiraIssue[] }>("jira-prev.json");
    if (persisted?.issues) {
      this.prev = new Map(persisted.issues.map((i) => [i.key, i]));
      this.hasLoadedPrev = true;
    }
  }

  start(): void {
    if (!this.client) return;
    this.run();
    this.timer = setInterval(() => this.run(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Replace the underlying client (used after Connect/Disconnect from the UI). */
  setClient(client: JiraClient | null): void {
    this.stop();
    this.client = client;
    this.prev = new Map();
    this.state = { mine: [], recent: [], lastError: null, lastRunAt: null };
    if (client) this.start();
  }

  async run(): Promise<void> {
    if (!this.client) return;
    try {
      const [mine, recent] = await Promise.all([
        this.client.fetchMine(),
        this.client.fetchRecent(14),
      ]);
      const merged = new Map<string, JiraIssue>();
      for (const i of [...mine, ...recent]) merged.set(i.key, i);

      const added: JiraIssue[] = [];
      const changed: JiraIssue[] = [];
      const removed: string[] = [];
      for (const [key, issue] of merged) {
        const prev = this.prev.get(key);
        if (!prev) added.push(issue);
        else if (prev.updated !== issue.updated) changed.push(issue);
      }
      for (const key of this.prev.keys()) if (!merged.has(key)) removed.push(key);

      const isFirstInProcess = this.state.lastRunAt === null;
      const prevSnapshot = this.prev;
      this.prev = merged;
      this.state.mine = mine;
      this.state.recent = recent;
      this.state.lastError = null;
      this.state.lastRunAt = new Date().toISOString();

      if (isFirstInProcess) {
        this.bus.broadcast({ kind: "jira:full", mine, recent });
      } else if (added.length || changed.length || removed.length) {
        this.bus.broadcast({ kind: "jira:update", added, changed, removed });
      }

      // Generate notifications. If we have persisted prev, treat first run as
      // a normal diff (catches changes that happened while cockpit was off).
      const generateOnFirst = this.hasLoadedPrev && isFirstInProcess;
      if ((!isFirstInProcess || generateOnFirst) && this.notifications) {
        const notes = generateJiraNotifications(prevSnapshot, merged, this.currentUserName);
        for (const n of notes) await this.notifications.push(n);
      }

      // Persist current snapshot
      void saveState("jira-prev.json", { issues: [...merged.values()] });
    } catch (err: any) {
      this.state.lastError = err.message ?? String(err);
      this.bus.broadcast({ kind: "error", source: "jira", message: this.state.lastError ?? "unknown" });
    }
  }
}

export class GitLabPoller {
  private timer: NodeJS.Timeout | null = null;
  private prev = new Map<number, GitLabMR>();
  state: {
    assigned: GitLabMR[];
    mine: GitLabMR[];
    merged: GitLabMR[];
    lastError: string | null;
    lastRunAt: string | null;
  } = { assigned: [], mine: [], merged: [], lastError: null, lastRunAt: null };

  private client: GitLabClient | null;
  private bus: WsBus;
  private intervalMs: number;
  private hasLoadedPrev = false;
  notifications: NotificationStore | null = null;
  currentUserName: string | null = null;
  onMergeDetected: ((mr: GitLabMR) => void) | null = null;
  onMrOpened: ((mr: GitLabMR) => void) | null = null;

  constructor(client: GitLabClient | null, bus: WsBus, intervalMs: number) {
    this.client = client;
    this.bus = bus;
    this.intervalMs = intervalMs;
  }

  async loadPersistedPrev(): Promise<void> {
    const persisted = await loadState<{ mrs: GitLabMR[] }>("gitlab-prev.json");
    if (persisted?.mrs) {
      this.prev = new Map(persisted.mrs.map((m) => [m.id, m]));
      this.hasLoadedPrev = true;
    }
  }

  start(): void {
    if (!this.client) return;
    this.run();
    this.timer = setInterval(() => this.run(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Replace the underlying client (used after Connect/Disconnect from the UI). */
  setClient(client: GitLabClient | null): void {
    this.stop();
    this.client = client;
    this.prev = new Map();
    this.state = { assigned: [], mine: [], merged: [], lastError: null, lastRunAt: null };
    if (client) this.start();
  }

  async run(): Promise<void> {
    if (!this.client) return;
    try {
      const [assigned, mine, merged] = await Promise.all([
        this.client.fetchAssignedMRs(),
        this.client.fetchMineMRs(),
        this.client.fetchRecentlyMerged(14),
      ]);
      const all = new Map<number, GitLabMR>();
      for (const m of [...assigned, ...mine, ...merged]) all.set(m.id, m);

      const added: GitLabMR[] = [];
      const changed: GitLabMR[] = [];
      const removed: number[] = [];
      for (const [id, mr] of all) {
        const prev = this.prev.get(id);
        if (!prev) added.push(mr);
        else if (
          prev.updatedAt !== mr.updatedAt ||
          prev.pipeline?.status !== mr.pipeline?.status ||
          prev.userNotesCount !== mr.userNotesCount
        )
          changed.push(mr);
      }
      for (const id of this.prev.keys()) if (!all.has(id)) removed.push(id);

      const isFirstInProcess = this.state.lastRunAt === null;
      const prevSnapshot = this.prev;
      this.prev = all;
      this.state.assigned = assigned;
      this.state.mine = mine;
      this.state.merged = merged;
      this.state.lastError = null;
      this.state.lastRunAt = new Date().toISOString();

      if (isFirstInProcess) {
        this.bus.broadcast({ kind: "gitlab:full", assigned, mine, merged });
      } else if (added.length || changed.length || removed.length) {
        this.bus.broadcast({ kind: "gitlab:update", added, changed, removed });
      }

      const generateOnFirst = this.hasLoadedPrev && isFirstInProcess;
      if ((!isFirstInProcess || generateOnFirst) && this.notifications) {
        const notes = generateGitLabNotifications(prevSnapshot, all, this.currentUserName);
        for (const n of notes) await this.notifications.push(n);
      }

      // Detect merges (transitions opened → merged) and fire callback so the
      // server can run the suggestion engine even when the merge happened
      // outside cockpit (e.g. via GitLab's web UI). Run on first poll too if
      // we have persisted prev state — that's how we catch merges-during-downtime.
      if ((!isFirstInProcess || generateOnFirst) && this.onMergeDetected) {
        for (const [id, mr] of all) {
          const prev = prevSnapshot.get(id);
          if (prev && prev.state !== "merged" && mr.state === "merged") {
            try { this.onMergeDetected(mr); } catch (err) { console.error("[gitlab onMerge]", err); }
          }
        }
      }

      // Detect newly opened MRs and fire callback so the server can suggest
      // moving the linked ticket from Prioritized → In Development.
      if ((!isFirstInProcess || generateOnFirst) && this.onMrOpened) {
        for (const [id, mr] of all) {
          const prev = prevSnapshot.get(id);
          if (!prev && mr.state === "opened") {
            try { this.onMrOpened(mr); } catch (err) { console.error("[gitlab onMrOpened]", err); }
          }
        }
      }

      void saveState("gitlab-prev.json", { mrs: [...all.values()] });
    } catch (err: any) {
      this.state.lastError = err.message ?? String(err);
      this.bus.broadcast({ kind: "error", source: "gitlab", message: this.state.lastError ?? "unknown" });
    }
  }
}

export class GitHubPoller {
  private timer: NodeJS.Timeout | null = null;
  private client: GitHubClient | null;
  private bus: WsBus;
  private intervalMs: number;
  state: {
    reviewRequested: GitHubPR[];
    mine: GitHubPR[];
    merged: GitHubPR[];
    issues: GitHubIssue[];
    lastError: string | null;
    lastRunAt: string | null;
  } = { reviewRequested: [], mine: [], merged: [], issues: [], lastError: null, lastRunAt: null };

  constructor(client: GitHubClient | null, bus: WsBus, intervalMs: number) {
    this.client = client;
    this.bus = bus;
    this.intervalMs = intervalMs;
  }

  start(): void {
    if (!this.client) return;
    this.run();
    this.timer = setInterval(() => this.run(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  setClient(client: GitHubClient | null): void {
    this.stop();
    this.client = client;
    this.state = { reviewRequested: [], mine: [], merged: [], issues: [], lastError: null, lastRunAt: null };
    if (client) this.start();
  }

  async run(): Promise<void> {
    if (!this.client) return;
    try {
      const [reviewRequested, mine, merged, issues] = await Promise.all([
        this.client.fetchReviewRequested(),
        this.client.fetchMinePRs(),
        this.client.fetchRecentlyMergedPRs(14),
        this.client.fetchAssignedIssues(),
      ]);
      this.state.reviewRequested = reviewRequested;
      this.state.mine = mine;
      this.state.merged = merged;
      this.state.issues = issues;
      this.state.lastError = null;
      this.state.lastRunAt = new Date().toISOString();
      this.bus.broadcast({ kind: "github:full", reviewRequested, mine, merged, issues });
    } catch (err: any) {
      this.state.lastError = err.message ?? String(err);
      this.bus.broadcast({ kind: "error", source: "github", message: this.state.lastError ?? "unknown" });
    }
  }
}

export class MailPoller {
  private timer: NodeJS.Timeout | null = null;
  private client: MailClient | null;
  private bus: WsBus;
  private intervalMs: number;
  state: { messages: MailHeader[]; lastError: string | null; lastRunAt: string | null } = {
    messages: [],
    lastError: null,
    lastRunAt: null,
  };

  constructor(client: MailClient | null, bus: WsBus, intervalMs: number) {
    this.client = client;
    this.bus = bus;
    this.intervalMs = intervalMs;
  }

  start(): void {
    if (!this.client) return;
    this.run();
    this.timer = setInterval(() => this.run(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  setClient(client: MailClient | null): void {
    this.stop();
    this.client = client;
    this.state = { messages: [], lastError: null, lastRunAt: null };
    if (client) this.start();
  }

  async run(): Promise<void> {
    if (!this.client) return;
    try {
      const messages = await this.client.fetchRecent();
      this.state.messages = messages;
      this.state.lastError = null;
      this.state.lastRunAt = new Date().toISOString();
      this.bus.broadcast({ kind: "mail:full", messages });
    } catch (err: any) {
      this.state.lastError = err.message ?? String(err);
      this.bus.broadcast({ kind: "error", source: "mail", message: this.state.lastError ?? "unknown" });
    }
  }
}

export class SlackPoller {
  private timer: NodeJS.Timeout | null = null;
  private client: SlackClient | null;
  private bus: WsBus;
  private intervalMs: number;
  state: { channels: SlackChannel[]; lastError: string | null; lastRunAt: string | null } = {
    channels: [],
    lastError: null,
    lastRunAt: null,
  };

  constructor(client: SlackClient | null, bus: WsBus, intervalMs: number) {
    this.client = client;
    this.bus = bus;
    this.intervalMs = intervalMs;
  }

  start(): void {
    if (!this.client) return;
    this.run();
    this.timer = setInterval(() => this.run(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  setClient(client: SlackClient | null): void {
    this.stop();
    this.client = client;
    this.state = { channels: [], lastError: null, lastRunAt: null };
    if (client) this.start();
  }

  async run(): Promise<void> {
    if (!this.client) return;
    try {
      const channels = await this.client.fetchChannels();
      this.state.channels = channels;
      this.state.lastError = null;
      this.state.lastRunAt = new Date().toISOString();
      this.bus.broadcast({ kind: "slack:full", channels });
    } catch (err: any) {
      this.state.lastError = err.message ?? String(err);
      this.bus.broadcast({ kind: "error", source: "slack", message: this.state.lastError ?? "unknown" });
    }
  }
}

