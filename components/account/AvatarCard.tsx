"use client";

import { useState } from "react";
import AvatarEditor from "@/components/ui/AvatarEditor";
import type { Gender } from "@/lib/avatars";
import { updateEmployee } from "@/lib/db/employees";
import { useAuth } from "@/lib/auth-context";
import { findPerson, useTeam } from "@/lib/use-team";
import { useToast } from "@/lib/toast";

/**
 * Your own picture: choose any avatar, or set your gender (optional) and
 * keep the default from the matching set. Saved as you pick, to your own
 * row on the team list.
 */
export default function AvatarCard() {
  const { authUser } = useAuth();
  const team = useTeam();
  const toast = useToast();
  const me = authUser ? findPerson(team, { email: authUser.email }) : undefined;
  const [saving, setSaving] = useState(false);
  // What was just picked, shown at once: the team list catches up a few
  // seconds later, when the change comes back over realtime.
  const [picked, setPicked] = useState<{ avatar?: string; gender?: Gender }>({});
  const avatar = picked.avatar ?? me?.avatar ?? "";
  const gender = picked.gender ?? me?.gender ?? "unspecified";

  if (!authUser) return null;

  async function save(patch: { avatar?: string; gender?: Gender }) {
    if (!me) return;
    setPicked((p) => ({ ...p, ...patch }));
    setSaving(true);
    try {
      // "" clears a pick: back to the default for their gender.
      await updateEmployee(me.id, patch.avatar === "" ? { ...patch, avatar: undefined } : patch);
    } catch (e) {
      setPicked({});
      toast.error(e instanceof Error ? e.message : "Couldn't save your avatar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card">
      <div className="flex items-center gap-4 px-5 py-4">
        <AvatarEditor
          name={authUser.displayName}
          email={authUser.email}
          value={avatar}
          onChange={(id) => save({ avatar: id })}
          gender={gender}
          onGenderChange={(g) => save({ gender: g as Gender })}
          disabled={!me || saving}
          note="Shown to your team across the portal"
        />
        <div className="min-w-0 flex-1">
          <p className="section-title">Your avatar</p>
          <p className="text-[13px] text-fg-muted">
            {me ? "Shown to your team across the portal." : "You aren't on the Users list, so there's no profile to keep an avatar on."}
          </p>
        </div>
      </div>
    </section>
  );
}
