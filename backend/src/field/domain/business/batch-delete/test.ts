// REQ-1237 — the client's sheet (12/7/26): "On Batches, they need to have an
// option to delete." What deleting a batch does to each invoice in it: a
// draft goes (its visits can be billed again); an invoice already issued is a
// real invoice and stays.
import { assertEquals } from "#std/assert";
import { splitBatchForDelete } from "./mod.ts";

Deno.test("REQ-1237 splitBatchForDelete: drafts go, every issued invoice stays, in the batch's order", () => {
  const inv = (id: string, status?: string) => ({ id, status });
  const r = splitBatchForDelete([
    inv("a", "draft"),
    inv("b", "sent"),
    inv("c", "paid"),
    inv("d", "draft"),
    inv("e", "void"),
    inv("f", "pending"),
  ]);
  assertEquals(r.drafts.map((i) => i.id), ["a", "d"]);
  assertEquals(r.kept.map((i) => i.id), ["b", "c", "e", "f"]);
});

Deno.test("REQ-1237 splitBatchForDelete: an empty batch has nothing to delete or keep; an invoice with no status is not treated as a draft", () => {
  assertEquals(splitBatchForDelete([]), { drafts: [], kept: [] });
  const odd: { id: string; status?: string }[] = [{ id: "x" }];
  assertEquals(splitBatchForDelete(odd), { drafts: [], kept: odd });
});
