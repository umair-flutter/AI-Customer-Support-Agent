"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { DEV_BYPASS, supabase } from "@/lib/supabase";

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "magic" | "signup">("password");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (DEV_BYPASS) return void router.replace("/");
    supabase()
      .auth.getSession()
      .then(({ data }) => data.session && router.replace("/"));
    const { data } = supabase().auth.onAuthStateChange((_e, s) => s && router.replace("/"));
    return () => data.subscription.unsubscribe();
  }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const auth = supabase().auth;
    const redirect = `${window.location.origin}/`;
    const { error } =
      mode === "magic"
        ? await auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } })
        : mode === "signup"
          ? await auth.signUp({ email, password, options: { emailRedirectTo: redirect } })
          : await auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) return setMsg(error.message);
    if (mode === "magic") setMsg("Check your inbox for a login link.");
    else if (mode === "signup") setMsg("Account created. Check your inbox to confirm your email.");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 to-white p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-xl font-bold text-white">S</div>
          <h1 className="text-xl font-semibold">{mode === "signup" ? "Create your account" : "Sign in to Support AI"}</h1>
        </div>
        <div>
          <label className="label">Email</label>
          <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </div>
        {mode !== "magic" && (
          <div>
            <label className="label">Password</label>
            <input className="input" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "signup" ? "new-password" : "current-password"} />
          </div>
        )}
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? "…" : mode === "magic" ? "Email me a login link" : mode === "signup" ? "Create account" : "Sign in"}
        </button>
        {msg && <p className="text-center text-sm text-gray-600">{msg}</p>}
        <div className="flex justify-between text-sm text-brand-600">
          <button type="button" onClick={() => setMode(mode === "magic" ? "password" : "magic")}>
            {mode === "magic" ? "Use password" : "Use magic link"}
          </button>
          <button type="button" onClick={() => setMode(mode === "signup" ? "password" : "signup")}>
            {mode === "signup" ? "Have an account? Sign in" : "Create account"}
          </button>
        </div>
        <p className="border-t border-gray-100 pt-3 text-center text-xs text-gray-400">
          <a href="/privacy" className="hover:underline">Privacy</a> · <a href="/terms" className="hover:underline">Terms</a>
        </p>
      </form>
    </div>
  );
}
