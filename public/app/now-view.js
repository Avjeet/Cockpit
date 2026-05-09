// "Now" view — single-screen "what should I work on right now?"
//
// Composes:
//   - Greeting + compact stats
//   - "Up next" cards (waiting sessions, your-review MRs, top suggestion)
//   - Stale / needs-attention rows (from /api/stale)
//   - Quick action row (standup, refresh)
//
// Pure derivation from the existing tree snapshot + server-side stale endpoint.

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

function flattenLeaves(roots) {
  const out = [];
  function walk(n) {
    if (n.leaf) out.push(n);
    for (const c of n.children ?? []) walk(c);
  }
  for (const r of roots) walk(r);
  return out;
}

export function NowView({ state, dispatch, navigate, onStartTimer, currentUser, onOpenSettings }) {
  // Detect a brand-new install: none of the major sources connected.
  const status = state.status;
  const anyConnected =
    status?.jira?.configured ||
    status?.gitlab?.configured ||
    status?.github?.configured ||
    status?.slack?.configured ||
    status?.mail?.configured;
  const showWelcome = status && !anyConnected;

  const [stale, setStale] = useState(null);
  const [stalePending, setStalePending] = useState(false);
  const [recentActivity, setRecentActivity] = useState(null);
  const [activityFilter, setActivityFilter] = useState("all");

  useEffect(() => {
    setStalePending(true);
    fetch("/api/stale")
      .then((r) => r.json())
      .then((data) => setStale(Array.isArray(data?.items) ? data : { items: [] }))
      .catch(() => setStale({ items: [] }))
      .finally(() => setStalePending(false));
  }, [state.snapshot]);

  useEffect(() => {
    fetch("/api/activity")
      .then((r) => r.json())
      .then((data) => setRecentActivity(Array.isArray(data?.items) ? data.items : []))
      .catch(() => setRecentActivity([]));
  }, [state.notifications.length, state.snapshot]);

  const filteredActivity = useMemo(() => {
    if (!recentActivity) return null;
    if (activityFilter === "all") return recentActivity.slice(0, 30);
    if (activityFilter === "unread") return recentActivity.filter((i) => i.unread).slice(0, 30);
    return recentActivity.filter((i) => i.source === activityFilter).slice(0, 30);
  }, [recentActivity, activityFilter]);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 5) return "still up?";
    if (h < 12) return "good morning";
    if (h < 17) return "good afternoon";
    if (h < 22) return "good evening";
    return "still up?";
  }, []);

  const leaves = useMemo(
    () => (state.snapshot ? flattenLeaves(state.snapshot.roots) : []),
    [state.snapshot]
  );

  const upNext = useMemo(() => {
    const cards = [];
    // 1. Waiting sessions (highest urgency — likely just need a tool permission)
    for (const node of leaves) {
      const s = node.leaf?.kind === "session" ? node.leaf.session : null;
      if (s && (s.state === "waiting_tool" || s.state === "waiting_prompt")) {
        cards.push({
          kind: "session",
          icon: "claude",
          title: `${s.project} · ${s.branch ?? "(no branch)"}`,
          sub:
            s.state === "waiting_tool"
              ? "Waiting for tool permission"
              : "Done — your turn",
          when: s.lastAt,
          nodeId: node.id,
        });
      }
    }
    // 2. MRs awaiting MY review
    for (const node of leaves) {
      const mr = node.leaf?.kind === "gitlab" ? node.leaf.mr : null;
      if (!mr || mr.state !== "opened") continue;
      const reviewerMatch =
        currentUser &&
        (mr.reviewers ?? []).some(
          (r) => r.username === currentUser.username || r.name === currentUser.name
        );
      const isAuthor =
        currentUser && mr.author?.username === currentUser.username;
      if (reviewerMatch && !isAuthor) {
        cards.push({
          kind: "mr",
          icon: "gitlab",
          title: `!${mr.iid} · ${mr.title}`,
          sub: `${mr.projectPath} · ${mr.author?.name ?? "?"}`,
          when: mr.updatedAt,
          nodeId: node.id,
          actions: [
            { label: "Approve", primary: true, action: { kind: "mr-approve", projectId: mr.projectId, iid: mr.iid } },
            { label: "Open", action: { kind: "open-url", url: mr.webUrl } },
          ],
        });
      }
    }
    // 3. Top server-side suggestion
    if (state.suggestions?.[0]) {
      const s = state.suggestions[0];
      // Try to find a navigable target: jira key from action, or url
      const tx = (s.actions ?? []).find((a) => a.kind === "jira:transition" || a.kind === "open-jira" || a.kind === "open-mr" || a.kind === "gitlab:merge");
      let suggNodeId = null;
      let suggUrl = null;
      if (tx?.key) {
        // Find a Jira leaf for this key
        for (const n of leaves) {
          if (n.leaf?.kind === "jira" && n.leaf.issue.key === tx.key) {
            suggNodeId = n.id;
            break;
          }
        }
      } else if (tx?.iid && tx?.projectId) {
        for (const n of leaves) {
          if (n.leaf?.kind === "gitlab" && n.leaf.mr.iid === tx.iid && n.leaf.mr.projectId === tx.projectId) {
            suggNodeId = n.id;
            break;
          }
        }
      }
      if (!suggNodeId) suggUrl = tx?.url ?? null;
      cards.push({
        kind: "stale",
        icon: "zap",
        title: s.message,
        sub: s.detail ?? "",
        when: s.createdAt,
        suggestion: s,
        nodeId: suggNodeId,
        url: suggUrl,
      });
    }
    return cards.slice(0, 5);
  }, [leaves, state.suggestions, currentUser]);

  const staleItems = stale?.items ?? [];

  const stats = useMemo(() => {
    const out = { reviews: 0, openMine: 0, ticketsAssigned: 0, waitingClaude: 0, mentions: 0 };
    for (const node of leaves) {
      const leaf = node.leaf;
      if (!leaf) continue;
      if (leaf.kind === "gitlab") {
        const mr = leaf.mr;
        if (mr.state === "opened" && currentUser) {
          if (
            (mr.reviewers ?? []).some(
              (r) => r.username === currentUser.username || r.name === currentUser.name
            ) &&
            mr.author?.username !== currentUser.username
          )
            out.reviews++;
          if (mr.author?.username === currentUser.username) out.openMine++;
        }
      } else if (leaf.kind === "jira") {
        if (leaf.issue.assignee && leaf.issue.status.category !== "done") out.ticketsAssigned++;
      } else if (leaf.kind === "session") {
        if (leaf.session.state === "waiting_tool" || leaf.session.state === "waiting_prompt")
          out.waitingClaude++;
      } else if (leaf.kind === "slack") {
        out.mentions += leaf.channel.unreadMentions ?? 0;
      }
    }
    return out;
  }, [leaves, currentUser]);

  const goTo = (nodeId) => navigate("board", buildPathToNodeId(state.snapshot?.roots ?? [], nodeId));
  const goRoot = (targetId) => {
    // Navigate into the Board view at the given node. If the exact target
    // doesn't exist in the current tree (e.g. "gitlab/review" with zero MRs),
    // fall back to the source root so the user still lands somewhere useful.
    if (!state.snapshot) return;
    const path = buildPathToNodeId(state.snapshot.roots, targetId);
    if (path.length) {
      navigate("board", path);
      return;
    }
    const source = targetId.split("/")[0];
    const sourcePath = buildPathToNodeId(state.snapshot.roots, source);
    navigate("board", sourcePath.length ? sourcePath : [source]);
  };

  const handleAction = async (a) => {
    if (a.kind === "mr-approve") {
      try {
        await fetch("/api/gitlab/approve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: a.projectId, iid: a.iid }),
        });
        dispatch({ type: "toast:add", payload: { kind: "success", text: "Approved ✓" } });
      } catch (err) {
        dispatch({ type: "toast:add", payload: { kind: "err", text: `Approve failed: ${err.message}` } });
      }
    } else if (a.kind === "open-url") {
      window.open(a.url, "_blank");
    }
  };

  const dateText = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  return html`
    <div class="now-view">
      <div class="now-inner">
        <div class="now-greeting">
          <div class="now-greeting-text">
            <h1>${greeting}</h1>
            <div class="now-greeting-date">${dateText}</div>
          </div>
        </div>

        ${showWelcome
          ? html`
              <div class="welcome-card">
                <div class="welcome-head">
                  <div class="welcome-icon" aria-hidden="true">👋</div>
                  <div>
                    <h2>Welcome to cockpit</h2>
                    <div class="welcome-sub">
                      Connect Jira, GitLab and Slack to see your tickets, MRs and DMs in one place.
                    </div>
                  </div>
                </div>
                <div class="welcome-checklist">
                  <${SourceCheck} ok=${status?.jira?.configured} label="Jira" hint="Tickets, status changes, comments" />
                  <${SourceCheck} ok=${status?.gitlab?.configured} label="GitLab" hint="Merge requests, pipelines, reviews" />
                  <${SourceCheck} ok=${status?.github?.configured} label="GitHub" hint="PRs, issues, review requests" />
                  <${SourceCheck} ok=${status?.slack?.configured} label="Slack" hint="DMs, mentions, channel messages" />
                  <${SourceCheck} ok=${status?.mail?.configured} label="Mail" hint="Unread Gmail / IMAP messages" />
                </div>
                <div class="welcome-actions">
                  <button class="primary" onclick=${onOpenSettings}>Open Settings to connect →</button>
                </div>
              </div>
            `
          : null}

        <div class="now-stats">
          ${[
            { label: "MRs to review", value: stats.reviews, kind: stats.reviews ? "accent" : "muted", to: "gitlab/review" },
            { label: "Tickets assigned", value: stats.ticketsAssigned, kind: stats.ticketsAssigned ? "warn" : "muted", to: "jira" },
            { label: "Sessions waiting", value: stats.waitingClaude, kind: stats.waitingClaude ? "warn" : "muted", to: "claude" },
            { label: "Slack mentions", value: stats.mentions, kind: stats.mentions ? "danger" : "muted", to: "slack" },
            { label: "MRs of mine", value: stats.openMine, kind: "muted", to: "gitlab/mine" },
          ].map(
            (c) => html`
              <div
                class=${"daily-card " + c.kind}
                role="button"
                tabindex="0"
                aria-label=${`${c.label}: ${c.value}. Click to open in Board view.`}
                onclick=${() => goRoot(c.to)}
                onkeydown=${(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    goRoot(c.to);
                  }
                }}
              >
                <div class="daily-card-value">${c.value}</div>
                <div class="daily-card-label">${c.label}</div>
              </div>
            `
          )}
        </div>

        <div class="now-section">
          <div class="now-section-head">
            <div class="now-section-title">
              Up next
              ${upNext.length > 0 ? html`<span class="count-pill">${upNext.length}</span>` : null}
            </div>
          </div>
          ${upNext.length === 0
            ? html`<div class="now-section-empty">Nothing urgent — inbox zero ✨</div>`
            : upNext.map(
                (c) => {
                  const handleOpen = () => {
                    if (c.nodeId) goTo(c.nodeId);
                    else if (c.url) window.open(c.url, "_blank");
                  };
                  return html`
                  <div
                    class=${"now-card kind-" + c.kind}
                    role="button"
                    tabindex="0"
                    onclick=${handleOpen}
                    onkeydown=${(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleOpen();
                      }
                    }}
                  >
                    <div class="now-card-glyph" aria-hidden="true">
                      ${c.icon === "claude" ? "▲" : c.icon === "gitlab" ? "◆" : "⚡"}
                    </div>
                    <div class="now-card-body">
                      <div class="now-card-title">${c.title}</div>
                      <div class="now-card-sub">
                        <span>${c.sub}</span>
                        ${c.when ? html`<span class="muted">· ${timeAgo(c.when)}</span>` : null}
                      </div>
                      ${c.actions
                        ? html`
                            <div class="now-card-actions">
                              ${c.actions.map(
                                (a) => html`
                                  <button
                                    class=${a.primary ? "primary" : ""}
                                    onclick=${(e) => { e.stopPropagation(); handleAction(a.action); }}
                                  >${a.label}</button>
                                `
                              )}
                            </div>
                          `
                        : null}
                    </div>
                  </div>
                `;
                }
              )}
        </div>

        <div class="now-section">
          <div class="now-section-head">
            <div class="now-section-title">
              Needs attention
              ${staleItems.length > 0 ? html`<span class="count-pill">${staleItems.length}</span>` : null}
            </div>
          </div>
          ${stalePending && !stale
            ? html`<div class="now-section-empty">Scanning…</div>`
            : staleItems.length === 0
              ? html`<div class="now-section-empty">Nothing's gone stale 🎉</div>`
              : staleItems.slice(0, 8).map(
                  (item) => {
                    const open = () => {
                      if (item.nodeId) goTo(item.nodeId);
                      else if (item.url) window.open(item.url, "_blank");
                    };
                    return html`
                    <div
                      class="now-card kind-stale"
                      role="button"
                      tabindex="0"
                      onclick=${open}
                      onkeydown=${(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          open();
                        }
                      }}
                    >
                      <div class="now-card-glyph" aria-hidden="true">⏱</div>
                      <div class="now-card-body">
                        <div class="now-card-title">
                          ${item.title}
                          <span class="stale-badge">${item.ageDays}d</span>
                        </div>
                        <div class="now-card-sub">${item.reason}</div>
                      </div>
                    </div>
                  `;
                  }
                )}
        </div>

        <div class="now-section">
          <div class="now-section-head">
            <div class="now-section-title">
              Recent activity
              ${filteredActivity && filteredActivity.length > 0
                ? html`<span class="count-pill">${filteredActivity.length}</span>`
                : null}
            </div>
            <button class="link-btn" onclick=${() => navigate("activity", [])}>
              See all →
            </button>
          </div>
          ${recentActivity && recentActivity.length > 0
            ? html`
                <div class="activity-filters" role="tablist" aria-label="Filter recent activity">
                  ${[
                    { id: "all", label: "All" },
                    { id: "jira", label: "Jira" },
                    { id: "gitlab", label: "GitLab" },
                    { id: "session", label: "Claude" },
                    { id: "unread", label: "Unread" },
                  ].map(
                    (f) => html`
                      <button
                        key=${f.id}
                        role="tab"
                        aria-selected=${activityFilter === f.id}
                        class=${"activity-filter " + (activityFilter === f.id ? "active" : "")}
                        onclick=${() => setActivityFilter(f.id)}
                      >${f.label}</button>
                    `
                  )}
                </div>
              `
            : null}
          ${recentActivity === null
            ? html`<div class="now-section-empty">Loading…</div>`
            : !filteredActivity || filteredActivity.length === 0
              ? html`<div class="now-section-empty">${
                  recentActivity.length === 0
                    ? "No recent activity yet."
                    : "Nothing matches this filter."
                }</div>`
              : html`
                  <div class="now-activity-list">
                    ${filteredActivity.map(
                      (it) => {
                        const open = () => {
                          if (it.nodeId && state.snapshot) {
                            const path = pathToNode(state.snapshot.roots, it.nodeId);
                            if (path.length) {
                              navigate("board", path);
                              return;
                            }
                          }
                          if (it.url) window.open(it.url, "_blank");
                        };
                        const canOpenCard = !!(it.nodeId && state.snapshot);
                        return html`
                          <div
                            class=${"now-activity-row kind-" + it.source + (it.unread ? " unread" : "")}
                            role="button"
                            tabindex="0"
                            title=${canOpenCard ? "Open card" : "Open externally"}
                            onclick=${open}
                            onkeydown=${(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } }}
                          >
                            <span class="now-activity-glyph" aria-hidden="true">
                              ${it.source === "jira" ? "J" : it.source === "gitlab" ? "G" : it.source === "session" ? "▲" : it.source === "github" ? "◐" : "•"}
                            </span>
                            <span class="now-activity-body">
                              <span class="now-activity-title">${it.title}</span>
                              ${it.detail ? html`<span class="now-activity-detail">${it.detail}</span>` : null}
                            </span>
                            <span class="now-activity-time">${timeAgo(it.at)}</span>
                          </div>
                        `;
                      }
                    )}
                  </div>
                `}
        </div>
      </div>
    </div>
  `;
}

function pathToNode(roots, targetId) {
  for (const r of roots) {
    const p = walkPath(r, [], targetId);
    if (p) return p;
  }
  return [];
}
function walkPath(n, acc, target) {
  const here = [...acc, n.id];
  if (n.id === target) return here;
  for (const c of n.children ?? []) {
    const p = walkPath(c, here, target);
    if (p) return p;
  }
  return null;
}

function SourceCheck({ ok, label, hint }) {
  return html`
    <div class=${"welcome-check " + (ok ? "ok" : "todo")}>
      <span class="welcome-check-mark" aria-hidden="true">${ok ? "✓" : "○"}</span>
      <div class="welcome-check-text">
        <div class="welcome-check-label">${label}</div>
        <div class="welcome-check-hint">${hint}</div>
      </div>
    </div>
  `;
}

function buildPathToNodeId(roots, targetId) {
  for (const r of roots) {
    const path = walk(r, [], targetId);
    if (path) return path;
  }
  return [];
}
function walk(node, acc, targetId) {
  const here = [...acc, node.id];
  if (node.id === targetId) return here;
  for (const c of node.children ?? []) {
    const p = walk(c, here, targetId);
    if (p) return p;
  }
  return null;
}
