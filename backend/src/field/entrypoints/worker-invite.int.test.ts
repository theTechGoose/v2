/**
 * REQ-1238 — the client's sheet (12/7/26): "How to invite a worker to assign them tasks".
 *
 * Over HTTP, in process on an in-memory KV: `POST /field/workers/:id/invite` texts a worker of the
 * account their sign-in link and PIN again — the same text they got when they were added — and
 * answers what was sent, so the owner can hand it over when a text does not go out. The PIN never
 * rides the answer as a field. Another account's worker, an unknown one and no session are refused
 * and text nobody.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { FieldModule } from "@field/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";

@Module({ imports: [FieldModule] })
class TestApp {}
const PORT = 9238;
const J = { "content-type": "application/json" };

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
type Call = (
  method: string,
  path: string,
  body?: unknown,
  headers?: HeadersInit,
) => Promise<Res>;

async function withServer(
  fn: (call: Call, texts: SendSmsInput[], sms: SmsService) => Promise<void>,
) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const app = new DanetApplication();
  await app.init(TestApp);
  // the seam, never the env: no text leaves this process
  const texts: SendSmsInput[] = [];
  const sms = app.get(SmsService);
  sms.send = (input: SendSmsInput) => {
    texts.push(input);
    return Promise.resolve({ ok: true });
  };
  await app.listen(PORT);
  const call: Call = async (method, path, body, headers = {}) => {
    const r = await fetch(`http://localhost:${PORT}${path}`, {
      method,
      headers: { ...J, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch { /* raw */ }
    return { status: r.status, body: parsed };
  };
  try {
    await fn(call, texts, sms);
  } finally {
    await app.close();
    await resetKv();
  }
}

async function owner(call: Call, phone: string, name: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", {
    phoneNumber: phone,
    code: stored!.code,
  });
  const H = { "x-session-id": v.body.sessionId as string };
  await call("PUT", "/me", { name, language: "en" }, H);
  const me = await call("GET", "/me", undefined, H);
  await new UserStore().setFeature(me.body.id, "fieldTexts", true);
  return { H, id: me.body.id as string };
}

Deno.test({
  name:
    "REQ-1238 POST /field/workers/:id/invite — the worker is texted the same sign-in link and PIN again, the answer carries what was sent and never the PIN as a field; a text that fails still answers the words to share; another account's, an unknown worker and no session text nobody",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call, texts, sms) => {
      const a = await owner(call, "+15125550171", "Lawn Owner");
      const made = await call("POST", "/field/workers", {
        name: "Luis",
        phoneNumber: "8435557177",
        pin: "4821",
        language: "es",
      }, a.H);
      assertEquals(made.status, 201, JSON.stringify(made.body));
      // the owner's own sign-in code went through the same seam: only Luis's texts count here
      const toLuis = () => texts.filter((t) => t.to.endsWith("8435557177"));
      assertEquals(toLuis().length, 1, "the welcome text when added");

      const again = await call("POST", `/field/workers/${made.body.id}/invite`, {}, a.H);
      assertEquals(again.status, 200, JSON.stringify(again.body));
      const [first, second] = toLuis();
      assertEquals(toLuis().length, 2, "one more text");
      assertEquals(second.body, first.body, "the same invitation");
      assertEquals(second.account, a.id);
      assert(second.body.includes("4821"), "the text carries the PIN");
      assertEquals(again.body.texted, true);
      assertEquals(again.body.shareText, second.body);
      assert(again.body.shareText.includes(again.body.signInUrl), "the link is in the words");
      assertEquals([again.body.id, again.body.name], [made.body.id, "Luis"]);
      assertEquals("pin" in again.body, false, "the PIN is never a field of the answer");

      // a text that does not go out: said so, with the words to hand over
      const real = sms.send;
      sms.send = () => Promise.resolve({ ok: false, error: "carrier down" });
      const failed = await call("POST", `/field/workers/${made.body.id}/invite`, {}, a.H);
      sms.send = real;
      assertEquals(failed.status, 200, JSON.stringify(failed.body));
      assertEquals(failed.body.texted, false);
      assert(failed.body.shareText.includes("4821"));

      // refusals: nobody is texted
      const b = await owner(call, "+15125550172", "Other Owner");
      const before = toLuis().length;
      const foreign = await call("POST", `/field/workers/${made.body.id}/invite`, {}, b.H);
      assert(foreign.status === 403 || foreign.status === 404, `another account: ${foreign.status}`);
      assertEquals((await call("POST", "/field/workers/nope/invite", {}, a.H)).status, 404);
      assertEquals((await call("POST", `/field/workers/${made.body.id}/invite`, {})).status, 401);
      assertEquals(toLuis().length, before);
    }),
});
