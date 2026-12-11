/**
 * REQ-1274 — Raphael, 2026-12-11: "we want to track every single event detailed here
 * https://eventsmanager.facebook.com/business/help/402791146561655 everything we possibly can. the
 * biggest thing is register complete that happens when the user lands on the dashboard."
 *
 * Meta's standard events, as a person makes each one happen (shared/meta-pixel/standard-events.ts
 * says what each is; front-end/components/MetaPixel.tsx puts the site-wide script on the page):
 * every story does the thing in the browser and reads what the pixel was told — the fake loader on
 * the gate, Meta's own requests on the real services (./_pixel.ts). CompleteRegistration on the
 * dashboard, and the rule for staff, are in meta-pixel.e2e.test.ts beside the stories they replace;
 * SubmitApplication is read at the end of the Monster Assist form's own story
 * (e2e/try-monster-assist/lead-journey.e2e.test.ts).
 */
import { Buffer } from "node:buffer";
import { story, type StoryTools } from "#shots";
import { answerQuestions } from "../_shared/onboarding-answers.ts";
import { contactFormEvent } from "../../shared/meta-pixel/standard-events.ts";
import {
  digits,
  english,
  fillStep,
  frame,
  hasPixel,
  named,
  pickPayAndGoBack,
  ribbonSays,
  signIn,
  watchSent,
} from "./_pixel.ts";

/** a 1×1 transparent PNG — the logo the wizard's story picks */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** a UTC day as eight digits — the day a checkout's id carries */
const dayKey = (ms: number) =>
  new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");

/** an island may not be hydrated when its button appears: press until what it does shows */
async function clickUntil(
  page: StoryTools["page"],
  selector: string,
  done: () => Promise<boolean>,
): Promise<void> {
  for (let attempt = 0; attempt < 12; attempt++) {
    if (await done()) return;
    await page.locator(selector).first().click({ timeout: 5_000 }).catch(
      () => {},
    );
    for (let i = 0; i < 10; i++) {
      if (await done()) return;
      await page.waitForTimeout(150);
    }
  }
  throw new Error(`"${selector}" never did what it is for`);
}

const count = (page: StoryTools["page"], selector: string) =>
  page.locator(selector).count();

Deno.test("REQ-1274: a person who skips setup lands on the assistant — that landing is the registration, once; the wizard before it and the dashboard after it count nothing", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const sent = watchSent(page);
    // the name is on file: it is the one question "Skip setup for now" cannot put off (REQ-504)
    const { auth, userId } = await signIn(http, page, baseUrl, {
      name: "Skip Story",
    });
    // the wizard — where it used to be counted (REQ-080): the pixel is there, the registration is not
    await page.goto("/welcome");
    await page.locator("[data-cy='welcome-continue']").waitFor({
      timeout: 60_000,
    });
    await sent.until("PageView");
    await sent.settle();
    expect.eq(
      named(sent.take(), "CompleteRegistration").length,
      0,
      "the wizard is not the registration any more",
    );
    // the assistant in the MIDDLE of setup (the wizard's side trips land there): nothing
    await page.goto("/assistant");
    await page.waitForLoadState("domcontentloaded");
    expect(
      !(await hasPixel(page)),
      "the assistant mid-setup carries no pixel",
    );
    expect.eq(sent.take().length, 0, "and nothing was sent");
    let me = await (await http("/api/me", { headers: auth })).json();
    expect.eq(
      me.registrationReportedAt ?? null,
      null,
      "the account's registration is still its own to make",
    );
    // "Skip setup for now": every open question is deferred and the person lands on the assistant
    await page.goto("/welcome");
    await page.locator(".welcome__escape").waitFor({ timeout: 60_000 });
    await clickUntil(
      page,
      ".welcome__escape",
      () => Promise.resolve(new URL(page.url()).pathname === "/assistant"),
    );
    const regs = await sent.until("CompleteRegistration");
    await frame(page);
    await ribbonSays(page, expect, "CompleteRegistration");
    expect.eq(regs.length, 1, "one CompleteRegistration on the assistant");
    expect.eq(regs[0].eventId, `reg:${userId}`, "keyed by the account");
    await sent.settle();
    const landing = sent.take();
    expect.eq(
      named(landing, "CompleteRegistration").length,
      1,
      "and only the one",
    );
    expect.eq(
      await count(page, "script[data-meta-pixel-auto]"),
      0,
      "the assistant gets the event, not the site-wide script",
    );
    me = await (await http("/api/me", { headers: auth })).json();
    expect(
      typeof me.registrationReportedAt === "string",
      `the account's record keeps when (${me.registrationReportedAt})`,
    );
    // from here on neither page carries the pixel
    for (const path of ["/assistant", "/dashboard"]) {
      await page.goto(path);
      await page.waitForLoadState("domcontentloaded");
      expect.eq(
        new URL(page.url()).pathname,
        path,
        `${path} opens (setup was skipped)`,
      );
      expect(!(await hasPixel(page)), `${path}: no pixel on a later load`);
    }
    await sent.settle();
    expect.eq(sent.take().length, 0, "nothing more was sent");
  }));

Deno.test("REQ-1274: on a landing page — ViewContent when it opens and when its plans come into view, AddToCart on a plan's button, Contact on the phone link, FindLocation on the address", (t) =>
  story(t, async ({ page, expect, baseUrl }) => {
    const sent = watchSent(page);
    await english(page, baseUrl);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await expect.see("DocuMonster");
    let views = await sent.until("ViewContent");
    await sent.settle();
    expect.eq(views.length, 1, "one ViewContent: the page was opened");
    expect.eq(
      [views[0].params.content_category, views[0].params.content_name].join(
        " ",
      ),
      "landing_page /",
      "it names the landing page",
    );
    let got = sent.take();
    expect.eq(
      ["AddToCart", "Contact", "FindLocation", "Search", "InitiateCheckout"]
        .filter((n) => named(got, n).length > 0).join(","),
      "",
      "nothing else for just opening it",
    );

    // the pricing section scrolled into view: the plans were seen — once
    await page.locator("[data-plan='monster']").scrollIntoViewIfNeeded();
    views = await sent.until("ViewContent");
    expect.eq(views.length, 1, "one ViewContent: the plans came into view");
    expect.eq(views[0].params.content_category, "plans", "it is the plans");
    expect(
      ["free", "monster", "assist"].every((id) =>
        (views[0].params.content_ids ?? "").includes(id)
      ),
      `it names the priced plans (${views[0].params.content_ids})`,
    );
    await frame(page);
    await ribbonSays(page, expect, "ViewContent");
    sent.take();
    await page.locator("[data-plan='free']").scrollIntoViewIfNeeded();
    await page.locator("#contact").scrollIntoViewIfNeeded();
    await page.locator("[data-plan='monster']").scrollIntoViewIfNeeded();
    await sent.settle(900);
    expect.eq(
      named(sent.take(), "ViewContent").length,
      0,
      "not again when they scroll back into view",
    );

    // a plan's button: AddToCart with that plan's price
    await page.locator("[data-plan='monster'] a.tier-cta").click();
    const carts = await sent.until("AddToCart");
    expect.eq(carts.length, 1, "one AddToCart for the button");
    expect.eq(
      [carts[0].params.value, carts[0].params.currency].join(" "),
      "99 USD",
      "Monster's price",
    );
    expect(
      (carts[0].params.content_ids ?? "").includes("monster"),
      `it names the plan (${carts[0].params.content_ids})`,
    );
    await frame(page);
    await ribbonSays(page, expect, "AddToCart $99");
    sent.take();

    // the phone link and the address — kept from leaving the page (a dialler, a map in a new tab)
    await page.evaluate(() => {
      for (
        const a of document.querySelectorAll(
          "a[href^='tel:'], a[data-px-location]",
        )
      ) a.addEventListener("click", (e) => e.preventDefault());
    });
    await page.locator("a.footer-phone").first().click();
    const contacts = await sent.until("Contact");
    expect.eq(contacts.length, 1, "one Contact for the phone link");
    expect.eq(contacts[0].params.contact_method, "phone", "by phone");
    const address = page.locator("a[data-px-location]").first();
    expect(
      ((await address.getAttribute("href")) ?? "").startsWith(
        "https://www.google.com/maps/search/",
      ),
      "the address opens on a map",
    );
    await address.click();
    const found = await sent.until("FindLocation");
    expect.eq(found.length, 1, "one FindLocation for the address");
    await frame(page);
    await ribbonSays(page, expect, "FindLocation");
    await sent.settle();
    got = sent.take();
    expect.eq(
      [named(got, "Contact").length, named(got, "FindLocation").length].join(
        ",",
      ),
      "1,1",
      "each once",
    );
  }));

Deno.test("REQ-1274: a paid plan's card is AddToCart and InitiateCheckout as it is pressed; the receipt's way back is AddPaymentInfo, Purchase and Subscribe — each once; a first pick of Monster Free is StartTrial", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const sent = watchSent(page);
    // ---- the paid pick, from the wizard's plan step
    const first = await signIn(http, page, baseUrl, {
      name: "Cart Story",
      email: `cart-${digits()}@blackhole.postmarkapp.com`,
    });
    await page.goto("/welcome");
    await fillStep(page, "input.welcome__input", "Cart Story Builders");
    await page.locator("[data-cy='welcome-continue']").click();
    await expect.see("Pick your plan");
    await page.locator("[data-cy='plan-pick-monster']")
      .scrollIntoViewIfNeeded();
    const views = await sent.until("ViewContent");
    expect.eq(
      views.map((v) => v.params.content_category).join(","),
      "plans",
      "the plan step came into view: one ViewContent, the plans",
    );
    sent.take();
    const before = dayKey(Date.now());
    await pickPayAndGoBack(page, expect, "plan-pick-monster");
    await page.waitForURL(
      (u: URL) =>
        u.pathname === "/welcome" &&
        (u.searchParams.get("px") ?? "").startsWith("sub:monster:"),
      { timeout: 60_000 },
    );
    await expect.see("Which state");
    await sent.until("Subscribe");
    await frame(page);
    await ribbonSays(page, expect, "Purchase $99");
    await sent.settle();
    let got = sent.take();
    const carts = named(got, "AddToCart");
    expect.eq(carts.length, 1, "one AddToCart as the card was pressed");
    expect.eq(carts[0].params.value, "99", "Monster's price in the cart");
    const checkouts = named(got, "InitiateCheckout");
    expect.eq(checkouts.length, 1, "one InitiateCheckout: the hand-off");
    expect(
      [before, dayKey(Date.now())].map((day) =>
        `checkout:monster:${first.userId}:${day}`
      ).includes(checkouts[0].eventId ?? ""),
      `keyed by the plan, the account and the day (${checkouts[0].eventId})`,
    );
    expect.eq(
      [
        checkouts[0].params.value,
        checkouts[0].params.currency,
        checkouts[0].params.num_items,
      ].join(" "),
      "99 USD 1",
      "with the plan's price",
    );
    const plan = await (await http("/api/me/plan", { headers: first.auth }))
      .json();
    for (
      const [name, id] of [
        ["AddPaymentInfo", `card:monster:${plan.dueId}`],
        ["Purchase", `buy:monster:${plan.dueId}`],
        ["Subscribe", `sub:monster:${plan.dueId}`],
      ]
    ) {
      const events = named(got, name);
      expect.eq(events.length, 1, `one ${name} where the receipt lands`);
      expect.eq(events[0].eventId, id, `${name} is keyed by the due paid`);
      expect.eq(
        [events[0].params.value, events[0].params.currency].join(" "),
        "99 USD",
        `${name} carries the price (Meta requires it of a Purchase)`,
      );
    }
    expect.eq(
      named(got, "StartTrial").length +
        named(got, "CompleteRegistration").length,
      0,
      "a paid plan is no trial, and the wizard is no registration",
    );
    await page.goto(page.url());
    await expect.see("Which state");
    await sent.until("PageView");
    await sent.settle();
    got = sent.take();
    expect.eq(
      ["AddPaymentInfo", "Purchase", "Subscribe", "InitiateCheckout"].filter((
        n,
      ) => named(got, n).length > 0).join(","),
      "",
      "none of them again on a reload",
    );

    // ---- Monster Free as the account's first plan
    const second = await signIn(http, page, baseUrl, {
      name: "Trial Story",
      email: `trial-${digits()}@blackhole.postmarkapp.com`,
    });
    await page.goto("/welcome");
    await fillStep(page, "input.welcome__input", "Trial Story Builders");
    await page.locator("[data-cy='welcome-continue']").click();
    await expect.see("Pick your plan");
    await sent.settle();
    sent.take();
    await page.locator("[data-cy='plan-pick-free']").click();
    await page.waitForURL(
      (u: URL) =>
        u.pathname === "/welcome" &&
        u.searchParams.get("px") === `trial:${second.userId}`,
      { timeout: 60_000 },
    );
    await expect.see("Which state");
    const trials = await sent.until("StartTrial");
    await frame(page);
    await ribbonSays(page, expect, "StartTrial");
    await sent.settle();
    got = sent.take();
    expect.eq(trials.length, 1, "one StartTrial where the free pick lands");
    expect.eq(
      trials[0].eventId,
      `trial:${second.userId}`,
      "keyed by the account",
    );
    expect.eq(trials[0].params.value, "0", "free is $0");
    expect.eq(
      named(got, "AddToCart").map((c) => c.params.value).join(","),
      "0",
      "the free card pressed is an AddToCart of $0",
    );
    expect.eq(
      ["InitiateCheckout", "Purchase", "Subscribe", "AddPaymentInfo"].filter((
        n,
      ) => named(got, n).length > 0).join(","),
      "",
      "and no checkout, no purchase: nothing was paid",
    );
    await page.goto(page.url());
    await expect.see("Which state");
    await sent.until("PageView");
    await sent.settle();
    expect.eq(
      named(sent.take(), "StartTrial").length,
      0,
      "not again on a reload",
    );
  }));

Deno.test("REQ-1274: a demo booked on a day is Schedule, a call-me request is Contact, the contact form is Contact — each once the server took the form, beside the Lead", (t) =>
  story(t, async ({ page, expect, baseUrl }) => {
    const sent = watchSent(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    const demoPost = () =>
      page.waitForResponse((
        r: { url(): string; request(): { method(): string } },
      ) =>
        r.url().includes("/api/demo-request") && r.request().method() === "POST"
      );

    // ---- /landing2: a demo on a day and a time
    await page.goto("/landing2?lang=en");
    await expect.see("15-minute demo");
    await page.locator("#demo").scrollIntoViewIfNeeded();
    await clickUntil(
      page,
      "[data-cy='l2-pick-time']",
      async () => (await count(page, "[data-cy='l2-demo-submit']")) > 0,
    );
    await clickUntil(
      page,
      "[data-cy='l2-day'] >> nth=2",
      async () =>
        (await page.locator("[data-cy='l2-day']").nth(2).getAttribute("class"))
          ?.includes("on") ?? false,
    );
    await page.locator("[data-cy='l2-time']").selectOption("14:00");
    await page.locator("#f-name").fill("José García");
    await page.locator("#f-phone").fill(`512${digits()}`);
    await page.locator("#f-email").fill("jose@tunegocio.com");
    await sent.settle();
    sent.take();
    let [res] = await Promise.all([
      demoPost(),
      page.locator("[data-cy='l2-demo-submit']").click(),
    ]);
    let body = await res.json();
    expect.eq(body.ok, true, `the demo was booked (${JSON.stringify(body)})`);
    const schedules = await sent.until("Schedule");
    await frame(page);
    await ribbonSays(page, expect, "Schedule");
    await sent.settle();
    let got = sent.take();
    expect.eq(schedules.length, 1, "one Schedule for the booking");
    expect.eq(
      schedules[0].eventId,
      `schedule:${String(body.eventId).slice("lead:".length)}:${body.day}`,
      "keyed by the lead and the day booked — the id the server sends its copy under",
    );
    expect.eq(
      named(got, "Lead").map((l) => l.eventId).join(","),
      String(body.eventId),
      "beside one Lead, with the server's id",
    );
    expect.eq(
      named(got, "Contact").length + named(got, "SubmitApplication").length,
      0,
      "a booking is not a call-me, nor an application",
    );

    // ---- /landing5: call me as soon as possible
    await page.goto("/landing5?lang=es");
    await expect.see("¿Necesitas ayuda? Te podemos llamar.");
    await page.locator("#c-name").fill("Ana López");
    await page.locator("#c-phone").fill(`512${digits()}`);
    await sent.settle();
    sent.take();
    [res] = await Promise.all([
      demoPost(),
      page.locator("[data-cy='l5-callme-send']").click(),
    ]);
    body = await res.json();
    expect.eq(
      body.ok,
      true,
      `the call was asked for (${JSON.stringify(body)})`,
    );
    const calls = await sent.until("Contact");
    await frame(page);
    await ribbonSays(page, expect, "Contact");
    await sent.settle();
    got = sent.take();
    expect.eq(calls.length, 1, "one Contact for the call-me");
    expect.eq(
      [calls[0].eventId, calls[0].params.contact_method].join(" "),
      `contact:${String(body.eventId).slice("lead:".length)} callback`,
      "keyed by the lead, a call back",
    );
    expect.eq(named(got, "Lead").length, 1, "beside one Lead");
    expect.eq(named(got, "Schedule").length, 0, "no day was booked");

    // ---- /contact: the contact form (the company's pages carry the pixel now)
    const email = `ana-${digits()}@blackhole.postmarkapp.com`;
    await english(page, baseUrl);
    await page.goto("/contact");
    await expect.see("Get in touch");
    await sent.until("PageView");
    await sent.settle();
    got = sent.take();
    expect.eq(named(got, "PageView").length, 1, "the pixel is on /contact");
    expect.eq(
      named(got, "Contact").length,
      0,
      "opening the page is no Contact",
    );
    const form = page.locator("form:has([data-cy='contact-email'])");
    const send = form.locator("button[type='submit']");
    // filled until the form holds it (a value typed before hydration is lost on the island's first render)
    let sentForm: { json(): Promise<Record<string, unknown>> } | null = null;
    for (let attempt = 0; attempt < 8 && !sentForm; attempt++) {
      await page.locator("[data-cy='contact-name']").fill("Ana López");
      await page.locator("[data-cy='contact-email']").fill(email);
      await page.locator("[data-cy='contact-subject']").fill("A question");
      await page.locator("[data-cy='contact-message']").fill(
        "Do you work with painters?",
      );
      const answer = page.waitForResponse(
        (
          r: { url(): string; request(): { method(): string } },
        ) =>
          r.url().includes("/api/contact") && r.request().method() === "POST",
        {
          timeout: 4_000,
        },
      ).catch(() => null);
      await send.click();
      sentForm = await answer;
    }
    expect(sentForm !== null, "the contact form was posted");
    const taken = await sentForm!.json();
    expect.eq(taken.ok, true, `the server took it (${JSON.stringify(taken)})`);
    const forms = await sent.until("Contact");
    await frame(page);
    await ribbonSays(page, expect, "Contact");
    await sent.settle();
    expect.eq(forms.length, 1, "one Contact for the form");
    expect.eq(
      [forms[0].eventId, forms[0].params.contact_method].join(" "),
      `${contactFormEvent({ email })!.eventId} form`,
      "keyed by the address — the id the server sends its copy under",
    );
    expect(
      !(forms[0].eventId ?? "").includes(email),
      "the id is not the address",
    );
  }));

Deno.test("REQ-1274: the first search typed in the wizard's list of states is Search — once; the logo saved in the wizard is CustomizeProduct", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const sent = watchSent(page);
    // ---- the state step: the list of states, searched
    const searcher = await signIn(http, page, baseUrl, {});
    await answerQuestions(http, searcher.auth, {
      except: ["state", "address"],
    });
    await page.goto("/welcome");
    await expect.see("Which state is your business in?");
    const search = page.locator("[data-px-search='state']");
    // a guessed state shows a yes/no first; "Pick a different state" opens the list
    await clickUntil(
      page,
      ".welcome__confirm .welcome__btn--ghost",
      async () => (await search.count()) > 0,
    );
    await sent.settle();
    sent.take();
    // typed until the island holds it (hydration), then left alone so it settles
    for (let attempt = 0; attempt < 8; attempt++) {
      await search.fill("");
      await search.pressSequentially("tex", { delay: 40 });
      await page.waitForTimeout(300);
      if (
        (await count(page, ".welcome__chip")) === 1 &&
        (await search.inputValue()) === "tex"
      ) break;
    }
    const searches = await sent.until("Search");
    await frame(page);
    await ribbonSays(page, expect, "Search");
    expect.eq(searches.length, 1, "one Search for what was typed");
    expect.eq(
      [searches[0].params.search_string, searches[0].params.content_category]
        .join(" "),
      "tex state",
      "what was searched, and where",
    );
    await search.fill("");
    await search.pressSequentially("flor", { delay: 40 });
    await sent.settle(1_200);
    expect.eq(
      named(sent.take(), "Search").length,
      1,
      "a second search on the same page view is not a second event",
    );

    // ---- the logo step: the account's own logo on its paperwork
    const owner = await signIn(http, page, baseUrl, {});
    await answerQuestions(http, owner.auth, { except: ["logo"] });
    await page.goto("/welcome");
    await expect.see("Add your logo");
    await sent.settle();
    sent.take();
    const file = page.locator("input.welcome__file-input");
    for (let attempt = 0; attempt < 8; attempt++) {
      await file.setInputFiles({
        name: "logo.png",
        mimeType: "image/png",
        buffer: Buffer.from(PNG_BASE64, "base64"),
      });
      try {
        await page.locator("[data-cy='welcome-continue']:not([disabled])")
          .waitFor({ timeout: 1_500 });
        break;
      } catch { /* not hydrated yet — pick it again */ }
    }
    await page.locator("[data-cy='welcome-continue']").click();
    const logos = await sent.until("CustomizeProduct");
    await sent.settle();
    expect.eq(logos.length, 1, "one CustomizeProduct for the logo saved");
    expect.eq(
      [logos[0].eventId, logos[0].params.content_name].join(" "),
      `logo:${owner.userId} logo`,
      "keyed by the account",
    );
    const identity = await (await http("/api/profile", { headers: owner.auth }))
      .json();
    expect(
      Boolean(identity.identity?.logoFileId ?? identity.logoFileId),
      "and the logo is on the account",
    );
  }));
