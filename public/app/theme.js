import { h } from "https://esm.sh/preact@10.22.0";
import htm from "https://esm.sh/htm@3.1.1";

const html = htm.bind(h);
const LS_KEY = "cockpit.theme";

export function loadTheme() {
  const v = localStorage.getItem(LS_KEY);
  return v === "light" || v === "dark" || v === "system" ? v : "system";
}

export function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(LS_KEY, theme);
}

export function initTheme() {
  applyTheme(loadTheme());
}

export function ThemeSwitcher({ theme, onChange }) {
  const opts = [
    { id: "light", label: "Light", glyph: "☀" },
    { id: "system", label: "System", glyph: "⌘" },
    { id: "dark", label: "Dark", glyph: "☾" },
  ];
  const set = (id) => {
    onChange(id);
    applyTheme(id);
  };
  return html`
    <div class="theme-switcher" role="radiogroup" aria-label="Theme">
      ${opts.map(
        (o) => html`
          <button
            key=${o.id}
            role="radio"
            aria-checked=${theme === o.id}
            class=${theme === o.id ? "active" : ""}
            onclick=${() => set(o.id)}
            data-tip=${o.label + " theme"}
          >
            <span aria-hidden="true">${o.glyph}</span>
          </button>
        `
      )}
    </div>
  `;
}
