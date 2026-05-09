import type { GitLabConfig } from "./config.ts";

export type GitLabActivityEvent = {
  id: string;
  type: "comment" | "approval" | "merge" | "state" | "draft" | "review" | "label" | "commit" | "system";
  author: string;
  at: string;
  summary: string;
};

export type GitLabMR = {
  id: number;
  iid: number;
  projectId: number;
  projectPath: string;
  title: string;
  description: string;
  state: "opened" | "closed" | "merged" | "locked";
  draft: boolean;
  webUrl: string;
  sourceBranch: string;
  targetBranch: string;
  author: { username: string; name: string; avatarUrl: string };
  assignees: { username: string; name: string }[];
  reviewers: { username: string; name: string }[];
  pipeline: { status: string; webUrl: string } | null;
  approvalsRequired: number;
  approvalsLeft: number;
  approvedByCount: number;
  approvedBy: { username: string; name: string }[];
  hasConflicts: boolean;
  mergeStatus: string | null;
  upvotes: number;
  userNotesCount: number;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  lastDiscussion: { author: string; body: string; createdAt: string } | null;
};

export class GitLabClient {
  private cfg: NonNullable<GitLabConfig>;

  constructor(cfg: NonNullable<GitLabConfig>) {
    this.cfg = cfg;
  }

  private async get(path: string): Promise<any> {
    const res = await fetch(`${this.cfg.apiUrl}${path}`, {
      headers: { "PRIVATE-TOKEN": this.cfg.token, Accept: "application/json" },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`GitLab ${res.status} ${res.statusText}: ${body.slice(0, 200)}`);
    }
    return res.json();
  }

  private async send(path: string, method: "POST" | "PUT", body?: unknown): Promise<any> {
    const res = await fetch(`${this.cfg.apiUrl}${path}`, {
      method,
      headers: {
        "PRIVATE-TOKEN": this.cfg.token,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: body == null ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let msg = text;
      try {
        const parsed = JSON.parse(text);
        msg = parsed.message ?? parsed.error ?? text;
      } catch {}
      throw new Error(`GitLab ${res.status}: ${String(msg).slice(0, 240)}`);
    }
    return res.json();
  }

  async fetchCurrentUser(): Promise<{ id: number; username: string; name: string; avatarUrl: string }> {
    const u = await this.get("/user");
    return {
      id: u.id,
      username: u.username,
      name: u.name,
      avatarUrl: u.avatar_url,
    };
  }

  async approveMR(projectId: number, iid: number): Promise<void> {
    await this.send(`/projects/${projectId}/merge_requests/${iid}/approve`, "POST");
  }

  async unapproveMR(projectId: number, iid: number): Promise<void> {
    await this.send(`/projects/${projectId}/merge_requests/${iid}/unapprove`, "POST");
  }

  async mergeMR(
    projectId: number,
    iid: number,
    opts?: { squash?: boolean; removeSourceBranch?: boolean; whenPipelineSucceeds?: boolean }
  ): Promise<any> {
    const body = {
      should_remove_source_branch: opts?.removeSourceBranch ?? true,
      squash: opts?.squash ?? false,
      merge_when_pipeline_succeeds: opts?.whenPipelineSucceeds ?? false,
    };
    try {
      return await this.send(`/projects/${projectId}/merge_requests/${iid}/merge`, "PUT", body);
    } catch (err: any) {
      // 405 from GitLab is generic ("Method Not Allowed") — the real reason
      // (fast-forward needed, draft, conflicts, pipeline must pass, ...) is
      // in `detailed_merge_status` on the MR show endpoint. Refetch and turn
      // it into a human-readable message.
      const msg = String(err?.message ?? "");
      if (/^GitLab 4\d\d/.test(msg)) {
        try {
          const mr = await this.get(`/projects/${projectId}/merge_requests/${iid}`);
          const detail = mr.detailed_merge_status ?? mr.merge_status;
          const human = humanizeMergeStatus(detail, mr);
          if (human) throw new Error(`Cannot merge: ${human}`);
        } catch (probe: any) {
          if (probe?.message?.startsWith("Cannot merge:")) throw probe;
          /* fall through to original error */
        }
      }
      throw err;
    }
  }

  async rebaseMR(projectId: number, iid: number): Promise<void> {
    await this.send(`/projects/${projectId}/merge_requests/${iid}/rebase`, "PUT");
  }

  async commentMR(projectId: number, iid: number, body: string): Promise<void> {
    await this.send(`/projects/${projectId}/merge_requests/${iid}/notes`, "POST", { body });
  }

  async searchUsers(
    query: string,
    projectId?: number,
    limit = 10
  ): Promise<{ id: number; username: string; name: string; avatarUrl: string }[]> {
    if (!query.trim()) return [];
    const path = projectId
      ? `/projects/${projectId}/users?search=${encodeURIComponent(query)}&per_page=${limit}`
      : `/users?search=${encodeURIComponent(query)}&per_page=${limit}&active=true`;
    try {
      const list = await this.get(path);
      if (!Array.isArray(list)) return [];
      return list.map((u: any) => ({
        id: u.id,
        username: u.username,
        name: u.name,
        avatarUrl: u.avatar_url ?? "",
      }));
    } catch {
      return [];
    }
  }

  async findUserIds(usernamesOrEmails: string[]): Promise<{ resolved: { input: string; id: number; username: string; name: string }[]; failed: string[] }> {
    const resolved: { input: string; id: number; username: string; name: string }[] = [];
    const failed: string[] = [];
    for (const raw of usernamesOrEmails) {
      const trimmed = raw.trim().replace(/^@/, "");
      if (!trimmed) continue;
      try {
        const isEmail = trimmed.includes("@");
        const path = isEmail
          ? `/users?search=${encodeURIComponent(trimmed)}`
          : `/users?username=${encodeURIComponent(trimmed)}`;
        const list = await this.get(path);
        const match = Array.isArray(list)
          ? list.find((u: any) =>
              isEmail
                ? (u.email ?? "").toLowerCase() === trimmed.toLowerCase() ||
                  (u.public_email ?? "").toLowerCase() === trimmed.toLowerCase()
                : (u.username ?? "").toLowerCase() === trimmed.toLowerCase()
            ) ?? list[0]
          : null;
        if (match) {
          resolved.push({ input: raw, id: match.id, username: match.username, name: match.name });
        } else {
          failed.push(raw);
        }
      } catch {
        failed.push(raw);
      }
    }
    return { resolved, failed };
  }

  async setReviewers(
    projectId: number,
    iid: number,
    reviewerIds: number[]
  ): Promise<void> {
    await this.send(
      `/projects/${projectId}/merge_requests/${iid}`,
      "PUT",
      { reviewer_ids: reviewerIds }
    );
  }

  async fetchAssignedMRs(): Promise<GitLabMR[]> {
    const list = await this.get("/merge_requests?scope=assigned_to_me&state=opened&per_page=50");
    return Promise.all(list.map((m: any) => this.enrich(m)));
  }

  async fetchMineMRs(): Promise<GitLabMR[]> {
    const list = await this.get("/merge_requests?scope=created_by_me&state=opened&per_page=50");
    return Promise.all(list.map((m: any) => this.enrich(m)));
  }

  async fetchRecentlyMerged(days = 14): Promise<GitLabMR[]> {
    // GitLab has no merged_after filter; we ask for a generous window (2x days)
    // by updated_after, then filter client-side by merged_at to drop MRs that
    // were merged long ago but received recent comments.
    const since = new Date(Date.now() - days * 2 * 86400_000).toISOString();
    const list = await this.get(
      `/merge_requests?scope=created_by_me&state=merged&updated_after=${encodeURIComponent(since)}&per_page=50`
    );
    const cutoff = Date.now() - days * 86400_000;
    const recent = list.filter((m: any) => m.merged_at && new Date(m.merged_at).getTime() >= cutoff);
    return Promise.all(recent.map((m: any) => this.enrich(m)));
  }

  async fetchDiscussions(projectId: number, iid: number): Promise<any[]> {
    return this.get(`/projects/${projectId}/merge_requests/${iid}/discussions`);
  }

  /** Combined activity timeline for an MR. Newest first. Pulls discussions
   * (which contain user comments + system notes for approve/draft/reviewer/
   * merge events) and resource state/label events. */
  async fetchActivity(projectId: number, iid: number): Promise<GitLabActivityEvent[]> {
    const base = `/projects/${projectId}/merge_requests/${iid}`;
    const [discussions, stateEvents, labelEvents] = await Promise.all([
      this.get(`${base}/discussions?per_page=100`).catch(() => []),
      this.get(`${base}/resource_state_events?per_page=100`).catch(() => []),
      this.get(`${base}/resource_label_events?per_page=100`).catch(() => []),
    ]);

    const events: GitLabActivityEvent[] = [];

    if (Array.isArray(discussions)) {
      for (const d of discussions) {
        for (const n of d.notes ?? []) {
          const author = n.author?.name ?? n.author?.username ?? "?";
          const body = String(n.body ?? "").trim();
          if (!body) continue;
          if (!n.system) {
            events.push({
              id: `note-${n.id}`,
              type: "comment",
              author,
              at: n.created_at,
              summary: body.slice(0, 600),
            });
            continue;
          }
          // System notes: classify by body. GitLab phrasing is stable enough
          // to detect with simple substring checks.
          const lower = body.toLowerCase();
          let type: GitLabActivityEvent["type"] = "system";
          if (lower.startsWith("approved this merge request")) type = "approval";
          else if (lower.startsWith("unapproved this merge request")) type = "approval";
          else if (lower === "merged") type = "merge";
          else if (lower.startsWith("merged ")) type = "merge";
          else if (lower.startsWith("closed") || lower.startsWith("reopened")) type = "state";
          else if (lower.includes("marked this merge request as draft")) type = "draft";
          else if (lower.includes("marked this merge request as ready")) type = "draft";
          else if (lower.startsWith("requested review from") || lower.startsWith("removed review request")) type = "review";
          else if (lower.startsWith("assigned to") || lower.startsWith("unassigned")) type = "review";
          else if (lower.startsWith("added ") && lower.includes(" commit")) type = "commit";
          else if (lower.startsWith("added ") && lower.includes(" label")) type = "label";
          else if (lower.startsWith("removed ") && lower.includes(" label")) type = "label";
          events.push({
            id: `sys-${n.id}`,
            type,
            author,
            at: n.created_at,
            summary: body.slice(0, 400),
          });
        }
      }
    }

    if (Array.isArray(stateEvents)) {
      for (const e of stateEvents) {
        // Skip duplicates of system notes — GitLab emits both for state
        // changes. Detect by close timestamps; cheaper: just skip "merged"
        // and "closed" since the system note already covers them with the
        // user who triggered it.
        if (e.state === "merged" || e.state === "closed" || e.state === "reopened") continue;
        events.push({
          id: `state-${e.id}`,
          type: "state",
          author: e.user?.name ?? e.user?.username ?? "?",
          at: e.created_at,
          summary: String(e.state),
        });
      }
    }

    if (Array.isArray(labelEvents)) {
      // Group consecutive label events from the same user/timestamp into one
      // line per action: "+bug, +urgent" or "−wip".
      const grouped = new Map<string, { author: string; at: string; added: string[]; removed: string[] }>();
      for (const e of labelEvents) {
        const author = e.user?.name ?? e.user?.username ?? "?";
        const key = `${author}|${e.created_at}`;
        let bucket = grouped.get(key);
        if (!bucket) {
          bucket = { author, at: e.created_at, added: [], removed: [] };
          grouped.set(key, bucket);
        }
        const label = e.label?.name ?? "?";
        if (e.action === "add") bucket.added.push(label);
        else if (e.action === "remove") bucket.removed.push(label);
      }
      for (const [key, b] of grouped) {
        const parts: string[] = [];
        if (b.added.length) parts.push(`+ ${b.added.join(", ")}`);
        if (b.removed.length) parts.push(`− ${b.removed.join(", ")}`);
        if (!parts.length) continue;
        events.push({
          id: `label-${key}`,
          type: "label",
          author: b.author,
          at: b.at,
          summary: parts.join(" · "),
        });
      }
    }

    events.sort((a, b) => (a.at < b.at ? 1 : -1));
    return events;
  }

  /** Search branches matching a substring across the given projects.
   * GitLab has no global branch-search API, so we hit each project's branches
   * endpoint individually. Caller should cap the project list to keep it fast. */
  async fetchBranchesByQuery(
    query: string,
    projectIds: number[]
  ): Promise<{ projectId: number; projectPath: string; name: string; webUrl: string; commitShort: string; lastCommitAt: string | null }[]> {
    if (!query.trim() || projectIds.length === 0) return [];
    const out: { projectId: number; projectPath: string; name: string; webUrl: string; commitShort: string; lastCommitAt: string | null }[] = [];
    // Run in parallel but cap concurrency to 5 to avoid hammering GitLab.
    const projectPathCache = new Map<number, string>();
    const fetchProjPath = async (id: number): Promise<string> => {
      if (projectPathCache.has(id)) return projectPathCache.get(id)!;
      try {
        const p = await this.get(`/projects/${id}`);
        const path = p.path_with_namespace ?? p.web_url ?? "";
        projectPathCache.set(id, path);
        return path;
      } catch {
        return "";
      }
    };
    const queue = [...projectIds];
    const workers: Promise<void>[] = [];
    const runOne = async (): Promise<void> => {
      while (queue.length > 0) {
        const id = queue.shift()!;
        try {
          const branches = await this.get(
            `/projects/${id}/repository/branches?search=${encodeURIComponent(query)}&per_page=20`
          );
          if (!Array.isArray(branches) || branches.length === 0) continue;
          const projectPath = await fetchProjPath(id);
          for (const b of branches) {
            out.push({
              projectId: id,
              projectPath,
              name: b.name,
              webUrl: b.web_url,
              commitShort: (b.commit?.short_id ?? b.commit?.id ?? "").slice(0, 8),
              lastCommitAt: b.commit?.committed_date ?? null,
            });
          }
        } catch {
          /* skip project on error (404, 403, etc.) */
        }
      }
    };
    for (let i = 0; i < Math.min(5, projectIds.length); i++) workers.push(runOne());
    await Promise.all(workers);
    return out;
  }

  private async enrich(raw: any): Promise<GitLabMR> {
    let lastDiscussion: GitLabMR["lastDiscussion"] = null;
    if ((raw.user_notes_count ?? 0) > 0) {
      try {
        const discussions = await this.get(
          `/projects/${raw.project_id}/merge_requests/${raw.iid}/discussions?per_page=20`
        );
        const userNotes: any[] = [];
        for (const d of discussions) {
          for (const n of d.notes ?? []) {
            if (!n.system) userNotes.push(n);
          }
        }
        userNotes.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
        const n = userNotes[0];
        if (n) {
          lastDiscussion = {
            author: n.author?.name ?? "?",
            body: String(n.body ?? "").slice(0, 280),
            createdAt: n.created_at,
          };
        }
      } catch {
        /* ignore per-MR discussion errors */
      }
    }

    // GitLab's MR list endpoint omits approval data entirely. Fetch it for
    // opened MRs so approval diffs (notification + row pill + reviewState)
    // work on every tier — including Free, where there are no approval rules
    // (approvals_required=0) but `approved_by` still populates when someone
    // clicks "Approve".
    let approvalsRequired = raw.approvals_required ?? 0;
    let approvalsLeft = raw.approvals_left ?? 0;
    let approvedBy: { username: string; name: string }[] = [];
    if (raw.state === "opened") {
      try {
        const a = await this.get(
          `/projects/${raw.project_id}/merge_requests/${raw.iid}/approvals`
        );
        if (typeof a.approvals_required === "number") approvalsRequired = a.approvals_required;
        if (typeof a.approvals_left === "number") approvalsLeft = a.approvals_left;
        if (Array.isArray(a.approved_by)) {
          approvedBy = a.approved_by
            .map((entry: any) => entry?.user ?? entry)
            .filter((u: any) => u && u.username)
            .map((u: any) => ({ username: u.username, name: u.name ?? u.username }));
          // Free tier: no rules, so approvals_left stays 0 even though
          // approved_by is populated. Derive a useful "left" from the rule.
          if (typeof a.approvals_left !== "number") {
            approvalsLeft = Math.max(0, approvalsRequired - approvedBy.length);
          }
        }
      } catch {
        /* ignore — endpoint may be unavailable on some tiers */
      }
    }
    const approvedByCount = approvedBy.length;

    // GitLab's MR list endpoint omits `head_pipeline`; only the singular MR
    // endpoint exposes it. Fetch the latest pipeline for the MR's branch via
    // the lightweight pipelines endpoint so the row can show build pass/fail.
    let pipeline: GitLabMR["pipeline"] = raw.head_pipeline
      ? { status: raw.head_pipeline.status, webUrl: raw.head_pipeline.web_url }
      : null;
    if (!pipeline) {
      try {
        const pipes = await this.get(
          `/projects/${raw.project_id}/merge_requests/${raw.iid}/pipelines?per_page=1`
        );
        if (Array.isArray(pipes) && pipes.length > 0) {
          pipeline = { status: pipes[0].status, webUrl: pipes[0].web_url };
        }
      } catch {
        /* ignore — pipelines may be inaccessible (no CI, perms, archived project) */
      }
    }

    return {
      id: raw.id,
      iid: raw.iid,
      projectId: raw.project_id,
      projectPath: raw.references?.full?.split("!")?.[0] ?? raw.web_url.split("/-/merge_requests/")[0],
      title: raw.title,
      description: String(raw.description ?? "").slice(0, 8000),
      state: raw.state,
      draft: !!raw.draft || !!raw.work_in_progress,
      webUrl: raw.web_url,
      sourceBranch: raw.source_branch,
      targetBranch: raw.target_branch,
      author: {
        username: raw.author?.username ?? "",
        name: raw.author?.name ?? "",
        avatarUrl: raw.author?.avatar_url ?? "",
      },
      assignees: (raw.assignees ?? []).map((a: any) => ({ username: a.username, name: a.name })),
      reviewers: (raw.reviewers ?? []).map((r: any) => ({ username: r.username, name: r.name })),
      pipeline,
      approvalsRequired,
      approvalsLeft,
      approvedByCount,
      approvedBy,
      hasConflicts: !!raw.has_conflicts || raw.merge_status === "cannot_be_merged",
      mergeStatus: raw.detailed_merge_status ?? raw.merge_status ?? null,
      upvotes: raw.upvotes ?? 0,
      userNotesCount: raw.user_notes_count ?? 0,
      createdAt: raw.created_at,
      updatedAt: raw.updated_at,
      mergedAt: raw.merged_at ?? null,
      lastDiscussion,
    };
  }
}

// Map GitLab's merge-status enum to a sentence the user can act on. See
// https://docs.gitlab.com/api/merge_requests/#single-mr-response-notes
// (`detailed_merge_status`). Returns null when the status looks fine — caller
// should fall back to the raw GitLab error in that case.
function humanizeMergeStatus(status: string | undefined, mr: any): string | null {
  switch (status) {
    case "mergeable":
    case "checking":
    case "unchecked":
      return null;
    case "broken_status":
      return "MR is in a broken state — open in GitLab to investigate";
    case "ci_must_pass":
      return "Pipeline must succeed before merging";
    case "ci_still_running":
      return "Pipeline is still running";
    case "discussions_not_resolved":
      return "All discussions must be resolved first";
    case "draft_status":
      return "MR is marked as Draft — mark ready to merge";
    case "external_status_checks":
      return "External status checks haven't passed";
    case "not_approved":
      return "Required approvals are missing";
    case "not_open":
      return `MR isn't open (state=${mr?.state ?? "?"})`;
    case "policies_denied":
      return "A merge policy denied this merge";
    case "blocked_status":
      return "MR is blocked by another MR or rule";
    case "need_rebase":
    case "requested_changes":
      return "Branch must be rebased onto target before merging";
    case "conflict":
      return "Branch has conflicts with the target";
    case "jira_association_missing":
      return "Required Jira association is missing";
    case "approvals_syncing":
      return "Approval state is still syncing — try again in a moment";
    default:
      if (status) return `GitLab refused: ${status.replace(/_/g, " ")}`;
      if (mr?.has_conflicts) return "Branch has conflicts with the target";
      if (mr?.work_in_progress || mr?.draft) return "MR is marked as Draft";
      return null;
  }
}
