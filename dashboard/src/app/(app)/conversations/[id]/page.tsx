"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SavedReplies } from "@/components/SavedReplies";
import { StatusBadge, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { md } from "@/lib/markdown";

type Msg = {
  id: string; role: "user" | "assistant" | "agent" | "system"; content: string; created_at: string;
  sources: { n: number; title: string; url: string | null; page: number | null }[];
  confidence: number | null; answered: boolean | null; feedback: number | null; admin_rating: number | null;
  admin_note: string | null; agent_email: string | null; kb_fixed: boolean;
};
type Conv = {
  id: string; status: string; customer_name: string | null; customer_email: string | null; page_url: string | null;
  handoff_reason: string | null; rating: number | null; created_at: string; user_agent: string | null; assigned_to: string | null;
};

export default function ConversationPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [conv, setConv] = useState<Conv | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [reply, setReply] = useState("");
  const [emailCopy, setEmailCopy] = useState(false);
  const [fixing, setFixing] = useState<Msg | null>(null);
  const [fixText, setFixText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const toast = useToast();

  const load = () =>
    api<{ conversation: Conv; messages: Msg[] }>(`/admin/conversations/${id}`)
      .then((r) => {
        setConv(r.conversation);
        setMsgs((cur) => (cur.length === r.messages.length && cur.every((m, i) => m.id === r.messages[i].id && m.admin_rating === r.messages[i].admin_rating) ? cur : r.messages));
      })
      .catch(toast.err);

  useEffect(() => {
    load();
    const t = setInterval(load, 3000); // live view
    return () => clearInterval(t);
  }, [id]);

  useEffect(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), [msgs.length]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!reply.trim()) return;
    try {
      await api(`/admin/conversations/${id}/reply`, { method: "POST", json: { content: reply, email_copy: emailCopy } });
      setReply("");
      load();
    } catch (e) {
      toast.err(e);
    }
  }

  async function setStatus(status: string) {
    await api(`/admin/conversations/${id}/status`, { method: "POST", json: { status } }).catch(toast.err);
    load();
  }

  async function review(m: Msg, rating: number) {
    await api(`/admin/messages/${m.id}/review`, { method: "POST", json: { rating: m.admin_rating === rating ? 0 : rating } }).catch(toast.err);
    if (rating === -1 && m.admin_rating !== -1) {
      setFixing(m);
      setFixText("");
    }
    load();
  }

  async function saveFix() {
    if (!fixing) return;
    try {
      await api(`/admin/messages/${fixing.id}/review`, { method: "POST", json: { rating: -1, corrected_answer: fixText } });
      toast.ok("Saved to the knowledge base — the bot will use this answer from now on.");
      setFixing(null);
      load();
    } catch (e) {
      toast.err(e);
    }
  }

  async function remove() {
    if (!confirm("Permanently delete this conversation and all its messages? This cannot be undone.")) return;
    await api(`/admin/conversations/${id}`, { method: "DELETE" }).catch(toast.err);
    router.push("/conversations");
  }

  if (!conv) return <div className="text-gray-400">Loading…</div>;
  const humanMode = conv.status === "handoff" || conv.status === "human";

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
      <div className="card flex h-[calc(100vh-8rem)] flex-col p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-gray-100 px-5 py-3">
          <Link href="/conversations" className="text-gray-400 hover:text-gray-700">←</Link>
          <span className="font-semibold">{conv.customer_name || conv.customer_email || "Anonymous visitor"}</span>
          <StatusBadge status={conv.status} />
          <div className="ml-auto flex gap-2">
            {conv.status !== "resolved" && <button className="btn-secondary" onClick={() => setStatus("resolved")}>✓ Resolve</button>}
            {humanMode && <button className="btn-secondary" onClick={() => setStatus("bot")}>🤖 Hand back to AI</button>}
            {conv.status === "bot" && <button className="btn-secondary" onClick={() => setStatus("human")}>Take over</button>}
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto bg-gray-50 px-5 py-4">
          {msgs.map((m) =>
            m.role === "system" ? (
              <div key={m.id} className="text-center text-xs text-gray-400">{m.content}</div>
            ) : (
              <div key={m.id} className={`flex flex-col ${m.role === "user" ? "items-start" : "items-end"}`}>
                <div className="mb-0.5 text-xs text-gray-400">
                  {m.role === "user" ? "Customer" : m.role === "agent" ? `👤 ${m.agent_email}` : "🤖 AI"} · {new Date(m.created_at).toLocaleTimeString()}
                  {m.role === "assistant" && m.confidence != null && <> · match {Math.round(m.confidence * 100)}%</>}
                </div>
                <div
                  className={`prose-chat max-w-[80%] rounded-2xl px-4 py-2.5 text-sm ${
                    m.role === "user" ? "bg-white ring-1 ring-gray-200" : m.role === "agent" ? "bg-amber-100" : m.answered === false ? "bg-orange-50 ring-1 ring-orange-200" : "bg-brand-600 text-white [&_a]:text-white"
                  }`}
                  dangerouslySetInnerHTML={{ __html: m.role === "user" ? m.content.replace(/</g, "&lt;").replace(/\n/g, "<br>") : md(m.content) }}
                />
                {m.sources?.length > 0 && (
                  <div className="mt-1 flex flex-wrap justify-end gap-1">
                    {m.sources.map((s) => (
                      <a key={s.n} href={s.url || "#"} target="_blank" rel="noopener" className="badge bg-brand-50 text-brand-700 hover:underline">
                        [{s.n}] {s.title}{s.page ? ` p.${s.page}` : ""}
                      </a>
                    ))}
                  </div>
                )}
                {m.role === "assistant" && (
                  <div className="mt-1 flex items-center gap-1 text-xs text-gray-400">
                    {m.feedback === 1 && <span title="Customer feedback">customer 👍</span>}
                    {m.feedback === -1 && <span title="Customer feedback">customer 👎</span>}
                    <span className="ml-2">Review:</span>
                    <button onClick={() => review(m, 1)} className={`rounded px-1 ${m.admin_rating === 1 ? "bg-emerald-100" : "opacity-50 hover:opacity-100"}`}>✅ Good</button>
                    <button onClick={() => review(m, -1)} className={`rounded px-1 ${m.admin_rating === -1 ? "bg-red-100" : "opacity-50 hover:opacity-100"}`}>❌ Bad</button>
                    {m.kb_fixed && <span className="badge bg-emerald-50 text-emerald-700">fixed in KB</span>}
                  </div>
                )}
              </div>
            ),
          )}
          <div ref={endRef} />
        </div>

        <form onSubmit={send} className="border-t border-gray-100 p-3">
          {!humanMode && conv.status !== "resolved" && (
            <p className="mb-2 text-xs text-gray-500">The AI is handling this chat. Sending a message takes over the conversation.</p>
          )}
          <SavedReplies
            current={reply}
            customerName={conv.customer_name}
            onInsert={(t) => setReply((cur) => (cur.trim() ? `${cur.trimEnd()}\n${t}` : t))}
            onError={toast.err}
          />
          <div className="flex gap-2">
            <textarea
              className="input min-h-[44px] flex-1"
              rows={2}
              placeholder="Reply to the customer — appears in their chat window instantly…"
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && send(e)}
            />
            <button className="btn-primary self-end">Send</button>
          </div>
          {conv.customer_email && (
            <label className="mt-2 flex items-center gap-2 text-xs text-gray-500">
              <input type="checkbox" checked={emailCopy} onChange={(e) => setEmailCopy(e.target.checked)} />
              Also email this reply to {conv.customer_email} (they may have left the site)
            </label>
          )}
        </form>
      </div>

      <aside className="space-y-4">
        <div className="card space-y-2 text-sm">
          <h3 className="font-semibold">Customer</h3>
          <div><span className="text-gray-500">Name:</span> {conv.customer_name || "—"}</div>
          <div className="break-all"><span className="text-gray-500">Email:</span> {conv.customer_email ? <a className="text-brand-600" href={`mailto:${conv.customer_email}`}>{conv.customer_email}</a> : "—"}</div>
          <div className="break-all"><span className="text-gray-500">Page:</span> {conv.page_url ? <a className="text-brand-600" href={conv.page_url} target="_blank" rel="noopener">{conv.page_url}</a> : "—"}</div>
          <div><span className="text-gray-500">Started:</span> {new Date(conv.created_at).toLocaleString()}</div>
          {conv.handoff_reason && <div><span className="text-gray-500">Handoff:</span> {conv.handoff_reason}</div>}
          {conv.assigned_to && <div><span className="text-gray-500">Agent:</span> {conv.assigned_to}</div>}
          {conv.rating != null && <div><span className="text-gray-500">Rating:</span> {conv.rating === 1 ? "👍" : "👎"}</div>}
        </div>
        <button className="btn-danger w-full" onClick={remove}>Delete conversation (GDPR)</button>
      </aside>

      {fixing && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
          <div className="card w-full max-w-lg space-y-3">
            <h3 className="font-semibold">Teach the bot the right answer</h3>
            <p className="text-sm text-gray-500">This is saved as a Q&amp;A in your knowledge base, so next time the bot answers correctly.</p>
            <textarea className="input" rows={5} value={fixText} onChange={(e) => setFixText(e.target.value)} placeholder="The correct answer is…" />
            <div className="flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setFixing(null)}>Skip</button>
              <button className="btn-primary" disabled={!fixText.trim()} onClick={saveFix}>Save answer</button>
            </div>
          </div>
        </div>
      )}
      {toast.node}
    </div>
  );
}
