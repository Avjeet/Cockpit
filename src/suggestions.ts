import type { JiraIssue } from "./jira.ts";
import type { GitLabMR } from "./gitlab.ts";
import type { BoardConfig } from "./board-config.ts";

export type SuggestionAction =
  | { kind: "jira:transition"; label: string; key: string; targetColumn: string }
  | { kind: "gitlab:merge"; label: string; projectId: number; iid: number }
  | { kind: "open-mr"; label: string; url: string }
  | { kind: "open-jira"; label: string; url: string }
  | { kind: "dismiss"; label: string };

export type Suggestion = {
  id: string;
  level: "info" | "warn" | "danger";
  message: string;
  detail?: string;
  actions: SuggestionAction[];
  createdAt: string;
};

const TICKET_RE = /\b([A-Z][A-Z0-9]+-\d+)\b/g;

export function findLinkedMrs(issueKey: string, allMrs: GitLabMR[]): GitLabMR[] {
  const k = issueKey.toLowerCase();
  return allMrs.filter((mr) => {
    const branch = (mr.sourceBranch ?? "").toLowerCase();
    const title = (mr.title ?? "").toLowerCase();
    return branch.includes(k) || title.includes(k);
  });
}

export function findLinkedIssue(mr: GitLabMR, allIssues: JiraIssue[]): JiraIssue | null {
  const haystack = `${mr.title ?? ""} ${mr.sourceBranch ?? ""}`;
  const matches = haystack.match(TICKET_RE) ?? [];
  for (const m of matches) {
    const found = allIssues.find((i) => i.key === m);
    if (found) return found;
  }
  return null;
}

/** Fired after a Jira transition succeeds. Suggest related GitLab actions. */
export function suggestionsAfterTransition(opts: {
  issue: JiraIssue;
  newColumnId: string;
  linkedMrs: GitLabMR[];
  boardConfig: BoardConfig;
}): Suggestion[] {
  const out: Suggestion[] = [];
  const { issue, newColumnId, linkedMrs, boardConfig } = opts;
  const colIdx = boardConfig.columns.findIndex((c) => c.id === newColumnId);

  // Rule: ticket moved to QA / Ready for Live / Live but linked MR is still open
  const movedPastDev = newColumnId === "qa" || newColumnId === "ready_live" || newColumnId === "live";
  if (movedPastDev) {
    const openMrs = linkedMrs.filter((mr) => mr.state === "opened");
    for (const mr of openMrs) {
      const blockReason = mergeBlockedReason(mr);
      const actions: SuggestionAction[] = [];
      if (!blockReason) {
        actions.push({
          kind: "gitlab:merge",
          label: "Merge now",
          projectId: mr.projectId,
          iid: mr.iid,
        });
      }
      actions.push({ kind: "open-mr", label: "Review code first", url: mr.webUrl });
      actions.push({ kind: "dismiss", label: "Ignore" });
      const detail = blockReason
        ? `MR !${mr.iid} can't be merged: ${blockReason}.`
        : `MR !${mr.iid} (${mr.title}) is still open.`;
      out.push({
        id: `t-mr-${issue.key}-${mr.iid}-${Date.now()}`,
        level: blockReason ? "warn" : "danger",
        message: `Ticket ${issue.key} moved to ${labelOf(boardConfig, newColumnId)} but the branch isn't merged yet.`,
        detail,
        actions,
        createdAt: new Date().toISOString(),
      });
    }
  }
  return out;
}

/** Fired when a new MR is opened. Suggest moving its linked ticket to In Development. */
export function suggestionsAfterMrOpened(opts: {
  mr: GitLabMR;
  linkedIssue: JiraIssue | null;
  boardConfig: BoardConfig;
  bucketOf: (statusName: string) => string | null;
}): Suggestion[] {
  const { mr, linkedIssue, boardConfig, bucketOf } = opts;
  if (!linkedIssue) return [];
  const currentBucket = bucketOf(linkedIssue.status.name);
  if (currentBucket !== "backlog" && currentBucket !== "prioritized") return [];
  const targetCol = boardConfig.columns.find((c) => c.id === "in_dev");
  if (!targetCol) return [];
  return [{
    id: `o-tx-${linkedIssue.key}-${mr.iid}-${Date.now()}`,
    level: "info",
    message: `MR !${mr.iid} opened — move ticket ${linkedIssue.key} to ${targetCol.label}?`,
    detail: `Currently in "${linkedIssue.status.name}".`,
    actions: [
      { kind: "jira:transition", label: `Move to ${targetCol.label}`, key: linkedIssue.key, targetColumn: targetCol.id },
      { kind: "open-mr", label: "Open MR", url: mr.webUrl },
      { kind: "dismiss", label: "Keep as is" },
    ],
    createdAt: new Date().toISOString(),
  }];
}

/** Fired after a GitLab MR merge succeeds. Suggest a Jira transition. */
export function suggestionsAfterMerge(opts: {
  mr: GitLabMR;
  linkedIssues: JiraIssue[];
  boardConfig: BoardConfig;
  bucketOf: (statusName: string) => string | null;
}): Suggestion[] {
  const out: Suggestion[] = [];
  const { mr, linkedIssues, boardConfig, bucketOf } = opts;
  for (const issue of linkedIssues) {
    const currentBucket = bucketOf(issue.status.name);
    // Goal: if ticket is still in "in_dev" or earlier, suggest moving to QA
    if (
      currentBucket === "backlog" ||
      currentBucket === "prioritized" ||
      currentBucket === "in_dev" ||
      currentBucket == null
    ) {
      const targetCol = boardConfig.columns.find((c) => c.id === "qa");
      if (!targetCol) continue;
      out.push({
        id: `m-tx-${issue.key}-${mr.iid}-${Date.now()}`,
        level: "info",
        message: `MR !${mr.iid} merged. Move ticket ${issue.key} to ${targetCol.label}?`,
        detail: `Currently in "${issue.status.name}".`,
        actions: [
          { kind: "jira:transition", label: `Move to ${targetCol.label}`, key: issue.key, targetColumn: targetCol.id },
          { kind: "open-jira", label: "Open ticket", url: issue.url },
          { kind: "dismiss", label: "No, keep it" },
        ],
        createdAt: new Date().toISOString(),
      });
    }
  }
  return out;
}

function labelOf(cfg: BoardConfig, id: string): string {
  return cfg.columns.find((c) => c.id === id)?.label ?? id;
}

function mergeBlockedReason(mr: GitLabMR): string | null {
  if (mr.draft) return "draft";
  if (mr.state !== "opened") return mr.state;
  if (mr.approvalsLeft > 0) return `${mr.approvalsLeft} approval(s) missing`;
  const ps = mr.pipeline?.status;
  if (ps === "running" || ps === "pending" || ps === "created") return `pipeline ${ps}`;
  if (ps === "failed") return "pipeline failed";
  return null;
}
