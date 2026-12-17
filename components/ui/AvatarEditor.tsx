"use client";

import { useState } from "react";
import { Pencil, X, Smile } from "lucide-react";
import Overlay from "@/components/ui/Overlay";
import Select from "@/components/ui/Select";
import PersonAvatar from "@/components/ui/PersonAvatar";
import AvatarPicker from "@/components/ui/AvatarPicker";
import { GENDER_OPTIONS, avatarIdFor } from "@/lib/avatars";

/**
 * The one way to change an avatar anywhere in the portal: your own (My
 * Account), a teammate's (Edit Profile) and a contact's. The face carries a
 * pencil badge; clicking it (or the optional "Change avatar" button) opens
 * the same dialog everywhere, with the gender choice in it where the
 * default depends on one. Picks apply as they're clicked; the caller
 * decides whether that saves at once or with its form.
 */
export default function AvatarEditor({
  name,
  email = "",
  value,
  onChange,
  gender,
  onGenderChange,
  seed,
  size = "lg",
  withButton = false,
  disabled = false,
  note,
  footnote = "Saved as you pick",
}: {
  name: string;
  email?: string;
  /** The stored pick ("" = none yet, the default shows). */
  value: string;
  onChange: (id: string) => void;
  /** People only: their gender picks the default set. Omit for contacts. */
  gender?: string;
  onGenderChange?: (g: string) => void;
  /** What the default is chosen from when there's no email (a contact's key). */
  seed?: string;
  size?: "md" | "lg" | "xl";
  /** Also show a "Change avatar" button beside the face. */
  withButton?: boolean;
  disabled?: boolean;
  /** A line under the title in the dialog, e.g. who else sees it. */
  note?: string;
  /** The dialog footer's reassurance, e.g. when a form saves it later. */
  footnote?: string;
}) {
  const [open, setOpen] = useState(false);
  const key = email || seed || name;
  const shown = avatarIdFor({ avatar: value, gender: gender ?? "", email: key, name });
  const badge = size === "md" ? "w-4 h-4 [&_svg]:w-2 [&_svg]:h-2" : "w-6 h-6 [&_svg]:w-3 [&_svg]:h-3";

  return (
    <>
      <span className="inline-flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={disabled}
          data-tip={disabled ? undefined : "Change avatar"}
          aria-label={`Change ${name ? `${name}'s` : "the"} avatar`}
          className="relative shrink-0 rounded-full group disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        >
          <PersonAvatar avatar={shown} gender="" name={name} size={size} tip={false} className="ring-2 ring-line group-hover:ring-line-strong transition-shadow" />
          {!disabled && (
            <span className={`absolute -bottom-0.5 -right-0.5 rounded-full bg-surface ring-1 ring-line shadow-sm flex items-center justify-center text-fg-muted group-hover:text-brand-strong transition-colors ${badge}`}>
              <Pencil />
            </span>
          )}
        </button>
        {withButton && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)} disabled={disabled}>
            Change avatar
          </button>
        )}
      </span>

      {open && (
        <Overlay onDismiss={() => setOpen(false)} className="fixed inset-0 z-[60] bg-black/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div role="dialog" aria-modal="true" aria-label="Choose an avatar" className="relative w-full sm:max-w-lg max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-line bg-surface shadow-xl overflow-hidden">
            <div className="flex items-center gap-3 px-5 py-4 border-b border-line">
              <PersonAvatar avatar={shown} gender="" name={name} size="md" tip={false} />
              <div className="min-w-0">
                <p className="font-display text-[15px] font-bold text-fg leading-tight">Choose an avatar</p>
                <p className="text-xs text-fg-subtle truncate">{note ?? (name ? `For ${name}` : "Pick any face")}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="btn btn-ghost btn-sm btn-icon ml-auto" aria-label="Close" data-tip="Close"><X /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {onGenderChange && (
                <div className="max-w-60">
                  <label className="field-label">Gender</label>
                  <Select value={gender || "unspecified"} onChange={(v) => onGenderChange(v)} options={GENDER_OPTIONS} />
                  <span className="field-hint">Optional. Only used to pick the default avatar.</span>
                </div>
              )}
              <AvatarPicker value={value} onChange={onChange} gender={gender ?? ""} email={key} />
            </div>
            <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-line">
              <p className="text-xs text-fg-subtle flex items-center gap-1.5"><Smile className="w-3.5 h-3.5" />{footnote}</p>
              <button type="button" onClick={() => setOpen(false)} className="btn btn-primary btn-sm">Done</button>
            </div>
          </div>
        </Overlay>
      )}
    </>
  );
}
