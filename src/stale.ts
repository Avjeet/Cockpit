// Stale detector — surfaces items aging across sources.
//
// Definition of "stale" (defaults, override via ~/.config/cockpit/settings.json):
//   - GitLab MR awaiting your review and not updated in > 3 days
//   - GitLab MR you opened, no approval, not updated in > 5 days
//   - Jira issue assigned to you in QA / Code Review > 7 days
//   - Slack DM with unread messages, latest message > 2 days old
//
// Returns flat list with explanation + nodeId for navigation.

import type { JiraIssue } from "./jira.ts";
import type { GitLabMR } from "./gitlab.ts";
import type { SlackChannel } from "./slack.ts";
import type { TreeSnapshot, TreeNode } from "./tree.ts";

export type StaleItem = {
  source: "jira" | "gitlab" | "slack";
  title: string;
  reason: string;
  ageDays: number;
  nodeId: string | null;
  url?: string;
};

export type StaleThresholds = {
  mrReviewDays: number;
  mrMineDays: number;
  jiraQaDays: number;
  slackDmDays: number;
};

export const DEFAULT_THRESHOLDS: StaleThresholds = {
  mrReviewDays: 3,
  mrMineDays: 5,
  jiraQaDays: 7,
  slackDmDays: 2,
};

export function computeStale(opts: {
  snapshot: TreeSnapshot;
  jira: { mine: JiraIssue[]; recent: JiraIssue[] };
  gitlab: { assigned: GitLabMR[]; mine: GitLabMR[] };
  slack: { channels: SlackChannel[] };
  currentUserName: string | null;
  currentGitlabUsername: string | null;
  thresholds?: StaleThresholds;
}): StaleItem[] {
  const t = { ...DEFAULT_THRESHOLDS, ...(opts.thresholds ?? {}) };
  const out: StaleItem[] = [];
  const now = Date.now();

  const nodeIndex = buildNodeIndex(opts.snapshot.roots);

  // GitLab review MRs
  for (const mr of opts.gitlab.assigned) {
    if (mr.state !== "opened") continue;
    const updated = new Date(mr.updatedAt).getTime();
    const days = Math.floor((now - updated) / 86400_000);
    if (days >= t.mrReviewDays) {
      const nodeId = nodeIndex.gitlab.get(mr.id) ?? null;
      out.push({
        source: "gitlab",
        title: `!${mr.iid} · ${mr.title}`,
        reason: `Awaiting your review for ${days} day${days > 1 ? "s" : ""}`,
        ageDays: days,
        nodeId,
        url: mr.webUrl,
      });
    }
  }

  // GitLab MRs you opened, missing approvals
  for (const mr of opts.gitlab.mine) {
    if (mr.state !== "opened") continue;
    if (mr.approvalsRequired === 0 || mr.approvalsLeft === 0) continue;
    const updated = new Date(mr.updatedAt).getTime();
    const days = Math.floor((now - updated) / 86400_000);
    if (days >= t.mrMineDays) {
      const nodeId = nodeIndex.gitlab.get(mr.id) ?? null;
      out.push({
        source: "gitlab",
        title: `!${mr.iid} · ${mr.title}`,
        reason: `Your MR has been waiting ${days} day${days > 1 ? "s" : ""} for approval`,
        ageDays: days,
        nodeId,
        url: mr.webUrl,
      });
    }
  }

  // Jira tickets stuck in review/QA
  const reviewishStatuses = new Set([
    "qa",
    "in qa",
    "code review",
    "in review",
    "review",
    "ready for qa",
    "ready for review",
  ]);
  for (const issue of [...opts.jira.mine, ...opts.jira.recent]) {
    const isMine =
      opts.currentUserName != null &&
      issue.assignee?.displayName === opts.currentUserName;
    if (!isMine) continue;
    if (!reviewishStatuses.has(issue.status.name.trim().toLowerCase())) continue;
    const updated = new Date(issue.updated).getTime();
    const days = Math.floor((now - updated) / 86400_000);
    if (days >= t.jiraQaDays) {
      const nodeId = nodeIndex.jira.get(issue.key) ?? null;
      out.push({
        source: "jira",
        title: `${issue.key} · ${issue.summary}`,
        reason: `Stuck in "${issue.status.name}" for ${days} days`,
        ageDays: days,
        nodeId,
        url: issue.url,
      });
    }
  }

  // Slack DMs with unread messages older than threshold
  for (const c of opts.slack.channels) {
    if (!c.isIm) continue;
    if (c.unreadCount === 0) continue;
    if (!c.latestTs) continue;
    const latest = parseFloat(c.latestTs) * 1000;
    const days = Math.floor((now - latest) / 86400_000);
    if (days >= t.slackDmDays) {
      const nodeId = nodeIndex.slack.get(c.id) ?? null;
      out.push({
        source: "slack",
        title: `@${c.name}`,
        reason: `Unread DM from ${days} day${days > 1 ? "s" : ""} ago`,
        ageDays: days,
        nodeId,
      });
    }
  }

  // Sort: highest age first
  out.sort((a, b) => b.ageDays - a.ageDays);
  return out;
}

function buildNodeIndex(roots: TreeNode[]): {
  jira: Map<string, string>;
  gitlab: Map<number, string>;
  slack: Map<string, string>;
} {
  const jira = new Map<string, string>();
  const gitlab = new Map<number, string>();
  const slack = new Map<string, string>();
  function walk(n: TreeNode) {
    if (n.leaf) {
      if (n.leaf.kind === "jira") jira.set(n.leaf.issue.key, n.id);
      else if (n.leaf.kind === "gitlab") gitlab.set(n.leaf.mr.id, n.id);
      else if (n.leaf.kind === "slack") slack.set(n.leaf.channel.id, n.id);
    }
    for (const c of n.children ?? []) walk(c);
  }
  for (const r of roots) walk(r);
  return { jira, gitlab, slack };
}
