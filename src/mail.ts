// Lightweight IMAP fetcher using imapflow. Connects on-demand, fetches the
// last N messages from INBOX (and Gmail's [Gmail]/Important if available),
// reports unread status. Designed for "show me what's important" — not a full
// mail client.

import { ImapFlow } from "imapflow";
import type { MailConfig } from "./config.ts";
import type { MailHeader } from "./tree.ts";

const FETCH_LIMIT = 30;

export class MailClient {
  private cfg: NonNullable<MailConfig>;

  constructor(cfg: NonNullable<MailConfig>) {
    this.cfg = cfg;
  }

  /** Smoke-test: connect, login, list capabilities, disconnect. */
  async test(): Promise<{ user: string }> {
    const client = new ImapFlow({
      host: this.cfg.host,
      port: this.cfg.port,
      secure: this.cfg.secure,
      auth: { user: this.cfg.user, pass: this.cfg.pass },
      logger: false,
    } as any);
    try {
      await client.connect();
    } finally {
      await client.logout().catch(() => {});
    }
    return { user: this.cfg.user };
  }

  async fetchRecent(): Promise<MailHeader[]> {
    const client = new ImapFlow({
      host: this.cfg.host,
      port: this.cfg.port,
      secure: this.cfg.secure,
      auth: { user: this.cfg.user, pass: this.cfg.pass },
      logger: false,
    } as any);
    const out: MailHeader[] = [];
    try {
      await client.connect();
      // INBOX always; on Gmail, [Gmail]/Important is usually a richer signal.
      const folders = ["INBOX"];
      try {
        const list = await client.list();
        const important = list.find((f: any) => /important/i.test(f.path));
        if (important) folders.unshift(important.path);
      } catch { /* ignore */ }

      for (const folder of folders) {
        let lock;
        try {
          lock = await client.getMailboxLock(folder);
          const mailbox: any = client.mailbox;
          const total = mailbox?.exists ?? 0;
          if (total === 0) continue;
          const start = Math.max(1, total - FETCH_LIMIT + 1);
          for await (const msg of client.fetch(`${start}:${total}`, {
            uid: true,
            envelope: true,
            flags: true,
            internalDate: true,
            bodyStructure: false,
          } as any)) {
            const env: any = msg.envelope ?? {};
            const from = env.from?.[0];
            const fromAddress = from?.address ?? "";
            const fromName = from?.name?.trim() || fromAddress;
            const flags: any = msg.flags;
            const flagsArr = flags instanceof Set ? [...flags] : Array.isArray(flags) ? flags : [];
            const seen = flagsArr.includes("\\Seen");
            out.push({
              uid: msg.uid as number,
              account: this.cfg.user,
              folder,
              subject: env.subject ?? "(no subject)",
              from: fromName,
              fromAddress,
              date: env.date ? new Date(env.date).toISOString() : new Date().toISOString(),
              unread: !seen,
              preview: "",
              url: gmailUrlFor(env.messageId, this.cfg.user, this.cfg.host),
            });
          }
        } finally {
          if (lock) lock.release();
        }
      }
    } finally {
      await client.logout().catch(() => {});
    }
    // De-dupe by messageId-ish — fall back to (subject + date) signature
    const seen = new Set<string>();
    const deduped: MailHeader[] = [];
    for (const m of out) {
      const sig = `${m.uid}:${m.subject}:${m.date}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      deduped.push(m);
    }
    return deduped.sort((a, b) => (a.date < b.date ? 1 : -1));
  }
}

function gmailUrlFor(messageId: string | undefined, user: string, host: string): string | null {
  if (!messageId) return null;
  if (!/gmail\.com|google/i.test(host)) return null;
  // Gmail's web search by Message-Id
  const cleaned = messageId.replace(/^<|>$/g, "");
  return `https://mail.google.com/mail/u/${encodeURIComponent(user)}/#search/rfc822msgid:${encodeURIComponent(cleaned)}`;
}
