"use client";

import { useEffect, useState } from "react";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-gray-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: string; tone?: "good" | "bad" }) {
  return (
    <div className="card">
      <div className="text-sm text-gray-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone === "good" ? "text-emerald-600" : tone === "bad" ? "text-red-600" : ""}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-gray-400">{hint}</div>}
    </div>
  );
}

const STATUS: Record<string, string> = {
  bot: "bg-gray-100 text-gray-700",
  handoff: "bg-red-100 text-red-700",
  human: "bg-amber-100 text-amber-800",
  resolved: "bg-emerald-100 text-emerald-700",
  ready: "bg-emerald-100 text-emerald-700",
  processing: "bg-blue-100 text-blue-700",
  pending: "bg-gray-100 text-gray-600",
  failed: "bg-red-100 text-red-700",
};
const LABEL: Record<string, string> = { bot: "AI", handoff: "Needs human", human: "With agent", resolved: "Resolved" };

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${STATUS[status] || "bg-gray-100"}`}>{LABEL[status] || status}</span>;
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="card py-12 text-center">
      <div className="font-medium">{title}</div>
      {children && <div className="mt-2 text-sm text-gray-500">{children}</div>}
    </div>
  );
}

export function useToast() {
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3500);
    return () => clearTimeout(t);
  }, [msg]);
  const node = msg ? (
    <div className={`fixed bottom-5 right-5 z-50 rounded-lg px-4 py-3 text-sm text-white shadow-lg ${msg.err ? "bg-red-600" : "bg-gray-900"}`}>
      {msg.text}
    </div>
  ) : null;
  return {
    node,
    ok: (text: string) => setMsg({ text }),
    err: (e: unknown) => setMsg({ text: e instanceof Error ? e.message : String(e), err: true }),
  };
}

export function BarChart({ data }: { data: { label: string; a: number; b: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.a));
  return (
    <div>
      <div className="flex h-40 items-end gap-[3px]">
        {data.map((d) => (
          <div key={d.label} className="group relative flex h-full flex-1 flex-col justify-end">
            <div className="w-full rounded-t bg-brand-500/80" style={{ height: `${(d.a / max) * 100}%` }}>
              <div className="w-full rounded-t bg-red-400" style={{ height: d.a ? `${(d.b / d.a) * 100}%` : 0 }} />
            </div>
            <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded bg-gray-900 px-2 py-1 text-xs text-white group-hover:block">
              {d.label}: {d.a} chats, {d.b} handoffs
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-gray-400">
        <span>{data[0]?.label}</span>
        <span className="flex gap-3">
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-brand-500" />Conversations</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-red-400" />Handoffs</span>
        </span>
        <span>{data[data.length - 1]?.label}</span>
      </div>
    </div>
  );
}
