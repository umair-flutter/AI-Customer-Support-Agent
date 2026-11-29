"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BarChart, PageHeader, Stat } from "@/components/ui";
import { useWorkspace } from "@/components/Shell";
import { api } from "@/lib/api";

type A = {
  conversations: number; questions: number; handoffs: number; open_handoffs: number; unanswered: number; leads: number;
  resolution_rate: number | null; handoff_rate: number | null; csat: number | null; avg_latency_ms: number | null;
  daily: { day: string; conversations: number; handoffs: number }[];
  top_questions: { question: string; count: number }[];
  usage_this_month: { messages: number; monthly_message_limit: number; tokens_in: number; tokens_out: number };
};

const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);

export default function Overview() {
  const { ws } = useWorkspace();
  const [days, setDays] = useState(30);
  const [a, setA] = useState<A | null>(null);
  const [docs, setDocs] = useState<number | null>(null);

  useEffect(() => {
    api<A>(`/admin/analytics?days=${days}`).then(setA);
  }, [days]);
  useEffect(() => {
    api<any[]>("/admin/documents").then((d) => setDocs(d.length));
  }, []);

  const usage = a?.usage_this_month;
  const usagePct = usage ? Math.min(100, (usage.messages / Math.max(1, usage.monthly_message_limit)) * 100) : 0;

  return (
    <>
      <PageHeader
        title={`Welcome back 👋`}
        subtitle={`How ${ws.name}'s AI assistant is performing`}
        actions={
          <select className="input w-auto" value={days} onChange={(e) => setDays(+e.target.value)}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        }
      />

      {docs === 0 && (
        <div className="card mb-6 border-brand-200 bg-brand-50">
          <h2 className="font-semibold">Get started in 3 steps</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-gray-700">
            <li><Link className="text-brand-700 underline" href="/documents">Add your FAQs, policies or website</Link> to the knowledge base.</li>
            <li><Link className="text-brand-700 underline" href="/install">Test the bot</Link> and tweak its look in Settings.</li>
            <li>Copy the one-line script tag onto your website.</li>
          </ol>
        </div>
      )}

      {a && a.open_handoffs > 0 && (
        <Link href="/conversations?status=handoff" className="card mb-6 flex items-center justify-between border-red-200 bg-red-50 hover:bg-red-100">
          <span className="font-medium text-red-800">🙋 {a.open_handoffs} customer{a.open_handoffs > 1 ? "s" : ""} waiting for a human</span>
          <span className="text-sm text-red-700">Reply now →</span>
        </Link>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Conversations" value={a?.conversations ?? "—"} hint={`${a?.questions ?? 0} questions asked`} />
        <Stat label="Resolved by AI" value={pct(a?.resolution_rate ?? null)} tone="good" hint="No handoff, no unanswered" />
        <Stat label="Handoff rate" value={pct(a?.handoff_rate ?? null)} hint={`${a?.handoffs ?? 0} handed to humans`} />
        <Stat label="Customer satisfaction" value={pct(a?.csat ?? null)} hint="👍 share of all ratings" />
        <Stat label="Unanswered questions" value={a?.unanswered ?? "—"} tone={a?.unanswered ? "bad" : undefined} hint="Fix them in Knowledge gaps" />
        <Stat label="Leads captured" value={a?.leads ?? "—"} />
        <Stat label="Avg. response time" value={a?.avg_latency_ms ? `${(a.avg_latency_ms / 1000).toFixed(1)}s` : "—"} />
        <div className="card">
          <div className="text-sm text-gray-500">AI messages this month</div>
          <div className="mt-1 text-2xl font-semibold">
            {usage?.messages ?? 0}
            <span className="text-sm font-normal text-gray-400"> / {usage?.monthly_message_limit ?? "—"}</span>
          </div>
          <div className="mt-2 h-1.5 rounded bg-gray-100">
            <div className={`h-1.5 rounded ${usagePct > 90 ? "bg-red-500" : "bg-brand-500"}`} style={{ width: `${usagePct}%` }} />
          </div>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <div className="card lg:col-span-3">
          <h2 className="mb-4 font-semibold">Daily conversations</h2>
          {a && <BarChart data={a.daily.map((d) => ({ label: d.day.slice(5), a: d.conversations, b: d.handoffs }))} />}
        </div>
        <div className="card lg:col-span-2">
          <h2 className="mb-3 font-semibold">Top questions</h2>
          {a?.top_questions.length ? (
            <ul className="space-y-2 text-sm">
              {a.top_questions.map((q) => (
                <li key={q.question} className="flex justify-between gap-3">
                  <span className="truncate text-gray-700" title={q.question}>{q.question}</span>
                  <span className="badge bg-gray-100 text-gray-600">{q.count}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-gray-400">No questions yet.</p>
          )}
        </div>
      </div>
    </>
  );
}
