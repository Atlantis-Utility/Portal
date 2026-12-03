import "server-only";

// Phone setup shares the Phone system area's access rule (lib/pbx/guard.ts).
export { requireSystem as requirePhoneSetup, accountChoices, refuse } from "@/lib/pbx/guard";
