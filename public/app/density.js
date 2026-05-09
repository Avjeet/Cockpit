// Per-column density: comfy / cozy / compact, persisted by column id.
// Falls back to the legacy global compact toggle if no per-column choice set.

const LS_KEY = "cockpit.density.v1";
const LEVELS = ["comfy", "cozy", "compact"];
const NEXT = { comfy: "cozy", cozy: "compact", compact: "comfy" };

export function loadDensity() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function saveDensity(map) {
  localStorage.setItem(LS_KEY, JSON.stringify(map));
}

export function densityFor(map, columnId, fallback) {
  const v = map[columnId];
  if (LEVELS.includes(v)) return v;
  return fallback ?? "comfy";
}

export function cycleDensity(map, columnId, fallback) {
  const current = densityFor(map, columnId, fallback);
  const next = { ...map, [columnId]: NEXT[current] };
  saveDensity(next);
  return next;
}

export function densityLabel(level) {
  return level.toUpperCase();
}
