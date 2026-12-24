import "server-only";
import type { Reach } from "@/lib/ai/assistant";

/**
 * How the assistant reaches the portal's own routes as the person asking:
 * their sign-in cookie, or the ERP's service headers (lib/service-token.ts).
 */
export function reachOf(req: Request): Reach {
  const headers: Record<string, string> = {};
  const acting = req.headers.get("x-acting-as");
  if (acting) {
    headers["x-acting-as"] = acting;
    headers.authorization = req.headers.get("authorization") ?? "";
  } else {
    const cookie = req.headers.get("cookie");
    if (cookie) headers.cookie = cookie;
  }
  return { origin: new URL(req.url).origin, headers };
}
