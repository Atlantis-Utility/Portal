import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { listPark } from "@/lib/pbx/queues";
import { listUsers } from "@/lib/pbx/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Park spots, who's parked in each, and the paging extensions. RingLogix's
 * API has no paging-group resource, so paging is listed, not edited.
 */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const [spots, users] = await Promise.all([listPark(ctx.domain), listUsers(ctx.domain)]);
    const paging = users.filter((u) => /pag(e|ing)|intercom|overhead/i.test(`${u.firstName} ${u.lastName}`)).map((u) => ({ user: u.user, name: u.name }));
    return NextResponse.json({ spots, paging });
  } catch (err) {
    return refuse(err);
  }
}
