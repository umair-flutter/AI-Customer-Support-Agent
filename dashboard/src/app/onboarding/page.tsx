"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { signOut } from "@/lib/supabase";

export default function Onboarding() {
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const c = await api<{ id: string }>("/admin/clients", { method: "POST", json: { name } });
      localStorage.setItem("workspace_id", c.id);
      window.location.href = "/documents";
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={create} className="card w-full max-w-md space-y-4">
        <h1 className="text-xl font-semibold">Create your workspace</h1>
        <p className="text-sm text-gray-500">
          One workspace = one business (one chat widget, one knowledge base). Agencies can create one per client.
        </p>
        <div>
          <label className="label">Business name</label>
          <input className="input" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Store" />
        </div>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <button className="btn-primary w-full" disabled={busy}>Create workspace</button>
        <button type="button" className="w-full text-sm text-gray-500" onClick={signOut}>Sign out</button>
      </form>
    </div>
  );
}
