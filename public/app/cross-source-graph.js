// Cross-source graph — small SVG hub-and-spoke shown in leaf detail cards.
//
// Center node = the currently selected leaf (Jira ticket / GitLab MR / session).
// Surrounding nodes = directly related items found in the current tree:
//   - Jira ticket → linked MRs + Claude sessions that reference its key
//   - GitLab MR   → linked Jira ticket + sessions that reference the ticket key
//                   or the MR URL
//   - Session     → ticketRefs + mrRefs (from extract.ts)
//
// Click any node → navigate to it in Board view.

import { h } from "https://esm.sh/preact@10.22.0";
import { useMemo } from "https://esm.sh/preact@10.22.0/hooks";
import htm from "https://esm.sh/htm@3.1.1";

const html = htm.bind(h);

const COLORS = {
  jira: "#5b8eff",
  gitlab: "#b888ff",
  session: "#ffb224",
  slack: "#2bd97a",
};
const SOFT = {
  jira: "rgba(91, 142, 255, 0.20)",
  gitlab: "rgba(184, 136, 255, 0.20)",
  session: "rgba(255, 178, 36, 0.22)",
  slack: "rgba(43, 217, 122, 0.22)",
};

// Walk the tree and collect all leaves into a flat list for searching
function flattenLeaves(roots) {
  const out = [];
  function walk(n) {
    if (n.leaf) out.push(n);
    for (const c of n.children ?? []) walk(c);
  }
  for (const r of roots) walk(r);
  return out;
}

// Build the related-items list for a given leaf
function relatedFor(node, leaves) {
  const leaf = node.leaf;
  if (!leaf) return [];
  const out = [];
  const seen = new Set();
  const push = (sourceNode, label, kind) => {
    if (seen.has(sourceNode.id)) return;
    seen.add(sourceNode.id);
    out.push({ id: sourceNode.id, label, kind });
  };

  if (leaf.kind === "jira") {
    const key = leaf.issue.key;
    // Linked MRs (already computed by tree.ts)
    for (const mr of leaf.linkedMrs ?? []) {
      const mrNode = leaves.find(
        (n) => n.leaf?.kind === "gitlab" && n.leaf.mr.id === mr.id
      );
      if (mrNode) push(mrNode, `!${mr.iid}`, "gitlab");
    }
    // Sessions that reference this ticket key
    for (const n of leaves) {
      if (n.leaf?.kind === "session" && n.leaf.session.ticketRefs?.includes(key)) {
        push(n, n.leaf.session.branch ?? n.leaf.session.project.slice(0, 8), "session");
      }
    }
  } else if (leaf.kind === "gitlab") {
    const mr = leaf.mr;
    // Linked Jira ticket
    if (leaf.linkedIssue) {
      const issueNode = leaves.find(
        (n) => n.leaf?.kind === "jira" && n.leaf.issue.key === leaf.linkedIssue.key
      );
      if (issueNode) push(issueNode, leaf.linkedIssue.key, "jira");
    }
    // Sessions referencing this MR or the ticket key
    const linkedKey = leaf.linkedIssue?.key;
    for (const n of leaves) {
      if (n.leaf?.kind !== "session") continue;
      const s = n.leaf.session;
      const matchesMr = (s.mrRefs ?? []).some((r) => r.iid === mr.iid);
      const matchesTicket = linkedKey && s.ticketRefs?.includes(linkedKey);
      if (matchesMr || matchesTicket) {
        push(n, s.branch ?? s.project.slice(0, 8), "session");
      }
    }
  } else if (leaf.kind === "session") {
    const s = leaf.session;
    for (const key of s.ticketRefs ?? []) {
      const issueNode = leaves.find(
        (n) => n.leaf?.kind === "jira" && n.leaf.issue.key === key
      );
      if (issueNode) push(issueNode, key, "jira");
    }
    for (const r of s.mrRefs ?? []) {
      const mrNode = leaves.find(
        (n) => n.leaf?.kind === "gitlab" && n.leaf.mr.iid === r.iid
      );
      if (mrNode) push(mrNode, `!${r.iid}`, "gitlab");
    }
  }
  return out;
}

function centerLabel(node) {
  const leaf = node.leaf;
  if (!leaf) return "?";
  if (leaf.kind === "jira") return leaf.issue.key;
  if (leaf.kind === "gitlab") return `!${leaf.mr.iid}`;
  if (leaf.kind === "session") return leaf.session.branch ?? leaf.session.project.slice(0, 10);
  return "?";
}
function centerKind(node) {
  return node.leaf?.kind ?? "jira";
}

export function CrossSourceGraph({ node, snapshot, navigate }) {
  const related = useMemo(() => {
    if (!snapshot) return [];
    return relatedFor(node, flattenLeaves(snapshot.roots));
  }, [node, snapshot]);

  if (related.length === 0) {
    return html`
      <div class="xsource-graph">
        <div class="xsource-empty">No cross-source links found.</div>
      </div>
    `;
  }

  // Layout: center at (cx, cy), related items in a ring at radius r
  const W = 360;
  const H = 220;
  const cx = W / 2;
  const cy = H / 2;
  const radius = Math.min(85, 45 + related.length * 6);
  const centerR = 28;
  const nodeR = 22;

  const positions = related.map((r, i) => {
    const angle = (-Math.PI / 2) + (2 * Math.PI * i) / related.length;
    return {
      ...r,
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
    };
  });

  const cKind = centerKind(node);
  const cLabel = centerLabel(node);

  const onOpen = (id) => {
    if (!snapshot) return;
    const path = pathToNode(snapshot.roots, id);
    if (path.length) navigate("board", path);
  };

  return html`
    <div class="xsource-graph">
      <svg viewBox="0 0 ${W} ${H}" width=${W} height=${H} aria-label="Cross-source links">
        <!-- Edges first so circles draw on top -->
        ${positions.map(
          (p) => html`<line
            class="xsource-edge"
            x1=${cx}
            y1=${cy}
            x2=${p.x}
            y2=${p.y}
          />`
        )}
        <!-- Center node -->
        <g class="xsource-node xsource-node-center">
          <circle
            cx=${cx}
            cy=${cy}
            r=${centerR}
            fill=${SOFT[cKind]}
            stroke=${COLORS[cKind]}
          />
          <text
            x=${cx}
            y=${cy}
            text-anchor="middle"
            dominant-baseline="central"
            fill=${COLORS[cKind]}
          >${cLabel}</text>
        </g>
        <!-- Related nodes -->
        ${positions.map(
          (p) => html`
            <g
              class="xsource-node"
              onclick=${() => onOpen(p.id)}
              data-tip=${p.label}
              role="button"
              tabindex="0"
            >
              <circle
                cx=${p.x}
                cy=${p.y}
                r=${nodeR}
                fill=${SOFT[p.kind]}
                stroke=${COLORS[p.kind]}
              />
              <text
                x=${p.x}
                y=${p.y}
                text-anchor="middle"
                dominant-baseline="central"
                fill=${COLORS[p.kind]}
              >${truncate(p.label, 6)}</text>
            </g>
          `
        )}
      </svg>
      <div class="xsource-legend">
        ${[
          { kind: "jira", label: "Jira" },
          { kind: "gitlab", label: "MR" },
          { kind: "session", label: "Session" },
        ]
          .filter(({ kind }) => cKind === kind || related.some((r) => r.kind === kind))
          .map(
            ({ kind, label }) => html`
              <span>
                <span class="xsource-legend-dot" style=${`background:${COLORS[kind]}`}></span>
                ${label}
              </span>
            `
          )}
      </div>
    </div>
  `;
}

function truncate(s, max) {
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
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
