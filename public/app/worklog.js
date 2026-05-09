// Jira worklog timer. Single timer at a time, persisted in localStorage so it
// survives reloads. Posts a worklog on stop via /api/jira/worklog.

import { h } from "https://esm.sh/preact@10.22.0";
import { useEffect, useState } from "https://esm.sh/preact@10.22.0/hooks";
import htm from "https://esm.sh/htm@3.1.1";

const html = htm.bind(h);
const LS_KEY = "cockpit.timer.v1";

export function loadTimer() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const t = JSON.parse(raw);
    if (!t?.issueKey || !t?.startedAt) return null;
    return t;
  } catch {
    return null;
  }
}

export function saveTimer(t) {
  if (t) localStorage.setItem(LS_KEY, JSON.stringify(t));
  else localStorage.removeItem(LS_KEY);
}

export function startTimer(issueKey) {
  const t = { issueKey, startedAt: new Date().toISOString() };
  saveTimer(t);
  return t;
}

export async function stopTimer(timer, dispatch) {
  saveTimer(null);
  const start = new Date(timer.startedAt).getTime();
  const seconds = Math.max(60, Math.round((Date.now() - start) / 1000)); // min 1m for Jira
  try {
    const res = await fetch("/api/jira/worklog", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: timer.issueKey, seconds }),
    });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error ?? `${res.status}`);
    dispatch?.({
      type: "toast:add",
      payload: { kind: "success", text: `Logged ${formatDuration(seconds)} on ${timer.issueKey}` },
    });
  } catch (err) {
    dispatch?.({
      type: "toast:add",
      payload: { kind: "err", text: `Worklog failed: ${err.message}. Time discarded.` },
    });
  }
}

export function discardTimer() {
  saveTimer(null);
}

function formatDuration(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function TimerPill({ timer, onClick }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!timer) return;
    const id = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [timer]);
  if (!timer) return null;
  const elapsed = Math.round((Date.now() - new Date(timer.startedAt).getTime()) / 1000);
  return html`
    <button
      class="timer-pill"
      onclick=${onClick}
      data-tip="Stop timer and post worklog"
      aria-label=${`Timer running on ${timer.issueKey}, ${formatDuration(elapsed)} elapsed. Click to stop.`}
    >
      <span class="timer-dot" aria-hidden="true"></span>
      <span class="timer-key">${timer.issueKey}</span>
      <span>${formatDuration(elapsed)}</span>
      <span class="timer-stop" aria-hidden="true">■</span>
    </button>
  `;
}

export { formatDuration };
