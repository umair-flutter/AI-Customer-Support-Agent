const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Minimal safe Markdown (same rules as the widget). */
export function md(src: string): string {
  let html = "";
  let list: string | null = null;
  for (const line of esc(src.trim()).split("\n")) {
    const li = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
    if (li) {
      if (!list) html += (list = "<ul>");
      html += `<li>${inline(li[1])}</li>`;
      continue;
    }
    if (list) (html += "</ul>"), (list = null);
    if (line.trim()) html += `<p>${inline(line)}</p>`;
  }
  return html + (list ? "</ul>" : "");
}

function inline(s: string) {
  return s
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\[(\d{1,2}(?:,\s*\d{1,2})*)\]/g, '<sup class="text-gray-400">[$1]</sup>');
}
