/**
 * REQ-1283 — Raphael (2026-12-15): "can you make it so that if a reference
 * number is entered twice for a payment it rejects and shows a pop up that
 * that payment already exists".
 *
 * The pop-up itself: a modal alert naming the reference and the payment that
 * already has it, one solid OK. (Typing a repeated reference into the real
 * forms runs in a browser: e2e/payment-duplicate-reference.)
 */
import { assert, assertEquals } from "@std/assert";
import { DOMParser, type Element } from "@b-fuze/deno-dom";
import { renderToString } from "preact-render-to-string";
import DuplicatePaymentDialog from "../components/DuplicatePaymentDialog.tsx";
import {
  duplicateFromError,
  duplicateFromResponse,
} from "./duplicate-payment.ts";
import { ApiError } from "./api.ts";
import { tFor } from "./i18n.ts";
import {
  type DuplicatePayment,
  duplicateReferenceBody,
} from "../../shared/documents/payment-reference.ts";

const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html")!;

const existing: DuplicatePayment = {
  paymentId: "p1",
  invoiceId: "i1",
  invoiceNumber: "INV-001",
  customerName: "Ana Torres",
  amountCents: 6500,
  method: "zelle",
  receivedAt: "2026-12-11",
  reference: "ZL-88213",
};

Deno.test("REQ-1283: the pop-up is a modal alert titled 'This payment already exists' that names the reference and the payment that has it, with one solid OK", () => {
  const doc = parse(renderToString(
    <DuplicatePaymentDialog lang="en" existing={existing} onClose={() => {}} />,
  ));
  const dialog = doc.querySelector("[data-cy=dup-payment-dialog]") as Element;
  assert(dialog, "the dialog renders");
  assertEquals(dialog.getAttribute("role"), "alertdialog");
  assertEquals(dialog.getAttribute("aria-modal"), "true");
  const title = doc.querySelector("[data-cy=dup-payment-title]") as Element;
  assertEquals(title.textContent.trim(), "This payment already exists");
  assertEquals(
    dialog.getAttribute("aria-labelledby"),
    title.getAttribute("id"),
  );
  assertEquals(
    (doc.querySelector("[data-cy=dup-payment-ref]") as Element).textContent
      .trim(),
    "ZL-88213",
  );
  const detail =
    (doc.querySelector("[data-cy=dup-payment-detail]") as Element).textContent;
  for (
    const part of [
      "$65.00",
      "Zelle",
      "December 11, 2026",
      "INV-001",
      "Ana Torres",
    ]
  ) {
    assert(detail.includes(part), `the details name ${part}: ${detail}`);
  }
  assert(
    !doc.querySelector("[data-cy=dup-payment-reversed]"),
    "not charged back: no such line",
  );
  assert(dialog.textContent.includes(tFor("en", "duplicatePayment.note")));
  const buttons = [...dialog.querySelectorAll("button")] as Element[];
  assertEquals(buttons.length, 1, "one way out, no 'record anyway'");
  assertEquals(buttons[0].getAttribute("data-cy"), "dup-payment-ok");
  assertEquals(buttons[0].textContent.trim(), "OK");
  assert(
    /background:\s*var\(--brand-green/.test(
      buttons[0].getAttribute("style") ?? "",
    ),
    "OK is the solid primary",
  );
});

Deno.test("REQ-1283: the pop-up in Spanish", () => {
  const doc = parse(renderToString(
    <DuplicatePaymentDialog lang="es" existing={existing} onClose={() => {}} />,
  ));
  const dialog = doc.querySelector("[data-cy=dup-payment-dialog]") as Element;
  assertEquals(
    (doc.querySelector("[data-cy=dup-payment-title]") as Element).textContent
      .trim(),
    "Este pago ya existe",
  );
  assert(
    dialog.textContent.includes("11 de diciembre de 2026"),
    dialog.textContent,
  );
  assert(dialog.textContent.includes(tFor("es", "duplicatePayment.note")));
  assert(!dialog.textContent.includes("already"), "no English left in it");
});

Deno.test("REQ-1283: a charged-back payment says so; a payment with no invoice number or customer still renders", () => {
  const doc = parse(renderToString(
    <DuplicatePaymentDialog
      lang="en"
      existing={{
        paymentId: "p2",
        invoiceId: "i2",
        amountCents: 120000,
        method: "check",
        receivedAt: "2026-12-01T17:00:00.000Z",
        reference: "777",
        reversed: true,
      }}
      onClose={() => {}}
    />,
  ));
  const reversed = doc.querySelector(
    "[data-cy=dup-payment-reversed]",
  ) as Element;
  assert(reversed, "the charged-back line");
  assertEquals(
    reversed.textContent.trim(),
    tFor("en", "duplicatePayment.reversed"),
  );
  const detail =
    (doc.querySelector("[data-cy=dup-payment-detail]") as Element).textContent;
  assert(detail.includes("$1,200.00") && detail.includes("Check"), detail);
  assert(!detail.includes("undefined"), detail);
});

Deno.test("REQ-1283: the refusal is read out of an API error and out of a fetch answer; any other failure is not one", async () => {
  const body = duplicateReferenceBody(existing);
  assertEquals(duplicateFromError(new ApiError(409, body)), existing);
  assertEquals(
    duplicateFromError(new ApiError(409, { ok: false, error: "overpayment" })),
    null,
  );
  assertEquals(duplicateFromError(new Error("offline")), null);
  const json = (b: unknown, status: number) =>
    new Response(JSON.stringify(b), {
      status,
      headers: { "content-type": "application/json" },
    });
  assertEquals(await duplicateFromResponse(json(body, 409)), existing);
  assertEquals(
    await duplicateFromResponse(
      json({ ok: false, reason: "no_payment_intent" }, 409),
    ),
    null,
  );
  assertEquals(
    await duplicateFromResponse(new Response("oops", { status: 500 })),
    null,
  );
  assertEquals(await duplicateFromResponse(json({ ok: true }, 200)), null);
});
