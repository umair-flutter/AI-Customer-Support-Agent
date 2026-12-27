import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Api, Config, Msg, Status } from "./api";
import { getStrings } from "./i18n";
import { renderMarkdown } from "./markdown";

function newSessionId(): string {
  const c = (globalThis as any).crypto;
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, "");
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

function store(key: string, value?: string | null): string | null {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
  return null;
}

const Icon = {
  chat: (
    <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  ),
  close: (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  ),
  send: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
      <path d="M2 21 23 12 2 3v7l15 2-15 2z" />
    </svg>
  ),
  refresh: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" />
    </svg>
  ),
};

export function App({ clientId, apiUrl, openOnLoad }: { clientId: string; apiUrl: string; openOnLoad: boolean }) {
  const sessKey = `sw_session_${clientId}`;
  const [session, setSession] = useState(() => {
    let s = store(sessKey);
    if (!s) {
      s = newSessionId();
      store(sessKey, s);
    }
    return s;
  });
  const api = useMemo(() => new Api(apiUrl, clientId, session), [apiUrl, clientId, session]);

  const [cfg, setCfg] = useState<Config | null>(null);
  const [open, setOpen] = useState(openOnLoad || store(`sw_open_${clientId}`) === "1");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [status, setStatus] = useState<Status>("new");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needEmail, setNeedEmail] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [leadDone, setLeadDone] = useState(store(`sw_lead_${clientId}`) === "1");
  const [unread, setUnread] = useState(0);
  const [rated, setRated] = useState<number | null>(null);
  const lastTs = useRef<string | undefined>(undefined);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const { t, rtl } = getStrings(cfg?.default_language);

  // Public JS API: window.SupportWidget.open()
  useEffect(() => {
    window.SupportWidget = { open: () => setOpen(true), close: () => setOpen(false), toggle: () => setOpen((o) => !o) };
  }, []);

  useEffect(() => {
    store(`sw_open_${clientId}`, open ? "1" : null);
    if (open) {
      setUnread(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  const mergeServer = (incoming: Msg[]) => {
    if (!incoming.length) return 0;
    let added = 0;
    setMsgs((cur) => {
      const ids = new Set(cur.map((m) => m.id).filter(Boolean));
      const fresh = incoming.filter((m) => !m.id || !ids.has(m.id));
      added = fresh.filter((m) => m.role !== "user").length;
      return fresh.length ? [...cur, ...fresh] : cur;
    });
    for (const m of incoming) if (m.created_at && (!lastTs.current || m.created_at > lastTs.current)) lastTs.current = m.created_at;
    return added;
  };

  // Load config + restore history.
  useEffect(() => {
    api.config().then(setCfg).catch((e) => console.warn("[support-widget]", e.message));
    lastTs.current = undefined;
    setMsgs([]);
    api
      .state()
      .then((s) => {
        setStatus(s.status);
        setEmail(s.customer_email);
        setRated(s.rating);
        mergeServer(s.messages);
      })
      .catch(() => {});
  }, [api]);

  // Poll for live agent replies / status changes.
  useEffect(() => {
    if (status === "new" || busy) return;
    const humanMode = status === "handoff" || status === "human";
    if (!open && !humanMode) return;
    const every = humanMode ? 3000 : 10000;
    const id = setInterval(async () => {
      try {
        const s = await api.state(lastTs.current);
        setStatus(s.status);
        const added = mergeServer(s.messages);
        if (!open && added) setUnread((u) => u + added);
      } catch {
        /* offline */
      }
    }, every);
    return () => clearInterval(id);
  }, [api, status, open, busy]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [msgs, needEmail, open]);

  async function send(text: string) {
    text = text.trim();
    if (!text || busy) return;
    setInput("");
    setError(null);
    setBusy(true);
    setMsgs((m) => [...m, { role: "user", content: text }]);
    let botIndex = -1;
    try {
      await api.chat(text, (ev, data) => {
        if (ev === "meta") {
          setStatus(data.status === "resolved" ? "bot" : data.status);
          setMsgs((m) => {
            const c = [...m];
            for (let i = c.length - 1; i >= 0; i--)
              if (c[i].role === "user" && !c[i].id) {
                c[i] = { ...c[i], id: data.user_message_id };
                break;
              }
            return c;
          });
        } else if (ev === "token" || ev === "replace") {
          setMsgs((m) => {
            const c = [...m];
            if (botIndex < 0) {
              c.push({ role: "assistant", content: "", pending: true });
              botIndex = c.length - 1;
            }
            const cur = c[botIndex];
            c[botIndex] = { ...cur, content: ev === "replace" ? data.t : cur.content + data.t };
            return c;
          });
        } else if (ev === "done") {
          if (data.status && data.status !== "error") setStatus(data.status);
          if (data.need_email) setNeedEmail(true);
          setMsgs((m) => {
            if (botIndex < 0) return m;
            const c = [...m];
            c[botIndex] = { ...c[botIndex], id: data.message_id, sources: data.sources || [], pending: false };
            return c;
          });
        }
      });
    } catch (e: any) {
      setError(e?.message?.includes("Too many") ? e.message : t.error);
    } finally {
      setBusy(false);
    }
  }

  async function requestHuman() {
    if (busy) return;
    try {
      const r = await api.post<{ status: Status; need_email: boolean }>("/widget/handoff", {});
      setStatus(r.status);
      setNeedEmail(r.need_email);
      const s = await api.state(lastTs.current);
      mergeServer(s.messages);
    } catch {
      setError(t.error);
    }
  }

  async function saveLead(e: Event, before: boolean) {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const em = String(f.get("email") || "").trim();
    if (!em) return;
    try {
      await api.post("/widget/lead", { email: em, name: String(f.get("name") || "").trim() || null });
      setEmail(em);
      setNeedEmail(false);
      if (before) {
        setLeadDone(true);
        store(`sw_lead_${clientId}`, "1");
      }
    } catch (err: any) {
      setError(err.message);
    }
  }

  function feedback(i: number, value: number) {
    const m = msgs[i];
    if (!m.id) return;
    const v = m.feedback === value ? 0 : value;
    setMsgs((c) => c.map((x, j) => (j === i ? { ...x, feedback: v } : x)));
    api.post("/widget/feedback", { message_id: m.id, value: v }).catch(() => {});
  }

  function rate(v: number) {
    setRated(v);
    api.post("/widget/rating", { value: v }).catch(() => {});
  }

  function resetConversation() {
    const s = newSessionId();
    store(sessKey, s);
    setStatus("new");
    setNeedEmail(false);
    setRated(null);
    setSession(s);
  }

  if (!cfg) return null;
  const color = cfg.brand_color || "#4f46e5";
  const side = cfg.widget_position === "left" ? "left" : "right";
  const showLeadGate = cfg.lead_capture_mode === "before_chat" && !leadDone && !email && msgs.length === 0;
  const humanMode = status === "handoff" || status === "human";
  const hasUserMsg = msgs.some((m) => m.role === "user");

  return (
    <div class={`sw ${side}`} dir={rtl ? "rtl" : "ltr"} style={{ "--sw-color": color } as any}>
      {open && (
        <div class="panel" role="dialog" aria-label={cfg.bot_name} onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
          <header>
            {cfg.logo_url ? <img class="avatar" src={cfg.logo_url} alt="" /> : <div class="avatar">{cfg.bot_name.slice(0, 1)}</div>}
            <div class="title">
              <strong>{cfg.bot_name}</strong>
              <span class="sub">
                <i class={`dot ${cfg.online ? "on" : ""}`} />
                {humanMode ? (status === "human" ? t.withHuman : t.waiting) : cfg.online ? t.online : t.offline}
              </span>
            </div>
            <button class="icon" title={t.newChat} aria-label={t.newChat} onClick={resetConversation}>
              {Icon.refresh}
            </button>
            <button class="icon" title={t.close} aria-label={t.close} onClick={() => setOpen(false)}>
              {Icon.close}
            </button>
          </header>

          <div class="list" ref={listRef} aria-live="polite">
            {showLeadGate ? (
              <form class="card" onSubmit={(e) => saveLead(e, true)}>
                <p>{t.leadIntro}</p>
                <input name="name" placeholder={t.name} autocomplete="name" />
                <input name="email" type="email" required placeholder={t.email} autocomplete="email" />
                <button class="primary" type="submit">{t.startChat}</button>
              </form>
            ) : (
              <>
                <div class="msg assistant">
                  <div class="bubble" dangerouslySetInnerHTML={{ __html: renderMarkdown(cfg.welcome_message) }} />
                </div>
                {!hasUserMsg && cfg.suggested_questions?.length > 0 && (
                  <div class="chips">
                    {cfg.suggested_questions.map((q) => (
                      <button class="chip" onClick={() => send(q)}>{q}</button>
                    ))}
                  </div>
                )}
                {msgs.map((m, i) =>
                  m.role === "system" ? (
                    <div class="system">{m.content}</div>
                  ) : (
                    <div class={`msg ${m.role === "user" ? "user" : "assistant"}`}>
                      {m.role === "agent" && <span class="tag">👤 Team</span>}
                      {m.role === "user" ? (
                        <div class="bubble plain">{m.content}</div>
                      ) : m.pending && !m.content ? (
                        <div class="bubble typing"><span></span><span></span><span></span></div>
                      ) : (
                        <div class="bubble" dangerouslySetInnerHTML={{ __html: renderMarkdown(m.content) }} />
                      )}
                      {m.sources && m.sources.length > 0 && (
                        <div class="sources">
                          <span>{t.sources}:</span>
                          {m.sources.map((s) =>
                            s.url ? (
                              <a href={s.url} target="_blank" rel="noopener noreferrer">[{s.n}] {s.title}{s.page ? ` p.${s.page}` : ""}</a>
                            ) : (
                              <span class="src">[{s.n}] {s.title}</span>
                            ),
                          )}
                        </div>
                      )}
                      {m.role === "assistant" && m.id && !m.pending && (
                        <div class="fb">
                          <button aria-label="Helpful" class={m.feedback === 1 ? "on" : ""} onClick={() => feedback(i, 1)}>👍</button>
                          <button aria-label="Not helpful" class={m.feedback === -1 ? "on" : ""} onClick={() => feedback(i, -1)}>👎</button>
                        </div>
                      )}
                    </div>
                  ),
                )}
                {busy && !msgs.some((m) => m.pending) && (
                  <div class="msg assistant">
                    <div class="bubble typing"><span></span><span></span><span></span></div>
                  </div>
                )}
                {needEmail && !email && (
                  <form class="card" onSubmit={(e) => saveLead(e, false)}>
                    <p>{t.emailPrompt}</p>
                    <input name="name" placeholder={t.name} autocomplete="name" />
                    <input name="email" type="email" required placeholder={t.email} autocomplete="email" />
                    <button class="primary" type="submit">{t.save}</button>
                  </form>
                )}
                {status === "resolved" && rated == null && (
                  <div class="card center">
                    <p>{t.rateChat}</p>
                    <div class="fb big">
                      <button onClick={() => rate(1)}>👍</button>
                      <button onClick={() => rate(-1)}>👎</button>
                    </div>
                  </div>
                )}
                {status === "resolved" && rated != null && <div class="system">{t.thanks}</div>}
              </>
            )}
            {error && <div class="error">{error}</div>}
          </div>

          {!showLeadGate && (
            <footer>
              <div class="composer">
                <textarea
                  ref={inputRef}
                  rows={1}
                  value={input}
                  maxLength={2000}
                  placeholder={t.placeholder}
                  aria-label={t.placeholder}
                  onInput={(e) => setInput((e.target as HTMLTextAreaElement).value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      send(input);
                    }
                  }}
                />
                <button class="send" aria-label={t.send} disabled={busy || !input.trim()} onClick={() => send(input)}>
                  {Icon.send}
                </button>
              </div>
              <div class="meta">
                {!humanMode ? <button class="link" onClick={requestHuman}>🙋 {t.human}</button> : <span />}
                <span class="brand">
                  {cfg.privacy_policy_url && (
                    <a href={cfg.privacy_policy_url} target="_blank" rel="noopener noreferrer">{t.privacy}</a>
                  )}
                  {cfg.privacy_policy_url && cfg.show_branding && " · "}
                  {cfg.show_branding && t.powered}
                </span>
              </div>
            </footer>
          )}
        </div>
      )}

      <button class="launcher" aria-label={open ? t.close : t.open} onClick={() => setOpen(!open)}>
        {open ? Icon.close : Icon.chat}
        {!open && unread > 0 && <span class="badge">{unread}</span>}
      </button>
    </div>
  );
}
