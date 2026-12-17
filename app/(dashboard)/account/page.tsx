"use client";

import { useState, useEffect, useMemo } from "react";
import { supabase } from "@/lib/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { updateEmployee } from "@/lib/db/employees";
import { getLogs, logActivity, type ActivityLogEntry } from "@/lib/activity-log";
import { formatPhone } from "@/lib/utils";
import { Pencil, Check, Mail, Shield, Clock, Phone, MapPin, Briefcase, Building2, X, Calendar, Activity } from "lucide-react";
import Header from "@/components/layout/Header";
import ChangePasswordForm from "@/components/auth/ChangePasswordForm";
import GoogleContactsCard from "@/components/account/GoogleContactsCard";
import { useToast } from "@/lib/toast";
import { KeyRound } from "lucide-react";
import FormField, { inputClass } from "@/components/ui/FormField";
import type { Employee } from "@/lib/mock-data";
import PersonAvatar from "@/components/ui/PersonAvatar";
import AvatarCard from "@/components/account/AvatarCard";

// ── Admin-only extra profile (localStorage, used when no employee record) ──

interface ExtraProfile {
  phone:    string;
  altEmail: string;
  title:    string;
  location: string;
}
const EXTRA_KEY = "account_extra_profile";
function loadExtra(): ExtraProfile {
  try {
    const raw = localStorage.getItem(EXTRA_KEY);
    return raw
      ? { phone: "", altEmail: "", title: "", location: "", ...JSON.parse(raw) }
      : { phone: "", altEmail: "", title: "", location: "" };
  } catch { return { phone: "", altEmail: "", title: "", location: "" }; }
}

// ── Activity colours ────────────────────────────────────────────────────────

const CAT_COLOR: Record<string, { bg: string; text: string }> = {
  employees: { bg: "bg-surface-3",  text: "text-fg-muted"    },
  projects:  { bg: "bg-tint-indigo", text: "text-ink-indigo" },
  access:    { bg: "bg-tint-amber",  text: "text-ink-amber" },
  auth:      { bg: "bg-surface-3",  text: "text-fg-muted"    },
  settings:  { bg: "bg-surface-3",  text: "text-fg-muted"    },
  network:   { bg: "bg-tint-rose",  text: "text-ink-rose" },
  system:    { bg: "bg-tint-green",  text: "text-ink-green" },
};

// ── Readonly badge ──────────────────────────────────────────────────────────
function ReadonlyBadge() {
  return (
    <span className="badge badge-neutral ml-1.5">
      Admin only
    </span>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────

/**
 * Your own password. A Microsoft-only login can add one (to sign in with
 * email and password too); one that already has a password is asked for it.
 */
function PasswordCard() {
  const { authUser } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const hasPassword = (authUser?.user.identities ?? []).some((i) => i.provider === "email");
  const viaMicrosoft = (authUser?.user.identities ?? []).some((i) => i.provider === "azure");
  return (
    <section className="card">
      <div className="flex items-start justify-between gap-4 px-5 py-4">
        <div>
          <h2 className="section-title">Password</h2>
          <p className="text-[13px] text-fg-muted mt-0.5 flex items-center gap-2">
            <KeyRound className="w-3.5 h-3.5 text-fg-subtle" />
            {hasPassword
              ? "You can sign in with your email and password."
              : viaMicrosoft
                ? "You sign in with Microsoft. Add a password to sign in with your email too."
                : "No password set yet."}
          </p>
        </div>
        {!open && (
          <button
            onClick={() => setOpen(true)}
            className="btn btn-sm btn-secondary shrink-0"
          >
            {hasPassword ? "Change password" : "Set a password"}
          </button>
        )}
      </div>
      {open && (
        <div className="px-5 py-4 border-t border-line">
          <div className="max-w-sm">
            <ChangePasswordForm
              askCurrent={hasPassword}
              onDone={() => { setOpen(false); toast.success(hasPassword ? "Password changed." : "Password set."); }}
            />
            <button onClick={() => setOpen(false)} className="btn btn-ghost mt-2 w-full">
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export default function AccountPage() {
  const { authUser, updateDisplayName } = useAuth();

  // Employee record (live from Firestore if linked)
  const [employee, setEmployee] = useState<Employee | null>(null);

  // Edit state
  const [editing,  setEditing]  = useState(false);
  const [name,     setName]     = useState("");
  const [phone,    setPhone]    = useState("");
  const [location, setLocation] = useState("");
  const [altEmail, setAltEmail] = useState("");

  // Admin-only extra (no employee record)
  const [extra,    setExtra]    = useState<ExtraProfile>(loadExtra);

  const [saving,   setSaving]   = useState(false);
  const [saved,    setSaved]    = useState(false);
  const [error,    setError]    = useState("");
  // Read during the first render: AuthGuard means this never hydrates.
  const [allLogs,  setAllLogs]  = useState<ActivityLogEntry[]>(getLogs);

  // Subscribe to employee row — by employeeId if linked, else find by email
  // Keyed on these fields rather than the whole authUser, which is replaced
  // on every realtime update to the employee row.
  const meEmployeeId = authUser?.employeeId;
  const meEmail = authUser?.email;
  const meIsAdmin = Boolean(authUser?.isAdmin);
  useEffect(() => {
    if (!meEmail) return;

    function applyRow(row: { id: string; data: Employee } | null) {
      if (!row) return;
      const data = { ...row.data, id: row.id };
      if (!data.accessRole && meIsAdmin) {
        updateEmployee(row.id, { accessRole: "Administrator" } as Partial<Employee>).catch(() => {});
      }
      setEmployee(data);
    }

    if (meEmployeeId) {
      const employeeId = meEmployeeId;
      supabase.from("employees").select("id, data").eq("id", employeeId).maybeSingle()
        .then(({ data }) => applyRow(data));

      const channel = supabase
        .channel(`employee-${employeeId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "employees", filter: `id=eq.${employeeId}` },
          (payload) => applyRow(payload.new as { id: string; data: Employee } | null))
        .subscribe();
      return () => { supabase.removeChannel(channel); };
    }

    // Admin with no employeeId — try to find by matching email
    supabase.from("employees").select("id, data").eq("email", meEmail).maybeSingle()
      .then(({ data, error }) => {
        if (error) { console.error("[account] employee lookup:", error); return; }
        applyRow(data);
      });
  }, [meEmployeeId, meEmail, meIsAdmin]);

  // Activity log: held whole, kept current by the event, and narrowed to
  // this person as it is read.
  useEffect(() => {
    function onEntry() { setAllLogs(getLogs()); }
    window.addEventListener("activity-log-entry", onEntry);
    return () => window.removeEventListener("activity-log-entry", onEntry);
  }, []);

  const myEmployeeId = authUser?.employeeId;
  const logs = useMemo(
    () => allLogs
      .filter((e) => (myEmployeeId ? e.userId === myEmployeeId : e.userId === null))
      .slice(0, 30),
    [allLogs, myEmployeeId],
  );

  // ── Edit handlers ───────────────────────────────────────────────────────

  function handleEdit() {
    setName(authUser?.displayName ?? "");
    if (employee) {
      setPhone(employee.phone ?? "");
      setLocation(employee.location ?? "");
      setAltEmail("");
    } else {
      const e = loadExtra();
      setPhone(e.phone);
      setLocation(e.location);
      setAltEmail(e.altEmail);
    }
    setError("");
    setEditing(true);
  }

  function handleCancel() {
    setEditing(false);
    setError("");
  }

  async function handleSave() {
    if (!name.trim()) { setError("Name cannot be empty"); return; }
    setSaving(true);
    setError("");
    try {
      const changes: string[] = [];

      if (name.trim() !== authUser?.displayName)
        changes.push(`Name: "${authUser?.displayName}" → "${name.trim()}"`);

      await updateDisplayName(name.trim());

      if (authUser?.employeeId && employee) {
        const patch: Partial<Employee> = {};
        if (name.trim() !== employee.name)       { patch.name     = name.trim();     changes.push(`Name: "${employee.name}" → "${name.trim()}"`); }
        if (phone    !== (employee.phone    ?? "")) { patch.phone    = phone.trim();    changes.push(`Phone: "${employee.phone || "-"}" → "${phone.trim() || "-"}"`); }
        if (location !== (employee.location ?? "")) { patch.location = location.trim(); changes.push(`Location: "${employee.location || "-"}" → "${location.trim() || "-"}"`); }
        if (Object.keys(patch).length > 0) await updateEmployee(authUser.employeeId, patch);
      } else {
        const newExtra: ExtraProfile = { phone, altEmail, title: extra.title, location };
        localStorage.setItem(EXTRA_KEY, JSON.stringify(newExtra));
        setExtra(newExtra);
        if (phone    !== extra.phone)    changes.push(`Phone: "${extra.phone    || "-"}" → "${phone    || "-"}"`);
        if (altEmail !== extra.altEmail) changes.push(`Alt Email: "${extra.altEmail || "-"}" → "${altEmail || "-"}"`);
        if (location !== extra.location) changes.push(`Location: "${extra.location || "-"}" → "${location || "-"}"`);
      }

      if (changes.length > 0) {
        logActivity({ category: "settings", action: "Profile updated", detail: changes.join("; ") });
      }

      setSaved(true);
      setTimeout(() => setSaved(false), 2200);
      setEditing(false);
    } catch {
      setError("Failed to save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!authUser) return null;

  // Resolved display values (prefer live employee record)
  const displayPhone    = formatPhone(employee?.phone ?? extra.phone ?? "");
  const displayLocation = employee?.location ?? extra.location ?? "";
  const displayRole     = employee?.role     ?? "";
  const displayAccessRole = employee?.accessRole ?? (authUser.isAdmin ? "Administrator" : "Contributor");
  const displayDept     = employee?.department ?? extra.title   ?? "";
  const displayStart    = employee?.startDate ?? "";
  const displayStatus   = employee?.status   ?? "";

  const memberSince = authUser.user.created_at
    ? new Date(authUser.user.created_at).toLocaleDateString("en-US", {
        month: "long", day: "numeric", year: "numeric",
      })
    : null;

  return (
    <div>
      <Header
        title="My account"
        subtitle="Manage your profile and contact details"
        actions={
          !editing ? (
            <button
              onClick={handleEdit}
              className="btn btn-primary"
            >
              <Pencil />
              Edit Profile
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={handleCancel}
                className="btn btn-secondary"
              >
                <X />
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="btn btn-primary"
              >
                <Check />
                {saving ? "Saving…" : "Save changes"}
              </button>
            </div>
          )
        }
      />

      {saved && (
        <div className="flex items-center gap-2 bg-tint-green border border-ink-green/30 text-ink-green text-sm font-medium px-4 py-3 rounded-lg mb-5">
          <Check className="w-4 h-4" />
          Profile saved successfully
        </div>
      )}
      {error && (
        <div className="bg-tint-rose border border-ink-rose/30 text-ink-rose text-sm px-4 py-3 rounded-lg mb-5">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_20rem] gap-5 items-start">

        {/* ── Main: profile + contact ── */}
        <div className="space-y-5 min-w-0">

          {/* Identity */}
          <section className="card">
            <div className="px-5 py-4 border-b border-line">
              <h2 className="section-title">Basic information</h2>
            </div>

            <div className="p-5">
            {editing ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="Full name" required>
                  <input autoFocus className={inputClass} value={name}
                    onChange={(e) => { setName(e.target.value); setError(""); }}
                    placeholder="Your full name" />
                </FormField>

                {/* Role — read-only even in edit mode */}
                <div>
                  <label className="field-label flex items-center">
                    Role <ReadonlyBadge />
                  </label>
                  <input className={`${inputClass} opacity-60 cursor-not-allowed`} value={displayRole} disabled />
                </div>

                {/* Department — read-only */}
                {employee && (
                  <div>
                    <label className="field-label flex items-center">
                      Department <ReadonlyBadge />
                    </label>
                    <input className={`${inputClass} opacity-60 cursor-not-allowed`} value={displayDept} disabled />
                  </div>
                )}

                {/* Start Date — read-only */}
                {displayStart && (
                  <div>
                    <label className="field-label flex items-center">
                      Start Date <ReadonlyBadge />
                    </label>
                    <input className={`${inputClass} opacity-60 cursor-not-allowed`} value={displayStart} disabled />
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { icon: <Shield    className="w-3.5 h-3.5 text-fg-muted" />, label: "Full Name",  value: authUser.displayName, always: true },
                  { icon: <Briefcase className="w-3.5 h-3.5 text-fg-muted" />, label: "Role",       value: displayRole,          always: true },
                  { icon: <Building2 className="w-3.5 h-3.5 text-fg-muted" />, label: "Department", value: displayDept,          always: !!displayDept },
                  { icon: <Calendar  className="w-3.5 h-3.5 text-fg-muted" />, label: "Start Date", value: displayStart,         always: !!displayStart },
                ].filter((r) => r.always).map((row) => (
                  <div key={row.label} className="flex items-start gap-3">
                    <div className="bg-surface-2 border border-line p-2 rounded-lg shrink-0 mt-0.5">{row.icon}</div>
                    <div>
                      <p className="text-xs font-medium text-fg-subtle mb-0.5">{row.label}</p>
                      <p className="text-sm font-medium text-fg">{row.value || "-"}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
            </div>
          </section>

          {/* Contact */}
          <section className="card">
            <div className="px-5 py-4 border-b border-line">
              <h2 className="section-title">Contact Information</h2>
            </div>

            <div className="p-5">
            {editing ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="field-label flex items-center">
                    Login Email <ReadonlyBadge />
                  </label>
                  <input className={`${inputClass} opacity-60 cursor-not-allowed`} value={authUser.email} disabled />
                </div>

                {!employee && (
                  <FormField label="Additional email" hint="Optional">
                    <input className={inputClass} type="email" value={altEmail}
                      onChange={(e) => setAltEmail(e.target.value)} placeholder="alt@example.com" />
                  </FormField>
                )}

                <FormField label="Phone number" hint="Optional">
                  <input className={inputClass} type="tel" value={phone}
                    onChange={(e) => setPhone(e.target.value)} placeholder="+1 (555) 000-0000" />
                </FormField>

                <FormField label="Location" hint="Optional">
                  <input className={inputClass} value={location}
                    onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Ventura, CA" />
                </FormField>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { icon: <Mail  className="w-3.5 h-3.5 text-fg-muted" />, label: "Login Email",      value: authUser.email      },
                  { icon: <Mail  className="w-3.5 h-3.5 text-fg-muted" />, label: "Additional Email",  value: !employee ? extra.altEmail : undefined, skip: !!employee },
                  { icon: <Phone className="w-3.5 h-3.5 text-fg-muted" />, label: "Phone",            value: displayPhone        },
                  { icon: <MapPin className="w-3.5 h-3.5 text-fg-muted" />, label: "Location",        value: displayLocation     },
                  { icon: <Clock  className="w-3.5 h-3.5 text-fg-muted" />, label: "Member Since",    value: memberSince ?? ""   },
                ].filter((r) => !r.skip).map((row) => (
                  <div key={row.label} className="flex items-start gap-3">
                    <div className="bg-surface-2 border border-line p-2 rounded-lg shrink-0 mt-0.5">{row.icon}</div>
                    <div>
                      <p className="text-xs font-medium text-fg-subtle mb-0.5">{row.label}</p>
                      <p className="text-sm font-medium text-fg break-all">{row.value || "-"}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
            </div>
          </section>

          <AvatarCard />
          <PasswordCard />
          <GoogleContactsCard />
        </div>

        {/* ── Side: summary + activity ── */}
        <div className="space-y-5 min-w-0">
          {/* Summary */}
          <section className="card">
            <div className="flex items-center gap-4 px-5 py-4">
              <PersonAvatar name={authUser.displayName} email={authUser.email} size="lg" tip={false} className="w-14! h-14!" />
              <div className="min-w-0">
                <p className="text-base font-semibold text-fg leading-tight truncate">{authUser.displayName}</p>
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                  <span className="badge badge-neutral">
                    <Shield className="w-3 h-3" />
                    {displayAccessRole}
                  </span>
                  {displayStatus && (
                    <span className={`badge capitalize ${
                      displayStatus === "active"   ? "badge-green" :
                      displayStatus === "on-leave" ? "badge-amber" :
                                                     "badge-blue"
                    }`}>{displayStatus.replace("-", " ")}</span>
                  )}
                </div>
              </div>
            </div>
          </section>

          <section className="card">
          <div className="flex items-center gap-2 px-5 py-4 border-b border-line">
            <Activity className="w-4 h-4 text-fg-subtle" />
            <h2 className="section-title">Recent Activity</h2>
          </div>
          <div className="p-5">
          {logs.length === 0 ? (
            <p className="text-[13px] text-fg-muted">No activity recorded yet.</p>
          ) : (
            <ul className="space-y-4">
              {logs.map((entry, i) => {
                const style = CAT_COLOR[entry.category] ?? CAT_COLOR.employees;
                return (
                  <li key={i} className="flex items-start gap-2.5">
                    <span className={`badge shrink-0 mt-0.5 ${style.bg} ${style.text}`}>
                      {entry.category}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-fg leading-5">{entry.action}</p>
                      {entry.detail && (
                        <p className="text-[11px] text-fg-muted leading-4 wrap-break-word">{entry.detail}</p>
                      )}
                      <p className="text-[11px] text-fg-subtle mt-0.5">
                        {new Date(entry.timestamp).toLocaleString()}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          </div>
          </section>
        </div>

      </div>
    </div>
  );
}
