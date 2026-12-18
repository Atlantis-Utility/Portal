"use client";

import { useMemo, useState } from "react";
import { RefreshCw, Network, ChevronRight, Hash, Plus, CheckCircle2, Trash2, Type, Upload, Pencil, Network as NetworkIcon } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import Select from "@/components/ui/Select";
import AudioPlayer from "@/components/ui/AudioPlayer";
import { pbxSend, usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { useExtensions, type Ext } from "@/components/pbx/names";
import { ChangeSummary, Field, Row, Switch, SectionTitle, ListSkeleton, EmptyState, Summary } from "@/components/pbx/ui";
import { useToast } from "@/lib/toast";
import { formatPhone } from "@/lib/utils";

/**
 * Phone menus (auto attendants): the greeting callers hear, where each key
 * on the dial pad goes, and what happens on a wrong key or no key. Saved
 * through RingLogix's menu builder (lib/pbx/attendants.ts); every change
 * lands in the change log and can be undone there.
 */

interface Attendant { user: string; name: string; prompt: string; schedules: string[] }
interface MenuKey { key: string; description: string; application: string; to: string; submenu: Menu | null }
interface Menu { keys: MenuKey[]; noKeyPress: string; invalidKey: string; dialByExtension: { three: boolean; four: boolean; five: boolean } }
interface Detail extends Attendant {
  greeting: { script: string; voice: string; seconds: number; source: string; hasAudio: boolean } | null;
  menu: Menu;
}
interface PhoneNumber { number: string; label: string; enabled: boolean; route: { kind: string; to: string } }
type Action = "off" | "extension" | "queue" | "menu" | "voicemail" | "hangup";
interface Draft { action: Action; to: string }

const PAD = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
const LETTERS: Record<string, string> = { "2": "ABC", "3": "DEF", "4": "GHI", "5": "JKL", "6": "MNO", "7": "PQRS", "8": "TUV", "9": "WXYZ" };
const ACTIONS: Array<[Action, string]> = [["off", "Not used"], ["extension", "Extension"], ["queue", "Queue"], ["menu", "Another menu"], ["voicemail", "Voicemail"], ["hangup", "Hang up"]];

function actionOf(k: MenuKey, ext: Map<string, Ext>): Action {
  if (/^to-voicemail/.test(k.application)) return "voicemail";
  if (k.application === "hangup") return "hangup";
  const kind = ext.get(k.to)?.kind;
  return kind === "queue" ? "queue" : kind === "attendant" ? "menu" : "extension";
}

export default function PbxAttendantsPage() {
  const { data, error, reload } = usePbxData<{ attendants: Attendant[] }>("/api/pbx/attendants");
  const numbers = usePbxData<{ numbers: PhoneNumber[] }>("/api/pbx/numbers").data?.numbers ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <SectionTitle icon={NetworkIcon} title="Menus" description="The phone menus callers hear: the greeting, and where each key on the dial pad goes." />
        <div className="flex items-center gap-2">
          <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
          <button onClick={() => setCreating(true)} className="btn btn-primary"><Plus /> New menu</button>
        </div>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      <Summary loading={!data} items={[
        { label: "Menus", value: data?.attendants.length ?? 0 },
        { label: "Timeframes in use", value: new Set((data?.attendants ?? []).flatMap((a) => a.schedules)).size, hint: "the hours these menus follow" },
        { label: "Change with the hours", value: (data?.attendants ?? []).filter((a) => a.schedules.length > 1).length, hint: "more than one timeframe" },
      ]} />

      <section className="card overflow-hidden">
        {!data && !error && <ListSkeleton />}
        {data && data.attendants.length === 0 && <EmptyState icon={NetworkIcon}>No phone menus on this system yet.</EmptyState>}
        <ul className="divide-y divide-line">
          {(data?.attendants ?? []).map((a) => {
            const lines = numbers.filter((n) => n.route.to === a.user);
            return (
              <li key={a.user}>
                <button type="button" onClick={() => setOpen(a.user)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 transition-colors">
                  <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-tint-violet text-ink-violet shrink-0"><Network className="w-4 h-4" /></span>
                  <span className="w-12 shrink-0 text-sm font-semibold text-fg tabular-nums">{a.user}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-fg truncate">{a.name}</span>
                    <span className="block text-xs text-fg-subtle truncate">
                      {a.schedules.length ? `Timeframe: ${a.schedules.join(", ")}` : "No timeframe"}
                      {lines.length ? ` · answers ${lines.map((n) => formatPhone(n.number)).join(", ")}` : ""}
                    </span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-fg-subtle shrink-0" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {open && <MenuDrawer key={open} user={open} numbers={numbers} onClose={() => setOpen(null)} onChanged={reload} />}
      {creating && <NewMenu onClose={() => setCreating(false)} onCreated={(u) => { setCreating(false); reload(); setOpen(u); }} />}
    </div>
  );
}

function NewMenu({ onClose, onCreated }: { onClose: () => void; onCreated: (user: string) => void }) {
  const { query } = usePbx();
  const ext = useExtensions();
  const toast = useToast();
  const [user, setUser] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const taken = Boolean(user) && ext.byUser.has(user);

  async function create() {
    setSaving(true); setError("");
    try {
      await pbxSend(query, "/api/pbx/attendants", "POST", { user, name });
      toast.success(`Menu ${user} created. Add its greeting and keys next.`);
      onCreated(user);
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  return (
    <Drawer open onClose={onClose} title="New menu" subtitle="A phone menu on its own extension"
      footer={<>
        {error && <p className="mr-auto text-[13px] text-ink-rose">{error}</p>}
        <button type="button" className="btn btn-primary" onClick={create} disabled={saving || !/^\d{3,4}$/.test(user) || taken || !name.trim()}>
          {saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Create
        </button>
      </>}>
      <div className="space-y-4">
        <div className="grid grid-cols-[8rem_1fr] gap-3">
          <Field label="Extension"><input className="input tabular-nums" inputMode="numeric" value={user} placeholder="815" onChange={(e) => setUser(e.target.value.replace(/\D/g, "").slice(0, 4))} /></Field>
          <Field label="Name"><input className="input" value={name} maxLength={40} placeholder="Main menu" onChange={(e) => setName(e.target.value)} /></Field>
        </div>
        {taken && <p className="text-[13px] text-ink-rose">{user} is already {ext.label(user)}.</p>}
        <p className="text-[13px] text-fg-muted">Then point a number at it from Numbers, so callers reach it.</p>
      </div>
    </Drawer>
  );
}

function MenuDrawer({ user, numbers, onClose, onChanged }: { user: string; numbers: PhoneNumber[]; onClose: () => void; onChanged: () => void }) {
  const { data, error, reload } = usePbxData<{ attendant: Detail }>(`/api/pbx/attendants/${encodeURIComponent(user)}`);
  const a = data?.attendant;
  const lines = numbers.filter((n) => n.route.to === user);
  const refresh = () => { reload(); onChanged(); };
  return (
    <Drawer open onClose={onClose} width="lg" title={a ? `${a.user} · ${a.name}` : `Menu ${user}`} subtitle={a ? (a.schedules.length ? `Timeframe: ${a.schedules.join(", ")}` : "No timeframe") : "Loading…"}>
      {error && <p className="text-[13px] rounded-lg px-3 py-2 bg-tint-rose text-ink-rose">{error}</p>}
      {!a && !error && <p className="py-10 text-center text-sm text-fg-subtle">Loading…</p>}
      {a && (
        <div className="space-y-6">
          <Greeting key={`g${JSON.stringify(a.greeting)}`} a={a} onSaved={refresh} />
          <DialPad key={`m${JSON.stringify(a.menu)}`} a={a} onSaved={refresh} />
          <section className="space-y-2 pt-5 border-t border-line">
            <h3 className="section-title">Numbers that reach it</h3>
            {lines.length ? (
              <ul className="space-y-1">{lines.map((n) => <li key={n.number} className="flex items-center gap-2 text-sm text-fg"><Hash className="w-3.5 h-3.5 text-fg-subtle" />{formatPhone(n.number)}{n.label ? <span className="text-fg-subtle"> · {n.label}</span> : null}</li>)}</ul>
            ) : (
              <p className="text-[13px] text-fg-muted">No number rings this menu directly; it&apos;s reached from another menu, a route or a timeframe. Point a number at it from Numbers.</p>
            )}
          </section>
          <DeleteMenu a={a} onDeleted={() => { onChanged(); onClose(); }} />
        </div>
      )}
    </Drawer>
  );
}

function Greeting({ a, onSaved }: { a: Detail; onSaved: () => void }) {
  const { query } = usePbx();
  const toast = useToast();
  const voices = usePbxData<{ voices: Array<{ id: string; gender: string }> }>("/api/pbx/audio?kind=moh").data?.voices ?? [];
  const [editing, setEditing] = useState(!a.greeting);
  const [mode, setMode] = useState<"tts" | "upload">("tts");
  const [script, setScript] = useState(a.greeting?.script ?? "");
  const [voice, setVoice] = useState(a.greeting?.voice || "en-US-Wavenet-C");
  const [upload, setUpload] = useState<{ name: string; base64: string; type: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > 3 * 1024 * 1024) { setError("That file is over 3 MB; trim it or save it as MP3."); return; }
    const r = new FileReader();
    r.onload = () => { const url = String(r.result ?? ""); setUpload({ name: f.name, base64: url.slice(url.indexOf(",") + 1), type: f.type || (f.name.endsWith(".mp3") ? "audio/mpeg" : "audio/wav") }); setError(""); };
    r.readAsDataURL(f);
  }

  async function save() {
    setSaving(true); setError("");
    try {
      await pbxSend(query, `/api/pbx/attendants/${a.user}/greeting`, "PUT",
        mode === "tts" ? { script, voice } : { script: upload?.name.replace(/\.\w+$/, "") ?? "Upload", file: upload ? { base64: upload.base64, type: upload.type } : undefined });
      toast.success("Greeting saved. Callers hear it straight away.");
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <h3 className="section-title">Greeting</h3>
        {a.greeting && !editing && <button type="button" className="ml-auto btn btn-sm btn-secondary" onClick={() => setEditing(true)}><Pencil /> Change greeting</button>}
      </div>
      {a.greeting?.hasAudio && <AudioPlayer src={`/api/pbx/attendants/${encodeURIComponent(a.user)}/audio?${query}`} durationHint={a.greeting.seconds} />}
      {!editing && a.greeting?.script && <p className="text-sm text-fg leading-relaxed rounded-[12px] bg-surface-2 px-4 py-3">&ldquo;{a.greeting.script}&rdquo;</p>}
      {!editing && !a.greeting && <p className="text-[13px] text-fg-muted">No greeting yet.</p>}
      {editing && (
        <div className="card p-4 space-y-3">
          <span className="segmented">
            <button type="button" className="segmented-item" aria-pressed={mode === "tts"} onClick={() => setMode("tts")}><Type className="w-3.5 h-3.5 inline -mt-0.5" /> Type it</button>
            <button type="button" className="segmented-item" aria-pressed={mode === "upload"} onClick={() => setMode("upload")}><Upload className="w-3.5 h-3.5 inline -mt-0.5" /> Upload a file</button>
          </span>
          {mode === "tts" ? (
            <>
              <Field label="What callers hear" hint="e.g. Thanks for calling. For sales press 1, for support press 2.">
                <textarea className="input min-h-28" value={script} maxLength={1500} onChange={(e) => setScript(e.target.value)} />
              </Field>
              <Field label="Voice">
                <select className="input" value={voice} onChange={(e) => setVoice(e.target.value)}>
                  {(voices.some((v) => v.id === voice) ? voices : [{ id: voice, gender: "" }, ...voices]).map((v) => <option key={v.id} value={v.id}>{v.id.replace(/^en-US[-_]/, "")}{v.gender ? ` (${v.gender})` : ""}</option>)}
                </select>
              </Field>
            </>
          ) : (
            <Field label="Audio file" hint="WAV or MP3, up to 3 MB.">
              <input type="file" accept="audio/wav,audio/x-wav,audio/mpeg,.wav,.mp3" className="input py-1.5" onChange={(e) => pick(e.target.files?.[0])} />
            </Field>
          )}
          {error && <p className="text-[13px] text-ink-rose">{error}</p>}
          <div className="flex items-center justify-end gap-2">
            {a.greeting && <button type="button" className="btn btn-ghost" onClick={() => { setEditing(false); setError(""); }}>Cancel</button>}
            <button type="button" className="btn btn-primary" onClick={save} disabled={saving || (mode === "tts" ? !script.trim() : !upload)}>{saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Save greeting</button>
          </div>
        </div>
      )}
    </section>
  );
}

function DialPad({ a, onSaved }: { a: Detail; onSaved: () => void }) {
  const { query } = usePbx();
  const ext = useExtensions();
  const toast = useToast();
  const initial = useMemo(() => {
    const m: Record<string, Draft> = {};
    for (const k of PAD) {
      const x = a.menu.keys.find((y) => y.key === k);
      m[k] = x ? { action: actionOf(x, ext.byUser), to: x.to } : { action: "off", to: "" };
    }
    return m;
  }, [a.menu.keys, ext.byUser]);
  const [keys, setKeys] = useState<Record<string, Draft>>(initial);
  const [selected, setSelected] = useState<string>(a.menu.keys[0]?.key ?? "1");
  const [invalid, setInvalid] = useState(a.menu.invalidKey || "repeat");
  const [noKey, setNoKey] = useState(a.menu.noKeyPress || "repeat");
  const [three, setThree] = useState(a.menu.dialByExtension.three);
  const [four, setFour] = useState(a.menu.dialByExtension.four);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submenu = (k: string) => a.menu.keys.find((y) => y.key === k)?.submenu;
  const changedKeys = PAD.filter((k) => keys[k].action !== initial[k].action || (keys[k].action !== "off" && keys[k].action !== "hangup" && keys[k].to !== initial[k].to));
  const changes = [
    ...changedKeys.map((k) => `key ${k}`),
    invalid !== (a.menu.invalidKey || "repeat") && "wrong key",
    noKey !== (a.menu.noKeyPress || "repeat") && "no key",
    (three !== a.menu.dialByExtension.three || four !== a.menu.dialByExtension.four) && "dial by extension",
  ].filter(Boolean) as string[];

  const label = (d: Draft) =>
    d.action === "off" ? "" : d.action === "hangup" ? "Hang up" : d.action === "voicemail" ? `Voicemail ${d.to}` : ext.byUser.get(d.to)?.name?.split(" ")[0] || d.to;
  const options = (act: Action) => ext.list
    .filter((u) => act === "queue" ? u.kind === "queue" : act === "menu" ? u.kind === "attendant" && u.user !== a.user : act === "voicemail" ? u.kind === "person" : u.kind === "person" || u.kind === "system")
    .map((u) => ({ value: u.user, label: `${u.user}${u.name ? ` · ${u.name}` : ""}` }));
  const cur = keys[selected];
  const setCur = (d: Partial<Draft>) => setKeys((m) => ({ ...m, [selected]: { ...m[selected], ...d } }));
  const failOptions: Array<[string, string]> = [["repeat", "Play the menu again"], ["hangup", "Hang up"], ...PAD.filter((k) => keys[k].action !== "off").map((k) => [`option-${k}`, `Same as pressing ${k}`] as [string, string])];

  async function save() {
    setSaving(true); setError("");
    try {
      await pbxSend(query, `/api/pbx/attendants/${a.user}`, "PATCH", {
        keys: changedKeys.map((k) => ({ key: k, action: keys[k].action, to: keys[k].to })),
        ...(invalid !== (a.menu.invalidKey || "repeat") ? { invalidKey: invalid } : {}),
        ...(noKey !== (a.menu.noKeyPress || "repeat") ? { noKeyPress: noKey } : {}),
        ...(three !== a.menu.dialByExtension.three || four !== a.menu.dialByExtension.four ? { dialByExtension: { three, four } } : {}),
      });
      toast.success("Menu saved. Callers get the new options straight away.");
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  return (
    <section className="space-y-4 pt-5 border-t border-line">
      <h3 className="section-title">Dial pad</h3>
      <div className="grid sm:grid-cols-[15rem_minmax(0,1fr)] gap-5 items-start">
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Dial pad keys">
          {PAD.map((k) => {
            const d = keys[k];
            const on = selected === k;
            const used = d.action !== "off";
            return (
              <button key={k} type="button" onClick={() => setSelected(k)} aria-pressed={on}
                className={`h-[66px] rounded-[14px] flex flex-col items-center justify-center px-1 transition-colors ${on ? "bg-brand text-[#fff]" : used ? "bg-tint-blue text-fg hover:opacity-90" : "bg-fill text-fg-muted hover:bg-fill-strong"}`}>
                <span className="text-[19px] font-semibold leading-none">{k}</span>
                <span className={`mt-1 text-[10px] leading-none truncate max-w-full ${on ? "text-[#fff]/85" : "text-fg-subtle"}`}>{used ? label(d) : LETTERS[k] ?? ""}</span>
              </button>
            );
          })}
        </div>
        <div className="space-y-3">
          <p className="text-sm font-medium text-fg">Key {selected}</p>
          {submenu(selected) ? (
            <p className="text-[13px] rounded-lg px-3 py-2 bg-surface-2 text-fg-muted">This key opens a sub-menu built in the phone system. Change it there, or pick a new action below to replace it.</p>
          ) : null}
          <Field label="When pressed">
            <select className="input" value={cur.action} onChange={(e) => { const act = e.target.value as Action; setCur({ action: act, to: act === "off" || act === "hangup" ? "" : options(act).some((o) => o.value === cur.to) ? cur.to : options(act)[0]?.value ?? "" }); }}>
              {ACTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          {cur.action !== "off" && cur.action !== "hangup" && (
            <Field label={cur.action === "voicemail" ? "Whose voicemail" : cur.action === "queue" ? "Which queue" : cur.action === "menu" ? "Which menu" : "Which extension"}>
              <Select searchable value={cur.to} onChange={(v) => setCur({ to: v })} options={options(cur.action)} placeholder="Choose" showUnlistedValue />
            </Field>
          )}
          <p className="text-[13px] text-fg-muted">Tap any key on the left to set it. Grey keys aren&apos;t used.</p>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-3 pt-2">
        <Field label="If a caller presses a wrong key">
          <select className="input" value={invalid} onChange={(e) => setInvalid(e.target.value)}>{failOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </Field>
        <Field label="If a caller presses nothing">
          <select className="input" value={noKey} onChange={(e) => setNoKey(e.target.value)}>{failOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </Field>
      </div>
      <Row title="Callers can dial a 3-digit extension" hint="e.g. 102 from the menu."><Switch on={three} onChange={setThree} label="3-digit dialing" /></Row>
      <Row title="Callers can dial a 4-digit extension"><Switch on={four} onChange={setFour} label="4-digit dialing" /></Row>

      <div className="sticky -bottom-5 -mx-4 sm:-mx-6 px-4 sm:px-6 py-3 border-t border-line bg-surface-2 flex items-center gap-3">
        <div className="flex-1 min-w-0">{error ? <p className="text-[13px] text-ink-rose">{error}</p> : <ChangeSummary items={changes} />}</div>
        <button type="button" onClick={save} disabled={saving || !changes.length} className="btn btn-primary shrink-0">{saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Save menu</button>
      </div>
    </section>
  );
}

function DeleteMenu({ a, onDeleted }: { a: Detail; onDeleted: () => void }) {
  const { query } = usePbx();
  const toast = useToast();
  const [confirmText, setConfirmText] = useState("");
  async function remove() {
    try {
      await pbxSend(query, `/api/pbx/attendants/${a.user}`, "DELETE", { confirm: confirmText });
      toast.success(`Menu ${a.user} deleted.`);
      onDeleted();
    } catch (e) { toast.error((e as Error).message); }
  }
  return (
    <section className="space-y-2 pt-5 border-t border-line">
      <h3 className="section-title text-ink-rose">Delete menu</h3>
      <p className="text-[13px] text-fg-muted">Removes menu {a.user} and its extension. Numbers pointing at it stop working. This can&apos;t be undone.</p>
      <div className="flex gap-2">
        <input className="input max-w-40 tabular-nums" placeholder={`Type ${a.user}`} value={confirmText} onChange={(e) => setConfirmText(e.target.value)} aria-label="Type the menu number to confirm" />
        <button type="button" onClick={remove} disabled={confirmText !== a.user} className="btn btn-danger"><Trash2 /> Delete</button>
      </div>
    </section>
  );
}
