"use client";

import { useEffect, useMemo, useState } from "react";
import { RefreshCw, Trash2, Plus, X, Phone, Smartphone, Monitor, KeyRound, CheckCircle2, Replace, Copy, Mail, ExternalLink, AlertTriangle } from "lucide-react";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Drawer from "@/components/ui/Drawer";
import { useToast } from "@/lib/toast";
import { formatPhone } from "@/lib/utils";
import { pbxSend, usePbx } from "./PbxProvider";
import { ChangeSummary, Field, Row, Switch, TargetPicker, TIME_ZONES, type Choice, type Target } from "./ui";

/**
 * One extension, edited in four tabs: Profile, Voicemail, Forwarding,
 * Devices. Each tab saves on its own and says what it's about to change.
 */

export interface PbxUser {
  user: string;
  kind: "person" | "queue" | "attendant" | "system";
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  role: string;
  department: string;
  site: string;
  timeZone: string;
  callerIdNumber: string;
  callerIdName: string;
  emergencyNumber: string;
  voicemail: boolean;
  voicemailToEmail: boolean;
  ringTimeout: number;
  directoryVisible: boolean;
  presence: string;
  createdAt: string;
}
interface Forwarding {
  timeframe: string;
  exists: boolean;
  dnd: boolean;
  ringOwn: boolean;
  ringAlso: Array<{ target: Target; delay: number }>;
  always: Target | null;
  busy: Target | null;
  noAnswer: Target | null;
  offline: Target | null;
}
interface Device { device: string; registered: boolean; userAgent: string; ip: string; registeredAt: string }
interface DeskPhone { mac: string; model: string; device: string; registered: boolean; lastFetched: string | null }
interface Login { username: string; email: string; role: string; canSignIn: boolean; passwordSet: boolean | null; webAppUrl: string; portalUrl: string }
interface Detail { user: PbxUser; login?: Login | null; forwarding: Forwarding[]; forwardingError?: string; devices: Device[]; phones: DeskPhone[] }

type Tab = "profile" | "voicemail" | "forwarding" | "devices";

const macPretty = (m: string) => m.toUpperCase().match(/.{1,2}/g)?.join(":") ?? m;
const randomPin = () => String(Math.floor(100000 + Math.random() * 900000));

export default function UserDrawer({
  user, onClose, onChanged, people, queues, roles, initialTab = "profile",
}: {
  user: string | null;
  onClose: () => void;
  onChanged: () => void;
  people: Choice[];
  queues: Choice[];
  roles: string[];
  /** The tab it opens on (a queue's overflow opens on Forwarding). */
  initialTab?: Tab;
}) {
  const { query } = usePbx();
  const [detail, setDetail] = useState<{ key: string; data: Detail | null; error: string }>({ key: "", data: null, error: "" });
  const [tab, setTab] = useState<Tab>(initialTab);
  const [version, setVersion] = useState(0);
  const key = user ? `${user}|${query}|${version}` : "";

  useEffect(() => {
    if (!user) return;
    let live = true;
    fetch(`/api/pbx/users/${encodeURIComponent(user)}?${query}`, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (live) setDetail({ key, data: r.ok ? (b as Detail) : null, error: r.ok ? "" : b.error ?? "Couldn't load this extension." });
      })
      .catch(() => { if (live) setDetail({ key, data: null, error: "Couldn't load this extension." }); });
    return () => { live = false; };
  }, [user, query, key]);

  // A different extension opens on Profile.
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (user !== shownFor) { setShownFor(user); setTab(initialTab); }

  if (!user) return null;
  const d = detail.key === key ? detail.data : null;
  const reload = () => { setVersion((v) => v + 1); onChanged(); };

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={d ? `${d.user.user} · ${d.user.name || "No name"}` : `Extension ${user}`}
      subtitle={d ? [d.user.role, d.user.email].filter(Boolean).join(" · ") : "Loading…"}
    >
      <div className="space-y-5">
        <span className="segmented w-full">
          {([["profile", "Profile"], ["voicemail", "Voicemail"], ["forwarding", "Forwarding"], ["devices", "Devices"]] as const).map(([k, l]) => (
            <button key={k} type="button" className="segmented-item flex-1" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
        </span>
        {detail.key === key && detail.error && <p className="text-[13px] rounded-lg px-3 py-2 bg-tint-rose text-ink-rose">{detail.error}</p>}
        {!d && !detail.error && <p className="py-10 text-center text-sm text-fg-subtle">Loading…</p>}
        {d && tab === "profile" && <ProfileTab key={`p${key}`} u={d.user} login={d.login ?? null} roles={roles} query={query} onSaved={reload} onDeleted={() => { onChanged(); onClose(); }} />}
        {d && tab === "voicemail" && <VoicemailTab key={`v${key}`} u={d.user} query={query} onSaved={reload} />}
        {d && tab === "forwarding" && d.forwardingError && <p className="text-[13px] rounded-lg px-3 py-2 bg-tint-amber text-ink-amber">{d.forwardingError}</p>}
        {d && tab === "forwarding" && !d.forwardingError && <ForwardingTab key={`f${key}`} u={d.user} rules={d.forwarding} people={people} queues={queues} query={query} onSaved={reload} />}
        {d && tab === "devices" && <DevicesTab d={d} query={query} />}
      </div>
    </Drawer>
  );
}

function SaveBar({ changes, saving, onSave, error }: { changes: string[]; saving: boolean; onSave: () => void; error: string }) {
  return (
    <div className="sticky -bottom-5 -mx-4 sm:-mx-6 -mb-5 px-4 sm:px-6 py-3 border-t border-line bg-surface-2 flex items-center gap-3">
      <div className="flex-1 min-w-0">
        {error ? <p className="text-[13px] text-ink-rose">{error}</p> : <ChangeSummary items={changes} />}
      </div>
      <button type="button" onClick={onSave} disabled={saving || !changes.length} className="btn btn-primary shrink-0">
        {saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Save
      </button>
    </div>
  );
}

function ProfileTab({ u, login, roles, query, onSaved, onDeleted }: { u: PbxUser; login: Login | null; roles: string[]; query: string; onSaved: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    firstName: u.firstName, lastName: u.lastName, email: u.email, role: u.role, department: u.department, timeZone: u.timeZone,
    callerIdNumber: u.callerIdNumber, callerIdName: u.callerIdName, emergencyNumber: u.emergencyNumber,
    ringTimeout: String(u.ringTimeout || 25), directoryVisible: u.directoryVisible,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const labels: Record<string, string> = {
    firstName: "first name", lastName: "last name", email: "email", role: "role", department: "department", timeZone: "time zone",
    callerIdNumber: "caller ID number", callerIdName: "caller ID name", emergencyNumber: "emergency number", ringTimeout: "ring time", directoryVisible: "directory listing",
  };
  const original: Record<string, unknown> = { ...u, ringTimeout: String(u.ringTimeout || 25) };
  const changed = Object.keys(f).filter((k) => String(f[k as keyof typeof f]) !== String(original[k]));

  async function save() {
    setSaving(true); setError("");
    const patch: Record<string, unknown> = {};
    for (const k of changed) patch[k] = k === "ringTimeout" ? Number(f.ringTimeout) : f[k as keyof typeof f];
    try {
      await pbxSend(query, `/api/pbx/users/${u.user}`, "PATCH", { patch });
      toast.success(`Extension ${u.user} updated.`);
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  async function remove() {
    setDeleting(true);
    try {
      await pbxSend(query, `/api/pbx/users/${u.user}`, "DELETE", { confirm: confirmText });
      toast.success(`Extension ${u.user} deleted.`);
      onDeleted();
    } catch (e) { toast.error((e as Error).message); }
    setDeleting(false);
  }

  const tzs = TIME_ZONES.some(([v]) => v === f.timeZone) || !f.timeZone ? TIME_ZONES : [[f.timeZone, f.timeZone] as [string, string], ...TIME_ZONES];

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <h3 className="section-title">Person</h3>
        <div className="grid grid-cols-2 gap-3">
          <Field label="First name"><input className="input" value={f.firstName} onChange={(e) => set("firstName", e.target.value)} /></Field>
          <Field label="Last name"><input className="input" value={f.lastName} onChange={(e) => set("lastName", e.target.value)} /></Field>
        </div>
        <Field label="Email" hint="Voicemails and missed-call alerts go here. Separate several with ;"><input className="input" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Role">
            <select className="input" value={f.role} onChange={(e) => set("role", e.target.value)}>
              {(roles.includes(f.role) ? roles : [f.role, ...roles]).map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </Field>
          <Field label="Department" optional><input className="input" value={f.department} onChange={(e) => set("department", e.target.value)} /></Field>
        </div>
      </section>

      {login && <SignIn login={login} user={u.user} query={query} />}

      <section className="space-y-3 pt-4 border-t border-line">
        <h3 className="section-title">Calling</h3>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Caller ID number"><input className="input tabular-nums" inputMode="tel" value={f.callerIdNumber} onChange={(e) => set("callerIdNumber", e.target.value.replace(/[^\d]/g, ""))} /></Field>
          <Field label="Caller ID name"><input className="input" maxLength={30} value={f.callerIdName} onChange={(e) => set("callerIdName", e.target.value)} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Emergency (911) caller ID" hint="The number 911 sees and calls back."><input className="input tabular-nums" inputMode="tel" value={f.emergencyNumber} onChange={(e) => set("emergencyNumber", e.target.value.replace(/[^\d]/g, ""))} /></Field>
          <Field label="Ring for (seconds)" hint="Before no-answer forwarding or voicemail."><input className="input tabular-nums" inputMode="numeric" value={f.ringTimeout} onChange={(e) => set("ringTimeout", e.target.value.replace(/\D/g, "").slice(0, 3))} /></Field>
        </div>
        <Field label="Time zone">
          <select className="input" value={f.timeZone} onChange={(e) => set("timeZone", e.target.value)}>
            {tzs.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Row title="Listed in the company directory" hint="Callers can find them by name in the auto attendant.">
          <Switch on={f.directoryVisible} onChange={(v) => set("directoryVisible", v)} label="Directory listing" />
        </Row>
      </section>

      <section className="space-y-3 pt-4 border-t border-line">
        <h3 className="section-title text-ink-rose">Delete extension</h3>
        <p className="text-[13px] text-fg-muted">Removes extension {u.user} from the phone system with its voicemail, devices and forwarding. Its desk phone stops working. This can&apos;t be undone.</p>
        <div className="flex gap-2">
          <input className="input max-w-40 tabular-nums" placeholder={`Type ${u.user}`} value={confirmText} onChange={(e) => setConfirmText(e.target.value)} aria-label="Type the extension to confirm" />
          <button type="button" onClick={remove} disabled={confirmText !== u.user || deleting} className="btn btn-danger">
            {deleting ? <RefreshCw className="animate-spin" /> : <Trash2 />} Delete
          </button>
        </div>
      </section>

      <SaveBar changes={changed.map((k) => labels[k])} saving={saving} onSave={save} error={error} />
    </div>
  );
}

function VoicemailTab({ u, query, onSaved }: { u: PbxUser; query: string; onSaved: () => void }) {
  const toast = useToast();
  const [on, setOn] = useState(u.voicemail);
  const [toEmail, setToEmail] = useState(u.voicemailToEmail);
  const [pin, setPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const changes = [on !== u.voicemail && (on ? "voicemail on" : "voicemail off"), toEmail !== u.voicemailToEmail && (toEmail ? "email voicemails" : "stop emailing voicemails"), pin && "new PIN"].filter(Boolean) as string[];

  async function save() {
    setSaving(true); setError("");
    const patch: Record<string, unknown> = {};
    if (on !== u.voicemail) patch.voicemail = on;
    if (toEmail !== u.voicemailToEmail) patch.voicemailToEmail = toEmail;
    try {
      await pbxSend(query, `/api/pbx/users/${u.user}`, "PATCH", { patch, pin: pin || undefined });
      if (pin) setNewPin(pin);
      setPin("");
      toast.success("Voicemail updated.");
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <Row title="Voicemail" hint="Takes the call when nobody answers."><Switch on={on} onChange={setOn} label="Voicemail" /></Row>
        <Row title="Email each voicemail" hint={u.email ? `As an audio attachment, to ${u.email}.` : "Add an email on the Profile tab first."}>
          <Switch on={toEmail} onChange={setToEmail} label="Email voicemails" disabled={!u.email && !toEmail} />
        </Row>
      </section>
      <section className="space-y-3 pt-4 border-t border-line">
        <h3 className="section-title flex items-center gap-2"><KeyRound className="w-4 h-4 text-fg-subtle" /> Voicemail PIN</h3>
        <p className="text-[13px] text-fg-muted">For checking messages from a phone. The current PIN is never shown; set a new one to reset it.</p>
        <div className="flex gap-2">
          <input className="input max-w-44 font-mono" inputMode="numeric" placeholder="New PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 10))} />
          <button type="button" className="btn btn-secondary" onClick={() => setPin(randomPin())}>Make one up</button>
        </div>
        {newPin && <p className="text-[13px] rounded-lg px-3 py-2 bg-tint-green text-fg">New PIN: <span className="font-mono font-semibold">{newPin}</span>. Give it to them; it isn&apos;t shown again.</p>}
      </section>
      <SaveBar changes={changes} saving={saving} onSave={save} error={error} />
    </div>
  );
}

function ForwardingTab({ u, rules, people, queues, query, onSaved }: { u: PbxUser; rules: Forwarding[]; people: Choice[]; queues: Choice[]; query: string; onSaved: () => void }) {
  const toast = useToast();
  const [tf, setTf] = useState(rules[0]?.timeframe ?? "*");
  const rule = rules.find((r) => r.timeframe === tf) ?? rules[0];
  return (
    <div className="space-y-4">
      {rules.length > 1 && (
        <span className="segmented">
          {rules.map((r) => (
            <button key={r.timeframe} type="button" className="segmented-item" aria-pressed={tf === r.timeframe} onClick={() => setTf(r.timeframe)}>
              {r.timeframe === "*" ? "Default" : r.timeframe}
            </button>
          ))}
        </span>
      )}
      {rule && <RuleEditor key={rule.timeframe} u={u} rule={rule} people={people.filter((p) => p.user !== u.user)} allPeople={people} queues={queues} query={query} onSaved={() => { toast.success("Forwarding saved."); onSaved(); }} />}
    </div>
  );
}

function RuleEditor({ u, rule, people, allPeople, queues, query, onSaved }: { u: PbxUser; rule: Forwarding; people: Choice[]; allPeople: Choice[]; queues: Choice[]; query: string; onSaved: () => void }) {
  const [r, setR] = useState(rule);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const t = (x: Target | null) => (x ? `${x.type}:${x.value}` : "");
  const changes = useMemo(() => [
    r.dnd !== rule.dnd && (r.dnd ? "Do Not Disturb on" : "Do Not Disturb off"),
    r.ringOwn !== rule.ringOwn && "their own phones",
    JSON.stringify(r.ringAlso) !== JSON.stringify(rule.ringAlso) && "ring also",
    t(r.always) !== t(rule.always) && "forward everything",
    t(r.busy) !== t(rule.busy) && "when busy",
    t(r.noAnswer) !== t(rule.noAnswer) && "no answer",
    t(r.offline) !== t(rule.offline) && "phones offline",
  ].filter(Boolean) as string[], [r, rule]);
  // Voicemail targets: their own box first.
  const vmChoices = [{ user: u.user, name: `${u.name || "Their"} (own)` }, ...allPeople.filter((p) => p.user !== u.user)];

  async function save() {
    setSaving(true); setError("");
    try {
      await pbxSend(query, `/api/pbx/users/${u.user}/forwarding`, "PUT", r);
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  const picker = (k: "always" | "busy" | "noAnswer" | "offline", label: string) => (
    <TargetPicker label={label} value={r[k]} onChange={(v) => setR({ ...r, [k]: v })} people={r[k]?.type === "voicemail" ? vmChoices : people} queues={queues} />
  );

  return (
    <div className="space-y-5">
      {r.always && <p className="text-[13px] rounded-lg px-3 py-2 bg-tint-amber text-ink-amber">Every call is forwarded, so the phones don&apos;t ring.</p>}
      <section className="space-y-3">
        <Row title="Do not disturb" hint="Calls skip the phones and go to the no-answer forward or voicemail.">
          <Switch on={r.dnd} onChange={(v) => setR({ ...r, dnd: v })} label="Do not disturb" />
        </Row>
        <Row title="Ring their own phones" hint="Desk phone, apps and the portal phone.">
          <Switch on={r.ringOwn} onChange={(v) => setR({ ...r, ringOwn: v })} label="Ring own phones" />
        </Row>
      </section>

      <section className="space-y-2 pt-4 border-t border-line">
        <h3 className="section-title">Ring also</h3>
        <p className="text-[13px] text-fg-muted">Ring someone else, or a cell phone, at the same time (or a few seconds later).</p>
        {r.ringAlso.map((x, i) => (
          <div key={i} className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <TargetPicker label="Ring also" allowOff={false} value={x.target} people={people} queues={queues}
                onChange={(v) => v && setR({ ...r, ringAlso: r.ringAlso.map((y, j) => (j === i ? { ...y, target: v } : y)) })} />
            </div>
            <select className="input w-28" aria-label="Delay" value={x.delay} onChange={(e) => setR({ ...r, ringAlso: r.ringAlso.map((y, j) => (j === i ? { ...y, delay: Number(e.target.value) } : y)) })}>
              {[0, 5, 10, 15, 20, 30].map((s) => <option key={s} value={s}>{s ? `after ${s}s` : "at once"}</option>)}
            </select>
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Remove" onClick={() => setR({ ...r, ringAlso: r.ringAlso.filter((_, j) => j !== i) })}><X /></button>
          </div>
        ))}
        <button type="button" className="btn btn-sm btn-secondary" onClick={() => setR({ ...r, ringAlso: [...r.ringAlso, { target: { type: "number", value: "" }, delay: 0 }] })}>
          <Plus /> Add
        </button>
      </section>

      <section className="space-y-3 pt-4 border-t border-line">
        <h3 className="section-title">Forwarding</h3>
        <Field label="Forward every call">{picker("always", "Forward every call")}</Field>
        <Field label="When they're on a call">{picker("busy", "When busy")}</Field>
        <Field label="When nobody answers" hint={`After ${u.ringTimeout || 25} seconds. Off sends the call to voicemail${u.voicemail ? "" : " (switched off for this extension)"}.`}>{picker("noAnswer", "When nobody answers")}</Field>
        <Field label="When their phones are offline">{picker("offline", "When offline")}</Field>
      </section>

      <SaveBar changes={changes} saving={saving} onSave={save} error={error} />
    </div>
  );
}

function DevicesTab({ d, query }: { d: Detail; query: string }) {
  const icon = (ua: string, device: string) => /snap\s*mobile|iphone|android/i.test(ua) ? Smartphone : /portal|webphone|chrome/i.test(ua) || device.endsWith("pt") || device.endsWith("wp") ? Monitor : Phone;
  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <h3 className="section-title">Devices on {d.user.user}</h3>
        <p className="text-[13px] text-fg-muted">Everything that rings for this extension. Each device signs in on its own.</p>
        <ul className="card divide-y divide-line">
          {d.devices.length === 0 && <li className="px-4 py-6 text-center text-sm text-fg-muted">No devices.</li>}
          {d.devices.map((x) => {
            const Icon = icon(x.userAgent, x.device);
            return (
              <li key={x.device} className="flex items-center gap-3 px-4 py-3">
                <span className="w-8 h-8 rounded-lg flex items-center justify-center bg-surface-2 text-fg-muted shrink-0"><Icon className="w-4 h-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="text-sm font-medium text-fg font-mono">{x.device}</span>
                    {x.registered ? <span className="badge badge-green">Online</span> : <span className="badge badge-neutral">Offline</span>}
                  </span>
                  <span className="block text-xs text-fg-subtle truncate">{x.userAgent || "Not signed in yet"}{x.registered && x.ip ? ` · ${x.ip}` : ""}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="space-y-2">
        <h3 className="section-title">Desk phones</h3>
        <ul className="card divide-y divide-line">
          {d.phones.length === 0 && <li className="px-4 py-6 text-center text-sm text-fg-muted">No desk phone is set up for this extension.</li>}
          {d.phones.map((p) => (
            <li key={p.mac} className="flex items-center gap-3 px-4 py-3">
              <span className="w-8 h-8 rounded-lg flex items-center justify-center bg-tint-green text-ink-green shrink-0"><Phone className="w-4 h-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="text-sm font-medium text-fg">{p.model}</span>
                  {p.registered ? <span className="badge badge-green">Online</span> : <span className="badge badge-neutral">Offline</span>}
                </span>
                <span className="block text-xs text-fg-subtle"><span className="font-mono">{macPretty(p.mac)}</span> · line {p.device}</span>
              </span>
              <a href={`/phone-system/phones?${query}${query ? "&" : ""}replace=${p.mac}`} className="btn btn-sm btn-secondary shrink-0" data-tip="Set a new phone up exactly like this one">
                <Replace /> Replace
              </a>
            </li>
          ))}
        </ul>
      </section>
      {d.user.callerIdNumber && <p className="text-xs text-fg-subtle">Calls out as {formatPhone(d.user.callerIdNumber)}{d.user.callerIdName ? ` (${d.user.callerIdName})` : ""}.</p>}
    </div>
  );
}

/**
 * How they sign in to RingLogix's own apps (SNAPmobile, the web app) until
 * they move to this one. RingLogix won't let anyone set a password through
 * its API, so the way to give someone one is RingLogix's set-up email: a
 * link where they choose it themselves.
 */
function SignIn({ login, user, query }: { login: Login; user: string; query: string }) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState("");

  async function send() {
    setSending(true);
    try {
      const j = (await pbxSend(query, `/api/pbx/users/${user}/setup-email`, "POST", {})) as { email?: string };
      setSentTo(j.email ?? login.email);
      toast.success(`Set-up email sent to ${j.email ?? login.email}.`);
      setAsking(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const status = login.passwordSet === null ? null : login.passwordSet
    ? <span className="badge badge-green inline-flex items-center gap-1"><CheckCircle2 className="w-3 h-3" />Password set</span>
    : <span className="badge badge-amber inline-flex items-center gap-1"><AlertTriangle className="w-3 h-3" />No password yet</span>;

  return (
    <section className="space-y-3 pt-4 border-t border-line">
      <div className="flex items-center justify-between gap-2">
        <h3 className="section-title">Sign-in for SNAPmobile and the web app</h3>
        {status}
      </div>
      <div className="rounded-xl border border-line divide-y divide-line">
        <div className="flex items-center gap-3 px-3 py-2.5">
          <span className="text-[13px] text-fg-muted w-24 shrink-0">Username</span>
          <span className="text-sm font-medium text-fg tabular-nums flex-1 min-w-0 truncate">{login.username}</span>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label="Copy the username" data-tip="Copy"
            onClick={() => navigator.clipboard.writeText(login.username).then(() => toast.success("Username copied."))}><Copy /></button>
        </div>
        <div className="flex items-center gap-3 px-3 py-2.5">
          <span className="text-[13px] text-fg-muted w-24 shrink-0">Password</span>
          <span className="text-[13px] text-fg flex-1">
            {login.passwordSet ? "Chosen by them. Nobody else can see it, here or in the phone system." : "Not set yet. Send the set-up email so they can choose one."}
          </span>
        </div>
        <div className="flex items-center gap-3 px-3 py-2.5">
          <span className="text-[13px] text-fg-muted w-24 shrink-0">Apps</span>
          <span className="text-[13px] text-fg flex-1 flex flex-wrap gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1"><Smartphone className="w-3.5 h-3.5 text-fg-subtle" />SNAPmobile (App Store / Google Play)</span>
            <a className="inline-flex items-center gap-1 text-ink-blue" href={login.webAppUrl} target="_blank" rel="noreferrer"><Monitor className="w-3.5 h-3.5" />Web app <ExternalLink className="w-3 h-3" /></a>
            <a className="inline-flex items-center gap-1 text-ink-blue" href={login.portalUrl} target="_blank" rel="noreferrer">User portal <ExternalLink className="w-3 h-3" /></a>
          </span>
        </div>
      </div>
      {!login.canSignIn && (
        <p className="text-[13px] rounded-lg px-3 py-2 bg-tint-amber text-ink-amber">
          Their role is &quot;No Portal&quot;: the phone system keeps them out of the web portal and web app. If they can&apos;t sign in to SNAPmobile either, give them the &quot;Basic User&quot; role above.
        </p>
      )}
      <div className="flex items-center gap-3 flex-wrap">
        <button type="button" className="btn btn-secondary" onClick={() => setAsking(true)} disabled={!login.email}>
          <Mail />{login.passwordSet ? "Send a new set-up link" : "Send set-up email"}
        </button>
        <span className="text-[12px] text-fg-subtle">
          {sentTo ? `Sent to ${sentTo}. Once they choose a password it shows here within a few minutes.`
            : login.email ? `Goes to ${login.email.split(/[;,]/)[0]}. They pick their own password from the link.` : "Add their email above first."}
        </span>
      </div>
      <ConfirmDialog
        open={asking}
        variant="warning"
        title="Send the set-up email?"
        description={`The phone system emails ${login.email.split(/[;,]/)[0]} a link to set up their account and choose a password, then sign in to SNAPmobile and the web app as ${login.username}.${login.passwordSet ? " They already have a password; using the link replaces it." : ""}`}
        confirmLabel="Send email"
        loading={sending}
        onConfirm={send}
        onCancel={() => setAsking(false)}
      />
    </section>
  );
}
