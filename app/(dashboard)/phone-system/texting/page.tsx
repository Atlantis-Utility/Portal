"use client";

import { useState } from "react";
import { RefreshCw, MessageSquareText, ChevronRight, CheckCircle2, ImageIcon, MessageSquareText as MessageSquareTextIcon } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import Select from "@/components/ui/Select";
import { pbxSend, usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { useExtensions } from "@/components/pbx/names";
import { useToast } from "@/lib/toast";
import { formatPhone } from "@/lib/utils";

import { SectionTitle, ListSkeleton, EmptyState, Summary } from "@/components/pbx/ui";
/** Texting numbers: whose Messages inbox each one's texts land in. */

interface SmsNumber { number: string; application: string; dest: string; carrier: string; mms: boolean }

export default function PbxTextingPage() {
  const { data, error, reload } = usePbxData<{ numbers: SmsNumber[] }>("/api/pbx/texting");
  const ext = useExtensions();
  const [open, setOpen] = useState<SmsNumber | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <SectionTitle icon={MessageSquareTextIcon} title="Texting" description={"The numbers that can text, and whose inbox each one's texts land in."} />
        <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      <Summary loading={!data} items={[
        { label: "Texting numbers", value: data?.numbers.length ?? 0 },
        { label: "To a person", value: (data?.numbers ?? []).filter((n) => n.application === "user").length },
        { label: "To a queue", value: (data?.numbers ?? []).filter((n) => n.application !== "user").length },
        { label: "Picture messages", value: (data?.numbers ?? []).filter((n) => n.mms).length, hint: "numbers that can send MMS" },
      ]} />
      <section className="card overflow-hidden">
        {!data && !error && <ListSkeleton />}
        {data && data.numbers.length === 0 && <EmptyState icon={MessageSquareTextIcon}>No numbers on this phone system can text yet. Texting is turned on number by number.</EmptyState>}
        <ul className="divide-y divide-line">
          {(data?.numbers ?? []).map((n) => (
            <li key={n.number}>
              <button type="button" onClick={() => setOpen(n)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 transition-colors">
                <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-tint-blue text-ink-blue shrink-0"><MessageSquareText className="w-4 h-4" /></span>
                <span className="min-w-0 w-44 shrink-0">
                  <span className="block text-sm font-semibold text-fg tabular-nums">{formatPhone(n.number)}</span>
                  <span className="block text-xs text-fg-subtle">{n.carrier || "Texting"}{n.mms ? " · pictures too" : ""}</span>
                </span>
                <span className="min-w-0 flex-1 text-sm text-fg truncate">{n.application === "available" || !n.dest ? "Nobody yet" : ext.label(n.dest)}</span>
                {n.mms && <ImageIcon className="w-4 h-4 text-fg-subtle shrink-0 hidden sm:block" />}
                <ChevronRight className="w-4 h-4 text-fg-subtle shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      </section>
      {open && <AssignDrawer key={open.number} n={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
    </div>
  );
}

function AssignDrawer({ n, onClose, onSaved }: { n: SmsNumber; onClose: () => void; onSaved: () => void }) {
  const { query } = usePbx();
  const ext = useExtensions();
  const toast = useToast();
  const [app, setApp] = useState<"user" | "callqueue">(n.application === "callqueue" ? "callqueue" : "user");
  const [dest, setDest] = useState(n.dest);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const options = ext.list.filter((u) => (app === "callqueue" ? u.kind === "queue" : u.kind === "person")).map((u) => ({ value: u.user, label: `${u.user} · ${u.name}` }));
  const changed = app !== n.application || dest !== n.dest;

  async function save() {
    setSaving(true); setError("");
    try {
      await pbxSend(query, `/api/pbx/texting/${n.number}`, "PUT", { application: app, dest });
      toast.success(`Texts to ${formatPhone(n.number)} now go to ${ext.label(dest)}.`);
      onSaved();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  return (
    <Drawer open onClose={onClose} title={formatPhone(n.number)} subtitle="Who gets this number's texts"
      footer={<>
        {error && <p className="mr-auto text-[13px] text-ink-rose">{error}</p>}
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !changed || !dest}>{saving ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />} Save</button>
      </>}>
      <div className="space-y-4">
        <span className="segmented">
          <button type="button" className="segmented-item" aria-pressed={app === "user"} onClick={() => { setApp("user"); setDest(""); }}>A person</button>
          <button type="button" className="segmented-item" aria-pressed={app === "callqueue"} onClick={() => { setApp("callqueue"); setDest(""); }}>A queue</button>
        </span>
        <Select searchable value={dest} onChange={setDest} options={options} placeholder="Choose" showUnlistedValue />
        <p className="text-[13px] text-fg-muted">
          {app === "user" ? "Texts land in this person's Messages inbox (and their phone apps), and their replies come from this number." : "Texts are shared out to the queue's agents, like calls."}
        </p>
      </div>
    </Drawer>
  );
}
