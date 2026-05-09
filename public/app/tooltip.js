// Global tooltip — replaces the old `[data-tip]:hover::after` CSS, which got
// clipped by ancestors with overflow:hidden (.col) or overflow:auto (.col-body).
//
// This implementation appends a single `<div class="tooltip-fixed">` to <body>
// (`position: fixed`, very high z-index), so it never gets clipped by the column
// chrome. Uses event delegation so any [data-tip] element added later just works.
//
// Behavior:
//   - 200ms hover delay before showing (avoids flicker on mouse fly-overs)
//   - prefers below the element; flips above if it would be cut off at the bottom
//   - clamps horizontally so it stays inside the viewport
//   - hidden on mouseleave / scroll / resize / esc

let tipEl = null;
let showTimer = null;
let currentTarget = null;

function ensureEl() {
  if (tipEl) return tipEl;
  tipEl = document.createElement("div");
  tipEl.className = "tooltip-fixed";
  tipEl.setAttribute("role", "tooltip");
  tipEl.style.display = "none";
  document.body.appendChild(tipEl);
  return tipEl;
}

function place(target, text) {
  const el = ensureEl();
  el.textContent = text;
  el.style.display = "block";
  el.style.visibility = "hidden";
  // Force layout so we can measure
  const tipRect = el.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  const margin = 8;

  // Prefer below; flip if it doesn't fit
  let top = rect.bottom + margin;
  if (top + tipRect.height > window.innerHeight - 4) {
    top = rect.top - tipRect.height - margin;
  }
  // Clamp horizontally
  let left = rect.left + rect.width / 2 - tipRect.width / 2;
  left = Math.max(4, Math.min(left, window.innerWidth - tipRect.width - 4));

  el.style.top = top + "px";
  el.style.left = left + "px";
  el.style.visibility = "visible";
}

function hide() {
  clearTimeout(showTimer);
  showTimer = null;
  currentTarget = null;
  if (tipEl) tipEl.style.display = "none";
}

export function initTooltips() {
  document.addEventListener("mouseover", (e) => {
    const target = e.target instanceof Element ? e.target.closest("[data-tip]") : null;
    if (!target || target === currentTarget) return;
    const text = target.getAttribute("data-tip");
    if (!text) return;
    currentTarget = target;
    clearTimeout(showTimer);
    showTimer = setTimeout(() => {
      // Re-check that the target is still hovered (mouse may have left)
      if (target.matches(":hover")) place(target, text);
    }, 200);
  });

  document.addEventListener("mouseout", (e) => {
    const from = e.target instanceof Element ? e.target.closest("[data-tip]") : null;
    if (!from) return;
    // If pointer moved to a child of the same target, ignore
    const to = e.relatedTarget instanceof Element ? e.relatedTarget.closest("[data-tip]") : null;
    if (to === from) return;
    hide();
  });

  // Anything that changes element positions should hide the tip
  window.addEventListener("scroll", hide, true);
  window.addEventListener("resize", hide);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hide();
  });
  // Click anywhere also dismisses
  document.addEventListener("click", hide, true);
}
