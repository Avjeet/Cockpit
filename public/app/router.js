// Hash-based router: maps location.hash to {view, path[]} and back.
//
// URL formats:
//   #/now                  → Now view
//   #/board                → Columns view (root)
//   #/board/jira/PROJ/in_dev/PROJ-123  → drill-down
//   #/activity             → Activity feed
//   #/settings             → Settings
//
// Path segments are URL-encoded node ids (server uses "/" as separator
// internally too — we encode each segment so it round-trips cleanly).

export function parseHash() {
  const raw = (location.hash || "#/now").replace(/^#/, "");
  const segs = raw.split("/").filter(Boolean);
  if (segs.length === 0) return { view: "now", path: [] };
  const view = segs[0];
  if (view === "now" || view === "activity" || view === "settings") {
    return { view, path: [] };
  }
  if (view === "board") {
    // Reconstruct nested node ids by joining with "/"
    // path = ["jira", "jira/PROJ", "jira/PROJ/in_dev", ...]
    const path = [];
    for (let i = 1; i <= segs.length - 1; i++) {
      path.push(segs.slice(1, i + 1).map(decodeURIComponent).join("/"));
    }
    return { view: "board", path };
  }
  return { view: "now", path: [] };
}

export function buildHash(view, path = []) {
  if (view === "board") {
    if (path.length === 0) return "#/board";
    const last = path[path.length - 1];
    const segs = last.split("/").map(encodeURIComponent);
    return "#/board/" + segs.join("/");
  }
  return "#/" + view;
}

export function navigate(view, path = [], replace = false) {
  const next = buildHash(view, path);
  if (location.hash === next) return;
  if (replace) location.replace(next);
  else location.hash = next;
}

export function onHashChange(fn) {
  const handler = () => fn(parseHash());
  window.addEventListener("hashchange", handler);
  return () => window.removeEventListener("hashchange", handler);
}
