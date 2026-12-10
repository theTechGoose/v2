/**
 * REQ-1229 — document views belong to the account whose document was opened. Found 2026-12-10:
 * GET /views answered anyone, signed in or not, with every account's views. The rule for which
 * views a signed-in account may see: the ones stamped with its userId, and (records written
 * before the stamp existed) the ones on a document it owns.
 */
import { assertEquals } from "#std/assert";
import { ownViews } from "./mod.ts";

const v = (id: string, paperworkId: string, userId?: string) => ({
  id,
  paperworkType: "quote" as const,
  paperworkId,
  viewedAt: "2026-12-10T10:00:00.000Z",
  createdAt: "2026-12-10T10:00:00.000Z",
  ...(userId ? { userId } : {}),
});

Deno.test("REQ-1229 an account sees the views stamped with its id and no one else's", () => {
  const all = [v("1", "qa", "alex"), v("2", "qb", "blair"), v("3", "qa", "alex")];
  assertEquals(ownViews(all, { userId: "alex", ownedIds: new Set() }).map((x) => x.id), ["1", "3"]);
  assertEquals(ownViews(all, { userId: "blair", ownedIds: new Set() }).map((x) => x.id), ["2"]);
  assertEquals(ownViews(all, { userId: "casey", ownedIds: new Set() }), []);
});

Deno.test("REQ-1229 a view written before the stamp belongs to whoever owns its document; a stamp always wins over the document list", () => {
  const all = [v("old-a", "qa"), v("old-b", "qb"), v("stamped-b", "qa", "blair")];
  assertEquals(ownViews(all, { userId: "alex", ownedIds: new Set(["qa"]) }).map((x) => x.id), ["old-a"]);
  assertEquals(
    ownViews(all, { userId: "blair", ownedIds: new Set(["qb"]) }).map((x) => x.id),
    ["old-b", "stamped-b"],
  );
});
