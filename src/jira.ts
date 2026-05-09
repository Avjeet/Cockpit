import type { JiraConfig } from "./config.ts";

export type JiraProject = {
  key: string;
  name: string;
  avatar: string;
};

export type JiraTransition = {
  id: string;
  name: string;
  toStatus: string;
  toCategory: string;
};

export type JiraComment = {
  id: string;
  author: string;
  body: string;
  created: string;
  updated: string;
};

export type JiraAttachment = {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  thumbnailUrl: string | null;
  contentUrl: string;
};

export type JiraActivityEvent = {
  id: string;
  type: "comment" | "status" | "assignee" | "field";
  author: string;
  at: string;
  summary: string;
};

export type JiraIssue = {
  key: string;
  summary: string;
  description: string;
  status: { name: string; category: string; color: string };
  priority: string | null;
  assignee: { displayName: string; avatar: string } | null;
  reporter: { displayName: string } | null;
  issueType: string;
  parent: string | null;
  updated: string;
  url: string;
  comments: JiraComment[];
  lastComment: JiraComment | null;
  attachments: JiraAttachment[];
};

const FIELDS =
  "summary,description,status,priority,updated,assignee,reporter,issuetype,parent,comment,attachment";

export class JiraClient {
  private cfg: NonNullable<JiraConfig>;

  constructor(cfg: NonNullable<JiraConfig>) {
    this.cfg = cfg;
  }

  private auth(): string {
    return "Basic " + Buffer.from(`${this.cfg.email}:${this.cfg.token}`).toString("base64");
  }

  private async get(path: string): Promise<any> {
    const res = await fetch(`${this.cfg.url}${path}`, {
      headers: {
        Authorization: this.auth(),
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Jira ${res.status} ${res.statusText}: ${body.slice(0, 200)}`);
    }
    return res.json();
  }

  private async post(path: string, body: unknown): Promise<any> {
    const res = await fetch(`${this.cfg.url}${path}`, {
      method: "POST",
      headers: {
        Authorization: this.auth(),
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Jira ${res.status} ${res.statusText}: ${text.slice(0, 200)}`);
    }
    return res.json();
  }

  async fetchMine(): Promise<JiraIssue[]> {
    const jql = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";
    return this.search(jql, 100);
  }

  /** Fetch a single issue by key. Returns null if Jira responds 404. */
  async fetchByKey(key: string): Promise<JiraIssue | null> {
    try {
      const data = await this.get(
        `/rest/api/3/issue/${encodeURIComponent(key)}?fields=${FIELDS}`
      );
      return this.normalize(data);
    } catch (err: any) {
      if (String(err?.message ?? "").startsWith("Jira 404")) return null;
      throw err;
    }
  }

  async fetchRecent(days = 14): Promise<JiraIssue[]> {
    const jql = `assignee = currentUser() AND updated >= -${days}d ORDER BY updated DESC`;
    return this.search(jql, 100);
  }

  async fetchMentions(days = 7): Promise<JiraIssue[]> {
    const jql = `(watcher = currentUser() OR text ~ currentUser()) AND updated >= -${days}d ORDER BY updated DESC`;
    return this.search(jql, 50);
  }

  async fetchComments(key: string): Promise<any[]> {
    const data = await this.get(
      `/rest/api/3/issue/${encodeURIComponent(key)}/comment?orderBy=-created`
    );
    return data.comments ?? [];
  }

  /** Smoke-test: fetches /rest/api/3/myself. Throws on auth/connect failure. */
  async fetchSelf(): Promise<{ accountId: string; displayName: string; emailAddress?: string }> {
    const data = await this.get("/rest/api/3/myself");
    return {
      accountId: data.accountId ?? "",
      displayName: data.displayName ?? "",
      emailAddress: data.emailAddress,
    };
  }

  async fetchProjects(): Promise<JiraProject[]> {
    const out: JiraProject[] = [];
    let startAt = 0;
    for (let i = 0; i < 5; i++) {
      const data = await this.get(`/rest/api/3/project/search?maxResults=100&startAt=${startAt}`);
      for (const p of data.values ?? []) {
        out.push({
          key: p.key,
          name: p.name,
          avatar: p.avatarUrls?.["24x24"] ?? "",
        });
      }
      if (data.isLast || !data.values?.length) break;
      startAt += data.values.length;
    }
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }

  async fetchAllStatuses(projectKey: string): Promise<{ name: string; category: string }[]> {
    const data = await this.get(`/rest/api/3/project/${encodeURIComponent(projectKey)}/statuses`);
    const seen = new Set<string>();
    const out: { name: string; category: string }[] = [];
    for (const issueType of data ?? []) {
      for (const st of issueType.statuses ?? []) {
        if (seen.has(st.name)) continue;
        seen.add(st.name);
        out.push({ name: st.name, category: st.statusCategory?.key ?? "undefined" });
      }
    }
    return out;
  }

  async fetchTransitions(key: string): Promise<JiraTransition[]> {
    const data = await this.get(`/rest/api/3/issue/${encodeURIComponent(key)}/transitions`);
    return (data.transitions ?? []).map((t: any) => ({
      id: t.id,
      name: t.name,
      toStatus: t.to?.name ?? "",
      toCategory: t.to?.statusCategory?.key ?? "",
    }));
  }

  async transitionIssue(key: string, transitionId: string): Promise<void> {
    const res = await fetch(`${this.cfg.url}/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, {
      method: "POST",
      headers: {
        Authorization: this.auth(),
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ transition: { id: transitionId } }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      let msg = body;
      try {
        const parsed = JSON.parse(body);
        msg = parsed.errorMessages?.[0] ?? parsed.errors?.[Object.keys(parsed.errors ?? {})[0]] ?? body;
      } catch {}
      throw new Error(`Jira ${res.status}: ${msg.slice(0, 200)}`);
    }
  }

  async searchProjectAssignedToMe(projectKey: string): Promise<JiraIssue[]> {
    const jql = `project = "${projectKey}" AND assignee = currentUser() ORDER BY updated DESC`;
    return this.search(jql, 100);
  }

  private async search(jql: string, maxResults: number): Promise<JiraIssue[]> {
    const data = await this.post(`/rest/api/3/search/jql`, {
      jql,
      fields: FIELDS.split(","),
      maxResults,
    });
    return (data.issues ?? []).map((i: any) => this.normalize(i));
  }

  private normalize(raw: any): JiraIssue {
    const f = raw.fields ?? {};
    const rawComments: any[] = f.comment?.comments ?? [];
    const comments: JiraComment[] = rawComments.map((c) => ({
      id: String(c.id ?? ""),
      author: c.author?.displayName ?? "?",
      body: extractAdfText(c.body),
      created: c.created ?? "",
      updated: c.updated ?? "",
    }));
    const last = comments[comments.length - 1] ?? null;
    const rawAttachments: any[] = f.attachment ?? [];
    const attachments: JiraAttachment[] = rawAttachments.map((a) => ({
      id: String(a.id ?? ""),
      filename: a.filename ?? "",
      mimeType: a.mimeType ?? "",
      size: Number(a.size ?? 0),
      thumbnailUrl: a.thumbnail ?? null,
      contentUrl: a.content ?? "",
    }));
    return {
      key: raw.key,
      summary: f.summary ?? "",
      description: extractAdfText(f.description),
      status: {
        name: f.status?.name ?? "Unknown",
        category: f.status?.statusCategory?.key ?? "undefined",
        color: f.status?.statusCategory?.colorName ?? "medium-gray",
      },
      priority: f.priority?.name ?? null,
      assignee: f.assignee
        ? { displayName: f.assignee.displayName, avatar: f.assignee.avatarUrls?.["24x24"] ?? "" }
        : null,
      reporter: f.reporter ? { displayName: f.reporter.displayName } : null,
      issueType: f.issuetype?.name ?? "",
      parent: f.parent?.key ?? null,
      updated: f.updated ?? "",
      url: `${this.cfg.url}/browse/${raw.key}`,
      comments,
      lastComment: last,
      attachments,
    };
  }

  /** Combined activity timeline (changelog + comments) for an issue. Newest first. */
  async fetchActivity(key: string): Promise<JiraActivityEvent[]> {
    const [changelog, commentsData] = await Promise.all([
      this.get(`/rest/api/3/issue/${encodeURIComponent(key)}/changelog?maxResults=100`).catch(
        () => ({ values: [] })
      ),
      this.get(`/rest/api/3/issue/${encodeURIComponent(key)}/comment?orderBy=-created&maxResults=50`).catch(
        () => ({ comments: [] })
      ),
    ]);
    const events: JiraActivityEvent[] = [];
    const histories: any[] = changelog.values ?? changelog.histories ?? [];
    for (const h of histories) {
      for (const item of h.items ?? []) {
        const field = String(item.field ?? "");
        const fieldType =
          field === "status" ? "status" : field === "assignee" ? "assignee" : "field";
        const from = (item.fromString ?? "").trim() || "—";
        const to = (item.toString ?? "").trim() || "—";
        let summary: string;
        if (fieldType === "status") summary = `${from} → ${to}`;
        else if (fieldType === "assignee") summary = `${from} → ${to}`;
        else summary = `${prettyField(field)}: ${from} → ${to}`;
        events.push({
          id: `c-${h.id}-${field}`,
          type: fieldType,
          author: h.author?.displayName ?? "?",
          at: h.created,
          summary,
        });
      }
    }
    for (const c of commentsData.comments ?? []) {
      events.push({
        id: `cm-${c.id}`,
        type: "comment",
        author: c.author?.displayName ?? "?",
        at: c.created ?? c.updated ?? "",
        summary: extractAdfText(c.body).slice(0, 400),
      });
    }
    events.sort((a, b) => (a.at < b.at ? 1 : -1));
    return events;
  }

  /** Fetch raw attachment bytes via the authenticated Jira REST API. */
  async fetchAttachmentBytes(url: string): Promise<{ buffer: Buffer; contentType: string }> {
    if (!url.startsWith(this.cfg.url)) {
      throw new Error("Refusing to proxy non-Jira URL");
    }
    const res = await fetch(url, {
      headers: { Authorization: this.auth() },
      redirect: "follow",
    });
    if (!res.ok) {
      throw new Error(`Jira ${res.status} ${res.statusText}`);
    }
    const ab = await res.arrayBuffer();
    return {
      buffer: Buffer.from(ab),
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
    };
  }

  async addComment(key: string, body: string): Promise<void> {
    const adf = {
      type: "doc",
      version: 1,
      content: [{ type: "paragraph", content: [{ type: "text", text: body }] }],
    };
    const res = await fetch(`${this.cfg.url}/rest/api/3/issue/${encodeURIComponent(key)}/comment`, {
      method: "POST",
      headers: {
        Authorization: this.auth(),
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ body: adf }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Jira ${res.status}: ${text.slice(0, 240)}`);
    }
  }

  async addWorklog(key: string, seconds: number, comment?: string): Promise<void> {
    const body: any = { timeSpentSeconds: Math.max(60, Math.round(seconds)) };
    if (comment?.trim()) {
      body.comment = {
        type: "doc",
        version: 1,
        content: [{ type: "paragraph", content: [{ type: "text", text: comment.trim() }] }],
      };
    }
    const res = await fetch(`${this.cfg.url}/rest/api/3/issue/${encodeURIComponent(key)}/worklog`, {
      method: "POST",
      headers: {
        Authorization: this.auth(),
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Jira ${res.status}: ${text.slice(0, 240)}`);
    }
  }
}

function prettyField(s: string): string {
  // "customfield_10001" → "Custom field"; otherwise capitalize
  if (s.startsWith("customfield_")) return "Custom field";
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/([A-Z])/g, " $1");
}

function extractAdfText(node: any): string {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(extractAdfText).join(" ");
  if (node.text) return node.text;
  if (node.content) return extractAdfText(node.content);
  return "";
}
