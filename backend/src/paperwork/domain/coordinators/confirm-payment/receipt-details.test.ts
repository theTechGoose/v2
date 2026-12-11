/**
 * REQ-1259 — Raphael, 2026-12-11: "my friend paid 30 on venmo with reference
 * number 56 and the payment reciept i got via email says nothing about the
 * payment method or reference number".
 *
 * The receipt email ("Receipt for INV-001") said "We've recorded your payment
 * of $30 (ref 56)" — the method was only inside the attached PDF. It now
 * carries the Payment details block: method, reference number, amount, the
 * day received.
 */
import { assert, assertEquals } from "#std/assert";
import { renderReceiptHtml } from "./mod.ts";

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

const base = {
  invoice: { id: "inv-1259", number: "INV-001" },
  customer: { name: "Frank Friend" },
  businessName: "A2Z Landscape",
  amount: 3000,
  receivedAt: "2026-12-11T21:32:00.000Z",
};

Deno.test("REQ-1259 receipt email: $30 by Venmo, reference 56 — the email names the payment method and the reference number", () => {
  const html = renderReceiptHtml({
    ...base,
    intent: { method: "venmo", reference: "56" },
    lang: "en",
  });
  const t = text(html);
  assert(html.includes("data-payment-details"), "the Payment details block");
  assert(t.includes("Payment method Venmo"), t);
  assert(t.includes("Reference number 56"), t);
  assert(t.includes("Amount $30.00"), t);
  assert(t.includes("Date received December 11, 2026"), t);
});

Deno.test("REQ-1259 receipt email: no reference recorded — the method still shows, no empty Reference number row", () => {
  const html = renderReceiptHtml({
    ...base,
    intent: { method: "check" },
    lang: "en",
  });
  const t = text(html);
  assert(t.includes("Payment method Check"), t);
  assertEquals(t.includes("Reference number"), false, t);
});

Deno.test("REQ-1259 receipt email in Spanish: Método de pago, Número de referencia", () => {
  const html = renderReceiptHtml({
    ...base,
    intent: { method: "zelle", reference: "ZL-56" },
    lang: "es",
  });
  const t = text(html);
  assert(t.includes("Método de pago Zelle"), t);
  assert(t.includes("Número de referencia ZL-56"), t);
  assert(t.includes("11 de diciembre de 2026"), t);
});
