/**
 * REQ-1197..1201 — Hans's texts of 2026-12-02 about /landing4, before the campaign that lands on it
 * launches ("Please try and push those comments to the landing page out so we can get the new
 * campaign launched"):
 *
 *   REQ-1197 "Request a Monster Assist Demo with one of our Spanish Speaking Monster Success
 *            Specialist team members"
 *   REQ-1198 "Maybe show the picture of them."
 *   REQ-1199 "We need a hook." … "Let's just offer if they pay up front they can receive a 50%
 *            discount. That is all we will offer."
 *   REQ-1200 "When you click any of the buttons below the pricing it needs to take you to a page
 *            that makes them feel like they are signing up … like "Have an account? Log In Here!""
 *   REQ-1201 "for example 2 likes take example 1 quote and turn it into an invoice for 50% due. For
 *            example 3 keep the quote and then add example 4 for the invoice that will be a Final
 *            Invoice for quote 3."
 *
 * These pin the wiring and the words; the int test renders the routes, the stories
 * (e2e/landing4/landing4-hans-1202) drive the page.
 */
import * as fs from "fs";
import * as path from "path";
import { isPixelPage } from "../../shared/meta-pixel/pixel";
import {
  L4_SAMPLES,
  type L4Invoice,
  type L4Quote,
  quoteOf,
} from "../../front-end/lib/landing4-samples";
import { PUBLIC_PLANS } from "../../shared/quote-flow/pricing-plans";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const en: Record<string, string> = require("../../lang/en.json");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const es: Record<string, string> = require("../../lang/es.json");

const PAGE = "front-end/routes/landing4.tsx";
const LEAD = "front-end/islands/Landing4Lead.tsx";
const SAMPLE_ISLAND = "front-end/islands/Landing4Sample.tsx";
const CSS = "front-end/static/landing4.css";
const SIGNUP = "front-end/routes/signup.tsx";
const LOGIN = "front-end/routes/login.tsx";
const LOGIN_FORM = "front-end/islands/LoginForm.tsx";
const own = (dict: Record<string, string>) =>
  Object.keys(dict).filter((k) => k.startsWith("landing4."));
const money = (v: string) => Number(v.replace(/[$,]/g, ""));
/** the source of one element, from its data-cy to the end of the element that opened it */
const block = (src: string, cy: string, close = "</div>") => {
  const at = src.indexOf(`data-cy="${cy}"`);
  if (at < 0) return "";
  return src.slice(at, src.indexOf(close, at) + close.length);
};

describe("REQ-1197 /landing4's demo request is with a real, Spanish-speaking person", () => {
  test("REQ-1197 the card's heading is Hans's sentence, in both languages", () => {
    expect(en["landing4.leadH"]).toBe(
      "Request a Monster Assist demo with one of our Spanish-speaking Monster Success Specialist team members",
    );
    expect(es["landing4.leadH"]).toBe(
      "Solicita una demostración de Monster Assist con un Monster Success Specialist de nuestro equipo que habla español",
    );
  });

  test("REQ-1197 the line under it says a real person from the team shows how it works", () => {
    expect(en["landing4.leadIntro"]).toBe(
      "Tell us about your business and a real person from our team will show you how it works.",
    );
    expect(es["landing4.leadIntro"]).toBe(
      "Cuéntanos sobre tu negocio y una persona real de nuestro equipo te muestra cómo funciona.",
    );
    const card = /id="demo"[\s\S]*?<Landing4Lead/.exec(read(PAGE))?.[0] ?? "";
    expect(card).toMatch(/t4\("leadH"\)/);
    expect(card).toMatch(/t4\("leadIntro"\)/);
  });
});

describe("REQ-1198 the faces of the team beside the demo request", () => {
  test("REQ-1198 the card shows the four specialists' own photos — the team section's files — each named", () => {
    const src = read(PAGE);
    const card = /id="demo"[\s\S]*?<Landing4Lead/.exec(src)?.[0] ?? "";
    expect(card).toMatch(/data-cy="l4-lead-team"/);
    expect(card).toMatch(/TEAM\.map\(/);
    expect(card).toMatch(/src=\{m\.img\}/);
    expect(card).toMatch(/alt=\{t3\(`team\.\$\{m\.n\}\.name`\)\}/);
    // the same four, and no other image source in the card
    expect([...card.matchAll(/<img\b/g)].length).toBe(1);
    expect(card).not.toMatch(/src="[^"]+"/);
    for (const n of ["art", "ben", "sergio", "keren"]) {
      expect(src).toContain(`/documonster-equipo-${n}.jpg`);
    }
    expect(read(CSS)).toMatch(/\.l4-lead__team\b/);
  });
});

describe("REQ-1199 the hook: book your demo, pay up front, get 50% off", () => {
  test("REQ-1199 one entry says the offer, in both languages", () => {
    expect(en["landing4.offer"]).toBe(
      "Book your demo. Pay up front and get 50% off.",
    );
    expect(es["landing4.offer"]).toBe(
      "Agenda tu demostración. Paga por adelantado y recibe 50% de descuento.",
    );
    // the one place: no other landing4 entry makes the offer
    const OFFER = /descuento|discount|% off|up front|por adelantado/i;
    for (const dict of [en, es]) {
      expect(own(dict).filter((k) => OFFER.test(dict[k]))).toEqual([
        "landing4.offer",
      ]);
    }
  });

  test("REQ-1199 it is in the hero, under the headline, and in the card's last step beside the send button — read from that one entry", () => {
    const src = read(PAGE);
    const head = /class="l4-hero__head"[\s\S]*?<\/div>/.exec(src)?.[0] ?? "";
    expect(head).toMatch(/data-cy="l4-hook"/);
    expect(head).toMatch(/t4\("offer"\)/);
    expect(head.indexOf("<h1")).toBeLessThan(head.indexOf('data-cy="l4-hook"'));
    // the hero; the card, beside the faces (a phone's place for it); the label beside the send button
    expect([...src.matchAll(/t4\("offer"\)/g)].length).toBe(3);
    const card = /id="demo"[\s\S]*?<Landing4Lead/.exec(src)?.[0] ?? "";
    expect(card).toMatch(/data-cy="l4-lead-hook">\s*\{t4\("offer"\)\}/);
    // a phone shows the card's and hides the hero's; a desktop the other way round
    const css = read(CSS);
    expect(css).toMatch(/\.l4-lead__hook \{\s*display: none;/);
    expect(css).toMatch(
      /@media \(max-width: 760px\)[\s\S]*\.l4-hero__head \.l4-hook,\s*\.l4-lead__intro \{\s*display: none;/,
    );
    const island = read(LEAD);
    expect(island).toMatch(/offer: string/);
    const at = island.indexOf('data-cy="l4-lead-offer"');
    expect(at).toBeGreaterThan(-1);
    expect(island.slice(at, at + 200)).toMatch(/labels\.offer/);
    // on the contact step, right before the send button
    expect(at).toBeGreaterThan(island.indexOf('id="lead-consent"'));
    expect(at).toBeLessThan(island.indexOf('data-cy="l4-lead-submit"'));
  });

  test("REQ-1199 that is all it offers: no duration, no month, no gift card, drawing, referral or crossed-out price, and no price", () => {
    const DROPPED =
      /gift|tarjeta de regalo|starbucks|lowe|home depot|sorteo|\bdraw|\brefer|recomienda|\bamig|friend|navidad|christmas|diciembre|december|\bmes(es)?\b|month|\b6\b|seis|six/i;
    for (const dict of [en, es]) {
      for (const k of own(dict)) {
        expect([k, DROPPED.test(dict[k])]).toEqual([k, false]);
      }
      expect(dict["landing4.offer"]).not.toMatch(/\$/);
      for (const p of PUBLIC_PLANS) {
        if (p.priceCents > 0) {
          expect(dict["landing4.offer"]).not.toContain(
            String(Math.round(p.priceCents / 100)),
          );
        }
      }
    }
    for (const f of [PAGE, CSS, LEAD]) {
      expect([f, /line-through|<s>|<del\b|<strike/.test(read(f))]).toEqual([
        f,
        false,
      ]);
    }
    // copy only: the plan list keeps its prices
    expect(PUBLIC_PLANS.filter((p) => !p.custom).map((p) => p.priceCents))
      .toEqual([0, 9900, 19900]);
  });
});

describe("REQ-1200 the pricing buttons open a sign-up page, with an obvious way to log in", () => {
  test("REQ-1200 every card's button goes to /signup in the page's language; none to /login or #demo", () => {
    const src = read(PAGE);
    const cta = /const PLAN_CTA[\s\S]*?\n\};\n/.exec(src)?.[0] ?? "";
    for (const id of ["free", "monster", "assist"]) {
      expect(cta).toMatch(new RegExp(`${id}: \\{ href: SIGNUP`));
    }
    expect(cta).not.toMatch(/\/login|#demo/);
    expect(src).toMatch(/const SIGNUP = "\/signup" as const/);
    expect(src).toMatch(/`\$\{cta\.href\}\?lang=\$\{lang\}`/);
  });

  test("REQ-1200 /signup is the login page's phone form in sign-up mode, with its own words and a link to /login", () => {
    expect(exists(SIGNUP)).toBe(true);
    const src = read(SIGNUP);
    expect(src).toMatch(/<LoginForm mode="signup"/);
    expect(src).toMatch(/signupPage\.heading/);
    expect(src).not.toMatch(/loginPage\.heading/);
    const link = block(src, "signup-login", "</p>");
    expect(link).toMatch(/href=\{loginHref\}/);
    expect(link).toMatch(/signupPage\.haveAccount/);
    expect(link).toMatch(/signupPage\.logIn/);
    expect(src).toMatch(/const loginHref = `\/login\?lang=\$\{lang\}`/);
    // a visitor with a session is sent on, the way /login does it
    expect(src).toMatch(/loadUser\(ctx\.req\)/);
    expect(src).toMatch(/rejoinTarget\(/);
    // /login is unchanged
    expect(read(LOGIN)).toMatch(/loginPage\.heading/);
    expect(read(LOGIN)).toMatch(/<LoginForm \/>/);
  });

  test("REQ-1200 its words, in both languages: sign up, never welcome back; the log-in line is Hans's", () => {
    expect(en["signupPage.heading"]).toBe("Create your account");
    expect(es["signupPage.heading"]).toBe("Crea tu cuenta");
    expect(en["signupPage.subtitle"]).toBe(
      "Sign up with your cell phone number.",
    );
    expect(es["signupPage.subtitle"]).toBe(
      "Regístrate con tu número de celular.",
    );
    expect(en["signupPage.title"]).toBe("Sign up");
    expect(es["signupPage.title"]).toBe("Registrarme");
    expect(`${en["signupPage.haveAccount"]} ${en["signupPage.logIn"]}`).toBe(
      "Have an account? Log In Here!",
    );
    expect(`${es["signupPage.haveAccount"]} ${es["signupPage.logIn"]}`).toBe(
      "¿Ya tienes cuenta? ¡Inicia sesión aquí!",
    );
    expect(en["signupForm.helper"]).toBe(
      "We'll text you a 6-digit code to create your account.",
    );
    expect(es["signupForm.helper"]).toBe(
      "Te enviaremos un código de 6 dígitos para crear tu cuenta.",
    );
    for (const dict of [en, es]) {
      for (
        const k of Object.keys(dict).filter((k) =>
          k.startsWith("signupPage.") || k.startsWith("signupForm.")
        )
      ) {
        expect([k, /welcome back|bienvenid/i.test(dict[k])]).toEqual([
          k,
          false,
        ]);
      }
    }
  });

  test("REQ-1200 the form in sign-up mode hands off to /verify as signup, whose Edit link comes back to /signup", () => {
    const form = read(LOGIN_FORM);
    expect(form).toMatch(/mode\?: "signup"/);
    expect(form).toMatch(/&from=signup/);
    expect(form).toMatch(/&from=login/);
    expect(form).toMatch(/signupForm\.helper/);
    expect(read("front-end/lib/verify-edit-href.ts")).toMatch(
      /signup: "\/signup"/,
    );
  });

  test("REQ-1200 it is an ad-funnel page kept out of search: the pixel loads, robots.txt disallows it, the sitemap does not list it", () => {
    expect(isPixelPage("/signup")).toBe(true);
    expect(read("front-end/static/robots.txt")).toMatch(/^Disallow: \/signup$/m);
    expect(read("front-end/static/sitemap.xml")).not.toMatch(/\/signup/);
  });
});

describe("REQ-1201 how it works: 1 a quote, 2 its 50% invoice, 3 a quote, 4 its final invoice", () => {
  const quotes = L4_SAMPLES.filter((s): s is L4Quote => s.kind === "quote");
  const invoices = L4_SAMPLES.filter((s): s is L4Invoice =>
    s.kind === "invoice"
  );

  test("REQ-1201 four examples, in Hans's order", () => {
    expect(L4_SAMPLES.map((s) => `${s.id}:${s.kind}`)).toEqual([
      "painting:quote",
      "painting-deposit:invoice",
      "landscaping:quote",
      "landscaping-final:invoice",
    ]);
    expect(quotes.map((q) => q.number)).toEqual(["Q-027", "Q-034"]);
  });

  test("REQ-1201 example 2 is example 1's quote turned into the invoice for the 50% due on signing", () => {
    const inv = L4_SAMPLES[1] as L4Invoice;
    const q = quoteOf(inv);
    expect(q).toBe(L4_SAMPLES[0]);
    expect(inv.milestone).toBe("deposit");
    expect(money(inv.amount)).toBe(money(q.deposit));
    expect(money(inv.amount) * 2).toBe(money(q.total));
    expect(inv.paid).toEqual([]);
  });

  test("REQ-1201 example 4 is the final invoice for quote 3: the deposit paid, the balance due", () => {
    const inv = L4_SAMPLES[3] as L4Invoice;
    const q = quoteOf(inv);
    expect(q).toBe(L4_SAMPLES[2]);
    expect(inv.milestone).toBe("final");
    expect(money(inv.amount)).toBe(money(q.balance));
    const paid = inv.paid.reduce((n, p) => n + money(p.amount), 0);
    expect(paid).toBe(money(q.deposit));
    expect(paid + money(inv.amount)).toBe(money(q.total));
  });

  test("REQ-1201 an invoice is asked for in a short Spanish message too — the client, the quote, the amount", () => {
    for (const inv of invoices) {
      const q = quoteOf(inv);
      expect([inv.id, inv.msg]).toEqual([inv.id, inv.msg.toLowerCase()]);
      expect([inv.id, /[áéíóúñ$]/.test(inv.msg)]).toEqual([inv.id, false]);
      expect(inv.msg).toContain(q.client.name.split(" ").at(-1)!.toLowerCase());
      expect(inv.msg).toContain(`cotizacion ${q.number.slice(2)}`);
      expect(inv.msg).toContain(String(money(inv.amount)));
      expect(inv.number).toMatch(/^INV-\d{3}$/);
    }
  });

  test("REQ-1201 the invoice is worded with the real invoice page's own words, in English", () => {
    const src = read(PAGE);
    for (
      const k of [
        "publicInvoice.docTitle",
        "publicInvoice.billTo",
        "publicInvoice.milestone.head",
        "publicInvoice.milestone.deposit",
        "publicInvoice.milestone.finalPayment",
        "publicInvoice.paidSoFar",
        "public.doc.balanceDue",
        "public.doc.amountLabel",
        "public.doc.paidLabel",
      ]
    ) {
      expect([k, src.includes(`"${k}"`)]).toEqual([k, true]);
      expect([k, typeof en[k]]).toEqual([k, "string"]);
    }
    const island = read(SAMPLE_ISLAND);
    for (
      const cy of [
        "l4-inv-milestone",
        "l4-inv-quote",
        "l4-inv-paid",
        "l4-inv-due",
      ]
    ) {
      expect([cy, island.includes(`"${cy}"`)]).toEqual([cy, true]);
    }
  });

  test("REQ-1201 the examples are labelled steps seen at once, with a line for the one on view and a next button", () => {
    const keys: Record<string, [string, string]> = {
      "landing4.ex.quote": ["Quote", "Cotización"],
      "landing4.ex.deposit": ["Deposit invoice (50%)", "Factura del depósito (50%)"],
      "landing4.ex.final": ["Final invoice", "Factura final"],
      "landing4.toInvoice": ["Your invoice, in English", "Tu factura, en inglés"],
      "landing4.exNext": ["Next example →", "Siguiente ejemplo →"],
    };
    for (const [k, [e, s]] of Object.entries(keys)) {
      expect([k, en[k], es[k]]).toEqual([k, e, s]);
    }
    expect(en["landing4.exCap.painting"]).toBe(
      "Example 1: a quote made from a message.",
    );
    expect(en["landing4.exCap.painting-deposit"]).toBe(
      "Example 2: the quote from example 1, now an invoice for the 50% due on signing.",
    );
    expect(en["landing4.exCap.landscaping"]).toBe(
      "Example 3: another job's quote.",
    );
    expect(en["landing4.exCap.landscaping-final"]).toBe(
      "Example 4: the final invoice for the quote in example 3 — the deposit is paid, the balance is due.",
    );
    for (const s of L4_SAMPLES) {
      expect([s.id, typeof es[`landing4.exCap.${s.id}`]]).toEqual([
        s.id,
        "string",
      ]);
    }
    const island = read(SAMPLE_ISLAND);
    expect(island).toMatch(/data-cy="l4-sample-step"/);
    expect(island).toMatch(/"l4-sample-cap"/);
    expect(island).toMatch(/data-cy="l4-sample-next"/);
    // the old bare 1 · 2 · 3 pager is gone; the steps carry their names
    expect(island).not.toMatch(/data-cy="l4-sample-pick"/);
    expect(island).toMatch(/labels\.steps\[n\]/);
    // reduced motion still stops the turns
    expect(island).toMatch(/prefers-reduced-motion: reduce/);
  });
});
