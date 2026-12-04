import { NextResponse } from "next/server";
import { logChange } from "@/lib/pbx/changes";
import { listDeskPhones, replaceDeskPhone, retireDeskPhone, setupExtension, setupOptions, yealinkModels, type NewPerson } from "@/lib/provisioning";
import { accountChoices, refuse, requirePhoneSetup } from "./guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The desk phones on one phone system (?account=, default Atlantis's), plus everything the form offers. */
export async function GET(req: Request) {
  try {
    const actor = await requirePhoneSetup(new URL(req.url).searchParams.get("account"));
    const [phones, models, { people, ...options }, accounts] = await Promise.all([
      listDeskPhones(actor.domain),
      yealinkModels(),
      setupOptions(actor.domain),
      accountChoices(),
    ]);
    return NextResponse.json({ account: { id: actor.accountId, name: actor.accountName }, accounts, phones, models: models.map((m) => m.model), extensions: people, ...options });
  } catch (err) {
    return refuse(err);
  }
}

/**
 * Sets up one person and/or phone in a single go:
 * { accountId?, extension, person?: NewPerson, phone?: { mac, model, serial?, keys?, parks? } }
 * or replaces a phone with a new one set up the same:
 * { accountId?, replace: { oldMac, mac, model?, serial? } }.
 * Either everything is done or nothing is.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      accountId?: string;
      extension?: string;
      person?: NewPerson;
      phone?: { mac?: string; model?: string; serial?: string; keys?: string[]; parks?: string[] };
      replace?: { oldMac?: string; mac?: string; model?: string; serial?: string; takeOver?: boolean; retireOld?: boolean };
    };
    const actor = await requirePhoneSetup(body.accountId);
    if (body.replace) {
      const r = body.replace;
      const pretty = (m: string) => m.toUpperCase().match(/.{2}/g)?.join(":") ?? m;
      const oldMac = String(r.oldMac ?? "").toLowerCase().replace(/[^0-9a-f]/g, "");
      const { movedFrom, ...result } = await replaceDeskPhone(actor.domain, { oldMac, mac: String(r.mac ?? ""), model: String(r.model ?? ""), serial: String(r.serial ?? ""), by: actor.by, takeOver: Boolean(r.takeOver) });
      const mac = result.phone?.mac ?? "";
      // Logged in the order made, so undoing from the newest down puts it all back.
      if (movedFrom) {
        await logChange(actor, { resource: "phone", key: mac, action: "delete", summary: `Took the phone ${pretty(mac)} off extension ${movedFrom.extension} to use it for ${result.extension}`, before: movedFrom });
      }
      await logChange(actor, { resource: "replace", key: mac, action: "create", summary: `Set up ${pretty(mac)} to replace the phone on extension ${result.extension}`, after: { mac, oldMac, extension: result.extension } });
      if (r.retireOld) {
        try {
          const snap = await retireDeskPhone(actor.domain, oldMac);
          await logChange(actor, { resource: "retire", key: snap.mac, action: "delete", summary: `Retired the old phone ${pretty(snap.mac)} (extension ${snap.extension})`, before: snap });
          result.steps = result.steps.filter((s) => !s.startsWith("The old phone stays")).concat(`Retired the old phone ${pretty(oldMac)}`);
        } catch (err) {
          result.steps.push(`The old phone ${pretty(oldMac)} couldn't be retired yet (${(err as Error).message}); retire it from the list`);
        }
      }
      return NextResponse.json(result);
    }
    const result = await setupExtension(actor.domain, {
      extension: String(body.extension ?? ""),
      person: body.person ? { ...body.person, voicemail: Boolean(body.person.voicemail), voicemailToEmail: Boolean(body.person.voicemailToEmail) } : undefined,
      phone: body.phone ? { mac: String(body.phone.mac ?? ""), model: String(body.phone.model ?? ""), serial: String(body.phone.serial ?? ""), keys: Array.isArray(body.phone.keys) ? body.phone.keys.map(String) : [], parks: Array.isArray(body.phone.parks) ? body.phone.parks.map(String) : [] } : undefined,
      by: actor.by,
    });
    await logChange(actor, {
      resource: "setup",
      key: result.extension,
      action: "create",
      summary: result.created ? `Set up extension ${result.extension}${result.phone ? " with a desk phone" : ""}` : `Added a desk phone to extension ${result.extension}`,
      after: { extension: result.extension, created: result.created, mac: result.phone?.mac ?? null },
    });
    return NextResponse.json(result);
  } catch (err) {
    return refuse(err);
  }
}
