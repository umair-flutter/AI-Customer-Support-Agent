"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";

type Reply = { id: string; title: string; content: string };

/**
 * Canned responses for agents. Pick one to insert it into the reply box; `{name}` becomes the
 * customer's first name. "Save current text" stores whatever is typed as a new saved reply.
 */
export function SavedReplies({
  current,
  customerName,
  onInsert,
  onError,
}: {
  current: string;
  customerName: string | null;
  onInsert: (text: string) => void;
  onError: (e: unknown) => void;
}) {
  const [items, setItems] = useState<Reply[]>([]);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  const load = () => api<Reply[]>("/admin/saved-replies").then(setItems).catch(onError);
  useEffect(() => void load(), []);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const fill = (t: string) => t.replace(/\{name\}/g, (customerName || "").split(" ")[0] || "there");

  async function saveCurrent() {
    if (!current.trim()) return onError(new Error("Type a reply first, then save it"));
    const title = prompt("Name this saved reply (e.g. 'Refund timing')", current.trim().slice(0, 40));
    if (!title) return;
    try {
      await api("/admin/saved-replies", { method: "POST", json: { title, content: current.trim() } });
      load();
    } catch (e) {
      onError(e);
    }
  }

  async function remove(r: Reply) {
    if (!confirm(`Delete saved reply "${r.title}"?`)) return;
    await api(`/admin/saved-replies/${r.id}`, { method: "DELETE" }).catch(onError);
    load();
  }

  const shown = items.filter((r) => !q || `${r.title} ${r.content}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div ref={ref} className="relative mb-2 flex items-center gap-3 text-xs">
      <button type="button" className="text-brand-600 hover:underline" onClick={() => setOpen(!open)}>
        ⚡ Saved replies{items.length ? ` (${items.length})` : ""}
      </button>
      <button type="button" className="text-gray-500 hover:underline" onClick={saveCurrent}>+ Save current text</button>
      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-1 w-80 rounded-lg border border-gray-200 bg-white p-2 shadow-lg">
          <input className="input mb-2 text-xs" autoFocus placeholder="Search saved replies…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="max-h-64 overflow-y-auto">
            {!shown.length && (
              <div className="p-3 text-center text-gray-400">
                {items.length ? "No match" : "No saved replies yet. Type an answer you use often and click “Save current text”. Use {name} for the customer's first name."}
              </div>
            )}
            {shown.map((r) => (
              <div key={r.id} className="group flex items-start gap-2 rounded px-2 py-1.5 hover:bg-gray-50">
                <button
                  type="button"
                  className="flex-1 text-left"
                  onClick={() => {
                    onInsert(fill(r.content));
                    setOpen(false);
                  }}
                >
                  <div className="font-medium text-gray-800">{r.title}</div>
                  <div className="line-clamp-2 text-gray-500">{r.content}</div>
                </button>
                <button type="button" className="hidden text-gray-400 hover:text-red-600 group-hover:block" onClick={() => remove(r)} aria-label="Delete">✕</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
