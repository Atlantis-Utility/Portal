"use client";

import { Check } from "lucide-react";
import { AVATAR_SETS, avatarBg, avatarIdFor, avatarSrc, isAvatarId } from "@/lib/avatars";

/**
 * A grid of every avatar to pick from. `value` is the stored pick ("" for
 * none yet); with none, the default the person currently shows is marked,
 * and "Use the default" clears a pick.
 */
export default function AvatarPicker({
  value,
  onChange,
  gender,
  email,
}: {
  value: string;
  onChange: (id: string) => void;
  gender?: string;
  email?: string;
}) {
  const shown = avatarIdFor({ avatar: value, gender, email });
  return (
    <div>
      <div className="grid grid-cols-6 sm:grid-cols-8 gap-2" role="radiogroup" aria-label="Avatar">
        {AVATAR_SETS.flatMap((s) => s.ids).map((id) => {
          const on = id === shown;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`Avatar ${id}`}
              onClick={() => onChange(id)}
              className={`relative rounded-full transition-transform hover:scale-105 ${
                on ? "ring-[3px] ring-brand ring-offset-2 ring-offset-surface" : "ring-1 ring-line hover:ring-line-strong"
              }`}
            >
              <span className={`flex items-center justify-center w-full aspect-square rounded-full ${avatarBg(id)}`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- local PNG */}
                <img src={avatarSrc(id)} alt="" className="w-[84%] h-[84%] object-contain" loading="lazy" draggable={false} />
              </span>
              {on && (
                <span className="absolute -bottom-0.5 -right-0.5 w-4.5 h-4.5 rounded-full bg-brand text-white flex items-center justify-center ring-2 ring-surface">
                  <Check className="w-3 h-3" strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="field-hint">
        {isAvatarId(value) ? (
          <button type="button" className="text-brand-strong font-semibold hover:underline" onClick={() => onChange("")}>
            Use the default instead
          </button>
        ) : (
          "Showing the default. Pick any face to use it instead."
        )}
      </p>
    </div>
  );
}
