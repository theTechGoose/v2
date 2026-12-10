/**
 * REQ-1224 — the worker's assignment digest, pure: what collects, what drops out, when it is due,
 * who is new on a task, the business's switches, and the words in both languages.
 */
import { assert, assertEquals } from "#std/assert";
import {
  collect,
  DIGEST_MAX_WAIT_MS,
  DIGEST_QUIET_MS,
  DIGEST_SMS_ITEMS,
  digestEmail,
  digestText,
  dueAt,
  isDue,
  newcomers,
  type PendingDigest,
  stillAssigned,
} from "./mod.ts";
import { workerNoticesOf } from "../../../../../../shared/field/worker-notices.ts";
import type { FieldTask } from "@field/dto/field.ts";

const T0 = new Date("2026-12-10T15:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const MIN = 60_000;

function task(over: Partial<FieldTask> = {}): FieldTask {
  return {
    id: "t1",
    userId: "u1",
    subscriptionId: "",
    taskTypeId: "mow",
    customerId: "c1",
    regionId: "",
    workerId: "w1",
    date: "2026-12-10",
    priceCents: 5000,
    status: "assigned",
    ...over,
  };
}

Deno.test("REQ-1224 the two waits are named: a 2-minute quiet period, never more than 10 minutes after the first assignment", () => {
  assertEquals(DIGEST_QUIET_MS, 2 * MIN);
  assertEquals(DIGEST_MAX_WAIT_MS, 10 * MIN);
});

Deno.test("REQ-1224 collect: assignments to one worker gather in ONE record; a task twice is listed once; the first time stays, the last moves", () => {
  let p: PendingDigest | null = null;
  p = collect(p, { userId: "u1", workerId: "w1", taskId: "a", at: T0 });
  p = collect(p, { userId: "u1", workerId: "w1", taskId: "b", at: at(30_000) });
  p = collect(p, { userId: "u1", workerId: "w1", taskId: "a", at: at(60_000) });
  assertEquals(p, {
    userId: "u1",
    workerId: "w1",
    taskIds: ["a", "b"],
    firstAt: T0.toISOString(),
    lastAt: at(60_000).toISOString(),
  });
});

Deno.test("REQ-1224 due: 2 minutes after the LAST assignment — not before", () => {
  let p = collect(null, { userId: "u1", workerId: "w1", taskId: "a", at: T0 });
  p = collect(p, { userId: "u1", workerId: "w1", taskId: "b", at: at(MIN) });
  assertEquals(dueAt(p), at(3 * MIN).getTime());
  assertEquals(
    isDue(p, at(2 * MIN)),
    false,
    "one minute after the last: still quiet",
  );
  assertEquals(isDue(p, at(3 * MIN - 1)), false);
  assertEquals(isDue(p, at(3 * MIN)), true);
});

Deno.test("REQ-1224 due: a steady trickle never holds it past 10 minutes after the FIRST assignment", () => {
  let p = collect(null, { userId: "u1", workerId: "w1", taskId: "t0", at: T0 });
  for (let i = 1; i <= 11; i++) {
    p = collect(p, {
      userId: "u1",
      workerId: "w1",
      taskId: `t${i}`,
      at: at(i * MIN),
    });
  }
  assertEquals(dueAt(p), at(10 * MIN).getTime());
  assertEquals(
    isDue(p, at(10 * MIN)),
    true,
    "the cap wins over the quiet period",
  );
});

Deno.test("REQ-1224 stillAssigned: a task unassigned, given to someone else, completed, deleted, past, or another account's drops out", () => {
  const p = { userId: "u1", workerId: "w1" };
  const today = "2026-12-10";
  assertEquals(
    stillAssigned(task(), p, today),
    true,
    "today's open task stays",
  );
  assertEquals(
    stillAssigned(task({ date: "2026-12-20" }), p, today),
    true,
    "a future one stays",
  );
  assertEquals(
    stillAssigned(task({ workerId: "w9", crewIds: ["w1"] }), p, today),
    true,
    "on the crew counts",
  );
  assertEquals(stillAssigned(null, p, today), false, "gone");
  assertEquals(
    stillAssigned(task({ workerId: "w2" }), p, today),
    false,
    "re-assigned",
  );
  assertEquals(
    stillAssigned(task({ status: "complete" }), p, today),
    false,
    "completed",
  );
  assertEquals(
    stillAssigned(task({ status: "skipped" }), p, today),
    false,
    "skipped",
  );
  assertEquals(
    stillAssigned(task({ deleted: true }), p, today),
    false,
    "deleted",
  );
  assertEquals(
    stillAssigned(task({ date: "2026-12-09" }), p, today),
    false,
    "in the past",
  );
  assertEquals(
    stillAssigned(
      task({ date: "2026-12-08", endDate: "2026-12-11" }),
      p,
      today,
    ),
    true,
    "a job of several days still running counts",
  );
  assertEquals(
    stillAssigned(task({ userId: "u2" }), p, today),
    false,
    "another account's",
  );
});

Deno.test("REQ-1224 newcomers: a new task's every worker; a changed task's only the people not on it before", () => {
  assertEquals(newcomers(null, task({ crewIds: ["w2"] })), ["w1", "w2"]);
  assertEquals(newcomers(task(), task({ workerId: "w2" })), ["w2"]);
  assertEquals(
    newcomers(task({ crewIds: ["w2"] }), task({ crewIds: ["w2", "w3"] })),
    ["w3"],
  );
  assertEquals(
    newcomers(task(), task({ date: "2026-12-12" })),
    [],
    "a moved day is not news",
  );
  assertEquals(
    newcomers(
      task({ workerId: "w2", crewIds: ["w1"] }),
      task({ workerId: "w1" }),
    ),
    [],
    "from the crew to the lead: already on it",
  );
});

Deno.test("REQ-1224 the business's switches: both on when never set; each one independent", () => {
  assertEquals(workerNoticesOf(null), { text: true, email: true });
  assertEquals(workerNoticesOf({}), { text: true, email: true });
  assertEquals(
    workerNoticesOf({ workerNotices: { text: false, email: true } }),
    {
      text: false,
      email: true,
    },
  );
  assertEquals(
    workerNoticesOf({ workerNotices: { text: true, email: false } }),
    {
      text: true,
      email: false,
    },
  );
  assertEquals(
    workerNoticesOf({
      workerNotices: { text: "no" } as unknown as { text: boolean },
    }),
    { text: true, email: true },
    "a value that is not a boolean is the default",
  );
});

const ITEMS = [
  { type: "Edging", customer: "Bob Lee", date: "2026-12-11" },
  { type: "Mowing", customer: "Ana Torres", date: "2026-12-10" },
  { type: "Mulch", customer: "Cy Diaz", date: "2026-12-12" },
];
const LINK = "https://documonster.com/worker?lang=en";

Deno.test("REQ-1224 the text: '3 new tasks from <business>: <first few, with date> … Open: <link>', soonest first", () => {
  assertEquals(
    digestText("en", { business: "A2Z Landscape", items: ITEMS, link: LINK }),
    "3 new tasks from A2Z Landscape: Mowing for Ana Torres (Dec 10); Edging for Bob Lee (Dec 11); Mulch for Cy Diaz (Dec 12). Open: https://documonster.com/worker?lang=en",
  );
  assertEquals(
    digestText("en", { business: "A2Z", items: ITEMS.slice(1, 2), link: LINK }),
    "1 new task from A2Z: Mowing for Ana Torres (Dec 10). Open: https://documonster.com/worker?lang=en",
  );
});

Deno.test("REQ-1224 the text names the first few only and says how many more", () => {
  const five = [
    ...ITEMS,
    { type: "Aeration", customer: "Di Fox", date: "2026-12-13" },
    { type: "Pruning", customer: "Ed Gil", date: "2026-12-14" },
  ];
  const s = digestText("en", { business: "A2Z", items: five, link: LINK });
  assertEquals(DIGEST_SMS_ITEMS, 3);
  assert(s.startsWith("5 new tasks from A2Z: "), s);
  assert(s.includes("Mulch for Cy Diaz (Dec 12) … +2 more. Open: "), s);
  assert(!s.includes("Aeration") && !s.includes("Pruning"), s);
});

Deno.test("REQ-1224 the text in Spanish", () => {
  assertEquals(
    digestText("es", { business: "A2Z", items: ITEMS, link: LINK }),
    "3 tareas nuevas de A2Z: Mowing para Ana Torres (10 dic); Edging para Bob Lee (11 dic); Mulch para Cy Diaz (12 dic). Abrir: https://documonster.com/worker?lang=en",
  );
  assert(
    digestText("es", { business: "A2Z", items: ITEMS.slice(0, 1), link: LINK })
      .startsWith("1 tarea nueva de A2Z: "),
  );
});

Deno.test("REQ-1224 the email: a subject with the count and the business, every task listed, the link, names escaped", () => {
  const en = digestEmail("en", {
    business: "A2Z <Landscape>",
    worker: "Luis",
    items: ITEMS,
    link: LINK,
  });
  assertEquals(en.subject, "3 new tasks from A2Z <Landscape>");
  assert(en.html.includes("A2Z &lt;Landscape&gt;"), en.html);
  assert(
    !en.html.includes("<Landscape>"),
    "the business name is escaped in the body",
  );
  for (
    const s of [
      "Mowing for Ana Torres (Dec 10)",
      "Edging for Bob Lee (Dec 11)",
      "Mulch for Cy Diaz (Dec 12)",
    ]
  ) {
    assert(en.html.includes(s), `${s} in ${en.html}`);
  }
  assert(en.html.includes(`href="${LINK}"`), en.html);
  assert(en.html.includes("Hi Luis"), en.html);
  const es = digestEmail("es", {
    business: "A2Z",
    worker: "Luis",
    items: ITEMS.slice(0, 1),
    link: LINK,
  });
  assertEquals(es.subject, "1 tarea nueva de A2Z");
  assert(
    es.html.includes("Hola Luis") &&
      es.html.includes("Edging para Bob Lee (11 dic)"),
    es.html,
  );
});
