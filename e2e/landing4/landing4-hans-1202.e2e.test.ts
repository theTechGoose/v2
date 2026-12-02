/**
 * REQ-1197..1201 — Hans's texts of 2026-12-02 about /landing4 (the words in full are in
 * requirements.md and in jest/unit/landing4-hans-1202.test.ts): the demo card says the demo is with
 * a Spanish-speaking Monster Success Specialist and shows their faces; one hook — book your demo,
 * pay up front, get 50% off; the plan buttons open a sign-up page with "Have an account? Log In
 * Here!"; and "how it works" walks a job from quote to invoice in four labelled examples.
 *
 * The stories run on the fakes (the code is the dev code /verify shows); nothing leaves.
 */
import { story, type StoryTools } from "#shots";

const LAPTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
const OFFER = {
  es: "Agenda tu demostración. Paga por adelantado y recibe 50% de descuento.",
  en: "Book your demo. Pay up front and get 50% off.",
};
const HEADING = {
  es:
    "Solicita una demostración de Monster Assist con un Monster Success Specialist de nuestro equipo que habla español",
  en:
    "Request a Monster Assist demo with one of our Spanish-speaking Monster Success Specialist team members",
};
/** seven digits whose exchange never starts with 0 or 1 (a number a carrier would refuse) */
const digits = () =>
  String(2 + Math.floor(Math.random() * 8)) +
  String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");

/** an island's button is on the page before it hydrates: click until the page shows the effect */
async function clickUntil(
  page: StoryTools["page"],
  selector: string,
  done: () => Promise<boolean>,
): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await done()) return;
    try {
      await page.locator(selector).click({ timeout: 2_000 });
    } catch {
      // the button is gone or not clickable yet
    }
    for (let i = 0; i < 5; i++) {
      if (await done()) return;
      await page.waitForTimeout(200);
    }
  }
  throw new Error(`${selector}: the click never took`);
}

/** one read of where things are, so the numbers belong to one layout */
const boxes = (page: StoryTools["page"], sels: string[]) =>
  page.evaluate((s: string[]) => {
    const bar = document.querySelector<HTMLElement>("[data-cy='l4-stickybar']");
    const shown = bar && getComputedStyle(bar).display !== "none";
    const fold = innerHeight -
      (shown && bar ? bar.getBoundingClientRect().height : 0);
    return {
      fold,
      scrollY,
      wide: document.documentElement.scrollWidth,
      at: s.map((sel) => {
        const el = document.querySelector<HTMLElement>(sel);
        const r = el?.getBoundingClientRect();
        return r
          ? {
            sel,
            top: r.top,
            bottom: r.bottom,
            left: r.left,
            right: r.right,
            text: (el!.innerText ?? "").replace(/\s+/g, " ").trim(),
          }
          : { sel, top: -1, bottom: -1, left: -1, right: -1, text: "" };
      }),
    };
  }, sels);

Deno.test("REQ-1197 / REQ-1198 / REQ-1199: the demo card says the demo is with one of the Spanish-speaking Monster Success Specialists and shows the four of them; the hook (book your demo, pay up front, 50% off) is on the first screen — under the headline beside the card on a laptop, inside the card beside the faces on a phone — and again beside the send button; the card is still above the fold; in Spanish and English", (t) =>
  story(t, async ({ page, expect }) => {
    for (const lang of ["es", "en"] as const) {
      for (
        const [name, vp] of [["laptop", LAPTOP], ["phone", PHONE]] as const
      ) {
        await page.setViewportSize(vp);
        await page.goto(`/landing4?lang=${lang}`);
        await page.locator("[data-cy='l4-lead-next']").waitFor({
          state: "visible",
        });
        // the hook a person sees: the hero's on a laptop, the card's on a phone (one of them is hidden)
        const HOOK = name === "laptop"
          ? "[data-cy='l4-hook']"
          : "[data-cy='l4-lead-hook']";
        const hidden = await page.locator(
          name === "laptop"
            ? "[data-cy='l4-lead-hook']"
            : "[data-cy='l4-hook']",
        ).isVisible();
        expect(!hidden, `${lang} ${name}: one hook on view, not two`);
        const b = await boxes(page, [
          "[data-cy='l4-hero'] h1",
          HOOK,
          "[data-cy='l4-lead']",
          "[data-cy='l4-lead'] h2",
          "[data-cy='l4-lead-team']",
          "[data-cy='l4-lead-next']",
        ]);
        const [h1, hook, card, heading, team, next] = b.at;
        expect.eq(b.scrollY, 0, "nothing is scrolled");
        expect.eq(heading.text, HEADING[lang], `${lang} ${name}: the heading`);
        expect.eq(hook.text, OFFER[lang], `${lang} ${name}: the hook`);
        expect(
          hook.top >= h1.bottom - 1,
          `${lang} ${name}: the hook is under the headline`,
        );
        expect(
          hook.right - hook.left >= 150,
          `${lang} ${name}: the hook is wide enough to read (${
            Math.round(hook.right - hook.left)
          }px)`,
        );
        for (const e of [h1, hook, card, team, next]) {
          expect(
            e.top >= 0 && e.bottom <= b.fold,
            `${lang} ${name}: ${e.sel} is on the first screen (${
              Math.round(e.bottom)
            } ≤ ${Math.round(b.fold)})`,
          );
        }
        expect(
          team.top >= heading.bottom - 1 && team.bottom <= card.bottom,
          `${lang} ${name}: the faces are in the card, under its heading`,
        );
        if (name === "laptop") {
          expect(
            card.left >= hook.right - 1,
            `${lang} laptop: the hook stands beside the card`,
          );
        } else {
          expect(
            hook.top >= heading.bottom - 1 && hook.left >= team.right - 1 &&
              hook.top < team.bottom && hook.bottom > team.top &&
              hook.right <= card.right,
            `${lang} phone: the hook is in the card, beside the faces, under the heading`,
          );
          expect(
            b.wide <= vp.width,
            `${lang} phone: nothing wider (${b.wide})`,
          );
        }
        // the four faces: loaded, round, named
        const faces = await page.locator("[data-cy='l4-lead-team'] img")
          .evaluateAll((els: HTMLImageElement[]) =>
            els.map((i) =>
              `${i.alt}:${i.complete && i.naturalWidth > 0}:${
                Math.round(i.getBoundingClientRect().width)
              }`
            )
          );
        expect.eq(
          faces.map((f: string) => f.split(":").slice(0, 2).join(":")).join(
            " ",
          ),
          "Art:true Ben:true Sergio:true Keren:true",
          `${lang} ${name}: the four specialists' photos, loaded`,
        );
        expect(
          faces.every((f: string) => Number(f.split(":")[2]) >= 28),
          `${lang} ${name}: each face is big enough to see (${faces})`,
        );
      }
    }

    // the card's last step: the same offer beside the send button
    await page.setViewportSize(LAPTOP);
    await page.goto("/landing4?lang=es");
    const form = page.locator("[data-cy='l4-lead-form']");
    const q = (id: string) =>
      form.locator(`[data-cy='l4-lead-q'][data-q='${id}']`);
    await clickUntil(
      page,
      "[data-cy='l4-lead-q'][data-q='role'] label:has(input[value='owner'])",
      () => q("trade").isVisible(),
    );
    await q("trade").locator("label:has(input[value='hvac'])").click();
    await q("timing").waitFor({ state: "visible" });
    await q("timing").locator("label:has(input[value='week'])").click();
    await page.locator("#lead-name").waitFor({ state: "visible" });
    const last = await boxes(page, [
      "[data-cy='l4-lead-offer']",
      "[data-cy='l4-lead-submit']",
    ]);
    expect.eq(last.at[0].text, OFFER.es, "the offer on the last step");
    expect(
      last.at[0].bottom <= last.at[1].top + 1 &&
        last.at[1].top - last.at[0].bottom < 40,
      `right above the send button (${Math.round(last.at[0].bottom)} → ${
        Math.round(last.at[1].top)
      })`,
    );
  }));

Deno.test("REQ-1200: every plan button opens /signup in the page's language — a page that says sign up, never Welcome back — with Have an account? Log In Here! going to /login; a code sent from it hands off to /verify, whose Edit link comes back to /signup; /login still says Welcome back", (t) =>
  story(t, async ({ page, expect }) => {
    for (const lang of ["es", "en"] as const) {
      for (const plan of ["free", "monster", "assist"]) {
        await page.setViewportSize(LAPTOP);
        await page.goto(`/landing4?lang=${lang}`);
        await page.locator(
          `[data-cy='l4-plan'][data-plan='${plan}'] [data-cy='l4-plan-cta']`,
        ).click();
        await page.waitForURL(/\/signup\?/, { timeout: 15_000 });
        const u = new URL(page.url());
        expect.eq(
          `${u.pathname}?${u.searchParams.toString()}`,
          `/signup?lang=${lang}`,
          `${lang} ${plan}: the button opened the sign-up`,
        );
      }
      await expect.see(
        lang === "en" ? "Create your account" : "Crea tu cuenta",
      );
      const body = await page.evaluate(() => document.body.innerText);
      expect(!/welcome back/i.test(body), `${lang}: no Welcome back`);
      const link = page.locator("[data-cy='signup-login']");
      expect.eq(
        ((await link.innerText()) ?? "").replace(/\s+/g, " ").trim(),
        lang === "en"
          ? "Have an account? Log In Here!"
          : "¿Ya tienes cuenta? ¡Inicia sesión aquí!",
        `${lang}: the log-in line`,
      );
      // obvious: on the first screen of a phone too, and in the page's text size or bigger
      await page.setViewportSize(PHONE);
      const seen = await link.evaluate((el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return {
          on: r.top >= 0 && r.bottom <= innerHeight,
          size: parseFloat(getComputedStyle(el).fontSize),
          wide: document.documentElement.scrollWidth,
        };
      });
      expect(seen.on, `${lang}: the log-in line is on a phone's first screen`);
      expect(seen.size >= 15, `${lang}: big enough (${seen.size}px)`);
      expect(seen.wide <= PHONE.width, `${lang}: nothing wider on a phone`);
      await page.setViewportSize(LAPTOP);
      await link.locator("a").click();
      await page.waitForURL(/\/login\?/, { timeout: 15_000 });
      await expect.see(lang === "en" ? "Welcome back" : "Iniciar sesión");
    }

    // the code: sent from /signup, /verify takes it, and its Edit link returns to /signup
    await page.goto("/signup?lang=en");
    await page.locator("input[type='tel']").fill(`512${digits()}`);
    await clickUntil(
      page,
      "form button[type='submit']",
      async () => new URL(page.url()).pathname === "/verify",
    );
    const v = new URL(page.url());
    expect.eq(
      v.searchParams.get("from"),
      "signup",
      "the hand-off names /signup",
    );
    const edit = await page.locator("a[href='/signup']").count();
    expect(edit > 0, "/verify's Edit link goes back to /signup");
  }));

Deno.test("REQ-1201: how it works walks a job from quote to invoice — four labelled steps on view at once (1 Quote, 2 Deposit invoice (50%), 3 Quote, 4 Final invoice) with a line for the one on view; example 2 is example 1's quote as the invoice for the 50% due on signing, example 4 the final invoice for quote 3 with the deposit paid and the balance due; Next example steps through; the card keeps its height; reduced motion starts on example 1, whole; a phone fits", (t) =>
  story(t, async ({ page, expect }) => {
    const card = page.locator("[data-cy='l4-sample']");
    const doc = page.locator("[data-cy='l4-sample-doc']");
    const state = () =>
      card.evaluate((el: HTMLElement) => ({
        sample: el.dataset.sample ?? "",
        phase: el.dataset.phase ?? "",
        height: Math.round(el.getBoundingClientRect().height),
        cap: (el.querySelector<HTMLElement>("[data-cy='l4-sample-cap']")
          ?.innerText ?? "").trim(),
        pressed: [...el.querySelectorAll<HTMLElement>(
          "[data-cy='l4-sample-step']",
        )].map((b) => b.getAttribute("aria-pressed")).join(","),
      }));
    const read = async (sel: string) =>
      ((await doc.locator(sel).innerText()) ?? "").replace(/\s+/g, " ").trim();
    const pick = async (n: number, id: string) => {
      const step = page.locator("[data-cy='l4-sample-step']").nth(n);
      await clickUntil(
        page,
        `[data-cy='l4-sample-step'] >> nth=${n}`,
        async () => {
          const s = await state();
          return s.sample === id && s.phase === "ready";
        },
      );
      expect.eq(
        await step.getAttribute("aria-pressed"),
        "true",
        `${id} marked`,
      );
      // the document fades in
      await page.waitForFunction(
        () => {
          const el = document.querySelector<HTMLElement>(
            "[data-cy='l4-sample-doc']",
          );
          return !!el && getComputedStyle(el).opacity === "1";
        },
        null,
        { timeout: 5_000 },
      );
    };

    await page.setViewportSize(LAPTOP);
    await page.goto("/landing4?lang=en");
    await page.locator("[data-cy='l4-sample-step']").first().evaluate((
      el: HTMLElement,
    ) => el.scrollIntoView({ block: "center" }));
    const labels = await page.locator("[data-cy='l4-sample-step']")
      .allInnerTexts();
    expect.eq(
      labels.map((s: string) => s.replace(/\s+/g, " ").trim()).join(" | "),
      "1 Quote | 2 Deposit invoice (50%) | 3 Quote | 4 Final invoice",
      "four labelled steps, on view at once",
    );
    const onView = await page.locator("[data-cy='l4-sample-step']")
      .evaluateAll((els: HTMLElement[]) =>
        els.every((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight;
        })
      );
    expect(onView, "every step is on the screen with the card");

    // 1 — the quote
    await pick(0, "painting");
    let s = await state();
    const h = s.height;
    expect.eq(
      s.cap,
      "Example 1: a quote made from a message.",
      "the line for 1",
    );
    expect.eq(await read(".l4-doc__tag"), "Quote + Agreement", "1 is a quote");
    expect.eq(await read("[data-cy='l4-doc-total']"), "$1,800", "its total");

    // 2 — the same quote, the invoice for the 50% due on signing
    await pick(1, "painting-deposit");
    s = await state();
    expect.eq(
      s.cap,
      "Example 2: the quote from example 1, now an invoice for the 50% due on signing.",
      "the line for 2",
    );
    expect.eq(await read(".l4-doc__tag"), "Invoice", "2 is an invoice");
    expect.eq(
      await read("[data-cy='l4-inv-milestone']"),
      "Invoice 1 of 2 — Deposit",
      "the deposit, the first of two",
    );
    expect.eq(
      await read("[data-cy='l4-inv-quote']"),
      "Quote + Agreement Q-027 · Agreement value $1,800",
      "made from example 1's quote",
    );
    expect.eq(
      await read("[data-cy='l4-doc-to']"),
      "BILL TO Sarah Johnson 1600 Oak Street Raleigh, NC 27601 (919) 555-0142 sarah.johnson@mail.example",
      "billed to example 1's client",
    );
    expect.eq(
      await read("[data-cy='l4-inv-due']"),
      "BALANCE DUE Due on signing $900 Amount $900 · Paid $0",
      "half of $1,800, due on signing",
    );
    expect.eq(
      await count(page, "[data-cy='l4-sample-doc'] [data-cy='l4-inv-paid']"),
      0,
      "nothing paid yet",
    );
    expect.eq(s.height, h, "the card kept its height");

    // Next example → 3 — the other job's quote
    await clickUntil(
      page,
      "[data-cy='l4-sample-next']",
      async () => (await state()).sample === "landscaping",
    );
    s = await state();
    expect.eq(s.cap, "Example 3: another job's quote.", "the line for 3");
    expect.eq(s.pressed, "false,false,true,false", "step 3 is marked");
    await expect.see("Karen Davis");

    // 4 — the final invoice for quote 3
    await pick(3, "landscaping-final");
    s = await state();
    expect.eq(
      s.cap,
      "Example 4: the final invoice for the quote in example 3 — the deposit is paid, the balance is due.",
      "the line for 4",
    );
    expect.eq(
      await read("[data-cy='l4-inv-milestone']"),
      "Invoice 2 of 2 — Final payment",
      "the final payment",
    );
    expect.eq(
      await read("[data-cy='l4-inv-quote']"),
      "Quote + Agreement Q-034 · Agreement value $620",
      "made from example 3's quote",
    );
    expect.eq(
      await read(".l4-doc__table tbody"),
      "Mow and edge, front and back $120 Trim shrubs and hedges $180 Mulch for the front beds, delivered and spread $320",
      "the quote's lines",
    );
    expect.eq(
      await read("[data-cy='l4-inv-paid']"),
      "PAID SO FAR INV-038 · $310",
      "the deposit, paid",
    );
    expect.eq(
      await read("[data-cy='l4-inv-due']"),
      "BALANCE DUE On completion $310 Amount $310 · Paid $0",
      "the balance, due",
    );
    expect.eq(s.height, h, "the card kept its height");
    // Next from the last goes round to the first
    await clickUntil(
      page,
      "[data-cy='l4-sample-next']",
      async () => (await state()).sample === "painting",
    );

    // reduced motion: example 1, whole, and nothing turns
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/landing4?lang=es");
    await card.scrollIntoViewIfNeeded();
    await page.waitForTimeout(2_500);
    s = await state();
    expect.eq(
      `${s.sample} ${s.phase}`,
      "painting ready",
      "reduced motion: example 1",
    );
    expect.eq(
      s.cap,
      "Ejemplo 1: una cotización hecha a partir de un mensaje.",
      "the Spanish line for 1",
    );
    await page.waitForTimeout(8_000);
    expect.eq((await state()).sample, "painting", "8 s on, nothing has turned");
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // a phone: the steps and the card fit, nothing cut, on every example
    await page.setViewportSize(PHONE);
    await page.goto("/landing4?lang=es");
    await card.scrollIntoViewIfNeeded();
    for (
      const [n, id] of [[1, "painting-deposit"], [
        3,
        "landscaping-final",
      ]] as const
    ) {
      await pick(n, id);
      const fit = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>(
          "[data-cy='l4-sample']",
        )!;
        const cut = [...el.querySelectorAll<HTMLElement>(
          "[data-cy='l4-sample-doc'] *, [data-cy='l4-sample-step'] *, [data-cy='l4-sample-step']",
        )].filter((x) =>
          x.children.length === 0 && x.scrollWidth > x.clientWidth + 1
        ).map((x) => (x.textContent ?? "").slice(0, 30));
        const r = el.getBoundingClientRect();
        return {
          wide: document.documentElement.scrollWidth,
          left: Math.round(r.left),
          right: Math.round(r.right),
          cut,
        };
      });
      expect(
        fit.wide <= PHONE.width,
        `${id}: nothing wider than the phone (${fit.wide})`,
      );
      expect(
        fit.left >= 0 && fit.right <= PHONE.width,
        `${id}: the card is inside the window (${fit.left}–${fit.right})`,
      );
      expect.eq(fit.cut.join(" | "), "", `${id}: nothing cut`);
    }
  }));

const count = async (page: StoryTools["page"], selector: string) =>
  await page.locator(selector).count();
