import { h, render } from "https://esm.sh/preact@10.22.0";
import {
  useEffect,
  useReducer,
  useMemo,
  useCallback,
  useState,
  useRef,
} from "https://esm.sh/preact@10.22.0/hooks";
import htm from "https://esm.sh/htm@3.1.1";

import { initTheme, loadTheme, applyTheme, ThemeSwitcher } from "/app/theme.js";
import { parseHash, buildHash, navigate as routerNavigate, onHashChange } from "/app/router.js";
import { loadDensity, cycleDensity, densityFor, densityLabel } from "/app/density.js";
import { NowView } from "/app/now-view.js";
import { ActivityView } from "/app/activity-view.js";
import { TimerPill, loadTimer, startTimer, stopTimer } from "/app/worklog.js";
import { initTooltips } from "/app/tooltip.js";
import { CrossSourceGraph } from "/app/cross-source-graph.js";
import { AttachmentGallery } from "/app/attachments.js";
import { JiraActivityTimeline } from "/app/jira-activity.js";
import { GitLabActivityTimeline } from "/app/gitlab-activity.js";

const html = htm.bind(h);

// Initialize theme as early as possible, before anything renders
initTheme();
initTooltips();

/* ───── icons ───── */

const Icon = ({ name, size = 14 }) => {
  const paths = ICONS[name];
  if (!paths) return null;
  return html`
    <svg
      width=${size}
      height=${size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >${paths}</svg>
  `;
};

const ICONS = {
  cockpit: html`<circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3" />`,
  chev: html`<path d="m9 6 6 6-6 6" />`,
  back: html`<path d="m15 6-6 6 6 6" />`,
  refresh: html`<path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /><path d="M8 16H3v5" />`,
  settings: html`<circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.36.21.71.43 1 .7L21 11a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />`,
  jira: html`<rect x="3" y="3" width="18" height="18" rx="3" /><path d="M9 12l2 2 4-4" />`,
  gitlab: html`<path d="M22 13.29 12 22 2 13.29l3.5-10.79L8 9h8l2.5-6.5z" />`,
  github: html`<path d="M12 2c-5.5 0-10 4.5-10 10 0 4.4 2.87 8.17 6.84 9.5.5.08.66-.23.66-.5v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.89 1.52 2.34 1.08 2.91.83.09-.65.35-1.08.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.1.39-1.99 1.03-2.69-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02.8-.22 1.65-.33 2.5-.33s1.7.11 2.5.33c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.69 0 3.84-2.34 4.69-4.57 4.93.36.31.68.92.68 1.85V21c0 .27.16.59.67.5C19.14 20.16 22 16.4 22 12c0-5.5-4.5-10-10-10z" />`,
  mail: html`<rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 5L2 7" />`,
  claude: html`<path d="M12 3v18" /><path d="M3 12h18" /><path d="m6 6 12 12" /><path d="m18 6-12 12" />`,
  slack: html`<rect x="13" y="2" width="3" height="8" rx="1.5" /><rect x="2" y="13" width="8" height="3" rx="1.5" /><rect x="14" y="14" width="8" height="3" rx="1.5" transform="rotate(180 18 15.5)" /><rect x="8" y="14" width="3" height="8" rx="1.5" />`,
  ext: html`<path d="M7 17 17 7" /><path d="M7 7h10v10" />`,
  task: html`<rect x="3" y="3" width="18" height="18" rx="2" /><path d="m9 11 3 3L22 4" />`,
  branch: html`<line x1="6" y1="3" x2="6" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" />`,
  alert: html`<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" />`,
  zap: html`<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />`,
  copy: html`<rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />`,
  check: html`<polyline points="20 6 9 17 4 12" />`,
  x: html`<line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />`,
  loader: html`<line x1="12" y1="2" x2="12" y2="6" /><line x1="12" y1="18" x2="12" y2="22" /><line x1="4.93" y1="4.93" x2="7.76" y2="7.76" /><line x1="16.24" y1="16.24" x2="19.07" y2="19.07" /><line x1="2" y1="12" x2="6" y2="12" /><line x1="18" y1="12" x2="22" y2="12" /><line x1="4.93" y1="19.07" x2="7.76" y2="16.24" /><line x1="16.24" y1="7.76" x2="19.07" y2="4.93" />`,
  arrowRight: html`<line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />`,
  send: html`<line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />`,
  bell: html`<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" />`,
  search: html`<circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />`,
  expand: html`<polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" /><line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />`,
  compress: html`<polyline points="4 14 10 14 10 20" /><polyline points="20 10 14 10 14 4" /><line x1="14" y1="10" x2="21" y2="3" /><line x1="3" y1="21" x2="10" y2="14" />`,
  pin: html`<line x1="12" y1="17" x2="12" y2="22" /><path d="M5 17h14l-1.7-7.3a2 2 0 0 0-1.97-1.7H8.67a2 2 0 0 0-1.97 1.7L5 17z" /><line x1="12" y1="2" x2="12" y2="9" />`,
  bellOff: html`<path d="M13.73 21a2 2 0 0 1-3.46 0" /><path d="M18.63 13A17.89 17.89 0 0 1 18 8" /><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" /><path d="M18 8a6 6 0 0 0-9.33-5" /><line x1="1" y1="1" x2="23" y2="23" />`,
};

/* ───── persistence ───── */

const LS_STATE = "cockpit.state.v2";

function loadPersisted() {
  try {
    return JSON.parse(localStorage.getItem(LS_STATE) ?? "{}");
  } catch {
    return {};
  }
}
function savePersisted(s) {
  localStorage.setItem(LS_STATE, JSON.stringify(s));
}

/* ───── helpers ───── */

function findNode(roots, id) {
  if (!roots || !id) return null;
  for (const r of roots) {
    if (r.id === id) return r;
    if (r.children) {
      const found = findNode(r.children, id);
      if (found) return found;
    }
  }
  return null;
}

function refsMatch(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "jira") return a.key === b.key;
  if (a.kind === "gitlab") return a.projectId === b.projectId && a.iid === b.iid;
  return false;
}

function nodeIdForRef(ref, roots) {
  if (!ref || !roots) return null;
  function walk(n) {
    if (n.leaf?.kind === "jira" && ref.kind === "jira" && n.leaf.issue.key === ref.key) return n.id;
    if (
      n.leaf?.kind === "gitlab" &&
      ref.kind === "gitlab" &&
      n.leaf.mr.projectId === ref.projectId &&
      n.leaf.mr.iid === ref.iid
    )
      return n.id;
    for (const c of n.children ?? []) {
      const r = walk(c);
      if (r) return r;
    }
    return null;
  }
  for (const r of roots) {
    const id = walk(r);
    if (id) return id;
  }
  return null;
}

function isLeafNode(node) {
  return !node.children || node.children.length === 0;
}

const NEW_TTL_MS = 5 * 60 * 1000;

function isLeafNew(node, visitedAt, lastSeen, bootedAt) {
  if (!node.appearedAt) return false;
  if (visitedAt[node.id]) return false; // user already saw it in cockpit
  const sourceId = node.id.split("/")[0];
  const threshold = lastSeen[sourceId] ?? bootedAt;
  if (node.appearedAt <= threshold) return false;
  // auto-fade: if it appeared more than NEW_TTL_MS before now, hide pill
  return Date.now() - new Date(node.appearedAt).getTime() < NEW_TTL_MS;
}

function unseenCount(node, visitedAt, lastSeen, bootedAt, ancestorVisitedAt) {
  if (isLeafNode(node)) {
    return isLeafNew(node, visitedAt, lastSeen, bootedAt) ? 1 : 0;
  }
  const myVisited = visitedAt[node.id] ?? ancestorVisitedAt;
  let total = 0;
  for (const c of node.children) {
    total += unseenCount(c, visitedAt, lastSeen, bootedAt, myVisited);
  }
  return total;
}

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

/* ───── reducer ───── */

const initialState = {
  status: null,
  snapshot: null,
  path: [],                  // array of node ids — current drill-down
  visitedAt: {},             // {nodeId: isoString}
  lastSeen: {},              // {sourceId: isoString}
  view: "now",               // 'now' | 'board' | 'activity' | 'settings'
  toasts: [],
  bootedAt: new Date().toISOString(),
  boardConfig: null,
  pendingMoves: {},          // {issueKey: targetColumn} optimistic state
  suggestions: [],           // floating action prompts
  notifications: [],         // persistent server-side notifications
  notifPanelOpen: false,
  pinned: loadPinned(),      // Set<string> of pinned node ids
  compact: loadCompact(),    // bool — legacy global compact (still supported)
  density: loadDensity(),    // per-column density map
  theme: loadTheme(),        // 'light' | 'dark' | 'system'
  timer: loadTimer(),        // {issueKey, startedAt} or null
  notifRules: null,          // {enabled, quietStart, quietEnd} — fetched on boot
  paletteOpen: false,        // ⌘K palette
};

function loadPinned() {
  try { return new Set(JSON.parse(localStorage.getItem("cockpit.pinned") ?? "[]")); }
  catch { return new Set(); }
}
function savePinned(s) {
  localStorage.setItem("cockpit.pinned", JSON.stringify([...s]));
}
function loadCompact() {
  return localStorage.getItem("cockpit.compact") === "1";
}
function saveCompact(v) {
  localStorage.setItem("cockpit.compact", v ? "1" : "0");
}

function reducer(state, action) {
  switch (action.type) {
    case "boot": {
      const persisted = loadPersisted();
      return {
        ...state,
        path: persisted.path ?? [],
        visitedAt: persisted.visitedAt ?? {},
        lastSeen: persisted.lastSeen ?? {},
      };
    }
    case "status":
      return { ...state, status: action.payload };
    case "tree:full":
      return { ...state, snapshot: action.snapshot };
    case "select": {
      // depth = where in the path this click belongs (0 = root column)
      const newPath = state.path.slice(0, action.depth);
      newPath.push(action.id);
      const visitedAt = { ...state.visitedAt, [action.id]: new Date().toISOString() };
      const sourceId = action.id.split("/")[0];
      const lastSeen = { ...state.lastSeen, [sourceId]: new Date().toISOString() };
      savePersisted({ path: newPath, visitedAt, lastSeen });
      return { ...state, path: newPath, visitedAt, lastSeen };
    }
    case "back": {
      const newPath = state.path.slice(0, action.depth);
      savePersisted({ path: newPath, visitedAt: state.visitedAt, lastSeen: state.lastSeen });
      return { ...state, path: newPath };
    }
    case "clear-path": {
      savePersisted({ path: [], visitedAt: state.visitedAt, lastSeen: state.lastSeen });
      return { ...state, path: [] };
    }
    case "boardConfig":
      return { ...state, boardConfig: action.payload };
    case "view":
      return { ...state, view: action.payload };
    case "route": {
      // Set view + path from hash router without disturbing visitedAt/lastSeen
      const path = action.path ?? [];
      return { ...state, view: action.view, path };
    }
    case "toast:add":
      return { ...state, toasts: pushToast(state.toasts, action.payload) };
    case "toast:remove":
      return { ...state, toasts: state.toasts.filter((t) => t.id !== action.id) };
    case "optimistic:move":
      return { ...state, pendingMoves: { ...state.pendingMoves, [action.key]: action.targetColumn } };
    case "optimistic:clear":
      const m = { ...state.pendingMoves };
      delete m[action.key];
      return { ...state, pendingMoves: m };
    case "suggestion:add":
      return { ...state, suggestions: [...state.suggestions, action.payload] };
    case "suggestion:remove":
      return { ...state, suggestions: state.suggestions.filter((s) => s.id !== action.id) };
    case "notifications:set":
      return { ...state, notifications: action.payload };
    case "notifications:add":
      return { ...state, notifications: [action.payload, ...state.notifications.filter((n) => n.id !== action.payload.id)] };
    case "notifications:read":
      return {
        ...state,
        notifications: state.notifications.map((n) =>
          n.id === action.id ? { ...n, readAt: new Date().toISOString() } : n
        ),
      };
    case "notifications:read-all":
      return {
        ...state,
        notifications: state.notifications.map((n) => (n.readAt ? n : { ...n, readAt: new Date().toISOString() })),
      };
    case "notifications:toggle-panel":
      return { ...state, notifPanelOpen: !state.notifPanelOpen };
    case "notifications:close-panel":
      return { ...state, notifPanelOpen: false };
    case "pin:toggle": {
      const pinned = new Set(state.pinned);
      if (pinned.has(action.id)) pinned.delete(action.id);
      else pinned.add(action.id);
      savePinned(pinned);
      return { ...state, pinned };
    }
    case "compact:toggle": {
      const compact = !state.compact;
      saveCompact(compact);
      return { ...state, compact };
    }
    case "density:set":
      return { ...state, density: action.payload };
    case "theme:set": {
      applyTheme(action.payload);
      return { ...state, theme: action.payload };
    }
    case "timer:set":
      return { ...state, timer: action.payload };
    case "notifRules:set":
      return { ...state, notifRules: action.payload };
    case "slack:read": {
      // Optimistically zero unreadCount/unreadMentions for the given channel
      // so the badge clears instantly. Next slack poll will confirm.
      if (!state.snapshot) return state;
      const newRoots = state.snapshot.roots.map((r) => patchSlackRead(r, action.channelId));
      return { ...state, snapshot: { ...state.snapshot, roots: newRoots } };
    }
    case "palette:open":
      return { ...state, paletteOpen: true };
    case "palette:close":
      return { ...state, paletteOpen: false };
    default:
      return state;
  }
}

// Helper: navigate to a node by path segments (e.g. ["jira", "jira/PROJ", "jira/PROJ/in_dev/PROJ-123"]).
function navigateToPath(dispatch, view, path) {
  if (view === "board" && path && path.length > 0) {
    dispatch({ type: "view", payload: "board" });
    dispatch({ type: "back", depth: 0 });
    for (let i = 0; i < path.length; i++) {
      dispatch({ type: "select", id: path[i], depth: i });
    }
  } else {
    dispatch({ type: "view", payload: view });
  }
}

// Build the chain of node ids from a root down to a leaf with the given id.
function pathFromNodeId(roots, nodeId) {
  function walk(node, acc) {
    const here = [...acc, node.id];
    if (node.id === nodeId) return here;
    for (const c of node.children ?? []) {
      const p = walk(c, here);
      if (p) return p;
    }
    return null;
  }
  for (const r of roots) {
    const p = walk(r, []);
    if (p) return p;
  }
  return null;
}

// Open a Jira/GitLab reference inside cockpit if the corresponding leaf exists
// in the current tree; otherwise fall back to the external URL with a toast.
// `ref` is { kind: "jira", key } or { kind: "gitlab", projectId, iid }.
function openInCockpit(state, dispatch, ref, fallbackUrl) {
  if (!state.snapshot) {
    if (fallbackUrl) window.open(fallbackUrl, "_blank");
    return;
  }
  const id = nodeIdForRef(ref, state.snapshot.roots);
  if (id) {
    const path = pathFromNodeId(state.snapshot.roots, id);
    if (path) {
      navigateToPath(dispatch, "board", path);
      return;
    }
  }
  if (fallbackUrl) {
    dispatch({
      type: "toast:add",
      payload: { kind: "info", text: "Not in current view — opening externally" },
    });
    window.open(fallbackUrl, "_blank");
  }
}

// Loose match for GitLab MR by iid only (when projectId is unknown — e.g.
// session.mrRefs only carry iid + url). Returns first hit in the tree.
function nodeIdForGitLabIidLoose(roots, iid) {
  function walk(n) {
    if (n.leaf?.kind === "gitlab" && n.leaf.mr.iid === iid) return n.id;
    for (const c of n.children ?? []) {
      const r = walk(c);
      if (r) return r;
    }
    return null;
  }
  for (const r of roots) {
    const id = walk(r);
    if (id) return id;
  }
  return null;
}

function shouldSurface(notification, rules) {
  if (!rules) return true;
  if (rules.enabled?.[notification.kind] === false) return false;
  if (rules.quietStart && rules.quietEnd && inQuietHours(new Date(), rules.quietStart, rules.quietEnd)) return false;
  return true;
}

function inQuietHours(now, start, end) {
  const m = (s) => {
    const [h, mm] = String(s).split(":").map(Number);
    return (h ?? 0) * 60 + (mm ?? 0);
  };
  const cur = now.getHours() * 60 + now.getMinutes();
  const s = m(start);
  const e = m(end);
  if (s === e) return false;
  if (s < e) return cur >= s && cur < e;
  return cur >= s || cur < e; // overnight window
}

// Recursively walk a tree node, returning a new node where any Slack channel
// matching `channelId` has unreadCount + unreadMentions zeroed (and the row
// label rebuilt to drop the "· N unread" suffix).
function patchSlackRead(node, channelId) {
  let next = node;
  if (node.leaf?.kind === "slack" && node.leaf.channel.id === channelId) {
    const c = node.leaf.channel;
    if (c.unreadCount === 0 && c.unreadMentions === 0) {
      // already clear
    } else {
      const newChannel = { ...c, unreadCount: 0, unreadMentions: 0 };
      const prefix = newChannel.isIm ? "@" : newChannel.isMpim ? "" : "#";
      next = {
        ...node,
        count: 0,
        label: `${prefix}${newChannel.name}`,
        leaf: { kind: "slack", channel: newChannel },
      };
    }
  }
  if (next.children) {
    const newChildren = next.children.map((c) => patchSlackRead(c, channelId));
    if (newChildren.some((c, i) => c !== next.children[i])) {
      // recompute count for parent grouping
      const newCount = newChildren.reduce((n, c) => n + (c.count ?? 0), 0);
      next = { ...next, children: newChildren, count: newCount };
    }
  }
  return next;
}

function pushToast(toasts, t) {
  const id = Math.random().toString(36).slice(2);
  setTimeout(() => {
    document.dispatchEvent(new CustomEvent("toast:remove", { detail: { id } }));
  }, 5000);
  return [...toasts, { id, ...t }];
}

/* ───── App ───── */

function App() {
  const [state, dispatch] = useReducer(reducer, initialState);

  // Mirror latest state into a ref so long-lived event handlers can read it
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);

  useEffect(() => {
    dispatch({ type: "boot" });
    const onRemove = (e) => dispatch({ type: "toast:remove", id: e.detail.id });
    document.addEventListener("toast:remove", onRemove);

    fetch("/api/status").then((r) => r.json()).then((s) => dispatch({ type: "status", payload: s }));
    fetch("/api/tree").then((r) => r.json()).then((s) => dispatch({ type: "tree:full", snapshot: s }));
    fetch("/api/board-config").then((r) => r.json()).then((c) => dispatch({ type: "boardConfig", payload: c }));
    fetch("/api/notifications").then((r) => r.json()).then((n) => dispatch({ type: "notifications:set", payload: n }));
    fetch("/api/notification-rules").then((r) => r.json()).then((r) => dispatch({ type: "notifRules:set", payload: r })).catch(() => {});

    let ws;
    let reconnectTimer = null;
    const wsUrl = location.origin.replace(/^http/, "ws") + "/ws";
    const connect = () => {
      ws = new WebSocket(wsUrl);
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.kind === "tree:full") dispatch({ type: "tree:full", snapshot: msg.snapshot });
        if (msg.kind === "error") dispatch({ type: "toast:add", payload: { kind: "err", text: `${msg.source}: ${msg.message}` } });
        if (msg.kind === "suggestion") dispatch({ type: "suggestion:add", payload: msg.suggestion });
        if (msg.kind === "notification:new") {
          dispatch({ type: "notifications:add", payload: msg.notification });
          if (shouldSurface(msg.notification, stateRef.current.notifRules)) {
            dispatch({ type: "toast:add", payload: { kind: "info", text: msg.notification.title } });
          }
        }
        if (msg.kind === "notification:read") dispatch({ type: "notifications:read", id: msg.id });
        if (msg.kind === "notification:read-all") dispatch({ type: "notifications:read-all" });
      };
      ws.onclose = () => {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connect, 1500);
      };
      ws.onerror = () => ws.close();
    };
    connect();

    return () => {
      document.removeEventListener("toast:remove", onRemove);
      clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  // Tick every 30s so timeAgo strings + NEW pill expiry stay live
  const [, forceTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => forceTick((x) => x + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const totalUnseen = useMemo(() => {
    if (!state.snapshot) return 0;
    let total = 0;
    for (const root of state.snapshot.roots) {
      total += unseenCount(root, state.visitedAt, state.lastSeen, state.bootedAt, null);
    }
    return total;
  }, [state.snapshot, state.visitedAt, state.lastSeen]);

  const unreadNotifs = useMemo(
    () => state.notifications.filter((n) => !n.readAt).length,
    [state.notifications]
  );

  useEffect(() => {
    const total = totalUnseen + unreadNotifs;
    document.title = total > 0 ? `(${total}) cockpit` : "cockpit";
  }, [totalUnseen, unreadNotifs]);

  // Auto-mark notifications as read when user opens the matching card.
  useEffect(() => {
    if (!state.snapshot || state.path.length === 0) return;
    const leafNodeId = state.path[state.path.length - 1];
    const leaf = findNode(state.snapshot.roots, leafNodeId);
    if (!leaf || !leaf.leaf) return;
    let ref = null;
    if (leaf.leaf.kind === "jira") ref = { kind: "jira", key: leaf.leaf.issue.key };
    else if (leaf.leaf.kind === "gitlab")
      ref = {
        kind: "gitlab",
        projectId: leaf.leaf.mr.projectId,
        iid: leaf.leaf.mr.iid,
        mrId: leaf.leaf.mr.id,
      };
    if (!ref) return;
    const matching = state.notifications.filter(
      (n) => !n.readAt && refsMatch(n.ref, ref)
    );
    if (matching.length === 0) return;
    fetch("/api/notifications/mark-ref-read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ref }),
    }).catch(() => {});
  }, [state.path, state.snapshot]);

  const refresh = useCallback(() => {
    fetch("/api/refresh", { method: "POST" });
    dispatch({ type: "toast:add", payload: { kind: "info", text: "Refreshing…" } });
  }, []);

  // Hash routing: parse on mount, listen, and write on view/path change
  const suppressHashWriteRef = useRef(false);
  useEffect(() => {
    const apply = (parsed) => {
      suppressHashWriteRef.current = true;
      dispatch({ type: "route", view: parsed.view, path: parsed.path });
      // For board paths, also bump visitedAt of the deepest selected node so
      // unseen counts behave the same as if the user clicked there.
      if (parsed.view === "board" && parsed.path.length > 0) {
        const last = parsed.path[parsed.path.length - 1];
        dispatch({ type: "select", id: last, depth: parsed.path.length - 1 });
      }
      requestAnimationFrame(() => { suppressHashWriteRef.current = false; });
    };
    apply(parseHash());
    return onHashChange(apply);
  }, []);

  useEffect(() => {
    if (suppressHashWriteRef.current) return;
    const next = buildHash(state.view, state.path);
    if (location.hash !== next) {
      // Replace, not push, while user is mid-drilldown — avoids a huge history
      location.replace(next);
    }
  }, [state.view, state.path]);

  const goView = useCallback((view, path) => {
    if (view === "board" && path && path.length > 0) {
      dispatch({ type: "view", payload: "board" });
      dispatch({ type: "back", depth: 0 });
      for (let i = 0; i < path.length; i++) {
        dispatch({ type: "select", id: path[i], depth: i });
      }
    } else {
      dispatch({ type: "view", payload: view });
    }
  }, []);

  // Stop the worklog timer (posts to /api/jira/worklog)
  const onStopTimer = useCallback(async () => {
    if (!state.timer) return;
    const t = state.timer;
    if (!confirm(`Stop timer on ${t.issueKey} and post worklog?`)) return;
    dispatch({ type: "timer:set", payload: null });
    await stopTimer(t, dispatch);
  }, [state.timer]);

  // Apply compact mode CSS class on document root
  useEffect(() => {
    document.documentElement.classList.toggle("compact", state.compact);
  }, [state.compact]);

  // Update favicon based on unread state
  useEffect(() => {
    setFavicon(unreadNotifs > 0 || totalUnseen > 0);
  }, [unreadNotifs, totalUnseen]);

  // Global keyboard navigation
  useEffect(() => {
    const onKey = (e) => {
      // ⌘K / Ctrl+K → palette
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        dispatch({ type: "palette:open" });
        return;
      }
      // Esc → close palette / notif panel / step back in path
      if (e.key === "Escape") {
        if (state.paletteOpen) { dispatch({ type: "palette:close" }); return; }
        if (state.notifPanelOpen) { dispatch({ type: "notifications:close-panel" }); return; }
        if (state.path.length > 0) {
          dispatch({ type: "back", depth: state.path.length - 1 });
        }
        return;
      }
      // Arrow keys when not focused on an input
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      if (tag === "input" || tag === "textarea") return;
      if (state.paletteOpen) return;

      if (!state.snapshot) return;

      const idAtDepth = (depth) => state.path[depth] ?? null;
      const itemsAt = (depth) => {
        if (depth === 0) return state.snapshot.roots;
        const parent = findNode(state.snapshot.roots, state.path[depth - 1]);
        return parent?.children ?? [];
      };

      const currentDepth = Math.max(0, state.path.length - 1);

      if (e.key === "ArrowLeft") {
        if (state.path.length > 0) {
          e.preventDefault();
          dispatch({ type: "back", depth: state.path.length - 1 });
        }
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        // Drill into selected node
        const items = itemsAt(currentDepth);
        const selectedId = idAtDepth(currentDepth);
        const node = items.find((i) => i.id === selectedId) ?? items[0];
        if (!node) return;
        if (e.key === "Enter" && (!node.children || node.children.length === 0)) {
          if (node.url) window.open(node.url, "_blank");
        } else if (node.children && node.children.length > 0) {
          e.preventDefault();
          dispatch({ type: "select", id: node.id, depth: currentDepth });
        }
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = itemsAt(currentDepth);
        if (items.length === 0) return;
        const selectedId = idAtDepth(currentDepth);
        const idx = Math.max(0, items.findIndex((i) => i.id === selectedId));
        const next = e.key === "ArrowDown"
          ? items[Math.min(items.length - 1, idx + 1)]
          : items[Math.max(0, idx - 1)];
        if (next) {
          e.preventDefault();
          dispatch({ type: "select", id: next.id, depth: currentDepth });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.snapshot, state.path, state.paletteOpen, state.notifPanelOpen]);

  // Detect any "review requested" or "approved" unread → red favicon
  function setFavicon(active) {
    let link = document.querySelector("link[rel*='icon']");
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.appendChild(link);
    }
    const dot = active ? "%23ff6369" : "%235b8eff";
    link.type = "image/svg+xml";
    link.href = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><circle cx='32' cy='32' r='28' fill='${dot}'/><circle cx='32' cy='32' r='10' fill='white'/></svg>`;
  }

  return html`
    <${Topbar}
      view=${state.view}
      totalUnseen=${totalUnseen}
      unreadNotifs=${unreadNotifs}
      path=${state.path}
      snapshot=${state.snapshot}
      compact=${state.compact}
      theme=${state.theme}
      timer=${state.timer}
      onRefresh=${refresh}
      onSettings=${() => dispatch({ type: "view", payload: "settings" })}
      onHome=${() => { dispatch({ type: "view", payload: "now" }); dispatch({ type: "clear-path" }); }}
      onBreadcrumb=${(depth) => dispatch({ type: "back", depth })}
      onBell=${() => dispatch({ type: "notifications:toggle-panel" })}
      onCompactToggle=${() => dispatch({ type: "compact:toggle" })}
      onPalette=${() => dispatch({ type: "palette:open" })}
      onView=${(v) => goView(v, [])}
      onTheme=${(t) => dispatch({ type: "theme:set", payload: t })}
      onStopTimer=${onStopTimer}
    />
    ${state.notifPanelOpen
      ? html`<${NotificationsPanel} state=${state} dispatch=${dispatch} />`
      : null}
    ${(() => {
      if (state.view === "settings") {
        return html`<div class="main"><div class="main-inner"><${SettingsView} state=${state} dispatch=${dispatch} /></div></div>`;
      }
      if (state.view === "now") {
        return html`<${NowView}
          state=${state}
          dispatch=${dispatch}
          navigate=${(view, path) => { goView(view, path); }}
          onStartTimer=${(key) => { const t = startTimer(key); dispatch({ type: "timer:set", payload: t }); }}
          onOpenSettings=${() => dispatch({ type: "view", payload: "settings" })}
          currentUser=${state.status?.gitlab?.currentUser ?? null}
        />`;
      }
      if (state.view === "activity") {
        return html`<${ActivityView}
          state=${state}
          dispatch=${dispatch}
          navigate=${(view, path) => { goView(view, path); }}
        />`;
      }
      return html`<${ColumnView} state=${state} dispatch=${dispatch} />`;
    })()}
    ${state.paletteOpen ? html`<${CommandPalette} state=${state} dispatch=${dispatch} />` : null}
    <${SuggestionStack} suggestions=${state.suggestions} dispatch=${dispatch} />
    <${ToastStack} toasts=${state.toasts} />
  `;
}

function CommandPalette({ state, dispatch }) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const results = useMemo(() => {
    if (!state.snapshot) return [];
    const q = query.trim().toLowerCase();
    const all = [];
    function walk(node) {
      if (node.leaf) {
        const leaf = node.leaf;
        let label = node.label;
        let subtitle = "";
        let group = "";
        if (leaf.kind === "jira") {
          group = "Jira";
          label = `${leaf.issue.key} · ${leaf.issue.summary}`;
          subtitle = leaf.issue.status.name;
        } else if (leaf.kind === "gitlab") {
          group = "GitLab";
          label = `${leaf.mr.projectPath}!${leaf.mr.iid} · ${leaf.mr.title}`;
          subtitle = leaf.mr.state;
        } else if (leaf.kind === "session") {
          group = "Claude";
          label = `${leaf.session.project} · ${leaf.session.branch ?? "(no branch)"}`;
          subtitle = `${leaf.session.messageCount} msgs`;
        } else if (leaf.kind === "slack") {
          group = "Slack";
          label = `${leaf.channel.isIm ? "@" : leaf.channel.isMpim ? "" : "#"}${leaf.channel.name}`;
          subtitle = leaf.channel.unreadCount > 0 ? `${leaf.channel.unreadCount} unread` : "";
        }
        const haystack = (label + " " + subtitle + " " + group).toLowerCase();
        if (!q || haystack.includes(q)) {
          all.push({ id: node.id, label, subtitle, group, url: node.url, score: q ? haystack.indexOf(q) : 0 });
        }
      }
      for (const c of node.children ?? []) walk(c);
    }
    for (const r of state.snapshot.roots) walk(r);
    all.sort((a, b) => a.score - b.score);
    return all.slice(0, 30);
  }, [state.snapshot, query]);

  useEffect(() => { setSelectedIdx(0); }, [query]);

  const selectIdx = (i) => {
    const r = results[i];
    if (!r) return;
    if (!state.snapshot) return;
    // Build path to this leaf
    const path = [];
    function find(node, acc) {
      if (node.id === r.id) { path.push(...acc, r.id); return true; }
      for (const c of node.children ?? []) if (find(c, [...acc, node.id])) return true;
      return false;
    }
    for (const root of state.snapshot.roots) if (find(root, [])) break;
    if (path.length > 0) {
      dispatch({ type: "back", depth: 0 });
      for (let i = 0; i < path.length; i++) dispatch({ type: "select", id: path[i], depth: i });
    }
    dispatch({ type: "view", payload: "board" });
    dispatch({ type: "palette:close" });
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      selectIdx(selectedIdx);
    }
  };

  return html`
    <div class="palette-backdrop" onclick=${() => dispatch({ type: "palette:close" })}>
      <div class="palette" onclick=${(e) => e.stopPropagation()}>
        <div class="palette-search">
          <${Icon} name="search" size=${16} />
          <input
            type="text"
            placeholder="Search tickets, MRs, channels, sessions…"
            value=${query}
            oninput=${(e) => setQuery(e.currentTarget.value)}
            onkeydown=${onKeyDown}
            autofocus
          />
          <span class="palette-kbd">esc</span>
        </div>
        <div class="palette-results">
          ${results.length === 0 && query
            ? html`<div class="palette-empty">No matches for "${query}"</div>`
            : results.map(
                (r, i) => html`
                  <div
                    key=${r.id}
                    class=${"palette-row " + (i === selectedIdx ? "selected" : "")}
                    onclick=${() => selectIdx(i)}
                    onmouseenter=${() => setSelectedIdx(i)}
                  >
                    <span class="palette-group">${r.group}</span>
                    <span class="palette-label">${r.label}</span>
                    ${r.subtitle ? html`<span class="palette-subtitle">${r.subtitle}</span>` : null}
                  </div>
                `
              )}
        </div>
        <div class="palette-foot">
          <span class="palette-kbd">↑↓</span> navigate
          <span class="palette-kbd">↵</span> open
          <span class="palette-kbd">esc</span> close
        </div>
      </div>
    </div>
  `;
}

function NotificationsPanel({ state, dispatch }) {
  const items = state.notifications;
  const unread = items.filter((n) => !n.readAt);
  const read = items.filter((n) => n.readAt);

  const groupBySource = (list) => {
    const out = new Map();
    for (const n of list) {
      const s = n.source ?? "other";
      if (!out.has(s)) out.set(s, []);
      out.get(s).push(n);
    }
    return out;
  };
  const groupByTime = (list) => {
    const today = [], earlier = [];
    const cutoff = new Date(); cutoff.setHours(0, 0, 0, 0);
    for (const n of list) {
      if (new Date(n.createdAt) >= cutoff) today.push(n);
      else earlier.push(n);
    }
    return { today, earlier };
  };
  const sourceLabel = (s) => ({ jira: "Jira", gitlab: "GitLab", slack: "Slack" }[s] ?? s);

  const markRead = async (id) => {
    dispatch({ type: "notifications:read", id });
    fetch("/api/notifications/mark-read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    }).catch(() => {});
  };

  const markAllRead = async () => {
    dispatch({ type: "notifications:read-all" });
    fetch("/api/notifications/mark-all-read", { method: "POST" }).catch(() => {});
  };

  const goTo = (n) => {
    if (!state.snapshot) return;
    const targetId = nodeIdForRef(n.ref, state.snapshot.roots);
    if (!targetId) {
      window.open(n.url, "_blank");
      return;
    }
    // Build path from root to leaf
    const path = [];
    function walk(node, acc) {
      if (node.id === targetId) {
        path.push(...acc, targetId);
        return true;
      }
      if (node.children) {
        for (const c of node.children) {
          if (walk(c, [...acc, node.id])) return true;
        }
      }
      return false;
    }
    for (const r of state.snapshot.roots) {
      if (walk(r, [])) break;
    }
    if (path.length > 0) {
      // Replace current path
      dispatch({ type: "back", depth: 0 });
      for (let i = 0; i < path.length; i++) {
        dispatch({ type: "select", id: path[i], depth: i });
      }
    }
    dispatch({ type: "view", payload: "board" });
    dispatch({ type: "notifications:close-panel" });
    markRead(n.id);
  };

  const renderItem = (n) => html`
    <div
      key=${n.id}
      class=${"notif-row " + (n.readAt ? "read" : "unread") + " kind-" + n.kind.split(":")[0]}
      role="button"
      tabindex="0"
      aria-label=${`${n.readAt ? "Read" : "Unread"} notification: ${n.title}`}
      onclick=${() => goTo(n)}
      onkeydown=${(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goTo(n); } }}
    >
      <div class="notif-icon">
        <${Icon} name=${notifIconFor(n.kind)} size=${14} />
      </div>
      <div class="notif-body">
        <div class="notif-title">${n.title}</div>
        ${n.detail ? html`<div class="notif-detail">${n.detail}</div>` : null}
        <div class="notif-time">${timeAgo(n.createdAt)}</div>
      </div>
      ${!n.readAt
        ? html`
            <button
              class="notif-read-btn"
              onclick=${(e) => { e.stopPropagation(); markRead(n.id); }}
              data-tip="Mark as read"
            >
              <${Icon} name="check" size=${12} />
            </button>
          `
        : null}
    </div>
  `;

  return html`
    <div class="notif-backdrop" onclick=${() => dispatch({ type: "notifications:close-panel" })}>
      <div class="notif-panel" onclick=${(e) => e.stopPropagation()}>
        <div class="notif-head">
          <div class="notif-head-title">
            <${Icon} name="bell" size=${15} />
            <span>Notifications</span>
            ${unread.length > 0 ? html`<span class="bell-badge inline">${unread.length}</span>` : null}
          </div>
          <div class="notif-head-actions">
            ${unread.length > 0
              ? html`<button onclick=${markAllRead}>Mark all read</button>`
              : null}
            <button class="icon-only" onclick=${() => dispatch({ type: "notifications:close-panel" })}>×</button>
          </div>
        </div>
        <div class="notif-list">
          ${items.length === 0
            ? html`<div class="notif-empty">No notifications yet. Updates from Jira, GitLab, and Slack will appear here.</div>`
            : (() => {
                const out = [];
                if (unread.length > 0) {
                  const bySource = groupBySource(unread);
                  for (const [src, list] of bySource) {
                    out.push(html`<div class="notif-section">${list.length} from ${sourceLabel(src)}</div>`);
                    for (const n of list) out.push(renderItem(n));
                  }
                }
                if (read.length > 0) {
                  const { today, earlier } = groupByTime(read);
                  if (today.length > 0) {
                    out.push(html`<div class="notif-section">Today (read)</div>`);
                    for (const n of today.slice(0, 30)) out.push(renderItem(n));
                  }
                  if (earlier.length > 0) {
                    out.push(html`<div class="notif-section">Earlier</div>`);
                    for (const n of earlier.slice(0, 30)) out.push(renderItem(n));
                  }
                }
                return out;
              })()}
        </div>
      </div>
    </div>
  `;
}

function notifIconFor(kind) {
  if (kind.startsWith("jira:")) return "jira";
  if (kind.startsWith("gitlab:")) return "gitlab";
  return "zap";
}

function SuggestionStack({ suggestions, dispatch }) {
  if (!suggestions.length) return null;
  const handle = async (s, action) => {
    if (action.kind === "dismiss") {
      dispatch({ type: "suggestion:remove", id: s.id });
      return;
    }
    if (action.kind === "open-mr" || action.kind === "open-jira") {
      window.open(action.url, "_blank");
      dispatch({ type: "suggestion:remove", id: s.id });
      return;
    }
    if (action.kind === "jira:transition") {
      dispatch({ type: "toast:add", payload: { kind: "info", text: `Moving ${action.key}…` } });
      try {
        const res = await fetch("/api/jira/transition", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: action.key, targetColumn: action.targetColumn }),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
        dispatch({ type: "toast:add", payload: { kind: "success", text: `${action.key} moved` } });
      } catch (err) {
        dispatch({ type: "toast:add", payload: { kind: "err", text: `Move failed: ${err.message}` } });
      }
      dispatch({ type: "suggestion:remove", id: s.id });
      return;
    }
    if (action.kind === "gitlab:merge") {
      dispatch({ type: "toast:add", payload: { kind: "info", text: `Merging !${action.iid}…` } });
      try {
        const res = await fetch("/api/gitlab/merge", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: action.projectId, iid: action.iid }),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
        dispatch({ type: "toast:add", payload: { kind: "success", text: `!${action.iid} merged` } });
      } catch (err) {
        dispatch({ type: "toast:add", payload: { kind: "err", text: `Merge failed: ${err.message}` } });
      }
      dispatch({ type: "suggestion:remove", id: s.id });
      return;
    }
  };
  return html`
    <div class="suggestion-stack" role="region" aria-label="Suggestions">
      ${suggestions.map(
        (s) => html`
          <div key=${s.id} class=${"suggestion " + (s.level ?? "info")} role="alertdialog" aria-label=${s.message}>
            <div class="suggestion-icon">
              <${Icon} name=${s.level === "danger" ? "alert" : s.level === "warn" ? "alert" : "zap"} size=${16} />
            </div>
            <div class="suggestion-body">
              <div class="suggestion-message">${s.message}</div>
              ${s.detail ? html`<div class="suggestion-detail">${s.detail}</div>` : null}
              <div class="suggestion-actions">
                ${s.actions.map(
                  (a) => html`
                    <button
                      class=${"sug-btn " + (a.kind === "dismiss" ? "" : a.kind.startsWith("open") ? "secondary" : "primary")}
                      onclick=${() => handle(s, a)}
                    >${a.label}</button>
                  `
                )}
              </div>
            </div>
            <button
              class="suggestion-close"
              onclick=${() => dispatch({ type: "suggestion:remove", id: s.id })}
              data-tip="Dismiss"
            >×</button>
          </div>
        `
      )}
    </div>
  `;
}

/* ───── Topbar with breadcrumb ───── */

function Topbar({ view, totalUnseen, unreadNotifs, path, snapshot, onRefresh, onSettings, onHome, onBreadcrumb, onBell, compact, onCompactToggle, onPalette, theme, timer, onView, onTheme, onStopTimer }) {
  const breadcrumb = useMemo(() => {
    if (!snapshot || path.length === 0) return [];
    const items = [];
    for (let i = 0; i < path.length; i++) {
      const node = findNode(snapshot.roots, path[i]);
      if (node) items.push({ depth: i, label: node.label });
    }
    return items;
  }, [snapshot, path]);

  return html`
    <div class="topbar">
      <div class="topbar-left">
        <div class="brand" onclick=${onHome} role="button" tabindex="0" aria-label="Home (Now view)">
          <div class="logo"><${Icon} name="cockpit" size=${14} /></div>
          <div class="brand-name">cockpit</div>
        </div>
        <div class="view-switcher" role="tablist" aria-label="Main view">
          <button
            role="tab"
            aria-selected=${view === "now"}
            class=${view === "now" ? "active" : ""}
            onclick=${() => onView("now")}
          >Now</button>
          <button
            role="tab"
            aria-selected=${view === "board"}
            class=${view === "board" ? "active" : ""}
            onclick=${() => onView("board")}
          >Board</button>
          <button
            role="tab"
            aria-selected=${view === "activity"}
            class=${view === "activity" ? "active" : ""}
            onclick=${() => onView("activity")}
          >Activity</button>
        </div>
        ${view === "board" && breadcrumb.length > 0
          ? html`
              <div class="breadcrumb" aria-label="Breadcrumb">
                <span class="bc-sep">/</span>
                ${breadcrumb.map(
                  (b, i) => html`
                    <span class=${"bc-item " + (i === breadcrumb.length - 1 ? "active" : "")}
                          role="button"
                          tabindex="0"
                          onclick=${() => onBreadcrumb(b.depth + 1)}>${b.label}</span>
                    ${i < breadcrumb.length - 1 ? html`<span class="bc-sep">/</span>` : null}
                  `
                )}
              </div>
            `
          : null}
      </div>
      <div class="topbar-actions">
        <${ThemeSwitcher} theme=${theme} onChange=${onTheme} />
        <button class="palette-trigger" onclick=${onPalette} data-tip="⌘K to search" aria-label="Open command palette">
          <${Icon} name="search" size=${13} />
          <span class="palette-hint">Search…</span>
          <span class="palette-kbd">⌘K</span>
        </button>
        ${totalUnseen > 0
          ? html`
              <span class="unseen-pill" data-tip="${totalUnseen} unseen update(s)">
                <span class="dot"></span>${totalUnseen} new
              </span>
            `
          : null}
        <button class="icon-only bell-btn" onclick=${onBell} data-tip="Notifications" aria-label=${`Notifications${unreadNotifs > 0 ? ` (${unreadNotifs} unread)` : ""}`}>
          <${Icon} name="bell" size=${14} />
          ${unreadNotifs > 0 ? html`<span class="bell-badge">${unreadNotifs > 9 ? "9+" : unreadNotifs}</span>` : null}
        </button>
        <button class="icon-only" onclick=${onRefresh} data-tip="Refresh" aria-label="Refresh data">
          <${Icon} name="refresh" size=${14} />
        </button>
        <button
          class=${"icon-only " + (compact ? "primary" : "")}
          onclick=${onCompactToggle}
          data-tip=${compact ? "Comfortable mode" : "Compact mode"}
          aria-label=${compact ? "Switch to comfortable mode" : "Switch to compact mode"}
          aria-pressed=${compact}
        >
          <${Icon} name=${compact ? "expand" : "compress"} size=${14} />
        </button>
        <button
          class=${"icon-only " + (view === "settings" ? "primary" : "")}
          onclick=${onSettings}
          data-tip="Settings"
          aria-label="Settings"
        >
          <${Icon} name="settings" size=${14} />
        </button>
      </div>
    </div>
  `;
}

/* ───── Column view (Miller columns) ───── */

function ColumnView({ state, dispatch }) {
  const scrollRef = useRef(null);

  // Daily summary stats from current snapshot
  const dailyStats = useMemo(() => {
    if (!state.snapshot) return null;
    const stats = { reviews: 0, openMine: 0, mentions: 0, mergedToday: 0, ticketsAssigned: 0, waitingClaude: 0, activeClaude: 0 };
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
    function walk(n) {
      if (n.leaf?.kind === "gitlab") {
        const mr = n.leaf.mr;
        if (mr.state === "opened" && mr.assignees?.length && (mr.author?.username !== state.status?.gitlab?.currentUser?.username)) stats.reviews++;
        if (mr.state === "opened" && mr.author?.username === state.status?.gitlab?.currentUser?.username) stats.openMine++;
        if (mr.mergedAt && new Date(mr.mergedAt) >= todayStart) stats.mergedToday++;
      } else if (n.leaf?.kind === "jira") {
        const i = n.leaf.issue;
        if (i.assignee?.displayName && i.status.category !== "done") stats.ticketsAssigned++;
      } else if (n.leaf?.kind === "slack") {
        stats.mentions += n.leaf.channel.unreadMentions ?? 0;
      } else if (n.leaf?.kind === "session") {
        const s = n.leaf.session;
        if (s.state === "waiting_tool" || s.state === "waiting_prompt") stats.waitingClaude++;
        // "active" includes detected working/active state OR recent activity (last 5 min)
        const recentMs = s.lastAt ? Date.now() - new Date(s.lastAt).getTime() : Infinity;
        if (s.state === "working" || s.state === "active" || recentMs < 5 * 60 * 1000) stats.activeClaude++;
      }
      for (const c of n.children ?? []) walk(c);
    }
    for (const r of state.snapshot.roots) walk(r);
    // Dedupe (every leaf is reachable once but author check above runs per-occurrence)
    return stats;
  }, [state.snapshot, state.status]);

  const columns = useMemo(() => {
    if (!state.snapshot) return [];
    const cols = [
      { depth: 0, kind: "list", items: state.snapshot.roots, selectedId: state.path[0] ?? null, label: "Sources" },
    ];
    for (let i = 0; i < state.path.length; i++) {
      const node = findNode(state.snapshot.roots, state.path[i]);
      if (!node) break;
      if (isLeafNode(node)) {
        cols.push({ depth: i + 1, kind: "leaf", node });
        break;
      }
      cols.push({
        depth: i + 1,
        kind: "list",
        items: node.children,
        selectedId: state.path[i + 1] ?? null,
        label: node.label,
        parentNode: node,
      });
    }
    return cols;
  }, [state.snapshot, state.path]);

  // Auto-scroll to the rightmost column when path grows
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTo({
        left: scrollRef.current.scrollWidth,
        behavior: "smooth",
      });
    }
  }, [state.path.length]);

  if (!state.snapshot) {
    return html`<div class="loading">Loading…</div>`;
  }

  const showSummary = state.path.length === 0;

  return html`
    ${showSummary && dailyStats ? html`<${DailySummary} stats=${dailyStats} dispatch=${dispatch} state=${state} />` : null}
    <div class="columns" ref=${scrollRef}>
      ${columns.map((col) =>
        col.kind === "leaf"
          ? html`<${LeafColumn} key=${"leaf-" + col.depth} node=${col.node} state=${state} dispatch=${dispatch} />`
          : html`
              <${Column}
                key=${"col-" + col.depth}
                column=${col}
                state=${state}
                dispatch=${dispatch}
              />
            `
      )}
    </div>
  `;
}

function DailySummary({ stats, dispatch, state }) {
  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 5) return "still up?";
    if (h < 12) return "good morning";
    if (h < 17) return "good afternoon";
    if (h < 22) return "good evening";
    return "still up?";
  }, []);

  const navigate = (rootId) => {
    if (!state.snapshot) return;
    dispatch({ type: "select", id: rootId, depth: 0 });
  };

  const cards = [
    {
      label: "Awaiting your review",
      value: stats.reviews,
      hint: stats.reviews === 0 ? "Inbox zero ✨" : "MRs need your eyes",
      onClick: () => navigate("gitlab"),
      kind: stats.reviews > 0 ? "accent" : "muted",
    },
    {
      label: "Open tickets assigned",
      value: stats.ticketsAssigned,
      hint: stats.ticketsAssigned === 0 ? "Nothing on your plate 🎉" : "in your queue",
      onClick: () => navigate("jira"),
      kind: stats.ticketsAssigned > 0 ? "warn" : "muted",
    },
    {
      label: "Slack mentions",
      value: stats.mentions,
      hint: stats.mentions === 0 ? "All caught up" : "people mentioned you",
      onClick: () => navigate("slack"),
      kind: stats.mentions > 0 ? "danger" : "muted",
    },
    {
      label: "Merged today",
      value: stats.mergedToday,
      hint: stats.mergedToday === 0 ? "" : "shipped 🚀",
      onClick: () => navigate("gitlab"),
      kind: "success",
    },
    {
      label: "Claude sessions",
      value: stats.activeClaude,
      hint:
        stats.waitingClaude > 0
          ? `${stats.waitingClaude} waiting for you`
          : stats.activeClaude > 0
            ? "active in last 5 min"
            : "no recent activity",
      onClick: () => navigate("claude"),
      kind: stats.waitingClaude > 0 ? "warn" : stats.activeClaude > 0 ? "accent" : "muted",
    },
  ];

  return html`
    <div class="daily-summary">
      <div class="daily-summary-head">
        <span class="daily-greeting">${greeting},</span>
        <span class="daily-date">${new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</span>
      </div>
      <div class="daily-summary-grid">
        ${cards.map(
          (c) => html`
            <div class=${"daily-card " + c.kind} onclick=${c.onClick}>
              <div class="daily-card-value">${c.value}</div>
              <div class="daily-card-label">${c.label}</div>
              ${c.hint ? html`<div class="daily-card-hint">${c.hint}</div>` : null}
            </div>
          `
        )}
      </div>
    </div>
  `;
}

function Column({ column, state, dispatch }) {
  const items = column.items ?? [];
  // Pinned items float to top
  const sorted = useMemo(() => {
    const pinned = state.pinned;
    if (!pinned?.size) return items;
    const a = [], b = [];
    for (const it of items) (pinned.has(it.id) ? a : b).push(it);
    return [...a, ...b];
  }, [items, state.pinned]);

  return html`
    <div class="col">
      <div class="col-header">
        <div class="col-title">${column.label}</div>
        ${column.parentNode?.count > 0
          ? html`<div class="col-meta">${column.parentNode.count}</div>`
          : null}
      </div>
      <div class="col-body" role="listbox" aria-label=${column.label}>
        ${sorted.length === 0
          ? html`<${EmptyHint} columnId=${column.parentNode?.id ?? "root"} />`
          : sorted.map(
              (node) => html`
                <${ColumnRow}
                  key=${node.id}
                  node=${node}
                  selected=${column.selectedId === node.id}
                  depth=${column.depth}
                  state=${state}
                  dispatch=${dispatch}
                />
              `
            )}
      </div>
    </div>
  `;
}

function EmptyHint({ columnId }) {
  const hints = {
    "jira": "No Jira projects loaded — check your token.",
    "gitlab/review": "No MRs awaiting your review — relax 🌴",
    "gitlab/mine": "No open MRs from you yet.",
    "gitlab/merged": "Nothing merged in the last 14 days.",
    "claude": "No Claude sessions in the last 14 days.",
    "slack/dms": "No direct messages.",
    "slack/channels": "No channels yet.",
  };
  const text = hints[columnId] ?? "Nothing here.";
  return html`<div class="col-empty">${text}</div>`;
}

function ColumnRow({ node, selected, depth, state, dispatch }) {
  const sourceId = node.id.split("/")[0];
  const isLeaf = isLeafNode(node);
  const isPinned = state.pinned.has(node.id);
  const ancestorVisited = depth > 0 ? state.visitedAt[state.path[depth - 1]] ?? null : null;
  const unseen = useMemo(
    () => unseenCount(node, state.visitedAt, state.lastSeen, state.bootedAt, ancestorVisited),
    [node, state.visitedAt, state.lastSeen, state.bootedAt, ancestorVisited]
  );
  const isNew = isLeaf && isLeafNew(node, state.visitedAt, state.lastSeen, state.bootedAt);
  const mrTags = useMemo(
    () => (node.leaf?.kind === "gitlab"
      ? mrRowTags(node.leaf.mr, state.status?.gitlab?.currentUser ?? null)
      : []),
    [node.leaf, state.status?.gitlab?.currentUser]
  );

  const onClick = () => {
    if (node.status === "disabled") {
      dispatch({ type: "view", payload: "settings" });
      return;
    }
    dispatch({ type: "select", id: node.id, depth });
  };

  const onContextMenu = (e) => {
    e.preventDefault();
    dispatch({ type: "pin:toggle", id: node.id });
    dispatch({
      type: "toast:add",
      payload: { kind: "info", text: isPinned ? "Unpinned" : "Pinned to top" },
    });
  };

  const showRootIcon = depth === 0;
  const ago = node.updatedAt ? timeAgo(node.updatedAt) : "";
  const absoluteTime = node.updatedAt ? new Date(node.updatedAt).toLocaleString() : "";

  return html`
    <div
      class=${[
        "col-row",
        selected ? "selected" : "",
        isLeaf ? "leaf" : "",
        showRootIcon ? "root" : "",
        unseen > 0 ? "has-unseen" : "",
        isNew ? "is-new" : "",
        isPinned ? "is-pinned" : "",
        node.status === "waiting" ? "is-waiting" : "",
        node.status === "active" ? "is-active" : "",
        node.status === "error" ? "is-error" : "",
        node.status === "disabled" ? "is-disabled" : "",
        node.status === "idle" ? "is-idle" : "",
      ].filter(Boolean).join(" ")}
      role="option"
      aria-selected=${selected}
      tabindex=${selected ? "0" : "-1"}
      onclick=${onClick}
      oncontextmenu=${onContextMenu}
      data-tip=${absoluteTime || null}
    >
      ${showRootIcon
        ? html`<span class="row-glyph"><${Icon} name=${sourceIconFor(node.id)} size=${16} /></span>`
        : null}
      <div class="row-main">
        <div class="row-title">
          ${isPinned ? html`<span class="pin-mini" data-tip="Pinned"><${Icon} name="pin" size=${10} /></span>` : null}
          ${isNew ? html`<span class="new-pill">NEW</span>` : null}
          ${node.leaf?.kind === "jira" && node.leaf.issue.priority
            ? html`<${PriorityDot} priority=${node.leaf.issue.priority} />`
            : null}
          ${node.label}
        </div>
        ${mrTags.length > 0
          ? html`<div class="row-tags">
              ${mrTags.map((t) => html`<span class=${"row-tag " + t.cls} data-tip=${t.tip ?? null}>${t.label}</span>`)}
            </div>`
          : null}
        ${ago && isLeaf ? html`<div class="row-sub" data-tip=${absoluteTime}>${ago}</div>` : null}
        ${node.status === "waiting"
          ? html`<div class="row-sub waiting">${node.hint ?? "your turn"}</div>`
          : null}
        ${node.status === "active" && node.hint
          ? html`<div class="row-sub active">${node.hint}</div>`
          : null}
        ${node.status === "disabled"
          ? html`<div class="row-sub muted">${node.hint ?? "not connected"}</div>`
          : null}
        ${node.status === "idle"
          ? html`<div class="row-sub muted">${node.hint ?? "idle"}</div>`
          : null}
        ${node.status === "error"
          ? html`<div class="row-sub error">${node.hint ?? "error"}</div>`
          : null}
      </div>
      <div class="row-meta">
        ${unseen > 0 ? html`<span class="unseen-chip">${unseen}</span>` : null}
        ${!isLeaf && node.count > 0 && unseen === 0 ? html`<span class="count-chip">${node.count}</span>` : null}
        ${!isLeaf ? html`<span class="row-chev"><${Icon} name="chev" size=${12} /></span>` : null}
      </div>
    </div>
  `;
}

// Compact status tags rendered on MR rows in the list view.
// Returns [{label, cls, tip}] — empty when the MR isn't open or has nothing
// noteworthy. Order: review-requested → approved/awaiting → comments → pipeline.
function mrRowTags(mr, currentUser) {
  if (!mr) return [];
  const out = [];
  const isAuthor =
    currentUser && (mr.author?.username === currentUser.username || mr.author?.name === currentUser.name);
  const isReviewer =
    currentUser &&
    (mr.reviewers ?? []).some(
      (r) => r.username === currentUser.username || r.name === currentUser.name
    );
  const reviewers = mr.reviewers ?? [];
  const reviewerNames = reviewers.map((r) => r.name).filter(Boolean).join(", ");
  const approvedByCount = mr.approvedByCount ?? (mr.approvedBy?.length ?? 0);
  const approverNames = (mr.approvedBy ?? []).map((u) => u.name).filter(Boolean).join(", ");

  // Lifecycle tag: merged / closed (overrides the rest)
  if (mr.state === "merged") {
    out.push({ label: "✓ Merged", cls: "success", tip: "Merged" });
  } else if (mr.state === "closed") {
    out.push({ label: "Closed", cls: "muted", tip: "Closed without merging" });
  } else if (mr.state === "opened") {
    if (mr.draft) out.push({ label: "Draft", cls: "muted", tip: "Marked as draft" });

    // Review state — personal first, then generic
    if (isReviewer && !isAuthor && approvedByCount === 0) {
      out.push({ label: "Your review", cls: "accent", tip: "You're requested as a reviewer" });
    } else if (!isReviewer && reviewers.length > 0 && approvedByCount === 0) {
      out.push({
        label: "Review requested",
        cls: "accent",
        tip: reviewerNames ? `Reviewers: ${reviewerNames}` : "Reviewers requested",
      });
    }

    // Approvals
    if (mr.approvalsRequired > 0) {
      const got = mr.approvalsRequired - mr.approvalsLeft;
      if (mr.approvalsLeft === 0) {
        out.push({
          label: "✓ Approved",
          cls: "success",
          tip: approverNames ? `Approved by ${approverNames}` : "Fully approved",
        });
      } else if (got > 0) {
        out.push({
          label: `✓ ${got}/${mr.approvalsRequired}`,
          cls: "warn",
          tip: `${mr.approvalsLeft} approval${mr.approvalsLeft > 1 ? "s" : ""} left`,
        });
      }
    } else if (approvedByCount > 0) {
      out.push({
        label: "✓ Approved",
        cls: "success",
        tip: approverNames ? `Approved by ${approverNames}` : "Approved",
      });
    }
  }

  // Comments — relevant in any state
  if ((mr.userNotesCount ?? 0) > 0) {
    out.push({
      label: `💬 ${mr.userNotesCount}`,
      cls: "muted",
      tip: `${mr.userNotesCount} comment${mr.userNotesCount > 1 ? "s" : ""}`,
    });
  }

  // Pipeline / build status
  if (mr.pipeline?.status) {
    const s = mr.pipeline.status;
    if (s === "success") {
      out.push({ label: "build ✓", cls: "success", tip: "Pipeline passed" });
    } else if (s === "failed") {
      out.push({ label: "build ✗", cls: "danger", tip: "Pipeline failed" });
    } else if (s === "running") {
      out.push({ label: "build ▶", cls: "warn", tip: "Pipeline running" });
    } else if (s === "pending" || s === "created" || s === "manual" || s === "scheduled") {
      out.push({ label: `build ${s}`, cls: "warn", tip: `Pipeline ${s}` });
    } else if (s === "canceled" || s === "skipped") {
      out.push({ label: `build ${s}`, cls: "muted", tip: `Pipeline ${s}` });
    }
  }

  // Conflicts — only meaningful while opened
  if (mr.state === "opened" && mr.hasConflicts) {
    out.push({ label: "Conflicts", cls: "danger", tip: "Branch has conflicts with target" });
  }

  return out;
}

// Map a Jira priority name to {cls, glyph, label}. The glyph is a small
// inline-block character so it renders consistently without needing an SVG.
function priorityMeta(name) {
  const n = (name ?? "").trim().toLowerCase();
  if (n === "highest" || n === "blocker" || n === "p1")
    return { cls: "highest", glyph: "⏫", label: "Highest priority" };
  if (n === "high" || n === "critical" || n === "p2")
    return { cls: "high", glyph: "▲", label: "High priority" };
  if (n === "medium" || n === "major" || n === "normal" || n === "p3")
    return { cls: "medium", glyph: "▬", label: "Medium priority" };
  if (n === "low" || n === "minor" || n === "p4")
    return { cls: "low", glyph: "▼", label: "Low priority" };
  if (n === "lowest" || n === "trivial" || n === "p5")
    return { cls: "lowest", glyph: "⏬", label: "Lowest priority" };
  return { cls: "unknown", glyph: "•", label: name ?? "No priority" };
}

function PriorityDot({ priority }) {
  const meta = priorityMeta(priority);
  return html`
    <span
      class=${"priority-dot p-" + meta.cls}
      data-tip=${meta.label}
      aria-label=${meta.label}
    >${meta.glyph}</span>
  `;
}

function sourceIconFor(id) {
  const root = id.split("/")[0];
  if (root === "jira") return "jira";
  if (root === "gitlab") return "gitlab";
  if (root === "github") return "github";
  if (root === "mail") return "mail";
  if (root === "claude") return "claude";
  if (root === "slack") return "slack";
  return "task";
}

/* ───── Leaf column (rich detail card) ───── */

function LeafColumn({ node, state, dispatch }) {
  const leaf = node.leaf;
  if (!leaf) {
    return html`<div class="col leaf-col"><div class="col-empty">No detail</div></div>`;
  }
  const isNew = isLeafNew(node, state.visitedAt, state.lastSeen, state.bootedAt);
  let card;
  if (leaf.kind === "jira") card = html`<${JiraLeafCard} node=${node} state=${state} dispatch=${dispatch} />`;
  else if (leaf.kind === "gitlab") card = html`<${GitLabLeafCard} node=${node} state=${state} dispatch=${dispatch} />`;
  else if (leaf.kind === "github") card = html`<${GitHubLeafCard} node=${node} state=${state} dispatch=${dispatch} />`;
  else if (leaf.kind === "session") card = html`<${SessionLeafCard} node=${node} state=${state} dispatch=${dispatch} />`;
  else if (leaf.kind === "slack") card = html`<${SlackLeafCard} node=${node} state=${state} dispatch=${dispatch} />`;
  else if (leaf.kind === "mail") card = html`<${MailLeafCard} node=${node} state=${state} dispatch=${dispatch} />`;
  else card = html`<div class="col leaf-col"><div class="col-empty">Unknown</div></div>`;
  return html`<div class=${"leaf-host" + (isNew ? " is-leaf-new" : "")}>${card}</div>`;
}

function JiraLeafCard({ node, state, dispatch }) {
  const issue = node.leaf.issue;
  const linkedMrs = node.leaf.linkedMrs ?? [];
  const cols = state.boardConfig?.columns ?? [];
  const currentCol = node.leaf.columnId;
  const [busy, setBusy] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [commentsExpanded, setCommentsExpanded] = useState(false);
  const [composing, setComposing] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [activityOpen, setActivityOpen] = useState(false);
  const [branches, setBranches] = useState(null);

  // When the ticket has no linked MRs, look up matching GitLab branches so we
  // can at least show that work has started.
  useEffect(() => {
    if (linkedMrs.length > 0) { setBranches(null); return; }
    let cancelled = false;
    fetch("/api/jira/branches?key=" + encodeURIComponent(issue.key))
      .then((r) => r.json())
      .then((data) => { if (!cancelled) setBranches(Array.isArray(data?.branches) ? data.branches : []); })
      .catch(() => { if (!cancelled) setBranches([]); });
    return () => { cancelled = true; };
  }, [issue.key, linkedMrs.length]);

  const postComment = async () => {
    if (!commentText.trim()) return;
    setBusy(true);
    try {
      const res = await fetch("/api/jira/comment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: issue.key, body: commentText.trim() }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
      dispatch({ type: "toast:add", payload: { kind: "success", text: "Comment posted" } });
      setComposing(false);
      setCommentText("");
    } catch (err) {
      dispatch({ type: "toast:add", payload: { kind: "err", text: `Post failed: ${err.message}` } });
    } finally {
      setBusy(false);
    }
  };

  const move = async (columnId) => {
    setBusy(true);
    dispatch({ type: "optimistic:move", key: issue.key, targetColumn: columnId });
    dispatch({ type: "toast:add", payload: { kind: "info", text: `Moving ${issue.key}…` } });
    try {
      const res = await fetch("/api/jira/transition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: issue.key, targetColumn: columnId }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
      dispatch({ type: "toast:add", payload: { kind: "success", text: `${issue.key} moved` } });
    } catch (err) {
      dispatch({ type: "optimistic:clear", key: issue.key });
      dispatch({ type: "toast:add", payload: { kind: "err", text: `Move failed: ${err.message}` } });
    } finally {
      setBusy(false);
    }
  };

  const colorMap = {
    "blue-gray": "accent",
    yellow: "warn",
    green: "success",
    "warm-red": "danger",
    "medium-gray": "muted",
  };
  const stColor = colorMap[issue.status.color] ?? "muted";
  const desc = issue.description ?? "";
  const descLong = desc.length > 280;
  const descShown = descExpanded || !descLong ? desc : desc.slice(0, 280) + "…";
  const allComments = issue.comments ?? [];
  const visibleComments = commentsExpanded ? allComments : allComments.slice(-3);

  return html`
    <div class="col leaf-col">
      <div class="leaf-card">
        <div class="leaf-key">
          <span class="key-mono" onclick=${() => navigator.clipboard?.writeText(issue.key)} data-tip="Copy">
            ${issue.key} <${Icon} name="copy" size=${10} />
          </span>
          <span class="leaf-status pill ${stColor}">
            <span class="orb"></span>${issue.status.name}
          </span>
        </div>
        <h2 class="leaf-title">${issue.summary}</h2>
        <div class="leaf-meta">
          ${issue.priority ? html`<span class="pill muted">${issue.priority}</span>` : null}
          ${issue.issueType ? html`<span class="pill muted">${issue.issueType}</span>` : null}
          ${issue.assignee
            ? html`<span class="muted">→ ${issue.assignee.displayName}</span>`
            : null}
          <span class="muted">updated ${timeAgo(issue.updated)}</span>
        </div>
        ${desc
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">Description</div>
                <div class="leaf-body">${descShown}</div>
                ${descLong
                  ? html`<button
                      class="link-btn"
                      onclick=${() => setDescExpanded(!descExpanded)}
                    >${descExpanded ? "Show less" : `Show full (${desc.length.toLocaleString()} chars)`}</button>`
                  : null}
              </div>
            `
          : null}
        <div class="leaf-section">
          <div class="leaf-section-title">Related work</div>
          <${CrossSourceGraph}
            node=${node}
            snapshot=${state.snapshot}
            navigate=${(view, path) => navigateToPath(dispatch, view, path)}
          />
        </div>
        <${AttachmentGallery} attachments=${issue.attachments} />
        ${linkedMrs.length === 0 && branches && branches.length > 0
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">
                  Branch (no MR yet)
                  ${branches.length > 1 ? html`<span style="font-weight:400;text-transform:none;letter-spacing:0;color:var(--text-3);font-size:11px;margin-left:6px;">${branches.length} matches</span>` : null}
                </div>
                <div class="linked-list">
                  ${branches.map(
                    (b) => html`
                      <div
                        class="linked-row clickable"
                        role="button"
                        tabindex="0"
                        onclick=${() => window.open(b.webUrl, "_blank")}
                        onkeydown=${(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); window.open(b.webUrl, "_blank"); } }}
                        data-tip="No MR yet — opens branch in GitLab"
                      >
                        <span class="key-mono"><${Icon} name="branch" size=${10} /> ${b.name}</span>
                        <span class="linked-title">${b.projectPath}</span>
                        ${b.commitShort ? html`<span class="pill muted">${b.commitShort}</span>` : null}
                        ${b.lastCommitAt ? html`<span class="muted" style="font-size:11px;">${timeAgo(b.lastCommitAt)}</span>` : null}
                      </div>
                    `
                  )}
                </div>
              </div>
            `
          : null}
        ${linkedMrs.length > 0
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">Linked merge requests (${linkedMrs.length})</div>
                <div class="linked-list">
                  ${linkedMrs.map(
                    (mr) => html`
                      <div
                        class="linked-row clickable"
                        role="button"
                        tabindex="0"
                        onclick=${() => openInCockpit(state, dispatch, { kind: "gitlab", projectId: mr.projectId, iid: mr.iid }, mr.webUrl)}
                        onkeydown=${(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openInCockpit(state, dispatch, { kind: "gitlab", projectId: mr.projectId, iid: mr.iid }, mr.webUrl); } }}
                        data-tip="Open MR card in cockpit"
                      >
                        <span class="key-mono">!${mr.iid}</span>
                        <span class="linked-title">${mr.title}</span>
                        <span class="pill ${mrStateClass(mr)}">
                          <span class="orb"></span>${mr.state}${mr.draft ? " · draft" : ""}
                        </span>
                        ${mr.pipeline
                          ? html`<span class=${"pill " + pipelinePillClass(mr.pipeline.status)}>
                              <span class="orb"></span>${mr.pipeline.status}
                            </span>`
                          : null}
                      </div>
                    `
                  )}
                </div>
              </div>
            `
          : null}
        ${allComments.length > 0
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">
                  Comments (${allComments.length})
                  ${allComments.length > 3
                    ? html`<button
                        class="link-btn inline"
                        onclick=${() => setCommentsExpanded(!commentsExpanded)}
                      >${commentsExpanded ? "Show last 3" : `Show all ${allComments.length}`}</button>`
                    : null}
                </div>
                <div class="comments-list">
                  ${visibleComments.map(
                    (c) => html`
                      <div class="leaf-comment">
                        <div class="comment-head">
                          <strong>${c.author}</strong>
                          <span class="muted">${timeAgo(c.created)}</span>
                        </div>
                        <div class="comment-body">${c.body}</div>
                      </div>
                    `
                  )}
                </div>
              </div>
            `
          : null}
        ${composing
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">New comment</div>
                <textarea
                  class="comment-input"
                  rows="3"
                  value=${commentText}
                  oninput=${(e) => setCommentText(e.currentTarget.value)}
                  placeholder="Write a comment…"
                ></textarea>
                <div class="leaf-actions" style="margin-top:8px;">
                  <button onclick=${() => { setComposing(false); setCommentText(""); }}>Cancel</button>
                  <button class="primary" disabled=${busy || !commentText.trim()} onclick=${postComment}>
                    <${Icon} name="send" size=${12} /> Post comment
                  </button>
                </div>
              </div>
            `
          : html`
              <div class="leaf-actions">
                <button onclick=${() => setComposing(true)}>💬 Add comment</button>
              </div>
            `}
        <div class="leaf-section">
          <div class="leaf-section-title">Move to</div>
          <div class="leaf-actions wrap">
            ${cols.map(
              (c) => html`
                <button
                  class=${"action " + (c.id === currentCol ? "current" : "")}
                  disabled=${c.id === currentCol || busy}
                  onclick=${() => move(c.id)}
                >${c.label}</button>
              `
            )}
          </div>
        </div>
        <div class="leaf-section">
          <div class="leaf-actions">
            <a href=${issue.url} target="_blank" rel="noreferrer">
              <button class="primary"><${Icon} name="ext" size=${12} /> Open in Jira</button>
            </a>
            <button
              class=${activityOpen ? "primary" : ""}
              onclick=${() => setActivityOpen(!activityOpen)}
              aria-expanded=${activityOpen}
              aria-controls=${`activity-${issue.key}`}
            >
              📜 ${activityOpen ? "Hide activity" : "Activity"}
            </button>
          </div>
        </div>
        ${activityOpen
          ? html`<${JiraActivityTimeline} issueKey=${issue.key} onClose=${() => setActivityOpen(false)} />`
          : null}
      </div>
    </div>
  `;
}

function mrStateClass(mr) {
  if (mr.state === "merged") return "success";
  if (mr.state === "closed") return "muted";
  if (mr.draft) return "warn";
  return "accent";
}

function jiraStatusPillClass(color) {
  if (color === "green") return "success";
  if (color === "yellow") return "warn";
  if (color === "warm-red") return "danger";
  if (color === "blue-gray") return "accent";
  return "muted";
}

function flattenDiscussions(discussions) {
  const out = [];
  for (const d of discussions) {
    for (const n of d.notes ?? []) out.push(n);
  }
  out.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  return out;
}

function reviewStateOf(mr, currentUser) {
  if (mr.state === "merged") return { label: "Merged", cls: "success" };
  if (mr.state === "closed") return { label: "Closed", cls: "muted" };
  if (mr.draft) return { label: "Draft", cls: "warn" };

  const isAuthor =
    currentUser &&
    (mr.author?.username === currentUser.username || mr.author?.name === currentUser.name);
  const reviewers = mr.reviewers ?? [];
  const meAsReviewer =
    currentUser &&
    reviewers.some((r) => r.username === currentUser.username || r.name === currentUser.name);
  const approvedBy = mr.approvedBy ?? [];
  const approvedByCount = mr.approvedByCount ?? approvedBy.length ?? 0;

  // Project enforces approvals
  if (mr.approvalsRequired > 0) {
    if (mr.approvalsLeft === 0) {
      return { label: "Approved · ready to merge", cls: "success" };
    }
    if (meAsReviewer) return { label: "Your review requested", cls: "accent" };
    return {
      label: `Awaiting ${mr.approvalsLeft} approval${mr.approvalsLeft > 1 ? "s" : ""}`,
      cls: "warn",
    };
  }

  // No approval rules — but someone clicked Approve (Free tier behaviour)
  if (approvedByCount > 0) {
    const names = approvedBy.map((u) => u.name).filter(Boolean).join(", ");
    return {
      label: names ? `Approved by ${names}` : "Approved",
      cls: "success",
    };
  }

  // No approval rules and no approvers — fall back to reviewer assignment
  if (reviewers.length > 0) {
    if (meAsReviewer) return { label: "Your review requested", cls: "accent" };
    if (isAuthor) {
      const names = reviewers.map((r) => r.name).join(", ");
      return { label: `Awaiting review from ${names}`, cls: "warn" };
    }
    return { label: "Review requested", cls: "warn" };
  }

  return { label: "Ready to merge", cls: "success" };
}

function GitLabLeafCard({ node, state, dispatch }) {
  const mr = node.leaf.mr;
  const linkedIssue = node.leaf.linkedIssue;
  const review = reviewStateOf(mr, state.status?.gitlab?.currentUser);
  const [busy, setBusy] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [descExpanded, setDescExpanded] = useState(false);
  const [discussions, setDiscussions] = useState(null);
  const [loadingDiscussions, setLoadingDiscussions] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [requestingReview, setRequestingReview] = useState(false);
  const [reviewerInput, setReviewerInput] = useState("");
  const [pickedReviewers, setPickedReviewers] = useState([]); // [{id, username, name}]
  const [suggestions, setSuggestions] = useState([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const searchTimer = useRef(null);

  useEffect(() => {
    if (!requestingReview) return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (!reviewerInput.trim()) {
      setSuggestions([]);
      return;
    }
    searchTimer.current = setTimeout(async () => {
      setSearchingUsers(true);
      try {
        const res = await fetch(
          `/api/gitlab/users/search?q=${encodeURIComponent(reviewerInput)}&projectId=${mr.projectId}`
        );
        const data = await res.json();
        if (Array.isArray(data)) {
          const pickedIds = new Set(pickedReviewers.map((p) => p.id));
          setSuggestions(data.filter((u) => !pickedIds.has(u.id)));
        }
      } catch {} finally {
        setSearchingUsers(false);
      }
    }, 200);
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, [reviewerInput, requestingReview, pickedReviewers]);

  const addReviewer = (u) => {
    setPickedReviewers([...pickedReviewers, u]);
    setReviewerInput("");
    setSuggestions([]);
  };

  const removeReviewer = (id) => {
    setPickedReviewers(pickedReviewers.filter((p) => p.id !== id));
  };

  const requestReview = async () => {
    if (pickedReviewers.length === 0) return;
    setBusy(true);
    try {
      const res = await fetch("/api/gitlab/request-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: mr.projectId,
          iid: mr.iid,
          reviewers: pickedReviewers.map((p) => p.username),
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
      const names = (data.resolved ?? []).map((r) => r.name).join(", ");
      dispatch({ type: "toast:add", payload: { kind: "success", text: `Review requested from ${names}` } });
      setRequestingReview(false);
      setReviewerInput("");
      setPickedReviewers([]);
      setSuggestions([]);
    } catch (err) {
      dispatch({ type: "toast:add", payload: { kind: "err", text: `Request failed: ${err.message}` } });
    } finally {
      setBusy(false);
    }
  };

  const loadAllDiscussions = async () => {
    if (discussions) {
      setDiscussions(null);
      return;
    }
    setLoadingDiscussions(true);
    try {
      const res = await fetch(`/api/gitlab/discussions?projectId=${mr.projectId}&iid=${mr.iid}`);
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
      setDiscussions(data);
    } catch (err) {
      dispatch({ type: "toast:add", payload: { kind: "err", text: `Failed to load: ${err.message}` } });
    } finally {
      setLoadingDiscussions(false);
    }
  };

  const callMr = async (action, label, body) => {
    setBusy(true);
    dispatch({ type: "toast:add", payload: { kind: "info", text: `${label}…` } });
    try {
      const res = await fetch(`/api/gitlab/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: mr.projectId, iid: mr.iid, ...(body ?? {}) }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
      dispatch({ type: "toast:add", payload: { kind: "success", text: `${label} ✓` } });
    } catch (err) {
      dispatch({ type: "toast:add", payload: { kind: "err", text: `${label} failed: ${err.message}` } });
    } finally {
      setBusy(false);
    }
  };

  const reason = mergeBlockedReason(mr);
  const pipelineColor = pipelinePillClass(mr.pipeline?.status);

  return html`
    <div class="col leaf-col">
      <div class="leaf-card">
        <div class="leaf-key">
          <span class="key-mono">${mr.projectPath}!${mr.iid}</span>
          <span class=${"pill " + review.cls}><span class="orb"></span>${review.label}</span>
          ${mr.approvalsRequired
            ? html`<span class=${"pill " + (mr.approvalsLeft === 0 ? "success" : "warn")}>
                ✓ ${mr.approvalsRequired - mr.approvalsLeft}/${mr.approvalsRequired}
              </span>`
            : (mr.approvedByCount ?? 0) > 0
              ? html`<span class="pill success" data-tip=${(mr.approvedBy ?? []).map((u) => u.name).filter(Boolean).join(", ") || null}>
                  ✓ Approved
                </span>`
              : null}
          ${mr.userNotesCount
            ? html`<span class="pill muted">
                💬 ${mr.userNotesCount} comment${mr.userNotesCount > 1 ? "s" : ""}
              </span>`
            : null}
          ${mr.pipeline
            ? html`<span class=${"pill " + pipelinePillClass(mr.pipeline.status)}>
                <span class="orb"></span>${mr.pipeline.status}
              </span>`
            : null}
        </div>
        ${(() => {
          const related = state.notifications.filter(
            (n) => !n.readAt && n.ref?.kind === "gitlab" && n.ref.projectId === mr.projectId && n.ref.iid === mr.iid
          );
          if (related.length === 0) return null;
          return html`
            <div class="mr-notifications">
              <div class="mr-notif-head">
                <span class="bell-badge inline" style="background:var(--accent);">${related.length}</span>
                Recent activity
              </div>
              ${related.slice(0, 5).map(
                (n) => html`
                  <div class="mr-notif-row">
                    <span class="mr-notif-title">${n.title}</span>
                    ${n.detail ? html`<span class="mr-notif-detail">${n.detail.slice(0, 80)}</span>` : null}
                    <span class="mr-notif-time">${timeAgo(n.createdAt)}</span>
                  </div>
                `
              )}
            </div>
          `;
        })()}
        <h2 class="leaf-title">${mr.title}</h2>
        <div class="leaf-meta">
          ${mr.pipeline
            ? html`<span class=${"pill " + pipelineColor}>
                <span class="orb"></span>${mr.pipeline.status}
              </span>`
            : null}
          ${mr.approvalsRequired
            ? html`<span class=${"pill " + (mr.approvalsLeft === 0 ? "success" : "muted")}>
                approvals ${mr.approvalsRequired - mr.approvalsLeft}/${mr.approvalsRequired}
              </span>`
            : null}
          <span class="muted">${mr.sourceBranch} → ${mr.targetBranch}</span>
          <span class="muted">${timeAgo(mr.updatedAt)}</span>
        </div>
        <div class="leaf-section">
          <div class="leaf-section-title">Related work</div>
          <${CrossSourceGraph}
            node=${node}
            snapshot=${state.snapshot}
            navigate=${(view, path) => navigateToPath(dispatch, view, path)}
          />
        </div>
        ${linkedIssue
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">Linked Jira ticket</div>
                <div
                  class="linked-row clickable"
                  role="button"
                  tabindex="0"
                  onclick=${() => openInCockpit(state, dispatch, { kind: "jira", key: linkedIssue.key }, linkedIssue.url)}
                  onkeydown=${(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openInCockpit(state, dispatch, { kind: "jira", key: linkedIssue.key }, linkedIssue.url); } }}
                  data-tip="Open ticket card in cockpit"
                >
                  <span class="key-mono">${linkedIssue.key}</span>
                  <span class="linked-title">${linkedIssue.summary}</span>
                  <span class="pill ${jiraStatusPillClass(linkedIssue.status.color)}">
                    <span class="orb"></span>${linkedIssue.status.name}
                  </span>
                </div>
              </div>
            `
          : null}
        ${mr.description
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">Description</div>
                <div class="leaf-body">${descExpanded || mr.description.length <= 280 ? mr.description : mr.description.slice(0, 280) + "…"}</div>
                ${mr.description.length > 280
                  ? html`<button class="link-btn" onclick=${() => setDescExpanded(!descExpanded)}>
                      ${descExpanded ? "Show less" : `Show full (${mr.description.length.toLocaleString()} chars)`}
                    </button>`
                  : null}
              </div>
            `
          : null}
        ${discussions
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">
                  All discussions (${discussions.length})
                  <button class="link-btn inline" onclick=${loadAllDiscussions}>Hide</button>
                </div>
                <div class="comments-list">
                  ${flattenDiscussions(discussions).map(
                    (n) => html`
                      <div class="leaf-comment">
                        <div class="comment-head">
                          <strong>${n.author?.name ?? n.author?.username ?? "?"}</strong>
                          <span class="muted">${timeAgo(n.created_at)}</span>
                          ${n.system ? html`<span class="pill muted">system</span>` : null}
                        </div>
                        <div class="comment-body">${n.body}</div>
                      </div>
                    `
                  )}
                </div>
              </div>
            `
          : mr.lastDiscussion
            ? html`
                <div class="leaf-section">
                  <div class="leaf-section-title">
                    Latest discussion
                    <button class="link-btn inline" disabled=${loadingDiscussions} onclick=${loadAllDiscussions}>
                      ${loadingDiscussions ? "Loading…" : "Show all"}
                    </button>
                  </div>
                  <div class="leaf-comment">
                    <strong>${mr.lastDiscussion.author}:</strong> ${mr.lastDiscussion.body}
                  </div>
                </div>
              `
            : null}
        <div class="leaf-section">
          <div class="leaf-actions wrap">
            ${mr.approvalsLeft > 0
              ? html`<button class="action" disabled=${busy} onclick=${() => callMr("approve", "Approve")}>
                  <${Icon} name="check" size=${12} /> Approve
                </button>`
              : html`<button class="action" disabled=${busy} onclick=${() => callMr("unapprove", "Unapprove")}>
                  <${Icon} name="x" size=${12} /> Unapprove
                </button>`}
            ${mr.hasConflicts
              ? html`<button
                  class="action danger"
                  data-tip="Open in GitLab to resolve"
                  onclick=${() => window.open(mr.webUrl, "_blank")}
                >
                  <${Icon} name="alert" size=${12} /> Resolve conflicts
                </button>`
              : html`<button
                  class="action ${reason ? "" : "primary"}"
                  disabled=${busy || !!reason}
                  data-tip=${reason ? `Cannot merge: ${reason}` : null}
                  onclick=${() => callMr("merge", "Merge")}
                >
                  <${Icon} name="arrowRight" size=${12} /> Merge
                </button>`}
            <button class="action" disabled=${busy} onclick=${() => callMr("rebase", "Rebase")}>
              <${Icon} name="loader" size=${12} /> Rebase
            </button>
            ${commenting
              ? null
              : html`<button class="action" onclick=${() => setCommenting(true)}>
                  💬 Comment
                </button>`}
            ${requestingReview
              ? null
              : html`<button class="action" onclick=${() => setRequestingReview(true)}>
                  👁 Request review
                </button>`}
          </div>
          ${(mr.reviewers?.length ?? 0) > 0 || (mr.assignees?.length ?? 0) > 0
            ? html`
                <div class="reviewers-row">
                  ${mr.assignees?.length
                    ? html`<span class="reviewers-label">Assignees:</span>
                        ${mr.assignees.map((a) => html`<span class="pill muted">${a.name}</span>`)}`
                    : null}
                  ${mr.reviewers?.length
                    ? html`<span class="reviewers-label">Reviewers:</span>
                        ${mr.reviewers.map((r) => html`<span class="pill accent">${r.name}</span>`)}`
                    : null}
                </div>
              `
            : null}
        </div>
        ${requestingReview
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">Request review from</div>
                ${pickedReviewers.length > 0
                  ? html`
                      <div class="picked-reviewers">
                        ${pickedReviewers.map(
                          (p) => html`
                            <span class="reviewer-chip">
                              <span>${p.name}</span>
                              <button
                                class="chip-x"
                                onclick=${() => removeReviewer(p.id)}
                              >×</button>
                            </span>
                          `
                        )}
                      </div>
                    `
                  : null}
                <div class="reviewer-search">
                  <input
                    class="comment-input"
                    type="text"
                    value=${reviewerInput}
                    oninput=${(e) => setReviewerInput(e.currentTarget.value)}
                    placeholder="Type a name or username…"
                    autofocus
                  />
                  ${suggestions.length > 0
                    ? html`
                        <div class="suggestion-list">
                          ${suggestions.map(
                            (u) => html`
                              <div class="suggestion-row" onclick=${() => addReviewer(u)}>
                                ${u.avatarUrl
                                  ? html`<img src=${u.avatarUrl} class="sug-avatar" />`
                                  : html`<div class="sug-avatar placeholder">${(u.name?.[0] ?? "?").toUpperCase()}</div>`}
                                <div class="sug-text">
                                  <div class="sug-name">${u.name}</div>
                                  <div class="sug-username">@${u.username}</div>
                                </div>
                              </div>
                            `
                          )}
                        </div>
                      `
                    : reviewerInput.trim() && !searchingUsers
                      ? html`<div class="suggestion-empty">No matches in this project</div>`
                      : null}
                </div>
                <div class="leaf-actions" style="margin-top:8px;">
                  <button onclick=${() => {
                    setRequestingReview(false);
                    setReviewerInput("");
                    setPickedReviewers([]);
                    setSuggestions([]);
                  }}>Cancel</button>
                  <button
                    class="primary"
                    disabled=${busy || pickedReviewers.length === 0}
                    onclick=${requestReview}
                  >
                    <${Icon} name="send" size=${12} />
                    Request review${pickedReviewers.length > 0 ? ` from ${pickedReviewers.length}` : ""}
                  </button>
                </div>
              </div>
            `
          : null}
        ${commenting
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">New comment</div>
                <textarea
                  class="comment-input"
                  rows="3"
                  value=${commentText}
                  oninput=${(e) => setCommentText(e.currentTarget.value)}
                  placeholder="Write a comment…"
                ></textarea>
                <div class="leaf-actions" style="margin-top:8px;">
                  <button onclick=${() => { setCommenting(false); setCommentText(""); }}>Cancel</button>
                  <button
                    class="primary"
                    disabled=${busy || !commentText.trim()}
                    onclick=${async () => {
                      await callMr("comment", "Comment", { body: commentText.trim() });
                      setCommenting(false);
                      setCommentText("");
                    }}
                  ><${Icon} name="send" size=${12} /> Send</button>
                </div>
              </div>
            `
          : null}
        <div class="leaf-section">
          <div class="leaf-actions">
            <a href=${mr.webUrl} target="_blank" rel="noreferrer">
              <button class="primary"><${Icon} name="ext" size=${12} /> Open in GitLab</button>
            </a>
            <button
              class=${activityOpen ? "primary" : ""}
              onclick=${() => setActivityOpen(!activityOpen)}
              aria-expanded=${activityOpen}
            >
              📜 ${activityOpen ? "Hide activity" : "Activity"}
            </button>
          </div>
        </div>
        ${activityOpen
          ? html`<${GitLabActivityTimeline}
              projectId=${mr.projectId}
              iid=${mr.iid}
              onClose=${() => setActivityOpen(false)}
            />`
          : null}
      </div>
    </div>
  `;
}

function GitHubLeafCard({ node, state, dispatch }) {
  const leaf = node.leaf;
  const isPR = leaf.subKind === "pr";
  const item = isPR ? leaf.pr : leaf.issue;
  if (!item) {
    return html`<div class="col leaf-col"><div class="col-empty">No detail</div></div>`;
  }
  const [busy, setBusy] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [composing, setComposing] = useState(false);

  const callAction = async (action, label, body) => {
    setBusy(true);
    dispatch({ type: "toast:add", payload: { kind: "info", text: `${label}…` } });
    try {
      const res = await fetch(`/api/github/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoFullName: item.repoFullName, number: item.number, ...(body ?? {}) }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
      dispatch({ type: "toast:add", payload: { kind: "success", text: `${label} ✓` } });
    } catch (err) {
      dispatch({ type: "toast:add", payload: { kind: "err", text: `${label} failed: ${err.message}` } });
    } finally {
      setBusy(false);
    }
  };

  if (!isPR) {
    return html`
      <div class="col leaf-col">
        <div class="leaf-card">
          <div class="leaf-key">
            <span class="key-mono">${item.repoFullName}#${item.number}</span>
            <span class=${"pill " + (item.state === "open" ? "accent" : "muted")}>
              <span class="orb"></span>${item.state}
            </span>
            ${item.labels?.slice(0, 4).map((l) => html`<span class="pill muted">${l}</span>`)}
          </div>
          <h2 class="leaf-title">${item.title}</h2>
          <div class="leaf-meta">
            <span class="muted">opened by ${item.author.login}</span>
            <span class="muted">${timeAgo(item.updatedAt)}</span>
            ${item.commentCount > 0 ? html`<span class="pill muted">💬 ${item.commentCount}</span>` : null}
          </div>
          ${item.body
            ? html`<div class="leaf-section"><div class="leaf-section-title">Description</div><div class="leaf-body">${item.body.slice(0, 1000)}${item.body.length > 1000 ? "…" : ""}</div></div>`
            : null}
          <div class="leaf-section">
            <div class="leaf-actions">
              <a href=${item.url} target="_blank" rel="noreferrer">
                <button class="primary"><${Icon} name="ext" size=${12} /> Open in GitHub</button>
              </a>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // PR
  const reviewBadge =
    item.reviewDecision === "APPROVED" ? { label: "Approved", cls: "success" } :
    item.reviewDecision === "CHANGES_REQUESTED" ? { label: "Changes requested", cls: "danger" } :
    item.draft ? { label: "Draft", cls: "warn" } :
    { label: item.state === "merged" ? "Merged" : item.state === "closed" ? "Closed" : "Open", cls: item.state === "merged" ? "success" : item.state === "closed" ? "muted" : "accent" };

  const checkPill =
    item.checkStatus === "success" ? { label: "checks passing", cls: "success" } :
    item.checkStatus === "failure" ? { label: "checks failing", cls: "danger" } :
    item.checkStatus === "pending" ? { label: "checks running", cls: "warn" } :
    null;

  return html`
    <div class="col leaf-col">
      <div class="leaf-card">
        <div class="leaf-key">
          <span class="key-mono">${item.repoFullName}#${item.number}</span>
          <span class=${"pill " + reviewBadge.cls}><span class="orb"></span>${reviewBadge.label}</span>
          ${checkPill ? html`<span class=${"pill " + checkPill.cls}><span class="orb"></span>${checkPill.label}</span>` : null}
          ${item.commentCount > 0 ? html`<span class="pill muted">💬 ${item.commentCount}</span>` : null}
        </div>
        <h2 class="leaf-title">${item.title}</h2>
        <div class="leaf-meta">
          <span class="muted">${item.sourceBranch} → ${item.targetBranch}</span>
          <span class="muted">by ${item.author.login}</span>
          <span class="muted">${timeAgo(item.updatedAt)}</span>
        </div>
        ${item.body
          ? html`<div class="leaf-section"><div class="leaf-section-title">Description</div><div class="leaf-body">${item.body.slice(0, 1000)}${item.body.length > 1000 ? "…" : ""}</div></div>`
          : null}
        <div class="leaf-section">
          <div class="leaf-actions wrap">
            ${item.reviewDecision !== "APPROVED" && item.state === "open"
              ? html`<button class="action" disabled=${busy} onclick=${() => callAction("approve", "Approve")}>
                  <${Icon} name="check" size=${12} /> Approve
                </button>`
              : null}
            <button
              class=${"action " + (item.state === "open" && !item.draft ? "primary" : "")}
              disabled=${busy || item.state !== "open" || item.draft}
              onclick=${() => callAction("merge", "Merge")}
            >
              <${Icon} name="arrowRight" size=${12} /> Squash & merge
            </button>
            ${composing
              ? null
              : html`<button class="action" onclick=${() => setComposing(true)}>💬 Comment</button>`}
          </div>
        </div>
        ${composing
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">New comment</div>
                <textarea
                  class="comment-input"
                  rows="3"
                  value=${commentText}
                  oninput=${(e) => setCommentText(e.currentTarget.value)}
                  placeholder="Write a comment…"
                ></textarea>
                <div class="leaf-actions" style="margin-top:8px;">
                  <button onclick=${() => { setComposing(false); setCommentText(""); }}>Cancel</button>
                  <button
                    class="primary"
                    disabled=${busy || !commentText.trim()}
                    onclick=${async () => {
                      await callAction("comment", "Comment", { body: commentText.trim() });
                      setComposing(false);
                      setCommentText("");
                    }}
                  ><${Icon} name="send" size=${12} /> Send</button>
                </div>
              </div>
            `
          : null}
        <div class="leaf-section">
          <div class="leaf-actions">
            <a href=${item.url} target="_blank" rel="noreferrer">
              <button class="primary"><${Icon} name="ext" size=${12} /> Open in GitHub</button>
            </a>
          </div>
        </div>
      </div>
    </div>
  `;
}

function MailLeafCard({ node, state, dispatch }) {
  const m = node.leaf.mail;
  return html`
    <div class="col leaf-col">
      <div class="leaf-card">
        <div class="leaf-key">
          <span class="key-mono">${m.folder}</span>
          ${m.unread ? html`<span class="pill accent"><span class="orb"></span>unread</span>` : html`<span class="pill muted">read</span>`}
        </div>
        <h2 class="leaf-title">${m.subject || "(no subject)"}</h2>
        <div class="leaf-meta">
          <span class="muted">from <strong>${m.from}</strong> &lt;${m.fromAddress}&gt;</span>
          <span class="muted">${timeAgo(m.date)}</span>
        </div>
        <div class="leaf-section">
          <div class="leaf-actions">
            ${m.url
              ? html`<a href=${m.url} target="_blank" rel="noreferrer"><button class="primary"><${Icon} name="ext" size=${12} /> Open in Gmail</button></a>`
              : html`<span class="muted-italic">Direct link not available for this provider — open your mail client.</span>`}
          </div>
        </div>
      </div>
    </div>
  `;
}

function pipelinePillClass(status) {
  if (!status) return "muted";
  if (status === "success") return "success";
  if (status === "failed") return "danger";
  if (status === "running" || status === "pending" || status === "manual") return "warn";
  return "muted";
}

function mergeBlockedReason(mr) {
  if (mr.draft) return "draft";
  if (mr.state !== "opened") return mr.state;
  if (mr.hasConflicts) return "conflicts with target";
  if (mr.approvalsLeft > 0) return `${mr.approvalsLeft} approval${mr.approvalsLeft > 1 ? "s" : ""} missing`;
  if (mr.pipeline?.status === "running" || mr.pipeline?.status === "pending" || mr.pipeline?.status === "created")
    return `pipeline ${mr.pipeline.status}`;
  if (mr.pipeline?.status === "failed") return "pipeline failed";
  return null;
}

function SessionLeafCard({ node, state, dispatch }) {
  const session = node.leaf.session;
  const cmd = `cd ${session.cwd} && claude --resume ${session.sessionId}`;
  const copy = (text) => {
    navigator.clipboard?.writeText(text);
    dispatch({ type: "toast:add", payload: { kind: "info", text: "Copied" } });
  };
  const sessionState = session.state ?? "idle";
  const isOnline =
    sessionState === "working" ||
    sessionState === "waiting_tool" ||
    sessionState === "waiting_prompt" ||
    sessionState === "active";
  const stateLabel = {
    waiting_tool: "⚠ Waiting for tool permission",
    waiting_prompt: "✓ Done — your turn",
    working: "💭 Thinking…",
    active: "● Active",
    idle: "Idle",
  }[sessionState];
  const pillClass =
    sessionState === "waiting_tool"
      ? "pill warn"
      : sessionState === "working"
        ? "pill thinking"
        : sessionState === "waiting_prompt"
          ? "pill ok"
          : sessionState === "active"
            ? "pill accent"
            : null;

  return html`
    <div class="col leaf-col">
      <div class="leaf-card ${isOnline ? `leaf-card-online state-${sessionState}` : ""}">
        <div class="leaf-key">
          ${session.branch
            ? html`<span class="key-mono"><${Icon} name="branch" size=${10} /> ${session.branch}</span>`
            : null}
          ${pillClass
            ? html`<span class=${pillClass}><span class="orb"></span>${stateLabel}</span>`
            : null}
        </div>
        <h2 class="leaf-title">${session.project}</h2>
        <div class="leaf-meta">
          ${session.model ? html`<span class="pill muted">${session.model}</span>` : null}
          <span class="muted">${session.messageCount} msgs</span>
          <span class="muted">${timeAgo(session.lastAt)}</span>
        </div>
        ${session.lastPrompt || session.firstPrompt
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">Latest prompt</div>
                <div class="leaf-body">${session.lastPrompt || session.firstPrompt}</div>
              </div>
            `
          : null}
        <div class="leaf-section">
          <div class="leaf-section-title">Related work</div>
          <${CrossSourceGraph}
            node=${node}
            snapshot=${state.snapshot}
            navigate=${(view, path) => navigateToPath(dispatch, view, path)}
          />
        </div>
        ${session.ticketRefs?.length || session.mrRefs?.length
          ? html`
              <div class="leaf-section">
                <div class="leaf-section-title">References</div>
                <div class="leaf-meta wrap">
                  ${session.ticketRefs.map(
                    (t) => html`
                      <button
                        class="pill accent pill-btn"
                        onclick=${() => openInCockpit(state, dispatch, { kind: "jira", key: t }, null)}
                        data-tip="Open ticket in cockpit"
                      >${t}</button>
                    `
                  )}
                  ${session.mrRefs.map(
                    (m) => {
                      const goto = () => {
                        if (!state.snapshot) {
                          window.open(m.url, "_blank");
                          return;
                        }
                        const id = nodeIdForGitLabIidLoose(state.snapshot.roots, m.iid);
                        if (id) {
                          const path = pathFromNodeId(state.snapshot.roots, id);
                          if (path) {
                            navigateToPath(dispatch, "board", path);
                            return;
                          }
                        }
                        dispatch({ type: "toast:add", payload: { kind: "info", text: "Not in current view — opening externally" } });
                        window.open(m.url, "_blank");
                      };
                      return html`
                        <button
                          class="pill purple pill-btn"
                          onclick=${goto}
                          data-tip="Open MR in cockpit"
                        >!${m.iid}</button>
                      `;
                    }
                  )}
                </div>
              </div>
            `
          : null}
        <div class="leaf-section">
          <div class="leaf-section-title">Resume</div>
          <pre class="code-block">${cmd}</pre>
          <div class="leaf-actions session-resume-row">
            <button class="primary" onclick=${async () => {
              try {
                const res = await fetch("/api/session/open", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ cwd: session.cwd, sessionId: session.sessionId }),
                });
                const data = await res.json();
                if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
                dispatch({ type: "toast:add", payload: { kind: "success", text: "Opened in Terminal" } });
              } catch (err) {
                dispatch({ type: "toast:add", payload: { kind: "err", text: `Open failed: ${err.message}. Use the copy button instead.` } });
              }
            }}>
              <${Icon} name="ext" size=${12} /> Open in Terminal
            </button>
            <button onclick=${() => copy(cmd)}><${Icon} name="copy" size=${12} /> Copy command</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function SlackLeafCard({ node, state, dispatch }) {
  const c = node.leaf.channel;
  const url = `https://app.slack.com/client/-/${c.id}`;
  const [history, setHistory] = useState(null);
  const [loading, setLoading] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const historyRef = useRef(null);
  const [openThreads, setOpenThreads] = useState({}); // {ts: messages[]}
  const [loadingThread, setLoadingThread] = useState(null);
  const [activeThread, setActiveThread] = useState(null); // {ts, parentText}

  const toggleThread = async (ts) => {
    if (openThreads[ts]) {
      const next = { ...openThreads };
      delete next[ts];
      setOpenThreads(next);
      return;
    }
    setLoadingThread(ts);
    try {
      const res = await fetch(`/api/slack/thread?channel=${c.id}&ts=${ts}`);
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
      setOpenThreads({ ...openThreads, [ts]: data });
    } catch (err) {
      dispatch({ type: "toast:add", payload: { kind: "err", text: `Thread load failed: ${err.message}` } });
    } finally {
      setLoadingThread(null);
    }
  };

  const replyInThread = (ts, parentText) => {
    setActiveThread({ ts, parentText: parentText.slice(0, 80) });
  };

  useEffect(() => {
    setLoading(true);
    fetch(`/api/slack/history?channel=${c.id}&limit=30`)
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d)) {
          setHistory(d);
          // Auto-mark-read on open: if this channel has unread messages, tell
          // Slack to advance the read cursor to the latest message we just
          // fetched. Optimistically zero the local unread count so the badge
          // disappears immediately without waiting for the next poll (~60s).
          if (c.unreadCount > 0 && d.length > 0) {
            const latestTs = d[d.length - 1].ts;
            fetch("/api/slack/mark-read", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ channel: c.id, ts: latestTs }),
            }).catch(() => {});
            dispatch({ type: "slack:read", channelId: c.id });
          }
        } else throw new Error(d.error ?? "fetch failed");
      })
      .catch((err) => {
        dispatch({ type: "toast:add", payload: { kind: "err", text: `History failed: ${err.message}` } });
        setHistory([]);
      })
      .finally(() => setLoading(false));
  }, [c.id]);

  // Auto-scroll to bottom whenever history changes (initial load, after sending)
  useEffect(() => {
    if (!history || !historyRef.current) return;
    // Two rAFs to ensure DOM has painted
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = historyRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    });
  }, [history]);

  const send = async () => {
    if (!replyText.trim()) return;
    setSending(true);
    try {
      const body = { channel: c.id, text: replyText.trim() };
      if (activeThread) body.threadTs = activeThread.ts;
      const res = await fetch("/api/slack/post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
      dispatch({
        type: "toast:add",
        payload: {
          kind: "success",
          text: activeThread ? "Reply sent in thread" : "Message sent",
        },
      });
      setReplyText("");
      // Refresh — both top-level history AND the open thread, if any
      if (activeThread) {
        const t = await fetch(`/api/slack/thread?channel=${c.id}&ts=${activeThread.ts}`).then((r) => r.json());
        if (Array.isArray(t)) setOpenThreads({ ...openThreads, [activeThread.ts]: t });
        setActiveThread(null);
      } else {
        const h = await fetch(`/api/slack/history?channel=${c.id}&limit=30`).then((r) => r.json());
        if (Array.isArray(h)) setHistory(h);
      }
    } catch (err) {
      dispatch({ type: "toast:add", payload: { kind: "err", text: `Send failed: ${err.message}` } });
    } finally {
      setSending(false);
    }
  };

  const markAllRead = async () => {
    if (!history?.length) return;
    const latestTs = history[history.length - 1].ts;
    await fetch("/api/slack/mark-read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: c.id, ts: latestTs }),
    }).catch(() => {});
    dispatch({ type: "toast:add", payload: { kind: "info", text: "Marked read in Slack" } });
  };

  const prefix = c.isIm ? "@" : c.isMpim ? "" : "#";
  return html`
    <div class="col leaf-col">
      <div class="leaf-card">
        <div class="leaf-key">
          <span class="key-mono">${c.isIm ? "DM" : c.isMpim ? "Group DM" : "Channel"}</span>
          ${c.unreadCount > 0
            ? html`<span class="pill accent"><span class="orb"></span>${c.unreadCount} unread</span>`
            : null}
          ${c.unreadMentions > 0
            ? html`<span class="pill warn"><span class="orb"></span>${c.unreadMentions} mention${c.unreadMentions > 1 ? "s" : ""}</span>`
            : null}
        </div>
        <h2 class="leaf-title">${prefix}${c.name}</h2>

        <div class="leaf-section">
          <div class="leaf-section-title">
            Recent messages
            ${c.unreadCount > 0
              ? html`<button class="link-btn inline" onclick=${markAllRead}>Mark read</button>`
              : null}
          </div>
          ${loading
            ? html`
                <div class="slack-history">
                  ${[1, 2, 3].map(() => html`<div class="skeleton-msg"></div>`)}
                </div>
              `
            : history?.length === 0
              ? html`<div class="leaf-body" style="text-align:center;color:var(--text-3);font-style:italic;">No messages yet — be the first to say hi 👋</div>`
              : html`
                  <div class="slack-history" ref=${historyRef}>
                    ${history?.map(
                      (m) => html`
                        <div class=${"slack-msg " + (m.isOwn ? "own" : "")}>
                          <div class="slack-msg-head">
                            <strong>${m.userName ?? m.user ?? "?"}</strong>
                            <span
                              class="muted"
                              data-tip=${new Date(parseFloat(m.ts) * 1000).toLocaleString()}
                            >${timeAgo(new Date(parseFloat(m.ts) * 1000).toISOString())}</span>
                          </div>
                          <div class="slack-msg-body">${m.text}</div>
                          ${m.replyCount && m.replyCount > 0
                            ? html`
                                <div class="slack-thread-bar">
                                  <button
                                    class="link-btn"
                                    onclick=${() => toggleThread(m.ts)}
                                    disabled=${loadingThread === m.ts}
                                  >
                                    💬 ${m.replyCount} ${m.replyCount === 1 ? "reply" : "replies"}
                                    ${loadingThread === m.ts ? " (loading…)" : openThreads[m.ts] ? " · hide" : ""}
                                  </button>
                                  <button class="link-btn" onclick=${() => replyInThread(m.ts, m.text)}>
                                    Reply in thread
                                  </button>
                                </div>
                                ${openThreads[m.ts]
                                  ? html`
                                      <div class="slack-thread">
                                        ${openThreads[m.ts].slice(1).map(
                                          (r) => html`
                                            <div class=${"slack-msg slack-thread-msg " + (r.isOwn ? "own" : "")}>
                                              <div class="slack-msg-head">
                                                <strong>${r.userName ?? r.user ?? "?"}</strong>
                                                <span
                                                  class="muted"
                                                  data-tip=${new Date(parseFloat(r.ts) * 1000).toLocaleString()}
                                                >${timeAgo(new Date(parseFloat(r.ts) * 1000).toISOString())}</span>
                                              </div>
                                              <div class="slack-msg-body">${r.text}</div>
                                            </div>
                                          `
                                        )}
                                        <button class="link-btn" onclick=${() => replyInThread(m.ts, m.text)}>
                                          ↳ Reply in this thread
                                        </button>
                                      </div>
                                    `
                                  : null}
                              `
                            : html`
                                <button
                                  class="slack-thread-start"
                                  onclick=${() => replyInThread(m.ts, m.text)}
                                  data-tip="Reply in thread"
                                >💬</button>
                              `}
                        </div>
                      `
                    )}
                  </div>
                `}
        </div>

        <div class="leaf-section">
          <div class="leaf-section-title">
            ${activeThread ? html`Reply in thread` : `Reply`}
            ${activeThread
              ? html`
                  <button class="link-btn inline" onclick=${() => setActiveThread(null)}>
                    ↤ Back to channel
                  </button>
                `
              : null}
          </div>
          ${activeThread
            ? html`
                <div class="thread-context">
                  ↳ replying to: <em>"${activeThread.parentText}${activeThread.parentText.length >= 80 ? "…" : ""}"</em>
                </div>
              `
            : null}
          <textarea
            class="comment-input"
            rows="3"
            value=${replyText}
            oninput=${(e) => setReplyText(e.currentTarget.value)}
            placeholder=${activeThread ? "Reply in thread…" : `Message ${prefix}${c.name}…`}
            onkeydown=${(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send();
            }}
          ></textarea>
          <div class="leaf-actions" style="margin-top:8px;">
            <button class="primary" disabled=${sending || !replyText.trim()} onclick=${send}>
              <${Icon} name="send" size=${12} /> ${sending ? "Sending…" : activeThread ? "Send in thread" : "Send"}
            </button>
            <a href=${url} target="_blank" rel="noreferrer">
              <button>Open in Slack</button>
            </a>
            <span class="muted" style="font-size:11px;align-self:center;">⌘+Enter to send</span>
          </div>
        </div>
      </div>
    </div>
  `;
}


/* ───── Settings ───── */

function SettingsView({ state, dispatch }) {
  const [wizard, setWizard] = useState(null);
  const sources = [
    { id: "jira", label: "Jira", configured: state.status?.jira?.configured, error: state.status?.jira?.lastError, connectable: true },
    { id: "gitlab", label: "GitLab", configured: state.status?.gitlab?.configured, error: state.status?.gitlab?.lastError, connectable: true },
    { id: "github", label: "GitHub", configured: state.status?.github?.configured, error: state.status?.github?.lastError, connectable: true },
    { id: "claude", label: "Claude sessions", configured: true, error: null, connectable: false, hint: "Auto-discovered from ~/.claude/history.jsonl" },
    { id: "slack", label: "Slack", configured: state.status?.slack?.configured, error: state.status?.slack?.lastError, connectable: true },
    { id: "mail", label: "Mail (IMAP / Gmail)", configured: state.status?.mail?.configured, error: state.status?.mail?.lastError, connectable: true },
  ];

  const disconnect = async (sourceId) => {
    if (!confirm(`Disconnect ${sourceId}?`)) return;
    try {
      const res = await fetch(`/api/disconnect/${sourceId}`, { method: "POST" });
      if (!res.ok) throw new Error(`${res.status}`);
      dispatch({ type: "toast:add", payload: { kind: "success", text: `${sourceId} disconnected` } });
      fetch("/api/status").then((r) => r.json()).then((s) => dispatch({ type: "status", payload: s }));
    } catch (err) {
      dispatch({ type: "toast:add", payload: { kind: "err", text: `Disconnect failed: ${err.message}` } });
    }
  };

  return html`
    <div class="settings">
      <div>
        <h3>Sources</h3>
        ${sources.map(
          (s) => html`
            <div class="source-row" key=${s.id}>
              <div class="source-row-top">
                <div class="source-row-info">
                  <span style="color:var(--text-2);">
                    <${Icon} name=${sourceIconFor(s.id) ?? "task"} size=${15} />
                  </span>
                  <span class="source-label">${s.label}</span>
                  ${s.error
                    ? html`<span class="pill danger" data-tip=${s.error}><span class="orb"></span>error</span>`
                    : s.configured
                      ? html`<span class="pill success"><span class="orb"></span>connected</span>`
                      : html`<span class="pill"><span class="orb" style="background:var(--text-4);"></span>not connected</span>`}
                </div>
                <div class="source-row-actions">
                  ${s.configured && s.connectable
                    ? html`
                        <button onclick=${() => setWizard(s.id)}>Reconfigure…</button>
                        <button onclick=${() => disconnect(s.id)}>Disconnect</button>
                      `
                    : s.connectable
                      ? html`<button class="primary" onclick=${() => setWizard(s.id)}>Connect…</button>`
                      : s.hint
                        ? html`<span class="muted-italic">${s.hint}</span>`
                        : null}
                </div>
              </div>
              ${s.error ? html`<div class="error-box">${s.error}</div>` : null}
            </div>
          `
        )}
      </div>
      <div>
        <h3>Notification rules</h3>
        <${NotificationRulesPanel} dispatch=${dispatch} />
      </div>
      <div>
        <h3>Suggested integrations</h3>
        <${SuggestedIntegrations} />
      </div>
      <div>
        <h3>About</h3>
        <div class="about-text">
          Tree state stored in browser localStorage. Polling intervals + notifications:
          <code>~/.config/cockpit/settings.json</code>. Board column → Jira status mapping:
          <code>~/.config/cockpit/board.json</code>. Notification rules:
          <code>~/.config/cockpit/notification-rules.json</code>.
        </div>
      </div>
      ${wizard === "slack"
        ? html`<${SlackWizard} dispatch=${dispatch} onClose=${() => setWizard(null)} />`
        : null}
      ${wizard === "jira"
        ? html`<${JiraWizard} dispatch=${dispatch} onClose=${() => setWizard(null)} />`
        : null}
      ${wizard === "gitlab"
        ? html`<${GitLabWizard} dispatch=${dispatch} onClose=${() => setWizard(null)} />`
        : null}
      ${wizard === "github"
        ? html`<${GitHubWizard} dispatch=${dispatch} onClose=${() => setWizard(null)} />`
        : null}
      ${wizard === "mail"
        ? html`<${MailWizard} dispatch=${dispatch} onClose=${() => setWizard(null)} />`
        : null}
    </div>
  `;
}

const NOTIF_KIND_LABELS = {
  "jira:assigned": "Jira: ticket assigned to me",
  "jira:status-changed": "Jira: status changed",
  "jira:commented": "Jira: new comment",
  "gitlab:approved": "GitLab: MR approved",
  "gitlab:commented": "GitLab: MR commented",
  "gitlab:merged": "GitLab: MR merged",
  "gitlab:pipeline-failed": "GitLab: pipeline failed",
  "gitlab:review-requested": "GitLab: review requested",
};

function NotificationRulesPanel({ dispatch }) {
  const [rules, setRules] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/notification-rules")
      .then((r) => r.json())
      .then((d) => setRules(d))
      .catch(() => setRules({ enabled: {}, quietStart: null, quietEnd: null }));
  }, []);

  const save = async (next) => {
    setRules(next);
    setSaving(true);
    try {
      await fetch("/api/notification-rules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
    } catch (err) {
      dispatch({ type: "toast:add", payload: { kind: "err", text: `Save failed: ${err.message}` } });
    } finally {
      setSaving(false);
    }
  };

  if (!rules) return html`<div class="muted-italic">Loading…</div>`;

  return html`
    <div class="source-row">
      ${Object.entries(NOTIF_KIND_LABELS).map(
        ([kind, label]) => {
          const on = rules.enabled?.[kind] !== false;
          return html`
            <div class="rule-row" key=${kind}>
              <div
                class=${"rule-toggle " + (on ? "on" : "")}
                role="switch"
                aria-checked=${on}
                tabindex="0"
                onclick=${() =>
                  save({ ...rules, enabled: { ...rules.enabled, [kind]: !on } })}
                onkeydown=${(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    save({ ...rules, enabled: { ...rules.enabled, [kind]: !on } });
                  }
                }}
              ></div>
              <div class="rule-label">${label}</div>
            </div>
          `;
        }
      )}
      <div class="quiet-hours-row">
        <span>Quiet hours (no toasts):</span>
        <input
          type="text"
          placeholder="22:00"
          value=${rules.quietStart ?? ""}
          onchange=${(e) => save({ ...rules, quietStart: e.currentTarget.value || null })}
          aria-label="Quiet hours start"
        />
        <span>to</span>
        <input
          type="text"
          placeholder="08:00"
          value=${rules.quietEnd ?? ""}
          onchange=${(e) => save({ ...rules, quietEnd: e.currentTarget.value || null })}
          aria-label="Quiet hours end"
        />
        ${saving ? html`<span class="muted-italic">Saving…</span>` : null}
      </div>
      <div class="rule-detail" style="margin-top:6px;">
        Disabled rules and quiet hours suppress popup toasts. The bell panel still records everything.
      </div>
    </div>
  `;
}

const SLACK_MANIFEST_JSON = JSON.stringify(
  {
    display_information: {
      name: "cockpit",
      description: "Personal dashboard for Jira / GitLab / Slack",
      background_color: "#5b8eff",
    },
    oauth_config: {
      scopes: {
        user: [
          "channels:history",
          "channels:read",
          "groups:history",
          "groups:read",
          "im:history",
          "im:read",
          "mpim:history",
          "mpim:read",
          "users:read",
          "chat:write",
          "search:read",
        ],
      },
    },
    settings: { socket_mode_enabled: false },
  },
  null,
  2
);

function JiraWizard({ dispatch, onClose }) {
  const [url, setUrl] = useState("");
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/connect/jira", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim(), email: email.trim(), token: token.trim() }),
      });
      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`);
      dispatch({ type: "toast:add", payload: { kind: "success", text: `Jira connected as ${data.displayName}` } });
      fetch("/api/status").then((r) => r.json()).then((s) => dispatch({ type: "status", payload: s }));
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return html`
    <div class="modal-backdrop" onclick=${onClose}>
      <div class="modal" onclick=${(e) => e.stopPropagation()} role="dialog" aria-label="Connect Jira">
        <div class="modal-head">
          <h2>Connect Jira</h2>
          <button class="icon-only" onclick=${onClose} aria-label="Close">×</button>
        </div>
        <div class="modal-body">
          <p class="modal-intro">
            Cockpit connects to Jira Cloud using a personal API token.
            Get one at
            <a href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank">id.atlassian.com</a>
            → <strong>Create API token</strong>.
          </p>
          <div class="info-box">
            Tokens are stored in <code>~/.claude.json</code> under
            <code>mcpServers["mcp-atlassian"].env</code>, so the same credentials also work
            with the Atlassian MCP server inside Claude Code.
          </div>
          <div class="wizard-fields">
            <label>Jira URL
              <input
                type="text"
                value=${url}
                oninput=${(e) => { setUrl(e.currentTarget.value); setError(null); }}
                placeholder="https://your-team.atlassian.net"
                autofocus
              />
            </label>
            <label>Email (your Atlassian account)
              <input
                type="email"
                value=${email}
                oninput=${(e) => { setEmail(e.currentTarget.value); setError(null); }}
                placeholder="you@example.com"
              />
            </label>
            <label>API token
              <input
                type="password"
                value=${token}
                oninput=${(e) => { setToken(e.currentTarget.value); setError(null); }}
                placeholder="ATATT3xFfGF0..."
              />
            </label>
          </div>
          ${error ? html`<div class="error-box" style="margin-bottom:12px;">${error}</div>` : null}
          <div class="wizard-actions">
            <button onclick=${onClose}>Cancel</button>
            <button
              class="primary"
              disabled=${submitting || !url.trim() || !email.trim() || !token.trim()}
              onclick=${submit}
            >${submitting ? "Verifying…" : "Connect"}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function GitHubWizard({ dispatch, onClose }) {
  const [apiUrl, setApiUrl] = useState("https://api.github.com");
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/connect/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiUrl: apiUrl.trim(), token: token.trim() }),
      });
      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`);
      dispatch({ type: "toast:add", payload: { kind: "success", text: `GitHub connected as ${data.name ?? data.login} (@${data.login})` } });
      fetch("/api/status").then((r) => r.json()).then((s) => dispatch({ type: "status", payload: s }));
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return html`
    <div class="modal-backdrop" onclick=${onClose}>
      <div class="modal" onclick=${(e) => e.stopPropagation()} role="dialog" aria-label="Connect GitHub">
        <div class="modal-head">
          <h2>Connect GitHub</h2>
          <button class="icon-only" onclick=${onClose} aria-label="Close">×</button>
        </div>
        <div class="modal-body">
          <p class="modal-intro">
            Create a Personal Access Token at
            <a href="https://github.com/settings/tokens?type=beta" target="_blank">
              github.com → Settings → Developer settings → Personal access tokens
            </a>
            (fine-grained) — give it <code>read</code> on repos you care about plus
            <code>pull requests: read & write</code> if you want to approve/merge from cockpit.
          </p>
          <div class="info-box">
            For GitHub Enterprise, change the API URL to
            <code>https://github.your-company.com/api/v3</code>.
          </div>
          <div class="wizard-fields">
            <label>GitHub API URL
              <input
                type="text"
                value=${apiUrl}
                oninput=${(e) => { setApiUrl(e.currentTarget.value); setError(null); }}
                placeholder="https://api.github.com"
              />
            </label>
            <label>Personal access token
              <input
                type="password"
                value=${token}
                oninput=${(e) => { setToken(e.currentTarget.value); setError(null); }}
                placeholder="github_pat_... or ghp_..."
                autofocus
              />
            </label>
          </div>
          ${error ? html`<div class="error-box" style="margin-bottom:12px;">${error}</div>` : null}
          <div class="wizard-actions">
            <button onclick=${onClose}>Cancel</button>
            <button
              class="primary"
              disabled=${submitting || !token.trim() || !apiUrl.trim()}
              onclick=${submit}
            >${submitting ? "Verifying…" : "Connect"}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function MailWizard({ dispatch, onClose }) {
  const [host, setHost] = useState("imap.gmail.com");
  const [port, setPort] = useState("993");
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/connect/mail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ host: host.trim(), port: Number(port), user: user.trim(), pass, secure: true }),
      });
      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`);
      dispatch({ type: "toast:add", payload: { kind: "success", text: `Mail connected for ${data.user}` } });
      fetch("/api/status").then((r) => r.json()).then((s) => dispatch({ type: "status", payload: s }));
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return html`
    <div class="modal-backdrop" onclick=${onClose}>
      <div class="modal" onclick=${(e) => e.stopPropagation()} role="dialog" aria-label="Connect Mail">
        <div class="modal-head">
          <h2>Connect mail (IMAP)</h2>
          <button class="icon-only" onclick=${onClose} aria-label="Close">×</button>
        </div>
        <div class="modal-body">
          <p class="modal-intro">
            For <strong>Gmail</strong>: enable 2-factor auth, then create an
            <a href="https://myaccount.google.com/apppasswords" target="_blank">App Password</a> —
            paste it below as the password.
            For other providers: use your IMAP host, port (usually 993), and login.
          </p>
          <div class="info-box">
            Cockpit only reads recent message headers (subject, sender, unread) — it
            never downloads message bodies and doesn't send mail.
          </div>
          <div class="wizard-fields">
            <label>IMAP host
              <input
                type="text"
                value=${host}
                oninput=${(e) => { setHost(e.currentTarget.value); setError(null); }}
                placeholder="imap.gmail.com"
              />
            </label>
            <label>Port
              <input
                type="text"
                value=${port}
                oninput=${(e) => { setPort(e.currentTarget.value); setError(null); }}
                placeholder="993"
              />
            </label>
            <label>Email address
              <input
                type="email"
                value=${user}
                oninput=${(e) => { setUser(e.currentTarget.value); setError(null); }}
                placeholder="you@gmail.com"
              />
            </label>
            <label>Password (App Password for Gmail)
              <input
                type="password"
                value=${pass}
                oninput=${(e) => { setPass(e.currentTarget.value); setError(null); }}
                placeholder="16-char app password"
              />
            </label>
          </div>
          ${error ? html`<div class="error-box" style="margin-bottom:12px;">${error}</div>` : null}
          <div class="wizard-actions">
            <button onclick=${onClose}>Cancel</button>
            <button
              class="primary"
              disabled=${submitting || !host.trim() || !user.trim() || !pass}
              onclick=${submit}
            >${submitting ? "Verifying IMAP…" : "Connect"}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

const SUGGESTED_INTEGRATIONS = [
  { id: "linear", label: "Linear", desc: "Tickets/cycles via Linear's GraphQL API. Alternative to Jira." },
  { id: "calendar", label: "Google Calendar", desc: '"Next meeting in 12 min" overlay in topbar so you don\'t deep-dive right before a call.' },
  { id: "notion", label: "Notion", desc: "Recently-edited pages and assigned database items." },
  { id: "pagerduty", label: "PagerDuty", desc: "Open incidents, who's on-call, time since paged." },
  { id: "sentry", label: "Sentry", desc: "Top unresolved errors in your projects, frequency, last seen." },
  { id: "discord", label: "Discord", desc: "DMs and channel mentions across your servers." },
  { id: "teams", label: "Microsoft Teams", desc: "Chats, mentions, channel activity." },
  { id: "github-actions", label: "GitHub Actions", desc: "Failing workflow runs across watched repos." },
  { id: "stripe", label: "Stripe", desc: "Recent disputes, failed payments, MRR snapshot." },
];

function SuggestedIntegrations() {
  return html`
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px;">
      ${SUGGESTED_INTEGRATIONS.map(
        (s) => html`
          <div class="source-row" style="margin:0;" key=${s.id}>
            <div class="source-row-info">
              <span class="source-label">${s.label}</span>
              <span class="pill muted">planned</span>
            </div>
            <div class="rule-detail">${s.desc}</div>
          </div>
        `
      )}
    </div>
    <div class="rule-detail" style="margin-top:10px;">
      Tell me which one you want next and I'll build it.
    </div>
  `;
}

function GitLabWizard({ dispatch, onClose }) {
  const [apiUrl, setApiUrl] = useState("https://gitlab.com/api/v4");
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/connect/gitlab", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiUrl: apiUrl.trim(), token: token.trim() }),
      });
      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`);
      dispatch({ type: "toast:add", payload: { kind: "success", text: `GitLab connected as ${data.name} (@${data.username})` } });
      fetch("/api/status").then((r) => r.json()).then((s) => dispatch({ type: "status", payload: s }));
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return html`
    <div class="modal-backdrop" onclick=${onClose}>
      <div class="modal" onclick=${(e) => e.stopPropagation()} role="dialog" aria-label="Connect GitLab">
        <div class="modal-head">
          <h2>Connect GitLab</h2>
          <button class="icon-only" onclick=${onClose} aria-label="Close">×</button>
        </div>
        <div class="modal-body">
          <p class="modal-intro">
            Create a Personal Access Token at
            <a href="https://gitlab.com/-/user_settings/personal_access_tokens" target="_blank">
              gitlab.com → User settings → Personal access tokens
            </a>
            with scope <code>api</code> (or <code>read_api</code> + <code>write_repository</code>).
          </p>
          <div class="info-box">
            For self-hosted GitLab, change the API URL below to <code>https://gitlab.your-company.com/api/v4</code>.
          </div>
          <div class="wizard-fields">
            <label>GitLab API URL
              <input
                type="text"
                value=${apiUrl}
                oninput=${(e) => { setApiUrl(e.currentTarget.value); setError(null); }}
                placeholder="https://gitlab.com/api/v4"
              />
            </label>
            <label>Personal access token
              <input
                type="password"
                value=${token}
                oninput=${(e) => { setToken(e.currentTarget.value); setError(null); }}
                placeholder="glpat-..."
                autofocus
              />
            </label>
          </div>
          ${error ? html`<div class="error-box" style="margin-bottom:12px;">${error}</div>` : null}
          <div class="wizard-actions">
            <button onclick=${onClose}>Cancel</button>
            <button
              class="primary"
              disabled=${submitting || !token.trim() || !apiUrl.trim()}
              onclick=${submit}
            >${submitting ? "Verifying…" : "Connect"}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function SlackWizard({ dispatch, onClose }) {
  const [step, setStep] = useState(1);
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(null);

  const copyManifest = () => {
    navigator.clipboard?.writeText(SLACK_MANIFEST_JSON);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    const trimmed = token.trim();
    try {
      if (!trimmed) throw new Error("Token is empty");
      if (!trimmed.startsWith("xoxp-") && !trimmed.startsWith("xoxb-")) {
        throw new Error(`Token doesn't start with xoxp- or xoxb-. You pasted something starting with "${trimmed.slice(0, 6)}".`);
      }
      const res = await fetch("/api/connect/slack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: trimmed }),
      });
      let data;
      try { data = await res.json(); } catch { data = { error: `HTTP ${res.status}` }; }
      if (!res.ok || data.error) {
        throw new Error(data.error ?? `HTTP ${res.status} ${res.statusText}`);
      }
      dispatch({
        type: "toast:add",
        payload: { kind: "success", text: `Slack connected to ${data.team} as ${data.user}` },
      });
      fetch("/api/status").then((r) => r.json()).then((s) => dispatch({ type: "status", payload: s }));
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return html`
    <div class="modal-backdrop" onclick=${onClose}>
      <div class="modal slack-wizard" onclick=${(e) => e.stopPropagation()}>
        <div class="modal-head">
          <h2>Connect Slack</h2>
          <button class="icon-only" onclick=${onClose}>×</button>
        </div>
        <div class="modal-body">
          <div class="wizard-steps-bar">
            <span class=${"step-dot " + (step >= 1 ? "active" : "")}>1</span>
            <span class="step-line"></span>
            <span class=${"step-dot " + (step >= 2 ? "active" : "")}>2</span>
            <span class="step-line"></span>
            <span class=${"step-dot " + (step >= 3 ? "active" : "")}>3</span>
          </div>

          ${step === 1
            ? html`
                <h3 class="wizard-step-title">1. Create the app</h3>
                <p class="wizard-step-text">
                  Open <a href="https://api.slack.com/apps?new_app=1" target="_blank">api.slack.com/apps?new_app=1</a> →
                  click <strong>From a manifest</strong> → pick your workspace → paste this:
                </p>
                <div class="manifest-box">
                  <pre class="manifest-text">${SLACK_MANIFEST_JSON}</pre>
                  <button class="manifest-copy ${copied ? "ok" : ""}" onclick=${copyManifest}>
                    ${copied ? "Copied ✓" : "Copy manifest"}
                  </button>
                </div>
                <p class="wizard-step-text muted">
                  The manifest pre-fills all the right permissions so you don't have to click through 11 toggles.
                </p>
                <div class="wizard-actions">
                  <button onclick=${onClose}>Cancel</button>
                  <button class="primary" onclick=${() => setStep(2)}>Done — next</button>
                </div>
              `
            : step === 2
              ? html`
                  <h3 class="wizard-step-title">2. Install to your workspace</h3>
                  <p class="wizard-step-text">
                    On the next page Slack shows, click <strong>Install to Workspace</strong> →
                    approve the permissions.
                  </p>
                  <div class="info-box">
                    If your workspace requires admin approval, Slack will send a request automatically.
                    Once your admin approves it, you're set for life — the token never expires.
                  </div>
                  <div class="wizard-actions">
                    <button onclick=${() => setStep(1)}>Back</button>
                    <button class="primary" onclick=${() => setStep(3)}>Installed — next</button>
                  </div>
                `
              : html`
                  <h3 class="wizard-step-title">3. Paste the token</h3>
                  <p class="wizard-step-text">
                    On the same Slack page after installing, scroll up to <strong>OAuth Tokens</strong>.
                    Copy the <strong>User OAuth Token</strong> (starts with <code>xoxp-</code>) and paste below.
                  </p>
                  <div class="info-box" style="background:var(--warn-soft);border-color:rgba(255,178,36,0.30);">
                    Make sure you copy the <strong>User OAuth Token</strong>, not the Bot User OAuth Token
                    underneath. The user token is what lets cockpit see your DMs and reply as you.
                  </div>
                  <div class="wizard-fields">
                    <label>User OAuth token
                      <input
                        type="password"
                        value=${token}
                        oninput=${(e) => { setToken(e.currentTarget.value); setError(null); }}
                        placeholder="xoxp-..."
                        autofocus
                      />
                    </label>
                  </div>
                  <p class="wizard-step-text muted">
                    Cockpit auto-detects your team ID from the token — no need to look it up.
                  </p>
                  ${error
                    ? html`<div class="error-box" style="margin-bottom:12px;">${error}</div>`
                    : null}
                  <div class="wizard-actions">
                    <button onclick=${() => setStep(2)}>Back</button>
                    <button class="primary" onclick=${submit} disabled=${submitting || !token.trim()}>
                      ${submitting ? "Verifying…" : "Connect"}
                    </button>
                  </div>
                `}
        </div>
      </div>
    </div>
  `;
}


/* ───── toasts ───── */

function ToastStack({ toasts }) {
  return html`
    <div class="toast-stack">
      ${toasts.map(
        (t) => html`
          <div key=${t.id} class=${"toast " + (t.kind ?? "info")}>
            <${Icon} name=${t.kind === "err" ? "alert" : "zap"} size=${13} />
            <span>${t.text}</span>
          </div>
        `
      )}
    </div>
  `;
}

render(html`<${App} />`, document.getElementById("app"));
