"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { getLogs, type ActivityLogEntry } from "@/lib/activity-log";
import { getAvatarColor, getInitials, formatDate, formatPhone } from "@/lib/utils";
import { ArrowLeft, Mail, Phone, Pencil, Check, UserMinus } from "lucide-react";
import type { Employee, EmployeeStatus } from "@/lib/mock-data";
import { NAV_PAGES as EVERY_PAGE } from "@/lib/nav-pages";
import { defaultPageOptions, PAGE_OPTIONS } from "@/lib/page-options";
import { adminDashboardWidgets, availableWidgets, defaultDashboardWidgets, isGrantOnly } from "@/lib/dashboard-widgets";
import Header from "@/components/layout/Header";
import EditEmployeeDrawer from "@/components/employees/EditEmployeeDrawer";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast";
import { removeEmployee } from "@/lib/db/employees";
import { logActivity } from "@/lib/activity-log";
import { getErrorMessage } from "@/lib/utils";

const statusConfig: Record<EmployeeStatus, { label: string; bg: string; text: string; dot: string }> = {
  active:     { label: "Active",   bg: "bg-tint-green", text: "text-ink-green", dot: "bg-ink-green" },
  remote:     { label: "Remote",   bg: "bg-tint-blue", text: "text-brand", dot: "bg-brand" },
  "on-leave": { label: "On Leave", bg: "bg-tint-amber", text: "text-ink-amber", dot: "bg-ink-amber" },
};

const CATEGORY_STYLE: Record<string, { bg: string; text: string }> = {
  employees: { bg: "bg-surface-3",   text: "text-fg-muted"    },
  projects:  { bg: "bg-tint-indigo", text: "text-ink-indigo" },
  access:    { bg: "bg-tint-amber",   text: "text-ink-amber" },
  auth:      { bg: "bg-surface-3",   text: "text-fg-muted"    },
  settings:  { bg: "bg-surface-3",   text: "text-fg-muted"    },
  network:   { bg: "bg-tint-rose",   text: "text-ink-rose" },
  system:    { bg: "bg-tint-green",   text: "text-ink-green" },
};

function calculateTenure(startDate: string): string {
  const start = new Date(startDate);
  const now   = new Date();
  const diffMs = now.getTime() - start.getTime();
  const years  = Math.floor(diffMs / (1000 * 60 * 60 * 24 * 365.25));
  const months = Math.floor((diffMs % (1000 * 60 * 60 * 24 * 365.25)) / (1000 * 60 * 60 * 24 * 30.44));
  if (years === 0)  return `${months} month${months !== 1 ? "s" : ""}`;
  if (months === 0) return `${years} year${years !== 1 ? "s" : ""}`;
  return `${years}y ${months}m`;
}


export default function EmployeeProfilePage() {
  const { id } = useParams<{ id: string }>();

  const [employee, setEmployee]     = useState<Employee | null>(null);
  const [notFound, setNotFound]     = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [logs, setLogs]         = useState<ActivityLogEntry[]>([]);
  const [removing, setRemoving] = useState<"ask" | "busy" | null>(null);
  const router = useRouter();
  const { authUser } = useAuth();
  const toast = useToast();

  // Live subscription for this employee — access, like every other field, comes
  // straight from this row, so permission changes show up immediately.
  useEffect(() => {
    function load() {
      supabase.from("employees").select("id, data").eq("id", id).maybeSingle().then(({ data }) => {
        if (!data) { setNotFound(true); return; }
        setEmployee({ ...(data.data as Employee), id: data.id });
      });
    }
    load();

    const channel = supabase
      .channel(`employee-profile-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "employees", filter: `id=eq.${id}` }, load)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [id]);

  const access = employee?.access ?? [];
  // Which panels they hold, and which could even be offered: the answer
  // depends on their pages, so it's the same rule the drawer uses.
  const isAdministrator = employee?.accessRole === "Administrator";
  // Only an administrator removes people, and never themselves.
  const canRemove = Boolean(authUser?.isUnrestricted)
    && (employee?.email ?? "").toLowerCase() !== (authUser?.email ?? "").toLowerCase();
  const offerablePanels = availableWidgets(employee?.access);
  const panels = isAdministrator
    ? adminDashboardWidgets(employee?.dashboard)
    : (employee?.dashboard ?? defaultDashboardWidgets(employee?.access));
  // The panels an administrator holds only because somebody said so, and
  // the ones they haven't been given.
  // Grants inside a page they hold (lib/page-options.ts). Listed separately
  // from the page chips because they aren't pages: "Customers" and "the
  // money on the Customers page" are two different answers.
  const held = employee?.pageOptions ?? defaultPageOptions(isAdministrator);
  const heldOptions = PAGE_OPTIONS.filter((o) => access.includes(o.page) && held.includes(o.key));
  const grantedToAdmin = offerablePanels.filter((w) => isGrantOnly(w.key) && panels.includes(w.key));
  const withheldFromAdmin = offerablePanels.filter((w) => isGrantOnly(w.key) && !panels.includes(w.key));

  // Load activity log entries related to this employee
  useEffect(() => {
    function load() {
      const all = getLogs();
      const related = all.filter(
        (e) =>
          e.userId === id ||
          (e.metadata?.employeeId !== undefined && String(e.metadata.employeeId) === id)
      );
      setLogs(related.slice(0, 30));
    }
    load();
    window.addEventListener("activity-log-entry", load);
    return () => window.removeEventListener("activity-log-entry", load);
  }, [id]);

  if (notFound) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <p className="text-lg font-semibold text-fg mb-2">User not found</p>
        <Link href="/employees" className="btn btn-secondary">
          <ArrowLeft />
          Back to Users
        </Link>
      </div>
    );
  }

  if (!employee) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-5 h-5 border-2 border-fg border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const colors = getAvatarColor(employee.name);
  const status = statusConfig[employee.status] ?? statusConfig[String(employee.status ?? "").toLowerCase() as EmployeeStatus] ?? statusConfig.active;
  const tenure = calculateTenure(employee.startDate);

  return (
    <div>
      <Link
        href="/employees"
        className="inline-flex items-center gap-2 text-sm text-fg-muted hover:text-fg mb-3 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Users
      </Link>

      <Header
        title={employee.name}
        subtitle={employee.role}
        actions={
          <button
            onClick={() => setEditOpen(true)}
            className="btn btn-primary"
          >
            <Pencil />
            Edit Profile
          </button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_20rem] gap-5 items-start">
        {/* Main column */}
        <div className="space-y-5 min-w-0">
          {/* Work Information */}
          <section className="card">
            <div className="px-5 py-4 border-b border-line">
              <h2 className="section-title">Work Information</h2>
            </div>
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <p className="text-xs font-medium text-fg-subtle mb-1">Job Title</p>
                <p className="text-sm font-medium text-fg">{employee.role}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-fg-subtle mb-1">Access Role</p>
                <span className="badge badge-neutral">
                  {employee.accessRole ?? "Contributor"}
                </span>
              </div>
              <div>
                <p className="text-xs font-medium text-fg-subtle mb-1">Start Date</p>
                <p className="text-sm font-medium text-fg">{formatDate(employee.startDate)}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-fg-subtle mb-1">Location</p>
                <p className="text-sm font-medium text-fg">{employee.location}</p>
              </div>
              {employee.skills && employee.skills.length > 0 && (
                <div className="sm:col-span-2">
                  <p className="text-xs font-medium text-fg-subtle mb-2">Skills</p>
                  <div className="flex flex-wrap gap-1.5">
                    {employee.skills.map((s) => (
                      <span key={s} className="badge badge-neutral">
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Dashboard panels (read-only). Beside Page Access because they
              are the same kind of grant, and because an admin looking for
              "what does this person see" looks here. */}
          <section className="card">
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-line">
              <div>
                <h2 className="section-title">Dashboard</h2>
                <p className="text-[13px] text-fg-muted mt-0.5">
                  {isAdministrator
                    ? grantedToAdmin.length > 0
                      ? `Every panel, ${grantedToAdmin.map((w) => w.label).join(" and ")} included`
                      : `Every panel bar ${withheldFromAdmin.map((w) => w.label).join(" and ") || "none"}`
                    : `${panels.length} of ${offerablePanels.length} panels shown`}
                </p>
              </div>
              <button
                onClick={() => setEditOpen(true)}
                className="btn btn-sm btn-ghost"
              >
                Edit
              </button>
            </div>
            <div className="p-5">
            {isAdministrator ? (
              <p className="text-xs text-fg-subtle">
                Everything on the dashboard, by access role
                {grantedToAdmin.length > 0
                  ? `, plus ${grantedToAdmin.map((w) => w.label).join(", ")}.`
                  : `. ${withheldFromAdmin.map((w) => w.label).join(" and ")} stay off until ticked, same as for anybody else.`}
              </p>
            ) : panels.length === 0 ? (
              <p className="text-[13px] text-fg-muted">No panels shown. Their dashboard will be empty.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {offerablePanels
                  .filter((w) => panels.includes(w.key))
                  .map((w) => (
                    <span
                      key={w.key}
                      data-tip={w.hint}
                      className="badge badge-neutral"
                    >
                      <Check className="w-3 h-3 shrink-0" />
                      {w.label}
                    </span>
                  ))}
              </div>
            )}
            </div>
          </section>

          {/* Page Access (read-only) */}
          <section className="card">
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-line">
              <div>
                <h2 className="section-title">Page Access</h2>
                <p className="text-[13px] text-fg-muted mt-0.5">{access.length} of {EVERY_PAGE.filter((p) => !p.staffOnly).length} pages granted</p>
              </div>
              <button
                onClick={() => setEditOpen(true)}
                className="btn btn-sm btn-ghost"
              >
                Edit
              </button>
            </div>
            <div className="p-5">
            {access.length === 0 ? (
              <p className="text-[13px] text-fg-muted">No pages granted yet.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {EVERY_PAGE.filter((p) => access.includes(p.href)).map((page) => (
                  <span
                    key={page.href}
                    className="badge badge-blue"
                  >
                    <Check className="w-3 h-3 shrink-0" />
                    {page.label}
                  </span>
                ))}
              </div>
            )}
            {heldOptions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {heldOptions.map((o) => (
                  <span
                    key={o.key}
                    data-tip={o.hint}
                    className="badge badge-amber"
                  >
                    <Check className="w-3 h-3 shrink-0" />
                    {EVERY_PAGE.find((p) => p.href === o.page)?.label ?? o.page}: {o.label}
                  </span>
                ))}
              </div>
            )}
            </div>
          </section>
        </div>

        {/* Side column: summary and meta */}
        <div className="space-y-5 min-w-0">
          {/* Summary */}
          <section className="card">
            <div className="flex items-center gap-4 px-5 py-4 border-b border-line">
              <div className={`w-14 h-14 rounded-full ${colors.bg} ${colors.text} flex items-center justify-center shrink-0`}>
                <span className="text-lg font-semibold">{getInitials(employee.name)}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`badge gap-1.5 ${status.bg} ${status.text}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />
                  {status.label}
                </span>
                <span className="badge badge-neutral">
                  {employee.accessRole ?? "Contributor"}
                </span>
              </div>
            </div>
            <div className="px-5 py-4">
              <h2 className="section-title mb-3">Quick Stats</h2>
              <p className="text-xs font-medium text-fg-subtle mb-1">Tenure</p>
              <p className="section-title">{tenure}</p>
            </div>
          </section>

          {/* Contact Information */}
          <section className="card">
            <div className="px-5 py-4 border-b border-line">
              <h2 className="section-title">Contact Information</h2>
            </div>
            <div className="p-5 space-y-3">
              <div className="flex items-center gap-3">
                <div className="bg-surface-2 p-2 rounded-lg border border-line">
                  <Mail className="w-4 h-4 text-fg-muted" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-fg-subtle mb-0.5">Email</p>
                  <a href={`mailto:${employee.email}`} className="text-sm font-medium text-brand hover:underline break-all">
                    {employee.email}
                  </a>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="bg-surface-2 p-2 rounded-lg border border-line">
                  <Phone className="w-4 h-4 text-fg-muted" />
                </div>
                <div>
                  <p className="text-xs font-medium text-fg-subtle mb-0.5">Phone</p>
                  <p className="text-sm font-medium text-fg">{employee.phone ? formatPhone(employee.phone) : "Not provided"}</p>
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="px-5 py-4 border-b border-line">
              <h2 className="section-title">Activity</h2>
            </div>
            <div className="p-5">
            {logs.length === 0 ? (
              <p className="text-[13px] text-fg-muted">No recent activity for this employee.</p>
            ) : (
              <ul className="space-y-3">
                {logs.map((entry, i) => {
                  const style = CATEGORY_STYLE[entry.category] ?? CATEGORY_STYLE.employees;
                  return (
                    <li key={i} className="flex items-start gap-2">
                      <span className={`badge shrink-0 mt-0.5 ${style.bg} ${style.text}`}>
                        {entry.category}
                      </span>
                      <div>
                        <p className="text-xs font-medium text-fg leading-5">{entry.action}</p>
                        {entry.detail && (
                          <p className="text-xs text-fg-muted leading-4">{entry.detail}</p>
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

      {/* Removing someone is kept off the edit drawer, behind its own
          confirmation, so it can't be hit while editing. Administrators only,
          and never on your own page. */}
      {canRemove && (
        <section className="card mt-5 border-ink-rose/30">
          <div className="px-5 py-4 flex items-center gap-4 flex-wrap">
            <div className="min-w-0 flex-1">
              <h2 className="section-title text-ink-rose">Danger zone</h2>
              <p className="text-[13px] text-fg-muted mt-0.5">Remove {employee.name} from the team. They lose access to the portal straight away.</p>
            </div>
            <button type="button" className="btn btn-danger-ghost border border-ink-rose/30" onClick={() => setRemoving("ask")}>
              <UserMinus /> Remove user
            </button>
          </div>
        </section>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${employee.name}?`}
        description={`${employee.name} will be taken off the team and can't sign in to the portal any more. Their portal phone extension is unlinked too.

Their messages, tasks and history stay. You can add the same email back later.`}
        confirmText={employee.name}
        confirmLabel="Remove user"
        loading={removing === "busy"}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          setRemoving("busy");
          try {
            await removeEmployee(employee.id);
            logActivity({ category: "employees", action: "User removed", detail: `Removed ${employee.name} (${employee.role})`, metadata: { employeeId: employee.id } });
            toast.success(`${employee.name} was removed.`);
            router.push("/employees");
          } catch (err) {
            toast.error(getErrorMessage(err, "Couldn't remove this person."));
            setRemoving("ask");
          }
        }}
      />

      {/* Edit drawer */}
      <EditEmployeeDrawer
        open={editOpen}
        onClose={() => setEditOpen(false)}
        employee={employee}
      />

    </div>
  );
}
