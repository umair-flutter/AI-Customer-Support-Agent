"use client";

import { useEffect, useRef, useState } from "react";
import { Empty, PageHeader, StatusBadge, useToast } from "@/components/ui";
import { API_URL, api, timeAgo } from "@/lib/api";
import { getToken } from "@/lib/supabase";

type Doc = {
  id: string; title: string; source_type: string; source_url: string | null; status: string; error: string | null;
  chunk_count: number; token_count: number; is_public: boolean; last_synced_at: string | null; created_at: string;
};
type Hit = { title: string; similarity: number; page: number | null; url: string | null; content: string };

const ICON: Record<string, string> = { pdf: "📕", docx: "📘", txt: "📄", md: "📄", html: "🌐", url: "🌐", qa: "💡" };

export default function Documents() {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [tab, setTab] = useState<"file" | "url" | "qa">("file");
  const [url, setUrl] = useState("");
  const [depth, setDepth] = useState(0);
  const [qa, setQa] = useState({ question: "", answer: "" });
  const [drag, setDrag] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [filter, setFilter] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const load = () => api<Doc[]>("/admin/documents").then(setDocs).catch(toast.err);
  useEffect(() => {
    load();
  }, []);
  // Poll while anything is still processing.
  useEffect(() => {
    if (!docs?.some((d) => d.status === "pending" || d.status === "processing")) return;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [docs]);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append("files", f));
    try {
      const token = await getToken();
      const r = await fetch(`${API_URL}/admin/documents/upload`, {
        method: "POST",
        body: fd,
        headers: { Authorization: `Bearer ${token}`, "X-Client-Id": localStorage.getItem("workspace_id") || "" },
      });
      if (!r.ok) throw new Error((await r.json()).detail || "Upload failed");
      toast.ok(`${files.length} file(s) uploaded — indexing…`);
      load();
    } catch (e) {
      toast.err(e);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function addUrl(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api("/admin/documents/url", { method: "POST", json: { url, crawl_depth: depth } });
      setUrl("");
      toast.ok(depth ? "Crawling website…" : "Fetching page…");
      load();
    } catch (e) {
      toast.err(e);
    }
  }

  async function addQa(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api("/admin/documents/qa", { method: "POST", json: qa });
      setQa({ question: "", answer: "" });
      toast.ok("Q&A added");
      load();
    } catch (e) {
      toast.err(e);
    }
  }

  async function act(d: Doc, action: "resync" | "delete" | "toggle") {
    try {
      if (action === "delete") {
        if (!confirm(`Delete “${d.title}” from the knowledge base?`)) return;
        await api(`/admin/documents/${d.id}`, { method: "DELETE" });
      } else if (action === "resync") {
        await api(`/admin/documents/${d.id}/resync`, { method: "POST" });
      } else {
        await api(`/admin/documents/${d.id}`, { method: "PATCH", json: { is_public: !d.is_public } });
      }
      load();
    } catch (e) {
      toast.err(e);
    }
  }

  async function test(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setHits(await api<Hit[]>(`/admin/documents/search?q=${encodeURIComponent(query)}`).catch((e) => (toast.err(e), [])));
  }

  const shown = docs?.filter((d) => !filter || d.title.toLowerCase().includes(filter.toLowerCase())) || [];
  const totalChunks = docs?.reduce((s, d) => s + d.chunk_count, 0) || 0;

  return (
    <>
      <PageHeader title="Knowledge base" subtitle={`${docs?.length ?? 0} sources · ${totalChunks} searchable chunks. The bot answers ONLY from these.`} />

      <div className="card mb-6">
        <div className="mb-4 flex gap-1 rounded-lg bg-gray-100 p-1 text-sm">
          {([["file", "📎 Upload files"], ["url", "🌐 Website / URL"], ["qa", "💡 Q&A pair"]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`flex-1 rounded-md py-1.5 ${tab === k ? "bg-white font-medium shadow-sm" : "text-gray-600"}`}>{l}</button>
          ))}
        </div>

        {tab === "file" && (
          <div
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => (e.preventDefault(), setDrag(false), upload(e.dataTransfer.files))}
            onClick={() => fileRef.current?.click()}
            className={`cursor-pointer rounded-xl border-2 border-dashed p-10 text-center transition ${drag ? "border-brand-500 bg-brand-50" : "border-gray-300 hover:bg-gray-50"}`}
          >
            <div className="text-3xl">📤</div>
            <div className="mt-2 font-medium">{uploading ? "Uploading…" : "Drop files here or click to browse"}</div>
            <div className="mt-1 text-sm text-gray-500">PDF, DOCX, TXT, MD, HTML · up to 25 MB each</div>
            <input ref={fileRef} type="file" multiple hidden accept=".pdf,.docx,.txt,.md,.html,.htm" onChange={(e) => upload(e.target.files)} />
          </div>
        )}

        {tab === "url" && (
          <form onSubmit={addUrl} className="space-y-3">
            <input className="input" type="url" required placeholder="https://yourstore.com/pages/shipping-policy" value={url} onChange={(e) => setUrl(e.target.value)} />
            <div className="flex flex-wrap items-center gap-3">
              <select className="input w-auto" value={depth} onChange={(e) => setDepth(+e.target.value)}>
                <option value={0}>Just this page</option>
                <option value={1}>This page + pages it links to</option>
                <option value={2}>Crawl 2 levels deep</option>
              </select>
              <button className="btn-primary">Add</button>
              <span className="text-xs text-gray-500">Website pages are re-checked every 24h and re-indexed only if they changed.</span>
            </div>
          </form>
        )}

        {tab === "qa" && (
          <form onSubmit={addQa} className="space-y-3">
            <input className="input" required placeholder="Question, e.g. Do you ship to Canada?" value={qa.question} onChange={(e) => setQa({ ...qa, question: e.target.value })} />
            <textarea className="input" required rows={3} placeholder="Answer" value={qa.answer} onChange={(e) => setQa({ ...qa, answer: e.target.value })} />
            <button className="btn-primary">Add Q&amp;A</button>
          </form>
        )}
      </div>

      <div className="card mb-6">
        <h2 className="font-semibold">🔎 Test retrieval</h2>
        <p className="mb-3 text-sm text-gray-500">See exactly which passages the bot would read for a question — great for debugging wrong answers.</p>
        <form onSubmit={test} className="flex gap-2">
          <input className="input" placeholder="What is your return policy?" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn-secondary">Search</button>
        </form>
        {hits && (
          <div className="mt-3 space-y-2">
            {!hits.length && <p className="text-sm text-gray-500">No matching passages — the bot would say it doesn't know.</p>}
            {hits.map((h, i) => (
              <div key={i} className="rounded-lg bg-gray-50 p-3 text-sm">
                <div className="mb-1 flex justify-between text-xs text-gray-500">
                  <span className="font-medium text-gray-700">{h.title}{h.page ? ` · p.${h.page}` : ""}</span>
                  <span className={h.similarity > 0.45 ? "text-emerald-600" : h.similarity > 0.3 ? "text-amber-600" : "text-red-500"}>
                    match {Math.round(h.similarity * 100)}%
                  </span>
                </div>
                <div className="line-clamp-3 text-gray-600">{h.content}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Sources</h2>
        <input className="input max-w-xs" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {docs && !docs.length ? (
        <Empty title="Your knowledge base is empty">Upload your FAQ, shipping/returns policy, or add your website URL above.</Empty>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-gray-100 text-left text-xs uppercase text-gray-400">
              <tr>
                <th className="px-5 py-3">Source</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">Chunks</th>
                <th className="px-3 py-3">Updated</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {shown.map((d) => (
                <tr key={d.id} className="hover:bg-gray-50">
                  <td className="max-w-md px-5 py-3">
                    <div className="flex items-center gap-2">
                      <span>{ICON[d.source_type] || "📄"}</span>
                      <span className="truncate font-medium" title={d.title}>{d.title}</span>
                    </div>
                    {d.source_url && <a href={d.source_url} target="_blank" rel="noopener" className="block truncate text-xs text-gray-400 hover:underline">{d.source_url}</a>}
                    {d.error && <div className="text-xs text-red-600">{d.error}</div>}
                  </td>
                  <td className="px-3 py-3"><StatusBadge status={d.status} /></td>
                  <td className="px-3 py-3 text-gray-500">{d.chunk_count}</td>
                  <td className="px-3 py-3 text-gray-500">{timeAgo(d.last_synced_at || d.created_at)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-right">
                    {d.source_type !== "url" && d.source_type !== "qa" && (
                      <button className="mr-3 text-xs text-gray-500 hover:text-gray-900" title="Whether citations link to the original file" onClick={() => act(d, "toggle")}>
                        {d.is_public ? "🔗 link shown" : "🔒 no link"}
                      </button>
                    )}
                    <button className="mr-3 text-xs text-brand-600 hover:underline" onClick={() => act(d, "resync")}>Re-index</button>
                    <button className="text-xs text-red-600 hover:underline" onClick={() => act(d, "delete")}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {toast.node}
    </>
  );
}
