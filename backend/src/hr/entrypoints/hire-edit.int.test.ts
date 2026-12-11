/**
 * REQ-1253 (part of REQ-1243, "need to be able to edit any object in this application") — an HR
 * hire is edited in place: PUT /hr/hires/:id takes first name, last name, phone, email,
 * department and start date. What a department change does to the packet:
 *   - the packet is not complete yet (invited / opened / signing / expired — sent or not): the
 *     documents follow the new department. A document already signed stays in the packet as the
 *     signed record it is (its proof untouched); the unsigned ones of the old department leave;
 *     the new department's documents not yet signed join, unsigned; the systems to build become
 *     the new department's. The link stays the same and shows the new packet.
 *   - the packet is complete (signed / provisioning / active) or the hire was offboarded: only
 *     the department on the record changes — the packet is what was signed and the accounts are
 *     what was built, so neither is rewritten.
 * A phone changed after accounts were built from it: offboarding still tears down the accounts
 * built from the number they were built from.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { HrModule } from "@hr/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [HrModule] })
class TestApp {}
const PORT = 9253;
const J = { "content-type": "application/json" };
// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any; text: string };
type Call = (method: string, path: string, body?: unknown, headers?: HeadersInit) => Promise<Res>;

/** the dev-mode SMS and email services print what they would send; kept off the test output */
function quietLog() {
  const orig = console.log;
  console.log = (...args: unknown[]) => {
    const line = args.map(String).join(" ");
    if (!line.includes(":dev-mode]") && !line.includes("[hr/")) orig(...args);
  };
  return () => (console.log = orig);
}

async function withServer(fn: (call: Call) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("POSTMARK_API_KEY");
  Deno.env.delete("TWILIO_ACCOUNT_SID");
  Deno.env.delete("DENO_DEPLOYMENT_ID");
  await resetKv();
  const restore = quietLog();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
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
    return { status: r.status, body: parsed, text };
  };
  try {
    await fn(call);
  } finally {
    await server.stop();
    restore();
    await resetKv();
  }
}

async function login(call: Call, phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", { phoneNumber: phone, code: stored!.code });
  const H = { "x-session-id": v.body.sessionId as string };
  await call("PUT", "/me", { name: "Hr Owner", language: "en", email: "owner@blackhole.postmarkapp.com" }, H);
  return H;
}

/** three acknowledgment documents, two custom systems, and departments over them */
async function setup(call: Call, H: HeadersInit) {
  await call("PUT", "/hr/settings", { autoSend: false }, H);
  const doc = async (name: string) =>
    (await call("POST", "/hr/documents", { name, label: name, kind: "ack", contentHtml: `<p>${name}</p>` }, H)).body.id as string;
  const A = await doc("Handbook"), B = await doc("Code of conduct"), C = await doc("Dialer rules");
  const sys = async (name: string) => (await call("POST", "/hr/systems", { name, kind: "other" }, H)).body.id as string;
  const S1 = await sys("Badge printer"), S2 = await sys("Dialer seat");
  const dept = async (name: string, docIds: string[], systemIds: string[]) => {
    const d = await call("POST", "/hr/departments", { name, division: "outbound" }, H);
    await call("PUT", `/hr/departments/${d.body.id}`, { docIds, systemIds }, H);
    return d.body.id as string;
  };
  const sales = await dept("Sales", [A, B], [S1]);
  const dialing = await dept("Dialing", [C], [S2]);
  return { A, B, C, S1, S2, sales, dialing, dept };
}

const ids = (packet: { docId: string }[]) => packet.map((p) => p.docId);

Deno.test("REQ-1253 PUT /hr/hires/:id edits first name, last name, phone, email, start date and department of a hire not yet sent — the packet and systems follow the new department; bad input, another account's hire and no session are refused", async () => {
  await withServer(async (call) => {
    const H = await login(call, "+15125551700");
    const s = await setup(call, H);
    const made = await call("POST", "/hr/hires", {
      firstName: "Csey",
      lastName: "Jnes",
      email: "casey@blackhole.postmarkapp.com",
      phone: "5125551701",
      departmentId: s.sales,
      startDate: "2027-01-04",
    }, H);
    assertEquals(made.status, 201, made.text);
    assertEquals(made.body.mail.sentAt, null, "not sent (autoSend off)");

    const put = await call("PUT", `/hr/hires/${made.body.id}`, {
      firstName: " Casey ",
      lastName: "Jones",
      phone: "(512) 555-1702",
      email: "casey.jones@blackhole.postmarkapp.com",
      departmentId: s.dialing,
      startDate: "2027-01-11",
    }, H);
    assertEquals(put.status, 200, put.text);
    const h = put.body;
    assertEquals([h.firstName, h.lastName, h.name], ["Casey", "Jones", "Casey Jones"]);
    assertEquals(h.phone, "+15125551702");
    assertEquals(h.email, "casey.jones@blackhole.postmarkapp.com");
    assertEquals(h.startDate, "2027-01-11");
    assertEquals([h.departmentId, h.departmentName], [s.dialing, "Dialing"]);
    assertEquals(ids(h.packet), [s.C], "the packet is the new department's");
    assertEquals(h.systemIds, [s.S2], "so are the systems to build");
    assertEquals([h.status, h.token, h.userId, h.createdAt], [made.body.status, made.body.token, made.body.userId, made.body.createdAt]);
    const again = await call("GET", `/hr/hires/${made.body.id}`, undefined, H);
    assertEquals([again.body.name, again.body.departmentName], ["Casey Jones", "Dialing"], "saved");

    // refusals — none of them changes the record
    const refuse = async (body: unknown, status: number, code: string) => {
      const r = await call("PUT", `/hr/hires/${made.body.id}`, body, H);
      assertEquals([r.status, r.body?.code], [status, code], JSON.stringify(body));
    };
    await refuse({ firstName: "  " }, 400, "name_required");
    await refuse({ phone: "12" }, 400, "phone_invalid");
    await refuse({ startDate: "next week" }, 400, "date_invalid");
    await refuse({ departmentId: "nope" }, 404, "department_not_found");
    await refuse({ phone: "", email: "" }, 400, "contact_required");
    assertEquals((await call("GET", `/hr/hires/${made.body.id}`, undefined, H)).body.phone, "+15125551702");
    // one contact is enough: the phone can be cleared while the email stays
    const noPhone = await call("PUT", `/hr/hires/${made.body.id}`, { phone: "" }, H);
    assertEquals([noPhone.status, noPhone.body.phone], [200, ""]);

    const H2 = await login(call, "+15125551709");
    assertEquals((await call("PUT", `/hr/hires/${made.body.id}`, { firstName: "Mine" }, H2)).status, 404, "another account's hire");
    assertEquals((await call("PUT", `/hr/hires/${made.body.id}`, { firstName: "Anon" })).status, 401);
    assertEquals((await call("GET", `/hr/hires/${made.body.id}`, undefined, H)).body.firstName, "Casey");
  });
});

Deno.test("REQ-1253 after the link was sent a department change keeps every signed document as its signed record and swaps the unsigned ones for the new department's; a complete packet and an offboarded hire only change the department on the record", async () => {
  await withServer(async (call) => {
    const H = await login(call, "+15125551710");
    const s = await setup(call, H);
    const made = await call("POST", "/hr/hires", { firstName: "Dana", phone: "5125551711", departmentId: s.sales }, H);
    const id = made.body.id as string;
    const token = made.body.token as string;
    assertEquals((await call("POST", `/hr/hires/${id}/send`, {}, H)).status, 200);
    const signedA = await call("POST", `/hr/sign/${token}/docs/${s.A}`, { consent: true }, {});
    assertEquals(signedA.status, 201, signedA.text);

    const moved = await call("PUT", `/hr/hires/${id}`, { departmentId: s.dialing }, H);
    assertEquals(moved.status, 200, moved.text);
    assertEquals(ids(moved.body.packet), [s.A, s.C], "the signed Handbook stays; the unsigned Code of conduct leaves; Dialer rules joins");
    const a = moved.body.packet[0];
    assertEquals([a.done, a.proofId, a.doneAt], [true, signedA.body.proof.id, signedA.body.proof.at], "the signed record, untouched");
    assertEquals(moved.body.packet[1].done, false);
    assertEquals(moved.body.systemIds, [s.S2]);
    assertEquals(moved.body.status, "signing");
    assertEquals(moved.body.token, token, "the same link");
    assertEquals((await call("GET", `/hr/hires/${id}/proofs/${s.A}`, undefined, H)).status, 200, "the proof is still there");
    const phone = await call("GET", `/hr/sign/${token}`, undefined, {});
    assertEquals(phone.body.docs.map((d: { docId: string; done: boolean }) => [d.docId, d.done]), [[s.A, true], [s.C, false]], "the link shows the new packet");
    assertEquals(phone.body.departmentName, "Dialing");

    // complete it: from here a department change only relabels
    const signedC = await call("POST", `/hr/sign/${token}/docs/${s.C}`, { consent: true }, {});
    assertEquals(signedC.body.complete, true);
    const done = (await call("GET", `/hr/hires/${id}`, undefined, H)).body;
    assert(["signed", "provisioning", "active"].includes(done.status), done.status);
    const relabel = await call("PUT", `/hr/hires/${id}`, { departmentId: s.sales }, H);
    assertEquals(relabel.status, 200, relabel.text);
    assertEquals([relabel.body.departmentId, relabel.body.departmentName], [s.sales, "Sales"]);
    assertEquals(relabel.body.packet, done.packet, "the signed packet is not rewritten");
    assertEquals(relabel.body.systemIds, done.systemIds, "nor the systems already built");
    assertEquals(relabel.body.provisioning, done.provisioning);
    assertEquals(relabel.body.status, done.status);

    // offboarded: the record still takes a fix; the department only relabels; nothing is re-sent
    const off = await call("POST", `/hr/hires/${id}/offboard`, {}, H);
    assertEquals(off.body.status, "offboarded");
    const fixed = await call("PUT", `/hr/hires/${id}`, { lastName: "Reyes", departmentId: s.dialing }, H);
    assertEquals(fixed.status, 200, fixed.text);
    assertEquals([fixed.body.name, fixed.body.status, fixed.body.departmentName], ["Dana Reyes", "offboarded", "Dialing"]);
    assertEquals(fixed.body.packet, off.body.packet);
    assertEquals(fixed.body.mail.sentAt, off.body.mail.sentAt, "not re-sent");

    // a move that leaves nothing unsigned completes the packet
    const third = await call("POST", "/hr/hires", { firstName: "Eli", phone: "5125551712", departmentId: s.sales }, H);
    await call("POST", `/hr/hires/${third.body.id}/send`, {}, H);
    await call("POST", `/hr/sign/${third.body.token}/docs/${s.A}`, { consent: true }, {});
    const onlyA = await s.dept("Handbook only", [s.A], []);
    const complete = await call("PUT", `/hr/hires/${third.body.id}`, { departmentId: onlyA }, H);
    assertEquals(complete.status, 200, complete.text);
    assertEquals(ids(complete.body.packet), [s.A]);
    assert(["signed", "active"].includes(complete.body.status), `nothing left to sign: ${complete.body.status}`);
    assert(complete.body.signedAt, "signed now");
  });
});

Deno.test("REQ-1253 a phone fixed after the team member account was built from it: the built account keeps its number, and offboarding still removes it", async () => {
  await withServer(async (call) => {
    const H = await login(call, "+15125551720");
    const s = await setup(call, H);
    const editor = await call("POST", "/hr/systems", { key: "dm-admin" }, H);
    assertEquals(editor.status, 201, editor.text);
    const office = await s.dept("Office", [s.A], [editor.body.id]);
    const made = await call("POST", "/hr/hires", { firstName: "Fran", phone: "5125551721", departmentId: office }, H);
    await call("POST", `/hr/hires/${made.body.id}/send`, {}, H);
    await call("POST", `/hr/sign/${made.body.token}/docs/${s.A}`, { consent: true }, {});
    const team = async () => (await call("GET", "/me/admins", undefined, H)).body.map((a: { phoneNumber: string }) => a.phoneNumber);
    assertEquals(await team(), ["+15125551721"], "provisioned as a team member (auto-provision)");

    const put = await call("PUT", `/hr/hires/${made.body.id}`, { phone: "5125551722" }, H);
    assertEquals([put.status, put.body.phone], [200, "+15125551722"]);
    assertEquals(await team(), ["+15125551721"], "the built account is edited on its own page, not behind the owner's back");

    const off = await call("POST", `/hr/hires/${made.body.id}/offboard`, {}, H);
    assertEquals(off.status, 200, off.text);
    assertEquals(await team(), [], "offboarding removed the account built from the old number");
  });
});
