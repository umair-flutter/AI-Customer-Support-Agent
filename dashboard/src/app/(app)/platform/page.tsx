"use client";

import { useEffect, useState } from "react";
import { Empty, PageHeader, Stat, useToast } from "@/components/ui";
import { useWorkspace } from "@/components/Shell";
import { api, timeAgo } from "@/lib/api";

type Client = {
  id: string;
  name: string;
  public_key: string;
  plan: string;
  status: "active" | "suspended";
  monthly_message_limit: number;
  billing_email: string | null;
  internal_notes: string;
  created_at: string;
  messages_this_month: number;
  tokens_this_month: number;
  owner_email: string | null;
  members: number;
  documents: number;
  conversations_30d: number;
  open_handoffs: number;
  last_activity: string | null;
};
type Totals = { clients: number; active: number; messages_this_month: number; tokens_this_month: number; over_80pct: number };
type Plans = Record<string, { label: string; monthly_message_limit: number | null }>;

const PLAN_KEYS = ["starter", "growth", "pro", "custom"];

function UsageBar({ used, limit }: { used: number; limit: number }) {
  const pct = limit ? Math.min(100, Math.round((100 * used) / limit)) : 0;
  const tone = pct >= 100 ? "bg-red-500" : pct >= 80 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <div className="min-w-[120px]">
      <div className="h-1.5 rounded bg-gray-100">
        <div className={`h-1.5 rounded ${tone}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1 text-xs text-gray-500">
        {used.toLocaleString()} / {limit.toLocaleString()} ({pct}%)
      </div>
    </div>
  );
}

export default function Platform() {
  const { me } = useWorkspace();
  const [items, setItems] = useState<Client[] | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [plans, setPlans] = useState<Plans>({});
  const [edit, setEdit] = useState<Client | null>(null);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState("");
  const toast = useToast();

  const load = () =>
    api<{ items: Client[]; totals: Totals }>("/platform/clients")
      .then((r) => {
        setItems(r.items);
        setTotals(r.totals);
      })
      .catch(toast.err);

  useEffect(() => {
    if (!me.is_platform_admin) return;
    load();
    api<Plans>("/platform/plans").then(setPlans).catch(() => {});
  }, []);

  if (!me.is_platform_admin) return <Empty title="Platform admins only">Add your email to PLATFORM_ADMIN_EMAILS on the server.</Empty>;

  const open = (c: Client) => {
    localStorage.setItem("workspace_id", c.id);
    window.location.href = "/";
  };

  const shown = (items || []).filter(
    (c) => !filter || `${c.name} ${c.owner_email} ${c.billing_email}`.toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <>
      <PageHeader
        title="All clients"
        subtitle="Your agency view: every client workspace, its plan and this month's AI usage."
        actions={<button className="btn-primary" onClick={() => setCreating(true)}>+ New client</button>}
      />
      {totals && (
        <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat label="Clients" value={totals.clients} hint={`${totals.active} active`} />
          <Stat label="AI messages this month" value={totals.messages_this_month.toLocaleString()} />
          <Stat label="Tokens this month" value={totals.tokens_this_month.toLocaleString()} hint="for your AI cost" />
          <Stat label="Near their limit" value={totals.over_80pct} hint="≥ 80% of monthly messages" tone={totals.over_80pct ? "bad" : undefined} />
        </div>
      )}
      <input className="input mb-4 max-w-sm" placeholder="Search clients…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      {items && !items.length ? (
        <Empty title="No clients yet">Create your first client workspace.</Empty>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-gray-100 text-left text-xs uppercase text-gray-400">
              <tr>
                <th className="px-4 py-3">Client</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Usage this month</th>
                <th className="px-4 py-3">Chats (30d)</th>
                <th className="px-4 py-3">Last activity</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {shown.map((c) => (
                <tr key={c.id} className={c.status === "suspended" ? "bg-gray-50 text-gray-400" : ""}>
                  <td className="px-4 py-3">
                    <div className="font-medium">
                      {c.name}
                      {c.status === "suspended" && <span className="badge ml-2 bg-red-100 text-red-700">Suspended</span>}
                      {c.open_handoffs > 0 && <span className="badge ml-2 bg-amber-100 text-amber-800">{c.open_handoffs} waiting</span>}
                    </div>
                    <div className="text-xs text-gray-400">{c.owner_email || "no owner"} · {c.documents} docs · {c.members} members</div>
                  </td>
                  <td className="px-4 py-3 capitalize">{c.plan}</td>
                  <td className="px-4 py-3"><UsageBar used={c.messages_this_month} limit={c.monthly_message_limit} /></td>
                  <td className="px-4 py-3">{c.conversations_30d}</td>
                  <td className="px-4 py-3 text-gray-500">{c.last_activity ? timeAgo(c.last_activity) : "—"}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    <button className="btn-secondary mr-2" onClick={() => open(c)}>Open</button>
                    <button className="btn-secondary" onClick={() => setEdit(c)}>Manage</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && <CreateClient plans={plans} onClose={() => setCreating(false)} onDone={() => { setCreating(false); load(); }} toast={toast} />}
      {edit && <ManageClient c={edit} plans={plans} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} toast={toast} />}
      {toast.node}
    </>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="card max-h-[90vh] w-full max-w-lg overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button className="text-gray-400 hover:text-gray-700" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

type ToastApi = ReturnType<typeof useToast>;

function PlanSelect({ plans, value, onChange }: { plans: Plans; value: string; onChange: (p: string) => void }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {PLAN_KEYS.map((k) => (
        <option key={k} value={k}>
          {plans[k]?.label || k}
          {plans[k]?.monthly_message_limit ? ` — ${plans[k].monthly_message_limit!.toLocaleString()} messages/mo` : ""}
        </option>
      ))}
    </select>
  );
}

function CreateClient({ plans, onClose, onDone, toast }: { plans: Plans; onClose: () => void; onDone: () => void; toast: ToastApi }) {
  const [f, setF] = useState({ name: "", owner_email: "", billing_email: "", plan: "starter", monthly_message_limit: "", send_invite: true });
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ invite_email_sent: boolean }>("/platform/clients", {
        method: "POST",
        json: {
          name: f.name,
          owner_email: f.owner_email,
          billing_email: f.billing_email || null,
          plan: f.plan,
          monthly_message_limit: f.monthly_message_limit ? Number(f.monthly_message_limit) : null,
          send_invite: f.send_invite,
        },
      });
      toast.ok(r.invite_email_sent ? "Client created — invite email sent" : "Client created — ask the owner to sign up with that email");
      onDone();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="New client" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div><label className="label">Business name</label><input className="input" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div><label className="label">Owner email</label><input className="input" type="email" required value={f.owner_email} onChange={(e) => setF({ ...f, owner_email: e.target.value })} /></div>
        <div><label className="label">Billing email (optional)</label><input className="input" type="email" placeholder="Defaults to the owner" value={f.billing_email} onChange={(e) => setF({ ...f, billing_email: e.target.value })} /></div>
        <div><label className="label">Plan</label><PlanSelect plans={plans} value={f.plan} onChange={(plan) => setF({ ...f, plan })} /></div>
        <div><label className="label">Custom monthly message limit (optional)</label><input className="input" type="number" min={0} placeholder="Use the plan's limit" value={f.monthly_message_limit} onChange={(e) => setF({ ...f, monthly_message_limit: e.target.value })} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.send_invite} onChange={(e) => setF({ ...f, send_invite: e.target.checked })} /> Email the owner an invite (needs SUPABASE_SERVICE_ROLE_KEY)</label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? "Creating…" : "Create client"}</button>
        </div>
      </form>
    </Modal>
  );
}

function ManageClient({ c, plans, onClose, onDone, toast }: { c: Client; plans: Plans; onClose: () => void; onDone: () => void; toast: ToastApi }) {
  const [f, setF] = useState({
    name: c.name,
    plan: c.plan,
    monthly_message_limit: String(c.monthly_message_limit),
    billing_email: c.billing_email || "",
    internal_notes: c.internal_notes || "",
  });
  const [confirmName, setConfirmName] = useState("");
  const [busy, setBusy] = useState(false);

  async function patch(json: Record<string, unknown>, msg: string) {
    setBusy(true);
    try {
      await api(`/platform/clients/${c.id}`, { method: "PATCH", json });
      toast.ok(msg);
      onDone();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    await patch(
      {
        name: f.name,
        plan: f.plan,
        monthly_message_limit: Number(f.monthly_message_limit),
        billing_email: f.billing_email || null,
        internal_notes: f.internal_notes,
      },
      "Saved",
    );
  }

  async function remove() {
    setBusy(true);
    try {
      await api(`/platform/clients/${c.id}?confirm=${encodeURIComponent(confirmName)}`, { method: "DELETE" });
      toast.ok("Client deleted");
      if (localStorage.getItem("workspace_id") === c.id) localStorage.removeItem("workspace_id");
      onDone();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Manage ${c.name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <div><label className="label">Business name</label><input className="input" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div>
          <label className="label">Plan</label>
          <PlanSelect plans={plans} value={f.plan} onChange={(plan) => setF({ ...f, plan, monthly_message_limit: String(plans[plan]?.monthly_message_limit ?? f.monthly_message_limit) })} />
        </div>
        <div><label className="label">Monthly AI message limit</label><input className="input" type="number" min={0} required value={f.monthly_message_limit} onChange={(e) => setF({ ...f, monthly_message_limit: e.target.value })} /></div>
        <div><label className="label">Billing email</label><input className="input" type="email" value={f.billing_email} onChange={(e) => setF({ ...f, billing_email: e.target.value })} /></div>
        <div>
          <label className="label">Internal notes (only platform admins see these)</label>
          <textarea className="input min-h-[80px]" placeholder="e.g. Pays $200/mo by bank transfer on the 1st" value={f.internal_notes} onChange={(e) => setF({ ...f, internal_notes: e.target.value })} />
        </div>
        <div className="text-xs text-gray-400">Widget key: <code>{c.public_key}</code> · created {new Date(c.created_at).toLocaleDateString()}</div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>Save</button>
        </div>
      </form>

      <div className="mt-6 border-t border-gray-100 pt-4">
        <div className="mb-2 text-sm font-medium">{c.status === "active" ? "Suspend client" : "Reactivate client"}</div>
        <p className="mb-2 text-xs text-gray-500">
          {c.status === "active"
            ? "The chat widget stops working on their website (e.g. unpaid invoice). No data is deleted."
            : "The chat widget starts working again straight away."}
        </p>
        {c.status === "active" ? (
          <button className="btn-secondary text-red-600" disabled={busy} onClick={() => confirm(`Suspend ${c.name}?`) && patch({ status: "suspended" }, "Client suspended")}>Suspend</button>
        ) : (
          <button className="btn-secondary" disabled={busy} onClick={() => patch({ status: "active" }, "Client reactivated")}>Reactivate</button>
        )}
      </div>

      <div className="mt-6 border-t border-red-100 pt-4">
        <div className="mb-2 text-sm font-medium text-red-700">Delete permanently</div>
        <p className="mb-2 text-xs text-gray-500">Deletes the workspace, documents, conversations and leads. This cannot be undone. Type <b>{c.name}</b> to confirm.</p>
        <div className="flex gap-2">
          <input className="input flex-1" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} placeholder={c.name} />
          <button className="btn-secondary text-red-600" disabled={busy || confirmName !== c.name} onClick={remove}>Delete</button>
        </div>
      </div>
    </Modal>
  );
}
