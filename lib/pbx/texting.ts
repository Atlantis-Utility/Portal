import "server-only";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, pbxWrite, readList } from "./write";

/**
 * Texting numbers: which person or queue each SMS-enabled number belongs
 * to (the Messages inbox it lands in). PUT /smsnumbers/{n} {application,
 * dest} answers 202 (verified 2026-12-03 with a no-op on Atlantis).
 */

export interface SmsNumber {
  number: string;
  application: string;
  dest: string;
  carrier: string;
  mms: boolean;
}

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

function toSms(x: Raw): SmsNumber {
  return { number: s(x.number), application: s(x.application), dest: s(x.dest), carrier: s(x.carrier), mms: x["mms-capable"] === true || x["mms-capable"] === "yes" };
}

export async function listSms(domain: string): Promise<SmsNumber[]> {
  const rows = await readList("smsnumber", `/domains/${enc(domain)}/smsnumbers`);
  return rows.map(toSms).sort((a, b) => a.number.localeCompare(b.number));
}

export async function assignSms(ctx: SystemCtx, number: string, to: { application: "user" | "callqueue"; dest: string }): Promise<SmsNumber> {
  const n = s(number).replace(/\D/g, "");
  if (to.application !== "user" && to.application !== "callqueue") throw new PbxError("A text number goes to a person or a queue.");
  if (!/^\d{2,6}$/.test(s(to.dest))) throw new PbxError("Pick who gets the texts.");
  const find = async () => (await listSms(ctx.domain)).find((x) => x.number === n) ?? null;
  const after = await pbxWrite(ctx, {
    resource: "smsnumber",
    key: n,
    action: "update",
    summary: `Texts to ${n} now go to ${to.application === "callqueue" ? "queue" : "extension"} ${to.dest}`,
    read: async () => {
      const x = await find();
      if (!x) throw new PbxError(`${n} isn't a texting number here.`, 404);
      return x;
    },
    write: () => core("PUT", `/domains/${enc(ctx.domain)}/smsnumbers/${enc(n)}`, { application: to.application, dest: to.dest }),
    check: (x) => x.application === to.application && x.dest === to.dest,
  });
  return after;
}
