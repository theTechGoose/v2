/**
 * REQ-1270 — texts on a thread read back in the order they were stored, even
 * when several are stored within one millisecond. (The thread index sorted by
 * the creation millisecond and then by a random id, so two such texts swapped
 * half the time — the cause of REQ-899's intermittent red, 2026-12-11.)
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { freshLine, LINE, PEER, stores } from "@communications/domain/coordinators/_test-support/mod.ts";

Deno.test("REQ-1270 text store int: 200 texts stored back to back on one thread list in the order they were stored", async () => {
  const { restore } = await freshLine();
  try {
    const s = await stores();
    const bodies = Array.from({ length: 200 }, (_, i) => `text ${i}`);
    const made: string[] = [];
    for (const body of bodies) {
      const m = await s.texts.create({
        threadId: "th_order",
        line: LINE,
        peer: PEER,
        direction: "inbound",
        body,
        mediaUrls: [],
        status: "received",
      });
      made.push(m.createdAt);
    }
    assertEquals((await s.texts.listByThread("th_order")).map((t) => t.body), bodies);
    // each text's own timestamp is later than the one before it
    assertEquals(made.every((at, i) => i === 0 || at > made[i - 1]), true);
  } finally {
    await restore();
  }
});
