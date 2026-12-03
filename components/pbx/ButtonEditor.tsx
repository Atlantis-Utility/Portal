"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, Lock, Plus, RefreshCw, X } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import Select from "@/components/ui/Select";
import { useToast } from "@/lib/toast";

/**
 * A desk phone's buttons, key by key: its line, park spots, colleagues'
 * busy lights and speed dials. Saved with RingLogix's button builder
 * (lib/pbx/buttons.ts); kinds this editor doesn't handle stay as they are.
 */

type Feature = "line" | "blf" | "park" | "speed_dial";
interface Button { order: number; feature: string; target: string; label: string; locked: boolean }
interface Row { feature: Feature; target: string; label: string }

const FEATURES: Array<[Feature, string]> = [["line", "Their line"], ["blf", "Colleague"], ["park", "Park spot"], ["speed_dial", "Speed dial"]];
const macPretty = (m: string) => m.toUpperCase().match(/.{1,2}/g)?.join(":") ?? m;

export default function ButtonEditor({
  phone, query, people, parks, onClose, onSaved,
}: {
  phone: { mac: string; model: string; extension: string; device: string };
  query: string;
  people: Array<{ user: string; name: string }>;
  parks: Array<{ spot: string; label: string }>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [loaded, setLoaded] = useState<{ exists: boolean; buttons: Button[] } | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [kept, setKept] = useState<Button[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/pbx/phones/${phone.mac}/buttons?${query}`, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) { setError(b.error ?? "Couldn't load the buttons."); return; }
        const buttons = (b.buttons ?? []) as Button[];
        setLoaded(b);
        const editable = buttons.filter((x) => !x.locked).map((x) => ({ feature: x.feature as Feature, target: x.target, label: x.label }));
        // A phone with no layout yet starts with its own line on key 1.
        setRows(editable.length ? editable : [{ feature: "line", target: phone.extension, label: people.find((p) => p.user === phone.extension)?.name ?? phone.extension }]);
        setKept(buttons.filter((x) => x.locked));
      })
      .catch(() => { if (live) setError("Couldn't load the buttons."); });
    return () => { live = false; };
  }, [phone.mac, phone.extension, query, people]);

  const nameOf = (f: Feature, t: string) =>
    f === "park" ? parks.find((p) => p.spot === t)?.label ?? `Park ${t}` : f === "speed_dial" ? "" : people.find((p) => p.user === t)?.name.split(" ")[0] ?? t;
  const set = (i: number, r: Partial<Row>) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const move = (i: number, d: -1 | 1) => setRows((rs) => { const c = [...rs]; [c[i], c[i + d]] = [c[i + d], c[i]]; return c; });

  async function save() {
    setSaving(true); setError("");
    try {
      const r = await fetch(`/api/pbx/phones/${phone.mac}/buttons?${query}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: phone.model, buttons: rows }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error ?? "Couldn't save the buttons.");
      toast.success("Buttons saved. The phone picks them up the next time it checks in (or restart it).");
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={`Buttons · ${phone.extension}`}
      subtitle={`${phone.model} · ${macPretty(phone.mac)}`}
      footer={<>
        {error && <p className="mr-auto text-[13px] text-ink-rose">{error}</p>}
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !loaded}>{saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Save buttons</button>
      </>}
    >
      {!loaded && !error && <p className="py-10 text-center text-sm text-fg-subtle">Loading…</p>}
      {loaded && (
        <div className="space-y-4">
          {!loaded.exists && <p className="text-[13px] rounded-lg px-3 py-2 bg-surface-2 text-fg-muted">This phone has no button layout yet; saving gives it one.</p>}
          <ol className="card divide-y divide-line">
            {rows.map((r, i) => (
              <li key={i} className="px-3 py-2.5 flex items-center gap-2">
                <span className="w-7 text-center text-xs font-semibold text-fg-subtle tabular-nums shrink-0">{i + 1}</span>
                <select className="input w-32 shrink-0" value={r.feature} disabled={i === 0} aria-label={`Key ${i + 1} kind`}
                  onChange={(e) => {
                    const f = e.target.value as Feature;
                    const t = f === "park" ? parks[0]?.spot ?? "" : f === "speed_dial" ? "" : people.find((p) => p.user !== phone.extension)?.user ?? "";
                    set(i, { feature: f, target: t, label: nameOf(f, t) });
                  }}>
                  {FEATURES.filter(([f]) => (i === 0 ? f === "line" : f !== "line")).map(([f, l]) => <option key={f} value={f}>{l}</option>)}
                </select>
                <div className="flex-1 min-w-0">
                  {r.feature === "line" ? (
                    <span className="input flex items-center text-fg-muted">Line {phone.device || phone.extension}</span>
                  ) : r.feature === "speed_dial" ? (
                    <input className="input tabular-nums" inputMode="tel" placeholder="Number to dial" value={r.target} aria-label={`Key ${i + 1} number`} onChange={(e) => set(i, { target: e.target.value.replace(/[^\d+*#]/g, "") })} />
                  ) : (
                    <Select searchable value={r.target} showUnlistedValue
                      onChange={(v) => set(i, { target: v, label: nameOf(r.feature, v) })}
                      options={r.feature === "park" ? parks.map((p) => ({ value: p.spot, label: `${p.spot} · ${p.label}` })) : people.filter((p) => p.user !== phone.extension).map((p) => ({ value: p.user, label: `${p.user} · ${p.name}` }))} />
                  )}
                </div>
                <input className="input w-28 shrink-0" placeholder="Label" maxLength={30} value={r.label} aria-label={`Key ${i + 1} label`} onChange={(e) => set(i, { label: e.target.value })} />
                <span className="flex shrink-0">
                  <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label="Move up" disabled={i < 2} onClick={() => move(i, -1)}><ArrowUp /></button>
                  <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label="Move down" disabled={i === 0 || i === rows.length - 1} onClick={() => move(i, 1)}><ArrowDown /></button>
                  <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label="Remove" disabled={i === 0} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><X /></button>
                </span>
              </li>
            ))}
          </ol>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => {
            const t = people.find((p) => p.user !== phone.extension && !rows.some((r) => r.target === p.user))?.user ?? "";
            setRows((rs) => [...rs, { feature: "blf", target: t, label: nameOf("blf", t) }]);
          }}><Plus /> Add a button</button>
          {kept.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-fg-subtle">Kept as they are</p>
              {kept.map((k) => (
                <p key={k.order} className="flex items-center gap-2 text-[13px] text-fg-muted">
                  <Lock className="w-3.5 h-3.5" /> Key {k.order}: {k.feature === "blf" && k.target.toLowerCase() === "all" ? "every colleague, filled in automatically" : `${k.feature} ${k.target}`}
                </p>
              ))}
            </div>
          )}
          <p className="text-[13px] text-fg-muted">Key 1 is always the phone&apos;s own line. A colleague button lights up while they&apos;re on a call and calls them when pressed; a park button parks the current call there, or picks up the one parked.</p>
        </div>
      )}
    </Drawer>
  );
}
