// Jira ticket activity timeline — combines changelog (status/assignee/field
// transitions) with comments into a single chronological view.
// Lazy-loaded via /api/jira/activity?key=PROJ-123.

import { h } from "https://esm.sh/preact@10.22.0";
import { useEffect, useState } from "https://esm.sh/preact@10.22.0/hooks";
import htm from "https://esm.sh/htm@3.1.1";

const html = htm.bind(h);

function timeAgo(iso) {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 0) return "now";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

const TYPE_GLYPHS = {
  status: "↳",
  assignee: "👤",
  field: "✎",
  comment: "💬",
};

export function JiraActivityTimeline({ issueKey, onClose }) {
  const [events, setEvents] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState("all");

  useEffect(() => {
    setEvents(null);
    setError(null);
    fetch("/api/jira/activity?key=" + encodeURIComponent(issueKey))
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok || data?.error) throw new Error(data?.error ?? `${r.status}`);
        return data;
      })
      .then((data) => setEvents(Array.isArray(data) ? data : []))
      .catch((err) => setError(err.message ?? String(err)));
  }, [issueKey]);

  const filters = [
    { id: "all", label: "All" },
    { id: "status", label: "Status" },
    { id: "comment", label: "Comments" },
    { id: "assignee", label: "Assignee" },
    { id: "field", label: "Other" },
  ];

  const visible = events ? (filter === "all" ? events : events.filter((e) => e.type === filter)) : [];

  return html`
    <div class="leaf-section">
      <div class="leaf-section-title" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <span>Activity</span>
        ${events ? html`<span style="font-weight:400;text-transform:none;letter-spacing:0;color:var(--text-3);font-size:11px;">${events.length} event${events.length === 1 ? "" : "s"}</span>` : null}
        ${onClose ? html`<button class="link-btn inline" onclick=${onClose}>Hide</button>` : null}
      </div>
      ${events && events.length > 0
        ? html`
            <div class="activity-filters" style="margin-bottom:10px;">
              ${filters.map(
                (f) => html`
                  <button
                    key=${f.id}
                    class=${"activity-filter " + (filter === f.id ? "active" : "")}
                    onclick=${() => setFilter(f.id)}
                  >${f.label}</button>
                `
              )}
            </div>
          `
        : null}
      ${error
        ? html`<div class="error-box">${error}</div>`
        : events === null
          ? html`<div class="standup-loading">Loading activity…</div>`
          : visible.length === 0
            ? html`<div class="col-empty" style="padding:14px;">No events of this type.</div>`
            : html`
                <ol class="jira-activity">
                  ${visible.map(
                    (e) => html`
                      <li key=${e.id} class=${"ja-event ja-" + e.type}>
                        <div class="ja-glyph" aria-hidden="true">${TYPE_GLYPHS[e.type] ?? "•"}</div>
                        <div class="ja-body">
                          <div class="ja-head">
                            <strong>${e.author}</strong>
                            <span class="ja-type">${e.type === "comment" ? "commented" : e.type === "status" ? "changed status" : e.type === "assignee" ? "changed assignee" : "edited"}</span>
                            <span class="ja-time" data-tip=${new Date(e.at).toLocaleString()}>${timeAgo(e.at)}</span>
                          </div>
                          <div class="ja-summary">${e.summary}</div>
                        </div>
                      </li>
                    `
                  )}
                </ol>
              `}
    </div>
  `;
}
