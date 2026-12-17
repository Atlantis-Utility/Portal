"use client";

import { avatarBg, avatarIdFor, avatarSrc } from "@/lib/avatars";
import { findPerson, useTeam } from "@/lib/use-team";

/**
 * A team member's picture (lib/avatars.ts). Give it the person's record
 * fields when you have them; with only a name or email it looks them up on
 * the team list, and anybody not on it still gets a steady neutral face.
 */

const SIZES = { xs: 20, sm: 24, md: 32, lg: 48, xl: 80 } as const;

export default function PersonAvatar({
  name = "",
  email = "",
  avatar,
  gender,
  size = "md",
  className = "",
  tip = true,
}: {
  name?: string;
  email?: string;
  avatar?: string | null;
  gender?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
  tip?: boolean;
}) {
  const team = useTeam();
  const known = avatar === undefined && gender === undefined ? findPerson(team, { email, name }) : undefined;
  const id = avatarIdFor({
    avatar: avatar ?? known?.avatar,
    gender: gender ?? known?.gender,
    email: email || known?.email,
    name,
  });
  const px = SIZES[size];
  return (
    <span
      data-tip={tip && name ? name : undefined}
      className={`shrink-0 inline-flex items-center justify-center rounded-full overflow-hidden select-none ${avatarBg(id)} ${className}`}
      style={{ width: px, height: px }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- small local PNGs; next/image adds nothing here */}
      <img src={avatarSrc(id)} alt={name} className="w-[84%] h-[84%] object-contain" draggable={false} />
    </span>
  );
}
