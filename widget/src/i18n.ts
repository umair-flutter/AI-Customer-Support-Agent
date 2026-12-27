const STRINGS = {
  en: {
    placeholder: "Type your message…", send: "Send", human: "Talk to a human", close: "Close chat", open: "Open chat",
    sources: "Sources", helpful: "Was this helpful?", thanks: "Thanks for your feedback!", emailPrompt: "Leave your email so our team can reach you:",
    name: "Your name", email: "Email", save: "Save", startChat: "Start chat", leadIntro: "Before we start, how can we reach you?",
    withHuman: "You're chatting with our team", waiting: "Waiting for a team member…", offline: "We're offline — we'll reply by email",
    online: "We're online", privacy: "Privacy", powered: "Powered by AI", rateChat: "How was this chat?", error: "Connection problem. Please try again.",
    newChat: "New conversation",
  },
  es: {
    placeholder: "Escribe tu mensaje…", send: "Enviar", human: "Hablar con una persona", close: "Cerrar chat", open: "Abrir chat",
    sources: "Fuentes", helpful: "¿Te ayudó?", thanks: "¡Gracias por tu opinión!", emailPrompt: "Déjanos tu correo para contactarte:",
    name: "Tu nombre", email: "Correo", save: "Guardar", startChat: "Iniciar chat", leadIntro: "Antes de empezar, ¿cómo podemos contactarte?",
    withHuman: "Estás hablando con nuestro equipo", waiting: "Esperando a un agente…", offline: "Estamos desconectados — responderemos por correo",
    online: "Estamos en línea", privacy: "Privacidad", powered: "Con tecnología de IA", rateChat: "¿Qué tal fue el chat?", error: "Problema de conexión. Inténtalo de nuevo.",
    newChat: "Nueva conversación",
  },
  fr: {
    placeholder: "Écrivez votre message…", send: "Envoyer", human: "Parler à un humain", close: "Fermer", open: "Ouvrir le chat",
    sources: "Sources", helpful: "Cela vous a aidé ?", thanks: "Merci pour votre avis !", emailPrompt: "Laissez votre e-mail pour que nous puissions vous répondre :",
    name: "Votre nom", email: "E-mail", save: "Enregistrer", startChat: "Démarrer", leadIntro: "Avant de commencer, comment vous joindre ?",
    withHuman: "Vous discutez avec notre équipe", waiting: "En attente d'un conseiller…", offline: "Nous sommes hors ligne — réponse par e-mail",
    online: "Nous sommes en ligne", privacy: "Confidentialité", powered: "Propulsé par l'IA", rateChat: "Comment s'est passé ce chat ?", error: "Problème de connexion. Réessayez.",
    newChat: "Nouvelle conversation",
  },
  de: {
    placeholder: "Nachricht eingeben…", send: "Senden", human: "Mit einem Menschen sprechen", close: "Chat schließen", open: "Chat öffnen",
    sources: "Quellen", helpful: "War das hilfreich?", thanks: "Danke für dein Feedback!", emailPrompt: "Hinterlasse deine E-Mail, damit wir antworten können:",
    name: "Dein Name", email: "E-Mail", save: "Speichern", startChat: "Chat starten", leadIntro: "Wie können wir dich erreichen?",
    withHuman: "Du chattest mit unserem Team", waiting: "Warte auf einen Mitarbeiter…", offline: "Wir sind offline — Antwort per E-Mail",
    online: "Wir sind online", privacy: "Datenschutz", powered: "KI-gestützt", rateChat: "Wie war der Chat?", error: "Verbindungsproblem. Bitte erneut versuchen.",
    newChat: "Neues Gespräch",
  },
  ar: {
    placeholder: "اكتب رسالتك…", send: "إرسال", human: "التحدث مع موظف", close: "إغلاق", open: "فتح المحادثة",
    sources: "المصادر", helpful: "هل كان هذا مفيدًا؟", thanks: "شكرًا لملاحظاتك!", emailPrompt: "اترك بريدك الإلكتروني ليتواصل معك فريقنا:",
    name: "اسمك", email: "البريد الإلكتروني", save: "حفظ", startChat: "ابدأ المحادثة", leadIntro: "قبل أن نبدأ، كيف يمكننا التواصل معك؟",
    withHuman: "أنت تتحدث مع فريقنا", waiting: "بانتظار أحد الموظفين…", offline: "نحن غير متصلين — سنرد عبر البريد",
    online: "نحن متصلون", privacy: "الخصوصية", powered: "مدعوم بالذكاء الاصطناعي", rateChat: "كيف كانت المحادثة؟", error: "مشكلة في الاتصال. حاول مرة أخرى.",
    newChat: "محادثة جديدة",
  },
} as const;

export type Strings = { [K in keyof (typeof STRINGS)["en"]]: string };

export function getStrings(pref?: string): { t: Strings; rtl: boolean } {
  const lang = (pref && pref !== "auto" ? pref : navigator.language || "en").slice(0, 2).toLowerCase();
  const t = (STRINGS as Record<string, Strings>)[lang] || STRINGS.en;
  return { t, rtl: ["ar", "he", "fa", "ur"].includes(lang) };
}
