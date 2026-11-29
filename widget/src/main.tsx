import { render } from "preact";
import { App } from "./App";
import css from "./styles.css?inline";

declare global {
  interface Window {
    SupportWidget?: { open(): void; close(): void; toggle(): void };
    __supportWidgetLoaded?: boolean;
  }
}

// Must be read synchronously while the script executes (null inside callbacks).
const currentScript = document.currentScript as HTMLScriptElement | null;

function boot() {
  if (window.__supportWidgetLoaded) return;
  window.__supportWidgetLoaded = true;

  const script = currentScript || document.querySelector<HTMLScriptElement>("script[data-client-id]");
  const clientId = script?.dataset.clientId;
  if (!clientId) {
    console.warn("[support-widget] Missing data-client-id on the <script> tag.");
    return;
  }
  let apiUrl = script?.dataset.apiUrl;
  if (!apiUrl && script?.src) apiUrl = new URL(script.src).origin;
  apiUrl = (apiUrl || "").replace(/\/$/, "");

  // Shadow DOM isolates our styles from the host website (and vice versa).
  const host = document.createElement("div");
  host.id = "support-widget-root";
  host.style.cssText = "position:fixed;z-index:2147483000;inset:auto;";
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = css;
  shadow.appendChild(style);
  const mount = document.createElement("div");
  shadow.appendChild(mount);

  render(<App clientId={clientId} apiUrl={apiUrl} openOnLoad={script?.dataset.open === "true"} />, mount);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
