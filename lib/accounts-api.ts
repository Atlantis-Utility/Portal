import "server-only";
import { NextResponse } from "next/server";
import { ApiAuthError } from "@/lib/api-auth";
import { AccountError } from "@/lib/accounts";
import { getErrorMessage } from "@/lib/utils";

/** The answer for a failed Accounts request. */
export function refuse(err: unknown) {
  if (err instanceof ApiAuthError || err instanceof AccountError) return NextResponse.json({ error: err.message }, { status: err.status });
  const message = getErrorMessage(err, "Something went wrong");
  if (/accounts|staff_view_as/.test(message) && /does not exist|schema cache/.test(message)) {
    return NextResponse.json({ error: "Run supabase/migration-accounts.sql first.", code: "migration_missing" }, { status: 503 });
  }
  console.error("[accounts]", message);
  return NextResponse.json({ error: message }, { status: 500 });
}
