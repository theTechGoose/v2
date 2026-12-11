/**
 * REQ-1269 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a conversation can be
 * renamed.
 *
 * 1. An assistant conversation: the name a person gives it is kept on the
 *    thread record and titles the thread wherever it is listed — it wins over
 *    the job / customer / first-message title; blank gives the derived title
 *    back. The list shows "Edit" / "Editar" (visible words) on each row.
 * 2. A text conversation in Communications: a number that is not one of the
 *    account's customers can be given a name (our thread record only); a
 *    thread that belongs to a customer shows the customer's name and points to
 *    the customer's Edit (`/customers/<id>?edit=1`, which opens the form).
 * 3. A file a person uploaded, listed with its name: there is no such list in
 *    the app (see the requirement's entry) — nothing here.
 */
import * as fs from "fs";
import * as path from "path";
import { threadLabel, threadTitle } from "../../shared/quote-flow/thread-title";
import {
  commsThreadEditHref,
  commsThreadTitle,
  THREAD_NAME_MAX,
  threadNameError,
} from "../../front-end/lib/thread-name";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const dict = (l: string) =>
  JSON.parse(read(`lang/${l}.json`)) as Record<string, string>;

describe("REQ-1269 an assistant conversation's name", () => {
  test("REQ-1269 a given name titles the thread over the job, the customer and the first message", () => {
    const parts = {
      jobName: "Patio",
      customerName: "María Nguyen",
      title: "need a patio quote",
    };
    expect(threadTitle(parts, "en")).toBe("Patio · María Nguyen");
    expect(threadTitle({ ...parts, name: "Maria's backyard" }, "en")).toBe(
      "Maria's backyard",
    );
    expect(threadLabel({ name: "  Maria's backyard " })).toBe(
      "Maria's backyard",
    );
  });

  test("REQ-1269 a blank name gives the derived title back", () => {
    expect(threadTitle({ jobName: "Patio", name: "   " }, "es")).toBe("Patio");
    expect(threadTitle({ name: "" }, "es")).toBe("Nueva conversación");
  });

  test("REQ-1269 the name box's rule: blank clears, up to THREAD_NAME_MAX characters", () => {
    expect(THREAD_NAME_MAX).toBe(80);
    expect(threadNameError("")).toBeNull();
    expect(threadNameError("x".repeat(80))).toBeNull();
    expect(threadNameError("x".repeat(81))).toBe("asstThreads.rename.tooLong");
  });
});

describe("REQ-1269 a text conversation's name in Communications", () => {
  const fmt = (p: string) => `fmt(${p})`;
  test("REQ-1269 a customer's thread reads the customer's name; another number its given name, else the number", () => {
    expect(commsThreadTitle(
      { peer: "+15125550101", customerId: "c1", customerName: "Ana Ruiz", name: "x" },
      fmt,
    )).toBe("Ana Ruiz");
    expect(commsThreadTitle({ peer: "+15125550102", name: " Plumber Joe " }, fmt))
      .toBe("Plumber Joe");
    expect(commsThreadTitle({ peer: "+15125550103" }, fmt)).toBe(
      "fmt(+15125550103)",
    );
  });

  test("REQ-1269 a customer's thread points to the customer's Edit; another number is named in place", () => {
    expect(commsThreadEditHref({ customerId: "c 1" })).toBe(
      "/customers/c%201?edit=1",
    );
    expect(commsThreadEditHref({})).toBeNull();
  });
});

describe("REQ-1269 wiring", () => {
  test("REQ-1269 the assistant's thread list shows Edit on each row, renames in place through PUT /agents/conversations/:id", () => {
    const src = read("front-end/islands/AsstThreads.tsx");
    expect(src).toMatch(/data-cy="asst-thread-edit"/);
    expect(src).toMatch(/asstThreads\.edit/);
    expect(src).toMatch(/data-cy="asst-thread-name"/);
    expect(src).toMatch(/assistantClient\.rename\(/);
    expect(src).toMatch(/name: c\.name/);
    expect(read("front-end/clients/assistant.ts")).toMatch(
      /api\.put[\s\S]{0,80}\/agents\/conversations\/\$\{/,
    );
  });

  test("REQ-1269 the Communications inbox titles each thread and offers Edit on its row", () => {
    const src = read("front-end/islands/PhonePage.tsx");
    expect(src).toMatch(/commsThreadTitle\(/);
    expect(src).toMatch(/data-cy="comms-thread-edit"/);
    expect(src).toMatch(/commsThreadEditHref\(/);
    expect(src).toMatch(/commsClient\.renameThread\(/);
    expect(read("front-end/clients/communications.ts")).toMatch(
      /api\.put[\s\S]{0,80}\/communications\/threads\/\$\{/,
    );
  });

  test("REQ-1269 /customers/<id>?edit=1 opens the customer's edit form", () => {
    const src = read("front-end/islands/CustomerWorkspace.tsx");
    expect(src).toMatch(/get\("edit"\) === "1"[\s\S]{0,200}setModal\(\{ kind: "edit" \}\)/);
  });

  test("REQ-1269 the words, in both dictionaries", () => {
    const en = dict("en"), es = dict("es");
    expect(en["asstThreads.edit"]).toBe("Edit");
    expect(es["asstThreads.edit"]).toBe("Editar");
    expect(en["comms.inbox.threadEdit"]).toBe("Edit");
    expect(es["comms.inbox.threadEdit"]).toBe("Editar");
    for (
      const k of [
        "asstThreads.rename.label",
        "asstThreads.rename.save",
        "asstThreads.rename.cancel",
        "asstThreads.rename.tooLong",
        "asstThreads.rename.editAria",
        "comms.inbox.threadName",
        "comms.inbox.threadNamePh",
        "comms.inbox.threadSave",
        "comms.inbox.threadCancel",
        "comms.inbox.threadEditAria",
        "comms.inbox.threadEditCustomerAria",
      ]
    ) {
      expect([k, typeof en[k], typeof es[k]]).toEqual([k, "string", "string"]);
    }
  });
});
