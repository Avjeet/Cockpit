// Activity feed assembly. Combines stored notifications with derived session
// activity into a single chronologically sorted list.

import type { Notification } from "./notifications.ts";
import type { SessionMeta } from "./sessions.ts";
import type { TreeNode, TreeSnapshot } from "./tree.ts";

export type ActivityItem = {
  id: string;
  source: "jira" | "gitlab" | "session";
  title: string;
  detail?: string;
  at: string;
  unread: boolean;
  url?: string;
  nodeId: string | null;
};

export function buildActivity(opts: {
  notifications: Notification[];
  sessions: SessionMeta[];
  snapshot: TreeSnapshot;
}): ActivityItem[] {
  const items: ActivityItem[] = [];
  const idx = buildNodeIndex(opts.snapshot.roots);

  for (const n of opts.notifications) {
    let nodeId: string | null = null;
    if (n.ref.kind === "jira") nodeId = idx.jira.get(n.ref.key) ?? null;
    else if (n.ref.kind === "gitlab") {
      // Prefer mrId; fall back to projectId+iid (suggestion-derived
      // notifications carry mrId=0 but still know projectId/iid).
      nodeId =
        idx.gitlab.get(n.ref.mrId) ??
        idx.gitlabByIid.get(`${n.ref.projectId}/${n.ref.iid}`) ??
        null;
    }
    items.push({
      id: n.id,
      source: n.source,
      title: n.title,
      detail: n.detail,
      at: n.createdAt,
      unread: !n.readAt,
      url: n.url,
      nodeId,
    });
  }

  // Add session activity — one entry per session that's been touched.
  for (const s of opts.sessions) {
    if (!s.lastAt) continue;
    const nodeId = idx.session.get(s.sessionId) ?? null;
    items.push({
      id: `session-${s.sessionId}`,
      source: "session",
      title: `${s.project}${s.branch ? ` (${s.branch})` : ""}`,
      detail: (s.lastPrompt || s.firstPrompt).slice(0, 120),
      at: s.lastAt,
      unread: s.state === "waiting_tool" || s.state === "waiting_prompt",
      nodeId,
    });
  }

  items.sort((a, b) => (a.at < b.at ? 1 : -1));
  return items.slice(0, 200);
}

function buildNodeIndex(roots: TreeNode[]) {
  const jira = new Map<string, string>();
  const gitlab = new Map<number, string>();
  const gitlabByIid = new Map<string, string>();
  const session = new Map<string, string>();
  function walk(n: TreeNode) {
    if (n.leaf) {
      if (n.leaf.kind === "jira") jira.set(n.leaf.issue.key, n.id);
      else if (n.leaf.kind === "gitlab") {
        gitlab.set(n.leaf.mr.id, n.id);
        gitlabByIid.set(`${n.leaf.mr.projectId}/${n.leaf.mr.iid}`, n.id);
      }
      else if (n.leaf.kind === "session") session.set(n.leaf.session.sessionId, n.id);
    }
    for (const c of n.children ?? []) walk(c);
  }
  for (const r of roots) walk(r);
  return { jira, gitlab, gitlabByIid, session };
}
