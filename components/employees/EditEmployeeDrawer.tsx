"use client";

import { useState, useEffect, useRef } from "react";
import DateTimePicker from "@/components/ui/DateTimePicker";
import Drawer from "@/components/ui/Drawer";
import FormField, { inputClass } from "@/components/ui/FormField";
import Select from "@/components/ui/Select";
import { updateEmployee, updateEmployeeAccess } from "@/lib/db/employees";
import AvatarEditor from "@/components/ui/AvatarEditor";
import type { Gender } from "@/lib/avatars";
import { logActivity } from "@/lib/activity-log";
import { pagesFor } from "@/lib/nav-pages";
import { defaultPageOptions, optionsForPage, PAGE_OPTIONS } from "@/lib/page-options";
import { availableWidgets, defaultDashboardWidgets, isGrantOnly, isOptOut } from "@/lib/dashboard-widgets";
import { Check, Lock, Mail } from "lucide-react";
import SetPasswordPanel from "@/components/employees/SetPasswordPanel";
import PhoneExtensionField from "@/components/employees/PhoneExtensionField";
import { AiAccessField, MessagesAccessField, TextingNumberField, useTextingNumbers } from "@/components/employees/MessagingAccessFields";
import { scopeOf, type MessagesScope } from "@/lib/messages/scope";
import { aiAbilitiesOf } from "@/lib/ai/abilities";
import { getErrorMessage } from "@/lib/utils";
import { useToast } from "@/lib/toast";
import { useAuth } from "@/lib/auth-context";
import type { Employee, EmployeeStatus, AccessRole } from "@/lib/mock-data";

interface Props {
  open: boolean;
  onClose: () => void;
  employee: Employee;
}

// Grantable pages depend on the account: Atlantis-only ones (Accounts) never
// exist in a customer's, so they are never offered there.

export default function EditEmployeeDrawer({ open, onClose, employee }: Props) {
  const { authUser } = useAuth();
  const isAdmin = authUser?.isAdmin ?? false;
  const NAV_PAGES = pagesFor(authUser?.account?.isHome ?? true);
  const PAGE_SECTIONS = Array.from(new Set(NAV_PAGES.map((p) => p.section)));
  const [form, setForm] = useState({
    name:       employee.name,
    email:      employee.email,
    phone:      employee.phone ?? "",
    role:       employee.role,
    accessRole: (employee.accessRole ?? "Contributor") as AccessRole,
    status:     employee.status,
    location:   employee.location,
    startDate:  employee.startDate,
    gender:     (employee.gender ?? "unspecified") as Gender,
    avatar:     employee.avatar ?? "",
  });
  const [access, setAccess] = useState<string[]>([]);
  const [dashboard, setDashboard] = useState<string[]>([]);
  // Grants inside a page they hold - see lib/page-options.ts.
  const [pageOptions, setPageOptions] = useState<string[]>([]);
  // How much of Messages they see, and what the AI assistant may do for them.
  const [messagesScope, setMessagesScope] = useState<MessagesScope>(() => scopeOf(employee.messagesScope));
  const [aiAccess, setAiAccess] = useState<string[]>(() => aiAbilitiesOf(employee.aiAccess));
  const [texting, setTexting] = useTextingNumbers(employee.email ?? "", isAdmin && open);
  const [errors, setErrors] = useState<Partial<Record<keyof typeof form, string>>>({});
  const [saving, setSaving]           = useState(false);
  const [saveError, setSaveError]     = useState("");
  const [inviting, setInviting]       = useState(false);
  const { success, error: notifyError } = useToast();
  const errorRef = useRef<HTMLDivElement>(null);

  // The form is long (Page Access alone can run past a screen's height), and
  // the Save button lives in a fixed footer, so a validation or save error
  // can land off-screen above the fold, looking like the click did nothing.
  useEffect(() => {
    if (saveError || Object.keys(errors).length > 0) {
      errorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [saveError, errors]);

  // Keyed on [open, employee.id] rather than the whole `employee` object:
  // that object comes from a live Supabase subscription in the parent page
  // and gets a brand-new reference on every unrelated background refetch
  // (including the reconnect a browser tab does when it regains focus after
  // being backgrounded). Depending on the whole object meant any of those
  // incidental updates would silently wipe whatever the admin was mid-typing.
  // Re-hydrating only when the drawer opens or switches to a different
  // employee is the actual intent here. Done during render against the
  // employee last loaded, rather than in an effect.
  const loadFor = open ? employee.id : null;
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (loadedFor !== loadFor) {
    setLoadedFor(loadFor);
    if (open) hydrate();
  }

  function hydrate() {
    setForm({
      name:       employee.name,
      email:      employee.email,
      phone:      employee.phone ?? "",
      role:       employee.role,
      accessRole: (employee.accessRole ?? "Contributor") as AccessRole,
      status:     employee.status,
      location:   employee.location,
      startDate:  employee.startDate,
      gender:     (employee.gender ?? "unspecified") as Gender,
      avatar:     employee.avatar ?? "",
    });
    setErrors({});
    setAccess(employee.access ?? []);
    setDashboard(employee.dashboard ?? defaultDashboardWidgets(employee.access));
    setPageOptions(
      employee.pageOptions ?? defaultPageOptions(employee.accessRole === "Administrator"),
    );
    setMessagesScope(scopeOf(employee.messagesScope));
    setAiAccess(aiAbilitiesOf(employee.aiAccess));
  }

  function set(field: keyof typeof form, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }));
    if (saveError) setSaveError("");
  }

  function togglePage(href: string) {
    setAccess((prev) =>
      prev.includes(href) ? prev.filter((h) => h !== href) : [...prev, href]
    );
  }

  function validate() {
    const errs: Partial<Record<keyof typeof form, string>> = {};
    if (!form.name.trim())     errs.name     = "Name is required";
    if (!form.email.trim())    errs.email    = "Email is required";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errs.email = "Invalid email";
    if (!form.role.trim())     errs.role     = "Role is required";
    if (!form.location.trim()) errs.location = "Location is required";
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }

  /**
   * Creates the login if it doesn't exist yet and emails a link to set a
   * password. Admin-only, and the route checks that too: the UI hiding a
   * button has never been a permission.
   */
  // Which panels are even offerable, from the page grants as they stand in
  // this form rather than as they were saved: ticking Leads should make the
  // leads panels appear without saving first.
  const offerable = availableWidgets(access);

  async function sendInvite() {
    setInviting(true);
    try {
      const res = await fetch("/api/auth/password-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.email.trim(), kind: "invite" }),
      });
      const body = (await res.json()) as { ok?: boolean; created?: boolean; error?: string };
      if (!res.ok) throw new Error(body.error ?? "Couldn't send the link");
      success(
        body.created
          ? `Login created. ${form.email.trim()} can set a password from the link.`
          : `Sent ${form.email.trim()} a link to set a new password.`,
      );
    } catch (err) {
      notifyError(getErrorMessage(err, "Couldn't send the sign-in link"));
    } finally {
      setInviting(false);
    }
  }

  async function handleSave() {
    if (!validate()) return;
    setSaving(true);
    setSaveError("");
    const patch: Partial<Employee> = {
      name:       form.name.trim(),
      email:      form.email.trim().toLowerCase(),
      phone:      form.phone.trim(),
      role:       form.role.trim(),
      status:     form.status as EmployeeStatus,
      location:   form.location.trim(),
      startDate:  form.startDate,
      gender:     form.gender,
      avatar:     form.avatar || undefined,
    };
    try {
      await updateEmployee(employee.id, patch);
      // Access role and page access are permission grants: only admins can
      // change them, enforced server-side too (see updateEmployeeAccess).
      if (isAdmin) {
        await updateEmployeeAccess(employee.id, {
          access,
          accessRole: form.accessRole,
          dashboard,
          // Dropping a page drops what was granted inside it, so revoking
          // Customers can't leave a billing grant behind to come back to
          // life the next time somebody re-grants the page.
          pageOptions: pageOptions.filter((key) =>
            PAGE_OPTIONS.some((o) => o.key === key && access.includes(o.page)),
          ),
          messagesScope,
          aiAccess,
        });
      }
    } catch (err) {
      console.error("[EditEmployeeDrawer] Failed to update:", JSON.stringify(err, Object.getOwnPropertyNames(err ?? {})), err);
      setSaveError(getErrorMessage(err, "Failed to save. Please try again."));
      setSaving(false);
      return;
    }

    // The database write already succeeded; logging is best-effort, so a
    // failure here must not be reported as "the save failed" or block the close.
    // Page-access changes reach the sidebar via auth-context's live Supabase
    // subscription on the employee row, not a local mirror.
    try {
      logActivity({
        category: "employees",
        action: "User updated",
        detail: `Updated profile for ${patch.name ?? employee.name}`,
        metadata: { employeeId: employee.id },
      });
    } catch (err) {
      console.error("[EditEmployeeDrawer] Post-save side effect failed (update itself succeeded):", getErrorMessage(err, String(err)));
    }
    setSaving(false);
    onClose();
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Edit profile"
      subtitle={`Editing ${employee.name}`}
      footer={
        <>
          <button
            onClick={onClose}
            className="btn btn-secondary"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="btn btn-primary"
          >
            {saving ? "Saving..." : "Save changes"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div ref={errorRef} />
        {saveError && (
          <div className="bg-tint-rose border border-ink-rose/30 text-ink-rose text-sm px-4 py-3 rounded-lg">
            {saveError}
          </div>
        )}

        <p className="text-xs font-medium text-fg-subtle mb-3">Basic information</p>

        <div className="flex items-center gap-4">
          <AvatarEditor
            name={form.name}
            email={form.email}
            value={form.avatar}
            onChange={(id) => set("avatar", id)}
            gender={form.gender}
            onGenderChange={(g) => set("gender", g)}
            footnote="Saved with the profile"
          />
          <div className="flex-1 min-w-0">
            <FormField label="Full name" required error={errors.name}>
              <input className={inputClass} value={form.name} onChange={(e) => set("name", e.target.value)} />
            </FormField>
          </div>
        </div>


        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Email" required error={errors.email}>
            <input className={inputClass} type="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
          </FormField>
          <FormField label="Phone" error={errors.phone}>
            <input className={inputClass} placeholder="+1 (415) 555-0100" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
          </FormField>
        </div>

        {isAdmin && (
          <div className="border-t border-line pt-4">
            <p className="text-xs font-medium text-fg-subtle mb-2">Sign-in</p>
            <div className="flex items-start gap-3 justify-between">
              <p className="text-xs text-fg-subtle leading-relaxed max-w-xs">
                {/* The Microsoft button needs a tenant account. Anyone
                    outside it signs in with an email and a password, which
                    they set themselves from this link. */}
                Emails {form.email.trim() || "them"} a link to set a password. For anyone who can&apos;t use the
                Microsoft button. Sending it again replaces the last link.
              </p>
              <button
                type="button"
                onClick={sendInvite}
                disabled={inviting || !form.email.trim()}
                className="btn btn-sm btn-secondary shrink-0"
              >
                <Mail />
                {inviting ? "Sending…" : "Send sign-in link"}
              </button>
            </div>
            <div className="mt-4 pt-4 border-t border-dashed border-line">
              <p className="text-[13px] font-medium text-fg mb-0.5">Or set a password yourself</p>
              <p className="text-xs text-fg-subtle leading-relaxed mb-3">
                No email needed: you pass it on to them. Replaces any password they have now. Their Microsoft
                sign-in, if any, keeps working.
              </p>
              <SetPasswordPanel
                email={form.email.trim()}
                onDone={(message, ok) => (ok ? success(message) : notifyError(message))}
              />
            </div>
          </div>
        )}

        {isAdmin && employee.email && (
          <PhoneExtensionField
            email={employee.email}
            onDone={(message, ok) => (ok ? success(message) : notifyError(message))}
          />
        )}

        {isAdmin && employee.email && (
          <TextingNumberField
            email={employee.email}
            data={texting}
            onAssigned={(number, ext) => {
              setTexting((t) => (t ? { ...t, numbers: t.numbers.map((n) => (n.number === number ? { ...n, dest: ext, goesTo: `extension ${ext}` } : n)) } : t));
              // Their own number belongs in what they can see.
              setMessagesScope((sc) => (sc.mode === "numbers" && !sc.numbers.includes(number.slice(-10)) ? { ...sc, numbers: [...sc.numbers, number.slice(-10)] } : sc));
            }}
            onDone={(message, ok) => (ok ? success(message) : notifyError(message))}
          />
        )}

        <div className="border-t border-line pt-4">
          <p className="text-xs font-medium text-fg-subtle mb-3">Role</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Job title / role" required error={errors.role}>
            <input className={inputClass} value={form.role} onChange={(e) => set("role", e.target.value)} />
          </FormField>
          <FormField label="Status">
            <Select
              value={form.status}
              onChange={(v) => set("status", v)}
              options={[
                { value: "active", label: "Active" },
                { value: "remote", label: "Remote" },
                { value: "on-leave", label: "On Leave" },
              ]}
            />
          </FormField>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Access role" hint={isAdmin ? "Workspace permissions" : "Only admins can change this"}>
            {isAdmin ? (
              <Select
                value={form.accessRole}
                onChange={(v) => set("accessRole", v)}
                options={[
                  { value: "Administrator", label: "Administrator: Full access" },
                  { value: "Manager", label: "Manager: Manage teams & projects" },
                  { value: "Analyst", label: "Analyst: View & export data" },
                  { value: "Contributor", label: "Contributor: Add & edit content" },
                  { value: "Viewer", label: "Viewer: Read only" },
                ]}
              />
            ) : (
              <div className="flex items-center gap-2 h-9 text-sm text-fg-muted border border-line bg-surface-2 rounded-lg px-3">
                <Lock className="w-3.5 h-3.5 text-fg-subtle shrink-0" />
                {form.accessRole}
              </div>
            )}
          </FormField>
          <FormField label="Start date">
            <DateTimePicker
              value={form.startDate}
              onChange={(v) => set("startDate", v)}
              dateOnly
              floating
              placeholder="Pick a start date"
            />
          </FormField>
        </div>

        <div className="border-t border-line pt-4">
          <p className="text-xs font-medium text-fg-subtle mb-3">Location</p>
        </div>

        <FormField label="Location" required error={errors.location}>
          <input className={inputClass} value={form.location} onChange={(e) => set("location", e.target.value)} />
        </FormField>

        <div className="border-t border-line pt-4">
          <p className="text-xs font-medium text-fg-subtle mb-1">Dashboard</p>
          <p className="text-xs text-fg-subtle mb-3">
            {/* The dashboard itself isn't grantable: it's where sign-in
                lands. What's on it is. */}
            Everyone has the dashboard. These are the panels on it, and only the ones their pages support:
            tick Leads below and the leads panels appear here.
            {form.accessRole === "Administrator" &&
              " An administrator sees all of them bar the clock and the call tally, which are theirs only if you tick them."}
          </p>
          <div className="space-y-1.5 mb-4">
            {offerable.length === 0 && (
              <p className="text-xs text-fg-subtle px-3 py-2 border border-dashed border-line rounded-lg">
                Grant a page below and its panels show up here. Today&apos;s schedule is always on.
              </p>
            )}
            {offerable.map((w, i) => {
              // An administrator holds every panel already, so the boxes
              // are ticked and fixed - except the clock, which is handed
              // out one person at a time whoever they are. Headline numbers
              // and the newer panels are on until unticked, for anyone.
              const optOut = isOptOut(w.key);
              const fixed = !optOut && form.accessRole === "Administrator" && !isGrantOnly(w.key);
              const on = optOut ? !dashboard.includes(`-${w.key}`) : fixed || dashboard.includes(w.key);
              const heading = w.group && w.group !== offerable[i - 1]?.group ? w.group : null;
              return (
                <div key={w.key}>
                {heading && <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle pt-2 pb-1">{heading}</p>}
                <label
                  className={`flex items-start gap-2.5 px-3 py-2 rounded-lg border transition-colors ${
                    isAdmin && !fixed ? "cursor-pointer hover:bg-surface-2" : "cursor-not-allowed opacity-70"
                  } ${on ? "border-brand/40 bg-brand-tint" : "border-line"}`}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!isAdmin || fixed}
                    onChange={() => {
                      const k = optOut ? `-${w.key}` : w.key;
                      setDashboard((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
                    }}
                    className="mt-0.5 w-3.5 h-3.5 accent-brand cursor-pointer"
                  />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium text-fg">{w.label}</span>
                    <span className="block text-[11px] text-fg-subtle">{w.hint}</span>
                  </span>
                </label>
                </div>
              );
            })}
          </div>
        </div>

        {access.includes("/messages") && (
          <div className="border-t border-line pt-4">
            <p className="text-xs font-medium text-fg-subtle mb-1">Messages access</p>
            <p className="text-xs text-fg-subtle mb-3">Which conversations they see in Messages.</p>
            <MessagesAccessField
              scope={messagesScope}
              onChange={setMessagesScope}
              numbers={texting ? texting.numbers : null}
              disabled={!isAdmin}
              isAdminRole={form.accessRole === "Administrator"}
            />
          </div>
        )}

        <div className="border-t border-line pt-4">
          <p className="text-xs font-medium text-fg-subtle mb-1">AI assistant</p>
          <p className="text-xs text-fg-subtle mb-3">
            What the assistant can do for them, once AI is on for the account. It only ever sees what they can see, and asks before changing anything.
          </p>
          <AiAccessField
            value={aiAccess}
            onChange={setAiAccess}
            disabled={!isAdmin}
            staffAccount={authUser?.account?.isHome ?? false}
            holds={(page) => form.accessRole === "Administrator" || access.includes(page)}
          />
        </div>

        <div className="border-t border-line pt-4">
          <p className="text-xs font-medium text-fg-subtle mb-1">Page Access</p>
          <p className="text-xs text-fg-subtle mb-3 flex items-center gap-1.5">
            {access.length} of {NAV_PAGES.length} pages granted
            {!isAdmin && (
              <span className="inline-flex items-center gap-1 text-fg-subtle">
                <Lock className="w-3 h-3" /> only admins can change this
              </span>
            )}
          </p>
        </div>

        <div className="space-y-4">
          {PAGE_SECTIONS.map((section) => {
            const pages = NAV_PAGES.filter((p) => p.section === section);
            const hrefs = pages.map((p) => p.href);
            const sectionOptions = pages.flatMap((p) => optionsForPage(p.href));
            const allGranted = hrefs.every((h) => access.includes(h));
            return (
              <div key={section}>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="text-xs font-medium text-fg-subtle">{section}</p>
                  {/* RingLogix alone is eleven pages; granting a whole area
                      shouldn't be eleven clicks. */}
                  {isAdmin && pages.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setAccess((prev) =>
                          allGranted
                            ? prev.filter((h) => !hrefs.includes(h))
                            : [...new Set([...prev, ...hrefs])]
                        )
                      }
                      className="text-xs font-medium text-brand hover:text-brand-hover transition-colors"
                    >
                      {allGranted ? "Clear all" : "Select all"}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {pages.map((page) => {
                    // The dashboard is everyone's now, so its checkbox
                    // would be a control that does nothing: shown as
                    // always on instead, with the panels above deciding
                    // what it actually contains.
                    if (page.href === "/") {
                      return (
                        <span
                          key={page.href}
                          data-tip="Everyone has the dashboard. The panels on it are granted above."
                          className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 h-7 rounded-lg border bg-surface-3 text-fg-muted border-line"
                        >
                          <Check className="w-3 h-3 shrink-0" />
                          {page.label}
                          <span className="text-[11px] text-fg-subtle">always</span>
                        </span>
                      );
                    }
                    // Held through another page (Inbox comes with Messages):
                    // shown as included, not as a toggle that wouldn't take
                    // it away.
                    if (page.impliedBy && access.includes(page.impliedBy) && !access.includes(page.href)) {
                      const via = NAV_PAGES.find((p) => p.href === page.impliedBy)?.label ?? "another page";
                      return (
                        <span
                          key={page.href}
                          className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 h-7 rounded-lg border bg-surface-3 text-fg-muted border-line"
                        >
                          <Check className="w-3 h-3 shrink-0" />
                          {page.label}
                          <span className="text-[11px] text-fg-subtle">with {via}</span>
                        </span>
                      );
                    }
                    const granted = access.includes(page.href);
                    if (!isAdmin) {
                      return (
                        <span
                          key={page.href}
                          className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 h-7 rounded-lg border ${
                            granted
                              ? "bg-surface-3 text-fg-muted border-line"
                              : "bg-surface text-fg-subtle border-line"
                          }`}
                        >
                          {granted && <Check className="w-3 h-3 shrink-0" />}
                          {page.label}
                        </span>
                      );
                    }
                    return (
                      <button
                        key={page.href}
                        type="button"
                        onClick={() => togglePage(page.href)}
                        className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 h-7 rounded-lg border transition-colors ${
                          granted
                            ? "bg-brand-tint text-brand border-brand/40 hover:border-brand/70"
                            : "bg-surface text-fg-muted border-line hover:border-line-strong hover:text-fg"
                        }`}
                      >
                        {granted && <Check className="w-3 h-3 shrink-0" />}
                        {page.label}
                      </button>
                    );
                  })}
                </div>

                {/* Grants that sit inside a page rather than opening one.
                    They hang under the page they belong to, because on
                    their own they mean nothing: the Customers page is what
                    shows the balance. */}
                {sectionOptions.length > 0 && (
                  <div className="mt-2 space-y-1.5">
                    {sectionOptions.map((opt) => {
                      const pageLabel = NAV_PAGES.find((p) => p.href === opt.page)?.label ?? opt.page;
                      const pageGranted = access.includes(opt.page);
                      // Not fixed for administrators. They start with it,
                      // but the box is theirs to untick - on their own
                      // record as much as anyone's, which is the only way
                      // to see what the people they withhold it from see.
                      const on = pageGranted && pageOptions.includes(opt.key);
                      const locked = !isAdmin || !pageGranted;
                      return (
                        <label
                          key={opt.key}
                          className={`flex items-start gap-2.5 px-3 py-2 rounded-lg border transition-colors ${
                            locked ? "cursor-not-allowed opacity-70" : "cursor-pointer hover:bg-surface-2"
                          } ${on ? "border-brand/40 bg-brand-tint" : "border-line"}`}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={locked}
                            onChange={() =>
                              setPageOptions((prev) =>
                                prev.includes(opt.key)
                                  ? prev.filter((k) => k !== opt.key)
                                  : [...prev, opt.key],
                              )
                            }
                            className="mt-0.5 w-3.5 h-3.5 accent-brand cursor-pointer"
                          />
                          <span className="min-w-0">
                            <span className="block text-[13px] font-medium text-fg">{opt.label}</span>
                            <span className="block text-[11px] text-fg-subtle">
                              {pageGranted ? opt.hint : `Grant ${pageLabel} above first.`}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

      </div>
    </Drawer>
  );
}
