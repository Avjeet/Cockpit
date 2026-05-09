import type { WebSocket } from "ws";

export type Event =
  | { kind: "jira:update"; added: any[]; changed: any[]; removed: string[] }
  | { kind: "jira:full"; mine: any[]; recent: any[] }
  | { kind: "gitlab:update"; added: any[]; changed: any[]; removed: number[] }
  | { kind: "gitlab:full"; assigned: any[]; mine: any[]; merged: any[] }
  | { kind: "session:update"; session: any }
  | { kind: "summary:ready"; sessionId: string; summary: string }
  | { kind: "tree:full"; snapshot: any }
  | { kind: "slack:full"; channels: any[] }
  | { kind: "suggestion"; suggestion: any }
  | { kind: "notification:new"; notification: any }
  | { kind: "notification:read"; id: string }
  | { kind: "notification:read-all" }
  | { kind: "error"; source: string; message: string }
  | { kind: "hello"; serverStartedAt: string };

export class WsBus {
  private clients = new Set<WebSocket>();
  onAny: ((event: Event) => void) | null = null;

  add(ws: WebSocket): void {
    this.clients.add(ws);
    ws.on("close", () => this.clients.delete(ws));
    ws.on("error", () => this.clients.delete(ws));
  }

  broadcast(event: Event): void {
    if (this.onAny) {
      try { this.onAny(event); } catch (err) { console.error("[ws-bus] onAny", err); }
    }
    const payload = JSON.stringify(event);
    for (const ws of this.clients) {
      if (ws.readyState === ws.OPEN) ws.send(payload);
    }
  }

  size(): number {
    return this.clients.size;
  }
}
