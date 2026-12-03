"use client";

import { useState } from "react";
import { RefreshCw, CheckCircle2, MapPin, Info } from "lucide-react";
import { pbxSend, usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { ChangeSummary, Field, Row, Switch, TIME_ZONES } from "@/components/pbx/ui";
import { useToast } from "@/lib/toast";

/** The phone system's own settings: company caller ID, 911 callback, area code, time zone, hold music, recording. */

interface Settings {
  domain: string; description: string; callerIdName: string; callerIdNumber: string; emergencyNumber: string; areaCode: number;
  timeZone: string; holdMusic: boolean; holdMusicShuffle: boolean; musicWhileRinging: boolean; recording: string;
  voicemailTranscription: string; usersConfigured: number; maxOutsideCalls: number; emergencyAddressId: string;
}
interface Address { id: string; name: string; caller: string; line1: string; line2: string; city: string; state: string; zip: string }
interface Loaded { settings: Settings; addresses: Address[]; options: { recording: string[]; transcription: string[] } }

const RECORDING_LABEL: Record<string, string> = {
  no: "Don't record calls", yes: "Record calls", "yes-with-transcription": "Record and transcribe", "yes-with-transcription-and-sentiment": "Record, transcribe and score the mood",
};

export default function PbxSettingsPage() {
  const { data, error, reload } = usePbxData<Loaded>("/api/pbx/settings");
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold text-fg">Settings</h2>
          <p className="text-[13px] text-fg-muted">The phone system&apos;s defaults: caller ID, 911, time zone, hold music and call recording.</p>
        </div>
        <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      {!data && !error && <div className="card p-10 text-center text-sm text-fg-subtle">Loading…</div>}
      {data && <Form key={JSON.stringify(data.settings)} data={data} onSaved={reload} />}
    </div>
  );
}

function Form({ data, onSaved }: { data: Loaded; onSaved: () => void }) {
  const { query } = usePbx();
  const toast = useToast();
  const s = data.settings;
  const init = { description: s.description, callerIdName: s.callerIdName, callerIdNumber: s.callerIdNumber, emergencyNumber: s.emergencyNumber, areaCode: String(s.areaCode || ""), timeZone: s.timeZone, holdMusic: s.holdMusic, holdMusicShuffle: s.holdMusicShuffle, musicWhileRinging: s.musicWhileRinging, recording: s.recording, voicemailTranscription: s.voicemailTranscription || "no" };
  const [f, setF] = useState(init);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const labels: Record<string, string> = { description: "description", callerIdName: "caller ID name", callerIdNumber: "caller ID number", emergencyNumber: "911 callback number", areaCode: "area code", timeZone: "time zone", holdMusic: "hold music", holdMusicShuffle: "shuffle", musicWhileRinging: "music while ringing", recording: "call recording", voicemailTranscription: "voicemail transcription" };
  const changed = (Object.keys(f) as Array<keyof typeof f>).filter((k) => String(f[k]) !== String(init[k]));
  const tzs = TIME_ZONES.some(([v]) => v === f.timeZone) || !f.timeZone ? TIME_ZONES : [[f.timeZone, f.timeZone] as [string, string], ...TIME_ZONES];

  async function save() {
    setSaving(true); setErr("");
    const patch: Record<string, unknown> = {};
    for (const k of changed) patch[k] = k === "areaCode" ? Number(f.areaCode) : f[k];
    try {
      await pbxSend(query, "/api/pbx/settings", "PATCH", patch);
      toast.success("Settings saved.");
      onSaved();
    } catch (e) { setErr((e as Error).message); }
    setSaving(false);
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem] items-start">
      <div className="space-y-5">
        <section className="card p-5 space-y-4">
          <h3 className="section-title">Caller ID</h3>
          <p className="-mt-2 text-[13px] text-fg-muted">The default for everyone; an extension&apos;s own caller ID (in Users) wins over it.</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Name shown"><input className="input" maxLength={30} value={f.callerIdName} onChange={(e) => set("callerIdName", e.target.value)} /></Field>
            <Field label="Number shown"><input className="input tabular-nums" inputMode="tel" value={f.callerIdNumber} onChange={(e) => set("callerIdNumber", e.target.value.replace(/\D/g, ""))} /></Field>
            <Field label="911 callback number" hint="What 911 sees and calls back."><input className="input tabular-nums" inputMode="tel" value={f.emergencyNumber} onChange={(e) => set("emergencyNumber", e.target.value.replace(/\D/g, ""))} /></Field>
            <Field label="Area code" hint="For 7-digit dialing."><input className="input tabular-nums" inputMode="numeric" maxLength={3} value={f.areaCode} onChange={(e) => set("areaCode", e.target.value.replace(/\D/g, "").slice(0, 3))} /></Field>
          </div>
        </section>

        <section className="card p-5 space-y-4">
          <h3 className="section-title">Company</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Description" hint="RingLogix's note for this phone system."><input className="input" maxLength={60} value={f.description} onChange={(e) => set("description", e.target.value)} /></Field>
            <Field label="Time zone" hint="For timeframes and timestamps.">
              <select className="input" value={f.timeZone} onChange={(e) => set("timeZone", e.target.value)}>{tzs.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </Field>
          </div>
        </section>

        <section className="card p-5 space-y-3">
          <h3 className="section-title">Hold music</h3>
          <Row title="Play music on hold" hint="Otherwise callers on hold hear silence."><Switch on={f.holdMusic} onChange={(v) => set("holdMusic", v)} label="Hold music" /></Row>
          <Row title="Shuffle" hint="Play the recordings in a random order."><Switch on={f.holdMusicShuffle} onChange={(v) => set("holdMusicShuffle", v)} label="Shuffle" disabled={!f.holdMusic} /></Row>
          <Row title="Music while ringing" hint="Callers hear music instead of the ring tone."><Switch on={f.musicWhileRinging} onChange={(v) => set("musicWhileRinging", v)} label="Music while ringing" /></Row>
        </section>

        <section className="card p-5 space-y-4">
          <h3 className="section-title">Recording & voicemail</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Call recording" hint="Transcripts feed the call summaries and tasks in the Inbox.">
              <select className="input" value={f.recording} onChange={(e) => set("recording", e.target.value)}>
                {data.options.recording.map((r) => <option key={r} value={r}>{RECORDING_LABEL[r] ?? r}</option>)}
              </select>
            </Field>
            <Field label="Voicemail transcription">
              <select className="input" value={f.voicemailTranscription} onChange={(e) => set("voicemailTranscription", e.target.value)}>
                {data.options.transcription.map((t) => <option key={t} value={t}>{t === "no" ? "Off" : t}</option>)}
              </select>
            </Field>
          </div>
        </section>

        <div className="sticky bottom-0 card px-5 py-3 flex items-center gap-3">
          <div className="flex-1 min-w-0">{err ? <p className="text-[13px] text-ink-rose">{err}</p> : <ChangeSummary items={changed.map((k) => labels[k])} />}</div>
          <button type="button" className="btn btn-primary shrink-0" onClick={save} disabled={saving || !changed.length}>{saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Save</button>
        </div>
      </div>

      <aside className="space-y-5">
        <section className="card p-5 space-y-2">
          <h3 className="section-title">At a glance</h3>
          <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-[13px]">
            <dt className="text-fg-muted">Domain</dt><dd className="text-fg tabular-nums">{s.domain}</dd>
            <dt className="text-fg-muted">Users set up</dt><dd className="text-fg tabular-nums">{s.usersConfigured}</dd>
            <dt className="text-fg-muted">Outside calls at once</dt><dd className="text-fg tabular-nums">{s.maxOutsideCalls || "No limit"}</dd>
          </dl>
        </section>
        <section className="card p-5 space-y-3">
          <h3 className="section-title flex items-center gap-2"><MapPin className="w-4 h-4 text-fg-subtle" /> 911 addresses</h3>
          {data.addresses.length === 0 ? (
            <p className="text-[13px] text-fg-muted">No 911 addresses on file in RingLogix.</p>
          ) : (
            <ul className="space-y-2">
              {data.addresses.map((a) => (
                <li key={a.id} className="text-[13px]">
                  <p className="font-medium text-fg">{a.name || a.caller}</p>
                  <p className="text-fg-muted">{a.line1}{a.line2 ? `, ${a.line2}` : ""}, {a.city} {a.state} {a.zip}</p>
                </li>
              ))}
            </ul>
          )}
          <p className="flex items-start gap-1.5 text-xs text-fg-subtle"><Info className="w-3.5 h-3.5 mt-px shrink-0" /> 911 addresses are added in RingLogix: their API answers &ldquo;vendor not configured&rdquo; for this reseller.</p>
        </section>
      </aside>
    </div>
  );
}
