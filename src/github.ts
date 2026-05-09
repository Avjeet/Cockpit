// GitHub REST API client. Mirrors the shape of GitLabClient where possible:
//   - fetchAssignedPRs   ≈ MRs awaiting your review
//   - fetchMinePRs       ≈ open PRs you authored
//   - fetchRecentlyMerged
//   - fetchAssignedIssues
//   - approve, merge, comment, request review
//
// Uses search API for assignment queries (it knows about review-requested) and
// the repos endpoint for per-PR detail.

import type { GitHubConfig } from "./config.ts";

export type GitHubPR = {
  id: number;
  number: number;
  repoFullName: string;          // "octocat/hello-world"
  title: string;
  body: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  url: string;                   // html_url
  apiUrl: string;                // url (for follow-up calls)
  sourceBranch: string;
  targetBranch: string;
  author: { login: string; name: string | null; avatarUrl: string };
  assignees: { login: string; name: string | null }[];
  reviewers: { login: string; name: string | null }[];
  checkStatus: string | null;    // "success" | "failure" | "pending" | null
  reviewDecision: string | null; // "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null
  approvalsLeft: number;         // best-effort
  upvotes: number;
  commentCount: number;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
};

export type GitHubIssue = {
  id: number;
  number: number;
  repoFullName: string;
  title: string;
  body: string;
  state: "open" | "closed";
  url: string;
  labels: string[];
  assignees: { login: string; name: string | null }[];
  author: { login: string; name: string | null; avatarUrl: string };
  commentCount: number;
  createdAt: string;
  updatedAt: string;
};

export class GitHubClient {
  private cfg: NonNullable<GitHubConfig>;

  constructor(cfg: NonNullable<GitHubConfig>) {
    this.cfg = cfg;
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.cfg.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
  }

  private async get(path: string): Promise<any> {
    const res = await fetch(`${this.cfg.apiUrl}${path}`, { headers: this.headers() });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`GitHub ${res.status} ${res.statusText}: ${body.slice(0, 200)}`);
    }
    return res.json();
  }

  private async send(path: string, method: "POST" | "PUT" | "PATCH", body?: unknown): Promise<any> {
    const res = await fetch(`${this.cfg.apiUrl}${path}`, {
      method,
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: body == null ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let msg = text;
      try {
        const parsed = JSON.parse(text);
        msg = parsed.message ?? text;
      } catch {}
      throw new Error(`GitHub ${res.status}: ${String(msg).slice(0, 240)}`);
    }
    if (res.status === 204) return null;
    return res.json().catch(() => null);
  }

  async fetchCurrentUser(): Promise<{ id: number; login: string; name: string | null; avatarUrl: string }> {
    const u = await this.get("/user");
    return { id: u.id, login: u.login, name: u.name, avatarUrl: u.avatar_url };
  }

  /** Search for PRs where the current user is requested as a reviewer. */
  async fetchReviewRequested(): Promise<GitHubPR[]> {
    const data = await this.get("/search/issues?q=is:pr+is:open+review-requested:@me&per_page=50");
    return Promise.all((data.items ?? []).map((i: any) => this.enrichPRFromSearch(i)));
  }

  /** PRs the current user authored that are still open. */
  async fetchMinePRs(): Promise<GitHubPR[]> {
    const data = await this.get("/search/issues?q=is:pr+is:open+author:@me&per_page=50");
    return Promise.all((data.items ?? []).map((i: any) => this.enrichPRFromSearch(i)));
  }

  async fetchRecentlyMergedPRs(days = 14): Promise<GitHubPR[]> {
    const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
    const data = await this.get(
      `/search/issues?q=is:pr+is:merged+author:@me+merged:>=${since}&per_page=30&sort=updated&order=desc`
    );
    return Promise.all((data.items ?? []).map((i: any) => this.enrichPRFromSearch(i)));
  }

  async fetchAssignedIssues(): Promise<GitHubIssue[]> {
    const data = await this.get("/search/issues?q=is:issue+is:open+assignee:@me&per_page=50");
    return (data.items ?? []).map((i: any) => this.normalizeIssue(i));
  }

  /** PRs from search return a slim payload; fetch the full PR for details. */
  private async enrichPRFromSearch(item: any): Promise<GitHubPR> {
    // item.repository_url like "https://api.github.com/repos/octocat/hello-world"
    const repoFull = (item.repository_url ?? "").split("/repos/")[1] ?? "";
    const number = item.number;
    let pr: any = item;
    let checkStatus: string | null = null;
    let reviewDecision: string | null = null;
    try {
      pr = await this.get(`/repos/${repoFull}/pulls/${number}`);
    } catch { /* fallback to search payload */ }
    try {
      // Combined check status for the head commit
      if (pr.head?.sha) {
        const checks = await this.get(`/repos/${repoFull}/commits/${pr.head.sha}/check-runs?per_page=10`);
        const conclusions = (checks.check_runs ?? []).map((r: any) => r.conclusion).filter(Boolean);
        if (conclusions.includes("failure") || conclusions.includes("timed_out") || conclusions.includes("cancelled")) {
          checkStatus = "failure";
        } else if (conclusions.length === 0 || (checks.check_runs ?? []).some((r: any) => r.status !== "completed")) {
          checkStatus = "pending";
        } else {
          checkStatus = "success";
        }
      }
    } catch { /* checks API can be unavailable */ }
    try {
      const reviews = await this.get(`/repos/${repoFull}/pulls/${number}/reviews?per_page=20`);
      const states = (reviews ?? []).map((r: any) => r.state);
      if (states.includes("CHANGES_REQUESTED")) reviewDecision = "CHANGES_REQUESTED";
      else if (states.includes("APPROVED")) reviewDecision = "APPROVED";
      else reviewDecision = "REVIEW_REQUIRED";
    } catch {}

    const state: GitHubPR["state"] =
      pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : "open";

    return {
      id: pr.id ?? item.id,
      number,
      repoFullName: repoFull,
      title: pr.title ?? item.title ?? "",
      body: String(pr.body ?? "").slice(0, 8000),
      state,
      draft: !!pr.draft,
      url: pr.html_url ?? item.html_url,
      apiUrl: pr.url ?? item.url,
      sourceBranch: pr.head?.ref ?? "",
      targetBranch: pr.base?.ref ?? "",
      author: {
        login: pr.user?.login ?? item.user?.login ?? "",
        name: pr.user?.name ?? null,
        avatarUrl: pr.user?.avatar_url ?? item.user?.avatar_url ?? "",
      },
      assignees: (pr.assignees ?? item.assignees ?? []).map((a: any) => ({ login: a.login, name: a.name ?? null })),
      reviewers: (pr.requested_reviewers ?? []).map((r: any) => ({ login: r.login, name: r.name ?? null })),
      checkStatus,
      reviewDecision,
      approvalsLeft: reviewDecision === "APPROVED" ? 0 : 1,
      upvotes: pr.reactions?.["+1"] ?? 0,
      commentCount: pr.comments ?? item.comments ?? 0,
      createdAt: pr.created_at ?? item.created_at,
      updatedAt: pr.updated_at ?? item.updated_at,
      mergedAt: pr.merged_at ?? null,
    };
  }

  private normalizeIssue(item: any): GitHubIssue {
    const repoFull = (item.repository_url ?? "").split("/repos/")[1] ?? "";
    return {
      id: item.id,
      number: item.number,
      repoFullName: repoFull,
      title: item.title ?? "",
      body: String(item.body ?? "").slice(0, 4000),
      state: item.state === "closed" ? "closed" : "open",
      url: item.html_url,
      labels: (item.labels ?? []).map((l: any) => (typeof l === "string" ? l : l.name)),
      assignees: (item.assignees ?? []).map((a: any) => ({ login: a.login, name: a.name ?? null })),
      author: {
        login: item.user?.login ?? "",
        name: item.user?.name ?? null,
        avatarUrl: item.user?.avatar_url ?? "",
      },
      commentCount: item.comments ?? 0,
      createdAt: item.created_at,
      updatedAt: item.updated_at,
    };
  }

  // ─── Actions ────────────────────────────────────────────────────────────

  async approvePR(repoFullName: string, number: number, body?: string): Promise<void> {
    await this.send(`/repos/${repoFullName}/pulls/${number}/reviews`, "POST", {
      event: "APPROVE",
      ...(body ? { body } : {}),
    });
  }

  async commentPR(repoFullName: string, number: number, body: string): Promise<void> {
    await this.send(`/repos/${repoFullName}/issues/${number}/comments`, "POST", { body });
  }

  async mergePR(
    repoFullName: string,
    number: number,
    opts?: { method?: "merge" | "squash" | "rebase"; commitTitle?: string }
  ): Promise<any> {
    return this.send(`/repos/${repoFullName}/pulls/${number}/merge`, "PUT", {
      merge_method: opts?.method ?? "squash",
      ...(opts?.commitTitle ? { commit_title: opts.commitTitle } : {}),
    });
  }

  async requestReviewers(repoFullName: string, number: number, logins: string[]): Promise<void> {
    await this.send(`/repos/${repoFullName}/pulls/${number}/requested_reviewers`, "POST", {
      reviewers: logins,
    });
  }
}
