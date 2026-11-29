"use client";

import { useEffect, useState } from "react";
import { PageHeader, useToast } from "@/components/ui";
import { useWorkspace } from "@/components/Shell";
import { api } from "@/lib/api";

type Member = { id: string; email: string; role: string; joined: boolean; created_at: string };

export default function Team() {
  const { ws } = useWorkspace();
  const [members, setMembers] = useState<Member[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("agent");
  const toast = useToast();
  const canManage = ws.role === "owner" || ws.role === "admin";

  const load = () => api<Member[]>("/admin/members").then(setMembers).catch(toast.err);
  useEffect(() => void load(), []);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ invite_email_sent: boolean }>("/admin/members", { method: "POST", json: { email, role } });
      toast.ok(r.invite_email_sent ? "Invite email sent" : "Added — ask them to sign up with this email");
      setEmail("");
      load();
    } catch (e) {
      toast.err(e);
    }
  }

  async function remove(m: Member) {
    if (!confirm(`Remove ${m.email}?`)) return;
    await api(`/admin/members/${m.id}`, { method: "DELETE" }).catch(toast.err);
    load();
  }

  return (
    <>
      <PageHeader title="Team" subtitle="Admins manage settings and the knowledge base. Agents reply to customers." />
      {canManage && (
        <form onSubmit={invite} className="card mb-6 flex flex-wrap gap-2">
          <input className="input flex-1" type="email" required placeholder="teammate@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <select className="input w-auto" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="agent">Agent</option>
            <option value="admin">Admin</option>
          </select>
          <button className="btn-primary">Invite</button>
        </form>
      )}
      <div className="card divide-y divide-gray-100 p-0">
        {members.map((m) => (
          <div key={m.id} className="flex items-center gap-3 px-5 py-3 text-sm">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 font-medium text-brand-700">{m.email[0].toUpperCase()}</div>
            <div className="flex-1">
              <div>{m.email}</div>
              <div className="text-xs text-gray-400">{m.joined ? "Active" : "Invited — hasn't signed in yet"}</div>
            </div>
            <span className="badge bg-gray-100 capitalize text-gray-600">{m.role}</span>
            {canManage && m.role !== "owner" && <button className="text-xs text-red-600" onClick={() => remove(m)}>Remove</button>}
          </div>
        ))}
      </div>
      {toast.node}
    </>
  );
}
