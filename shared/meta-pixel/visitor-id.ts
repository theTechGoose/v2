/**
 * REQ-1287 — the DocuMonster / Nobel meeting notes of 2026-12-16, Raphael's own action:
 * "Implement a persistent ID using the Facebook tracking pixel: stored in local storage with an
 * expiration policy and hash session data to track cross-page user journeys and conversions in
 * GA4."
 *
 * One id per browser, the same on every page and every visit, so a journey across pages — and the
 * conversion at its end — reads as one person in Google Analytics, in Tag Manager and in Meta:
 *
 *  - WHAT it is: 64 hex characters from the browser's own random source. The shape of a SHA-256
 *    hash on purpose — Meta takes it as an already-hashed `external_id` from the browser's pixel
 *    and from the server's Conversions API copy alike, so the two match — and it is made of
 *    nothing about the person: no phone, no address, no fingerprint.
 *  - WHERE it is kept: localStorage (`pm:vid`, with the instant it lapses) and, mirrored, a
 *    first-party cookie (`pm_vid`) so the server reads the same id off a form's request.
 *  - WHEN it lapses: 90 days after the browser's LAST visit (the life of the pixel's own
 *    cookies); every page load moves the day on. Past it, the id is dropped and a new one made.
 *  - WHO is told: Tag Manager (`visitor_id` on the dataLayer), Google Analytics (`visitor_id` in
 *    its config call, read off `window.__pmVid` — shared/google-tag/tag.ts; REVISION,
 *    2026-12-18: a gtag `set` reached no hit on production), the Meta Pixel (`external_id`,
 *    shared/meta-pixel/pixel.ts) and the server's copy of a conversion
 *    (`user_data.external_id`).
 *
 * Pure: no window, no environment. The script is fixed text, ES5, first in every page's head.
 */
export const VISITOR_KEY = "pm:vid";
export const VISITOR_COOKIE = "pm_vid";
export const VISITOR_TTL_DAYS = 90;
/** 64 lowercase hex characters */
export const VISITOR_ID_RE = /^[a-f0-9]{64}$/;

/** the id on a request's Cookie header — only when it is one (the cookie is the browser's to write) */
export function visitorIdOf(
  header: string | null | undefined,
): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === VISITOR_COOKIE) {
      const value = part.slice(at + 1).trim();
      return VISITOR_ID_RE.test(value) ? value : undefined;
    }
  }
  return undefined;
}

/**
 * The inline script: the stored id when it has not lapsed, else the cookie's (storage emptied or
 * refused), else a new one; then the lapse moved on, the cookie rewritten, and the id handed to
 * the page (`window.__pmVid`), the dataLayer and gtag. A browser with no random source gets no
 * id; nothing here can throw into the page.
 */
export function visitorIdScript(): string {
  const ttlMs = VISITOR_TTL_DAYS * 86_400_000;
  const re = "/^[a-f0-9]{64}$/";
  return "(function(){try{" +
    `var K="${VISITOR_KEY}",T=${ttlMs},n=Date.now(),v=null,lapsed=false;` +
    'try{var s=JSON.parse(localStorage.getItem(K)||"null");' +
    `if(s&&typeof s.id==="string"&&${re}.test(s.id)&&typeof s.exp==="number"){` +
    "if(s.exp>n)v=s.id;else lapsed=true}}catch(e){}" +
    "if(!v&&!lapsed){" +
    `var m=(document.cookie||"").match(/(?:^|;\\s*)${VISITOR_COOKIE}=([a-f0-9]{64})(?:;|$)/);` +
    "if(m)v=m[1]}" +
    "if(!v){var c=window.crypto||window.msCrypto;if(!c||!c.getRandomValues)return;" +
    'var b=c.getRandomValues(new Uint8Array(32));v="";' +
    'for(var i=0;i<b.length;i++)v+=("0"+b[i].toString(16)).slice(-2)}' +
    "try{localStorage.setItem(K,JSON.stringify({id:v,exp:n+T}))}catch(e){}" +
    `document.cookie="${VISITOR_COOKIE}="+v+";path=/;max-age=${
      ttlMs / 1000
    };samesite=lax"+(location.protocol==="https:"?";secure":"");` +
    "window.__pmVid=v;" +
    "var d=window.dataLayer=window.dataLayer||[];" +
    "d.push({visitor_id:v});" +
    "}catch(e){}})();";
}
