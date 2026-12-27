import type { Metadata } from "next";
import { COMPANY, CONTACT, LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Privacy Policy" };

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        This policy explains how {COMPANY} (“we”, “us”) handles personal data when businesses (“clients”) use our AI customer
        support service, and when their website visitors (“end users”) chat with a client’s assistant.
      </p>

      <h2>1. Roles</h2>
      <p>
        For data in the chat widget, the <b>client is the data controller</b> and we act as their <b>data processor</b>: we process
        chat data only to provide the service, on the client’s instructions. For client account data (dashboard logins, billing
        contacts) we are the controller.
      </p>

      <h2>2. What we collect</h2>
      <ul>
        <li><b>Chat data:</b> messages, the page the chat started on, browser type, and any name, email or phone the end user chooses to give.</li>
        <li><b>Knowledge base:</b> documents and web pages the client uploads so the assistant can answer.</li>
        <li><b>Account data:</b> dashboard users’ email addresses and roles; billing contact details.</li>
        <li><b>Usage data:</b> message counts and AI usage, for quotas and billing.</li>
      </ul>
      <p>Card numbers, IBANs and national ID numbers are automatically redacted from chats before storage when the client enables it (on by default).</p>

      <h2>3. Why we use it</h2>
      <ul>
        <li>To answer end users’ questions and hand chats to the client’s staff.</li>
        <li>To send the client alerts, reports and usage notices.</li>
        <li>To secure the service, prevent abuse and fix problems.</li>
      </ul>
      <p>We do not sell personal data or use chat data for advertising.</p>

      <h2>4. Sub-processors</h2>
      <p>We use these providers to run the service (update this list to match your setup):</p>
      <ul>
        <li>AI model provider (e.g. OpenAI, Anthropic or Google): generates answers. Messages and relevant document passages are sent to it.</li>
        <li>Database hosting (e.g. Supabase) and server hosting (your VPS / cloud provider).</li>
        <li>Email delivery (your SMTP provider) and, if the client connects them, Slack, Shopify and webhook tools.</li>
      </ul>

      <h2>5. Retention</h2>
      <p>
        Conversations are deleted automatically after the retention period the client sets (365 days by default). Clients can
        delete individual conversations at any time. When a client account closes, its data is deleted.
      </p>

      <h2>6. Your rights</h2>
      <p>
        End users should contact the business whose website they chatted on; we will help that business respond. You may have the
        right to access, correct, delete or export your data, and to complain to your data protection authority.
      </p>

      <h2>7. Security</h2>
      <p>Data is encrypted in transit (HTTPS), each client’s data is isolated, and access is limited to authorised staff.</p>

      <h2>8. Contact</h2>
      <p>Questions about privacy: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.</p>

      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
        Template notice: this is a starting point, not legal advice. Have it reviewed for the countries you sell in before launch.
      </p>
    </LegalPage>
  );
}
