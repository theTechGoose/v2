/**
 * REQ-1269 — the thread-rename browser story (e2e/thread-rename) needs text threads on a line, and
 * a story must never text anyone (nothing may reach the phone company). This writes the threads
 * straight into the served app's KV, the way the communications int tests seed them: one thread per
 * fictional 555-01xx number, on the line seeded by seed-story-line.ts.
 *
 *   KV_PATH=<the served app's KV file> deno run -A --unstable-kv scripts/seed-story-threads.ts <+1NXX55501XX line> <+1NXX55501XX peer>…
 *
 * Prints each thread's id, one per line. Refuses on the real deploy and for any number outside
 * 555-0100..0199.
 */
import { ThreadStore } from "@communications/domain/data/thread-store/mod.ts";

const [line, ...peers] = Deno.args;
const FICTIONAL = /^\+1\d{3}55501\d{2}$/;
if (Deno.env.get("DENO_DEPLOY") || Deno.env.get("DENO_DEPLOYMENT_ID")) {
  console.error("seed-story-threads: never on the real deploy");
  Deno.exit(2);
}
if (!Deno.env.get("KV_PATH")) {
  console.error("seed-story-threads: KV_PATH (the served app's KV file) is required");
  Deno.exit(2);
}
if (!FICTIONAL.test(line ?? "") || !peers.length || !peers.every((p) => FICTIONAL.test(p))) {
  console.error("usage: seed-story-threads.ts <+1NXX55501XX line> <+1NXX55501XX peer>… — fictional numbers only");
  Deno.exit(2);
}
const store = new ThreadStore();
for (const [i, peer] of peers.entries()) {
  const at = new Date(Date.now() - i * 60_000).toISOString();
  const t = await store.touch({ line, peer, at, preview: `Story text ${i + 1}`, unread: true });
  console.log(t.id);
}
