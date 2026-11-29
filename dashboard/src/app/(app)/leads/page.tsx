"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Empty, PageHeader, useToast } from "@/components/ui";
import { api, download } from "@/lib/api";

type Lead = { id: string; name: string | null; email: string; phone: string | null; conversation_id: string | null; created_at: string };

export default function Leads() {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const toast = useToast();
  useEffect(() => {
    api<Lead[]>("/admin/leads").then(setLeads).catch(toast.err);
  }, []);

  return (
    <>
      <PageHeader
        title="Leads"
        subtitle="Visitors who left their contact details in the chat. Send them to your CRM with the webhook in Settings."
        actions={<button className="btn-secondary" onClick={() => download("/admin/export/leads.csv", "leads.csv").catch(toast.err)}>Export CSV</button>}
      />
      {leads && !leads.length ? (
        <Empty title="No leads yet">Turn on lead capture in Settings → Widget.</Empty>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-gray-100 text-left text-xs uppercase text-gray-400">
              <tr><th className="px-5 py-3">Name</th><th className="px-3 py-3">Email</th><th className="px-3 py-3">Phone</th><th className="px-3 py-3">Captured</th><th className="px-5 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {leads?.map((l) => (
                <tr key={l.id}>
                  <td className="px-5 py-3">{l.name || "—"}</td>
                  <td className="px-3 py-3"><a className="text-brand-600" href={`mailto:${l.email}`}>{l.email}</a></td>
                  <td className="px-3 py-3">{l.phone || "—"}</td>
                  <td className="px-3 py-3 text-gray-500">{new Date(l.created_at).toLocaleString()}</td>
                  <td className="px-5 py-3 text-right">{l.conversation_id && <Link className="text-xs text-brand-600" href={`/conversations/${l.conversation_id}`}>View chat →</Link>}</td>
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
