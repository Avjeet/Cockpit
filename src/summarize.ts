import Anthropic from "@anthropic-ai/sdk";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AnthropicConfig } from "./config.ts";
import type { SessionMeta } from "./sessions.ts";

const CACHE_DIR = join(homedir(), ".cockpit", "cache", "summaries");

const SYSTEM_PROMPT =
  "You are a terse note-taker. Given the opening of a developer's chat session with an AI coding assistant, output ONE sentence (max 18 words) describing the user's task. No quotes, no preface, no period at the end. Mention specific ticket IDs or MR numbers if present.";

export class Summarizer {
  private client: Anthropic | null;
  private queue: SessionMeta[] = [];
  private inFlight = 0;
  private readonly maxConcurrent = 3;
  private readonly minIntervalMs = 1000;
  private lastStartAt = 0;
  private onReady: (sessionId: string, summary: string) => void = () => {};

  constructor(cfg: AnthropicConfig) {
    this.client = cfg ? new Anthropic({ apiKey: cfg.apiKey }) : null;
  }

  setListener(fn: (sessionId: string, summary: string) => void): void {
    this.onReady = fn;
  }

  enabled(): boolean {
    return this.client !== null;
  }

  async getCached(sessionId: string, promptHash: string): Promise<string | null> {
    try {
      const path = join(CACHE_DIR, `${sessionId}.json`);
      const raw = await readFile(path, "utf8");
      const data = JSON.parse(raw) as { promptHash: string; summary: string };
      if (data.promptHash === promptHash) return data.summary;
    } catch {
      /* miss */
    }
    return null;
  }

  enqueue(meta: SessionMeta): void {
    if (!this.client) return;
    if (this.queue.find((m) => m.sessionId === meta.sessionId)) return;
    this.queue.push(meta);
    this.tick();
  }

  private tick(): void {
    while (this.inFlight < this.maxConcurrent && this.queue.length > 0) {
      const now = Date.now();
      const elapsed = now - this.lastStartAt;
      if (elapsed < this.minIntervalMs) {
        setTimeout(() => this.tick(), this.minIntervalMs - elapsed);
        return;
      }
      const meta = this.queue.shift()!;
      this.lastStartAt = now;
      this.inFlight += 1;
      this.run(meta).finally(() => {
        this.inFlight -= 1;
        this.tick();
      });
    }
  }

  private async run(meta: SessionMeta): Promise<void> {
    if (!this.client) return;
    const cached = await this.getCached(meta.sessionId, meta.promptHash);
    if (cached) {
      this.onReady(meta.sessionId, cached);
      return;
    }
    try {
      const userText = meta.firstPrompt.slice(0, 2000);
      const res = await this.client.messages.create({
        model: "claude-haiku-4-5",
        max_tokens: 80,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userText || "(empty session)" }],
      });
      const summary = res.content
        .filter((b: any) => b.type === "text")
        .map((b: any) => b.text)
        .join(" ")
        .trim()
        .replace(/\.$/, "");
      if (summary) {
        await this.writeCache(meta.sessionId, meta.promptHash, summary);
        this.onReady(meta.sessionId, summary);
      }
    } catch (err: any) {
      console.error(`[summarize] ${meta.sessionId}: ${err.message ?? err}`);
    }
  }

  private async writeCache(sessionId: string, promptHash: string, summary: string): Promise<void> {
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(
      join(CACHE_DIR, `${sessionId}.json`),
      JSON.stringify({ promptHash, summary, generatedAt: new Date().toISOString() })
    );
  }
}
