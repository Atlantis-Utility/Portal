"use client";

import { useState } from "react";
import { Plus, Trash2, Check } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import { useConfirm } from "@/lib/confirm";
import { useToast } from "@/lib/toast";
import { MAX_TAG_LABEL, MAX_TAGS, TAG_COLORS, TAG_COLOR_NAMES, type StoredTag, type TagColor } from "@/lib/message-tags";
import { saveMessageTags, useMessageTags } from "@/lib/use-message-tags";

/**
 * "Manage tags": the account's tag list, edited as a whole and saved in one
 * go. Rename and recolour in place, add new ones, delete any (the built-in
 * six included). Shared by everyone on the account.
 */

type Draft = StoredTag & { id: number };

/** A "Manage" link that opens the drawer. */
export function ManageTagsButton({ className = "btn btn-plain btn-sm" }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        Manage tags
      </button>
      {open && <ManageTagsDrawer onClose={() => setOpen(false)} />}
    </>
  );
}

function ManageTagsDrawer({ onClose }: { onClose: () => void }) {
  const { tags } = useMessageTags();
  const confirm = useConfirm();
  const toast = useToast();
  const [rows, setRows] = useState<Draft[]>(() => tags.map((t, i) => ({ key: t.key, label: t.label, color: t.color, id: i })));
  const [nextId, setNextId] = useState(tags.length);
  const [picking, setPicking] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const update = (id: number, patch: Partial<Draft>) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setError("");
  };

  function add() {
    const used = new Set(rows.map((r) => r.color));
    const color = TAG_COLOR_NAMES.find((c) => !used.has(c)) ?? "slate";
    setRows((rs) => [...rs, { key: "", label: "", color, id: nextId }]);
    setNextId((n) => n + 1);
    setError("");
  }

  async function save() {
    const list = rows.map((r) => ({ ...r, label: r.label.trim() })).filter((r) => r.label || r.key);
    if (list.some((r) => !r.label)) { setError("Every tag needs a name."); return; }
    const removed = tags.filter((t) => !list.some((r) => r.key === t.key));
    if (removed.length) {
      const names = removed.map((t) => `"${t.label}"`).join(", ");
      const ok = await confirm({
        title: removed.length === 1 ? `Delete ${names}?` : `Delete ${removed.length} tags?`,
        description: `${removed.length === 1 ? names : names} will come off every conversation and task for everyone here.`,
        confirmLabel: removed.length === 1 ? "Delete tag" : "Delete tags",
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      await saveMessageTags(list);
      toast.success("Tags saved");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the tags.");
    } finally {
      setSaving(false);
    }
  }

  const urgentLabel = rows.find((r) => r.key === "urgent")?.label.trim();
  const resolvedLabel = rows.find((r) => r.key === "resolved")?.label.trim();

  return (
    <Drawer
      open
      onClose={onClose}
      title="Manage tags"
      subtitle="Everyone here uses these tags on conversations and tasks."
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save tags"}
          </button>
        </>
      }
    >
      <ul className="space-y-2">
        {rows.map((r) => {
          const c = TAG_COLORS[r.color];
          return (
            <li key={r.id} className="rounded-xl border border-line bg-surface p-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPicking((p) => (p === r.id ? null : r.id))}
                  className="btn btn-ghost btn-icon btn-sm shrink-0"
                  aria-label={`Colour: ${c.label}`}
                  aria-expanded={picking === r.id}
                  data-tip="Colour"
                >
                  <span className={`w-3.5 h-3.5 rounded-full ${c.dot}`} />
                </button>
                <input
                  value={r.label}
                  onChange={(e) => update(r.id, { label: e.target.value })}
                  maxLength={MAX_TAG_LABEL}
                  placeholder="Tag name"
                  aria-label="Tag name"
                  autoFocus={!r.key && !r.label}
                  className="input flex-1 min-w-0"
                />
                <span className={`hidden sm:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium max-w-28 truncate ${c.className}`}>
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${c.dot}`} />
                  <span className="truncate">{r.label.trim() || "Preview"}</span>
                </span>
                <button
                  type="button"
                  onClick={() => { setRows((rs) => rs.filter((x) => x.id !== r.id)); setError(""); }}
                  className="btn btn-danger-ghost btn-icon btn-sm shrink-0"
                  aria-label={`Delete ${r.label || "tag"}`}
                  data-tip="Delete"
                >
                  <Trash2 />
                </button>
              </div>
              {picking === r.id && (
                <div className="flex flex-wrap gap-1.5 pt-2 pl-1" role="radiogroup" aria-label="Colour">
                  {TAG_COLOR_NAMES.map((name: TagColor) => (
                    <button
                      key={name}
                      type="button"
                      role="radio"
                      aria-checked={r.color === name}
                      aria-label={TAG_COLORS[name].label}
                      data-tip={TAG_COLORS[name].label}
                      onClick={() => { update(r.id, { color: name }); setPicking(null); }}
                      className={`w-7 h-7 rounded-full flex items-center justify-center ${TAG_COLORS[name].className} ${
                        r.color === name ? "ring-2 ring-offset-2 ring-offset-surface ring-fg/40" : ""
                      }`}
                    >
                      {r.color === name ? <Check className="w-3.5 h-3.5" /> : <span className={`w-2.5 h-2.5 rounded-full ${TAG_COLORS[name].dot}`} />}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {rows.length === 0 && (
        <p className="text-[13px] text-fg-muted py-6 text-center">No tags. Add one to start tagging conversations.</p>
      )}

      <button type="button" onClick={add} disabled={rows.length >= MAX_TAGS} className="btn btn-secondary w-full mt-3">
        <Plus /> Add tag
      </button>

      {error && <p className="mt-3 text-[13px] text-ink-rose" role="alert">{error}</p>}

      <p className="field-hint mt-4">
        Renaming keeps a tag on everything it&apos;s already on.
        {urgentLabel && ` "${urgentLabel}" makes a conversation's task high priority.`}
        {resolvedLabel && ` "${resolvedLabel}" moves it to Done.`}
      </p>
    </Drawer>
  );
}
