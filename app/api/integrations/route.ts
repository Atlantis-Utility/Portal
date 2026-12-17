import { NextRequest, NextResponse } from "next/server";
import { requirePageAccess } from "@/lib/api-auth";
import { appOrigin } from "@/lib/app-origin";
import { providerById } from "@/lib/integrations/catalog";
import { insertIntegration, listIntegrations, sealSecret } from "@/lib/integrations/store";
import { newHookToken } from "@/lib/integrations/crypto";
import { prepareSecret } from "@/lib/integrations/providers";
import { PAGE, refuse, splitValues } from "@/lib/integrations/api";
import { recordEvent } from "@/lib/portal-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const actor = await requirePageAccess(PAGE);
    return NextResponse.json({ integrations: await listIntegrations(actor.accountId) });
  } catch (err) {
    return refuse(err);
  }
}

/**
 * Connects something new. For an incoming webhook the answer carries its
 * URL - the only time it is ever shown, since only its hash is kept.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await requirePageAccess(PAGE);
    const body = (await req.json().catch(() => ({}))) as { provider?: string; name?: string; values?: Record<string, unknown> };
    const provider = providerById(String(body.provider ?? ""));
    if (!provider?.available) return NextResponse.json({ error: "That integration isn't available yet." }, { status: 400 });
    if (provider.personal) return NextResponse.json({ error: "Each person connects that one for themselves." }, { status: 400 });

    const split = splitValues(provider, body.values ?? {}, { config: {}, secret: {} });
    const { config } = split;
    const secret = await prepareSecret(provider.id, config, split.secret);
    // Incoming webhooks and WhatsApp each get a private URL; only its hash is kept.
    const hook = provider.id === "webhook_in" || provider.id === "whatsapp" ? newHookToken() : null;

    const row = await insertIntegration({
      accountId: actor.accountId,
      provider: provider.id,
      name: String(body.name ?? "").trim().slice(0, 80) || provider.label,
      config,
      secret: sealSecret(secret),
      hookTokenHash: hook?.hash,
      createdByName: actor.name || actor.email,
      createdByEmail: actor.email,
    });
    console.log(`[integrations] ${actor.email} connected ${provider.id} (${row.id})`);
    await recordEvent({ accountId: actor.accountId, kind: "integration.added", title: `${row.name || provider.label} was connected`, detail: provider.label, actor: { email: actor.email, name: actor.name }, href: "/integrations" });
    return NextResponse.json(
      { id: row.id, hookUrl: hook ? `${appOrigin(req)}${provider.id === "whatsapp" ? "/api/whatsapp/hook/" : "/api/hooks/"}${hook.token}` : null },
      { status: 201 },
    );
  } catch (err) {
    return refuse(err);
  }
}
