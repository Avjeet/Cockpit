// Server-side notification store + diff-based generation. Each poller produces
// notifications when its state changes (new ticket assigned, MR approved, etc.).

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { JiraIssue } from "./jira.ts";
import type { GitLabMR } from "./gitlab.ts";

const STORE_PATH = join(homedir(), ".cockpit", "notifications.json");
const MAX = 200;

export type NotificationKind =
  | "jira:assigned"
  | "jira:status-changed"
  | "jira:commented"
  | "gitlab:approved"
  | "gitlab:commented"
  | "gitlab:merged"
  | "gitlab:pipeline-failed"
  | "gitlab:review-requested";

export type Notification = {
  id: string;
  kind: NotificationKind;
  source: "jira" | "gitlab";
  title: string;
  detail?: string;
  ref:
    | { kind: "jira"; key: string }
    | { kind: "gitlab"; projectId: number; iid: number; mrId: number };
  url: string;
  createdAt: string;
  readAt: string | null;
};

export class NotificationStore {
  private items: Notification[] = [];
  private listeners = new Set<(n: Notification) => void>();

  async load(): Promise<void> {
    try {
      const raw = await readFile(STORE_PATH, "utf8");
      this.items = JSON.parse(raw);
      if (!Array.isArray(this.items)) this.items = [];
    } catch {
      this.items = [];
    }
  }

  private async persist(): Promise<void> {
    await mkdir(join(homedir(), ".cockpit"), { recursive: true });
    await writeFile(STORE_PATH, JSON.stringify(this.items, null, 2));
  }

  list(): Notification[] {
    return [...this.items].sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
  }

  unreadCount(): number {
    return this.items.filter((n) => !n.readAt).length;
  }

  onNew(fn: (n: Notification) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  async push(partial: Omit<Notification, "id" | "createdAt" | "readAt">): Promise<Notification> {
    const id = `${partial.kind}-${refKey(partial.ref)}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const notif: Notification = {
      ...partial,
      id,
      createdAt: new Date().toISOString(),
      readAt: null,
    };
    this.items.push(notif);
    if (this.items.length > MAX) this.items = this.items.slice(-MAX);
    await this.persist().catch(() => {});
    for (const fn of this.listeners) {
      try { fn(notif); } catch (err) { console.error("[notif listener]", err); }
    }
    return notif;
  }

  async markRead(id: string): Promise<boolean> {
    const n = this.items.find((x) => x.id === id);
    if (!n || n.readAt) return false;
    n.readAt = new Date().toISOString();
    await this.persist().catch(() => {});
    return true;
  }

  async markRefRead(ref: Notification["ref"]): Promise<number> {
    const target = refKey(ref);
    let count = 0;
    const now = new Date().toISOString();
    for (const n of this.items) {
      if (!n.readAt && refKey(n.ref) === target) {
        n.readAt = now;
        count++;
      }
    }
    if (count > 0) await this.persist().catch(() => {});
    return count;
  }

  async markAllRead(): Promise<number> {
    let count = 0;
    const now = new Date().toISOString();
    for (const n of this.items) {
      if (!n.readAt) { n.readAt = now; count++; }
    }
    if (count > 0) await this.persist().catch(() => {});
    return count;
  }

  async clearOlderThan(days: number): Promise<void> {
    const cutoff = Date.now() - days * 86400_000;
    this.items = this.items.filter((n) => new Date(n.createdAt).getTime() >= cutoff);
    await this.persist().catch(() => {});
  }
}

function refKey(ref: Notification["ref"]): string {
  if (ref.kind === "jira") return `jira/${ref.key}`;
  return `gitlab/${ref.projectId}/${ref.iid}`;
}

/* ───── diff-based generators ───── */

export function generateJiraNotifications(
  prev: Map<string, JiraIssue>,
  curr: Map<string, JiraIssue>,
  currentUserName: string | null
): Array<Omit<Notification, "id" | "createdAt" | "readAt">> {
  const out: Array<Omit<Notification, "id" | "createdAt" | "readAt">> = [];

  for (const [key, issue] of curr) {
    const before = prev.get(key);
    const ref: Notification["ref"] = { kind: "jira", key };

    // Newly assigned to me (didn't exist OR existed with different assignee)
    const isAssignedToMe =
      currentUserName != null &&
      issue.assignee?.displayName === currentUserName;
    const wasAssignedToMe =
      currentUserName != null &&
      before?.assignee?.displayName === currentUserName;

    if (isAssignedToMe && !wasAssignedToMe) {
      out.push({
        kind: "jira:assigned",
        source: "jira",
        title: `${issue.key} assigned to you`,
        detail: issue.summary.slice(0, 140),
        ref,
        url: issue.url,
      });
    }

    // Status changed (was tracked previously)
    if (before && before.status.name !== issue.status.name) {
      out.push({
        kind: "jira:status-changed",
        source: "jira",
        title: `${issue.key} → ${issue.status.name}`,
        detail: `was "${before.status.name}"`,
        ref,
        url: issue.url,
      });
    }

    // New comment (lastComment changed)
    if (before && issue.lastComment) {
      const prevComment = before.lastComment;
      if (
        !prevComment ||
        prevComment.id !== issue.lastComment.id ||
        prevComment.created !== issue.lastComment.created
      ) {
        out.push({
          kind: "jira:commented",
          source: "jira",
          title: `${issue.key} · new comment from ${issue.lastComment.author}`,
          detail: issue.lastComment.body.slice(0, 140),
          ref,
          url: issue.url,
        });
      }
    }
  }

  return out;
}

export function generateGitLabNotifications(
  prev: Map<number, GitLabMR>,
  curr: Map<number, GitLabMR>,
  currentUserName: string | null
): Array<Omit<Notification, "id" | "createdAt" | "readAt">> {
  const out: Array<Omit<Notification, "id" | "createdAt" | "readAt">> = [];

  for (const [id, mr] of curr) {
    const before = prev.get(id);
    const ref: Notification["ref"] = {
      kind: "gitlab",
      projectId: mr.projectId,
      iid: mr.iid,
      mrId: mr.id,
    };
    const headline = `${mr.projectPath}!${mr.iid}`;

    // Newly assigned for review (didn't exist OR newly added me as assignee/reviewer)
    if (currentUserName) {
      const meNowAssigned =
        mr.assignees?.some((a) => a.name === currentUserName || a.username === currentUserName) ||
        mr.reviewers?.some((r) => r.name === currentUserName || r.username === currentUserName);
      const meBeforeAssigned =
        before &&
        ((before.assignees ?? []).some((a) => a.name === currentUserName || a.username === currentUserName) ||
          (before.reviewers ?? []).some((r) => r.name === currentUserName || r.username === currentUserName));
      if (meNowAssigned && !meBeforeAssigned && mr.state === "opened") {
        out.push({
          kind: "gitlab:review-requested",
          source: "gitlab",
          title: `Review requested · ${headline}`,
          detail: mr.title.slice(0, 140),
          ref,
          url: mr.webUrl,
        });
      }
    }

    if (before) {
      // New approver detected. We trigger when `approvedByCount` increases —
      // this works on Free tier (no approval rules) too, where approvals_left
      // stays 0 but approved_by is populated when someone clicks Approve.
      const beforeApproved = before.approvedByCount ?? 0;
      const currApproved = mr.approvedByCount ?? 0;
      if (currApproved > beforeApproved && mr.state === "opened") {
        const newApprover = (mr.approvedBy ?? []).find(
          (u) => !(before.approvedBy ?? []).some((b) => b.username === u.username)
        );
        const detail = mr.approvalsRequired > 0
          ? `${currApproved}/${mr.approvalsRequired} approvals${newApprover ? ` · ${newApprover.name}` : ""}`
          : newApprover
            ? `Approved by ${newApprover.name}`
            : `${currApproved} approver${currApproved > 1 ? "s" : ""}`;
        out.push({
          kind: "gitlab:approved",
          source: "gitlab",
          title: `Approved · ${headline}`,
          detail,
          ref,
          url: mr.webUrl,
        });
      }
      // New comments
      if ((mr.userNotesCount ?? 0) > (before.userNotesCount ?? 0)) {
        const delta = mr.userNotesCount - before.userNotesCount;
        out.push({
          kind: "gitlab:commented",
          source: "gitlab",
          title: `${headline} · ${delta} new comment${delta > 1 ? "s" : ""}`,
          detail: mr.lastDiscussion
            ? `${mr.lastDiscussion.author}: ${mr.lastDiscussion.body.slice(0, 100)}`
            : mr.title.slice(0, 100),
          ref,
          url: mr.webUrl,
        });
      }
      // Merge notifications are emitted from the server's onMergeDetected
      // callback (suggestion-aware: if there's a linked ticket needing a
      // status bump, that becomes the actionable notification; otherwise the
      // server pushes a basic "Merged · ..." entry). Emitting here too would
      // double up.
      // Pipeline failed
      if (
        before.pipeline?.status !== "failed" &&
        mr.pipeline?.status === "failed" &&
        mr.state === "opened"
      ) {
        out.push({
          kind: "gitlab:pipeline-failed",
          source: "gitlab",
          title: `Pipeline failed · ${headline}`,
          detail: mr.title.slice(0, 140),
          ref,
          url: mr.pipeline.webUrl ?? mr.webUrl,
        });
      }
    }
  }

  return out;
}
