"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, Eraser, Lock, LockOpen, RefreshCw, RotateCcw } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import Select from "@/components/ui/Select";
import { useToast } from "@/lib/toast";
import PhoneDiagram, { pageLayout, usedKeys, type DiagramKey } from "./PhoneDiagram";

/**
 * A desk phone's keys, edited beside a drawing of the phone: pick a key in
 * the list or on the phone and it lights up on both. Every kind RingLogix's
 * button builder has (lib/pbx/buttons.ts), blanks kept in place, padlocks
 * kept, sidecar keys left as they are.
 */

type Feature = "" | "line" | "shared_line" | "blf" | "park" | "speed_dial" | "dtmf" | "queue_status" | "timeframe_status";
interface Button { order: number; feature: string; target: string; label: string; locked: boolean; dynamic: boolean; timeframeUser: string; kept: boolean }
interface Slot { feature: Feature; target: string; label: string; locked: boolean; dynamic: boolean; timeframeUser: string }
interface Loaded { exists: boolean; buttons: Button[]; timeframes: string[]; users: Array<{ user: string; name: string; kind: string }> }

const KINDS: Array<{ id: Feature; label: string; hint: string }> = [
  { id: "line", label: "Line appearance", hint: "A line on this phone: calls to the extension ring here and go out from it." },
  { id: "shared_line", label: "Shared line", hint: "A line shared by several phones: anyone can answer, see it's busy, or pick it up." },
  { id: "blf", label: "Colleague (BLF)", hint: "Lights up while they're on a call; press it to call them, or pick up their ringing call." },
  { id: "park", label: "Call park", hint: "Press during a call to park it here; anyone can press it to pick the call up." },
  { id: "speed_dial", label: "Speed dial", hint: "Calls a number in one press." },
  { id: "dtmf", label: "DTMF", hint: "Sends these digits during a call (a door code, an extension in someone's menu)." },
  { id: "queue_status", label: "Queue toggle", hint: "Logs this person in or out of all their call queues; lit while logged in." },
  { id: "timeframe_status", label: "Timeframe toggle", hint: "Switches a timeframe on or off by hand: day/night mode, closed early." },
  { id: "", label: "Unassigned", hint: "An empty key. It keeps its place, so keys after it don't move." },
];
const kindOf = (f: string) => KINDS.find((k) => k.id === f) ?? KINDS[KINDS.length - 1];
const TONE: Record<string, string> = {
  line: "bg-tint-green text-ink-green", shared_line: "bg-tint-green text-ink-green", blf: "bg-tint-blue text-ink-blue",
  park: "bg-tint-amber text-ink-amber", queue_status: "bg-tint-violet text-ink-violet", timeframe_status: "bg-tint-violet text-ink-violet",
  speed_dial: "bg-tint-slate text-ink-slate", dtmf: "bg-tint-slate text-ink-slate",
};
const DIAGRAM_KIND: Record<string, string> = { line: "line", shared_line: "shared-line", blf: "blf", park: "park", speed_dial: "speed", dtmf: "dtmf", queue_status: "queue", timeframe_status: "timeframe" };
const blank = (): Slot => ({ feature: "", target: "", label: "", locked: false, dynamic: false, timeframeUser: "" });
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
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [start, setStart] = useState<Slot[]>([]);
  const [sel, setSel] = useState<number>(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const rowRefs = useRef<Record<number, HTMLLIElement | null>>({});

  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of people) m.set(p.user, p.name);
    for (const u of loaded?.users ?? []) if (!m.has(u.user)) m.set(u.user, u.name);
    return (u: string) => m.get(u) ?? "";
  }, [people, loaded]);
  const parkName = (t: string) => parks.find((p) => p.spot === t)?.label ?? `Park ${t}`;

  useEffect(() => {
    let live = true;
    fetch(`/api/pbx/phones/${phone.mac}/buttons?${query}`, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) { setError(b.error ?? "Couldn't load the buttons."); return; }
        const data = b as Loaded;
        const keys = data.buttons.filter((x) => !x.kept);
        // Three pages' worth, or up to the last key that's set if that's further.
        const last = Math.max(0, ...keys.filter((k) => k.feature).map((k) => k.order));
        const count = Math.max(pageLayout(phone.model, last).perPage * 3, last);
        const s: Slot[] = Array.from({ length: count }, blank);
        // Blank keys are blank slots already; writing them would stretch the list.
        for (const k of keys) {
          if (!k.feature) continue;
          s[k.order - 1] = { feature: k.feature as Feature, target: k.dynamic ? "All" : k.target, label: k.label, locked: k.locked, dynamic: k.dynamic, timeframeUser: k.timeframeUser };
        }
        // A phone with no layout yet starts with its own line on key 1.
        if (!keys.length) s[0] = { ...blank(), feature: "line", target: phone.extension, label: people.find((p) => p.user === phone.extension)?.name ?? phone.extension };
        setLoaded(data);
        setSlots(s);
        setStart(s);
      })
      .catch(() => { if (live) setError("Couldn't load the buttons."); });
    return () => { live = false; };
  }, [phone.mac, phone.extension, phone.model, query, people]);

  const changed = JSON.stringify(slots) !== JSON.stringify(start);
  const kept = (loaded?.buttons ?? []).filter((x) => x.kept);

  /** What a key shows: its label, or the name of what it points at. */
  const display = (s: Slot) => {
    if (!s.feature) return "";
    if (s.label) return s.label;
    if (s.feature === "blf" && s.dynamic) return "All colleagues";
    if (s.feature === "park") return parkName(s.target);
    if (s.feature === "queue_status") return "Queues";
    return nameOf(s.target) || s.target;
  };
  /** The label a target would get by default (kept in step until someone types their own). */
  const defaultLabel = (f: Feature, t: string, dyn = false) =>
    f === "park" ? parkName(t) : f === "blf" && dyn ? "" : f === "queue_status" ? "In/Out" : f === "timeframe_status" ? t
      : f === "speed_dial" || f === "dtmf" ? "" : nameOf(t) || t;

  const set = (i: number, patch: Partial<Slot>) => setSlots((ss) => ss.map((x, j) => {
    if (j !== i) return x;
    const next = { ...x, ...patch };
    // The label follows the target while it's still the default one.
    if ((patch.target !== undefined || patch.feature !== undefined) && patch.label === undefined && (!x.label || x.label === defaultLabel(x.feature, x.target, x.dynamic))) {
      next.label = defaultLabel(next.feature, next.target, next.dynamic);
    }
    return next;
  }));
  const setKind = (i: number, f: Feature) => {
    const firstPerson = people.find((p) => p.user !== phone.extension && !slots.some((s) => s.feature === "blf" && s.target === p.user))?.user ?? "";
    const target = f === "line" ? phone.extension : f === "blf" ? firstPerson : f === "park" ? parks.find((p) => !slots.some((s) => s.feature === "park" && s.target === p.spot))?.spot ?? parks[0]?.spot ?? ""
      : f === "timeframe_status" ? loaded?.timeframes[0] ?? "" : "";
    setSlots((ss) => ss.map((x, j) => (j === i ? { ...blank(), feature: f, target, label: defaultLabel(f, target), locked: x.locked } : x)));
  };
  const move = (i: number, d: -1 | 1) => {
    setSlots((ss) => { const c = [...ss]; [c[i], c[i + d]] = [c[i + d], c[i]]; return c; });
    setSel(i + d);
  };
  const pick = (i: number) => {
    setSel(i);
    requestAnimationFrame(() => rowRefs.current[i]?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  };

  async function save() {
    setSaving(true); setError("");
    try {
      const r = await fetch(`/api/pbx/phones/${phone.mac}/buttons?${query}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: phone.model, buttons: slots }),
      });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error ?? "Couldn't save the buttons.");
      toast.success("Buttons saved. The phone picks them up the next time it checks in (or restart it).");
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  const diagram: Array<DiagramKey | null> = slots.map((s) => (s.feature ? { label: display(s), kind: DIAGRAM_KIND[s.feature] ?? "other" } : null));
  // Past one screenful the phone gives up a key per page to its Page key.
  const { perPage, paged } = pageLayout(phone.model, usedKeys(slots.map((s) => s.feature)));
  const pages = Math.ceil(slots.length / perPage);
  const page = Math.min(pages - 1, Math.floor(sel / perPage));
  const userChoices = (loaded?.users ?? []).map((u) => ({ value: u.user, label: `${u.user} · ${u.name || "No name"}${u.kind !== "person" ? ` (${u.kind})` : ""}` }));
  const personChoices = people.map((p) => ({ value: p.user, label: `${p.user} · ${p.name}` }));

  return (
    <Drawer
      open
      onClose={onClose}
      width="xl"
      title={`Buttons · ${phone.extension}${nameOf(phone.extension) ? ` · ${nameOf(phone.extension)}` : ""}`}
      subtitle={`${phone.model} · ${macPretty(phone.mac)}`}
      footer={<>
        {error && <p className="mr-auto text-[13px] text-ink-rose">{error}</p>}
        {!error && changed && <p className="mr-auto text-[13px] text-fg-muted">Unsaved changes</p>}
        <button type="button" className="btn btn-secondary" onClick={() => setSlots(start)} disabled={!changed || saving}><RotateCcw /> Reset</button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !loaded || !changed}>{saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Save buttons</button>
      </>}
    >
      {!loaded && !error && <p className="py-10 text-center text-sm text-fg-subtle">Loading…</p>}
      {loaded && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] items-start">
          {/* The phone */}
          <div className="lg:sticky lg:top-0 space-y-3">
            <div className="card p-4">
              <PhoneDiagram model={phone.model} keys={diagram} selected={sel} onSelect={pick} />
            </div>
            {pages > 1 && (
              <span className="segmented w-full">
                {Array.from({ length: pages }, (_, p) => (
                  <button key={p} type="button" className="segmented-item flex-1" aria-pressed={page === p} onClick={() => pick(p * perPage)}>
                    Keys {p * perPage + 1}–{Math.min(slots.length, (p + 1) * perPage)}
                  </button>
                ))}
              </span>
            )}
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-fg-subtle px-1">
              <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-ink-green" /> Lines</span>
              <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-ink-blue" /> Colleagues</span>
              <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-ink-amber" /> Park</span>
              <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-ink-violet" /> Toggles</span>
              <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-fg-subtle" /> Dial keys</span>
            </div>
            {!loaded.exists && <p className="text-[13px] rounded-lg px-3 py-2 bg-surface-2 text-fg-muted">This phone has no button layout yet; saving gives it one.</p>}
          </div>

          {/* The keys */}
          <div className="space-y-4 min-w-0">
            {Array.from({ length: pages }, (_, p) => (
              <section key={p} className="space-y-2">
                <h4 className="text-[12px] font-semibold uppercase tracking-wide text-fg-subtle px-1">
                  Page {p + 1} · keys {p * perPage + 1}–{Math.min(slots.length, (p + 1) * perPage)}
                </h4>
                <ol className="space-y-2">
                  {slots.slice(p * perPage, (p + 1) * perPage).map((s, k) => {
                    const i = p * perPage + k;
                    const on = sel === i;
                    const kind = kindOf(s.feature);
                    return (
                      <li key={i} ref={(el) => { rowRefs.current[i] = el; }}
                        className={`rounded-xl border transition-colors ${on ? "border-brand bg-surface shadow-sm" : "border-line bg-surface hover:bg-surface-2/60"}`}>
                        <button type="button" onClick={() => setSel(i)} className={`w-full flex items-center gap-3 px-3 text-left ${s.feature || on ? "py-2.5" : "py-1.5"}`}>
                          <span className={`${s.feature || on ? "w-8 h-8" : "w-6 h-6 text-[11.5px]"} rounded-full flex items-center justify-center text-[13px] font-semibold tabular-nums shrink-0 ${on ? "bg-brand text-[#fff]" : s.feature ? TONE[s.feature] ?? "bg-surface-2 text-fg-muted" : "bg-surface-2 text-fg-subtle"}`}>{i + 1}</span>
                          <span className="min-w-0 flex-1">
                            {s.feature && <span className="block text-[11.5px] text-fg-subtle">{kind.label}</span>}
                            <span className={`block text-sm truncate ${s.feature ? "text-fg" : "text-fg-subtle italic"}`}>
                              {s.feature ? display(s) : "Unassigned"}
                              {s.feature && s.target && !["queue_status", "speed_dial", "dtmf"].includes(s.feature) && !s.dynamic && display(s) !== s.target && <span className="text-fg-subtle"> · {s.target}</span>}
                              {(s.feature === "speed_dial" || s.feature === "dtmf") && s.label && <span className="text-fg-subtle"> · {s.target}</span>}
                            </span>
                          </span>
                          {s.locked && <Lock className="w-3.5 h-3.5 text-fg-subtle shrink-0" aria-label="Locked on the phone" />}
                        </button>

                        {on && (
                          <div className="px-3 pb-3 pt-1 space-y-3 border-t border-line">
                            <div className="grid gap-3 sm:grid-cols-2 pt-2">
                              <label className="block">
                                <span className="field-label">What it does</span>
                                <select className="input" value={s.feature} disabled={i === 0} onChange={(e) => setKind(i, e.target.value as Feature)}>
                                  {KINDS.filter((x) => (i === 0 ? x.id === "line" : true)).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                                </select>
                              </label>
                              {s.feature && s.feature !== "queue_status" && (
                                <label className="block">
                                  <span className="field-label">Label on the phone</span>
                                  <input className="input" maxLength={30} value={s.feature === "blf" && s.dynamic ? "" : s.label} disabled={s.feature === "blf" && s.dynamic}
                                    placeholder={s.feature === "blf" && s.dynamic ? "Each colleague's name" : display({ ...s, label: "" })}
                                    onChange={(e) => set(i, { label: e.target.value })} />
                                </label>
                              )}
                            </div>

                            {s.feature === "line" && (
                              <Field label="Extension">
                                <Select searchable showUnlistedValue value={s.target} onChange={(v) => set(i, { target: v })} options={personChoices} />
                              </Field>
                            )}
                            {s.feature === "shared_line" && (
                              <Field label="Shared line (extension)">
                                <Select searchable showUnlistedValue value={s.target} onChange={(v) => set(i, { target: v })} options={userChoices} placeholder="Choose the shared extension" />
                              </Field>
                            )}
                            {s.feature === "blf" && (
                              <Field label="Colleague">
                                <Select searchable showUnlistedValue value={s.dynamic ? "All" : s.target}
                                  onChange={(v) => (v === "All" ? set(i, { target: "All", dynamic: true, label: "" }) : set(i, { target: v, dynamic: false, label: nameOf(v) || v }))}
                                  options={[{ value: "All", label: "Every colleague (the phone system fills the rest of the keys)" }, ...personChoices.filter((p) => p.value !== phone.extension)]} />
                              </Field>
                            )}
                            {s.feature === "park" && (
                              <Field label="Park spot">
                                <Select searchable showUnlistedValue value={s.target} onChange={(v) => set(i, { target: v })} options={parks.map((p) => ({ value: p.spot, label: `${p.spot} · ${p.label}` }))} />
                              </Field>
                            )}
                            {s.feature === "speed_dial" && (
                              <Field label="Number to call">
                                <input className="input tabular-nums" inputMode="tel" placeholder="18055551234 or 102" value={s.target} onChange={(e) => set(i, { target: e.target.value.replace(/[^\d+*#]/g, "") })} />
                              </Field>
                            )}
                            {s.feature === "dtmf" && (
                              <Field label="Digits to send">
                                <input className="input font-mono" placeholder="*97 or 1234#" value={s.target} onChange={(e) => set(i, { target: e.target.value.replace(/[^\d*#,]/g, "") })} />
                              </Field>
                            )}
                            {s.feature === "timeframe_status" && (
                              <div className="grid gap-3 sm:grid-cols-2">
                                <Field label="Timeframe">
                                  <Select searchable showUnlistedValue value={s.target} onChange={(v) => set(i, { target: v })}
                                    options={(loaded.timeframes ?? []).map((t) => ({ value: t, label: t }))} placeholder="Choose a timeframe" />
                                </Field>
                                <Field label="Whose routing it switches">
                                  <Select searchable value={s.timeframeUser} onChange={(v) => set(i, { timeframeUser: v })}
                                    options={[{ value: "", label: "The company (every number)" }, ...userChoices]} />
                                </Field>
                              </div>
                            )}

                            <p className="text-[12.5px] text-fg-muted">{kind.hint}</p>

                            <div className="flex items-center gap-1 flex-wrap">
                              {s.feature && (
                                <button type="button" className={`btn btn-sm ${s.locked ? "btn-secondary" : "btn-ghost"}`} onClick={() => set(i, { locked: !s.locked })}
                                  data-tip={s.locked ? "Locked: can't be changed from the phone" : "Lock it so it can't be changed from the phone"}>
                                  {s.locked ? <Lock /> : <LockOpen />} {s.locked ? "Locked" : "Lock"}
                                </button>
                              )}
                              <span className="ml-auto flex items-center gap-1">
                                <button type="button" className="btn btn-sm btn-ghost btn-icon" aria-label="Move up" data-tip="Move up" disabled={i < 2} onClick={() => move(i, -1)}><ArrowUp /></button>
                                <button type="button" className="btn btn-sm btn-ghost btn-icon" aria-label="Move down" data-tip="Move down" disabled={i === 0 || i === slots.length - 1} onClick={() => move(i, 1)}><ArrowDown /></button>
                                {i > 0 && s.feature && (
                                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSlots((ss) => ss.map((x, j) => (j === i ? blank() : x)))}><Eraser /> Clear</button>
                                )}
                              </span>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                  {paged && (
                    <li className="rounded-xl border border-dashed border-line bg-surface-2/50 flex items-center gap-3 px-3 py-2" aria-label="Page key">
                      <span className="w-6 h-6 rounded-full flex items-center justify-center text-[11.5px] font-semibold bg-surface-2 text-fg-subtle shrink-0">P</span>
                      <span className="min-w-0">
                        <span className="block text-sm text-fg-muted">Page scroll</span>
                        <span className="block text-[11.5px] text-fg-subtle">The phone&apos;s last key on every page turns the page; it can&apos;t be changed.</span>
                      </span>
                    </li>
                  )}
                </ol>
              </section>
            ))}

            {kept.length > 0 && (
              <div className="card px-4 py-3 space-y-1.5">
                <p className="text-xs font-semibold text-fg-subtle">Sidecar keys, kept as they are</p>
                <p className="text-[13px] text-fg-muted">{kept.length} key{kept.length === 1 ? "" : "s"} on the expansion module (keys {Math.min(...kept.map((k) => k.order))}–{Math.max(...kept.map((k) => k.order))}). Change those in the phone system for now.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}
