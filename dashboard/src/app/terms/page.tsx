import type { Metadata } from "next";
import { COMPANY, CONTACT, LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = { title: "Terms of Service" };

export default function Terms() {
  return (
    <LegalPage title="Terms of Service">
      <p>
        These terms govern use of the AI customer support service provided by {COMPANY} (“we”) to the business that signs up
        (“you”). By using the dashboard or installing the chat widget you agree to them.
      </p>

      <h2>1. The service</h2>
      <p>
        We provide an AI assistant that answers your customers from the content you supply, plus a dashboard to manage it and
        hand chats to your staff. Your plan sets your monthly AI message allowance; when it is used up, chats are passed to your
        team until the allowance resets or you upgrade.
      </p>

      <h2>2. Fees</h2>
      <p>
        You pay the setup and monthly fees agreed in your order or invoice. Unpaid invoices more than 14 days overdue may lead to
        the widget being suspended until payment. Fees exclude taxes unless stated.
      </p>

      <h2>3. Your responsibilities</h2>
      <ul>
        <li>You own, or have the right to use, the content you upload, and it is accurate.</li>
        <li>You tell your website visitors about the chat in your privacy policy and link to it from the widget.</li>
        <li>You don’t use the service for unlawful, harmful or deceptive purposes, or to send spam.</li>
        <li>You keep your dashboard logins secure.</li>
      </ul>

      <h2>4. AI answers</h2>
      <p>
        The assistant is designed to answer only from your content and to say when it is unsure, but AI can make mistakes. You are
        responsible for reviewing its answers and for decisions made with them. Do not rely on it for legal, medical or financial
        advice.
      </p>

      <h2>5. Data</h2>
      <p>
        You keep ownership of your content and chat data. We process it only to provide the service, as described in our{" "}
        <a href="/privacy">Privacy Policy</a>. You can export or delete your data at any time.
      </p>

      <h2>6. Availability</h2>
      <p>We aim for high availability but do not guarantee uninterrupted service. Planned maintenance will be announced when possible.</p>

      <h2>7. Liability</h2>
      <p>
        To the extent allowed by law, our total liability is limited to the fees you paid in the 3 months before the claim, and we
        are not liable for indirect or consequential losses.
      </p>

      <h2>8. Ending the service</h2>
      <p>
        Either party may cancel with 30 days’ written notice. We may suspend the service immediately for serious breaches of these
        terms. After cancellation your data is deleted within 30 days.
      </p>

      <h2>9. Contact</h2>
      <p><a href={`mailto:${CONTACT}`}>{CONTACT}</a></p>

      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
        Template notice: this is a starting point, not legal advice. Have it reviewed for the countries you sell in before launch.
      </p>
    </LegalPage>
  );
}
