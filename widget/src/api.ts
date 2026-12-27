export type Source = { n: number; title: string; url: string | null; page: number | null };
export type Msg = {
  id?: string;
  role: "user" | "assistant" | "agent" | "system";
  content: string;
  sources?: Source[];
  feedback?: number | null;
  created_at?: string;
  pending?: boolean;
};
export type Status = "new" | "bot" | "handoff" | "human" | "resolved";
export type Config = {
  name: string;
  bot_name: string;
  brand_color: string;
  logo_url: string | null;
  welcome_message: string;
  suggested_questions: string[];
  widget_position: "left" | "right";
  show_branding: boolean;
  lead_capture_mode: "off" | "before_chat" | "on_handoff";
  default_language: string;
  privacy_policy_url?: string | null;
  online: boolean;
};

export class Api {
  constructor(public base: string, public key: string, public session: string) {}

  private async json<T>(path: string, init?: RequestInit): Promise<T> {
    const r = await fetch(this.base + path, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
    return r.json();
  }

  config() {
    return this.json<Config>(`/widget/config/${this.key}`);
  }

  state(after?: string) {
    const q = after ? `?after=${encodeURIComponent(after)}` : "";
    return this.json<{ status: Status; messages: Msg[]; customer_email: string | null; rating: number | null }>(
      `/widget/${this.key}/sessions/${this.session}${q}`,
    );
  }

  post<T = unknown>(path: string, body: object) {
    return this.json<T>(path, {
      method: "POST",
      body: JSON.stringify({ client_id: this.key, session_id: this.session, ...body }),
    });
  }

  /** POST /chat and parse the Server-Sent Events stream. */
  async chat(message: string, on: (event: string, data: any) => void): Promise<void> {
    const r = await fetch(this.base + "/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: this.key, session_id: this.session, message, page_url: location.href }),
    });
    if (!r.ok || !r.body) {
      const detail = (await r.json().catch(() => ({}))).detail;
      throw new Error(detail || `HTTP ${r.status}`);
    }
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        let ev = "message";
        let data = "";
        for (const line of block.split("\n")) {
          if (line.startsWith("event: ")) ev = line.slice(7);
          else if (line.startsWith("data: ")) data += line.slice(6);
        }
        try {
          on(ev, data ? JSON.parse(data) : null);
        } catch {
          /* ignore malformed chunk */
        }
      }
    }
  }
}
