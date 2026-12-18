/**
 * REQ-1274 — Raphael, 2026-12-11: "we want to track every single event detailed here
 * https://eventsmanager.facebook.com/business/help/402791146561655 everything we possibly can. the
 * biggest thing is register complete that happens when the user lands on the dashboard."
 *
 * The pure half: Meta's seventeen standard events, each with its moment here (or the reason the
 * product has none); CompleteRegistration at the account's first dashboard landing; the plan's
 * events with their prices; the forms' events with the ids the server's copies carry; and the
 * site-wide script that reports the clicks, the views and the search, run in a sandboxed window.
 */
import * as fs from "fs";
import * as path from "path";
import * as vm from "vm";
import {
  FAKE_PIXEL_ID,
  FAKE_PIXEL_LOADER,
  isPixelPage,
  leadEvent,
  pixelBootScript,
  REGISTRATION_AT_DASHBOARD_SINCE,
  registrationDue,
  registrationEvent,
  REPLICA_FRAME_NAME,
  STANDARD_EVENT_NAMES,
} from "../../shared/meta-pixel/pixel";
import {
  autoEventsConfig,
  checkoutEvent,
  contactFormEvent,
  demoRequestEvents,
  isTrialStart,
  logoEvent,
  pixelAutoEventsScript,
  planParams,
  receiptEvents,
  STANDARD_EVENTS,
  trialEventFrom,
  trialMarker,
} from "../../shared/meta-pixel/standard-events";
import { PRIVACY_POLICY } from "../../shared/legal/terms";
import { PRIVACY_POLICY_ES } from "../../shared/legal/terms.es";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** Meta's list, as the help page and the developer reference both give it */
const META_STANDARD_EVENTS = [
  "AddPaymentInfo",
  "AddToCart",
  "AddToWishlist",
  "CompleteRegistration",
  "Contact",
  "CustomizeProduct",
  "Donate",
  "FindLocation",
  "InitiateCheckout",
  "Lead",
  "Purchase",
  "Schedule",
  "Search",
  "StartTrial",
  "SubmitApplication",
  "Subscribe",
  "ViewContent",
];

// ---- a sandboxed page for the site-wide script ---------------------------------------------

interface FakeEl {
  attrs: Record<string, string>;
  /** selector → the element `closest` answers */
  up: Record<string, FakeEl>;
  /** selector → the element `querySelector` answers */
  down: Record<string, FakeEl>;
  value?: string;
  getAttribute(name: string): string | null;
  closest(sel: string): FakeEl | null;
  querySelector(sel: string): FakeEl | null;
}

function el(
  attrs: Record<string, string> = {},
  extra: Partial<Pick<FakeEl, "up" | "down" | "value">> = {},
): FakeEl {
  const e: FakeEl = {
    attrs,
    up: extra.up ?? {},
    down: extra.down ?? {},
    value: extra.value,
    getAttribute: (name) => (name in e.attrs ? e.attrs[name] : null),
    closest: (sel) => e.up[sel] ?? null,
    querySelector: (sel) => e.down[sel] ?? null,
  };
  return e;
}

/** the page the script runs in: what is on it, whose window it is, and what the pixel was told */
function pageFor(
  pathname: string,
  opts: {
    plans?: FakeEl[];
    framed?: boolean;
    name?: string;
    observer?: boolean;
  } = {},
) {
  const calls: unknown[][] = [];
  /** what the page's IntersectionObserver was asked to watch, and how it is told one came into view */
  const observed: unknown[] = [];
  let seen: (entries: { isIntersecting: boolean; target: unknown }[]) => void =
    () => {};
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const timers: (() => void)[] = [];
  const document = {
    readyState: "complete",
    body: {},
    addEventListener: (type: string, fn: (e: unknown) => void) =>
      void (listeners[type] = listeners[type] ?? []).push(fn),
    querySelectorAll: (_sel: string) => opts.plans ?? [],
  };
  const ctx: Record<string, unknown> = {
    name: opts.name ?? "",
    document,
    setTimeout: (fn: () => void) => timers.push(fn),
    clearTimeout: (n: number) => void (timers[n - 1] = () => {}),
    Date,
    String,
  };
  if (opts.observer) {
    ctx.IntersectionObserver = function (this: unknown, cb: typeof seen) {
      seen = cb;
      return {
        observe: (target: unknown) => void observed.push(target),
        disconnect: () => {},
      };
    };
  }
  ctx.window = ctx;
  ctx.parent = opts.framed ? { name: "stage" } : ctx;
  ctx.fbq = (...args: unknown[]) => void calls.push(args);
  vm.createContext(ctx);
  vm.runInContext(pixelAutoEventsScript(autoEventsConfig(pathname)), ctx);
  return {
    calls,
    observed,
    /** the browser reports that element came into view */
    show: (target: unknown) => seen([{ isIntersecting: true, target }]),
    fire: (type: string, target: FakeEl) =>
      (listeners[type] ?? []).forEach((fn) => fn({ target })),
    /** run what was put off (the search's pause) */
    settle: () => timers.splice(0).forEach((fn) => fn()),
    named: (name: string) =>
      calls.filter((c) => c[0] === "track" && c[1] === name),
  };
}

/** a link, as a click's target */
function link(href: string, attrs: Record<string, string> = {}): FakeEl {
  const a = el({ href, ...attrs });
  a.up["a[href]"] = a;
  a.up["a,button"] = a;
  return a;
}

describe("REQ-1274 every Meta standard event has its moment, or a reason it has none", () => {
  it("REQ-1274 the catalogue names Meta's seventeen standard events, each once, in Meta's order", () => {
    expect([...STANDARD_EVENT_NAMES]).toEqual(META_STANDARD_EVENTS);
    expect(STANDARD_EVENTS.map((e) => e.name)).toEqual(META_STANDARD_EVENTS);
  });

  it("REQ-1274 fifteen are tracked, each at a moment it says; the two the product has no moment for say why", () => {
    const untracked = STANDARD_EVENTS.filter((e) => e.when.length === 0);
    expect(untracked.map((e) => e.name)).toEqual(["AddToWishlist", "Donate"]);
    for (const e of untracked) {
      expect([e.name, (e.whyNot ?? "").length > 20]).toEqual([e.name, true]);
      expect([e.name, e.server]).toEqual([e.name, false]);
    }
    for (const e of STANDARD_EVENTS.filter((x) => x.when.length > 0)) {
      expect([e.name, e.whyNot]).toEqual([e.name, undefined]);
      expect([e.name, e.when.every((w) => w.trim().length > 15)]).toEqual([
        e.name,
        true,
      ]);
    }
    // the conversions the server also reports (the same event id, so Meta counts one)
    expect(STANDARD_EVENTS.filter((e) => e.server).map((e) => e.name)).toEqual([
      "CompleteRegistration",
      "Contact",
      "InitiateCheckout",
      "Lead",
      "Purchase",
      "Schedule",
      "StartTrial",
      "SubmitApplication",
      "Subscribe",
    ]);
  });
});

describe("REQ-1274 CompleteRegistration is the account's first landing on the dashboard", () => {
  const since = Date.parse(REGISTRATION_AT_DASHBOARD_SINCE);
  const fresh = {
    id: "u_1",
    createdAt: new Date(since + 60_000).toISOString(),
  };
  const own = { impersonating: false, acting: false };


  it("REQ-1274 the rule begins the instant its release went live on production (2026-12-11 23:40:45Z): an account made before it was counted at the wizard, so it is never due here", () => {
    expect(REGISTRATION_AT_DASHBOARD_SINCE).toBe("2026-12-11T23:40:45.000Z");
    // made a minute before the release: counted by the old rule, not due; a minute after: due
    expect(registrationDue({ id: "u", createdAt: "2026-12-11T23:39:45.000Z" }, { impersonating: false, acting: false })).toBe(false);
    expect(registrationDue({ id: "u", createdAt: "2026-12-11T23:41:45.000Z" }, { impersonating: false, acting: false })).toBe(true);
  });
  it("REQ-1274 the event is CompleteRegistration with the account's id and status true", () => {
    expect(registrationEvent("u_1")).toEqual({
      name: "CompleteRegistration",
      eventId: "reg:u_1",
      params: { status: true },
    });
  });

  it("REQ-1274 due for the account's own person, on an account made since the rule began and not counted yet", () => {
    expect(registrationDue(fresh, own)).toBe(true);
    expect(
      registrationDue({
        ...fresh,
        superAdmin: false,
        registrationReportedAt: null,
      }, own),
    ).toBe(true);
  });

  it("REQ-1274 never twice: an account whose registration was counted is not due again, on any browser", () => {
    expect(
      registrationDue({
        ...fresh,
        registrationReportedAt: "2026-12-12T10:00:00.000Z",
      }, own),
    ).toBe(false);
  });

  it("REQ-1274 an account made before the rule began counted at the wizard — never again at the dashboard", () => {
    expect(
      registrationDue({
        id: "u_old",
        createdAt: new Date(since - 1).toISOString(),
      }, own),
    ).toBe(false);
    expect(
      registrationDue(
        { id: "u_old", createdAt: "2026-06-01T00:00:00.000Z" },
        own,
      ),
    ).toBe(false);
    // an account with no readable date cannot be shown to be new
    expect(registrationDue({ id: "u_x" }, own)).toBe(false);
    expect(registrationDue({ id: "u_x", createdAt: "soon" }, own)).toBe(false);
  });

  it("REQ-1274 never staff, never a staff member acting as the person, never an invited editor in someone else's account, never nobody", () => {
    expect(registrationDue({ ...fresh, superAdmin: true }, own)).toBe(false);
    expect(registrationDue(fresh, { impersonating: true, acting: false })).toBe(
      false,
    );
    expect(registrationDue(fresh, { impersonating: false, acting: true })).toBe(
      false,
    );
    expect(registrationDue(null, own)).toBe(false);
    expect(registrationDue(undefined, own)).toBe(false);
  });

  it("REQ-1274 the dashboard is not a pixel page: it loads the pixel for the one registration landing only, quietly", () => {
    expect(isPixelPage("/dashboard")).toBe(false);
    const cfg = {
      mode: "fake" as const,
      id: FAKE_PIXEL_ID,
      loader: FAKE_PIXEL_LOADER,
    };
    const quiet = pixelBootScript(cfg, { quiet: true });
    const at = quiet.indexOf(
      `fbq('set','autoConfig',false,'${FAKE_PIXEL_ID}');`,
    );
    expect(at).toBeGreaterThan(-1);
    // Meta: "above the init call"
    // (REQ-1287 — the init call goes on with the browser's persistent id)
    const initAt = quiet.indexOf(`fbq('init','${FAKE_PIXEL_ID}'`);
    expect(initAt).toBeGreaterThan(-1);
    expect(at).toBeLessThan(initAt);
    expect(pixelBootScript(cfg)).not.toContain("autoConfig");
    expect(pixelBootScript(cfg, {})).toBe(pixelBootScript(cfg));
  });

  it("REQ-1274 the company's pages carry the pixel; the policies and a customer's document still do not", () => {
    for (const p of ["/contact", "/about", "/our-clients", "/contact/"]) {
      expect([p, isPixelPage(p)]).toEqual([p, true]);
    }
    for (
      const p of [
        "/privacy",
        "/terms",
        "/refund-policy",
        "/sms-terms",
        "/assistant",
        "/q/abc",
        "/i/abc",
        "/invoices",
      ]
    ) {
      expect([p, isPixelPage(p)]).toEqual([p, false]);
    }
  });
});

describe("REQ-1274 the plan's events carry the plan and its price", () => {
  it("REQ-1274 a plan is a product worth its monthly price in dollars; a custom plan and an unknown one are not", () => {
    expect(planParams("monster")).toEqual({
      value: 99,
      currency: "USD",
      content_ids: ["monster"],
      content_type: "product",
      content_name: "Monster",
    });
    expect(planParams("free")?.value).toBe(0);
    expect(planParams("assist")?.value).toBe(199);
    expect(planParams("projects")).toBeNull();
    expect(planParams("nope")).toBeNull();
  });

  it("REQ-1274 InitiateCheckout — a paid plan handed to the pay page: one id per plan, account and day; never for free", () => {
    const at = Date.parse("2026-12-11T23:59:59.000Z");
    expect(checkoutEvent("monster", "u_1", at)).toEqual({
      name: "InitiateCheckout",
      eventId: "checkout:monster:u_1:20261211",
      params: {
        value: 99,
        currency: "USD",
        content_ids: ["monster"],
        content_type: "product",
        content_name: "Monster",
        num_items: 1,
      },
    });
    expect(checkoutEvent("monster", "u_1", at + 1000)?.eventId).toBe(
      "checkout:monster:u_1:20261212",
    );
    expect(checkoutEvent("free", "u_1", at)).toBeNull();
    expect(checkoutEvent("projects", "u_1", at)).toBeNull();
    expect(checkoutEvent("monster", "", at)).toBeNull();
  });

  it("REQ-1274 the receipt's way back is three events: AddPaymentInfo, Purchase (value and currency, as Meta requires) and Subscribe", () => {
    const events = receiptEvents("sub:assist:due_9");
    expect(events.map((e) => [e.name, e.eventId])).toEqual([
      ["AddPaymentInfo", "card:assist:due_9"],
      ["Purchase", "buy:assist:due_9"],
      ["Subscribe", "sub:assist:due_9"],
    ]);
    const purchase = events[1];
    expect(purchase.params).toEqual({
      value: 199,
      currency: "USD",
      content_ids: ["assist"],
      content_type: "product",
      content_name: "Monster Assist",
      num_items: 1,
    });
    expect(events[0].params).toMatchObject({
      value: 199,
      currency: "USD",
      content_ids: ["assist"],
    });
    expect(events[2].params).toMatchObject({
      value: 199,
      currency: "USD",
      predicted_ltv: 199 * 12,
    });
    // anything that is not a paid plan's marker is nothing at all
    for (
      const bad of [
        null,
        undefined,
        "",
        "lead",
        "sub:free:x",
        "sub:nope:x",
        "trial:u_1",
      ]
    ) {
      expect([bad, receiptEvents(bad)]).toEqual([bad, []]);
    }
  });

  it("REQ-1274 StartTrial — the account's first plan is Monster Free: read back from the marker the pick puts on its way back", () => {
    expect(trialMarker("u_1")).toBe("trial:u_1");
    // the rule both sides use: free stored, nothing before it
    expect(isTrialStart(null, { status: "free" })).toBe(true);
    expect(isTrialStart(undefined, { status: "free" })).toBe(true);
    expect(isTrialStart({ status: "pending" }, { status: "free" })).toBe(false);
    expect(isTrialStart({ status: "active" }, { status: "free" })).toBe(false);
    expect(isTrialStart(null, { status: "pending" })).toBe(false);
    expect(isTrialStart(null, null)).toBe(false);
    expect(trialEventFrom("trial:u_1")).toEqual({
      name: "StartTrial",
      eventId: "trial:u_1",
      params: {
        value: 0,
        currency: "USD",
        predicted_ltv: 0,
        content_ids: ["free"],
        content_type: "product",
        content_name: "Monster Free",
      },
    });
    for (
      const bad of [
        null,
        undefined,
        "",
        "trial:",
        "trial:a b",
        "sub:monster:x",
        "trial:<script>",
      ]
    ) {
      expect([bad, trialEventFrom(bad)]).toEqual([bad, null]);
    }
  });
});

describe("REQ-1274 the forms' events carry the id the server's copy carries", () => {
  const lead = leadEvent("+15125550123");

  it("REQ-1274 a demo on a day is a Schedule; a call-me is a Contact; a Monster Assist request is a SubmitApplication", () => {
    const key = lead.eventId.replace(/^lead:/, "");
    expect(demoRequestEvents("demo", lead.eventId, "2026-12-15")).toEqual([
      {
        name: "Schedule",
        eventId: `schedule:${key}:2026-12-15`,
        params: { content_name: "demo" },
      },
    ]);
    expect(demoRequestEvents("call", lead.eventId)).toEqual([
      {
        name: "Contact",
        eventId: `contact:${key}`,
        params: { contact_method: "callback" },
      },
    ]);
    expect(demoRequestEvents("assist", lead.eventId)).toEqual([
      {
        name: "SubmitApplication",
        eventId: `apply:${key}`,
        params: { content_name: "monster-assist" },
      },
    ]);
    // without the server's id there is nothing to deduplicate against: nothing is sent
    expect(demoRequestEvents("demo", "", "2026-12-15")).toEqual([]);
    expect(demoRequestEvents("demo", "nonsense")).toEqual([]);
  });

  it("REQ-1274 the contact form is a Contact, keyed by the address (or the number's last ten digits) — never the address itself", () => {
    const a = contactFormEvent({ email: " Marta@Example.com ", phone: "" });
    const b = contactFormEvent({
      email: "marta@example.com",
      phone: "(512) 555-0123",
    });
    expect(a).not.toBeNull();
    expect(a!.name).toBe("Contact");
    expect(a!.eventId).toMatch(/^contact:[0-9a-f]{8}$/);
    expect(a!.eventId).toBe(b!.eventId);
    expect(a!.eventId).not.toContain("marta");
    expect(a!.params).toEqual({ contact_method: "form" });
    // no address: the number, however it was typed
    const p1 = contactFormEvent({ phone: "+1 (512) 555-0123" });
    const p2 = contactFormEvent({ phone: "512.555.0123" });
    expect(p1!.eventId).toBe(p2!.eventId);
    expect(p1!.eventId).not.toBe(a!.eventId);
    expect(contactFormEvent({})).toBeNull();
    expect(contactFormEvent({ email: "  ", phone: "12" })).toBeNull();
  });

  it("REQ-1274 CustomizeProduct — the account put its logo on its paperwork: once per account", () => {
    expect(logoEvent("u_1")).toEqual({
      name: "CustomizeProduct",
      eventId: "logo:u_1",
      params: { content_name: "logo" },
    });
  });
});

describe("REQ-1274 the site-wide script reports the views, the clicks and the search", () => {
  it("REQ-1274 the page's own facts: which page is a landing page, which is a page of the app, the plans' prices, DocuMonster's own contact links", () => {
    const landing = autoEventsConfig("/landing4/");
    expect(landing).toMatchObject({
      path: "/landing4",
      landing: true,
      app: false,
      watchPlans: true,
    });
    expect(landing.plans.monster).toEqual({ name: "Monster", value: 99 });
    expect(landing.plans.free).toEqual({ name: "Monster Free", value: 0 });
    expect(landing.plans.projects).toBeUndefined();
    expect(landing.contacts).toEqual([
      "tel:+18553628666",
      "sms:+18553628666",
      "mailto:hello@documonster.com",
    ]);
    expect(autoEventsConfig("/settings")).toMatchObject({
      landing: false,
      app: true,
      watchPlans: true,
    });
    expect(autoEventsConfig("/welcome")).toMatchObject({
      landing: false,
      app: true,
      watchPlans: true,
    });
    expect(autoEventsConfig("/plan/pay")).toMatchObject({
      landing: false,
      app: true,
    });
    expect(autoEventsConfig("/contact")).toMatchObject({
      landing: false,
      app: false,
      watchPlans: false,
    });
    expect(autoEventsConfig("/signup")).toMatchObject({
      landing: false,
      app: false,
      watchPlans: false,
    });
  });

  it("REQ-1274 ViewContent — a landing page opened; and its plans, once they are on the page", () => {
    const monster = el({ "data-plan": "monster" });
    const assist = el({ "data-plan": "assist" });
    const custom = el({ "data-plan": "projects" });
    const p = pageFor("/landing2", {
      plans: [monster, assist, custom, monster],
    });
    expect(p.named("ViewContent").map((c) => c[2])).toEqual([
      { content_name: "/landing2", content_category: "landing_page" },
      {
        content_category: "plans",
        content_type: "product",
        content_ids: ["monster", "assist"],
      },
    ]);
    // a page that is not a landing page and shows no plan: no ViewContent
    expect(pageFor("/contact").named("ViewContent")).toEqual([]);
    // the wizard's cards are forms: the plan is the form's planId
    const card = el({ action: "/plan/pick" }, {
      down: { 'input[name="planId"]': el({}, { value: "free" }) },
    });
    expect(
      pageFor("/welcome", { plans: [card] }).named("ViewContent").map((c) =>
        c[2]
      ),
    ).toEqual([
      {
        content_category: "plans",
        content_type: "product",
        content_ids: ["free"],
      },
    ]);
  });

  it("REQ-1274 ViewContent — the plans count once they come INTO VIEW; a plan card's form has no box of its own (display: contents), so its button is what is watched", () => {
    // a landing page's pricing cards are boxes: each is watched itself, and nothing is sent until one shows
    const monster = el({ "data-plan": "monster" });
    const landing = pageFor("/landing2", { plans: [monster], observer: true });
    expect(landing.observed).toEqual([monster]);
    expect(
      landing.named("ViewContent").map((c) =>
        (c[2] as { content_category: string }).content_category
      ),
    ).toEqual(["landing_page"]);
    landing.show(monster);
    landing.show(monster);
    expect(
      landing.named("ViewContent").map((c) =>
        (c[2] as { content_category: string }).content_category
      ),
    ).toEqual(["landing_page", "plans"]);

    // the wizard's and Settings' cards: front-end/static/plan-cards.css lays the FORM out as
    // `display: contents` — no box, so the browser never reports it in view; the card's button is the box
    expect(read("front-end/static/plan-cards.css")).toMatch(
      /\.plan-card-form \{\s*display: contents;/,
    );
    const button = el({ type: "submit" });
    const card = el({ action: "/plan/pick" }, {
      down: { 'input[name="planId"]': el({}, { value: "monster" }), button },
    });
    const wizard = pageFor("/welcome", { plans: [card], observer: true });
    expect(wizard.observed).toEqual([button]);
    expect(wizard.named("ViewContent")).toEqual([]);
    wizard.show(button);
    expect(wizard.named("ViewContent").map((c) => c[2])).toEqual([
      {
        content_category: "plans",
        content_type: "product",
        content_ids: ["monster"],
      },
    ]);
  });

  it("REQ-1274 Contact — a click on a phone, text or email link; on a page of the app only DocuMonster's own", () => {
    const p = pageFor("/contact");
    p.fire("click", link("tel:+18553628666"));
    p.fire("click", link("mailto:hello@documonster.com?subject=Hi"));
    p.fire("click", link("sms:+18553628666"));
    p.fire("click", link("https://example.com/"));
    p.fire("click", el());
    expect(p.named("Contact").map((c) => c[2])).toEqual([
      { contact_method: "phone" },
      { contact_method: "email" },
      { contact_method: "text" },
    ]);
    const app = pageFor("/settings");
    app.fire("click", link("tel:+15125550123")); // a customer's number on a page of the app
    app.fire("click", link("mailto:someone@example.com"));
    expect(app.named("Contact")).toEqual([]);
    app.fire("click", link("TEL:+18553628666"));
    expect(app.named("Contact").map((c) => c[2])).toEqual([{
      contact_method: "phone",
    }]);
  });

  it("REQ-1274 FindLocation — a click on DocuMonster's address", () => {
    const p = pageFor("/");
    p.fire(
      "click",
      link("https://www.google.com/maps/search/?api=1&query=x", {
        "data-px-location": "",
      }),
    );
    expect(p.named("FindLocation").map((c) => c[2])).toEqual([{
      content_name: "office",
    }]);
    expect(p.named("Contact")).toEqual([]);
  });

  it("REQ-1274 AddToCart — a plan's button on a pricing section, with the plan and its price; a custom plan's is not one", () => {
    const p = pageFor("/landing4");
    const card = el({ "data-plan": "assist" });
    const button = link("/signup");
    button.up["[data-plan]"] = card;
    p.fire("click", button);
    expect(p.named("AddToCart").map((c) => c[2])).toEqual([
      {
        value: 199,
        currency: "USD",
        content_ids: ["assist"],
        content_type: "product",
        content_name: "Monster Assist",
      },
    ]);
    const customCard = el({ "data-plan": "projects" });
    const talk = link("/contact");
    talk.up["[data-plan]"] = customCard;
    p.fire("click", talk);
    // the card's text is not a button: a click on it adds nothing
    const text = el();
    text.up["[data-plan]"] = card;
    p.fire("click", text);
    expect(p.named("AddToCart").length).toBe(1);
  });

  it("REQ-1274 a plan card pressed in the app: AddToCart, and for a paid plan InitiateCheckout with the id the server's copy carries", () => {
    const p = pageFor("/welcome");
    const paid = el(
      { action: "/plan/pick", "data-px-user": "u_1" },
      { down: { 'input[name="planId"]': el({}, { value: "monster" }) } },
    );
    p.fire("submit", paid);
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    expect(p.named("AddToCart").map((c) => c[2])).toEqual([
      {
        value: 99,
        currency: "USD",
        content_ids: ["monster"],
        content_type: "product",
        content_name: "Monster",
      },
    ]);
    expect(p.named("InitiateCheckout")).toEqual([[
      "track",
      "InitiateCheckout",
      {
        value: 99,
        currency: "USD",
        content_ids: ["monster"],
        content_type: "product",
        content_name: "Monster",
        num_items: 1,
      },
      { eventID: `checkout:monster:u_1:${day}` },
    ]]);
    expect(p.named("InitiateCheckout")[0][3]).toEqual({
      eventID: checkoutEvent("monster", "u_1", Date.now())!.eventId,
    });

    const free = el({ action: "/plan/pick" }, {
      down: { 'input[name="planId"]': el({}, { value: "free" }) },
    });
    const q = pageFor("/settings");
    q.fire("submit", free);
    q.fire("submit", el({ action: "/somewhere-else" }));
    expect(q.named("AddToCart").map((c) => (c[2] as { value: number }).value))
      .toEqual([0]);
    expect(q.named("InitiateCheckout")).toEqual([]);
  });

  it("REQ-1274 Search — what was typed in a field the page marks, once it settles, once per page view; never an unmarked field", () => {
    const p = pageFor("/welcome");
    const field = el({ "data-px-search": "state" }, { value: "te" });
    p.fire("input", field);
    field.value = "  texas ";
    p.fire("input", field);
    p.settle();
    field.value = "tennessee";
    p.fire("input", field);
    p.settle();
    expect(p.named("Search").map((c) => c[2])).toEqual([
      { search_string: "texas", content_category: "state" },
    ]);
    const q = pageFor("/settings");
    q.fire("input", el({}, { value: "Marta Ruiz" })); // the app's own search: a customer's name never leaves
    q.fire("input", el({ "data-px-search": "state" }, { value: "t" })); // one letter is not a search
    q.settle();
    expect(q.named("Search")).toEqual([]);
  });

  it("REQ-1274 nothing at all inside the demo stage's frame; the page's facts cannot close the script", () => {
    const framed = pageFor("/landing2", {
      framed: true,
      name: REPLICA_FRAME_NAME,
      plans: [el({ "data-plan": "monster" })],
    });
    framed.fire("click", link("tel:+18553628666"));
    expect(framed.calls).toEqual([]);
    expect(
      pixelAutoEventsScript({
        ...autoEventsConfig("/"),
        path: "/</script><b>",
      }),
    ).not.toContain("</script>");
  });
});

describe("REQ-1274 the pages are wired to it", () => {
  it("REQ-1274 the dashboard's gate asks whether this landing is the registration; the shell boots the pixel for it and renders the event", () => {
    const gate = read("front-end/routes/dashboard/_middleware.ts");
    expect(gate).toMatch(
      /claimRegistration\(ctx\.req, user, remoteIp\(ctx\.info\)\)/,
    );
    expect(gate).toMatch(/ctx\.state\.pixelEvents = \[/);
    const shell = read("front-end/routes/_app.tsx");
    expect(shell).toMatch(
      /<MetaPixel\s+path=\{url\.pathname\}\s+events=\{ctx\.state\.pixelEvents\}\s*\/>/,
    );
    const pixel = read("front-end/components/MetaPixel.tsx");
    expect(pixel).toMatch(/pixelAutoEventsScript\(autoEventsConfig\(path\)\)/);
    expect(pixel).toMatch(/pixelBootScript\(CONFIG, \{ quiet: !funnel, load: LOAD \}\)/);
    const claim = read("front-end/lib/pixel-registration.ts");
    expect(claim).toMatch(/"\/me\/registration"/);
    expect(claim).toMatch(/registrationDue\(/);
  });

  it("REQ-1274 the assistant asks too — the wizard hands a finished setup there — but only once nothing keeps the dashboard shut", () => {
    // the wizard's two ways out both go to the assistant, not the dashboard (REQ-797)
    const wizard = read("front-end/islands/WelcomeWizard.tsx");
    expect(
      (wizard.match(/globalThis\.location\.href = "\/assistant";/g) ?? [])
        .length,
    ).toBe(2);
    expect(wizard).not.toMatch(/location\.href = "\/dashboard/);
    const gate = read("front-end/routes/assistant/_middleware.ts");
    expect(gate).toMatch(
      /claimRegistration\(\s*ctx\.req,\s*user,\s*remoteIp\(ctx\.info\),/,
    );
    expect(gate).toMatch(
      /const open = await dashboardGateQuestions\(ctx\.req\);/,
    );
    expect(gate).toMatch(/return open !== null && open\.length === 0;/);
    expect(gate).toMatch(/ctx\.state\.pixelEvents = \[registered\]/);
    // neither page is a pixel page: the pixel loads there for the one landing only
    expect([isPixelPage("/assistant"), isPixelPage("/dashboard")]).toEqual([
      false,
      false,
    ]);
  });

  it("REQ-1274 the wizard no longer counts a registration; the receipt's way back and the first free pick are counted where they land", () => {
    const welcome = read("front-end/routes/welcome.tsx");
    expect(welcome).not.toMatch(/registrationForRequest|registrationEvent/);
    for (const page of [welcome, read("front-end/routes/settings/index.tsx")]) {
      expect(page).toMatch(/receiptEvents\(/);
      expect(page).toMatch(/trialEventFrom\(/);
    }
    const pick = read("front-end/routes/plan/pick.tsx");
    expect(pick).toMatch(/trialMarker\(user\.id\)/);
    // the browser's StartTrial follows the server's rule: the reply to the pick says it is the first plan
    expect(pick).toMatch(
      /r\.data\.trialStarted === true && r\.data\.status === "free"/,
    );
    const me = read("backend/src/users/entrypoints/me-controller/mod.ts");
    expect(me).toMatch(
      /isTrialStart\(prior, plan\) \? \{ \.\.\.plan, trialStarted: true \} : plan/,
    );
    expect(
      read("backend/src/users/domain/coordinators/account-conversions/mod.ts"),
    ).toMatch(/isTrialStart\(prior, plan\)/);
  });

  it("REQ-1274 the forms report their event once the server took them; the logo, the search field, the plan cards and the address are marked", () => {
    const client = read("front-end/clients/landing.ts");
    expect(client).toMatch(/demoRequestEvents\(/);
    expect(client).toMatch(/contactFormEvent\(/);
    const wizard = read("front-end/islands/WelcomeWizard.tsx");
    expect(wizard).toMatch(/data-px-search="state"/);
    expect(wizard).toMatch(/logoEvent\(/);
    expect(read("front-end/components/PlanCards.tsx")).toMatch(
      /data-px-user=\{pxUser\}/,
    );
    const address = read("front-end/components/SiteAddress.tsx");
    expect(address).toMatch(/data-px-location/);
    expect(address).toMatch(/BUSINESS_MAP_HREF/);
    for (
      const page of [
        "front-end/routes/index.tsx",
        "front-end/routes/landing.tsx",
      ]
    ) {
      expect([
        page,
        (read(page).match(/data-plan=\{PUBLIC_PLANS\[\d\]\.id\}/g) ?? [])
          .length >= 3,
      ]).toEqual([page, true]);
    }
  });

  it("REQ-1274 the fake loader also writes every call to the console, so a story can read an event sent on the way out of a page", () => {
    const fake = read("front-end/static/meta-pixel-fake.js");
    // run it: the queued calls and a later one are each one "[pm-pixel]" line, as JSON
    const lines: string[] = [];
    const queued = [["init", "000000000000000"], ["track", "PageView"]];
    const fbq: Record<string, unknown> = { queue: queued.slice() };
    const ctx: Record<string, unknown> = {
      fbq,
      console: { debug: (line: string) => void lines.push(line) },
      document: {
        documentElement: { setAttribute: () => {}, appendChild: () => {} },
        body: null,
        addEventListener: () => {},
        createElement: () => ({ setAttribute: () => {}, style: {} }),
      },
      JSON,
      Array,
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(fake, ctx);
    (fbq.callMethod as (...a: unknown[]) => void)("track", "AddToCart", {
      value: 99,
    });
    expect(lines).toEqual([
      '[pm-pixel]["init","000000000000000"]',
      '[pm-pixel]["track","PageView"]',
      '[pm-pixel]["track","AddToCart",{"value":99}]',
    ]);
    expect((ctx.__pmPixel as unknown[][]).length).toBe(3);
  });
});

describe("REQ-1274 the privacy policy says what is shared with Meta now", () => {
  const textOf = (
    doc: {
      sections: readonly {
        heading: string;
        blocks:
          readonly ({
            kind: string;
            text?: string;
            items?: readonly string[];
          })[];
      }[];
    },
    heading: string,
  ) =>
    doc.sections.find((s) => s.heading === heading)!.blocks.map((b) =>
      b.kind === "list" ? (b.items ?? []).join(" ") : b.text ?? ""
    ).join(" ");

  it("REQ-1274 in English: the company's pages too, the wider events, and the server's reports with contact details only as one-way hashes — no flat promise that nothing of them is sent", () => {
    const en = textOf(PRIVACY_POLICY, "Cookies and Analytics");
    expect(en).toMatch(
      /Our marketing, company and sign-up pages use the Meta Pixel/,
    );
    expect(en).toMatch(/a page or a plan was viewed/);
    expect(en).toMatch(/a verification code, a demo or a call was requested/);
    expect(en).toMatch(/a contact link or form was used/);
    expect(en).toMatch(/a plan was chosen or purchased/);
    expect(en).toMatch(/report these events to Meta from our servers/);
    expect(en).toMatch(/sent only as one-way hashes \(SHA-256\)/);
    expect(en).toMatch(
      /We do not send Meta your phone number or email address in readable form, or the contents of your documents\./,
    );
    expect(en).not.toMatch(
      /We do not send Meta your phone number, email address, or the contents/,
    );
  });

  it("REQ-1274 in Spanish: the same, said the same way", () => {
    const es = textOf(PRIVACY_POLICY_ES, "Cookies y análisis");
    expect(es).toMatch(
      /Nuestras páginas de marketing, de la empresa y de registro usan el Meta Pixel/,
    );
    expect(es).toMatch(/que se vio una página o un plan/);
    expect(es).toMatch(
      /un código de verificación, una demostración o una llamada/,
    );
    expect(es).toMatch(/un enlace o un formulario de contacto/);
    expect(es).toMatch(/que se eligió o se compró un plan/);
    expect(es).toMatch(
      /informar estos eventos a Meta desde nuestros servidores/,
    );
    expect(es).toMatch(/únicamente como hashes unidireccionales \(SHA-256\)/);
    expect(es).toMatch(
      /No enviamos a Meta su número de teléfono ni su correo electrónico en forma legible, ni el contenido de sus documentos\./,
    );
    expect(es).not.toMatch(
      /No enviamos a Meta su número de teléfono, su correo electrónico ni el contenido/,
    );
  });
});
