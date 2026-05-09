// Slack client using a bot token (xoxb-...). Cookie/xoxc auth was removed
// because xoxc tokens rotate too aggressively to be useful for a poller.

export type SlackConfig = { mode: "bot"; token: string; teamId: string };

export type SlackChannel = {
  id: string;
  name: string;
  isIm: boolean;
  isMpim: boolean;
  isPrivate: boolean;
  unreadCount: number;
  unreadMentions: number;
  lastReadTs: string | null;
  latestTs: string | null;
  latestSnippet: string;
  user?: string;
};

export type SlackMessage = {
  ts: string;
  user: string;
  userName?: string;
  text: string;
  isOwn: boolean;
  threadTs?: string;
  replyCount?: number;
};

export class SlackClient {
  private cfg: SlackConfig;
  private base = "https://slack.com/api";

  constructor(cfg: SlackConfig) {
    this.cfg = cfg;
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.cfg.token}`,
      "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
    };
  }

  private async post(method: string, body: Record<string, string | undefined>): Promise<any> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(body)) if (v != null) params.set(k, String(v));
    const res = await fetch(`${this.base}/${method}`, {
      method: "POST",
      headers: this.headers(),
      body: params.toString(),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Slack ${method} ${res.status}: ${text.slice(0, 200)}`);
    }
    const data = await res.json();
    if (!data.ok) {
      throw new Error(`Slack ${method}: ${data.error ?? "unknown"}`);
    }
    return data;
  }

  async authTest(): Promise<{ user: string; userId: string; teamId: string; team: string }> {
    const data = await this.post("auth.test", {});
    return { user: data.user, userId: data.user_id, teamId: data.team_id, team: data.team };
  }

  /** List ALL channels + DMs the user has access to, with unread counts and a
   * latest-message snippet for each. Slack's users.conversations doesn't return
   * unread/snippet, so we fan out one conversations.info + one history call per
   * channel. ~15-50 channels at 60s poll = well within rate limits. */
  async fetchChannels(): Promise<SlackChannel[]> {
    const data = await this.post("users.conversations", {
      types: "public_channel,private_channel,mpim,im",
      exclude_archived: "true",
      limit: "200",
    });
    const channelIds: { id: string; meta: any }[] = (data.channels ?? []).map((c: any) => ({
      id: c.id,
      meta: c,
    }));

    const userCache = new Map<string, string>();
    const resolveUser = async (uid: string): Promise<string> => {
      if (userCache.has(uid)) return userCache.get(uid)!;
      try {
        const u = await this.post("users.info", { user: uid });
        const name = u.user?.real_name ?? u.user?.name ?? uid;
        userCache.set(uid, name);
        return name;
      } catch {
        userCache.set(uid, uid);
        return uid;
      }
    };

    const out: SlackChannel[] = [];
    const concurrency = 6;
    for (let i = 0; i < channelIds.length; i += concurrency) {
      const batch = channelIds.slice(i, i + concurrency);
      await Promise.all(
        batch.map(async ({ id, meta }) => {
          try {
            const [info, hist] = await Promise.all([
              this.post("conversations.info", { channel: id }),
              this.post("conversations.history", { channel: id, limit: "1" }),
            ]);
            const merged = { ...meta, ...(info.channel ?? {}) };
            const latestMsg = hist.messages?.[0];
            const ch: SlackChannel = {
              id: merged.id,
              name: merged.name ?? (merged.is_im ? "DM" : merged.is_mpim ? "Group DM" : "?"),
              isIm: !!merged.is_im,
              isMpim: !!merged.is_mpim,
              isPrivate: !!merged.is_private,
              unreadCount: merged.unread_count_display ?? merged.unread_count ?? 0,
              unreadMentions: merged.mention_count_display ?? merged.mention_count ?? 0,
              lastReadTs: merged.last_read ?? null,
              latestTs: latestMsg?.ts ?? null,
              latestSnippet: (latestMsg?.text ?? "").slice(0, 200),
              user: merged.user,
            };
            if (ch.isIm && merged.user) {
              ch.name = await resolveUser(merged.user);
            }
            out.push(ch);
          } catch {
            // skip channels that fail
          }
        })
      );
    }
    return out;
  }

  /** Backwards-compat alias: returns only channels with unreads. */
  async fetchUnreadChannels(): Promise<SlackChannel[]> {
    const all = await this.fetchChannels();
    return all.filter((c) => c.unreadCount > 0);
  }

  async fetchHistory(channelId: string, limit = 30): Promise<SlackMessage[]> {
    const data = await this.post("conversations.history", {
      channel: channelId,
      limit: String(limit),
    });
    const auth = await this.post("auth.test", {});
    const myId = auth.user_id;
    const messages: SlackMessage[] = (data.messages ?? []).map((m: any) => ({
      ts: m.ts,
      user: m.user ?? m.bot_id ?? "",
      text: String(m.text ?? "").slice(0, 4000),
      isOwn: (m.user ?? "") === myId,
      threadTs: m.thread_ts && m.thread_ts !== m.ts ? m.thread_ts : (m.reply_count > 0 ? m.ts : undefined),
      replyCount: m.reply_count ?? undefined,
    }));
    // Resolve unique user IDs to names
    const ids = new Set(messages.map((m) => m.user).filter(Boolean));
    const nameMap = new Map<string, string>();
    for (const id of ids) {
      try {
        const u = await this.post("users.info", { user: id });
        nameMap.set(id, u.user?.real_name ?? u.user?.name ?? id);
      } catch {
        nameMap.set(id, id);
      }
    }
    for (const m of messages) m.userName = nameMap.get(m.user) ?? m.user;
    return messages.reverse(); // oldest first
  }

  async postMessage(channelId: string, text: string, threadTs?: string): Promise<void> {
    const body: Record<string, string> = { channel: channelId, text };
    if (threadTs) body.thread_ts = threadTs;
    await this.post("chat.postMessage", body);
  }

  async fetchThread(channelId: string, threadTs: string): Promise<SlackMessage[]> {
    const data = await this.post("conversations.replies", {
      channel: channelId,
      ts: threadTs,
      limit: "100",
    });
    const auth = await this.post("auth.test", {});
    const myId = auth.user_id;
    const messages: SlackMessage[] = (data.messages ?? []).map((m: any) => ({
      ts: m.ts,
      user: m.user ?? m.bot_id ?? "",
      text: String(m.text ?? "").slice(0, 4000),
      isOwn: (m.user ?? "") === myId,
      threadTs: m.thread_ts ?? threadTs,
      replyCount: m.reply_count ?? undefined,
    }));
    const ids = new Set(messages.map((m) => m.user).filter(Boolean));
    const nameMap = new Map<string, string>();
    for (const id of ids) {
      try {
        const u = await this.post("users.info", { user: id });
        nameMap.set(id, u.user?.real_name ?? u.user?.name ?? id);
      } catch {
        nameMap.set(id, id);
      }
    }
    for (const m of messages) m.userName = nameMap.get(m.user) ?? m.user;
    return messages;
  }

  async markRead(channelId: string, ts: string): Promise<void> {
    try {
      await this.post("conversations.mark", { channel: channelId, ts });
    } catch {
      // some clients/scopes may not allow mark — non-fatal
    }
  }
}
