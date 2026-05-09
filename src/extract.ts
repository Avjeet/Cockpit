const TICKET_RE = /\b([A-Z][A-Z0-9]+-\d+)\b/g;
const MR_URL_RE = /https?:\/\/gitlab\.com\/([\w./-]+?)\/-\/merge_requests\/(\d+)/g;

export type MrRef = { url: string; project: string; iid: number };

export function extractTickets(text: string): string[] {
  const out = new Set<string>();
  let m: RegExpExecArray | null;
  TICKET_RE.lastIndex = 0;
  while ((m = TICKET_RE.exec(text)) !== null) out.add(m[1]);
  return [...out];
}

export function extractMrRefs(text: string): MrRef[] {
  const out = new Map<string, MrRef>();
  let m: RegExpExecArray | null;
  MR_URL_RE.lastIndex = 0;
  while ((m = MR_URL_RE.exec(text)) !== null) {
    const url = m[0];
    out.set(url, { url, project: m[1], iid: Number(m[2]) });
  }
  return [...out.values()];
}

export function flattenContent(content: any): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        if (typeof b === "string") return b;
        if (b?.type === "text" && typeof b.text === "string") return b.text;
        return "";
      })
      .join(" ");
  }
  return "";
}
