/**
 * REQ-1258 — the line-name browser story (e2e/line-name) needs an account WITH a phone line, and
 * a story must never buy one (nothing may reach the phone company). This writes a line record
 * straight into the served app's KV, the way the communications int tests seed one: a fictional
 * 555-01xx number, made-up SIDs, sealed with the same secrets key the served backend uses.
 *
 *   KV_PATH=<the served app's KV file> deno run -A --unstable-kv scripts/seed-story-line.ts <userId> <+1NXX55501XX>
 *
 * Prints the line's id. Refuses on the real deploy and for any number outside 555-0100..0199.
 */
import { LineStore } from "@communications/domain/data/line-store/mod.ts";

const [userId, number] = Deno.args;
if (Deno.env.get("DENO_DEPLOY") || Deno.env.get("DENO_DEPLOYMENT_ID")) {
  console.error("seed-story-line: never on the real deploy");
  Deno.exit(2);
}
if (!Deno.env.get("KV_PATH")) {
  console.error("seed-story-line: KV_PATH (the served app's KV file) is required");
  Deno.exit(2);
}
if (!userId || !/^\+1\d{3}55501\d{2}$/.test(number ?? "")) {
  console.error("usage: seed-story-line.ts <userId> <+1NXX55501XX — a fictional number>");
  Deno.exit(2);
}
const tail = number.slice(-4);
const line = await new LineStore().create({
  userId,
  subaccountSid: `ACstory${tail}${Date.now()}`,
  number,
  numberSid: `PNstory${tail}`,
  apiKeySid: "SKstory",
  twimlAppSid: "APstory",
  authToken: "story-token",
  apiKeySecret: "story-secret",
});
console.log(line.id);
