/**
 * REQ-1177 (d) over the booted app: the invoice's own description (`note`) is
 * translated like the rest of the invoice. A contractor who types it in
 * Spanish reaches the customer's page data — GET /invoices/:id/public — with
 * its English text too, on a standalone invoice AND on one drawn from a quote
 * (whose title and lines come from the quote, so TranslateInvoice used to
 * skip it entirely). A changed description never shows the old translation.
 *
 * The app's LLM is the StubLLMClient its injector builds; the test scripts its
 * prototype (deno test runs each file in its own worker).
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { AgentsModule } from "@agents/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { StubLLMClient } from "@agents/domain/business/llm/implementations/stub/mod.ts";
import type { LLMRequest } from "@agents/domain/business/llm/base/mod.ts";

@Module({ imports: [AgentsModule] })
class TestApp {}

const PORT = 40000 + Math.floor(Math.random() * 20000);
const BASE = `http://localhost:${PORT}`;

const EN: Record<string, string> = {
  "Solo el patio trasero, por favor.": "Back yard only, please.",
  "La puerta lateral está abierta.": "The side gate is open.",
  "También el patio delantero, por favor.": "The front yard too, please.",
  "Pago final, muchas gracias por todo.":
    "Final payment, thank you for everything.",
};

async function login(phone: string): Promise<string> {
  await (await fetch(`${BASE}/auth/send-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: phone }),
  })).body?.cancel();
  const stored = await new OtpStore().get(phone);
  const v = await fetch(`${BASE}/auth/verify-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: phone, code: stored!.code }),
  }).then((r) => r.json());
  return v.sessionId;
}

async function withApp(
  phone: string,
  fn: (
    auth: Record<string, string>,
    asked: string[][],
  ) => Promise<void>,
) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const asked: string[][] = [];
  const original = StubLLMClient.prototype.respond;
  StubLLMClient.prototype.respond = (req: LLMRequest) => {
    const { texts } = JSON.parse(req.messages[0].content as string) as {
      texts: string[];
    };
    asked.push(texts);
    return Promise.resolve({
      text: JSON.stringify({ texts: texts.map((t) => EN[t] ?? t) }),
    });
  };
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    const sid = await login(phone);
    const auth = { "content-type": "application/json", "x-session-id": sid };
    await (await fetch(`${BASE}/me`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ language: "es" }),
    })).body?.cancel();
    await fn(auth, asked);
  } finally {
    StubLLMClient.prototype.respond = original;
    await server.stop();
    await resetKv();
  }
}

const pub = (id: string) =>
  fetch(`${BASE}/invoices/${id}/public`).then((r) => r.json());

Deno.test("REQ-1177 (d): a standalone invoice's description typed in Spanish reaches the public page with its English text; an edited one drops the old translation and gets a new one", async () => {
  await withApp("+15125551184", async (auth) => {
    const note =
      "Solo el patio trasero, por favor.\n\nLa puerta lateral está abierta.";
    const inv = await fetch(`${BASE}/invoices`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        jobName: "Mowing",
        lineItems: [{ description: "Mowing", quantity: 1, price: 8000 }],
        amount: 8000,
        status: "draft",
        billTo: { name: "Ann Lee" },
        note,
      }),
    }).then((r) => r.json());
    assertEquals(inv.note, note, JSON.stringify(inv));
    const first = await pub(inv.id);
    assertEquals(first.note, note, "as typed, blank line kept");
    assertEquals(first.noteByLang, {
      es: "Solo el patio trasero, por favor.\nLa puerta lateral está abierta.",
      en: "Back yard only, please.\nThe side gate is open.",
    });

    const edited = await fetch(`${BASE}/invoices/${inv.id}`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ note: "También el patio delantero, por favor." }),
    }).then((r) => r.json());
    assertEquals(edited.note, "También el patio delantero, por favor.");
    const second = await pub(inv.id);
    assertEquals(second.noteByLang, {
      es: "También el patio delantero, por favor.",
      en: "The front yard too, please.",
    });

    // removed: no note and no translations on the customer's page
    await (await fetch(`${BASE}/invoices/${inv.id}`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ note: "" }),
    })).body?.cancel();
    const third = await pub(inv.id);
    assertEquals([third.note, third.noteByLang], [undefined, undefined]);
  });
});

Deno.test("REQ-1177 (d): a quote-drawn invoice's description is translated too, and only it — the quote's own text is the quote's", async () => {
  await withApp("+15125551185", async (auth, asked) => {
    const quote = await fetch(`${BASE}/quotes`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        summary: "Window replacement",
        jobName: "Window replacement",
        description: "Replace 3 windows",
        lineItems: [
          { description: "Windows", quantity: 3, unit: "each", price: 20000 },
        ],
        estimatedTotal: 60000,
      }),
    }).then((r) => r.json());
    assert(quote.id, JSON.stringify(quote));
    asked.length = 0;
    const inv = await fetch(`${BASE}/invoices`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        quoteId: quote.id,
        amount: 60000,
        status: "sent",
        billTo: { name: "Ann Lee" },
        note: "Pago final, muchas gracias por todo.",
      }),
    }).then((r) => r.json());
    assertEquals(inv.note, "Pago final, muchas gracias por todo.");
    const p = await pub(inv.id);
    assertEquals(p.noteByLang, {
      es: "Pago final, muchas gracias por todo.",
      en: "Final payment, thank you for everything.",
    });
    // the invoice asked for its note alone — never the quote's title or lines
    assertEquals(asked, [["Pago final, muchas gracias por todo."]]);
    assertEquals(p.jobDetails.description, "Replace 3 windows");
  });
});

Deno.test("REQ-1177 (d): a sent invoice's published description is translated when it is published", async () => {
  await withApp("+15125551186", async (auth) => {
    const inv = await fetch(`${BASE}/invoices`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        jobName: "Mowing",
        lineItems: [{ description: "Mowing", quantity: 1, price: 8000 }],
        amount: 8000,
        status: "sent",
        billTo: { name: "Ann Lee" },
      }),
    }).then((r) => r.json());
    await (await fetch(`${BASE}/invoices/${inv.id}`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ note: "Solo el patio trasero, por favor." }),
    })).body?.cancel();
    assertEquals((await pub(inv.id)).note, undefined, "not published yet");
    const published = await fetch(`${BASE}/invoices/${inv.id}/publish`, {
      method: "POST",
      headers: auth,
      body: "{}",
    });
    assertEquals(published.status, 200);
    await published.body?.cancel();
    const p = await pub(inv.id);
    assertEquals(p.note, "Solo el patio trasero, por favor.");
    assertEquals(p.noteByLang, {
      es: "Solo el patio trasero, por favor.",
      en: "Back yard only, please.",
    });
  });
});
