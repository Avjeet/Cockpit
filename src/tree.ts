import type { JiraIssue, JiraProject } from "./jira.ts";
import type { GitLabMR } from "./gitlab.ts";
import type { GitHubPR, GitHubIssue } from "./github.ts";
import type { SessionMeta } from "./sessions.ts";
import type { SlackChannel } from "./slack.ts";
import type { BoardConfig } from "./board-config.ts";
import { bucketStatus } from "./board-config.ts";
import { findLinkedMrs, findLinkedIssue } from "./suggestions.ts";

export type TreeNodeStatus = "ok" | "disabled" | "error" | "waiting" | "active" | "idle";

export type TreeNode = {
  id: string;
  label: string;
  count: number;
  status?: TreeNodeStatus;
  hint?: string;
  appearedAt?: string;
  updatedAt?: string;
  children?: TreeNode[];
  leaf?: TreeLeaf;
  url?: string;
  badge?: string;
};

export type MailHeader = {
  uid: number;
  account: string;
  folder: string;
  subject: string;
  from: string;
  fromAddress: string;
  date: string;
  unread: boolean;
  preview: string;
  url: string | null;
};

export type TreeLeaf =
  | { kind: "jira"; issue: JiraIssue; columnId?: string; linkedMrs?: GitLabMR[] }
  | { kind: "gitlab"; mr: GitLabMR; linkedIssue?: JiraIssue | null }
  | { kind: "github"; pr?: GitHubPR; issue?: GitHubIssue; subKind: "pr" | "issue" }
  | { kind: "session"; session: SessionMeta }
  | { kind: "slack"; channel: SlackChannel }
  | { kind: "mail"; mail: MailHeader };

export type TreeSnapshot = {
  generatedAt: string;
  roots: TreeNode[];
};

export class TreeStore {
  private appeared = new Map<string, string>();

  private touch(id: string, observedAt?: string): string {
    const existing = this.appeared.get(id);
    if (existing) return existing;
    const at = observedAt ?? new Date().toISOString();
    this.appeared.set(id, at);
    return at;
  }

  compose(input: {
    jira: {
      mine: JiraIssue[];
      recent: JiraIssue[];
      configured: boolean;
      lastError: string | null;
      projects: JiraProject[];
      boardConfig: BoardConfig | null;
    };
    gitlab: {
      assigned: GitLabMR[];
      mine: GitLabMR[];
      merged: GitLabMR[];
      configured: boolean;
      lastError: string | null;
    };
    github: {
      reviewRequested: GitHubPR[];
      mine: GitHubPR[];
      merged: GitHubPR[];
      issues: GitHubIssue[];
      configured: boolean;
      lastError: string | null;
    };
    sessions: SessionMeta[];
    slack: { configured: boolean; lastError: string | null; channels: SlackChannel[] };
    mail: { configured: boolean; lastError: string | null; messages: MailHeader[] };
  }): TreeSnapshot {
    const roots: TreeNode[] = [];

    const allMrs = [...input.gitlab.assigned, ...input.gitlab.mine, ...input.gitlab.merged];
    const allIssues = [...input.jira.mine, ...input.jira.recent];
    this.linkContext = { allMrs, allIssues };

    const candidates: (TreeNode | null)[] = [
      this.buildJira(input.jira),
      this.buildGitLab(input.gitlab),
      this.buildGitHub(input.github),
      this.buildClaude(input.sessions),
      this.buildSlack(input.slack),
      this.buildMail(input.mail),
    ];
    // Hide unconfigured sources entirely. Configured-but-error sources stay
    // (rendered red by the col-row.is-error CSS).
    for (const c of candidates) {
      if (c) roots.push(c);
    }
    return { generatedAt: new Date().toISOString(), roots };
  }

  private linkContext: { allMrs: GitLabMR[]; allIssues: JiraIssue[] } = { allMrs: [], allIssues: [] };

  private buildSlack(state: {
    configured: boolean;
    lastError: string | null;
    channels: SlackChannel[];
  }): TreeNode | null {
    if (!state.configured) return null;
    if (state.lastError) {
      return { id: "slack", label: "Slack", count: 0, status: "error", hint: state.lastError };
    }
    // Sort by unread first, then by latest message time
    const sortKey = (c: SlackChannel) => {
      const u = c.unreadCount > 0 ? 0 : 1;
      const t = c.latestTs ? -parseFloat(c.latestTs) : 0;
      return [u, t] as [number, number];
    };
    const sorted = [...state.channels].sort((a, b) => {
      const [au, at] = sortKey(a);
      const [bu, bt] = sortKey(b);
      if (au !== bu) return au - bu;
      return at - bt;
    });

    const dms: SlackChannel[] = [];
    const mpims: SlackChannel[] = [];
    const channels: SlackChannel[] = [];
    for (const c of sorted) {
      if (c.isIm) dms.push(c);
      else if (c.isMpim) mpims.push(c);
      else channels.push(c);
    }
    const groups: { id: string; label: string; items: SlackChannel[] }[] = [
      { id: "slack/dms", label: "DMs", items: dms },
      { id: "slack/mpims", label: "Group DMs", items: mpims },
      { id: "slack/channels", label: "Channels", items: channels },
    ];
    let totalUnread = 0;
    const children: TreeNode[] = [];
    for (const g of groups) {
      if (g.items.length === 0) continue;
      const groupUnread = g.items.reduce((n, c) => n + (c.unreadCount > 0 ? 1 : 0), 0);
      totalUnread += groupUnread;
      children.push({
        id: g.id,
        label: g.label,
        count: g.items.length,
        children: g.items.map((c) => this.slackLeaf(g.id, c)),
      });
    }
    return {
      id: "slack",
      label: "Slack",
      count: state.channels.length,
      status: "ok",
      hint: totalUnread > 0 ? `${totalUnread} unread` : undefined,
      children,
    };
  }

  private slackLeaf(parentId: string, c: SlackChannel): TreeNode {
    const id = `${parentId}/${c.id}`;
    const appearedAt = this.touch(id, c.latestTs ? new Date(parseFloat(c.latestTs) * 1000).toISOString() : undefined);
    const prefix = c.isIm ? "@" : c.isMpim ? "" : "#";
    const unread = c.unreadCount > 0
      ? ` · ${c.unreadCount} unread${c.unreadMentions > 0 ? ` (${c.unreadMentions} mentions)` : ""}`
      : "";
    return {
      id,
      label: `${prefix}${c.name}${unread}`,
      count: c.unreadCount,
      appearedAt,
      updatedAt: c.latestTs ? new Date(parseFloat(c.latestTs) * 1000).toISOString() : undefined,
      leaf: { kind: "slack", channel: c },
    };
  }

  private buildJira(state: {
    mine: JiraIssue[];
    recent: JiraIssue[];
    configured: boolean;
    lastError: string | null;
    projects: JiraProject[];
    boardConfig: BoardConfig | null;
  }): TreeNode | null {
    if (!state.configured) return null;
    if (state.lastError) {
      return {
        id: "jira",
        label: "Jira",
        count: 0,
        status: "error",
        hint: state.lastError,
      };
    }

    const all = new Map<string, JiraIssue>();
    for (const i of [...state.mine, ...state.recent]) all.set(i.key, i);

    const projectByKey = new Map<string, JiraProject>();
    for (const p of state.projects) projectByKey.set(p.key, p);

    // Group by project key prefix
    const byProject = new Map<string, JiraIssue[]>();
    for (const issue of all.values()) {
      const projKey = issue.key.split("-")[0];
      if (!byProject.has(projKey)) byProject.set(projKey, []);
      byProject.get(projKey)!.push(issue);
    }

    const projects: TreeNode[] = [];
    const boardCfg = state.boardConfig;
    const liveCutoff = Date.now() - 14 * 86400_000;

    for (const [projKey, issues] of [...byProject.entries()].sort()) {
      const projInfo = projectByKey.get(projKey);
      const projLabel = projInfo?.name ?? projKey;
      const projId = `jira/${projKey}`;

      // Bucket per board column
      const byCol = new Map<string, { col: { id: string; label: string; windowDays?: number }; issues: JiraIssue[] }>();
      const otherIssues: JiraIssue[] = [];

      for (const issue of issues) {
        const col = boardCfg ? bucketStatus(issue.status.name, boardCfg) : null;
        if (!col) {
          otherIssues.push(issue);
          continue;
        }
        if (!byCol.has(col.id)) byCol.set(col.id, { col, issues: [] });
        byCol.get(col.id)!.issues.push(issue);
      }

      const colChildren: TreeNode[] = [];
      const orderedCols = boardCfg ? boardCfg.columns : [];
      for (const col of orderedCols) {
        const entry = byCol.get(col.id);
        if (!entry || entry.issues.length === 0) continue;
        let visible = entry.issues;
        if (col.windowDays) {
          const cutoff = Date.now() - col.windowDays * 86400_000;
          visible = visible.filter((i) => new Date(i.updated).getTime() >= cutoff);
        }
        if (visible.length === 0) continue;
        // Sort by priority desc (Highest first), then by updated desc.
        visible.sort((a, b) => {
          const pd = jiraPriorityWeight(b.priority) - jiraPriorityWeight(a.priority);
          if (pd !== 0) return pd;
          return a.updated > b.updated ? -1 : 1;
        });
        const colId = `${projId}/${col.id}`;
        colChildren.push({
          id: colId,
          label: col.label,
          count: visible.length,
          children: visible.map((issue) => this.jiraLeaf(colId, issue, col.id)),
        });
      }
      if (otherIssues.length > 0) {
        const colId = `${projId}/other`;
        otherIssues.sort((a, b) => (a.updated > b.updated ? -1 : 1));
        colChildren.push({
          id: colId,
          label: "Other",
          count: otherIssues.length,
          children: otherIssues.map((issue) => this.jiraLeaf(colId, issue, "other")),
        });
      }

      const projCount = colChildren.reduce((n, c) => n + c.count, 0);
      projects.push({
        id: projId,
        label: projLabel,
        count: projCount,
        children: colChildren,
      });
    }

    const total = projects.reduce((n, p) => n + p.count, 0);
    return {
      id: "jira",
      label: "Jira",
      count: total,
      status: "ok",
      children: projects,
    };
  }

  private jiraLeaf(parentId: string, issue: JiraIssue, columnId?: string): TreeNode {
    const id = `${parentId}/${issue.key}`;
    const appearedAt = this.touch(id, issue.updated);
    const linkedMrs = findLinkedMrs(issue.key, this.linkContext.allMrs);
    return {
      id,
      label: `${issue.key} · ${issue.summary}`,
      count: 1,
      appearedAt,
      updatedAt: issue.updated,
      url: issue.url,
      leaf: { kind: "jira", issue, columnId, linkedMrs },
    };
  }

  private buildGitLab(state: {
    assigned: GitLabMR[];
    mine: GitLabMR[];
    merged: GitLabMR[];
    configured: boolean;
    lastError: string | null;
  }): TreeNode | null {
    if (!state.configured) return null;
    if (state.lastError) {
      return { id: "gitlab", label: "GitLab", count: 0, status: "error", hint: state.lastError };
    }

    const groups: { id: string; label: string; items: GitLabMR[] }[] = [
      { id: "gitlab/review", label: "Awaiting my review", items: rankReviewQueue(state.assigned) },
      { id: "gitlab/mine", label: "Mine — open", items: state.mine },
      { id: "gitlab/merged", label: "Recently merged", items: state.merged },
    ];

    const children: TreeNode[] = [];
    let total = 0;
    for (const g of groups) {
      if (!g.items || g.items.length === 0) continue;
      total += g.items.length;
      children.push({
        id: g.id,
        label: g.label,
        count: g.items.length,
        children: g.items.map((mr) => this.gitlabLeaf(g.id, mr)),
      });
    }

    return {
      id: "gitlab",
      label: "GitLab",
      count: total,
      status: "ok",
      children,
    };
  }

  private gitlabLeaf(parentId: string, mr: GitLabMR): TreeNode {
    const id = `${parentId}/${mr.id}`;
    const appearedAt = this.touch(id, mr.createdAt);
    const projShort = (mr.projectPath ?? "").split("/").slice(-2).join("/");
    const linkedIssue = findLinkedIssue(mr, this.linkContext.allIssues);
    return {
      id,
      label: `${projShort}!${mr.iid} · ${mr.title}`,
      count: 1,
      appearedAt,
      updatedAt: mr.updatedAt,
      url: mr.webUrl,
      leaf: { kind: "gitlab", mr, linkedIssue },
    };
  }

  private buildClaude(sessions: SessionMeta[]): TreeNode {
    const cutoff = Date.now() - 14 * 86400_000;
    const recent = sessions.filter((s) => {
      const ts = s.lastAt ? new Date(s.lastAt).getTime() : 0;
      return ts >= cutoff;
    });
    if (recent.length === 0) {
      return { id: "claude", label: "Claude", count: 0, status: "ok", children: [] };
    }

    const byProject = new Map<string, SessionMeta[]>();
    for (const s of recent) {
      if (!byProject.has(s.project)) byProject.set(s.project, []);
      byProject.get(s.project)!.push(s);
    }

    const projectsSorted = [...byProject.entries()].sort((a, b) => {
      const aPin = a[1][0]?.pinned ? 0 : 1;
      const bPin = b[1][0]?.pinned ? 0 : 1;
      if (aPin !== bPin) return aPin - bPin;
      return a[0].localeCompare(b[0]);
    });

    let totalWaiting = 0;
    const children: TreeNode[] = [];
    for (const [project, list] of projectsSorted) {
      list.sort((a, b) => (a.lastAt > b.lastAt ? -1 : 1));
      const groupId = `claude/${slug(project)}`;
      const leaves = list.map((s) => this.claudeLeaf(groupId, s));
      const yourTurn = leaves.filter((l) => l.status === "waiting").length;
      const thinking = leaves.filter((l) => l.status === "active").length;
      totalWaiting += yourTurn;
      let status: TreeNodeStatus;
      let hint: string;
      if (yourTurn > 0) {
        status = "waiting";
        hint = `your turn · ${yourTurn}`;
      } else if (thinking > 0) {
        status = "active";
        hint = "thinking";
      } else {
        status = "idle";
        hint = "idle";
      }
      children.push({
        id: groupId,
        label: project,
        count: list.length,
        status,
        hint,
        children: leaves,
      });
    }

    return {
      id: "claude",
      label: "Claude",
      count: recent.length,
      status: totalWaiting > 0 ? "waiting" : "ok",
      hint: totalWaiting > 0 ? `${totalWaiting} session(s) waiting for input` : undefined,
      children,
    };
  }

  private claudeLeaf(parentId: string, session: SessionMeta): TreeNode {
    const id = `${parentId}/${session.sessionId}`;
    const appearedAt = this.touch(id, session.startedAt);
    const labelBranch = session.branch ?? "(no branch)";
    const status: TreeNodeStatus | undefined =
      session.state === "waiting_tool" || session.state === "waiting_prompt"
        ? "waiting"
        : session.state === "working" || session.state === "active"
          ? "active"
          : undefined;
    const hint =
      session.state === "waiting_tool"
        ? "Waiting for tool permission"
        : session.state === "waiting_prompt"
          ? "Done — your turn"
          : session.state === "working"
            ? "Thinking…"
            : undefined;
    return {
      id,
      label: `${labelBranch} · ${session.messageCount} msgs`,
      count: 1,
      appearedAt,
      updatedAt: session.lastAt,
      status,
      hint,
      leaf: { kind: "session", session },
    };
  }

  private buildGitHub(state: {
    reviewRequested: GitHubPR[];
    mine: GitHubPR[];
    merged: GitHubPR[];
    issues: GitHubIssue[];
    configured: boolean;
    lastError: string | null;
  }): TreeNode | null {
    if (!state.configured) return null;
    if (state.lastError) {
      return { id: "github", label: "GitHub", count: 0, status: "error", hint: state.lastError };
    }
    const groups: { id: string; label: string; items: GitHubPR[] | GitHubIssue[]; kind: "pr" | "issue" }[] = [
      { id: "github/review", label: "Awaiting my review", items: rankGitHubReviewQueue(state.reviewRequested), kind: "pr" },
      { id: "github/mine", label: "My open PRs", items: state.mine, kind: "pr" },
      { id: "github/issues", label: "Issues assigned to me", items: state.issues, kind: "issue" },
      { id: "github/merged", label: "Recently merged", items: state.merged, kind: "pr" },
    ];
    const children: TreeNode[] = [];
    let total = 0;
    for (const g of groups) {
      if (!g.items || g.items.length === 0) continue;
      total += g.items.length;
      children.push({
        id: g.id,
        label: g.label,
        count: g.items.length,
        children: g.items.map((it: any) =>
          g.kind === "pr" ? this.githubPRLeaf(g.id, it as GitHubPR) : this.githubIssueLeaf(g.id, it as GitHubIssue)
        ),
      });
    }
    return { id: "github", label: "GitHub", count: total, status: "ok", children };
  }

  private githubPRLeaf(parentId: string, pr: GitHubPR): TreeNode {
    const id = `${parentId}/pr-${pr.id}`;
    const appearedAt = this.touch(id, pr.createdAt);
    return {
      id,
      label: `${pr.repoFullName}#${pr.number} · ${pr.title}`,
      count: 1,
      appearedAt,
      updatedAt: pr.updatedAt,
      url: pr.url,
      leaf: { kind: "github", pr, subKind: "pr" },
    };
  }

  private githubIssueLeaf(parentId: string, issue: GitHubIssue): TreeNode {
    const id = `${parentId}/issue-${issue.id}`;
    const appearedAt = this.touch(id, issue.createdAt);
    return {
      id,
      label: `${issue.repoFullName}#${issue.number} · ${issue.title}`,
      count: 1,
      appearedAt,
      updatedAt: issue.updatedAt,
      url: issue.url,
      leaf: { kind: "github", issue, subKind: "issue" },
    };
  }

  private buildMail(state: {
    configured: boolean;
    lastError: string | null;
    messages: MailHeader[];
  }): TreeNode | null {
    if (!state.configured) return null;
    if (state.lastError) {
      return { id: "mail", label: "Mail", count: 0, status: "error", hint: state.lastError };
    }
    const unread = state.messages.filter((m) => m.unread);
    const sorted = [...state.messages].sort((a, b) => (a.date < b.date ? 1 : -1));
    return {
      id: "mail",
      label: "Mail",
      count: sorted.length,
      status: "ok",
      hint: unread.length > 0 ? `${unread.length} unread` : undefined,
      children: sorted.slice(0, 50).map((m) => this.mailLeaf(m)),
    };
  }

  private mailLeaf(m: MailHeader): TreeNode {
    const id = `mail/${m.account}/${m.folder}/${m.uid}`;
    const appearedAt = this.touch(id, m.date);
    return {
      id,
      label: `${m.from} · ${m.subject}`,
      count: m.unread ? 1 : 0,
      appearedAt,
      updatedAt: m.date,
      status: m.unread ? "active" : undefined,
      url: m.url ?? undefined,
      leaf: { kind: "mail", mail: m },
    };
  }

  private placeholder(id: string, label: string, hint: string): TreeNode {
    return { id, label, count: 0, status: "disabled", hint };
  }
}

/** Map common Jira priority names to a numeric weight. Highest = highest. */
function jiraPriorityWeight(name: string | null | undefined): number {
  if (!name) return 0;
  const n = name.trim().toLowerCase();
  if (n === "highest" || n === "blocker" || n === "p1") return 5;
  if (n === "high" || n === "critical" || n === "p2") return 4;
  if (n === "medium" || n === "major" || n === "normal" || n === "p3") return 3;
  if (n === "low" || n === "minor" || n === "p4") return 2;
  if (n === "lowest" || n === "trivial" || n === "p5") return 1;
  return 0;
}

function rankGitHubReviewQueue(items: GitHubPR[]): GitHubPR[] {
  const now = Date.now();
  const score = (pr: GitHubPR) => {
    let s = 0;
    if (pr.draft) s -= 5;
    else s += 3;
    if (pr.checkStatus === "failure") s += 6;
    if (pr.checkStatus === "pending") s -= 2;
    const ageMs = now - new Date(pr.updatedAt).getTime();
    if (ageMs > 24 * 3600_000) s += 2;
    if (ageMs > 72 * 3600_000) s += 3;
    if ((pr.commentCount ?? 0) > 0) s += 1;
    return s;
  };
  return [...items].sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    if (sa !== sb) return sb - sa;
    return a.updatedAt < b.updatedAt ? -1 : 1;
  });
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Ranks the "awaiting my review" queue by composite priority so the most
 * pressing MRs surface first. Higher score = higher priority.
 *
 * Signals:
 *   - Pipeline failed: +6 (you can't review around it; team needs the signal)
 *   - Not draft: +3
 *   - Older than 24h: +2
 *   - Older than 72h: +3 (additive with above)
 *   - Has discussion activity: +1
 *   - Pipeline currently running/pending: -2 (let CI finish first)
 *   - Draft: -5 (deprioritized — author explicitly marked WIP)
 */
function rankReviewQueue(items: GitLabMR[]): GitLabMR[] {
  const now = Date.now();
  const score = (mr: GitLabMR) => {
    let s = 0;
    if (mr.draft) s -= 5;
    else s += 3;
    const ps = mr.pipeline?.status;
    if (ps === "failed") s += 6;
    if (ps === "running" || ps === "pending" || ps === "created") s -= 2;
    const ageMs = now - new Date(mr.updatedAt).getTime();
    if (ageMs > 24 * 3600_000) s += 2;
    if (ageMs > 72 * 3600_000) s += 3;
    if ((mr.userNotesCount ?? 0) > 0) s += 1;
    return s;
  };
  return [...items].sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    if (sa !== sb) return sb - sa;
    // Tiebreaker: oldest update first (waiting longer)
    return a.updatedAt < b.updatedAt ? -1 : 1;
  });
}
