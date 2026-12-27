"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { signOut } from "@/lib/supabase";

export type Workspace = { id: string; name: string; public_key: string; role: "owner" | "admin" | "agent" };
type Me = { email: string; is_platform_admin: boolean; workspaces: Workspace[] };

const Ctx = createContext<{ me: Me; ws: Workspace; openHandoffs: number } | null>(null);
export const useWorkspace = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWorkspace outside Shell");
  return c;
};

const NAV = [
  { href: "/", label: "Overview", icon: "📊" },
  { href: "/conversations", label: "Conversations", icon: "💬", badge: true },
  { href: "/unanswered", label: "Knowledge gaps", icon: "❓" },
  { href: "/documents", label: "Knowledge base", icon: "📚" },
  { href: "/leads", label: "Leads", icon: "🎯" },
  { href: "/install", label: "Install & test", icon: "🧩" },
  { href: "/settings", label: "Settings", icon: "⚙️" },
  { href: "/team", label: "Team", icon: "👥" },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ws, setWs] = useState<Workspace | null>(null);
  const [openHandoffs, setOpenHandoffs] = useState(0);
  const [menu, setMenu] = useState(false);
  const router = useRouter();
  const path = usePathname();

  useEffect(() => {
    api<Me>("/admin/me")
      .then((m) => {
        if (!m.workspaces.length) return router.replace("/onboarding");
        const saved = localStorage.getItem("workspace_id");
        const w = m.workspaces.find((x) => x.id === saved) || m.workspaces[0];
        localStorage.setItem("workspace_id", w.id);
        setMe(m);
        setWs(w);
      })
      .catch(() => router.replace("/login"));
  }, [router]);

  // Live badge + browser notification for new handoffs.
  useEffect(() => {
    if (!ws) return;
    let prev = -1;
    const tick = () =>
      api<{ total: number }>("/admin/conversations?status=handoff&page_size=1")
        .then((r) => {
          if (prev >= 0 && r.total > prev && document.hidden && "Notification" in window && Notification.permission === "granted") {
            new Notification("A customer needs a human", { body: `${ws.name}: ${r.total} waiting` });
          }
          prev = r.total;
          setOpenHandoffs(r.total);
        })
        .catch(() => {});
    tick();
    const id = setInterval(tick, 15000);
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
    return () => clearInterval(id);
  }, [ws]);

  useEffect(() => setMenu(false), [path]);

  if (!me || !ws) {
    return <div className="flex h-screen items-center justify-center text-gray-400">Loading…</div>;
  }

  const switchWs = (id: string) => {
    localStorage.setItem("workspace_id", id);
    window.location.href = "/";
  };

  return (
    <Ctx.Provider value={{ me, ws, openHandoffs }}>
      <div className="flex min-h-screen">
        <aside
          className={`fixed inset-y-0 left-0 z-30 w-64 transform border-r border-gray-200 bg-white transition md:translate-x-0 ${menu ? "translate-x-0" : "-translate-x-full"}`}
        >
          <div className="flex h-16 items-center gap-2 border-b border-gray-100 px-5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 font-bold text-white">S</div>
            <span className="font-semibold">Support AI</span>
          </div>
          <div className="p-3">
            <select className="input" value={ws.id} onChange={(e) => (e.target.value === "__new" ? router.push("/onboarding") : switchWs(e.target.value))}>
              {me.workspaces.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
              {me.is_platform_admin && <option value="__new">+ New client workspace</option>}
            </select>
          </div>
          <nav className="space-y-0.5 px-3">
            {[...NAV, ...(me.is_platform_admin ? [{ href: "/platform", label: "All clients (agency)", icon: "🏢" }] : [])].map((n: { href: string; label: string; icon: string; badge?: boolean }) => {
              const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${active ? "bg-brand-50 font-medium text-brand-700" : "text-gray-600 hover:bg-gray-50"}`}
                >
                  <span>{n.icon}</span>
                  <span className="flex-1">{n.label}</span>
                  {n.badge && openHandoffs > 0 && <span className="badge bg-red-500 text-white">{openHandoffs}</span>}
                </Link>
              );
            })}
          </nav>
          <div className="absolute inset-x-0 bottom-0 border-t border-gray-100 p-4 text-sm">
            <div className="truncate text-gray-700">{me.email}</div>
            <div className="mb-2 text-xs capitalize text-gray-400">{ws.role}</div>
            <button className="text-gray-500 hover:text-gray-900" onClick={signOut}>Sign out</button>
          </div>
        </aside>
        {menu && <div className="fixed inset-0 z-20 bg-black/30 md:hidden" onClick={() => setMenu(false)} />}
        <main className="flex-1 md:ml-64">
          <div className="sticky top-0 z-10 flex h-14 items-center border-b border-gray-200 bg-white px-4 md:hidden">
            <button className="btn-secondary" onClick={() => setMenu(true)}>☰</button>
            <span className="ml-3 font-semibold">{ws.name}</span>
          </div>
          <div className="mx-auto max-w-6xl p-4 md:p-8">{children}</div>
        </main>
      </div>
    </Ctx.Provider>
  );
}
