/**
 * REQ-1217 — the top bar's search, on the stores: a name typed without its
 * punctuation still finds the customer ("obrien" → Robert O'Brien, "smith sons"
 * → Smith & Sons Roofing), a skipped middle name and a swapped word order
 * still do, and another account's customers never show.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { GlobalSearch } from "./mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { ChangeOrderStore } from "@paperwork/domain/data/change-order-store/mod.ts";
import { WorkOrderStore } from "@paperwork/domain/data/work-order-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

function fresh() {
  const customers = new CustomerStore();
  return {
    customers,
    flow: new GlobalSearch(
      customers,
      new QuoteStore(),
      new InvoiceStore(),
      new ChangeOrderStore(),
      new WorkOrderStore(),
    ),
  };
}

Deno.test("REQ-1217 global-search integration: a typed name finds the customer without its punctuation, with a word skipped, in any order", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { customers, flow } = fresh();
  await customers.create("u-1", { name: "Robert O'Brien" });
  await customers.create("u-1", { name: "Smith & Sons Roofing" });
  await customers.create("u-1", { name: "Jose Luis Rodriguez" });
  await customers.create("u-1", { name: "Karen Davis" });
  await customers.create("u-2", { name: "Roberta Obrien-Smith" });

  const names = async (q: string) =>
    (await flow.run("u-1", { q, type: "customer" })).map((h) => h.label);

  assertEquals(await names("obrien"), ["Robert O'Brien"]);
  assertEquals(await names("o'brien"), ["Robert O'Brien"]);
  assertEquals(await names("smith sons"), ["Smith & Sons Roofing"]);
  assertEquals(await names("jose rodriguez"), ["Jose Luis Rodriguez"]);
  assertEquals(await names("davis karen"), ["Karen Davis"]);
  assertEquals(await names("karen zzz"), []);
  await resetKv();
});
