/**
 * REQ-1222 — "It takes a lot of of the steps to get to the invoice with the
 * QR code." (client issue sheet, 12/2/2026). The owner's detail draws the pay
 * QR from the same generator the print PDF uses: one matrix, exposed as rows
 * of "1"/"0", and the print PDF's own drawing reads the same rows.
 */
import { assert, assertEquals } from "#std/assert";
import { qrcode } from "#qrcode";
import { payUrlFor, qrRows } from "./mod.ts";

Deno.test("REQ-1222 qrRows is the print PDF generator's matrix, row by row", () => {
  const url = "https://documonster.com/i/abc-123";
  const m = qrcode(url) as boolean[][];
  const rows = qrRows(url);
  assertEquals(rows.length, m.length);
  assertEquals(rows.map((r) => r.length), m.map((r) => r.length));
  assertEquals(rows, m.map((r) => r.map((c) => (c ? "1" : "0")).join("")));
  assert(rows.every((r) => /^[01]+$/.test(r)));
});

Deno.test("REQ-1222 the QR points at the customer's pay page for that invoice", () => {
  assertEquals(
    payUrlFor("https://documonster.com", "abc-123"),
    "https://documonster.com/i/abc-123",
  );
});
