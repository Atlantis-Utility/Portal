import { NextResponse } from "next/server";
import { accountChoices, refuse } from "@/lib/pbx/guard";
import { requireServiceStaff } from "@/lib/pbx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Customers with a phone system, for the ERP's picker. */
export async function GET(req: Request) {
  try {
    await requireServiceStaff(req);
    return NextResponse.json({ accounts: await accountChoices() });
  } catch (err) {
    return refuse(err);
  }
}
