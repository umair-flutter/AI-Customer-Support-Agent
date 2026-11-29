"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Empty, PageHeader, useToast } from "@/components/ui";
import { api, timeAgo } from "@/lib/api";

type Gap = { message_id: string; conversation_id: string; created_at: string; question: string | null; kb_fixed: boolean };

export default function Unanswered() {
  const [items, setItems] = useState<Gap[] | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const toast = useToast();

  const load = () => api<Gap[]>("/admin/unanswered").then(setItems).catch(toast.err);
  useEffect(() => void load(), []);

  async function answer(g: Gap) {
    try {
      await api(`/admin/unanswered/${g.message_id}/answer`, { method: "POST", json: { answer: answers[g.message_id] } });
      toast.ok("Added to the knowledge base ✔");
      load();
    } catch (e) {
      toast.err(e);
    }
  }

  async function dismiss(g: Gap) {
    await api(`/admin/unanswered/${g.message_id}/dismiss`, { method: "POST" }).catch(toast.err);
    load();
  }

  return (
    <>
      <PageHeader
        title="Knowledge gaps"
        subtitle="Questions the bot couldn't answer (or answers you marked bad). Write the answer once — the bot learns it instantly."
      />
      {items && !items.length ? (
        <Empty title="No gaps 🎉">Your bot answered everything it was asked.</Empty>
      ) : (
        <div className="space-y-3">
          {items?.map((g) => (
            <div key={g.message_id} className="card">
              <div className="flex items-start justify-between gap-3">
                <div className="font-medium">“{g.question || "(question not found)"}”</div>
                <div className="flex shrink-0 gap-3 text-xs text-gray-400">
                  <span>{timeAgo(g.created_at)}</span>
                  <Link className="text-brand-600" href={`/conversations/${g.conversation_id}`}>View chat</Link>
                </div>
              </div>
              <textarea
                className="input mt-3"
                rows={2}
                placeholder="Type the correct answer…"
                value={answers[g.message_id] || ""}
                onChange={(e) => setAnswers({ ...answers, [g.message_id]: e.target.value })}
              />
              <div className="mt-2 flex justify-end gap-2">
                <button className="btn-secondary" onClick={() => dismiss(g)}>Dismiss</button>
                <button className="btn-primary" disabled={!answers[g.message_id]?.trim()} onClick={() => answer(g)}>Add to knowledge base</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {toast.node}
    </>
  );
}
