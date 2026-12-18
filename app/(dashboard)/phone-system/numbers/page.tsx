"use client";

import { useMemo, useState } from "react";
import { Search, RefreshCw, Hash, ChevronRight, CheckCircle2, ArrowRight, Hash as HashIcon } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import Select from "@/components/ui/Select";
import { pbxSend, usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { useExtensions } from "@/components/pbx/names";
import { ChangeSummary, Field, Row, Switch, SectionTitle, ListSkeleton, EmptyState, Summary } from "@/components/pbx/ui";
import { useConfirm } from "@/lib/confirm";
import { useToast } from "@/lib/toast";
import { formatPhone } from "@/lib/utils";

/** The phone system's numbers, and where each one rings. */

interface PhoneNumber {
  number: string;
  label: string;
  enabled: boolean;
  route: { kind: "user" | "voicemail" | "hangup" | "other"; to: string; application: string };
}

export default function PbxNumbersPage() {
  const { data, error, reload } = usePbxData<{ numbers: PhoneNumber[] }>("/api/pbx/numbers");
  const ext = useExtensions();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<PhoneNumber | null>(null);

  const rings = (n: PhoneNumber) =>
    !n.enabled ? "Switched off"
      : n.route.kind === "hangup" ? "Hangs up"
      : n.route.kind === "voicemail" ? `Voicemail ${ext.label(n.route.to).replace(/^\w+ /, "")}`
      : n.route.kind === "other" ? (n.route.application === "to-connection" ? "Fax server / connection" : n.route.application)
      : ext.label(n.route.to);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qd = q.replace(/\D/g, "");
    return (data?.numbers ?? []).filter((n) => !q || (qd && n.number.includes(qd)) || n.label.toLowerCase().includes(q) || n.route.to.includes(q));
  }, [data, search]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <SectionTitle icon={HashIcon} title="Numbers" description="Each phone number and where its calls go." />
        <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      <Summary loading={!data} items={[
        { label: "Numbers", value: data?.numbers.length ?? 0 },
        { label: "Ring someone", value: (data?.numbers ?? []).filter((n) => n.enabled && n.route.kind === "user").length, hint: "a person, queue or menu" },
        { label: "To voicemail", value: (data?.numbers ?? []).filter((n) => n.enabled && n.route.kind === "voicemail").length },
        { label: "Off or nowhere", value: (data?.numbers ?? []).filter((n) => !n.enabled || n.route.kind === "hangup").length, tone: (data?.numbers ?? []).some((n) => !n.enabled || n.route.kind === "hangup") ? "warn" : undefined },
      ]} />

      <section className="card overflow-hidden">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-line">
          <span className="text-[13px] text-fg-muted">{data ? `${data.numbers.length} numbers` : ""}</span>
          <label className="relative block ml-auto w-full sm:w-64">
            <Search className="w-4 h-4 text-fg-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number or label" className="input h-8 pl-8" />
          </label>
        </div>
        {!data && !error && <ListSkeleton />}
        {data && shown.length === 0 && <EmptyState icon={HashIcon}>{search ? "Nothing matches." : "No numbers on this phone system."}</EmptyState>}
        <ul className="divide-y divide-line">
          {shown.map((n) => (
            <li key={n.number}>
              <button type="button" onClick={() => setOpen(n)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 transition-colors">
                <span className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${n.enabled ? "bg-tint-blue text-ink-blue" : "bg-fill text-fg-subtle"}`}><Hash className="w-4 h-4" /></span>
                <span className="min-w-0 w-44 shrink-0">
                  <span className="block text-sm font-semibold text-fg tabular-nums">{formatPhone(n.number)}</span>
                  <span className="block text-xs text-fg-subtle truncate">{n.label || "No label"}</span>
                </span>
                <ArrowRight className="w-4 h-4 text-fg-subtle shrink-0 hidden sm:block" />
                <span className={`min-w-0 flex-1 text-sm truncate ${n.enabled ? "text-fg" : "text-fg-subtle"}`}>{rings(n)}</span>
                {!n.enabled && <span className="badge badge-amber shrink-0">Off</span>}
                <ChevronRight className="w-4 h-4 text-fg-subtle shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {open && <NumberDrawer key={open.number} n={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
    </div>
  );
}

type Target = "person" | "queue" | "attendant" | "system" | "voicemail" | "hangup";

function NumberDrawer({ n, onClose, onSaved }: { n: PhoneNumber; onClose: () => void; onSaved: () => void }) {
  const { query } = usePbx();
  const ext = useExtensions();
  const toast = useToast();
  const confirm = useConfirm();
  const currentKind: Target | "other" =
    n.route.kind === "hangup" ? "hangup" : n.route.kind === "voicemail" ? "voicemail" : n.route.kind === "other" ? "other" : ext.byUser.get(n.route.to)?.kind ?? "system";
  const [label, setLabel] = useState(n.label);
  const [enabled, setEnabled] = useState(n.enabled);
  const [kind, setKind] = useState<Target | "other">(currentKind);
  const [to, setTo] = useState(n.route.to);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const choices = (k: Target | "other") =>
    ext.list.filter((u) => (k === "voicemail" ? u.kind === "person" : u.kind === k)).map((u) => ({ value: u.user, label: `${u.user}${u.name ? ` · ${u.name}` : ""}` }));
  const routeChanged = kind !== "other" && (kind !== currentKind || (kind !== "hangup" && to !== n.route.to));
  const changes = [label !== n.label && "label", enabled !== n.enabled && (enabled ? "switch on" : "switch off"), routeChanged && "where it rings"].filter(Boolean) as string[];

  async function save() {
    if (routeChanged || enabled !== n.enabled) {
      const ok = await confirm({
        title: `Change ${formatPhone(n.number)}?`,
        description: !enabled ? "Calls to this number stop ringing anywhere." : "Calls to this number go to the new place straight away.",
        confirmLabel: "Change it",
        variant: "warning",
      });
      if (!ok) return;
    }
    setSaving(true); setError("");
    const body: Record<string, unknown> = {};
    if (label !== n.label) body.label = label;
    if (enabled !== n.enabled) body.enabled = enabled;
    if (routeChanged) body.route = kind === "hangup" ? { kind: "hangup" } : { kind: kind === "voicemail" ? "voicemail" : "user", to };
    try {
      await pbxSend(query, `/api/pbx/numbers/${n.number}`, "PATCH", body);
      toast.success(`${formatPhone(n.number)} updated.`);
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={formatPhone(n.number)}
      subtitle={n.label || "Phone number"}
      footer={
        <>
          <div className="mr-auto min-w-0">{error ? <p className="text-[13px] text-ink-rose">{error}</p> : <ChangeSummary items={changes} />}</div>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !changes.length || (kind !== "hangup" && kind !== "other" && !to)}>
            {saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Save
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Label" hint="Shown here and in the phone system, e.g. Main line or Billing.">
          <input className="input" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Row title="Number is on" hint="Off: calls to it don't ring anywhere.">
          <Switch on={enabled} onChange={setEnabled} label="Number is on" />
        </Row>
        <section className="space-y-3 pt-4 border-t border-line">
          <h3 className="section-title">Calls go to</h3>
          {currentKind === "other" ? (
            <p className="text-[13px] rounded-lg px-3 py-2 bg-surface-2 text-fg-muted">
              This number goes to {n.route.application === "to-connection" ? "a fax server or outside connection" : `"${n.route.application}"`}. Change that one in the phone system.
            </p>
          ) : (
            <>
              <span className="segmented flex-wrap">
                {([["person", "Person"], ["queue", "Queue"], ["attendant", "Menu"], ["system", "Route"], ["voicemail", "Voicemail"], ["hangup", "Hang up"]] as const).map(([k, l]) => (
                  <button key={k} type="button" className="segmented-item" aria-pressed={kind === k}
                    onClick={() => { setKind(k); if (k !== "hangup") setTo(choices(k).some((c) => c.value === to) ? to : choices(k)[0]?.value ?? ""); }}>
                    {l}
                  </button>
                ))}
              </span>
              {kind !== "hangup" && (
                <Select searchable value={to} onChange={setTo} options={choices(kind)} placeholder="Choose" showUnlistedValue />
              )}
              <p className="text-[13px] text-fg-muted">
                {kind === "hangup" ? "Callers hear nothing and the call ends." : kind === "voicemail" ? "Straight to that person's voicemail, without ringing." : kind === "system" ? "Routes are the phone system's own call-flow steps (time-of-day switches and the like)." : "Rings straight away when someone calls."}
              </p>
            </>
          )}
        </section>
      </div>
    </Drawer>
  );
}
