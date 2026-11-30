// Fails if code acts on a hard-coded RingLogix domain instead of the
// request's account (docs/PORTAL-PLAN.md, lib/tenancy.ts).
//
// ourDomain() is Atlantis's own domain. Anywhere a request or a background
// job uses it, a customer would be shown - or would send from - Atlantis's
// phone system. Only lib/ringlogix.ts (the API token) and lib/tenancy.ts may
// name it. Run by `npm run lint`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = process.cwd();
const ALLOWED = new Set(["lib/ringlogix.ts", "lib/tenancy.ts"]);
const SKIP = new Set(["node_modules", ".next", ".git", "scripts", "supabase", "public"]);

const offenders = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { walk(path); continue; }
    if (!/\.(ts|tsx|js|mjs)$/.test(name)) continue;
    const rel = relative(ROOT, path).split(sep).join("/");
    if (ALLOWED.has(rel)) continue;
    readFileSync(path, "utf8").split(/\r?\n/).forEach((line, i) => {
      if (/\bourDomain\s*\(/.test(line) && !/^\s*(\/\/|\*)/.test(line)) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
}
walk(ROOT);

if (offenders.length) {
  console.error("Hard-coded RingLogix domain (use tenantDomain() / the actor's domain / the row's account instead):");
  for (const o of offenders) console.error("  " + o);
  process.exit(1);
}
console.log("tenancy check: ok");
