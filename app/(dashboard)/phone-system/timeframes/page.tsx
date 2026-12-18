"use client";

import { useState } from "react";
import { RefreshCw, CalendarClock, Plus, Trash2, CheckCircle2, X, PartyPopper, Infinity as Always, CalendarClock as CalendarClockIcon } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import { pbxSend, usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { ChangeSummary, Field, SectionTitle, ListSkeleton, Summary } from "@/components/pbx/ui";
import { useConfirm } from "@/lib/confirm";
import { useToast } from "@/lib/toast";

/** Business hours, holidays and set dates: what forwarding and menus switch on. */

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
type Day = (typeof DAYS)[number];
interface Range { from: string; to: string }
type Week = Record<Day, Range[]>;
interface DateRange { fromDate: string; fromTime: string; toDate: string; toTime: string }
interface Timeframe {
  id: string;
  name: string;
  type: string;
  weekly: Week | null;
  dates: DateRange[] | null;
  holidays: Array<{ name: string; date: string }> | null;
  usedBy: string[];
}

const cap = (d: string) => d[0].toUpperCase() + d.slice(1);
const t12 = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
};
const hours = (r: Range[]) => (r.length ? r.map((x) => `${t12(x.from)}–${t12(x.to)}`).join(", ") : "Closed");
const nice = (d: string) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
const emptyWeek = (): Week => ({ monday: [{ from: "09:00", to: "17:00" }], tuesday: [{ from: "09:00", to: "17:00" }], wednesday: [{ from: "09:00", to: "17:00" }], thursday: [{ from: "09:00", to: "17:00" }], friday: [{ from: "09:00", to: "17:00" }], saturday: [], sunday: [] });

export default function PbxTimeframesPage() {
  // The API still answers under its old name, "schedules".
  const { data: raw, error, reload } = usePbxData<{ schedules: Timeframe[] }>("/api/pbx/schedules");
  const data = raw ? { timeframes: raw.schedules ?? [] } : null;
  const [open, setOpen] = useState<Timeframe | "new" | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <SectionTitle icon={CalendarClockIcon} title="Timeframes" description="Business hours, holidays and set dates. Forwarding and phone menus switch on these." />
        <div className="flex items-center gap-2">
          <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
          <button onClick={() => setOpen("new")} className="btn btn-primary"><Plus /> New timeframe</button>
        </div>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      <Summary loading={!data} items={[
        { label: "Timeframes", value: data?.timeframes.length ?? 0 },
        { label: "Weekly hours", value: (data?.timeframes ?? []).filter((t) => t.weekly).length },
        { label: "Holidays & dates", value: (data?.timeframes ?? []).filter((t) => t.holidays || t.dates).length },
        { label: "Not used", value: (data?.timeframes ?? []).filter((t) => !t.usedBy.length).length, hint: "nothing switches on them" },
      ]} />
      {!data && !error && <div className="card overflow-hidden"><ListSkeleton /></div>}

      <div className="grid gap-4 xl:grid-cols-2 items-start">
        {(data?.timeframes ?? []).map((s) => {
          const Icon = s.type === "holiday" ? PartyPopper : s.type === "always" ? Always : CalendarClock;
          return (
            <section key={s.id} className="card overflow-hidden">
              <div className="flex items-center gap-3 px-4 py-3.5 border-b border-line">
                <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-tint-amber text-ink-amber shrink-0"><Icon className="w-4 h-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-fg">{s.name}</span>
                  <span className="block text-xs text-fg-subtle">
                    {s.type === "days-of-week" ? "Weekly hours" : s.type === "specific-dates" ? "Set dates" : s.type === "holiday" ? "Holidays" : s.type === "always" ? "Always on" : s.type}
                    {s.usedBy.length ? ` · used by ${s.usedBy.length === 1 ? s.usedBy[0] : `${s.usedBy.length} menus`}` : ""}
                  </span>
                </span>
                {(s.type === "days-of-week" || s.type === "specific-dates") && <button onClick={() => setOpen(s)} className="btn btn-sm btn-secondary">Edit</button>}
              </div>
              {s.weekly && (
                <dl className="divide-y divide-line-soft">
                  {DAYS.map((d) => (
                    <div key={d} className="flex items-center px-4 py-2 text-[13px]">
                      <dt className="w-28 text-fg-muted">{cap(d)}</dt>
                      <dd className={s.weekly![d].length ? "text-fg tabular-nums" : "text-fg-subtle"}>{hours(s.weekly![d])}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {s.dates && (
                <ul className="divide-y divide-line-soft">
                  {s.dates.map((r, i) => <li key={i} className="px-4 py-2 text-[13px] text-fg tabular-nums">{nice(r.fromDate)} {r.fromTime} → {nice(r.toDate)} {r.toTime}</li>)}
                </ul>
              )}
              {s.holidays && (
                <>
                  <ul className="divide-y divide-line-soft max-h-72 overflow-y-auto">
                    {s.holidays.map((h, i) => (
                      <li key={i} className="flex items-center px-4 py-2 text-[13px]"><span className="flex-1 text-fg">{h.name}</span><span className="text-fg-muted tabular-nums">{nice(h.date)}</span></li>
                    ))}
                  </ul>
                  <p className="px-4 py-2.5 border-t border-line text-xs text-fg-subtle">Holiday lists are changed in the phone system for now.</p>
                </>
              )}
              {s.type === "always" && <p className="px-4 py-3 text-[13px] text-fg-muted">On every hour of every day: the fallback when nothing else applies.</p>}
            </section>
          );
        })}
      </div>

      {open && <TimeframeDrawer key={open === "new" ? "new" : open.id} s={open === "new" ? null : open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
    </div>
  );
}

function TimeframeDrawer({ s, onClose, onSaved }: { s: Timeframe | null; onClose: () => void; onSaved: () => void }) {
  const { query } = usePbx();
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState(s?.name ?? "");
  const [type, setType] = useState<"days-of-week" | "specific-dates">(s?.type === "specific-dates" ? "specific-dates" : "days-of-week");
  const [week, setWeek] = useState<Week>(s?.weekly ?? emptyWeek());
  const [dates, setDates] = useState<DateRange[]>(s?.dates ?? [{ fromDate: "", fromTime: "00:00", toDate: "", toTime: "23:59" }]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const changes = s
    ? [type === "days-of-week" && JSON.stringify(week) !== JSON.stringify(s.weekly) && "hours", type === "specific-dates" && JSON.stringify(dates) !== JSON.stringify(s.dates) && "dates"].filter(Boolean) as string[]
    : name.trim() ? [`new ${type === "days-of-week" ? "weekly" : "dated"} timeframe`] : [];

  const setDay = (d: Day, r: Range[]) => setWeek((w) => ({ ...w, [d]: r }));

  async function save() {
    setSaving(true); setError("");
    try {
      if (s) await pbxSend(query, `/api/pbx/schedules/${s.id}`, "PUT", type === "days-of-week" ? { weekly: week } : { dates });
      else await pbxSend(query, "/api/pbx/schedules", "POST", { name, type, ...(type === "days-of-week" ? { weekly: week } : { dates }) });
      toast.success(s ? `${s.name} saved.` : `${name} created.`);
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  async function remove() {
    if (!s) return;
    const ok = await confirm({
      title: `Delete ${s.name}?`,
      description: `Any forwarding rule or menu that switches on ${s.name} stops working${s.usedBy.length ? `, including ${s.usedBy.join(", ")}` : ""}. This can't be undone.`,
      confirmLabel: "Delete",
      variant: "danger",
    });
    if (!ok) return;
    try {
      await pbxSend(query, `/api/pbx/schedules/${s.id}`, "DELETE");
      toast.success(`${s.name} deleted.`);
      onSaved();
    } catch (e) { toast.error((e as Error).message); }
  }

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={s ? s.name : "New timeframe"}
      subtitle={s ? (s.type === "days-of-week" ? "Weekly hours" : "Set dates") : "Hours or dates calls can switch on"}
      footer={
        <>
          {s && <button type="button" className="btn btn-danger-ghost mr-auto" onClick={remove}><Trash2 /> Delete</button>}
          <div className="min-w-0 hidden sm:block">{error ? <p className="text-[13px] text-ink-rose">{error}</p> : <ChangeSummary items={changes} />}</div>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !changes.length}>
            {saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} {s ? "Save" : "Create"}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {error && <p className="sm:hidden text-[13px] text-ink-rose">{error}</p>}
        {!s && (
          <>
            <Field label="Name" hint="It can't be renamed later (the phone system doesn't allow it)."><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Business Hours" maxLength={60} /></Field>
            <span className="segmented">
              <button type="button" className="segmented-item" aria-pressed={type === "days-of-week"} onClick={() => setType("days-of-week")}>Weekly hours</button>
              <button type="button" className="segmented-item" aria-pressed={type === "specific-dates"} onClick={() => setType("specific-dates")}>Set dates</button>
            </span>
          </>
        )}

        {type === "days-of-week" ? (
          <div className="card divide-y divide-line">
            {DAYS.map((d) => {
              const r = week[d];
              const open = r.length > 0;
              return (
                <div key={d} className="px-4 py-3 space-y-2">
                  <div className="flex items-center gap-3">
                    <span className="w-24 text-sm font-medium text-fg">{cap(d)}</span>
                    <label className="flex items-center gap-2 text-[13px] text-fg-muted">
                      <input type="checkbox" checked={open} onChange={(e) => setDay(d, e.target.checked ? [{ from: "09:00", to: "17:00" }] : [])} className="accent-[var(--brand)]" />
                      Open
                    </label>
                    {open && r.length < 2 && (
                      <button type="button" className="ml-auto btn btn-sm btn-ghost" onClick={() => setDay(d, [{ from: r[0].from, to: r[0].from < "12:00" ? "12:00" : r[0].to }, { from: r[0].from < "12:00" ? "13:00" : r[0].to, to: r[0].from < "12:00" && r[0].to > "13:00" ? r[0].to : "23:59" }])}><Plus /> Split</button>
                    )}
                  </div>
                  {r.map((x, i) => (
                    <div key={i} className="flex items-center gap-2 pl-0 sm:pl-24">
                      <input type="time" className="input w-32 tabular-nums" value={x.from} onChange={(e) => setDay(d, r.map((y, j) => (j === i ? { ...y, from: e.target.value } : y)))} aria-label={`${cap(d)} opens`} />
                      <span className="text-fg-subtle text-[13px]">to</span>
                      <input type="time" className="input w-32 tabular-nums" value={x.to} onChange={(e) => setDay(d, r.map((y, j) => (j === i ? { ...y, to: e.target.value } : y)))} aria-label={`${cap(d)} closes`} />
                      {r.length > 1 && <button type="button" className="btn btn-ghost btn-icon" aria-label="Remove" onClick={() => setDay(d, r.filter((_, j) => j !== i))}><X /></button>}
                    </div>
                  ))}
                </div>
              );
            })}
            <div className="px-4 py-2.5 flex gap-2">
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => setWeek((w) => ({ ...w, tuesday: w.monday, wednesday: w.monday, thursday: w.monday, friday: w.monday }))}>Copy Monday to weekdays</button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {dates.map((r, i) => (
              <div key={i} className="card px-4 py-3 grid grid-cols-[1fr_auto] gap-2 items-center">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="From"><input type="date" className="input" value={r.fromDate} onChange={(e) => setDates(dates.map((y, j) => (j === i ? { ...y, fromDate: e.target.value, toDate: y.toDate || e.target.value } : y)))} /></Field>
                  <Field label="At"><input type="time" className="input" value={r.fromTime} onChange={(e) => setDates(dates.map((y, j) => (j === i ? { ...y, fromTime: e.target.value } : y)))} /></Field>
                  <Field label="Until"><input type="date" className="input" value={r.toDate} onChange={(e) => setDates(dates.map((y, j) => (j === i ? { ...y, toDate: e.target.value } : y)))} /></Field>
                  <Field label="At"><input type="time" className="input" value={r.toTime} onChange={(e) => setDates(dates.map((y, j) => (j === i ? { ...y, toTime: e.target.value } : y)))} /></Field>
                </div>
                {dates.length > 1 && <button type="button" className="btn btn-ghost btn-icon self-start" aria-label="Remove" onClick={() => setDates(dates.filter((_, j) => j !== i))}><X /></button>}
              </div>
            ))}
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => setDates([...dates, { fromDate: "", fromTime: "00:00", toDate: "", toTime: "23:59" }])}><Plus /> Add dates</button>
          </div>
        )}
      </div>
    </Drawer>
  );
}
