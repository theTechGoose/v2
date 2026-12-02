import { assert, assertEquals } from "@std/assert";
import { App } from "fresh";
import type { PageProps } from "fresh";
import type { FunctionComponent } from "preact";
import type { State } from "../utils.ts";
import * as landing4 from "../routes/landing4.tsx";
import * as signup from "../routes/signup.tsx";

/**
 * REQ-1197..1201 — integration: the real /landing4 and /signup routes rendered by a Fresh app, the
 * backend answered in process (GET /me) the way mod.ts publishes it on Deno Deploy. What the server
 * sends is what a visitor without a script — and every crawler and ad reviewer — reads: the demo
 * card's heading and the team's faces, the hook, the plan buttons' target, the four labelled
 * examples, and a sign-up page that does not say "Welcome back".
 */
type Fetch = (req: Request) => Response | Promise<Response>;
const g = globalThis as { __backendFetch?: Fetch };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const customer = {
  id: "c1",
  name: "Ana Torres",
  phoneNumber: "+15125550101",
  superAdmin: false,
  language: "en",
  createdAt: 0,
  updatedAt: 0,
};
const backend = (signedIn: boolean): Fetch => (req) => {
  const path = new URL(req.url).pathname;
  if (path === "/me") {
    return signedIn ? json(customer) : json({ name: "Unauthorized" }, 401);
  }
  return json({ name: "NotFound" }, 404);
};

async function get(
  path: string,
  { signedIn = false }: { signedIn?: boolean } = {},
): Promise<{ status: number; location: string | null; body: string }> {
  const prev = g.__backendFetch;
  g.__backendFetch = backend(signedIn);
  try {
    const app = new App<State>()
      .route("/landing4", {
        component: landing4.default as FunctionComponent<
          PageProps<unknown, State>
        >,
      })
      .route("/signup", {
        handler: signup.handler,
        component: signup.default as FunctionComponent<
          PageProps<unknown, State>
        >,
      });
    const headers: Record<string, string> = {};
    if (signedIn) headers.cookie = "pm_session=sess_1";
    const res = await app.handler()(
      new Request(`http://app${path}`, { headers }),
    );
    return {
      status: res.status,
      location: res.headers.get("location"),
      body: await res.text(),
    };
  } finally {
    g.__backendFetch = prev;
  }
}

/** the text of the HTML, tags out, entities read, spaces folded */
const text = (html: string) =>
  html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(
      /&quot;/g,
      '"',
    ).replace(/\s+/g, " ");
/** the HTML of the element that carries data-cy=cy, up to its first closing tag of that kind */
const part = (html: string, cy: string, close: string) => {
  const cyAt = html.indexOf(`data-cy="${cy}"`);
  if (cyAt < 0) return "";
  const at = html.lastIndexOf("<", cyAt); // from the tag that carries it
  return html.slice(at, html.indexOf(close, cyAt) + close.length);
};

Deno.test("REQ-1197 /landing4's demo card says the demo is with a Spanish-speaking specialist, in both languages", async () => {
  const es = await get("/landing4?lang=es");
  assertEquals(es.status, 200);
  assert(
    text(es.body).includes(
      "Solicita una demostración de Monster Assist con un Monster Success Specialist de nuestro equipo que habla español",
    ),
    "the Spanish heading",
  );
  assert(
    text(es.body).includes(
      "Cuéntanos sobre tu negocio y una persona real de nuestro equipo te muestra cómo funciona.",
    ),
  );
  const en = await get("/landing4?lang=en");
  assert(
    text(en.body).includes(
      "Request a Monster Assist demo with one of our Spanish-speaking Monster Success Specialist team members",
    ),
    "the English heading",
  );
  assert(
    text(en.body).includes(
      "Tell us about your business and a real person from our team will show you how it works.",
    ),
  );
});

Deno.test("REQ-1198 the demo card carries the four specialists' photos, each with the person's name", async () => {
  const { body } = await get("/landing4?lang=es");
  const team = part(body, "l4-lead-team", "</div>");
  const imgs = [...team.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  assertEquals(
    // (Fresh adds its cache-busting query to a static file)
    imgs.map((i) => /src="([^"?]+)/.exec(i)?.[1]),
    [
      "/documonster-equipo-art.jpg",
      "/documonster-equipo-ben.jpg",
      "/documonster-equipo-sergio.jpg",
      "/documonster-equipo-keren.jpg",
    ],
  );
  assertEquals(
    imgs.map((i) => /alt="([^"]+)"/.exec(i)?.[1]),
    ["Art", "Ben", "Sergio", "Keren"],
  );
  // inside the demo card
  const card = body.slice(body.indexOf('id="demo"'));
  assert(card.indexOf('data-cy="l4-lead-team"') > -1);
  assert(
    card.indexOf('data-cy="l4-lead-team"') < card.indexOf('data-cy="l4-steps"'),
  );
});

Deno.test("REQ-1199 the hook is in the hero under the headline and in the card's last step, in both languages", async () => {
  for (
    const [lang, offer] of [
      [
        "es",
        "Agenda tu demostración. Paga por adelantado y recibe 50% de descuento.",
      ],
      ["en", "Book your demo. Pay up front and get 50% off."],
    ]
  ) {
    const { body } = await get(`/landing4?lang=${lang}`);
    const hero = part(body, "l4-hero", "</section>");
    const hook = part(hero, "l4-hook", "</p>");
    assertEquals(text(hook).trim(), offer, `${lang}: the hero's hook`);
    assert(hero.indexOf("<h1") < hero.indexOf('data-cy="l4-hook"'));
    // the card carries it beside the faces (where a phone shows it)
    assertEquals(
      text(part(body, "l4-lead-hook", "</p>")).trim(),
      offer,
      `${lang}: in the card`,
    );
    // the card's last step carries the same words (it is hidden until that step)
    const lead = part(body, "l4-lead-offer", "</p>");
    assertEquals(text(lead).trim(), offer, `${lang}: beside the send button`);
    // and nothing else on the page makes an offer: these three, the same words
    assertEquals(
      text(body).split(offer).length - 1,
      3,
      `${lang}: said three times, the same words`,
    );
  }
});

Deno.test("REQ-1200 /landing4's three plan buttons open /signup in the page's language", async () => {
  for (const lang of ["es", "en"]) {
    const { body } = await get(`/landing4?lang=${lang}`);
    const plans = part(body, "l4-plans", "</section>");
    const hrefs = [
      ...plans.matchAll(/<a\b[^>]*data-cy="l4-plan-cta"[^>]*>/g),
    ].map((m) => /href="([^"]+)"/.exec(m[0])?.[1]);
    assertEquals(hrefs, [
      `/signup?lang=${lang}`,
      `/signup?lang=${lang}`,
      `/signup?lang=${lang}`,
    ]);
  }
});

Deno.test("REQ-1200 /signup reads as signing up — never Welcome back — with an obvious link to log in", async () => {
  const en = await get("/signup?lang=en");
  assertEquals(en.status, 200);
  const t = text(en.body);
  assert(t.includes("Create your account"), t.slice(0, 400));
  assert(t.includes("Sign up with your cell phone number."));
  assert(!/welcome back/i.test(t), "no Welcome back");
  const link = part(en.body, "signup-login", "</p>");
  assertEquals(text(link).trim(), "Have an account? Log In Here!");
  assert(/href="\/login\?lang=en"/.test(link), link);
  assert(/<title[^>]*>Sign up · /.test(en.body), "the tab says sign up");

  const es = await get("/signup?lang=es");
  const ts = text(es.body);
  assert(ts.includes("Crea tu cuenta"));
  assert(ts.includes("Regístrate con tu número de celular."));
  assertEquals(
    text(part(es.body, "signup-login", "</p>")).trim(),
    "¿Ya tienes cuenta? ¡Inicia sesión aquí!",
  );
  // the page's words are the sign-up's; "Iniciar sesión" is only in the link that logs in
  assert(!/Iniciar sesión</.test(es.body), "no log-in heading");
});

Deno.test("REQ-1200 a visitor already signed in is sent on from /signup, as from /login", async () => {
  const res = await get("/signup?lang=en", { signedIn: true });
  assertEquals(res.status, 302);
  assertEquals(res.location, "/dashboard");
});

Deno.test("REQ-1201 the four examples are labelled steps in the server's HTML, the first one whole", async () => {
  const es = await get("/landing4?lang=es");
  const steps = [
    ...es.body.matchAll(
      /<button\b[^>]*data-cy="l4-sample-step"[^>]*>([\s\S]*?)<\/button>/g,
    ),
  ].map((m) => text(m[1]).trim());
  assertEquals(steps, [
    "1 Cotización",
    "2 Factura del depósito (50%)",
    "3 Cotización",
    "4 Factura final",
  ]);
  assertEquals(
    text(part(es.body, "l4-sample-cap", "</p>")).trim(),
    "Ejemplo 1: una cotización hecha a partir de un mensaje.",
  );
  assert(text(es.body).includes("Sarah Johnson"));
  assert(text(es.body).includes("Siguiente ejemplo →"));
  const en = await get("/landing4?lang=en");
  const stepsEn = [
    ...en.body.matchAll(
      /<button\b[^>]*data-cy="l4-sample-step"[^>]*>([\s\S]*?)<\/button>/g,
    ),
  ].map((m) => text(m[1]).trim());
  assertEquals(stepsEn, [
    "1 Quote",
    "2 Deposit invoice (50%)",
    "3 Quote",
    "4 Final invoice",
  ]);
  // every example's document is in the one cell: the invoices' own words are there too
  const t = text(en.body);
  for (
    const w of [
      "Invoice 1 of 2 — Deposit",
      "Invoice 2 of 2 — Final payment",
      "Bill to",
      "Paid so far",
      "Balance due",
    ]
  ) {
    assert(t.includes(w), w);
  }
});
