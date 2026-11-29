"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Empty, PageHeader, StatusBadge, useToast } from "@/components/ui";
import { api, download, timeAgo } from "@/lib/api";

type Conv = {
  id: string; status: string; customer_name: string | null; customer_email: string | null; first_question: string | null;
  message_count: number; has_unanswered: boolean; rating: number | null; last_message_at: string; handoff_reason: string | null;
};

const TABS = [
  { v: "", label: "All" },
  { v: "handoff", label: "Needs human" },
  { v: "human", label: "With agent" },
  { v: "bot", label: "AI" },
  { v: "resolved", label: "Resolved" },
  { v: "unanswered", label: "Unanswered" },
];

function List() {
  const sp = useSearchParams();
  const router = useRouter();
  const status = sp.get("status") || "";
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: Conv[]; total: number } | null>(null);
  const toast = useToast();

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page) });
    if (status === "unanswered") params.set("unanswered", "true");
    else if (status) params.set("status", status);
    if (q) params.set("q", q);
    const load = () => api(`/admin/conversations?${params}`).then(setData).catch(toast.err);
    const t = setTimeout(load, q ? 300 : 0);
    const id = setInterval(load, 10000);
    return () => (clearTimeout(t), clearInterval(id));
  }, [status, q, page]);

  return (
    <>
      <PageHeader
        title="Conversations"
        subtitle="Every chat, live. Chats waiting for a human are pinned to the top."
        actions={<button className="btn-secondary" onClick={() => download("/admin/export/conversations.csv", "conversations.csv").catch(toast.err)}>Export CSV</button>}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <button
            key={t.v}
            onClick={() => (setPage(1), router.push(t.v ? `/conversations?status=${t.v}` : "/conversations"))}
            className={`rounded-full px-3 py-1.5 text-sm ${status === t.v ? "bg-gray-900 text-white" : "bg-white text-gray-600 ring-1 ring-gray-200 hover:bg-gray-50"}`}
          >
            {t.label}
          </button>
        ))}
        <input className="input ml-auto max-w-xs" placeholder="Search messages, email, name…" value={q} onChange={(e) => (setPage(1), setQ(e.target.value))} />
      </div>

      {data && !data.items.length ? (
        <Empty title="No conversations here yet">Install the widget on your site or test it on the Install page.</Empty>
      ) : (
        <div className="card divide-y divide-gray-100 p-0">
          {data?.items.map((c) => (
            <Link key={c.id} href={`/conversations/${c.id}`} className="flex items-center gap-4 px-5 py-3.5 hover:bg-gray-50">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{c.customer_name || c.customer_email || "Anonymous visitor"}</span>
                  <StatusBadge status={c.status} />
                  {c.has_unanswered && <span className="badge bg-orange-100 text-orange-700">unanswered</span>}
                  {c.rating === 1 && <span title="Customer rated 👍">👍</span>}
                  {c.rating === -1 && <span title="Customer rated 👎">👎</span>}
                </div>
                <div className="mt-0.5 truncate text-sm text-gray-500">{c.first_question || "—"}</div>
              </div>
              <div className="text-right text-xs text-gray-400">
                <div>{timeAgo(c.last_message_at)}</div>
                <div>{c.message_count} msgs</div>
              </div>
            </Link>
          ))}
        </div>
      )}
      {data && data.total > 30 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          <button className="btn-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>← Prev</button>
          <span>Page {page} of {Math.ceil(data.total / 30)}</span>
          <button className="btn-secondary" disabled={page * 30 >= data.total} onClick={() => setPage(page + 1)}>Next →</button>
        </div>
      )}
      {toast.node}
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <List />
    </Suspense>
  );
}
