"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Phone, RefreshCw, CheckCircle2, Clock, Trash2, Wifi, UserPlus, Voicemail, PhoneCall, Check, X, Replace, Archive, LayoutGrid, ArrowLeftRight, Plus } from "lucide-react";
import ButtonEditor from "@/components/pbx/ButtonEditor";
import Header from "@/components/layout/Header";
import StatCard from "@/components/ui/StatCard";
import Select from "@/components/ui/Select";
import Drawer from "@/components/ui/Drawer";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast";
import { useConfirm } from "@/lib/confirm";
import { formatPhone } from "@/lib/utils";

/**
 * Phone setup (Atlantis administrators, for any customer's phone system,
 * picked at the top). One form for a new person: their extension,
 * voicemail, caller ID, and the Yealink to ship them, with buttons for
 * their colleagues. Or a phone for someone who already has an extension,
 * or a new phone set up exactly like one it replaces. Submitting does all
 * of it in RingLogix, or none of it (lib/provisioning.ts); the phone sets
 * itself up the first time it's plugged in.
 */

interface DeskPhone {
  mac: string;
  model: string;
  device: string;
  extension: string;
  lastFetched: string | null;
  registered: boolean;
  lastOnline: string | null;
  createdAt: string | null;
  byPortal: boolean;
  serial: string;
  by: string;
  keys: string[];
  parks: string[];
  lines: string[];
  replaces: string;
  replacedBy: string;
}
interface Extension { user: string; name: string }
interface Loaded {
  account: { id: string; name: string };
  accounts: Array<{ id: string; name: string; isHome: boolean }>;
  phones: DeskPhone[];
  models: string[];
  extensions: Extension[];
  numbers: Array<{ number: string; label: string }>;
  parks: Array<{ spot: string; label: string }>;
  nextExtension: string;
  defaults: { timeZone: string; callerIdNumber: string; callerIdName: string };
}
interface Result { extension: string; created: boolean; steps: string[]; pin?: string; name?: string }

const TIME_ZONES: Array<[string, string]> = [
  ["US/Pacific", "Pacific"], ["US/Mountain", "Mountain"], ["US/Arizona", "Arizona"],
  ["US/Central", "Central"], ["US/Eastern", "Eastern"], ["US/Alaska", "Alaska"], ["US/Hawaii", "Hawaii"],
];

// The form as last typed, kept in this browser only (it may hold a PIN, so
// it's cleared once the setup goes through).
const DRAFT_KEY = "phone-setup-draft";
interface Draft {
  mode?: string; firstName?: string; lastName?: string; email?: string; extension?: string; role?: string;
  department?: string; callerIdNumber?: string; callerIdName?: string; timeZone?: string; voicemail?: boolean;
  pin?: string; vmEmail?: boolean; withPhone?: boolean; existing?: string; mac?: string; serial?: string;
  model?: string; keys?: string[]; noParks?: string[]; accountId?: string; oldMac?: string;
}
function readDraft(): Draft {
  let draft: Draft = {};
  try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "{}") as Draft; } catch { /* none */ }
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get("mac")) draft.mac = q.get("mac") ?? "";
    if (q.get("serial")) draft.serial = q.get("serial") ?? "";
    // ?replace=<mac>: from a person's Devices tab, straight to replacing it.
    if (q.get("replace")) { draft.mode = "replace"; draft.oldMac = macDigits(q.get("replace") ?? ""); draft.mac = ""; draft.serial = ""; draft.model = ""; }
  } catch { /* not in a browser */ }
  return draft;
}

/** An extension name that says nobody's at that desk ("Open Desk 3", "Spare"). */
const SPARE_NAME = /\b(open|spare|vacant|unassigned|available|unused|extra|empty|temp)\b/i;

const macPretty = (m: string) => m.toUpperCase().match(/.{1,2}/g)?.join(":") ?? m;
const macDigits = (s: string) => s.toLowerCase().replace(/[^0-9a-f]/g, "");
const randomPin = () => String(Math.floor(1000 + Math.random() * 9000));

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`shrink-0 w-[46px] h-7 rounded-full flex items-center p-0.5 transition-colors duration-200 ${on ? "bg-switch-on" : "bg-fill-strong"}`}
    >
      <span className={`w-6 h-6 rounded-full bg-[#fff] shadow-[0_2px_6px_rgb(0_0_0/0.2)] transition-transform duration-200 ${on ? "translate-x-[18px]" : ""}`} />
    </button>
  );
}

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-fg">{title}</span>
        {hint && <span className="block text-[13px] text-fg-muted">{hint}</span>}
      </span>
      {children}
    </div>
  );
}

function Section({ icon: Icon, title, children }: { icon: React.ElementType; title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 py-5 first:pt-0 last:pb-0">
      <legend className="flex items-center gap-2 mb-3">
        <Icon className="w-4 h-4 text-fg-subtle" />
        <span className="section-title">{title}</span>
      </legend>
      {children}
    </fieldset>
  );
}

export default function PhonesManager({ accountId: fixedAccount, embedded = false }: { accountId?: string; embedded?: boolean } = {}) {
  const { authUser } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  // The form, started from the saved draft (and ?mac= / ?serial=), so a
  // reload or an update to the app doesn't throw away what was typed.
  const [d] = useState(readDraft);
  const [ownAccount, setAccountId] = useState(d.accountId ?? "");
  // Inside the Phone system area the customer is picked there, once.
  const accountId = fixedAccount ?? ownAccount;
  const [mode, setMode] = useState<"new" | "existing" | "replace">(d.mode === "existing" || d.mode === "replace" ? d.mode : "new");
  const [oldMac, setOldMac] = useState(d.oldMac ?? "");
  const [firstName, setFirstName] = useState(d.firstName ?? "");
  const [lastName, setLastName] = useState(d.lastName ?? "");
  const [email, setEmail] = useState(d.email ?? "");
  const [extension, setExtension] = useState(d.extension ?? "");
  const [role, setRole] = useState<"Basic User" | "Office Manager">(d.role === "Office Manager" ? "Office Manager" : "Basic User");
  const [department, setDepartment] = useState(d.department ?? "");
  const [callerIdNumber, setCallerIdNumber] = useState(d.callerIdNumber ?? "");
  const [callerIdName, setCallerIdName] = useState(d.callerIdName ?? "");
  const [timeZone, setTimeZone] = useState(d.timeZone ?? "");
  const [voicemail, setVoicemail] = useState(d.voicemail ?? true);
  const [pin, setPin] = useState(d.pin ?? "");
  const [vmEmail, setVmEmail] = useState(d.vmEmail ?? true);
  const [withPhone, setWithPhone] = useState(d.withPhone ?? true);
  const [existing, setExisting] = useState(d.existing ?? "");
  const [mac, setMac] = useState(d.mac ?? "");
  const [serial, setSerial] = useState(d.serial ?? "");
  const [model, setModel] = useState(d.model ?? "");
  const [keys, setKeys] = useState<string[]>(d.keys ?? []);
  // Park keys: all of them unless unticked, as on our existing phones.
  const [noParks, setNoParks] = useState<string[]>(d.noParks ?? []);

  useEffect(() => {
    const draft: Draft = { accountId, oldMac, mode, firstName, lastName, email, extension, role, department, callerIdNumber, callerIdName, timeZone, voicemail, pin, vmEmail, withPhone, existing, mac, serial, model, keys, noParks };
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* private window: no draft */ }
  }, [accountId, oldMac, mode, firstName, lastName, email, extension, role, department, callerIdNumber, callerIdName, timeZone, voicemail, pin, vmEmail, withPhone, existing, mac, serial, model, keys, noParks]);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [buttonsFor, setButtonsFor] = useState<DeskPhone | null>(null);
  // Inside the Phone system area the form opens in a side panel.
  // Replace: the new phone is already set up elsewhere here (move it), and retire the old one straight away.
  const [takeOver, setTakeOver] = useState(false);
  const [retireOld, setRetireOld] = useState(false);
  const [formOpen, setFormOpen] = useState(() => {
    try { return embedded && new URLSearchParams(window.location.search).has("replace"); } catch { return false; }
  });
  const formRef = useRef<HTMLFormElement>(null);
  const macRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/provisioning${accountId ? `?account=${encodeURIComponent(accountId)}` : ""}`, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) { setError(b.error ?? "Couldn't load the phone system."); return; }
        setError("");
        setData(b as Loaded);
      })
      .catch(() => { if (live) setError("Couldn't load the phone system."); });
    return () => { live = false; };
  }, [version, accountId]);

  // While a phone set up here hasn't fetched its config, look again every
  // 15 seconds: that's the moment it proves it found RingLogix.
  const phones = data && (!accountId || data.account.id === accountId) ? data.phones : null;
  const waiting = (phones ?? []).some((p) => p.byPortal && !p.lastFetched);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setVersion((v) => v + 1), 15_000);
    return () => clearInterval(t);
  }, [waiting]);

  const names = useMemo(() => new Map((data && (!accountId || data.account.id === accountId) ? data.extensions : []).map((e) => [e.user, e.name])), [data, accountId]);
  if (authUser && !authUser.isStaffAdmin) return null;

  // Defaults shown until changed: the next free extension, the company's caller ID.
  // A switch of phone system shows the old system's data until the new one loads.
  const current = data && (!accountId || data.account.id === accountId) ? data : null;
  const oldPhone = mode === "replace" ? current?.phones.find((p) => p.mac === oldMac) ?? null : null;
  const ext = mode === "new" ? (extension || current?.nextExtension || "") : mode === "existing" ? existing : oldPhone?.extension ?? "";
  const cidNumber = callerIdNumber || data?.defaults.callerIdNumber || "";
  const cidName = callerIdName || data?.defaults.callerIdName || "";
  const tz = timeZone || data?.defaults.timeZone || "US/Pacific";
  const digitsNow = macDigits(mac);
  // The "new" phone is one already set up on this system, on another extension.
  const inUse = mode === "replace" && digitsNow.length === 12 && digitsNow !== oldMac ? current?.phones.find((p) => p.mac === digitsNow) ?? null : null;
  const chosenModel = model
    // A phone moved over is the model it already is, not the old phone's.
    || (inUse ? inUse.model.replace(/^Yealink\s+/, "") : "")
    || (mode === "replace" && oldPhone ? oldPhone.model.replace(/^Yealink\s+/, "") : "")
    || (data?.models.includes("SIP-T54W") ? "SIP-T54W" : data?.models[0] ?? "");
  const digits = macDigits(mac);
  const phoneOn = mode !== "new" || withPhone;
  const taken = mode === "new" && Boolean(ext) && names.has(ext);

  const missing: string[] = [];
  if (mode === "new") {
    if (!firstName.trim() || !lastName.trim()) missing.push("name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) missing.push("email");
    if (!/^\d{3,4}$/.test(ext) || taken) missing.push("extension");
    if (voicemail && pin && !/^\d{4,10}$/.test(pin)) missing.push("voicemail PIN");
  } else if (mode === "existing" && !ext) missing.push("extension");
  else if (mode === "replace" && !oldPhone) missing.push("the phone being replaced");
  if (phoneOn && digits.length !== 12) missing.push("MAC address");
  if (mode === "replace" && oldPhone && digits === oldPhone.mac) missing.push("the new phone's MAC (that's the old one's)");
  if (inUse && !takeOver) missing.push(`a tick to move the phone off ${inUse.extension}`);
  if (mode !== "replace" && digits.length === 12 && current?.phones.some((p) => p.mac === digits)) missing.push("a MAC that isn't set up already");

  const total = phones?.length ?? 0;
  const online = phones?.filter((p) => p.registered).length ?? 0;
  const pending = phones?.filter((p) => !p.lastFetched).length ?? 0;
  const keyChoices = (data?.extensions ?? []).filter((e) => e.user !== ext);
  const parkSpots = data?.parks ?? [];
  const parkCount = parkSpots.filter((p) => !noParks.includes(p.spot)).length;

  // Phones already here that could become the new one: likely-unused first
  // (a placeholder extension name), then offline ones, then the rest.
  const spareRank = (p: DeskPhone) => SPARE_NAME.test(names.get(p.extension) ?? "") ? 0 : !p.registered ? 1 : 2;
  const spares = mode === "replace"
    ? (current?.phones ?? []).filter((p) => p.mac !== oldMac && !p.replacedBy).sort((a, b) => spareRank(a) - spareRank(b) || a.extension.localeCompare(b.extension, undefined, { numeric: true }))
    : [];

  /** What a replacement is about to do, one step a line, for the confirmation. */
  function replacePlan(): string {
    if (!oldPhone) return "";
    const who = `${oldPhone.extension}${names.get(oldPhone.extension) ? ` · ${names.get(oldPhone.extension)}` : ""}`;
    const setup = [
      `${oldPhone.lines.length === 1 ? "line" : "lines"} ${oldPhone.lines.join(", ")}`,
      oldPhone.parks.length ? `park ${oldPhone.parks.join(", ")}` : "",
      oldPhone.keys.length ? `${oldPhone.keys.length} colleague button${oldPhone.keys.length === 1 ? "" : "s"}` : "",
    ].filter(Boolean).join(", ");
    return [
      inUse ? `• ${macPretty(digits)} comes off extension ${inUse.extension}${names.get(inUse.extension) ? ` · ${names.get(inUse.extension)}` : ""}. That extension stays as it is, just without this phone.` : null,
      `• ${macPretty(digits)} (Yealink ${chosenModel}) is set up exactly like ${who}'s phone: ${setup}, and all its other settings.`,
      retireOld
        ? `• The old phone ${macPretty(oldPhone.mac)} is retired: the phone system stops configuring it.`
        : `• The old phone ${macPretty(oldPhone.mac)} keeps working until you retire it.`,
      inUse ? "• Then restart the phone so it picks up its new setup." : "• Then factory-reset the new phone and plug it in.",
      "",
      "Every step is in the Change log and can be undone.",
    ].filter((x) => x !== null).join("\n");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "replace" && oldPhone && !(await confirm({
      title: `Replace ${oldPhone.extension}'s phone?`,
      description: replacePlan(),
      confirmLabel: "Replace phone",
      variant: "warning",
    }))) return;
    setSaving(true);
    setFormError("");
    // A blank PIN gets a random one, shown once on the confirmation.
    const usePin = pin || randomPin();
    const body = mode === "replace" ? {
      accountId: current?.account.id,
      replace: { oldMac, mac: digits, model: chosenModel, serial, takeOver: Boolean(inUse && takeOver), retireOld },
    } : {
      accountId: current?.account.id,
      extension: ext,
      person: mode === "new" ? {
        firstName, lastName, email, role, department, timeZone: tz,
        callerIdNumber: cidNumber, callerIdName: cidName,
        voicemail, voicemailPin: voicemail ? usePin : "", voicemailToEmail: vmEmail,
      } : undefined,
      phone: phoneOn ? { mac: digits, model: chosenModel, serial, keys, parks: parkSpots.map((p) => p.spot).filter((s) => !noParks.includes(s)) } : undefined,
    };
    const r = await fetch("/api/provisioning", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const b = await r.json().catch(() => ({}));
    setSaving(false);
    if (!r.ok) { setFormError(`${b.error ?? "Couldn't set it up."} Nothing was changed.`); return; }
    setResult({ ...(b as Result), pin: mode === "new" && voicemail ? usePin : undefined, name: mode === "new" ? `${firstName} ${lastName}`.trim() : names.get(ext) });
    toast.success(mode === "new" ? `Extension ${ext} is set up.` : mode === "replace" ? `New phone set up like the old one on ${ext}.` : `Phone set up on ${ext}.`);
    setFirstName(""); setLastName(""); setEmail(""); setExtension(""); setDepartment("");
    setPin(""); setMac(""); setSerial(""); setKeys([]); setNoParks([]); setExisting(""); setOldMac(""); setModel(""); setTakeOver(false); setRetireOld(false);
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* fine */ }
    // A ?mac= link has done its job; don't refill the next form from it.
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
    setVersion((v) => v + 1);
  }

  const acct = current ? `account=${encodeURIComponent(current.account.id)}` : "";

  async function remove(p: DeskPhone, retire = false) {
    const yes = await confirm(retire ? {
      title: `Retire the old phone ${macPretty(p.mac)}?`,
      description: `The phone system stops configuring it. Its ${p.lines.length === 1 ? "line" : "lines"} (${p.lines.join(", ")}) stay, since the new phone ${macPretty(p.replacedBy)} uses them. Do this once the new phone is online.`,
      confirmLabel: "Retire",
      variant: "warning",
    } : {
      title: `Remove ${macPretty(p.mac)}?`,
      description: p.replaces
        ? `The phone system stops configuring this phone. Its lines are the old phone's too, so they stay.`
        : `The phone system stops configuring this phone, and its line on extension ${p.extension} (device ${p.device}) is deleted. The extension itself, and everything else on it, stays.`,
      confirmLabel: "Remove",
      variant: "danger",
    });
    if (!yes) return;
    setRemoving(p.mac);
    const r = await fetch(`/api/provisioning/${p.mac}?${acct}${retire ? "&retire=1" : ""}`, { method: "DELETE" });
    setRemoving(null);
    if (!r.ok) { toast.error((await r.json().catch(() => ({}))).error ?? "Couldn't remove it."); return; }
    toast.success(retire ? "Old phone retired." : "Removed.");
    setVersion((v) => v + 1);
  }

  // From a phone in the list: replace it, or give its extension another phone.
  function startFrom(p: DeskPhone, to: "replace" | "existing" | "use") {
    setMode(to === "use" ? "replace" : to);
    setResult(null);
    setFormError("");
    setModel("");
    if (to === "replace") { setOldMac(p.mac); if (macDigits(mac) === p.mac) { setMac(""); setTakeOver(false); } }
    // A spare phone first: whose phone it replaces is picked next, on purpose.
    else if (to === "use") { setMac(macPretty(p.mac)); setTakeOver(true); setOldMac(""); setRetireOld(false); }
    else setExisting(p.extension);
    if (embedded) setFormOpen(true);
    else formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => macRef.current?.focus(), 300);
  }

  const toggleKey = (u: string) => setKeys((k) => (k.includes(u) ? k.filter((x) => x !== u) : [...k, u]));

  const formEl = (
    <form ref={formRef} onSubmit={submit} className={embedded ? "-mx-4 sm:-mx-6 -my-5" : "card overflow-hidden"}>
      <div className="px-5 py-3.5 border-b border-line flex items-center gap-3 flex-wrap">
        {!embedded && <h2 className="section-title">Set up</h2>}
        <span className={`segmented ${embedded ? "" : "ml-auto"}`}>
          <button type="button" className="segmented-item" aria-pressed={mode === "new"} onClick={() => setMode("new")}>New person</button>
          <button type="button" className="segmented-item" aria-pressed={mode === "existing"} onClick={() => setMode("existing")}>Add a phone</button>
          <button type="button" className="segmented-item" aria-pressed={mode === "replace"} onClick={() => setMode("replace")}>Replace a phone</button>
        </span>
      </div>

      <div className="p-5">
        {result && (
          <div className="mb-4 rounded-[12px] bg-tint-green px-4 py-3 space-y-1.5">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-ink-green mt-0.5 shrink-0" />
              <p className="text-sm font-medium text-fg flex-1">Done: extension {result.extension}{result.name ? ` · ${result.name}` : ""}</p>
              <button type="button" onClick={() => setResult(null)} className="text-fg-subtle hover:text-fg" aria-label="Dismiss"><X className="w-4 h-4" /></button>
            </div>
            <ul className="pl-6 space-y-0.5">
              {result.steps.map((s) => <li key={s} className="flex gap-1.5 text-[13px] text-fg-muted"><Check className="w-3.5 h-3.5 mt-0.5 text-ink-green shrink-0" />{s}</li>)}
            </ul>
            {result.pin && <p className="pl-6 text-[13px] text-fg">Voicemail PIN: <span className="font-mono font-semibold">{result.pin}</span> (give it to them; it isn&apos;t shown again)</p>}
          </div>
        )}
        {formError && <p className="mb-4 text-[13px] rounded-lg px-3 py-2 bg-tint-rose text-ink-rose">{formError}</p>}
        <div className="divide-y divide-line">

        {mode === "new" ? (
          <>
            <Section icon={UserPlus} title="Person">
              <div className="grid grid-cols-2 gap-3">
                <label className="block"><span className="field-label">First name</span><input className="input" value={firstName} onChange={(e) => setFirstName(e.target.value)} /></label>
                <label className="block"><span className="field-label">Last name</span><input className="input" value={lastName} onChange={(e) => setLastName(e.target.value)} /></label>
              </div>
              <label className="block"><span className="field-label">Email</span><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" /></label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="field-label">Extension</span>
                  <input className="input tabular-nums" inputMode="numeric" value={ext} onChange={(e) => setExtension(e.target.value.replace(/\D/g, "").slice(0, 4))} />
                  {taken && <span className="field-hint text-ink-rose">{ext} is {names.get(ext)}&apos;s.</span>}
                </label>
                <label className="block">
                  <span className="field-label">Role</span>
                  <select className="input" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                    <option value="Basic User">Basic user</option>
                    <option value="Office Manager">Office manager</option>
                  </select>
                </label>
              </div>
              <label className="block"><span className="field-label">Department <span className="font-normal text-fg-subtle">(optional)</span></span><input className="input" value={department} onChange={(e) => setDepartment(e.target.value)} /></label>
            </Section>

            <Section icon={PhoneCall} title="Calling">
              <label className="block">
                <span className="field-label">Caller ID number</span>
                <select className="input" value={cidNumber} onChange={(e) => setCallerIdNumber(e.target.value)}>
                  {(data?.numbers ?? []).map((n) => <option key={n.number} value={n.number}>{formatPhone(n.number)}{n.label ? ` · ${n.label}` : ""}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block"><span className="field-label">Caller ID name</span><input className="input" value={cidName} onChange={(e) => setCallerIdName(e.target.value)} maxLength={30} /></label>
                <label className="block">
                  <span className="field-label">Time zone</span>
                  <select className="input" value={tz} onChange={(e) => setTimeZone(e.target.value)}>
                    {TIME_ZONES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
              </div>
            </Section>

            <Section icon={Voicemail} title="Voicemail">
              <Row title="Voicemail" hint="Takes the call when nobody answers."><Switch on={voicemail} onChange={setVoicemail} label="Voicemail" /></Row>
              {voicemail && (
                <>
                  <label className="block">
                    <span className="field-label">PIN</span>
                    <input className="input font-mono max-w-40" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="Random" />
                    <span className="field-hint">For checking messages from the phone, 4 to 10 digits. Leave blank and one is picked.</span>
                  </label>
                  <Row title="Email voicemails to them" hint="Each message arrives as an audio attachment."><Switch on={vmEmail} onChange={setVmEmail} label="Email voicemails" /></Row>
                </>
              )}
            </Section>
          </>
        ) : mode === "replace" ? (
          <Section icon={Replace} title="Phone being replaced">
            <label className="block">
              <span className="field-label">Old phone</span>
              <Select
                searchable
                value={oldMac}
                onChange={(v) => { setOldMac(v); setModel(""); }}
                placeholder={inUse ? `Which phone does ${inUse.extension}'s phone replace?` : "Choose the phone, or press Replace on it in the list"}
                options={(current?.phones ?? []).filter((p) => !p.replacedBy && p.mac !== inUse?.mac).map((p) => ({
                  value: p.mac,
                  label: `${p.extension}${names.get(p.extension) ? ` · ${names.get(p.extension)}` : ""} · ${p.model} · ${macPretty(p.mac)}`,
                }))}
              />
            </label>
            {oldPhone && !digits && (
              <button
                type="button"
                className="text-[13px] text-brand hover:underline text-left"
                onClick={() => { setMac(macPretty(oldPhone.mac)); setTakeOver(true); setOldMac(""); setModel(""); }}
              >
                Meant {oldPhone.extension}&apos;s phone to be the new one? Use it as the new phone instead
              </button>
            )}
            {oldPhone && (
              <div className="rounded-[12px] bg-surface-2 px-3.5 py-3 text-[13px] text-fg-muted space-y-1">
                <p className="font-medium text-fg">The new phone gets exactly this:</p>
                <p>{oldPhone.lines.length === 1 ? "Line" : "Lines"} {oldPhone.lines.join(", ")}</p>
                {(oldPhone.parks.length > 0 || oldPhone.keys.length > 0) && (
                  <p>
                    {oldPhone.parks.length > 0 && `Park ${oldPhone.parks.join(", ")}`}
                    {oldPhone.parks.length > 0 && oldPhone.keys.length > 0 && " · "}
                    {oldPhone.keys.length > 0 && `Buttons for ${oldPhone.keys.join(", ")}`}
                  </p>
                )}
                <p>Its settings and button layout, as they are in the phone system. The extension itself doesn&apos;t change, and the old phone keeps working until you retire it.</p>
              </div>
            )}
            {oldPhone && (
              <Row title="Retire the old phone straight away" hint="The phone system stops configuring it as soon as the new one is set up. Leave off to retire it later, once the new phone is online.">
                <Switch on={retireOld} onChange={setRetireOld} label="Retire the old phone" />
              </Row>
            )}
          </Section>
        ) : (
          <Section icon={UserPlus} title="Extension">
            <label className="block">
              <span className="field-label">Who is the phone for?</span>
              <select className="input" value={existing} onChange={(e) => setExisting(e.target.value)}>
                <option value="" disabled>Choose an extension</option>
                {(data?.extensions ?? []).map((x) => <option key={x.user} value={x.user}>{x.user} · {x.name}</option>)}
              </select>
              <span className="field-hint">It rings along with their other phones. Nothing they already have changes.</span>
            </label>
          </Section>
        )}

        <Section icon={Phone} title={mode === "replace" ? "New phone" : "Desk phone"}>
          {mode === "new" && <Row title="Ship a desk phone" hint="Leave off for someone who only uses the app."><Switch on={withPhone} onChange={setWithPhone} label="Desk phone" /></Row>}
          {phoneOn && (
            <>
              {mode === "replace" && spares.length > 0 && (
                <label className="block">
                  <span className="field-label">Use a phone that&apos;s already here <span className="font-normal text-fg-subtle">(optional)</span></span>
                  <Select
                    searchable
                    value={inUse?.mac ?? ""}
                    onChange={(v) => { const p = spares.find((x) => x.mac === v); if (p) { setMac(macPretty(p.mac)); setModel(""); setTakeOver(true); } }}
                    placeholder={`${spares.filter((p) => spareRank(p) === 0).length || "No"} look${spares.filter((p) => spareRank(p) === 0).length === 1 ? "s" : ""} unused · or type a new phone's MAC below`}
                    options={spares.map((p) => ({
                      value: p.mac,
                      label: `${spareRank(p) === 0 ? "Looks unused" : p.registered ? "In use" : "Offline"} · ${p.extension}${names.get(p.extension) ? ` · ${names.get(p.extension)}` : ""} · ${p.model.replace(/^Yealink\s+/, "")} · ${macPretty(p.mac)}`,
                    }))}
                  />
                  <span className="field-hint">A spare phone on an open desk, say. It comes off its extension and takes over this one&apos;s setup.</span>
                </label>
              )}
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="field-label">MAC address</span>
                  <input ref={macRef} className="input font-mono uppercase" value={mac} onChange={(e) => setMac(e.target.value)} placeholder="80:5E:C0:12:34:56" autoComplete="off" spellCheck={false} />
                  {mac && digits.length !== 12 && <span className="field-hint text-ink-rose">{digits.length}/12 characters (0-9, A-F)</span>}
                </label>
                <label className="block">
                  <span className="field-label">Serial <span className="font-normal text-fg-subtle">(optional)</span></span>
                  <input className="input font-mono" value={serial} onChange={(e) => setSerial(e.target.value)} autoComplete="off" spellCheck={false} />
                </label>
              </div>
              {inUse && (
                <div className="rounded-[12px] bg-tint-amber px-3.5 py-3 text-[13px] text-ink-amber space-y-2">
                  <p>
                    This phone is set up on extension <b>{inUse.extension}{names.get(inUse.extension) ? ` · ${names.get(inUse.extension)}` : ""}</b> now.
                    Moving it takes it off {inUse.extension} and gives it {oldPhone ? `${oldPhone.extension}'s` : "the old phone's"} setup instead.
                    Extension {inUse.extension} itself stays as it is, just without this phone.
                  </p>
                  <label className="flex items-center gap-2 font-medium cursor-pointer">
                    <input type="checkbox" checked={takeOver} onChange={(e) => setTakeOver(e.target.checked)} />
                    Move it here
                  </label>
                </div>
              )}
              <label className="block">
                <span className="field-label">Model</span>
                <select className="input" value={chosenModel} onChange={(e) => setModel(e.target.value)} disabled={!data?.models.length}>
                  {(data?.models ?? []).map((m) => <option key={m} value={m}>Yealink {m}</option>)}
                </select>
              </label>
              {mode !== "replace" && parkSpots.length > 0 && (
                <div>
                  <span className="field-label">Park buttons</span>
                  <p className="field-hint mb-2">Press one during a call to park it; anyone can press it to pick the call up.</p>
                  <div className="flex flex-wrap gap-1.5">
                    {parkSpots.map((p) => {
                      const on = !noParks.includes(p.spot);
                      return (
                        <button
                          type="button"
                          key={p.spot}
                          onClick={() => setNoParks((n) => (on ? [...n, p.spot] : n.filter((x) => x !== p.spot)))}
                          aria-pressed={on}
                          className={`badge cursor-pointer transition-colors ${on ? "bg-brand text-[#fff]" : "badge-neutral hover:bg-fill-strong"}`}
                        >
                          {on && <Check className="w-3 h-3" />}{p.label} · {p.spot}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {mode !== "replace" && <div>
                <span className="field-label">Buttons for colleagues</span>
                <p className="field-hint mb-2">Each one lights up when that person is on a call; pressing it calls them.</p>
                <div className="flex flex-wrap gap-1.5">
                  {keyChoices.map((x) => {
                    const on = keys.includes(x.user);
                    return (
                      <button
                        type="button"
                        key={x.user}
                        onClick={() => toggleKey(x.user)}
                        aria-pressed={on}
                        className={`badge cursor-pointer transition-colors ${on ? "bg-brand text-[#fff]" : "badge-neutral hover:bg-fill-strong"}`}
                      >
                        {on && <Check className="w-3 h-3" />}{x.user} · {x.name.split(" ")[0]}
                      </button>
                    );
                  })}
                </div>
                <p className="field-hint mt-2">
                  Key 1 is their line{parkCount > 0 ? `, keys 2 to ${parkCount + 1} park` : ""}
                  {keys.length > 0 ? `, then ${keys.length === 1 ? "one colleague" : `${keys.length} colleagues`} in the order picked` : ""}.
                </p>
              </div>}
            </>
          )}
        </Section>
        </div>
      </div>

      <div className="px-5 py-3.5 border-t border-line bg-surface-2/60 flex items-center gap-3">
        <p className="text-[13px] text-fg-muted flex-1 min-w-0">
          {missing.length ? `Still needed: ${missing.join(", ")}.` : "Everything is done in the phone system at once, or nothing is."}
        </p>
        <button type="submit" disabled={saving || missing.length > 0 || !current} className="btn btn-primary shrink-0">
          {saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} {mode === "new" ? "Create extension" : mode === "replace" ? "Replace phone" : "Set up phone"}
        </button>
      </div>
    </form>
  );

  const listEl = (
    <section className="card overflow-hidden">
      <div className="px-4 py-3.5 border-b border-line flex items-center gap-2">
        <h2 className="section-title">Desk phones</h2>
        {waiting && <span className="badge badge-amber ml-auto"><RefreshCw className="w-3 h-3 animate-spin" /> Watching for the phone</span>}
      </div>
      {phones && phones.length === 0 && <p className="px-4 py-10 text-center text-sm text-fg-muted">No desk phones set up yet.</p>}
      {!phones && !error && <p className="px-4 py-10 text-center text-sm text-fg-subtle">Loading…</p>}
      <ul className="divide-y divide-line">
        {(phones ?? []).map((p) => (
          <li key={p.mac} className="px-4 py-3.5 hover:bg-surface-2/60 transition-colors">
            <div className="flex items-start gap-3">
              <span className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${p.registered ? "bg-tint-green text-ink-green" : p.lastFetched || p.lastOnline ? "bg-surface-2 text-fg-subtle" : "bg-tint-amber text-ink-amber"}`}>
                <Phone className="w-4 h-4" />
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-fg tabular-nums">{p.extension}</span>
                  <span className="text-sm text-fg truncate">{names.get(p.extension) || "No name"}</span>
                  {p.registered ? <span className="badge badge-green">Online</span>
                    : p.lastFetched || p.lastOnline ? <span className="badge badge-neutral">Offline</span>
                    : <span className="badge badge-amber">Waiting for the phone</span>}
                  {p.replacedBy && <span className="badge badge-amber">Replaced by {macPretty(p.replacedBy)}</span>}
                  {p.replaces && <span className="badge badge-blue">Replaces {macPretty(p.replaces)}</span>}
                </div>
                <div className="text-[13px] text-fg-muted flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                  <span>{p.model}</span>
                  <span className="text-fg-subtle">·</span>
                  <span className="font-mono text-[12.5px]">{macPretty(p.mac)}</span>
                  {p.serial && <><span className="text-fg-subtle">·</span><span>S/N {p.serial}</span></>}
                  <span className="text-fg-subtle">·</span>
                  <span className="text-fg-subtle">{p.byPortal ? "Set up in the portal" : "Set up in the phone system"}</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  <span className="badge badge-neutral" data-tip={p.lines.length > 1 ? `Lines ${p.lines.join(", ")}` : undefined}>
                    {p.lines.length > 1 ? `${p.lines.length} lines` : `Line ${p.device || p.extension}`}
                  </span>
                  {p.parks.length > 0 && (
                    <span className="badge badge-neutral" data-tip={`Park ${p.parks.join(", ")}`}>
                      {p.parks.length} park {p.parks.length === 1 ? "key" : "keys"}
                    </span>
                  )}
                  {p.keys.length > 0 && (
                    <span className="badge badge-neutral" data-tip={p.keys.map((k) => `${k}${names.get(k) ? ` ${names.get(k)}` : ""}`).join(", ")}>
                      {p.keys.length} colleague {p.keys.length === 1 ? "key" : "keys"}
                    </span>
                  )}
                  <span className="text-xs text-fg-subtle ml-1">
                    {p.registered ? "" : p.lastOnline ? `Last online ${ago(p.lastOnline)}` : ""}
                    {!p.registered && p.lastOnline && p.lastFetched ? " · " : ""}
                    {p.lastFetched ? `Setup fetched ${ago(p.lastFetched)}` : !p.lastOnline && !p.registered ? "Not connected yet: factory-reset it and plug it in" : ""}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {!p.replacedBy ? (
                  <>
                    <button onClick={() => setButtonsFor(p)} className="btn btn-sm btn-secondary" data-tip="Change this phone's buttons">
                      <LayoutGrid /> <span className="hidden md:inline">Buttons</span>
                    </button>
                    <button onClick={() => startFrom(p, "replace")} className="btn btn-sm btn-secondary" data-tip="Set a new phone up exactly like this one">
                      <Replace /> <span className="hidden md:inline">Replace</span>
                    </button>
                    {SPARE_NAME.test(names.get(p.extension) ?? "") && (
                      <button onClick={() => startFrom(p, "use")} className="btn btn-sm btn-secondary" data-tip="Give this spare phone to another extension, set up exactly like that extension's phone">
                        <ArrowLeftRight /> <span className="hidden md:inline">Use elsewhere</span>
                      </button>
                    )}
                    <button onClick={() => startFrom(p, "existing")} className="btn btn-sm btn-ghost btn-icon" aria-label="Add another phone" data-tip={`Another phone on extension ${p.extension}`}>
                      <Plus />
                    </button>
                    {p.byPortal && (
                      <button onClick={() => remove(p)} disabled={removing === p.mac} className="btn btn-sm btn-danger-ghost btn-icon" aria-label="Remove" data-tip="Stop configuring this phone">
                        {removing === p.mac ? <RefreshCw className="animate-spin" /> : <Trash2 />}
                      </button>
                    )}
                  </>
                ) : (
                  <button onClick={() => remove(p, true)} disabled={removing === p.mac} className="btn btn-sm btn-secondary" data-tip="Stop configuring the old phone; its lines stay with the new one">
                    {removing === p.mac ? <RefreshCw className="animate-spin" /> : <Archive />} Retire
                  </button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <div>
      {embedded ? (
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-[17px] font-semibold text-fg">Phones</h2>
            <p className="text-[13px] text-fg-muted">Every desk phone on this system. Set one up and it configures itself when it&apos;s plugged in.</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={() => setVersion((v) => v + 1)} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh">
              <RefreshCw />
            </button>
            <button onClick={() => { setMode("replace"); setOldMac(""); setModel(""); setResult(null); setFormError(""); setFormOpen(true); }} className="btn btn-secondary" data-tip="A new phone set up exactly like an old one">
              <Replace /> Replace a phone
            </button>
            <button onClick={() => { setMode("new"); setResult(null); setFormError(""); setFormOpen(true); }} className="btn btn-primary">
              <UserPlus /> Set up a phone
            </button>
          </div>
        </div>
      ) : (
        <Header
          title="Phone setup"
          subtitle="Set up a new person and the Yealink you'll ship them, or replace a phone, in one go. The phone system holds the configuration, and the phone sets itself up the first time it's plugged in."
          actions={
            <>
            <div className="flex items-center gap-2">
              <span className="text-[13px] text-fg-muted whitespace-nowrap">Phone system</span>
              <Select
                className="w-72"
                searchable
                value={current?.account.id ?? accountId}
                onChange={(v) => { setAccountId(v); setOldMac(""); setExisting(""); setKeys([]); setResult(null); setFormError(""); }}
                options={(data?.accounts ?? []).map((a) => ({ value: a.id, label: a.name }))}
                placeholder="Choose a customer"
                disabled={!data}
              />
            </div>
            <button onClick={() => setVersion((v) => v + 1)} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh">
              <RefreshCw />
            </button>
            </>
          }
        />
      )}

      {error && <p className="mb-5 text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-5">
        <StatCard label="Desk phones" value={total} icon={Phone} tone="bg-tint-green text-ink-green" loading={!phones} />
        <StatCard label="Online now" value={online} icon={Wifi} tone="bg-tint-blue text-ink-blue" loading={!phones} />
        <StatCard label="Waiting to be plugged in" value={pending} icon={Clock} tone="bg-tint-amber text-ink-amber" loading={!phones} />
      </div>

      {embedded ? (
        <>
          {listEl}
          <Drawer open={formOpen} onClose={() => setFormOpen(false)} width="lg" title="Set up a phone" subtitle="A new person and their phone, another phone, or a replacement">
            {formEl}
          </Drawer>
        </>
      ) : (
        <div className="grid gap-5 items-start xl:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]">
          {formEl}
          {listEl}
        </div>
      )}
      {buttonsFor && current && (
        <ButtonEditor
          phone={buttonsFor}
          query={acct}
          people={current.extensions}
          parks={current.parks}
          onClose={() => setButtonsFor(null)}
          onSaved={() => { setButtonsFor(null); setVersion((v) => v + 1); }}
        />
      )}
    </div>
  );
}
