"use client";

import { useState } from "react";
import { RefreshCw, Music, Voicemail, Plus, Trash2, CheckCircle2, Upload, Type, AlertTriangle } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import Select from "@/components/ui/Select";
import AudioPlayer from "@/components/ui/AudioPlayer";
import { pbxSend, usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { useExtensions } from "@/components/pbx/names";
import { Field } from "@/components/pbx/ui";
import { useConfirm } from "@/lib/confirm";
import { useToast } from "@/lib/toast";

/**
 * Hold music (what every caller on hold hears) and each extension's
 * voicemail greetings, recorded by text to speech or uploaded.
 */

interface AudioFile { index: number; filename: string; script: string; source: string; voice: string; seconds: number; createdAt: string }
interface Voice { id: string; gender: string; language: string }
interface Loaded { files: AudioFile[]; voices: Voice[]; active: number | null }
type Kind = "moh" | "greeting";

export default function PbxAudioPage() {
  const [tab, setTab] = useState<Kind>("moh");
  const ext = useExtensions();
  const [user, setUser] = useState("");
  const people = ext.list.filter((u) => u.kind === "person");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold text-fg">Greetings & hold music</h2>
          <p className="text-[13px] text-fg-muted">What callers hear on hold, and each person&apos;s voicemail greeting.</p>
        </div>
        <span className="segmented">
          <button type="button" className="segmented-item" aria-pressed={tab === "moh"} onClick={() => setTab("moh")}><Music className="w-3.5 h-3.5 inline -mt-0.5" /> Hold music</button>
          <button type="button" className="segmented-item" aria-pressed={tab === "greeting"} onClick={() => setTab("greeting")}><Voicemail className="w-3.5 h-3.5 inline -mt-0.5" /> Voicemail greetings</button>
        </span>
      </div>

      {tab === "moh" ? (
        <AudioList key="moh" kind="moh" />
      ) : (
        <>
          <div className="card px-4 py-3 flex items-center gap-3">
            <span className="text-[13px] text-fg-muted whitespace-nowrap">Extension</span>
            <div className="flex-1 max-w-sm">
              <Select searchable value={user} onChange={setUser} placeholder="Choose whose greetings" options={people.map((p) => ({ value: p.user, label: `${p.user} · ${p.name}` }))} />
            </div>
          </div>
          {user ? <AudioList key={`g${user}`} kind="greeting" user={user} /> : <div className="card p-10 text-center text-sm text-fg-muted">Choose an extension to see its greetings.</div>}
        </>
      )}
    </div>
  );
}

function AudioList({ kind, user }: { kind: Kind; user?: string }) {
  const { query } = usePbx();
  const toast = useToast();
  const confirm = useConfirm();
  const qs = `kind=${kind}${user ? `&user=${user}` : ""}`;
  const { data, error, reload } = usePbxData<Loaded>(`/api/pbx/audio?${qs}`);
  const [editing, setEditing] = useState<AudioFile | "new" | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove(f: AudioFile) {
    const ok = await confirm({
      title: `Delete recording ${f.index}?`,
      description: kind === "moh" ? "It stops playing to callers on hold." : data?.active === f.index ? "It's the greeting playing now; callers will hear the standard \"not available\" message instead." : "It's removed from this extension.",
      confirmLabel: "Delete",
      variant: "danger",
    });
    if (!ok) return;
    try {
      await pbxSend(query, `/api/pbx/audio/${f.index}?${qs}`, "DELETE");
      if (kind === "greeting" && data?.active === f.index) await pbxSend(query, "/api/pbx/audio/active", "PUT", { user, index: 0 });
      toast.success("Deleted.");
      reload();
    } catch (e) { toast.error((e as Error).message); }
  }

  async function activate(index: number) {
    setBusy(true);
    try {
      await pbxSend(query, "/api/pbx/audio/active", "PUT", { user, index });
      toast.success(index ? `Greeting ${index} now plays.` : "The standard greeting now plays.");
      reload();
    } catch (e) { toast.error((e as Error).message); }
    setBusy(false);
  }

  return (
    <section className="card overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-line">
        <h3 className="section-title">{kind === "moh" ? "Hold music" : `Greetings for ${user}`}</h3>
        <span className="ml-auto flex items-center gap-2">
          <button onClick={reload} className="btn btn-secondary btn-icon btn-sm" aria-label="Refresh"><RefreshCw /></button>
          <button onClick={() => setEditing("new")} className="btn btn-primary btn-sm"><Plus /> Add</button>
        </span>
      </div>
      {kind === "moh" && (
        <p className="flex items-start gap-2 px-4 py-2.5 border-b border-line text-[13px] text-ink-amber bg-tint-amber">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> Every caller put on hold hears these, in this order, straight away.
        </p>
      )}
      {error && <p className="m-4 text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      {!data && !error && <p className="px-4 py-10 text-center text-sm text-fg-subtle">Loading…</p>}
      {kind === "greeting" && data && (
        <label className="flex items-center gap-3 px-4 py-3 border-b border-line cursor-pointer hover:bg-surface-2">
          <input type="radio" name={`active-${user}`} checked={data.active === 0} disabled={busy} onChange={() => activate(0)} className="accent-[var(--brand)]" />
          <span className="text-sm text-fg">Standard greeting <span className="text-fg-subtle">· &ldquo;The person you are calling is not available&rdquo;</span></span>
        </label>
      )}
      {data && data.files.length === 0 && <p className="px-4 py-8 text-center text-sm text-fg-muted">{kind === "moh" ? "No hold music: callers hear the phone system's default." : "No recorded greetings yet."}</p>}
      <ul className="divide-y divide-line">
        {(data?.files ?? []).map((f) => (
          <li key={f.index} className="px-4 py-3 space-y-2">
            <div className="flex items-center gap-3">
              {kind === "greeting" && <input type="radio" name={`active-${user}`} checked={data?.active === f.index} disabled={busy} onChange={() => activate(f.index)} aria-label={`Play greeting ${f.index}`} className="accent-[var(--brand)]" />}
              <span className="w-7 h-7 rounded-full flex items-center justify-center bg-surface-2 text-xs font-semibold text-fg-muted tabular-nums shrink-0">{f.index}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-fg truncate">{f.script || f.filename}</span>
                <span className="block text-xs text-fg-subtle">{f.source === "tts" ? `Text to speech${f.voice ? ` · ${f.voice}` : ""}` : "Uploaded"}{f.seconds ? ` · ${f.seconds}s` : ""}{kind === "greeting" && data?.active === f.index ? " · playing now" : ""}</span>
              </span>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => setEditing(f)}>Replace</button>
              <button type="button" className="btn btn-ghost btn-icon" aria-label="Delete" onClick={() => remove(f)}><Trash2 /></button>
            </div>
            <AudioPlayer src={`/api/pbx/audio/${f.index}/play?${qs}&${query}`} durationHint={f.seconds} compact />
          </li>
        ))}
      </ul>
      {editing && data && (
        <RecordDrawer kind={kind} user={user} file={editing === "new" ? null : editing} voices={data.voices} qs={qs}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </section>
  );
}

function RecordDrawer({ kind, user, file, voices, qs, onClose, onSaved }: { kind: Kind; user?: string; file: AudioFile | null; voices: Voice[]; qs: string; onClose: () => void; onSaved: () => void }) {
  const { query } = usePbx();
  const toast = useToast();
  const [mode, setMode] = useState<"tts" | "upload">(file?.source && file.source !== "tts" ? "upload" : "tts");
  const [script, setScript] = useState(file?.source === "tts" ? file.script : "");
  const [voice, setVoice] = useState(file?.voice || "en-US-Wavenet-C");
  const [upload, setUpload] = useState<{ name: string; base64: string; type: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > 3 * 1024 * 1024) { setError("That file is over 3 MB; trim it or save it as MP3."); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result ?? "");
      setUpload({ name: f.name, base64: url.slice(url.indexOf(",") + 1), type: f.type || (f.name.endsWith(".mp3") ? "audio/mpeg" : "audio/wav") });
      setError("");
    };
    reader.readAsDataURL(f);
  }

  async function save() {
    setSaving(true); setError("");
    const body = mode === "tts"
      ? { kind, user, script, voice }
      : { kind, user, script: upload?.name.replace(/\.\w+$/, "") ?? "Upload", file: upload ? { base64: upload.base64, type: upload.type } : undefined };
    try {
      if (file) await pbxSend(query, `/api/pbx/audio/${file.index}?${qs}`, "PUT", body);
      else await pbxSend(query, "/api/pbx/audio", "POST", body);
      toast.success(file ? `Recording ${file.index} replaced.` : "Recording added.");
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  const ready = mode === "tts" ? script.trim().length > 0 : Boolean(upload);
  return (
    <Drawer open onClose={onClose} title={file ? `Replace recording ${file.index}` : kind === "moh" ? "Add hold music" : `Add a greeting for ${user}`}
      subtitle={kind === "moh" ? "Plays to every caller on hold" : "Choose it as the one that plays afterwards"}
      footer={<>
        {error && <p className="mr-auto text-[13px] text-ink-rose">{error}</p>}
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !ready}>{saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} {file ? "Replace" : "Add"}</button>
      </>}>
      <div className="space-y-4">
        <span className="segmented">
          <button type="button" className="segmented-item" aria-pressed={mode === "tts"} onClick={() => setMode("tts")}><Type className="w-3.5 h-3.5 inline -mt-0.5" /> Type it</button>
          <button type="button" className="segmented-item" aria-pressed={mode === "upload"} onClick={() => setMode("upload")}><Upload className="w-3.5 h-3.5 inline -mt-0.5" /> Upload a file</button>
        </span>
        {mode === "tts" ? (
          <>
            <Field label="What it says" hint={kind === "greeting" ? "e.g. You've reached Jane at Slice House. Leave a message and I'll call you back." : "e.g. Thanks for holding, someone will be with you shortly."}>
              <textarea className="input min-h-32" value={script} maxLength={1500} onChange={(e) => setScript(e.target.value)} />
            </Field>
            <Field label="Voice">
              <select className="input" value={voice} onChange={(e) => setVoice(e.target.value)}>
                {(voices.some((v) => v.id === voice) ? voices : [{ id: voice, gender: "", language: "" }, ...voices]).map((v) => (
                  <option key={v.id} value={v.id}>{v.id.replace(/^en-US[-_]/, "")}{v.gender ? ` (${v.gender})` : ""}</option>
                ))}
              </select>
            </Field>
          </>
        ) : (
          <Field label="Audio file" hint="WAV or MP3, up to 3 MB. The phone system converts it for the phones.">
            <input type="file" accept="audio/wav,audio/x-wav,audio/mpeg,.wav,.mp3" className="input py-1.5" onChange={(e) => pick(e.target.files?.[0])} />
          </Field>
        )}
        {upload && mode === "upload" && <p className="text-[13px] text-fg-muted">Ready: {upload.name}</p>}
      </div>
    </Drawer>
  );
}
