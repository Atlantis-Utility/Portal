"use client";

import { useMemo, useState } from "react";
import { RefreshCw, ListOrdered, ChevronRight, Plus, CheckCircle2, Trash2, X, Users, PhoneIncoming, ArrowUp, ArrowDown, ListOrdered as ListOrderedIcon } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import Select from "@/components/ui/Select";
import { pbxSend, usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { useExtensions } from "@/components/pbx/names";
import { ChangeSummary, Field, Row, Switch, SectionTitle, ListSkeleton, EmptyState, Summary } from "@/components/pbx/ui";
import UserDrawer from "@/components/pbx/UserDrawer";
import { useToast } from "@/lib/toast";

/** Call queues and ring groups: how they ring, who's in them, and where calls go when nobody answers. */

interface Queue {
  queue: string; name: string; strategy: string; ringSeconds: number; maxWaitMinutes: number; maxCallers: number;
  requireAgents: boolean; autoLogoutMissed: boolean; callbackHours: number; recording: string; waiting: number;
  agentsTotal: number; agentsIn: number; isPark: boolean;
}
interface Agent { id: string; name: string; user: string; device: string; entry: string; loggedIn: boolean; status: string; order: number; wrapUp: number; maxCalls: number; registered: boolean }

const STRATEGY_HELP: Record<string, string> = {
  "Ring All": "Every agent's phone rings at once.",
  "Round-robin": "The agent who's been free the longest gets the call.",
  "Tiered Round-robin": "Round-robin, starting with the agents set first.",
  "Linear Cascade": "Rings agents in order, adding the next one each round while the earlier ones keep ringing.",
  "Linear Hunt": "Rings one agent at a time, in order.",
};

export default function PbxQueuesPage() {
  const { data, error, reload } = usePbxData<{ queues: Queue[]; strategies: string[] }>("/api/pbx/queues");
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const queues = (data?.queues ?? []).filter((q) => !q.isPark);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <SectionTitle icon={ListOrderedIcon} title="Queues & ring groups" description={"How each group rings, who's in it, and where calls go when nobody answers."} />
        <div className="flex items-center gap-2">
          <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
          <button onClick={() => setCreating(true)} className="btn btn-primary"><Plus /> New queue</button>
        </div>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      <Summary loading={!data} items={[
        { label: "Queues & ring groups", value: queues.length },
        { label: "Agents logged in", value: `${queues.reduce((n, q) => n + q.agentsIn, 0)}/${queues.reduce((n, q) => n + q.agentsTotal, 0)}` },
        { label: "Nobody logged in", value: queues.filter((q) => q.agentsIn === 0).length, tone: queues.some((q) => q.agentsIn === 0) ? "warn" : undefined },
        { label: "Calls waiting", value: queues.reduce((n, q) => n + q.waiting, 0), tone: queues.some((q) => q.waiting > 0) ? "alert" : undefined },
      ]} />

      <section className="card overflow-hidden">
        {!data && !error && <ListSkeleton />}
        {data && queues.length === 0 && <EmptyState icon={ListOrderedIcon}>No queues or ring groups yet.</EmptyState>}
        <ul className="divide-y divide-line">
          {queues.map((q) => (
            <li key={q.queue}>
              <button type="button" onClick={() => setOpen(q.queue)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 transition-colors">
                <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-tint-teal text-ink-teal shrink-0"><ListOrdered className="w-4 h-4" /></span>
                <span className="w-12 shrink-0 text-sm font-semibold text-fg tabular-nums">{q.queue}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-fg truncate">{q.name || "No name"}</span>
                  <span className="block text-xs text-fg-subtle truncate">{q.strategy}{q.ringSeconds ? ` · ${q.ringSeconds}s per ring` : ""}</span>
                </span>
                <span className="hidden sm:flex items-center gap-1.5 shrink-0">
                  <span className={`badge ${q.agentsIn ? "badge-green" : "badge-amber"}`}><Users className="w-3 h-3" /> {q.agentsIn}/{q.agentsTotal} in</span>
                  {q.waiting > 0 && <span className="badge badge-rose"><PhoneIncoming className="w-3 h-3" /> {q.waiting} waiting</span>}
                </span>
                <ChevronRight className="w-4 h-4 text-fg-subtle shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {open && <QueueDrawer key={open} queue={open} strategies={data?.strategies ?? []} onClose={() => setOpen(null)} onChanged={reload} />}
      {creating && <NewQueueDrawer strategies={data?.strategies ?? []} onClose={() => setCreating(false)} onCreated={(q) => { setCreating(false); reload(); setOpen(q); }} />}
    </div>
  );
}

function NewQueueDrawer({ strategies, onClose, onCreated }: { strategies: string[]; onClose: () => void; onCreated: (q: string) => void }) {
  const { query } = usePbx();
  const ext = useExtensions();
  const toast = useToast();
  const [num, setNum] = useState("");
  const [name, setName] = useState("");
  const [strategy, setStrategy] = useState("Ring All");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const taken = Boolean(num) && ext.byUser.has(num);

  async function create() {
    setSaving(true); setError("");
    try {
      await pbxSend(query, "/api/pbx/queues", "POST", { queue: num, name, strategy });
      toast.success(`Queue ${num} created. Add its agents next.`);
      onCreated(num);
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  return (
    <Drawer open onClose={onClose} title="New queue" subtitle="A ring group or call queue on its own extension"
      footer={<>
        {error && <p className="mr-auto text-[13px] text-ink-rose">{error}</p>}
        <button type="button" className="btn btn-primary" onClick={create} disabled={saving || !/^\d{3,4}$/.test(num) || taken || !name.trim()}>
          {saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Create
        </button>
      </>}>
      <div className="space-y-4">
        <div className="grid grid-cols-[8rem_1fr] gap-3">
          <Field label="Extension">
            <input className="input tabular-nums" inputMode="numeric" value={num} onChange={(e) => setNum(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="520" />
          </Field>
          <Field label="Name"><input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Sales" /></Field>
        </div>
        {taken && <p className="text-[13px] text-ink-rose">{num} is already {ext.label(num)}.</p>}
        <Field label="How it rings">
          <select className="input" value={strategy} onChange={(e) => setStrategy(e.target.value)}>
            {strategies.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <p className="text-[13px] text-fg-muted">{STRATEGY_HELP[strategy]}</p>
      </div>
    </Drawer>
  );
}

function QueueDrawer({ queue, strategies, onClose, onChanged }: { queue: string; strategies: string[]; onClose: () => void; onChanged: () => void }) {
  const { data, error, reload } = usePbxData<{ queue: Queue; agents: Agent[] }>(`/api/pbx/queues/${queue}`);
  const ext = useExtensions();
  const [tab, setTab] = useState<"agents" | "settings">("agents");
  const [overflow, setOverflow] = useState(false);
  const refresh = () => { reload(); onChanged(); };
  const people = useMemo(() => ext.list.filter((u) => u.kind === "person").map((u) => ({ user: u.user, name: u.name })), [ext.list]);
  const queues = useMemo(() => ext.list.filter((u) => u.kind === "queue").map((u) => ({ user: u.user, name: u.name })), [ext.list]);
  const q = data?.queue;

  return (
    <>
      <Drawer open={!overflow} onClose={onClose} width="lg" title={q ? `${q.queue} · ${q.name}` : `Queue ${queue}`} subtitle={q ? `${q.strategy} · ${q.agentsIn} of ${q.agentsTotal} agents in${q.waiting ? ` · ${q.waiting} waiting` : ""}` : "Loading…"}>
        {error && <p className="text-[13px] rounded-lg px-3 py-2 bg-tint-rose text-ink-rose">{error}</p>}
        {!data && !error && <p className="py-10 text-center text-sm text-fg-subtle">Loading…</p>}
        {data && q && (
          <div className="space-y-5">
            <span className="segmented w-full">
              <button type="button" className="segmented-item flex-1" aria-pressed={tab === "agents"} onClick={() => setTab("agents")}>Agents</button>
              <button type="button" className="segmented-item flex-1" aria-pressed={tab === "settings"} onClick={() => setTab("settings")}>Settings</button>
              <button type="button" className="segmented-item flex-1" aria-pressed={false} onClick={() => setOverflow(true)}>When nobody answers</button>
            </span>
            {tab === "agents" ? <Agents key={JSON.stringify(data.agents)} q={q} agents={data.agents} people={people} onChanged={refresh} /> : <Settings key={JSON.stringify(q)} q={q} strategies={strategies} onChanged={refresh} onDeleted={() => { onChanged(); onClose(); }} />}
          </div>
        )}
      </Drawer>
      {overflow && <UserDrawer user={queue} onClose={() => setOverflow(false)} onChanged={refresh} people={people} queues={queues} roles={[]} initialTab="forwarding" />}
    </>
  );
}

function Agents({ q, agents, people, onChanged }: { q: Queue; agents: Agent[]; people: Array<{ user: string; name: string }>; onChanged: () => void }) {
  const { query } = usePbx();
  const toast = useToast();
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const ordered = q.strategy.startsWith("Linear") || q.strategy === "Tiered Round-robin";
  const inQueue = new Set(agents.filter((a) => !a.device).map((a) => a.user));

  async function send(method: "POST" | "PATCH" | "DELETE", body: Record<string, unknown>, done: string) {
    setBusy(String(body.id ?? body.user ?? "add"));
    try {
      await pbxSend(query, `/api/pbx/queues/${q.queue}/agents`, method, body);
      toast.success(done);
      // Stays locked until the fresh list arrives (this list remounts on
      // it), so a second click can't act on what was there before.
      onChanged();
    } catch (e) { toast.error((e as Error).message); setBusy(null); }
  }

  // Moving one agent swaps its place with the neighbour's.
  async function move(i: number, dir: -1 | 1) {
    const a = agents[i], b = agents[i + dir];
    if (!a || !b) return;
    const ao = a.order === b.order ? i + dir : b.order, bo = a.order === b.order ? i : a.order;
    setBusy(a.id);
    try {
      await pbxSend(query, `/api/pbx/queues/${q.queue}/agents`, "PATCH", { id: a.id, order: ao });
      await pbxSend(query, `/api/pbx/queues/${q.queue}/agents`, "PATCH", { id: b.id, order: bo });
      onChanged();
    } catch (e) { toast.error((e as Error).message); setBusy(null); }
  }

  return (
    <div className="space-y-4">
      <ul className="card divide-y divide-line">
        {agents.length === 0 && <li className="px-4 py-6 text-center text-sm text-fg-muted">Nobody is in this queue yet.</li>}
        {agents.map((a, i) => (
          <li key={a.id} className="flex items-center gap-3 px-4 py-3">
            {ordered && (
              <span className="flex flex-col shrink-0">
                <button type="button" className="btn btn-ghost btn-sm btn-icon h-5" aria-label="Move up" disabled={i === 0 || busy !== null} onClick={() => move(i, -1)}><ArrowUp /></button>
                <button type="button" className="btn btn-ghost btn-sm btn-icon h-5" aria-label="Move down" disabled={i === agents.length - 1 || busy !== null} onClick={() => move(i, 1)}><ArrowDown /></button>
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-fg truncate">{a.name || a.user} <span className="font-normal text-fg-subtle tabular-nums">· {a.device || a.user}</span></span>
              <span className="block text-xs text-fg-subtle">
                {a.device ? "One device only" : "All their phones"} · {a.registered ? "phone online" : "no phone online"}{a.wrapUp ? ` · ${a.wrapUp}s wrap-up` : ""}
              </span>
            </span>
            <span className="text-xs text-fg-muted w-16 text-right">{a.loggedIn ? "Logged in" : "Logged out"}</span>
            <Switch on={a.loggedIn} disabled={busy !== null} label={`${a.name} logged in`} onChange={(v) => send("PATCH", { id: a.id, loggedIn: v }, `${a.name || a.user} logged ${v ? "in" : "out"}.`)} />
            <button type="button" className="btn btn-ghost btn-icon" aria-label="Remove" disabled={busy !== null} onClick={() => send("DELETE", { id: a.id }, `${a.name || a.user} removed.`)}><X /></button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <div className="flex-1 min-w-0">
          <Select searchable value={adding} onChange={setAdding} placeholder="Add someone"
            options={people.filter((p) => !inQueue.has(p.user)).map((p) => ({ value: p.user, label: `${p.user} · ${p.name}` }))} />
        </div>
        <button type="button" className="btn btn-primary" disabled={!adding || busy !== null} onClick={() => { send("POST", { user: adding }, "Added."); setAdding(""); }}><Plus /> Add</button>
      </div>
      {ordered && <p className="text-[13px] text-fg-muted">This queue rings agents in the order above.</p>}
    </div>
  );
}

function Settings({ q, strategies, onChanged, onDeleted }: { q: Queue; strategies: string[]; onChanged: () => void; onDeleted: () => void }) {
  const { query } = usePbx();
  const toast = useToast();
  const [f, setF] = useState({ name: q.name, strategy: q.strategy, ringSeconds: String(q.ringSeconds || 15), maxWaitMinutes: String(q.maxWaitMinutes), maxCallers: String(q.maxCallers), requireAgents: q.requireAgents, autoLogoutMissed: q.autoLogoutMissed, callbackHours: String(q.callbackHours) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const orig: Record<string, unknown> = { ...q, ringSeconds: String(q.ringSeconds || 15), maxWaitMinutes: String(q.maxWaitMinutes), maxCallers: String(q.maxCallers), callbackHours: String(q.callbackHours) };
  const labels: Record<string, string> = { name: "name", strategy: "how it rings", ringSeconds: "ring time", maxWaitMinutes: "longest wait", maxCallers: "most waiting", requireAgents: "needs an agent", autoLogoutMissed: "auto log-out", callbackHours: "callbacks" };
  const changed = Object.keys(f).filter((k) => String(f[k as keyof typeof f]) !== String(orig[k]));
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const num = (v: string) => v.replace(/\D/g, "").slice(0, 3);

  async function save() {
    setSaving(true); setError("");
    const patch: Record<string, unknown> = {};
    for (const k of changed) patch[k] = ["ringSeconds", "maxWaitMinutes", "maxCallers", "callbackHours"].includes(k) ? Number(f[k as keyof typeof f]) : f[k as keyof typeof f];
    try {
      await pbxSend(query, `/api/pbx/queues/${q.queue}`, "PATCH", patch);
      toast.success(`Queue ${q.queue} saved.`);
      onChanged();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  async function remove() {
    try {
      await pbxSend(query, `/api/pbx/queues/${q.queue}`, "DELETE", { confirm: confirmText });
      toast.success(`Queue ${q.queue} deleted.`);
      onDeleted();
    } catch (e) { toast.error((e as Error).message); }
  }

  return (
    <div className="space-y-5">
      <Field label="Name"><input className="input" value={f.name} maxLength={40} onChange={(e) => set("name", e.target.value)} /></Field>
      <Field label="How it rings">
        <select className="input" value={f.strategy} onChange={(e) => set("strategy", e.target.value)}>
          {(strategies.includes(f.strategy) ? strategies : [f.strategy, ...strategies]).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </Field>
      <p className="-mt-3 text-[13px] text-fg-muted">{STRATEGY_HELP[f.strategy] ?? ""}</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Ring each agent for" hint="Seconds, before moving on."><input className="input tabular-nums" inputMode="numeric" value={f.ringSeconds} onChange={(e) => set("ringSeconds", num(e.target.value))} /></Field>
        <Field label="Longest wait" hint="Minutes in the queue; 0 is no limit."><input className="input tabular-nums" inputMode="numeric" value={f.maxWaitMinutes} onChange={(e) => set("maxWaitMinutes", num(e.target.value))} /></Field>
        <Field label="Most callers waiting" hint="Then new callers overflow; 0 is no limit."><input className="input tabular-nums" inputMode="numeric" value={f.maxCallers} onChange={(e) => set("maxCallers", num(e.target.value))} /></Field>
        <Field label="Offer a callback" hint="Hours to hold callbacks (0 to 6); 0 is off."><input className="input tabular-nums" inputMode="numeric" value={f.callbackHours} onChange={(e) => set("callbackHours", num(e.target.value).slice(0, 1))} /></Field>
      </div>
      <Row title="Only take calls when an agent is free" hint="Otherwise the call overflows straight away."><Switch on={f.requireAgents} onChange={(v) => set("requireAgents", v)} label="Needs a free agent" /></Row>
      <Row title="Log agents out when they miss a call" hint="So calls stop ringing an empty desk."><Switch on={f.autoLogoutMissed} onChange={(v) => set("autoLogoutMissed", v)} label="Auto log-out" /></Row>

      <section className="space-y-3 pt-4 border-t border-line">
        <h3 className="section-title text-ink-rose">Delete queue</h3>
        <p className="text-[13px] text-fg-muted">Removes queue {q.queue} and its extension. Numbers and menus that send calls here stop working.</p>
        <div className="flex gap-2">
          <input className="input max-w-40 tabular-nums" placeholder={`Type ${q.queue}`} value={confirmText} onChange={(e) => setConfirmText(e.target.value)} aria-label="Type the queue number to confirm" />
          <button type="button" onClick={remove} disabled={confirmText !== q.queue} className="btn btn-danger"><Trash2 /> Delete</button>
        </div>
      </section>

      <div className="sticky -bottom-5 -mx-4 sm:-mx-6 -mb-5 px-4 sm:px-6 py-3 border-t border-line bg-surface-2 flex items-center gap-3">
        <div className="flex-1 min-w-0">{error ? <p className="text-[13px] text-ink-rose">{error}</p> : <ChangeSummary items={changed.map((k) => labels[k])} />}</div>
        <button type="button" onClick={save} disabled={saving || !changed.length} className="btn btn-primary shrink-0">{saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Save</button>
      </div>
    </div>
  );
}
