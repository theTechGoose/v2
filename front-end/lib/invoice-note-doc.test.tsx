/**
 * REQ-1177 — Raphael, 2026-11-30: "allow me to add a description to any
 * invoice optionally." The customer's page (/i) shows the invoice's own
 * description (`note`) as a paragraph under the title — on a standalone
 * invoice, on one drawn from a quote (next to the quote's job details) and on
 * a repeat-visit batch — in the page's language, and nothing when the invoice
 * has none.
 *
 * Renders the real /i/[id] route over a stubbed in-process backend
 * (globalThis.__backendFetch, the same hook Deno Deploy uses).
 */
import { assert, assertEquals } from "@std/assert";
import { DOMParser, type Element } from "@b-fuze/deno-dom";
import { renderToString } from "preact-render-to-string";
import type { VNode } from "preact";
import PublicInvoice from "../routes/i/[id].tsx";

type Json = Record<string, unknown>;

const contractor = {
  name: "Deb Kowalski",
  businessName: "Sparkle Home Cleaning",
  email: "deb@example.com",
  commsLanguage: "en",
};

async function renderInvoice(
  body: Json,
  lang: "en" | "es" = "en",
): Promise<Element> {
  (globalThis as { __backendFetch?: unknown }).__backendFetch = () =>
    new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json" },
    });
  try {
    const page = PublicInvoice as unknown as (
      ctx: unknown,
    ) => Promise<VNode>;
    const vnode = await page({
      params: { id: String(body.id) },
      req: new Request(`http://localhost/i/${body.id}?lang=${lang}`),
      state: {},
    });
    const html = renderToString(vnode);
    const doc = new DOMParser().parseFromString(html, "text/html")!;
    const article = doc.querySelector("[data-cy=invoice-doc]");
    assert(article, "the invoice document rendered");
    return article as Element;
  } finally {
    delete (globalThis as { __backendFetch?: unknown }).__backendFetch;
  }
}

const base: Json = {
  number: "INV-002",
  version: 1,
  state: "sent",
  status: "sent",
  contractor,
  customer: { name: "Maria Lopez", email: "maria@example.com" },
};

const standalone: Json = {
  ...base,
  id: "inv-note-standalone",
  amount: 80_00,
  jobDetails: {
    jobName: "Mowing",
    lineItems: [{ description: "Mowing", quantity: 1, unit: "", price: 80_00 }],
  },
};

const quoteDrawn: Json = {
  ...base,
  id: "inv-note-quote",
  amount: 600_00,
  quoteId: "q-1",
  agreementTotal: 600_00,
  quote: { id: "q-1", number: "Q-001", url: "/q/q-1", accepted: true },
  jobDetails: {
    jobName: "Window replacement",
    description: "Replace 3 windows\nHaul away the old frames",
    lineItems: [
      { description: "Windows", quantity: 3, unit: "each", price: 200_00 },
    ],
  },
};

const visitBatch: Json = {
  ...base,
  id: "inv-note-visits",
  amount: 90_00,
  jobDetails: { jobName: "Maintenance" },
  visits: [{
    address: "12 Elm St",
    visits: [
      { date: "2026-11-01", service: "Mow", price: 45_00 },
      { date: "2026-11-08", service: "Mow", price: 45_00 },
    ],
    subtotal: 90_00,
  }],
};

const NOTE = "Back yard only.\nGate code 1234";

for (
  const [kind, invoice] of [
    ["a standalone invoice", standalone],
    ["an invoice drawn from a quote", quoteDrawn],
    ["a repeat-visit batch", visitBatch],
  ] as const
) {
  Deno.test(`REQ-1177: ${kind} shows its description under the title, line breaks kept`, async () => {
    const doc = await renderInvoice({ ...invoice, note: NOTE });
    const note = doc.querySelector("[data-cy=invoice-note]");
    assert(note, `no description on ${kind}`);
    assertEquals(note.textContent, NOTE);
    assert(
      /white-space:\s*pre-wrap/.test(note.getAttribute("style") ?? ""),
      "the line break is kept on screen",
    );
    assertEquals(
      doc.querySelectorAll("[data-cy=invoice-note]").length,
      1,
      "shown once",
    );
  });

  Deno.test(`REQ-1177: ${kind} with no description shows no description block`, async () => {
    const doc = await renderInvoice(invoice);
    assertEquals(doc.querySelector("[data-cy=invoice-note]"), null);
    const blank = await renderInvoice({ ...invoice, note: "   " });
    assertEquals(blank.querySelector("[data-cy=invoice-note]"), null);
  });
}

Deno.test("REQ-1177: the quote's job details stay — the description is shown in addition to them", async () => {
  const doc = await renderInvoice({ ...quoteDrawn, note: NOTE });
  const text = doc.textContent;
  assert(text.includes("Replace 3 windows"), "the quote's details are gone");
  assert(text.includes("Gate code 1234"), "the description is missing");
});

Deno.test("REQ-1177 (d): the description reads in the page's language — the translation on the other one, the typed text on its own", async () => {
  const typed = "Solo el patio trasero.\n\nGracias";
  const invoice = {
    ...standalone,
    note: typed,
    noteByLang: {
      es: "Solo el patio trasero.\nGracias",
      en: "Back yard only.\nThank you",
    },
  };
  const en = await renderInvoice(invoice, "en");
  assertEquals(
    en.querySelector("[data-cy=invoice-note]")?.textContent,
    "Back yard only.\nThank you",
  );
  const es = await renderInvoice(invoice, "es");
  assertEquals(es.querySelector("[data-cy=invoice-note]")?.textContent, typed);
});
