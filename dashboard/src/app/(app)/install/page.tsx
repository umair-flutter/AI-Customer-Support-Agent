"use client";

import { useEffect, useState } from "react";
import { PageHeader, useToast } from "@/components/ui";
import { useWorkspace } from "@/components/Shell";
import { API_URL, WIDGET_URL, api } from "@/lib/api";

export default function Install() {
  const { ws } = useWorkspace();
  const [key, setKey] = useState(ws.public_key);
  const toast = useToast();
  const snippet = `<script src="${WIDGET_URL}" data-client-id="${key}" data-api-url="${API_URL}" async></script>`;

  // Load the real widget on this page so admins can test it exactly as customers see it.
  useEffect(() => {
    const s = document.createElement("script");
    s.src = WIDGET_URL;
    s.async = true;
    s.dataset.clientId = key;
    s.dataset.apiUrl = API_URL;
    s.dataset.open = "true";
    document.body.appendChild(s);
    return () => {
      s.remove();
      document.getElementById("support-widget-root")?.remove();
      (window as any).__supportWidgetLoaded = false;
    };
  }, [key]);

  async function rotate() {
    if (!confirm("Rotate the public key? The old script tag will stop working until you update your website.")) return;
    try {
      const r = await api<{ public_key: string }>("/admin/client/rotate-key", { method: "POST" });
      setKey(r.public_key);
      toast.ok("Key rotated — update the snippet on your site.");
    } catch (e) {
      toast.err(e);
    }
  }

  return (
    <>
      <PageHeader title="Install & test" subtitle="Your live widget is open in the corner of this page — try it now." />
      <div className="card space-y-4">
        <div>
          <h2 className="font-semibold">1. Paste this before &lt;/body&gt; on every page</h2>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-gray-900 p-4 text-xs text-gray-100">{snippet}</pre>
          <div className="mt-2 flex gap-2">
            <button className="btn-primary" onClick={() => navigator.clipboard.writeText(snippet).then(() => toast.ok("Copied!"))}>Copy snippet</button>
            {ws.role === "owner" && <button className="btn-secondary" onClick={rotate}>Rotate key</button>}
          </div>
        </div>
        <div className="grid gap-4 text-sm md:grid-cols-3">
          <div className="rounded-lg bg-gray-50 p-4">
            <div className="font-medium">Shopify</div>
            <p className="mt-1 text-gray-500">Online Store → Themes → Edit code → <code>theme.liquid</code> → paste before <code>&lt;/body&gt;</code>.</p>
          </div>
          <div className="rounded-lg bg-gray-50 p-4">
            <div className="font-medium">WordPress</div>
            <p className="mt-1 text-gray-500">Use “Insert Headers and Footers” (WPCode) → Footer → paste.</p>
          </div>
          <div className="rounded-lg bg-gray-50 p-4">
            <div className="font-medium">Webflow / Wix / Squarespace</div>
            <p className="mt-1 text-gray-500">Site settings → Custom code → Footer code → paste.</p>
          </div>
        </div>
        <div>
          <h2 className="font-semibold">2. Lock it to your domain</h2>
          <p className="text-sm text-gray-500">In Settings → Security, list your domains so nobody else can embed your bot and spend your AI credits.</p>
        </div>
        <div>
          <h2 className="font-semibold">3. Optional JavaScript API</h2>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-gray-50 p-3 text-xs">{`window.SupportWidget.open();   // e.g. from a "Chat with us" button
window.SupportWidget.close();
window.SupportWidget.toggle();`}</pre>
        </div>
      </div>
      {toast.node}
    </>
  );
}
