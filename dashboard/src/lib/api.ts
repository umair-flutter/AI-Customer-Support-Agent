import { getToken } from "./supabase";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");
export const WIDGET_URL = process.env.NEXT_PUBLIC_WIDGET_URL || "http://localhost:3000/widget.js";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function workspaceId(): string | null {
  return typeof window === "undefined" ? null : localStorage.getItem("workspace_id");
}

async function headers(extra?: HeadersInit): Promise<Headers> {
  const h = new Headers(extra);
  const token = await getToken();
  if (token) h.set("Authorization", `Bearer ${token}`);
  const ws = workspaceId();
  if (ws) h.set("X-Client-Id", ws);
  return h;
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const h = await headers(rest.headers);
  if (json !== undefined) h.set("Content-Type", "application/json");
  const r = await fetch(API_URL + path, { ...rest, headers: h, body: json !== undefined ? JSON.stringify(json) : rest.body });
  if (r.status === 401 && typeof window !== "undefined") {
    window.location.href = "/login";
  }
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    const detail = Array.isArray(body.detail) ? body.detail.map((d: any) => d.msg).join(", ") : body.detail;
    throw new ApiError(r.status, detail || r.statusText);
  }
  const ct = r.headers.get("content-type") || "";
  return (ct.includes("application/json") ? r.json() : r.text()) as Promise<T>;
}

export async function download(path: string, filename: string) {
  const r = await fetch(API_URL + path, { headers: await headers() });
  if (!r.ok) throw new ApiError(r.status, "Download failed");
  const url = URL.createObjectURL(await r.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

export function timeAgo(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}
