"use client";

import { useEffect, useState } from "react";
import { PageHeader, useToast } from "@/components/ui";
import { api } from "@/lib/api";

type Client = Record<string, any>;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const TABS = ["Widget", "AI behaviour", "Handoff & alerts", "Integrations", "Security & privacy"] as const;

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

export default function Settings() {
  const [c, setC] = useState<Client | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Widget");
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  useEffect(() => {
    api<Client>("/admin/client").then(setC).catch(toast.err);
  }, []);

  if (!c) return <div className="text-gray-400">Loading…</div>;
  const set = (k: string, v: any) => setC({ ...c, [k]: v });
  const readOnly = c.my_role === "agent";
  const hours = c.business_hours as { tz: string; days: Record<string, [string, string]> } | null;

  async function save() {
    setSaving(true);
    try {
      const { id, public_key, created_at, my_role, plan, monthly_message_limit, status, internal_notes, last_report_at, ...body } = c!;
      const next = await api<Client>("/admin/client", { method: "PATCH", json: body });
      setC(next);
      toast.ok("Settings saved");
    } catch (e) {
      toast.err(e);
    } finally {
      setSaving(false);
    }
  }

  async function testAlert() {
    try {
      await save();
      await api("/admin/client/test-alert", { method: "POST" });
      toast.ok("Test alert sent — check Slack / email.");
    } catch (e) {
      toast.err(e);
    }
  }

  async function sendReport() {
    try {
      await save();
      const r = await api<{ sent: boolean; smtp_configured: boolean }>("/admin/reports/weekly/preview", { method: "POST" });
      if (!r.smtp_configured) toast.err(new Error("Email isn't set up on the server (SMTP_HOST)"));
      else toast.ok(r.sent ? "Report sent — check your inbox" : "No conversations in the last 7 days, so there's nothing to report yet");
    } catch (e) {
      toast.err(e);
    }
  }

  const lines = (v: string[] | null) => (v || []).join("\n");
  const toLines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

  return (
    <>
      <PageHeader
        title="Settings"
        actions={!readOnly && <button className="btn-primary" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save changes"}</button>}
      />
      <div className="mb-6 flex flex-wrap gap-1 border-b border-gray-200">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`-mb-px border-b-2 px-4 py-2 text-sm ${tab === t ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-gray-500 hover:text-gray-800"}`}>
            {t}
          </button>
        ))}
      </div>

      <fieldset disabled={readOnly} className="card max-w-3xl space-y-5">
        {tab === "Widget" && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Business name"><input className="input" value={c.name} onChange={(e) => set("name", e.target.value)} /></Field>
              <Field label="Assistant name"><input className="input" value={c.bot_name} onChange={(e) => set("bot_name", e.target.value)} /></Field>
              <Field label="Brand colour">
                <div className="flex gap-2">
                  <input type="color" className="h-10 w-14 rounded border" value={c.brand_color} onChange={(e) => set("brand_color", e.target.value)} />
                  <input className="input" value={c.brand_color} onChange={(e) => set("brand_color", e.target.value)} />
                </div>
              </Field>
              <Field label="Logo / avatar URL" hint="Square image, at least 80×80px">
                <input className="input" value={c.logo_url || ""} onChange={(e) => set("logo_url", e.target.value || null)} placeholder="https://…/logo.png" />
              </Field>
              <Field label="Position">
                <select className="input" value={c.widget_position} onChange={(e) => set("widget_position", e.target.value)}>
                  <option value="right">Bottom right</option>
                  <option value="left">Bottom left</option>
                </select>
              </Field>
              <Field label="Lead capture" hint="Collect name + email from visitors">
                <select className="input" value={c.lead_capture_mode} onChange={(e) => set("lead_capture_mode", e.target.value)}>
                  <option value="off">Off</option>
                  <option value="on_handoff">Ask for email when handing off to a human</option>
                  <option value="before_chat">Require name + email before chatting</option>
                </select>
              </Field>
            </div>
            <Field label="Welcome message (Markdown allowed)">
              <textarea className="input" rows={2} value={c.welcome_message} onChange={(e) => set("welcome_message", e.target.value)} />
            </Field>
            <Field label="Suggested questions" hint="One per line, up to 6 — shown as clickable chips">
              <textarea className="input" rows={4} value={lines(c.suggested_questions)} onChange={(e) => set("suggested_questions", e.target.value.split("\n"))} onBlur={(e) => set("suggested_questions", toLines(e.target.value))} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={c.show_branding} onChange={(e) => set("show_branding", e.target.checked)} /> Show “Powered by AI” label
            </label>
          </>
        )}

        {tab === "AI behaviour" && (
          <>
            <Field label="Tone of voice" hint='e.g. "friendly and concise", "formal", "playful, uses emojis"'>
              <input className="input" value={c.tone} onChange={(e) => set("tone", e.target.value)} />
            </Field>
            <Field label="Reply language" hint="Auto = reply in whatever language the customer writes (multi-language support)">
              <select className="input" value={c.default_language} onChange={(e) => set("default_language", e.target.value)}>
                {["auto", "English", "Spanish", "French", "German", "Portuguese", "Italian", "Dutch", "Arabic", "Urdu", "Hindi", "Turkish"].map((l) => (
                  <option key={l} value={l}>{l === "auto" ? "Auto-detect (recommended)" : l}</option>
                ))}
              </select>
            </Field>
            <Field label={`Confidence threshold: ${Math.round(c.confidence_threshold * 100)}%`} hint="Higher = the bot says “I don't know” more often and hands off sooner. 25–40% works for most knowledge bases.">
              <input type="range" min={0.1} max={0.7} step={0.01} className="w-full" value={c.confidence_threshold} onChange={(e) => set("confidence_threshold", +e.target.value)} />
            </Field>
            <Field label="Extra instructions" hint="Business rules the AI must follow, e.g. “Never promise refunds — say a team member will review it.”">
              <textarea className="input" rows={4} value={c.custom_instructions} onChange={(e) => set("custom_instructions", e.target.value)} />
            </Field>
          </>
        )}

        {tab === "Handoff & alerts" && (
          <>
            <Field label="Slack incoming webhook URL" hint="Slack → Apps → Incoming Webhooks → Add to channel. Alerts arrive in seconds with a “Reply” button.">
              <input className="input" value={c.slack_webhook_url || ""} onChange={(e) => set("slack_webhook_url", e.target.value || null)} placeholder="https://hooks.slack.com/services/…" />
            </Field>
            <Field label="Alert emails" hint="One per line. Each handoff sends the full transcript.">
              <textarea className="input" rows={3} value={lines(c.handoff_emails)} onChange={(e) => set("handoff_emails", e.target.value.split("\n"))} onBlur={(e) => set("handoff_emails", toLines(e.target.value))} />
            </Field>
            <Field label="Generic webhook (Zapier / Make / n8n / CRM)" hint='Receives JSON for "handoff" and "lead" events.'>
              <input className="input" value={c.generic_webhook_url || ""} onChange={(e) => set("generic_webhook_url", e.target.value || null)} placeholder="https://hooks.zapier.com/…" />
            </Field>
            <div>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={!!hours} onChange={(e) => set("business_hours", e.target.checked ? { tz: Intl.DateTimeFormat().resolvedOptions().timeZone, days: Object.fromEntries(DAYS.slice(0, 5).map((d) => [d, ["09:00", "17:00"]])) } : null)} />
                Business hours (outside them the bot says the team will reply by email)
              </label>
              {hours && (
                <div className="mt-3 space-y-2 rounded-lg bg-gray-50 p-4">
                  <input className="input" value={hours.tz} onChange={(e) => set("business_hours", { ...hours, tz: e.target.value })} placeholder="Europe/London" />
                  {DAYS.map((d) => {
                    const span = hours.days[d];
                    return (
                      <div key={d} className="flex items-center gap-2 text-sm">
                        <label className="flex w-20 items-center gap-2 capitalize">
                          <input type="checkbox" checked={!!span} onChange={(e) => {
                            const days = { ...hours.days };
                            if (e.target.checked) days[d] = ["09:00", "17:00"];
                            else delete days[d];
                            set("business_hours", { ...hours, days });
                          }} />
                          {d}
                        </label>
                        {span ? (
                          <>
                            <input type="time" className="input w-32" value={span[0]} onChange={(e) => set("business_hours", { ...hours, days: { ...hours.days, [d]: [e.target.value, span[1]] } })} />
                            –
                            <input type="time" className="input w-32" value={span[1]} onChange={(e) => set("business_hours", { ...hours, days: { ...hours.days, [d]: [span[0], e.target.value] } })} />
                          </>
                        ) : (
                          <span className="text-gray-400">Closed</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <button type="button" className="btn-secondary" onClick={testAlert}>Save & send a test alert</button>

            <h3 className="pt-4 font-semibold">📈 Weekly report & usage notices</h3>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={c.weekly_report ?? true} onChange={(e) => set("weekly_report", e.target.checked)} />
              Email a weekly summary: chats, % solved by AI, leads and the questions the bot couldn't answer
            </label>
            <Field label="Send reports and usage notices to" hint="Leave empty to send to the workspace owner and admins. You're also emailed at 80% and 100% of your monthly AI messages.">
              <input className="input" type="email" value={c.billing_email || ""} onChange={(e) => set("billing_email", e.target.value || null)} placeholder="owner@yourstore.com" />
            </Field>
            <button type="button" className="btn-secondary" onClick={sendReport}>Save & email this week's report now</button>
          </>
        )}

        {tab === "Integrations" && (
          <>
            <h3 className="font-semibold">🛍️ Shopify order lookup</h3>
            <p className="text-sm text-gray-500">
              Customers can ask “where is my order #1042?”. The bot only reveals an order when the customer gives the matching
              email too. Create a custom app in Shopify Admin → Settings → Apps → Develop apps, with the <code>read_orders</code> scope.
            </p>
            <Field label="Shop domain"><input className="input" value={c.shopify_domain || ""} onChange={(e) => set("shopify_domain", e.target.value || null)} placeholder="your-store.myshopify.com" /></Field>
            <Field label="Admin API access token"><input className="input" type="password" value={c.shopify_access_token || ""} onChange={(e) => set("shopify_access_token", e.target.value || null)} placeholder="shpat_…" /></Field>
          </>
        )}

        {tab === "Security & privacy" && (
          <>
            <Field label="Allowed domains" hint="One per line (subdomains included). Leave empty to allow any site — fine for testing, NOT for production.">
              <textarea className="input" rows={3} value={lines(c.allowed_domains)} onChange={(e) => set("allowed_domains", e.target.value.split("\n"))} onBlur={(e) => set("allowed_domains", toLines(e.target.value))} placeholder="yourstore.com" />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={c.redact_pii} onChange={(e) => set("redact_pii", e.target.checked)} />
              Redact card numbers, IBANs and SSNs before storing messages or sending them to the AI
            </label>
            <Field label="Privacy policy link" hint="Shown in the chat window (“By chatting you agree to our privacy policy”). Required in the EU/UK under GDPR.">
              <input className="input" type="url" value={c.privacy_policy_url || ""} onChange={(e) => set("privacy_policy_url", e.target.value || null)} placeholder="https://yourstore.com/privacy" />
            </Field>
            <Field label="Delete conversations after (days)" hint="Data retention for GDPR. Runs automatically.">
              <input className="input w-40" type="number" min={7} max={3650} value={c.retention_days} onChange={(e) => set("retention_days", +e.target.value)} />
            </Field>
            <div className="rounded-lg bg-gray-50 p-4 text-sm text-gray-600">
              Plan: <b className="capitalize">{c.plan}</b> · AI message limit: <b>{c.monthly_message_limit}</b>/month. When the limit is reached the bot hands chats to your team instead of answering.
            </div>
          </>
        )}
      </fieldset>
      {toast.node}
    </>
  );
}
