import Link from "next/link";

export const COMPANY = process.env.NEXT_PUBLIC_COMPANY_NAME || "[Your Company Name]";
export const CONTACT = process.env.NEXT_PUBLIC_CONTACT_EMAIL || "[contact@yourcompany.com]";
export const UPDATED = process.env.NEXT_PUBLIC_LEGAL_UPDATED || "[date]";

/** Shared layout for the public legal pages. These are TEMPLATES: have them reviewed for your country. */
export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50">
      <div className="mx-auto max-w-3xl px-5 py-12">
        <Link href="/login" className="text-sm text-brand-600">← Back</Link>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-gray-500">{COMPANY} · Last updated {UPDATED}</p>
        <div className="legal card mt-8 space-y-4 text-[15px] leading-relaxed text-gray-700">{children}</div>
        <p className="mt-6 text-center text-xs text-gray-400">
          <Link href="/privacy" className="hover:underline">Privacy</Link> · <Link href="/terms" className="hover:underline">Terms</Link> · {CONTACT}
        </p>
      </div>
    </div>
  );
}
