import { NextResponse } from "next/server";

export const runtime = "nodejs";

/** The public repository whose releases hold the desktop installers (desktop/README.md). */
const RELEASES = "https://api.github.com/repos/Atlantis-Utility/portal-desktop/releases/latest";

interface Asset { name: string; browser_download_url: string; size: number }

/**
 * The newest desktop installers for the Get the app page: a link per
 * platform, or null while there is no release yet. GitHub is asked at most
 * every 10 minutes (its unsigned limit is 60 an hour per server).
 */
export async function GET() {
  try {
    const res = await fetch(RELEASES, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "atlantis-portal" },
      next: { revalidate: 600 },
    });
    if (!res.ok) return NextResponse.json({ version: null, windows: null, mac: null });
    const rel = (await res.json()) as { tag_name?: string; assets?: Asset[] };
    const pick = (re: RegExp) => {
      const a = (rel.assets ?? []).find((x) => re.test(x.name) && !x.name.endsWith(".blockmap"));
      return a ? { url: a.browser_download_url, sizeMb: Math.round(a.size / 1048576) } : null;
    };
    return NextResponse.json({
      version: (rel.tag_name ?? "").replace(/^v/, "") || null,
      windows: pick(/\.exe$/i),
      mac: pick(/\.dmg$/i),
    });
  } catch {
    return NextResponse.json({ version: null, windows: null, mac: null });
  }
}
