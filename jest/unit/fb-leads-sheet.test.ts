/**
 * REQ-1279 — Raphael, 2026-12-14, on the Google Sheet Meta writes the Facebook lead form's leads
 * to ("DocuMonster FB Leads"): "when a row goes on tere it goes to the quickbase crm".
 *
 * The script that lives in that sheet (integrations/fb-leads-sheet/Code.js, Google Apps Script):
 * every minute it reads the tabs, and a row it has not carried yet becomes a row of the CRM's
 * Quickbase Leads table — once. It is plain script (no imports: Apps Script has none), so it is
 * loaded here as text into a sandbox; everything it reaches outside itself (the sheet, Quickbase,
 * its stored properties, the clock) is handed to it, and these tests hand it fakes. Nothing here
 * reaches Google or Quickbase.
 */
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vm from "vm";

const SOURCE = fs.readFileSync(
  path.join(__dirname, "../../integrations/fb-leads-sheet/Code.js"),
  "utf8",
);

// deno-lint-ignore no-explicit-any
type Any = any;

function load(): Any {
  const sandbox: Any = { console };
  vm.runInNewContext(SOURCE, sandbox, { filename: "Code.js" });
  return sandbox.FB_LEADS;
}

const HEADER = [
  "id",
  "created_time",
  "ad_id",
  "ad_name",
  "adset_id",
  "adset_name",
  "campaign_id",
  "campaign_name",
  "form_id",
  "form_name",
  "is_organic",
  "platform",
  "¿cuándo_necesitas_preparar_tu_próxima_cotización_o_factura?",
  "¿cuál_es_tu_función_en_el_negocio?",
  "¿a_qué_se_dedica_tu_negocio?",
  "email",
  "full_name",
  "phone_number",
  "inbox_url",
  "lead_status",
];

/** a row as Meta writes it: ids and the phone carry a letter prefix so Sheets keeps them text */
function row(over: Record<string, string> = {}): string[] {
  const base: Record<string, string> = {
    id: "l:1000000000000001",
    created_time: "2026-12-13T10:15:50-05:00",
    ad_id: "ag:120251703702430703",
    ad_name: "Video 1 Script 1 December 2026",
    adset_id: "as:120251684718370703",
    adset_name: "HARRIS_ES_BROAD_IF_V1",
    campaign_id: "c:120251684718380703",
    campaign_name: "DM_PR_LEADS_HOUSTON_ES_ASSIST_PILOT",
    form_id: "f:2080284426053589",
    form_name: "DocuMonster Lead Form Dec 2026",
    is_organic: "false",
    platform: "fb",
    "¿cuándo_necesitas_preparar_tu_próxima_cotización_o_factura?":
      "en_los_próximos_30_días_",
    "¿cuál_es_tu_función_en_el_negocio?": "Encargado",
    "¿a_qué_se_dedica_tu_negocio?": "Construcsion",
    email: "Ana@Example.com",
    full_name: "Ana Prueba",
    phone_number: "p:+17135550101",
    inbox_url: "https://business.facebook.com/latest/1",
    lead_status: "CREATED",
  };
  const merged = { ...base, ...over };
  return HEADER.map((h) => merged[h] ?? "");
}

const TEST_LEAD = row({
  id: "l:2275277326371390",
  ad_id: "",
  ad_name: "",
  adset_id: "",
  adset_name: "",
  campaign_id: "",
  campaign_name: "",
  is_organic: "true",
  platform: "",
  "¿cuándo_necesitas_preparar_tu_próxima_cotización_o_factura?":
    "<test lead: dummy data for ¿cuándo_necesitas_preparar_tu_próxima_cotización_o_factura?>",
  "¿cuál_es_tu_función_en_el_negocio?":
    "<test lead: dummy data for ¿cuál_es_tu_función_en_el_negocio?>",
  "¿a_qué_se_dedica_tu_negocio?":
    "<test lead: dummy data for ¿a_qué_se_dedica_tu_negocio?>",
  email: "test@meta.com",
  full_name: "<test lead: dummy data for full_name>",
  phone_number: "p:<test lead: dummy data for phone_number>",
  lead_status: "CLOSED",
});

// ── the fakes ───────────────────────────────────────────────────────────────────────────────

const LEADS = "tblLeads", CUSTOMERS = "tblCustomers", TIERS = "tblTiers";
const LEAD_FIELDS: Record<string, number> = {
  "Lead Key": 6,
  "Business Name": 7,
  "Email": 8,
  "Phone": 9,
  "Created": 10,
  "Lifecycle Stage": 12,
  "Contact": 13,
  "Trade": 14,
  "Research Notes": 19,
  "Lead Source": 20,
  "Tier": 22,
  "Stage": 34,
};
const CUSTOMER_FIELDS: Record<string, number> = {
  "Phone": 10,
  "Research Notes": 31,
};

type Rec = Record<string, { value: Any }>;

/** an in-memory Quickbase: the few calls the script makes, answered as the real API answers */
function fakeQuickbase(seed: { leads?: Rec[]; customers?: Rec[] } = {}) {
  const tables: Record<string, Rec[]> = {
    [LEADS]: seed.leads ?? [],
    [CUSTOMERS]: seed.customers ?? [],
    [TIERS]: [{ "3": { value: 1 }, "6": { value: "Lead" } }, {
      "3": { value: 9 },
      "6": { value: "Unverified" },
    }],
  };
  let nextRid = 6000;
  const calls: { method: string; url: string; body?: Any }[] = [];
  let failing: { code: number; text: string } | null = null;
  const fields = (map: Record<string, number>) =>
    Object.entries(map).map(([label, id]) => ({ id, label }));
  const matches = (rec: Rec, where: string): boolean => {
    // one clause, or clauses joined with OR: {fid.OP.'value'}
    return where.split("OR").some((clause) => {
      const m = /^\{(\d+)\.(EX|CT)\.'?(.*?)'?\}$/.exec(clause.trim());
      if (!m) throw new Error("fake Quickbase: unread where " + clause);
      const have = String(rec[m[1]]?.value ?? "");
      if (m[2] === "EX") return have === m[3];
      // Quickbase finds a phone by its digits whatever the punctuation stored
      return have.includes(m[3]) ||
        have.replace(/\D/g, "").includes(m[3].replace(/\D/g, "") || "\u0000");
    });
  };
  const fetch = (url: string, opts: Any = {}) => {
    const method = String(opts.method ?? "get").toUpperCase();
    const body = opts.payload ? JSON.parse(opts.payload) : undefined;
    calls.push({ method, url, body });
    const h = opts.headers ?? {};
    if (h["QB-Realm-Hostname"] !== "paperworkmonster.quickbase.com") {
      return { code: 400, text: '{"message":"bad realm"}' };
    }
    if (h["Authorization"] !== "QB-USER-TOKEN " + "tok" + "-fake") {
      return { code: 401, text: '{"message":"Unauthorized"}' };
    }
    if (failing) return failing;
    const u = new URL(url);
    const json = (v: Any) => ({ code: 200, text: JSON.stringify(v) });
    if (method === "GET" && u.pathname === "/v1/tables") {
      return json([{ id: CUSTOMERS, name: "Customers" }, {
        id: TIERS,
        name: "Tiers",
      }, { id: LEADS, name: "Leads" }]);
    }
    if (method === "GET" && u.pathname === "/v1/fields") {
      const t = u.searchParams.get("tableId");
      if (t === LEADS) return json(fields(LEAD_FIELDS));
      if (t === CUSTOMERS) return json(fields(CUSTOMER_FIELDS));
      if (t === TIERS) return json([{ id: 6, label: "Tier Name" }]);
    }
    if (method === "POST" && u.pathname === "/v1/records/query") {
      const recs = tables[body.from].filter((r) =>
        body.where ? matches(r, body.where) : true
      );
      return json({
        data: recs.map((r) =>
          Object.fromEntries(
            (body.select as number[]).map((f) => [
              String(f),
              r[String(f)] ?? {
                value: "",
              },
            ]),
          )
        ),
      });
    }
    if (method === "POST" && u.pathname === "/v1/records") {
      const created: number[] = [], updated: number[] = [];
      for (const data of body.data as Rec[]) {
        const rid = data["3"]?.value;
        if (rid) {
          const rec = tables[body.to].find((r) => r["3"].value === rid)!;
          Object.assign(rec, data);
          updated.push(rid);
        } else {
          const rec = { ...data, "3": { value: nextRid++ } };
          tables[body.to].push(rec);
          created.push(rec["3"].value);
        }
      }
      return json({
        metadata: {
          createdRecordIds: created,
          updatedRecordIds: updated,
          unchangedRecordIds: [],
        },
      });
    }
    return { code: 404, text: '{"message":"fake Quickbase: no such call"}' };
  };
  return {
    fetch,
    calls,
    tables,
    fail(code: number, text = '{"message":"down"}') {
      failing = { code, text };
    },
    heal() {
      failing = null;
    },
  };
}

function fakeProps(initial: Record<string, string> = {}) {
  const store: Record<string, string> = { ...initial };
  return {
    store,
    get: (k: string) => (k in store ? store[k] : null),
    set: (k: string, v: string) => {
      store[k] = String(v);
    },
    all: () => ({ ...store }),
    remove: (k: string) => {
      delete store[k];
    },
  };
}

function deps(over: Any = {}) {
  const qb = over.qb ?? fakeQuickbase();
  // two stores: `props` is the script's, open to every editor of the sheet; `secret` is the
  // private one of the person who turned the sync on
  const props = over.props ?? fakeProps({});
  const secret = over.secret ??
    fakeProps({ QUICKBASE_TOKEN: "tok" + "-fake" });
  const alerts: string[] = [];
  const logs: string[] = [];
  // REQ-1280 — the team's "we received a lead" mail; `mail.down` makes the sender throw
  const mails: { to: string; subject: string; body: string }[] = [];
  const mail = { down: false };
  return {
    qb,
    props,
    secret,
    alerts,
    logs,
    mails,
    mail,
    env: {
      sheets: over.sheets ?? [{ name: "Sheet1", values: [HEADER, row()] }],
      fetch: qb.fetch,
      props,
      secret,
      sha1: (bytes: number[]) => [
        ...crypto.createHash("sha1").update(Buffer.from(bytes)).digest(),
      ],
      utf8: (s: string) => [...Buffer.from(s, "utf8")],
      now: over.now ?? (() => new Date("2026-12-14T18:00:00Z")),
      houston: (d: Date) =>
        new Intl.DateTimeFormat("en-US", {
          timeZone: "America/Chicago",
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }).format(d),
      alert: (m: string) => alerts.push(m),
      notify: (to: string, subject: string, body: string) => {
        if (mail.down) {
          throw new Error("Service invoked too many times for one day: email.");
        }
        mails.push({ to, subject, body });
      },
      log: (m: string) => logs.push(m),
    },
  };
}

const posts = (qb: Any) =>
  qb.calls.filter((c: Any) =>
    c.method === "POST" && c.url.endsWith("/v1/records")
  );

// ── the pure half ───────────────────────────────────────────────────────────────────────────

describe("REQ-1279 the sheet's row, read", () => {
  const F = load();

  test("REQ-1279 the lead key is the CRM's own: the same row whoever writes it (known answers from ppwk-crm's leadKey)", () => {
    const d = deps().env;
    expect(F.leadKey("1000000000000001", "+17135550101", d)).toBe(
      "b098ac8d-601e-57cc-815f-ad1e3796255d",
    );
    expect(F.leadKey("1000000000000002", "(713) 555-0102", d)).toBe(
      "09b0d026-ba11-5610-afaa-53d52828b401",
    );
    expect(F.leadKey("1000000000000003", "", d)).toBe(
      "973379c1-7bfb-5dfe-92f5-aa9e75ff7003",
    );
  });

  test("REQ-1279 a phone is E.164 whatever punctuation it came with; Meta's letter prefixes are dropped", () => {
    expect(F.e164("p:+17135550101")).toBe("+17135550101");
    expect(F.e164("(713) 555-0101")).toBe("+17135550101");
    expect(F.e164("1 713 555 0101")).toBe("+17135550101");
    expect(F.e164("")).toBe("");
    expect(F.strip("l:1000000000000001")).toBe("1000000000000001");
    expect(F.strip("ag:120251703702430703")).toBe("120251703702430703");
    expect(F.strip("Ana Prueba")).toBe("Ana Prueba");
  });

  test("REQ-1279 a row becomes a lead: who, how to reach them, what they answered, where they came from", () => {
    const d = deps().env;
    const lead = F.leadOfRow(F.rowObject(HEADER, row()), d);
    expect(lead.id).toBe("1000000000000001");
    expect(lead.name).toBe("Ana Prueba");
    expect(lead.email).toBe("ana@example.com");
    expect(lead.phone).toBe("+17135550101");
    expect(lead.createdAt).toBe("2026-12-13T15:15:50.000Z");
    expect(lead.trade).toBe("Construcsion");
    expect(lead.isTest).toBe(false);
    expect(lead.source).toBe(
      "Facebook instant form · utm_source=fb, utm_medium=paid_social, utm_campaign=DM_PR_LEADS_HOUSTON_ES_ASSIST_PILOT, utm_content=Video 1 Script 1 December 2026",
    );
    expect(lead.notes.split("\n")).toEqual([
      'Facebook lead form (instant form "DocuMonster Lead Form Dec 2026"), sent Sun, Dec 13, 2026, 9:15 AM Houston time',
      "Ad: Video 1 Script 1 December 2026 · campaign DM_PR_LEADS_HOUSTON_ES_ASSIST_PILOT",
      "Next quote or invoice needed: En los próximos 30 días",
      "Role in the business: Encargado",
      "What the business does: Construcsion",
      "Meta lead id: 1000000000000001",
    ]);
  });

  test("REQ-1279 a question the script was never told about is carried as asked, and a tracking field too", () => {
    const d = deps().env;
    const header = [
      ...HEADER.slice(0, 15),
      "¿cuántos_empleados_tienes?",
      ...HEADER.slice(15, 19),
      "MetaForm",
      "lead_status",
    ];
    const r = row();
    const values = [
      ...r.slice(0, 15),
      "de_2_a_5",
      ...r.slice(15, 19),
      "V2",
      "CREATED",
    ];
    const lead = F.leadOfRow(F.rowObject(header, values), d);
    expect(lead.notes).toContain("¿cuántos empleados tienes?: de 2 a 5");
    expect(lead.notes).toContain("MetaForm: V2");
    expect(lead.notes).not.toContain("inbox");
    expect(lead.notes).not.toContain("CREATED");
  });

  test("REQ-1279 a lead with no ad behind it says so in its source, with nothing left dangling", () => {
    const d = deps().env;
    const lead = F.leadOfRow(
      F.rowObject(
        HEADER,
        row({ ad_name: "", campaign_name: "", platform: "" }),
      ),
      d,
    );
    expect(lead.source).toBe("Facebook instant form · utm_medium=paid_social");
    expect(lead.notes).not.toContain("Ad:");
  });

  test("REQ-1279 a lead that came with no ad at all (Meta marks it organic) is not called paid", () => {
    const d = deps().env;
    const lead = F.leadOfRow(
      F.rowObject(
        HEADER,
        row({
          ad_name: "",
          campaign_name: "",
          platform: "ig",
          is_organic: "true",
        }),
      ),
      d,
    );
    expect(lead.source).toBe(
      "Facebook instant form · utm_source=ig, utm_medium=organic",
    );
    expect(lead.isTest).toBe(false);
  });

  test("REQ-1279 first and last name columns make the name when the form has no full name", () => {
    const d = deps().env;
    const header = HEADER.map((h) => (h === "full_name" ? "first_name" : h))
      .concat("last_name");
    const lead = F.leadOfRow(
      F.rowObject(
        header,
        row({}).map((v, i) => (HEADER[i] === "full_name" ? "Ana" : v)).concat(
          "Prueba",
        ),
      ),
      d,
    );
    expect(lead.name).toBe("Ana Prueba");
  });

  test("REQ-1279 Meta's own test lead is known by its dummy data", () => {
    const d = deps().env;
    expect(F.leadOfRow(F.rowObject(HEADER, TEST_LEAD), d).isTest).toBe(true);
  });
});

// ── the whole pass, on fakes ────────────────────────────────────────────────────────────────

describe("REQ-1279 a row on the sheet goes to the Quickbase CRM", () => {
  test("REQ-1279 a new row becomes one Leads row: tier Lead, stage New, no owner, everything a caller needs", () => {
    const F = load();
    const d = deps();
    const res = F.sync(d.env);
    expect(res).toMatchObject({
      status: "ok",
      created: 1,
      merged: 0,
      already: 0,
      tests: 0,
      failed: 0,
    });
    const made = d.qb.tables[LEADS];
    expect(made).toHaveLength(1);
    const r = made[0];
    expect(r["6"].value).toBe("b098ac8d-601e-57cc-815f-ad1e3796255d");
    expect(r["7"].value).toBe("Ana Prueba");
    expect(r["8"].value).toBe("ana@example.com");
    expect(r["9"].value).toBe("+17135550101");
    expect(r["10"].value).toBe("2026-12-13T15:15:50.000Z");
    expect(r["12"].value).toBe("New");
    expect(r["13"].value).toBe("Ana Prueba");
    expect(r["14"].value).toBe("Construcsion");
    expect(r["19"].value).toContain(
      "Next quote or invoice needed: En los próximos 30 días",
    );
    expect(r["20"].value).toContain("Facebook instant form · utm_source=fb");
    expect(r["22"].value).toBe(1); // the Tiers row named Lead
    expect(r["34"].value).toBe("New");
    expect(Object.keys(r)).not.toContain("11"); // Owner: first touch claims it
    expect(d.alerts).toEqual([]);
  });

  test("REQ-1279 the same row is carried once: the next pass writes nothing and does not even ask Quickbase", () => {
    const F = load();
    const d = deps();
    F.sync(d.env);
    const callsAfterFirst = d.qb.calls.length;
    const res = F.sync(d.env);
    expect(res).toMatchObject({ status: "ok", created: 0, pending: 0 });
    expect(d.qb.calls.length).toBe(callsAfterFirst);
    expect(d.qb.tables[LEADS]).toHaveLength(1);
  });

  test("REQ-1279 a lead already in Quickbase under its key (put there by hand) is left as it is, never doubled", () => {
    const F = load();
    const existing = {
      "3": { value: 5059 },
      "6": { value: "b098ac8d-601e-57cc-815f-ad1e3796255d" },
      "9": { value: "+1 (713) 555-0101" },
      "19": { value: "kept" },
    };
    const d = deps({ qb: fakeQuickbase({ leads: [existing] }) });
    const res = F.sync(d.env);
    expect(res).toMatchObject({ created: 0, merged: 0, already: 1 });
    expect(posts(d.qb)).toHaveLength(0);
    expect(d.qb.tables[LEADS][0]["19"].value).toBe("kept");
    expect(F.sync(d.env)).toMatchObject({ pending: 0 });
  });

  test("REQ-1279 a person the CRM already has by phone gets no second row: the request is written onto their record", () => {
    const F = load();
    const cold = {
      "3": { value: 321 },
      "6": { value: "some-other-key" },
      "9": { value: "+1 (713) 555-0101" },
      "19": { value: "Spanish: confirmed" },
    };
    const d = deps({ qb: fakeQuickbase({ leads: [cold] }) });
    const res = F.sync(d.env);
    expect(res).toMatchObject({ created: 0, merged: 1 });
    expect(d.qb.tables[LEADS]).toHaveLength(1);
    const notes = d.qb.tables[LEADS][0]["19"].value as string;
    expect(notes.startsWith("Facebook lead form (instant form")).toBe(true);
    expect(notes).toContain("Role in the business: Encargado");
    expect(notes.endsWith("Spanish: confirmed")).toBe(true);
    // only the notes were written
    expect(Object.keys(posts(d.qb)[0].body.data[0]).sort()).toEqual([
      "19",
      "3",
    ]);
  });

  test("REQ-1279 the same for a person who is already a customer", () => {
    const F = load();
    const customer = {
      "3": { value: 77 },
      "10": { value: "+1 (713) 555-0101" },
      "31": { value: "" },
    };
    const d = deps({ qb: fakeQuickbase({ customers: [customer] }) });
    const res = F.sync(d.env);
    expect(res).toMatchObject({ created: 0, merged: 1 });
    expect(d.qb.tables[LEADS]).toHaveLength(0);
    expect(d.qb.tables[CUSTOMERS][0]["31"].value).toContain(
      "Meta lead id: 1000000000000001",
    );
  });

  test("REQ-1279 a number that only shares digits with another is not that person", () => {
    const F = load();
    const near = {
      "3": { value: 322 },
      "6": { value: "k2" },
      "9": { value: "+44 7135550101 22" },
      "19": { value: "" },
    };
    const d = deps({ qb: fakeQuickbase({ leads: [near] }) });
    expect(F.sync(d.env)).toMatchObject({ created: 1, merged: 0 });
  });

  test("REQ-1279 Meta's test lead makes no Leads row and is not looked at again", () => {
    const F = load();
    const d = deps({
      sheets: [{ name: "Sheet1", values: [HEADER, TEST_LEAD] }],
    });
    const res = F.sync(d.env);
    expect(res).toMatchObject({ created: 0, tests: 1 });
    expect(d.qb.calls).toHaveLength(0);
    expect(F.sync(d.env)).toMatchObject({ tests: 0, pending: 0 });
  });

  test("REQ-1279 every tab is a form's leads: both are carried, and a tab that is not a lead tab is passed over", () => {
    const F = load();
    const header2 = [...HEADER.slice(0, 19), "MetaForm", "lead_status"];
    const r2 = row({
      id: "l:1000000000000002",
      phone_number: "p:+17135550102",
      full_name: "Luis Prueba",
      form_name: "DocuMonster Lead Form Dec 2026 v2",
    });
    const d = deps({
      sheets: [
        { name: "Sheet1", values: [HEADER, row()] },
        {
          name: "DocuMonster Lead Form Dec 2026 v2",
          values: [header2, [...r2.slice(0, 19), "V2", "CREATED"]],
        },
        { name: "Notes", values: [["something", "else"], ["a", "b"]] },
        { name: "Empty", values: [] },
      ],
    });
    expect(F.sync(d.env)).toMatchObject({ created: 2 });
    expect(d.qb.tables[LEADS].map((r: Rec) => r["7"].value).sort()).toEqual([
      "Ana Prueba",
      "Luis Prueba",
    ]);
  });

  test("REQ-1279 Quickbase down: nothing is marked carried, the owner is told once, and the next pass carries the row", () => {
    const F = load();
    const d = deps();
    d.qb.fail(503);
    const first = F.sync(d.env);
    expect(first.status).toBe("error");
    expect(d.alerts).toHaveLength(1);
    expect(d.alerts[0]).toContain("503");
    F.sync(d.env); // a minute later, still down: no second alert inside the hour
    expect(d.alerts).toHaveLength(1);
    d.qb.heal();
    expect(F.sync(d.env)).toMatchObject({ status: "ok", created: 1 });
    expect(d.qb.tables[LEADS]).toHaveLength(1);
    expect(d.props.get("LAST_ERROR")).toBe("");
  });

  test("REQ-1279 a refused token is said by name, and the token itself is never in the alert or the log", () => {
    const F = load();
    const d = deps({
      secret: fakeProps({ QUICKBASE_TOKEN: "wrong" + "-token-value" }),
    });
    const res = F.sync(d.env);
    expect(res.status).toBe("error");
    expect(d.alerts[0]).toContain("401");
    expect(d.alerts.join(" ") + d.logs.join(" ") + JSON.stringify(res)).not
      .toContain("wrong-token-value");
  });

  test("REQ-1279 with no token it is off: it reads nothing and calls nothing", () => {
    const F = load();
    const d = deps({ secret: fakeProps({}) });
    expect(F.sync(d.env)).toMatchObject({ status: "off" });
    expect(d.qb.calls).toHaveLength(0);
    expect(d.alerts).toEqual([]);
  });

  test("REQ-1279 the token is kept where only the person who turned the sync on can read it — never in the store every editor of the sheet can open", () => {
    const F = load();
    const d = deps();
    expect(F.sync(d.env)).toMatchObject({ status: "ok", created: 1 });
    expect(JSON.stringify(d.props.store)).not.toContain("tok-fake");
    expect(Object.keys(d.props.store)).not.toContain("QUICKBASE_TOKEN");
    // and a token somebody left in the shared store is not used
    const shared = deps({
      secret: fakeProps({}),
      props: fakeProps({ QUICKBASE_TOKEN: "tok" + "-fake" }),
    });
    expect(F.sync(shared.env)).toMatchObject({ status: "off" });
    expect(shared.qb.calls).toHaveLength(0);
  });

  test("REQ-1279 the script as Google runs it reads and writes the token in the user's own properties, and the menu's three actions do too", () => {
    const body = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(
      /^\s*\/\/.*$/gm,
      "",
    );
    expect(body).not.toMatch(
      /getScriptProperties\(\)\s*\.\s*(setProperty|getProperty|deleteProperty)\(\s*"QUICKBASE_TOKEN"/,
    );
    expect(body).not.toMatch(
      /\bp\.(setProperty|getProperty|deleteProperty)\(\s*"QUICKBASE_TOKEN"/,
    );
    expect(body).not.toMatch(/\bp\.QUICKBASE_TOKEN\b/);
    expect(body.match(/getUserProperties\(\)/g)!.length).toBeGreaterThanOrEqual(
      4,
    );
  });

  test("REQ-1279 the tables and fields are found by their names, asked once a day — not on every lead", () => {
    const F = load();
    const d = deps({
      sheets: [{ name: "Sheet1", values: [HEADER, row()] }],
    });
    F.sync(d.env);
    const lookups = () =>
      d.qb.calls.filter((c: Any) => c.method === "GET").length;
    const first = lookups();
    expect(first).toBeGreaterThan(0);
    d.env.sheets[0].values.push(
      row({ id: "l:1000000000000002", phone_number: "p:+17135550102" }),
    );
    F.sync(d.env);
    expect(lookups()).toBe(first);
    expect(d.qb.tables[LEADS]).toHaveLength(2);
  });

  test("REQ-1279 a field the CRM renamed stops the pass with its name, instead of writing to the wrong column", () => {
    const F = load();
    const qb = fakeQuickbase();
    const real = qb.fetch;
    const d = deps({ qb });
    d.env.fetch = (url: string, opts: Any) => {
      const res = real(url, opts);
      if (url.includes("/v1/fields") && url.includes(LEADS)) {
        return {
          code: 200,
          text: JSON.stringify(
            JSON.parse(res.text).filter((f: Any) => f.label !== "Lead Source"),
          ),
        };
      }
      return res;
    };
    const res = F.sync(d.env);
    expect(res.status).toBe("error");
    expect(d.alerts[0]).toContain("Lead Source");
    expect(qb.tables[LEADS]).toHaveLength(0);
  });
});

// ── REQ-1280 ────────────────────────────────────────────────────────────────────────────────

/**
 * REQ-1280 — Raphael, 2026-12-14: "when we get a new lead can you have quickbase draft an email
 * saying 'hey we received a lead'". The moment the script puts a lead in Quickbase it mails the
 * team — the same inboxes the site's own "new request" email goes to — once per lead.
 */
describe("REQ-1280 a new lead mails the team: hey, we received a lead", () => {
  const TEAM_INBOX_SOURCE = fs.readFileSync(
    path.join(
      __dirname,
      "../../backend/src/communication/domain/business/team-inbox/mod.ts",
    ),
    "utf8",
  );
  const SITE_TEAM =
    /DEFAULT_TEAM_INBOX\s*=\s*"([^"]+)"/.exec(TEAM_INBOX_SOURCE)![1];

  test("REQ-1280 a new lead sends one mail to the team, in those words, with who it is, how to reach them, what they answered and the Quickbase record", () => {
    const F = load();
    const d = deps();
    const res = F.sync(d.env);
    expect(res).toMatchObject({ status: "ok", created: 1, alerted: 1 });
    expect(d.mails).toHaveLength(1);
    const m = d.mails[0];
    expect(m.subject).toBe("Hey, we received a lead: Ana Prueba");
    const lines = m.body.split("\n");
    expect(lines[0]).toBe("Hey, we received a lead.");
    expect(lines).toContain("Ana Prueba");
    expect(lines).toContain("+17135550101");
    expect(lines).toContain("ana@example.com");
    expect(m.body).toContain(
      'Facebook lead form (instant form "DocuMonster Lead Form Dec 2026"), sent Sun, Dec 13, 2026, 9:15 AM Houston time',
    );
    expect(m.body).toContain(
      "Ad: Video 1 Script 1 December 2026 · campaign DM_PR_LEADS_HOUSTON_ES_ASSIST_PILOT",
    );
    expect(m.body).toContain(
      "Next quote or invoice needed: En los próximos 30 días",
    );
    expect(m.body).toContain("Role in the business: Encargado");
    expect(m.body).toContain("What the business does: Construcsion");
    const rid = d.qb.tables[LEADS][0]["3"].value;
    expect(lines[lines.length - 1]).toBe(
      `In Quickbase: https://paperworkmonster.quickbase.com/db/${LEADS}?a=dr&rid=${rid}`,
    );
  });

  test("REQ-1280 it goes to the inboxes the site's own new-request email goes to — the two lists are one", () => {
    const F = load();
    const d = deps();
    F.sync(d.env);
    expect(d.mails[0].to).toBe(SITE_TEAM);
    expect(SITE_TEAM.split(",")).toHaveLength(3);
  });

  test("REQ-1280 another list can be set without touching the script (ALERT_TO)", () => {
    const F = load();
    const d = deps({ props: fakeProps({ ALERT_TO: " leads@example.com " }) });
    F.sync(d.env);
    expect(d.mails[0].to).toBe("leads@example.com");
  });

  test("REQ-1280 one mail per lead: the next pass sends nothing, and two leads in one pass send two", () => {
    const F = load();
    const d = deps();
    F.sync(d.env);
    F.sync(d.env);
    expect(d.mails).toHaveLength(1);
    d.env.sheets[0].values.push(
      row({
        id: "l:1000000000000002",
        phone_number: "p:+17135550102",
        full_name: "Luis Prueba",
      }),
      row({
        id: "l:1000000000000003",
        phone_number: "p:+17135550103",
        full_name: "Marta Prueba",
      }),
    );
    expect(F.sync(d.env)).toMatchObject({ created: 2, alerted: 2 });
    expect(d.mails.map((m: Any) => m.subject)).toEqual([
      "Hey, we received a lead: Ana Prueba",
      "Hey, we received a lead: Luis Prueba",
      "Hey, we received a lead: Marta Prueba",
    ]);
  });

  test("REQ-1280 a lead from somebody already in the CRM mails too, says so, and points at the record that was there", () => {
    const F = load();
    const cold = {
      "3": { value: 321 },
      "6": { value: "some-other-key" },
      "9": { value: "+1 (713) 555-0101" },
      "19": { value: "" },
    };
    const d = deps({ qb: fakeQuickbase({ leads: [cold] }) });
    expect(F.sync(d.env)).toMatchObject({ merged: 1, alerted: 1 });
    expect(d.mails).toHaveLength(1);
    expect(d.mails[0].subject).toBe(
      "Hey, we received a lead: Ana Prueba (already in the CRM)",
    );
    expect(d.mails[0].body.split("\n")[0]).toBe(
      "Hey, we received a lead. This one is already in the CRM, so the request was added to the record we had.",
    );
    expect(d.mails[0].body).toContain(
      `https://paperworkmonster.quickbase.com/db/${LEADS}?a=dr&rid=321`,
    );
    // and a customer's record is in the Customers table
    const customer = {
      "3": { value: 77 },
      "10": { value: "+1 (713) 555-0101" },
      "31": { value: "" },
    };
    const c = deps({ qb: fakeQuickbase({ customers: [customer] }) });
    F.sync(c.env);
    expect(c.mails[0].body).toContain(
      `https://paperworkmonster.quickbase.com/db/${CUSTOMERS}?a=dr&rid=77`,
    );
  });

  test("REQ-1280 nothing is mailed for a lead that was already in Quickbase under its key, nor for Meta's test lead", () => {
    const F = load();
    const existing = {
      "3": { value: 5059 },
      "6": { value: "b098ac8d-601e-57cc-815f-ad1e3796255d" },
      "9": { value: "+1 (713) 555-0101" },
      "19": { value: "" },
    };
    const d = deps({
      qb: fakeQuickbase({ leads: [existing] }),
      sheets: [{ name: "Sheet1", values: [HEADER, row(), TEST_LEAD] }],
    });
    expect(F.sync(d.env)).toMatchObject({ already: 1, tests: 1, alerted: 0 });
    expect(d.mails).toEqual([]);
  });

  test("REQ-1280 a lead with no name is called by its phone", () => {
    const F = load();
    const d = deps({
      sheets: [{ name: "Sheet1", values: [HEADER, row({ full_name: "" })] }],
    });
    F.sync(d.env);
    expect(d.mails[0].subject).toBe("Hey, we received a lead: +17135550101");
  });

  test("REQ-1280 the mail could not be sent: the lead is in Quickbase once, the mail is owed and goes out on the next pass — once", () => {
    const F = load();
    const d = deps();
    d.mail.down = true;
    const first = F.sync(d.env);
    expect(first.status).toBe("error");
    expect(first.error).toContain("email");
    expect(d.qb.tables[LEADS]).toHaveLength(1);
    expect(d.mails).toEqual([]);
    const second = F.sync(d.env); // still down a minute later
    expect(second.status).toBe("error");
    expect(d.qb.tables[LEADS]).toHaveLength(1);
    expect(posts(d.qb)).toHaveLength(1);
    d.mail.down = false;
    expect(F.sync(d.env)).toMatchObject({
      status: "ok",
      created: 0,
      alerted: 1,
    });
    expect(d.mails).toHaveLength(1);
    expect(d.mails[0].subject).toBe("Hey, we received a lead: Ana Prueba");
    expect(d.mails[0].body).toContain(
      `?a=dr&rid=${d.qb.tables[LEADS][0]["3"].value}`,
    );
    expect(F.sync(d.env)).toMatchObject({ pending: 0 });
    expect(d.mails).toHaveLength(1);
  });

  test("REQ-1280 the mail failing for one lead does not lose the next: both are in Quickbase and both are mailed once the mail is back", () => {
    const F = load();
    const d = deps({
      sheets: [{
        name: "Sheet1",
        values: [
          HEADER,
          row(),
          row({
            id: "l:1000000000000002",
            phone_number: "p:+17135550102",
            full_name: "Luis Prueba",
          }),
        ],
      }],
    });
    d.mail.down = true;
    F.sync(d.env);
    d.mail.down = false;
    F.sync(d.env);
    F.sync(d.env);
    expect(d.qb.tables[LEADS]).toHaveLength(2);
    expect(d.mails.map((m: Any) => m.subject).sort()).toEqual([
      "Hey, we received a lead: Ana Prueba",
      "Hey, we received a lead: Luis Prueba",
    ]);
  });

  test("REQ-1280 as Google runs it, the mail is sent with MailApp under a sender name that is not a person's, and the menu can send a sample to whoever asks", () => {
    const body = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(body).toMatch(
      /notify:\s*function\s*\(to, subject, body\)\s*\{\s*MailApp\.sendEmail\(to, subject, body, \{\s*name: "DocuMonster leads"\s*\}\);/,
    );
    expect(body).toMatch(
      /addItem\("Send me a sample lead alert", "sendSampleLeadAlert"\)/,
    );
    expect(body).toMatch(/function sendSampleLeadAlert\(\)/);
  });

  test("REQ-1280 the sample is the same mail a real lead sends, marked as a sample, to one address only", () => {
    const F = load();
    const d = deps();
    F.sample(d.env, "me@example.com");
    expect(d.mails).toHaveLength(1);
    expect(d.mails[0].to).toBe("me@example.com");
    expect(d.mails[0].subject).toBe(
      "[sample] Hey, we received a lead: Ana Ejemplo",
    );
    expect(d.mails[0].body).toContain("Hey, we received a lead.");
    expect(d.mails[0].body).toContain("This is a sample");
    expect(d.mails[0].body).toContain(SITE_TEAM);
    expect(d.qb.calls).toHaveLength(0);
  });
});
