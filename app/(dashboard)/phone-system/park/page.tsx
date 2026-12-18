"use client";

import { useState } from "react";
import { RefreshCw, ParkingSquare, Plus, Trash2, Megaphone, PhoneCall, CheckCircle2, ParkingSquare as ParkingSquareIcon } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import { pbxSend, usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { Field, SectionTitle, ListSkeleton, EmptyState, Summary } from "@/components/pbx/ui";
import { useConfirm } from "@/lib/confirm";
import { useToast } from "@/lib/toast";
import { formatPhone } from "@/lib/utils";

/**
 * Park spots (and who's parked in them now) and the paging extensions.
 * Park spots are queues with the Call Park dispatch type, 710-719, the
 * numbers RingLogix's "Directed-Parktrieve" rule answers.
 */

interface Spot { spot: string; label: string; parked: { name: string; number: string; since: number | null } | null }

const since = (t: number | null) => {
  if (!t) return "";
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 1 ? "just now" : `${m} min`;
};

export default function PbxParkPage() {
  const { query } = usePbx();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, error, reload } = usePbxData<{ spots: Spot[]; paging: Array<{ user: string; name: string }> }>("/api/pbx/park");
  const [adding, setAdding] = useState(false);
  const used = new Set((data?.spots ?? []).map((s) => s.spot));

  async function remove(s: Spot) {
    const ok = await confirm({ title: `Delete ${s.label} (${s.spot})?`, description: "The spot goes, and any park button on a phone for it stops working.", confirmLabel: "Delete", variant: "danger" });
    if (!ok) return;
    try {
      await pbxSend(query, `/api/pbx/queues/${s.spot}`, "DELETE", { confirm: s.spot });
      toast.success(`${s.label} deleted.`);
      reload();
    } catch (e) { toast.error((e as Error).message); }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <SectionTitle icon={ParkingSquareIcon} title="Park & paging" description="Park a call on a spot to pick it up from any phone; page over the speakers." />
        <div className="flex items-center gap-2">
          <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
          <button onClick={() => setAdding(true)} className="btn btn-primary" disabled={!data || used.size >= 10}><Plus /> Add park spot</button>
        </div>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      <Summary loading={!data} items={[
        { label: "Park spots", value: data?.spots.length ?? 0, hint: "of 10 possible (710 to 719)" },
        { label: "Calls parked now", value: (data?.spots ?? []).filter((s) => s.parked).length, tone: (data?.spots ?? []).some((s) => s.parked) ? "good" : undefined },
        { label: "Paging groups", value: data?.paging.length ?? 0 },
      ]} />

      <section className="card overflow-hidden">
        <div className="px-4 py-3.5 border-b border-line"><h3 className="section-title">Park spots</h3></div>
        {!data && !error && <ListSkeleton />}
        {data && data.spots.length === 0 && <EmptyState icon={ParkingSquareIcon}>No park spots on this phone system.</EmptyState>}
        <ul className="divide-y divide-line">
          {(data?.spots ?? []).map((s) => (
            <li key={s.spot} className="flex items-center gap-3 px-4 py-3">
              <span className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${s.parked ? "bg-tint-amber text-ink-amber" : "bg-surface-2 text-fg-muted"}`}><ParkingSquare className="w-4 h-4" /></span>
              <span className="w-12 shrink-0 text-sm font-semibold text-fg tabular-nums">{s.spot}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-fg">{s.label}</span>
                <span className="block text-xs text-fg-subtle">
                  {s.parked ? <><PhoneCall className="inline w-3 h-3 -mt-0.5" /> {s.parked.name || formatPhone(s.parked.number) || "A caller"} parked {since(s.parked.since)} · dial {s.spot} to pick up</> : "Empty · transfer a call here to park it"}
                </span>
              </span>
              <button type="button" className="btn btn-ghost btn-icon" aria-label={`Delete ${s.label}`} onClick={() => remove(s)}><Trash2 /></button>
            </li>
          ))}
        </ul>
      </section>

      <section className="card overflow-hidden">
        <div className="px-4 py-3.5 border-b border-line"><h3 className="section-title">Paging</h3></div>
        {data && data.paging.length === 0 && <p className="px-4 py-6 text-sm text-fg-muted">No paging extensions found.</p>}
        <ul className="divide-y divide-line">
          {(data?.paging ?? []).map((p) => (
            <li key={p.user} className="flex items-center gap-3 px-4 py-3">
              <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-tint-violet text-ink-violet shrink-0"><Megaphone className="w-4 h-4" /></span>
              <span className="w-12 shrink-0 text-sm font-semibold text-fg tabular-nums">{p.user}</span>
              <span className="text-sm text-fg">{p.name} · dial {p.user} to page</span>
            </li>
          ))}
        </ul>
        <p className="px-4 py-2.5 border-t border-line text-xs text-fg-subtle">Paging groups can&apos;t be changed from the portal yet.</p>
      </section>

      {adding && <AddSpot used={used} onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
    </div>
  );
}

function AddSpot({ used, onClose, onDone }: { used: Set<string>; onClose: () => void; onDone: () => void }) {
  const { query } = usePbx();
  const toast = useToast();
  const free = Array.from({ length: 10 }, (_, i) => String(710 + i)).filter((s) => !used.has(s));
  const [spot, setSpot] = useState(free[0] ?? "");
  const [name, setName] = useState(`Park ${Number(free[0] ?? 710) - 709}`);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function add() {
    setSaving(true); setError("");
    try {
      await pbxSend(query, "/api/pbx/queues", "POST", { queue: spot, name, park: true });
      toast.success(`${name} (${spot}) added. Add it to phones as a park button from Phones.`);
      onDone();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  return (
    <Drawer open onClose={onClose} title="Add a park spot" subtitle="710 to 719"
      footer={<>
        {error && <p className="mr-auto text-[13px] text-ink-rose">{error}</p>}
        <button type="button" className="btn btn-primary" onClick={add} disabled={saving || !spot || !name.trim()}>{saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Add</button>
      </>}>
      <div className="space-y-4">
        <Field label="Spot">
          <select className="input" value={spot} onChange={(e) => { setSpot(e.target.value); setName(`Park ${Number(e.target.value) - 709}`); }}>
            {free.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Name"><input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></Field>
        <p className="text-[13px] text-fg-muted">Only 710 to 719 work: those are the numbers the phone system&apos;s park rule answers.</p>
      </div>
    </Drawer>
  );
}
