import {
  LayoutGrid, Users, Phone, ScrollText, Hash, CalendarClock, Network, ListOrdered, ParkingSquare,
  Music, MessageSquareText, Settings2, History, Sparkles,
} from "lucide-react";

/** The Phone system's sections, grouped as the rail shows them. */
export interface PbxSection { href: string; label: string; icon: React.ElementType }

export const PBX_GROUPS: Array<{ label: string; items: PbxSection[] }> = [
  {
    label: "At a glance",
    items: [
      { href: "/phone-system", label: "Overview", icon: LayoutGrid },
      { href: "/phone-system/calls", label: "Call history", icon: History },
      { href: "/phone-system/assistant", label: "Assistant", icon: Sparkles },
    ],
  },
  {
    label: "People & devices",
    items: [
      { href: "/phone-system/users", label: "Users", icon: Users },
      { href: "/phone-system/phones", label: "Phones", icon: Phone },
    ],
  },
  {
    label: "Call routing",
    items: [
      { href: "/phone-system/numbers", label: "Numbers", icon: Hash },
      { href: "/phone-system/timeframes", label: "Timeframes", icon: CalendarClock },
      { href: "/phone-system/attendants", label: "Menus", icon: Network },
      { href: "/phone-system/queues", label: "Queues", icon: ListOrdered },
      { href: "/phone-system/park", label: "Park & paging", icon: ParkingSquare },
    ],
  },
  {
    label: "Media & texting",
    items: [
      { href: "/phone-system/audio", label: "Greetings & hold music", icon: Music },
      { href: "/phone-system/texting", label: "Texting", icon: MessageSquareText },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/phone-system/settings", label: "Settings", icon: Settings2 },
      { href: "/phone-system/changes", label: "Change log", icon: ScrollText },
    ],
  },
];

export const PBX_SECTIONS = PBX_GROUPS.flatMap((g) => g.items);

/** The section a path belongs to (the longest matching href). */
export function sectionFor(pathname: string): PbxSection | undefined {
  return PBX_SECTIONS
    .filter((s) => pathname === s.href || pathname.startsWith(`${s.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
}
