// Activity feed view — chronological mix of all source events.
// Backed by /api/activity which serializes notification history (newest first)
// plus session activity (file mtime). Filterable by source.

import { h } from "https://esm.sh/preact@10.22.0";
import { useEffect, useMemo, useState } from "https://esm.sh/preact@10.22.0/hooks";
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

function dayBucket(iso) {
  const d = new Date(iso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yest = new Date(today);
  yest.setDate(yest.getDate() - 1);
  if (d >= today) return "Today";
  if (d >= yest) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

const FILTERS = [
  { id: "all", label: "All" },
  { id: "jira", label: "Jira" },
  { id: "gitlab", label: "GitLab" },
  { id: "session", label: "Claude" },
  { id: "unread", label: "Unread" },
];

export function ActivityView({ state, dispatch, navigate }) {
  const [filter, setFilter] = useState("all");
  const [items, setItems] = useState(null);

  useEffect(() => {
    fetch("/api/activity")
      .then((r) => r.json())
      .then((data) => setItems(Array.isArray(data?.items) ? data.items : []))
      .catch(() => setItems([]));
  }, [state.notifications.length]);

  const filtered = useMemo(() => {
    if (!items) return [];
    if (filter === "all") return items;
    if (filter === "unread") return items.filter((i) => i.unread);
    return items.filter((i) => i.source === filter);
  }, [items, filter]);

  const grouped = useMemo(() => {
    const out = new Map();
    for (const it of filtered) {
      const day = dayBucket(it.at);
      if (!out.has(day)) out.set(day, []);
      out.get(day).push(it);
    }
    return [...out.entries()];
  }, [filtered]);

  const onClick = (item) => {
    // If we know the node id and it's currently in the tree, navigate there.
    if (item.nodeId && state.snapshot) {
      const path = pathToNode(state.snapshot.roots, item.nodeId);
      if (path.length) {
        navigate("board", path);
        return;
      }
    }
    if (item.url) window.open(item.url, "_blank");
  };

  return html`
    <div class="activity-view">
      <div class="activity-inner">
        <h1 style="margin:0 0 4px;font-size:20px;font-weight:600;letter-spacing:-0.02em;">
          Activity
        </h1>
        <div style="font-size:12.5px;color:var(--text-3);margin-bottom:18px;">
          Everything that happened across your sources.
        </div>
        <div class="activity-filters" role="tablist" aria-label="Filter activity">
          ${FILTERS.map(
            (f) => html`
              <button
                key=${f.id}
                role="tab"
                aria-selected=${filter === f.id}
                class=${"activity-filter " + (filter === f.id ? "active" : "")}
                onclick=${() => setFilter(f.id)}
              >${f.label}</button>
            `
          )}
        </div>
        ${items === null
          ? html`<div class="activity-empty">Loading…</div>`
          : grouped.length === 0
            ? html`<div class="activity-empty">No activity to show in this filter.</div>`
            : grouped.map(
                ([day, list]) => html`
                  <div class="activity-day" key=${day}>
                    <div class="activity-day-head">${day}</div>
                    ${list.map(
                      (it) => html`
                        <div
                          class=${"activity-row kind-" + it.source + (it.unread ? " unread" : "")}
                          role="button"
                          tabindex="0"
                          onclick=${() => onClick(it)}
                          onkeydown=${(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onClick(it);
                            }
                          }}
                        >
                          <div class="activity-row-icon" aria-hidden="true">
                            ${it.source === "jira" ? "J" : it.source === "gitlab" ? "G" : it.source === "session" ? "▲" : "•"}
                          </div>
                          <div class="activity-row-body">
                            <div class="activity-row-title">${it.title}</div>
                            ${it.detail ? html`<div class="activity-row-detail">${it.detail}</div>` : null}
                          </div>
                          <div class="activity-row-time">${timeAgo(it.at)}</div>
                        </div>
                      `
                    )}
                  </div>
                `
              )}
      </div>
    </div>
  `;
}

function pathToNode(roots, targetId) {
  for (const r of roots) {
    const p = walk(r, [], targetId);
    if (p) return p;
  }
  return [];
}
function walk(n, acc, target) {
  const here = [...acc, n.id];
  if (n.id === target) return here;
  for (const c of n.children ?? []) {
    const p = walk(c, here, target);
    if (p) return p;
  }
  return null;
}
