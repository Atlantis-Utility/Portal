"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Send } from "lucide-react";
import { getErrorMessage } from "@/lib/utils";

/**
 * Sends one of the account's approved WhatsApp templates. WhatsApp only
 * allows a template to start a conversation, or once 24 hours have passed
 * since the customer last wrote; anything else is refused by Meta.
 */

interface Template { name: string; language: string; category: string; body: string; params: number }

/** "Hi {{1}}, your order {{2}}…" with the values filled in, for the preview. */
function fill(body: string, params: string[]) {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] || `{{${n}}}`);
}

export default function WhatsAppTemplate({ sessionId, to, onSent, compact }: {
  /** Replying in an existing thread… */
  sessionId?: string;
  /** …or starting one with this number. */
  to?: string;
  onSent: (sessionId: string) => void;
  compact?: boolean;
}) {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [error, setError] = useState("");
  const [pick, setPick] = useState(0);
  const [params, setParams] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/whatsapp/templates", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!alive) return;
        if (!r.ok) setError(j.error || "Couldn't load the templates.");
        else setTemplates(j.templates ?? []);
      })
      .catch(() => alive && setError("Couldn't load the templates."));
    return () => { alive = false; };
  }, []);

  const t = templates?.[pick];
  const ready = Boolean(t) && params.length >= (t?.params ?? 0) && params.slice(0, t?.params ?? 0).every((p) => p.trim()) && (sessionId || to) && !busy;

  async function send() {
    if (!t) return;
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/whatsapp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, to, template: { name: t.name, language: t.language, params: params.slice(0, t.params).map((p) => p.trim()) } }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Couldn't send the template.");
      setParams([]);
      onSent(j.sessionId);
    } catch (e) {
      setError(getErrorMessage(e, "Couldn't send the template."));
    } finally {
      setBusy(false);
    }
  }

  if (error && !templates) return <p className="text-[13px] rounded-lg px-3 py-2 bg-tint-rose text-ink-rose">{error}</p>;
  if (!templates) return <p className="text-[13px] text-fg-subtle flex items-center gap-2"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Loading templates…</p>;
  if (!templates.length) {
    return (
      <p className="text-[13px] rounded-lg px-3 py-2 bg-surface-2 text-fg-muted">
        No approved templates yet. Create one in Meta&apos;s WhatsApp Manager (Message templates); it can be used here once Meta approves it.
      </p>
    );
  }

  return (
    <div className={`space-y-2 ${compact ? "" : "rounded-xl border border-line p-3"}`}>
      <div className="flex gap-2">
        <select className="input flex-1 min-w-0" value={pick} onChange={(e) => { setPick(Number(e.target.value)); setParams([]); }}>
          {templates.map((x, i) => <option key={`${x.name}:${x.language}`} value={i}>{x.name.replace(/_/g, " ")} · {x.language}</option>)}
        </select>
        <button type="button" className="btn btn-brand shrink-0" onClick={send} disabled={!ready}>
          {busy ? <RefreshCw className="animate-spin" /> : <Send />} Send template
        </button>
      </div>
      {t && t.params > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {Array.from({ length: t.params }, (_, i) => (
            <input key={i} className="input" placeholder={`Value for {{${i + 1}}}`} value={params[i] ?? ""}
              onChange={(e) => setParams((p) => { const c = [...p]; c[i] = e.target.value; return c; })} />
          ))}
        </div>
      )}
      {t?.body && <p className="text-[13px] text-fg-muted whitespace-pre-wrap rounded-lg bg-surface-2 px-3 py-2">{fill(t.body, params)}</p>}
      {error && <p className="text-[13px] text-ink-rose">{error}</p>}
    </div>
  );
}
