/**
 * REQ-1274 — Raphael, 2026-12-11: "we want to track every single event detailed here
 * https://eventsmanager.facebook.com/business/help/402791146561655 everything we possibly can. the
 * biggest thing is register complete that happens when the user lands on the dashboard."
 *
 * Meta's seventeen standard events ("Specifications for Meta Pixel standard events"), said once:
 * what each one is in DocuMonster — the exact moment it fires — or why the product has no such
 * moment (it takes no donations; it has no wishlist). Fifteen are tracked.
 *
 * Three ways an event reaches the pixel, by what kind of moment it is:
 *
 *  - a page that IS the moment renders it (`<MetaPixelEvent>`, once per event id per browser):
 *    CompleteRegistration on the account's first landing past setup (the dashboard, or the
 *    assistant the wizard hands off to); AddPaymentInfo, Purchase and
 *    Subscribe where the pay page's receipt brings the person back; StartTrial where the first
 *    pick of Monster Free comes back;
 *  - a form the server took fires it from the one client every landing form posts through
 *    (front-end/clients/landing.ts): Schedule, SubmitApplication, Contact — and the Lead;
 *  - the site-wide script (`pixelAutoEventsScript`, in the shell of every pixel page) reports
 *    what happens ON a page: ViewContent, AddToCart, InitiateCheckout, Contact (a phone, text or
 *    email link), FindLocation, Search.
 *
 * The conversions the server knows of are also sent by the server through Meta's Conversions API
 * (`server: true`) with the SAME event name and id, so Meta counts the browser's and the server's
 * as one — and a browser that blocks the pixel, or never comes back from the pay page, still
 * counts. Pure: no window, no environment.
 */
import {
  fnv1a,
  IN_REPLICA_FRAME,
  type PixelEvent,
  type PixelEventName,
  type PixelParams,
  subscribeEventFrom,
} from "./pixel.ts";
import { planById, PRICING_PLANS } from "../quote-flow/pricing-plans.ts";
import { isLandingPage, trimPath } from "../landing-pages/mod.ts";
import {
  SUPPORT_EMAIL,
  SUPPORT_PHONE_E164,
  SUPPORT_PHONE_HREF,
} from "../legal/contact.ts";

export interface StandardEventDef {
  name: PixelEventName;
  /** the moments it fires at; empty when the product has no such moment */
  when: readonly string[];
  /** why it is not tracked — only when `when` is empty */
  whyNot?: string;
  /** the server also sends it through the Conversions API, with the same event id */
  server: boolean;
}

export const STANDARD_EVENTS: readonly StandardEventDef[] = [
  {
    name: "AddPaymentInfo",
    when: [
      "The pay page brought the person back with the plan active: the card was entered and taken.",
    ],
    server: false,
  },
  {
    name: "AddToCart",
    when: [
      "A plan's button was pressed on a pricing section of a landing page.",
      "A plan card was pressed in the wizard's plan step or in Settings → Billing.",
    ],
    server: false,
  },
  {
    name: "AddToWishlist",
    when: [],
    whyNot:
      "The product has no wishlist: a plan is picked or it is not, and nothing is saved for later.",
    server: false,
  },
  {
    name: "CompleteRegistration",
    when: [
      "The account's own first landing in the app with setup behind it: the dashboard, or the assistant (where the wizard hands a finished or skipped setup) — once per account, kept on the account's record.",
    ],
    server: true,
  },
  {
    name: "Contact",
    when: [
      "A click on a phone, text or email link of DocuMonster's.",
      "The contact form was taken by the server (/contact, /landing3).",
      "A call-me request was taken by the server (/landing5).",
    ],
    server: true,
  },
  {
    name: "CustomizeProduct",
    when: [
      "The account's logo was saved in the wizard's logo step: its paperwork now carries it.",
    ],
    server: false,
  },
  {
    name: "Donate",
    when: [],
    whyNot:
      "DocuMonster takes no donations: there is nothing a person could give to.",
    server: false,
  },
  {
    name: "FindLocation",
    when: ["A click on DocuMonster's address, which opens it on a map."],
    server: false,
  },
  {
    name: "InitiateCheckout",
    when: [
      "A paid plan's card was pressed: the hand-off to the pay page.",
    ],
    server: true,
  },
  {
    name: "Lead",
    when: [
      "The code went out to a phone from a landing page.",
      "A demo, call-me or Monster Assist request was taken by the server.",
    ],
    server: true,
  },
  {
    name: "Purchase",
    when: [
      "The pay page brought the person back with the plan active — with the plan's price.",
    ],
    server: true,
  },
  {
    name: "Schedule",
    when: [
      "A demo on a day and a time was booked and taken by the server (/landing2).",
    ],
    server: true,
  },
  {
    name: "Search",
    when: ["The first search typed in the wizard's list of states."],
    server: false,
  },
  {
    name: "StartTrial",
    when: [
      "The account's first plan is Monster Free: the free way in, picked in the wizard or in Settings → Billing.",
    ],
    server: true,
  },
  {
    name: "SubmitApplication",
    when: [
      "A Monster Assist request with its qualifying answers was taken by the server (/landing4, /try-monster-assist).",
    ],
    server: true,
  },
  {
    name: "Subscribe",
    when: [
      "The pay page brought the person back with the plan active — with the plan's price and twelve months of it as the predicted value.",
    ],
    server: true,
  },
  {
    name: "ViewContent",
    when: [
      "A landing page was opened.",
      "A page's plans came into view.",
    ],
    server: false,
  },
];

// ---- the plan's events -----------------------------------------------------------------------

/** a plan as Meta's product: its id and its monthly price in dollars; null for a custom plan (no price) or an unknown id */
export function planParams(planId: string): PixelParams | null {
  try {
    const plan = planById(planId);
    if (plan.custom) return null;
    return {
      value: plan.priceCents / 100,
      currency: "USD",
      content_ids: [plan.id],
      content_type: "product",
      content_name: plan.name,
    };
  } catch {
    return null;
  }
}

/** a UTC day as eight digits: the day a checkout is one checkout */
function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
}

/**
 * InitiateCheckout — a paid plan handed to the pay page. One id per plan, account and UTC day:
 * the browser (the card's press) and the server (the pick it stored) name the same one; a pick
 * again next week is a new checkout. Null for free, for a custom plan, without an account.
 */
export function checkoutEvent(
  planId: string,
  userId: string,
  nowMs: number,
): PixelEvent | null {
  const params = planParams(planId);
  if (!params || !userId || !(Number(params.value) > 0)) return null;
  return {
    name: "InitiateCheckout",
    eventId: `checkout:${planId}:${userId}:${dayKey(nowMs)}`,
    params: { ...params, num_items: 1 },
  };
}

/**
 * The receipt's way back (/plan/return's `?px=sub:<plan>:<due>`), as the three things it is: the
 * card was entered and taken (AddPaymentInfo), the plan was bought (Purchase — Meta requires its
 * value and currency) and a paid subscription began (Subscribe, REQ-080). Each has its own id off
 * the same due, so a reload counts none of them twice. [] for anything that is not a paid plan's
 * marker.
 */
export function receiptEvents(marker: string | null | undefined): PixelEvent[] {
  const subscribe = subscribeEventFrom(marker);
  if (!subscribe || !marker) return [];
  const m = /^sub:([a-z0-9-]+):([^:]+)$/.exec(marker);
  const params = m ? planParams(m[1]) : null;
  if (!m || !params) return [];
  return [
    {
      name: "AddPaymentInfo",
      eventId: `card:${m[1]}:${m[2]}`,
      params,
    },
    {
      name: "Purchase",
      eventId: `buy:${m[1]}:${m[2]}`,
      params: { ...params, num_items: 1 },
    },
    subscribe,
  ];
}

/**
 * StartTrial's rule, said once for the server and the browser: the pick stored Monster Free and
 * the account had NO plan before it. Free picked after any other plan (a downgrade, or a paid pick
 * that was never paid) is not a start.
 */
export function isTrialStart(
  prior: { status?: string } | null | undefined,
  plan: { status?: string } | null | undefined,
): boolean {
  return !prior && plan?.status === "free";
}

/** the query value a first pick of Monster Free puts on its way back */
export function trialMarker(userId: string): string {
  return `trial:${userId}`;
}

/**
 * StartTrial — the account's first plan is Monster Free, the product's free way in (it has no
 * timed trial; this is the closest thing Meta names). Read back from the marker by the page the
 * pick lands on; null for anything else.
 */
export function trialEventFrom(
  marker: string | null | undefined,
): PixelEvent | null {
  if (!marker || !/^trial:[A-Za-z0-9_-]{1,80}$/.test(marker)) return null;
  const params = planParams("free");
  if (!params) return null;
  return {
    name: "StartTrial",
    eventId: marker,
    params: { ...params, predicted_ltv: 0 },
  };
}

// ---- the forms' events -----------------------------------------------------------------------

/** what a demo request is, as the server parses it (backend demo-request) */
export type DemoRequestMode = "demo" | "call" | "assist";

/**
 * What a demo request the server took is, beside the Lead: a demo on a day → Schedule; a call as
 * soon as possible → Contact; a Monster Assist request with its qualifying answers →
 * SubmitApplication. Keyed by the Lead's own id (the server answers it: one per phone, as the
 * server normalized the number), so the browser's and the server's copies carry the same id.
 * [] without that id — an event that could not be deduplicated is not sent.
 */
export function demoRequestEvents(
  mode: DemoRequestMode,
  leadEventId: string,
  day?: string,
): PixelEvent[] {
  const m = /^lead:([0-9a-f]{8})$/.exec(leadEventId ?? "");
  if (!m) return [];
  const key = m[1];
  if (mode === "demo") {
    return [{
      name: "Schedule",
      eventId: `schedule:${key}:${day ?? ""}`,
      params: { content_name: "demo" },
    }];
  }
  if (mode === "call") {
    return [{
      name: "Contact",
      eventId: `contact:${key}`,
      params: { contact_method: "callback" },
    }];
  }
  return [{
    name: "SubmitApplication",
    eventId: `apply:${key}`,
    params: { content_name: "monster-assist" },
  }];
}

/**
 * Contact — the contact form the server took. Keyed by a hash of the address as typed (trimmed,
 * lowercased), else of the number's last ten digits (however it was typed or normalized): the
 * browser and the server reach the same id from the same form. Null with neither.
 */
export function contactFormEvent(
  input: { email?: string | null; phone?: string | null },
): PixelEvent | null {
  const email = (input.email ?? "").trim().toLowerCase();
  const digits = (input.phone ?? "").replace(/\D/g, "");
  const who = email || (digits.length >= 10 ? digits.slice(-10) : "");
  if (!who) return null;
  return {
    name: "Contact",
    eventId: `contact:${fnv1a(who)}`,
    params: { contact_method: "form" },
  };
}

/** CustomizeProduct — the account put its own logo on its paperwork; once per account */
export function logoEvent(userId: string): PixelEvent {
  return {
    name: "CustomizeProduct",
    eventId: `logo:${userId}`,
    params: { content_name: "logo" },
  };
}

// ---- the site-wide script --------------------------------------------------------------------

/** what the site-wide script knows of the page it runs on */
export interface AutoEventsConfig {
  /** the page, its trailing slash dropped */
  path: string;
  /** a landing page: opening it is a ViewContent */
  landing: boolean;
  /**
   * a page of the app (a session's): there a phone or email link may be a CUSTOMER's, so only
   * DocuMonster's own count as a Contact
   */
  app: boolean;
  /** the page can show plans (a pricing section, the plan cards): watch for them */
  watchPlans: boolean;
  /** every plan with a price (free is 0), by id: its name and its dollars a month */
  plans: Record<string, { name: string; value: number }>;
  /** DocuMonster's own contact links, lowercased, without a query */
  contacts: string[];
}

const APP_PAGES = new Set(["/welcome", "/settings", "/dashboard"]);
const APP_PREFIXES = ["/plan/", "/pay/"];

export function autoEventsConfig(pathname: string): AutoEventsConfig {
  const path = trimPath(pathname);
  const landing = isLandingPage(path);
  const app = APP_PAGES.has(path) ||
    APP_PREFIXES.some((prefix) => path.startsWith(prefix));
  return {
    path,
    landing,
    app,
    watchPlans: landing || path === "/welcome" || path === "/settings",
    plans: Object.fromEntries(
      PRICING_PLANS.filter((p) => !p.custom).map((p) => [
        p.id,
        { name: p.name, value: p.priceCents / 100 },
      ]),
    ),
    contacts: [
      SUPPORT_PHONE_HREF.toLowerCase(),
      `sms:${SUPPORT_PHONE_E164}`,
      `mailto:${SUPPORT_EMAIL.toLowerCase()}`,
    ],
  };
}

/** where a page's plans are: a pricing card (`data-plan`) or a plan card's form */
const PLAN_ELEMENTS = '[data-plan],form[action="/plan/pick"]';

/**
 * The script's body — plain ES5, like the snippet it follows: it runs on every pixel page before
 * any island, in every browser the pixel runs in. `C` is the page's facts (AutoEventsConfig).
 * It only ever calls `fbq("track", …)`: on the gate that is the app's fake, which records it.
 */
const AUTO_EVENTS_BODY = [
  "var d=document,w=window;",
  "function track(n,p,id){try{if(typeof w.fbq!=='function')return;",
  "if(id)w.fbq('track',n,p||{},{eventID:id});else w.fbq('track',n,p||{})}catch(e){}}",
  "function planParams(id){var p=C.plans[id];if(!p)return null;",
  "return{value:p.value,currency:'USD',content_ids:[id],content_type:'product',content_name:p.name}}",
  "function planIdOf(el){var id=el.getAttribute('data-plan');if(id)return id;",
  "var i=el.querySelector?el.querySelector('input[name=\"planId\"]'):null;return i?String(i.value||''):''}",
  // ViewContent — the landing page itself
  "if(C.landing)track('ViewContent',{content_name:C.path,content_category:'landing_page'});",
  // ViewContent — the page's plans, once they are in view (once per page view)
  "var shown=false,io=null,mo=null,watched=[],waiting=false;",
  "function plansOnPage(){var els=d.querySelectorAll(" +
  JSON.stringify(PLAN_ELEMENTS) +
  "),out=[];",
  "for(var i=0;i<els.length;i++){if(C.plans[planIdOf(els[i])])out.push(els[i])}return out}",
  "function plansShown(){if(shown)return;shown=true;var els=plansOnPage(),ids=[];",
  "for(var i=0;i<els.length;i++){var id=planIdOf(els[i]);if(ids.indexOf(id)<0)ids.push(id)}",
  "if(io){io.disconnect();io=null}if(mo){mo.disconnect();mo=null}",
  "track('ViewContent',{content_category:'plans',content_type:'product',content_ids:ids})}",
  "function scan(){if(shown)return;var els=plansOnPage();if(!els.length)return;",
  "if(typeof w.IntersectionObserver!=='function'){plansShown();return}",
  "if(!io)io=new w.IntersectionObserver(function(es){for(var i=0;i<es.length;i++){",
  "if(es[i].isIntersecting){plansShown();return}}},{threshold:0.25});",
  // a plan card's form is laid out `display: contents` (plan-cards.css): it has no box, and the
  // browser never reports it in view — the card's button is the box that is watched
  "for(var i=0;i<els.length;i++){var b=els[i].getAttribute('data-plan')?els[i]:(els[i].querySelector('button')||els[i]);",
  "if(watched.indexOf(b)<0){watched.push(b);io.observe(b)}}}",
  // plans an island paints later (the wizard's plan step): look again when the page changes
  "function later(){if(waiting||shown)return;waiting=true;setTimeout(function(){waiting=false;scan()},400)}",
  "function start(){scan();if(!shown&&typeof w.MutationObserver==='function'&&d.body){",
  "mo=new w.MutationObserver(later);mo.observe(d.body,{childList:true,subtree:true})}}",
  "if(C.watchPlans){if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',start);else start()}",
  // Contact, FindLocation, AddToCart — clicks
  "d.addEventListener('click',function(e){var t=e.target;if(!t||!t.closest)return;",
  "var a=t.closest('a[href]');if(a){var h=a.getAttribute('href')||'',m=/^(tel|sms|mailto):/i.exec(h);",
  "if(m){var kind=m[1].toLowerCase(),bare=h.split('?')[0].toLowerCase();",
  "if(!C.app||C.contacts.indexOf(bare)>=0)track('Contact',{contact_method:kind==='mailto'?'email':kind==='sms'?'text':'phone'})}",
  "if(a.getAttribute('data-px-location')!==null)track('FindLocation',{content_name:'office'})}",
  "var act=t.closest('a,button'),card=act&&act.closest?act.closest('[data-plan]'):null;",
  "if(card){var pp=planParams(card.getAttribute('data-plan'));if(pp)track('AddToCart',pp)}},true);",
  // AddToCart, InitiateCheckout — a plan card pressed (the card is a form posting to /plan/pick)
  "d.addEventListener('submit',function(e){var f=e.target;",
  "if(!f||!f.getAttribute||f.getAttribute('action')!=='/plan/pick')return;",
  "var id=planIdOf(f),pp=planParams(id);if(!pp)return;track('AddToCart',pp);",
  "if(pp.value>0){var u=f.getAttribute('data-px-user')||'',co=planParams(id);co.num_items=1;",
  "track('InitiateCheckout',co,u?'checkout:'+id+':'+u+':'+new Date().toISOString().slice(0,10).replace(/-/g,''):'')}},true);",
  // Search — a field the page marks, once what was typed settles, once per page view
  "var searched=false,timer=0;",
  "d.addEventListener('input',function(e){var t=e.target;",
  "if(searched||!t||!t.getAttribute||t.getAttribute('data-px-search')===null)return;",
  "clearTimeout(timer);timer=setTimeout(function(){if(searched)return;",
  "var q=String(t.value||'').replace(/\\s+/g,' ').replace(/^ | $/g,'');if(q.length<2)return;searched=true;",
  "track('Search',{search_string:q.slice(0,60),content_category:t.getAttribute('data-px-search')||'search'})},700)},true);",
].join("");

/**
 * The inline script the shell renders after the pixel's snippet on every pixel page. Nothing at
 * all inside the demo stage's replica frame (REQ-229). The page's facts are JSON with `<` written
 * as an escape, so nothing in them can close the script.
 */
export function pixelAutoEventsScript(cfg: AutoEventsConfig): string {
  const facts = JSON.stringify(cfg).replace(/</g, "\\u003c");
  return `(function(){if(${IN_REPLICA_FRAME})return;var C=${facts};` +
    AUTO_EVENTS_BODY + "})();";
}
