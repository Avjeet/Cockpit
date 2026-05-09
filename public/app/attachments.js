// Renders Jira image attachments as inline thumbnails with a click-to-expand
// lightbox. All requests go through /api/jira/attachment which adds the Jira
// auth header server-side.

import { h } from "https://esm.sh/preact@10.22.0";
import { useState, useEffect } from "https://esm.sh/preact@10.22.0/hooks";
import htm from "https://esm.sh/htm@3.1.1";

const html = htm.bind(h);

function isImage(att) {
  return typeof att.mimeType === "string" && att.mimeType.startsWith("image/");
}

function proxied(url) {
  if (!url) return "";
  return "/api/jira/attachment?url=" + encodeURIComponent(url);
}

export function AttachmentGallery({ attachments }) {
  const [expanded, setExpanded] = useState(null); // attachment object
  const images = (attachments ?? []).filter(isImage);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e) => { if (e.key === "Escape") setExpanded(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  if (images.length === 0) return null;

  return html`
    <div class="leaf-section">
      <div class="leaf-section-title">
        Attachments (${images.length} image${images.length > 1 ? "s" : ""})
      </div>
      <div class="att-grid">
        ${images.map(
          (a) => html`
            <button
              key=${a.id}
              class="att-thumb"
              onclick=${() => setExpanded(a)}
              data-tip=${a.filename}
              aria-label=${"Expand " + a.filename}
            >
              <img
                src=${proxied(a.thumbnailUrl ?? a.contentUrl)}
                alt=${a.filename}
                loading="lazy"
              />
            </button>
          `
        )}
      </div>
      ${expanded
        ? html`
            <div class="att-lightbox" onclick=${() => setExpanded(null)} role="dialog" aria-label=${expanded.filename}>
              <button class="att-lightbox-close" onclick=${() => setExpanded(null)} aria-label="Close">×</button>
              <img
                class="att-lightbox-img"
                src=${proxied(expanded.contentUrl)}
                alt=${expanded.filename}
                onclick=${(e) => e.stopPropagation()}
              />
              <div class="att-lightbox-name">${expanded.filename}</div>
            </div>
          `
        : null}
    </div>
  `;
}
