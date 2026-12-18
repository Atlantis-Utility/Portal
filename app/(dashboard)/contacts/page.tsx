"use client";

import { useCallback, useEffect, useState } from "react";
import { saveContact } from "@/lib/contact-save";
import { usePolling } from "@/lib/use-polling";
import { useConfirm } from "@/lib/confirm";
import Modal from "@/components/ui/Modal";
import VisibilityPicker, { type Visibility, type VisibilityPerson } from "@/components/ui/VisibilityPicker";
import Header from "@/components/layout/Header";
import CallLink from "@/components/phone/CallLink";
import ContactDrawer from "@/components/contacts/ContactDrawer";
import PersonAvatar from "@/components/ui/PersonAvatar";
import { useContactMeta, SOURCE_BADGE } from "@/components/contacts/contact-source";
import ExportMenu from "@/components/ui/ExportMenu";
import { BookUser, Phone, Search, RefreshCw, AlertCircle, Plus, Trash2, MessageSquare, UserRoundPlus, ArrowLeft, Send } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { contactText, setPendingShare } from "@/components/messages/ShareContact";
import { useAuth } from "@/lib/auth-context";

import { formatPhone } from "@/lib/utils";
interface Contact {
  domain: string;
  user: string;
  first_name: string;
  last_name: string;
  middle_name?: string;
  company?: string;
  work_phone?: string;
  cell_phone?: string;
  home_phone?: string;
  email?: string;
  tags?: string;
  contact_id?: string;
  ts?: string;
}

type ViewState = "idle" | "loading" | "unconfigured" | "error" | "ok";

const EMPTY_FORM = {
  first_name: "",
  last_name: "",
  company: "",
  work_phone: "",
  cell_phone: "",
  email: "",
};

/**
 * A contact that's plainly a test: "test" in the name, or only fictional
 * numbers (555-01xx and 555-1212, the ones reserved for films and examples).
 */
function isTestEntry(c: { first_name?: string; last_name?: string; company?: string; cell_phone?: string; work_phone?: string; home_phone?: string }): boolean {
  const name = `${c.first_name ?? ""} ${c.last_name ?? ""} ${c.company ?? ""}`;
  if (/\btest/i.test(name)) return true;
  const nums = [c.cell_phone, c.work_phone, c.home_phone].map((n) => (n ?? "").replace(/\D/g, "").slice(-10)).filter((n) => n.length === 10);
  return nums.length > 0 && nums.every((n) => /^\d{3}555(01\d\d|1212)$/.test(n));
}

export default function ContactsPage() {
  const [state, setState] = useState<ViewState>("loading");
  const confirm = useConfirm();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [showTests, setShowTests] = useState(false);
  // The contact open in the side panel, by id, so it re-reads after a save.
  const [openId, setOpenId] = useState<string | null>(null);
  const isAdmin = Boolean(useAuth().authUser?.isAdmin);
  const contactMeta = useContactMeta();
  const router = useRouter();
  // Opened from a conversation's "Share a contact": choosing someone puts
  // their details in that conversation's message box and goes back to it.
  const params = useSearchParams();
  const shareId = params.get("share");
  const share = shareId ? { sessionId: shareId, label: params.get("to") || "the conversation" } : null;
  const back = () => router.push(share ? `/messages?session=${encodeURIComponent(share.sessionId)}` : "/messages");
  const shareContact = (c: Contact) => {
    if (!share) return;
    setPendingShare(share.sessionId, contactText(c));
    back();
  };

  // The domain is always ours: the route fills it in, as Messages does.
  // The ERP picked from every reseller customer's domain, through a
  // /api/ringlogix/customers route that did not come across.
  const [user, setUser] = useState("");

  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  // Who a new contact is for: which contact books it's written into.
  const [visibility, setVisibility] = useState<Visibility>("personal");
  const [sharePeople, setSharePeople] = useState<string[]>([]);
  const [colleagues, setColleagues] = useState<VisibilityPerson[] | null>(null);
  const openAdd = () => {
    setShowModal(true);
    if (colleagues === null) {
      fetch("/api/contacts/people").then((r) => (r.ok ? r.json() : { people: [] }))
        .then((b) => setColleagues((b.people ?? []).map((p: { email: string; name: string }) => ({ key: p.email, name: p.name, email: p.email }))))
        .catch(() => setColleagues([]));
    }
  };

  // "initial": the page opens already loading; "silent": a background
  // refresh that keeps the list if it fails; "manual": the Load button.
  const load = useCallback(async (mode: "initial" | "silent" | "manual" = "manual") => {
    const silent = mode === "silent";
    if (mode === "manual") setState("loading");
    try {
      // An empty extension means every book.
      const res = await fetch(`/api/ringlogix/contacts?user=${encodeURIComponent(user.trim() || "all")}`);
      if (res.status === 503) { setState("unconfigured"); return; }
      const data = await res.json();
      if (data?.error === "not_configured") { setState("unconfigured"); return; }
      if (!res.ok) throw new Error(data.error ?? "Failed to load");
      const arr: Contact[] = Array.isArray(data) ? data : (data?.data ?? []);
      setContacts(arr);
      setState("ok");
    } catch (e) {
      // A background refresh that fails keeps the list on screen.
      if (silent) return;
      setError(e instanceof Error ? e.message : "Failed to load");
      setState("error");
    }
  }, [user]);

  // Live while a book is showing: saved or deleted contacts (here, in
  // Messages, or in RingLogix itself) appear without pressing Load again.
  // Every book is ~55 PBX reads, so 30s rather than as often as Messages.
  usePolling(() => load("silent"), 30_000, state === "ok");
  // "initial" sets state only after the fetch answers; the rule can't see
  // past the useCallback to tell.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load("initial"); }, [load]);

  const deleteContact = async (c: Contact) => {
    const ok = await confirm({
      title: `Delete ${c.first_name} ${c.last_name}?`,
      description: "This removes the contact from the phone system as well.",
    });
    if (!ok) return;
    try {
      const res = await fetch("/api/ringlogix/contacts", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: c.domain,
          user: c.user,
          first_name: c.first_name,
          last_name: c.last_name,
          contact_id: c.contact_id,
        }),
      });
      if (res.ok) setContacts((prev) => prev.filter((x) => x.contact_id !== c.contact_id));
    } catch {}
  };

  const addContact = async () => {
    if (!form.first_name.trim() || !form.last_name.trim()) {
      setSaveError("First and last name are required.");
      return;
    }
    if (visibility === "selected" && sharePeople.length === 0) {
      setSaveError("Choose who it's for.");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      const saved = await saveContact({ ...form, visibility, people: visibility === "selected" ? sharePeople : undefined }, confirm);
      if (!saved.ok) {
        if (saved.canceled) return;
        throw new Error(saved.error ?? "Failed to add contact");
      }
      setShowModal(false);
      setForm(EMPTY_FORM);
      setSharePeople([]);
      load();
      // The source is recorded just after the save answers.
      setTimeout(contactMeta.reload, 4000);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Failed to add contact");
    } finally {
      setSaving(false);
    }
  };

  // Entries that are plainly tests ("TesT NUMBER", 555-1212) are hidden
  // unless asked for: the books are shared with the phones, so they aren't
  // deleted from here, just kept out of the way.
  const real = contacts.filter((c) => showTests || !isTestEntry(c));
  const hiddenTests = contacts.filter((c) => isTestEntry(c)).length;

  const exportData = () => ({
    filename: "contacts",
    title: "Contacts",
    headers: ["Name", "Company", "Customer Account", "Work Phone", "Cell Phone", "Home Phone", "Email", "Tags"],
    rows: filtered.map((c) => [
      [c.first_name, c.middle_name, c.last_name].filter(Boolean).join(" "),
      c.company ?? "", c.domain ?? "", c.work_phone ?? "", c.cell_phone ?? "",
      c.home_phone ?? "", c.email ?? "", c.tags ?? "",
    ]),
  });

  const filtered = real.filter((c) => {
    const term = search.toLowerCase().trim();
    if (!term) return true;
    const digits = term.replace(/\D/g, "");
    return (
      c.first_name?.toLowerCase().includes(term) ||
      c.last_name?.toLowerCase().includes(term) ||
      c.email?.toLowerCase().includes(term) ||
      c.company?.toLowerCase().includes(term) ||
      (digits.length >= 3 && [c.cell_phone, c.work_phone, c.home_phone].some((n) => (n ?? "").replace(/\D/g, "").includes(digits)))
    );
  });

  return (
    <div>
      <Header
        title="Contacts"
        subtitle="Everyone your team calls and texts, in one place. Changes here reach the desk phones and mobile app too."
        actions={
          <>
            <ExportMenu data={exportData} disabled={state !== "ok" || filtered.length === 0} />
            <button
              onClick={openAdd}
              className="btn btn-primary"
            >
              <Plus />
              Add contact
            </button>
          </>
        }
      />

      {share && (
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border border-brand/30 bg-brand-tint px-4 py-3">
          <span className="w-9 h-9 rounded-full bg-surface text-brand-strong flex items-center justify-center shrink-0 ring-1 ring-brand/20"><UserRoundPlus className="w-4 h-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-fg">Choose a contact to share</p>
            <p className="text-[13px] text-fg-muted truncate">Their details go into your message to {share.label}, ready to check before sending.</p>
          </div>
          <button onClick={back} className="btn btn-secondary btn-sm shrink-0"><ArrowLeft /> Back to conversation</button>
        </div>
      )}

      {/* Table */}
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-line">
          <p className="section-title">All Contacts</p>
          <div className="relative ml-auto w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-fg-subtle absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by name or email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input h-8 pl-8"
            />
          </div>
          {/* Extension selector */}
          <label className="flex items-center gap-2 text-[13px] font-medium text-fg-muted">
            Extension
            <input
              type="text"
              placeholder="All extensions"
              value={user}
              onChange={(e) => setUser(e.target.value)}
              className="input h-8 w-36"
            />
          </label>
          <button
            onClick={() => load()}
            disabled={state === "loading"}
            className="btn btn-secondary btn-sm"
          >
            <RefreshCw className={`${state === "loading" ? "animate-spin" : ""}`} />
            Load
          </button>
        </div>

        {state === "idle" && (
          <div className="py-10 px-6 text-center">
            <BookUser className="w-5 h-5 text-fg-faint mx-auto mb-3" />
            <p className="text-sm text-fg-muted">Enter an extension, then click Load.</p>
          </div>
        )}

        {state === "loading" && (
          <div className="py-10 px-6 text-center">
            <RefreshCw className="w-5 h-5 animate-spin text-fg-faint mx-auto mb-3" />
            <p className="text-sm text-fg-muted">Loading contacts…</p>
          </div>
        )}

        {state === "unconfigured" && (
          <div className="py-10 px-6 text-center">
            <AlertCircle className="w-5 h-5 text-ink-amber mx-auto mb-3" />
            <p className="text-sm font-medium text-fg mb-1">API not configured</p>
            <p className="text-xs text-fg-subtle">Add your key to <code className="bg-surface-3 px-1 rounded">.env.local</code> as <code className="bg-surface-3 px-1 rounded">RINGLOGIX_API_ID & RINGLOGIX_API_SECRET</code>, then restart the server.</p>
          </div>
        )}

        {state === "error" && (
          <div className="py-10 px-6 text-center">
            <AlertCircle className="w-5 h-5 text-ink-rose mx-auto mb-3" />
            <p className="text-sm font-medium text-fg mb-1">Failed to load</p>
            <p className="text-xs text-fg-subtle mb-4">{error}</p>
            <button onClick={() => load()} className="btn btn-secondary btn-sm">Retry</button>
          </div>
        )}

        {state === "ok" && filtered.length === 0 && (
          <div className="py-10 px-6 text-center">
            <BookUser className="w-5 h-5 text-fg-faint mx-auto mb-3" />
            <p className="text-sm text-fg-muted">No contacts found{search ? " for that search" : ""}.</p>
          </div>
        )}

        {state === "ok" && filtered.length > 0 && (
          <div className="overflow-x-auto">
            <div className="min-w-[52rem]">
              {/* One line per contact. */}
              <div className="grid grid-cols-[minmax(0,2.3fr)_minmax(0,1.1fr)_minmax(0,1.5fr)_minmax(0,1.5fr)_minmax(0,1fr)_6.5rem] gap-4 px-4 py-2.5 border-b border-line bg-surface-2 text-xs font-medium text-fg-subtle">
                <span>Name</span><span>Company</span><span>Phone</span><span>Email</span><span>Source</span><span />
              </div>
              <ul className="divide-y divide-line">
                {filtered.map((c, i) => {
                  const name = [c.first_name, c.last_name].filter(Boolean).join(" ") || c.company || "Unnamed";
                  const phones = ([["Mobile", c.cell_phone], ["Work", c.work_phone], ["Home", c.home_phone]] as Array<[string, string | undefined]>).filter(([, n]) => n);
                  const [primaryLabel, primary] = phones[0] ?? ["", ""];
                  const book = !c.user || c.user === "*" ? "Everyone" : `Ext ${c.user}`;
                  return (
                    <li key={(c.contact_id ?? "") + i} onClick={() => (share ? shareContact(c) : c.contact_id && setOpenId(c.contact_id))} className="cursor-pointer group grid grid-cols-[minmax(0,2.3fr)_minmax(0,1.1fr)_minmax(0,1.5fr)_minmax(0,1.5fr)_minmax(0,1fr)_6.5rem] gap-4 items-center px-4 py-3 hover:bg-surface-2 transition-colors">
                      <span className="flex items-center gap-2.5 min-w-0">
                        <PersonAvatar avatar={contactMeta.avatarOf(c)} gender="" name={name} size="md" tip={false} />
                        <span className="text-sm font-medium text-fg truncate">{name}</span>
                        <span className="badge badge-neutral shrink-0">{book}</span>
                      </span>
                      <span className="text-sm text-fg-muted truncate">{c.company || "—"}</span>
                      <span className="flex items-center gap-1.5 min-w-0 text-sm" onClick={(e) => e.stopPropagation()}>
                        {primary ? (
                          <>
                            <span className="text-[11px] text-fg-subtle shrink-0">{primaryLabel}</span>
                            <CallLink number={primary} name={name} className="text-fg tabular-nums truncate hover:text-brand hover:underline" >{formatPhone(primary) || primary}</CallLink>
                            {phones.length > 1 && (
                              <span className="badge badge-neutral shrink-0" title={phones.slice(1).map(([l, n]) => `${l}: ${formatPhone(n) || n}`).join(", ")}>
                                +{phones.length - 1}
                              </span>
                            )}
                          </>
                        ) : <span className="text-fg-subtle">{"—"}</span>}
                      </span>
                      <span className="text-sm text-fg-muted truncate">{c.email ? <a href={`mailto:${c.email}`} onClick={(e) => e.stopPropagation()} className="hover:text-fg hover:underline">{c.email}</a> : "—"}</span>
                      {(() => {
                        const src = contactMeta.sourceOf(c);
                        return <span className="min-w-0"><span data-tip={src.detail} className={`badge ${SOURCE_BADGE[src.kind]} max-w-full truncate`}>{src.label}</span></span>;
                      })()}
                      <span className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
                        {share ? (
                          <button onClick={() => shareContact(c)} className="btn btn-primary btn-sm" data-tip={`Share ${name} with ${share.label}`}>
                            <Send /> Share
                          </button>
                        ) : <>
                        {primary && (
                          <Link
                            href={`/messages?to=${encodeURIComponent(primary.replace(/\D/g, ""))}`}
                            data-tip={`Text ${name}`}
                            aria-label={`Text ${name}`}
                            className="btn btn-ghost btn-sm btn-icon"
                          >
                            <MessageSquare />
                          </Link>
                        )}
                        {primary && (
                          <CallLink number={primary} name={name} tip={`Call ${name}`} className="btn btn-ghost btn-sm btn-icon">
                            <Phone />
                          </CallLink>
                        )}
                        {/* Only administrators remove contacts: the books are shared with every phone. */}
                        {isAdmin && <button
                          onClick={() => deleteContact(c)}
                          className="btn btn-danger-ghost btn-sm btn-icon opacity-0 group-hover:opacity-100"
                          data-tip="Delete contact"
                          aria-label={`Delete ${name}`}
                        >
                          <Trash2 />
                        </button>}
                        </>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
        {state === "ok" && hiddenTests > 0 && (
          <div className="px-4 py-2.5 border-t border-line text-xs text-fg-subtle flex items-center justify-between">
            <span>{showTests ? `Showing ${hiddenTests} test entr${hiddenTests === 1 ? "y" : "ies"}.` : `${hiddenTests} test entr${hiddenTests === 1 ? "y is" : "ies are"} hidden.`}</span>
            <button onClick={() => setShowTests((v) => !v)} className="btn btn-ghost btn-sm">{showTests ? "Hide them" : "Show them"}</button>
          </div>
        )}
      </section>

      <ContactDrawer
        contact={contacts.find((c) => c.contact_id && c.contact_id === openId) ?? null}
        onClose={() => setOpenId(null)}
        onSaved={() => { load(); contactMeta.reload(); }}
        meta={contactMeta}
        onDelete={async (c) => { await deleteContact(c as Contact); setOpenId(null); }}
        canDelete={isAdmin}
      />

      {/* Add Contact Modal */}
      {showModal && (
        <Modal
          onClose={() => { setShowModal(false); setSaveError(""); }}
          title="Add contact"
          subtitle="Saved to the phone system, so it shows on desk phones and in the mobile app."
          icon={<UserRoundPlus />}
          dismissable={!saving}
          footer={<>
            <button onClick={() => { setShowModal(false); setSaveError(""); }} className="btn btn-secondary">Cancel</button>
            <button onClick={addContact} disabled={saving} className="btn btn-primary">
              {saving && <RefreshCw className="animate-spin" />}
              Add contact
            </button>
          </>}
        >
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="field-label">First name *</label>
                  <input type="text" value={form.first_name} onChange={(e) => setForm((f) => ({ ...f, first_name: e.target.value }))} className="input" />
                </div>
                <div>
                  <label className="field-label">Last name *</label>
                  <input type="text" value={form.last_name} onChange={(e) => setForm((f) => ({ ...f, last_name: e.target.value }))} className="input" />
                </div>
              </div>
              <div>
                <label className="field-label">Company</label>
                <input type="text" value={form.company} onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))} className="input" />
              </div>
              <div>
                <label className="field-label">Work phone</label>
                <input type="text" value={form.work_phone} onChange={(e) => setForm((f) => ({ ...f, work_phone: e.target.value }))} className="input" />
              </div>
              <div>
                <label className="field-label">Cell phone</label>
                <input type="text" value={form.cell_phone} onChange={(e) => setForm((f) => ({ ...f, cell_phone: e.target.value }))} className="input" />
              </div>
              <div>
                <label className="field-label">Email</label>
                <input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} className="input" />
              </div>
              <div className="pt-1">
                <VisibilityPicker
                  value={visibility} onChange={setVisibility}
                  people={colleagues ?? []} selected={sharePeople} onSelectedChange={setSharePeople}
                  disabled={saving}
                  hints={{
                    personal: "In your contact book and on your phones",
                    selected: "A copy in each person's contact book and phones",
                    company: "In the company book, on every phone",
                  }}
                />
              </div>
              {saveError && <p className="text-xs text-ink-rose">{saveError}</p>}
            </div>
        </Modal>
      )}
    </div>
  );
}
