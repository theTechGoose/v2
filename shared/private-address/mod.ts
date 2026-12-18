/**
 * REQ-1291 — found 2026-12-18 while proving REQ-1290 on production (Raphael, on what the trackers
 * are told about a person: "why would we do this and not send the real phone number when we get
 * it?" … "okay do that." — hashes only, never the text). The code page's address is
 * `/verify?phone=+1…`, and a tracker sends the page's address with every hit: Meta's pixel (`dl`),
 * Meta's gateway (`website_context`) and Google Analytics (`dl`) all carried the person's phone
 * number as text on every sign-in. The same for the team's e-mail on `/verify-internal?email=…`.
 *
 * So, on those two pages:
 *
 *  - the FIRST script of the page's head (`privateAddressScript`, in the app shell before the
 *    page's context, the browser's id and every tag) takes the value out of the address with
 *    `history.replaceState` — the rest of the query and the hash stay as they were — so no tag
 *    ever reads it;
 *  - the same script keeps the value in a first-party cookie scoped to that one page, for half
 *    an hour, and the page's server reads it back (`heldAddressValue`) when a load comes without
 *    the value: a reload, the language toggle and Back still show the page.
 *
 * The address the forms navigate to is unchanged (the server still reads the value off it); what
 * changes is what the page's own address is once it runs. Pure: no window, no environment.
 */
export interface PrivateAddress {
  /** the page */
  path: string;
  /** the query parameter that holds a person's detail there */
  param: string;
  /** the cookie the value is kept in, scoped to that page */
  cookie: string;
}

export const PRIVATE_ADDRESS: readonly PrivateAddress[] = [
  { path: "/verify", param: "phone", cookie: "pm_vp" },
  { path: "/verify-internal", param: "email", cookie: "pm_ve" },
];

/** how long the kept value lasts: the time a code is good for, and then some */
export const PRIVATE_ADDRESS_TTL_S = 1800;

/** the longest value worth keeping (an e-mail address is at most 254 characters) */
const MAX_VALUE = 320;

/**
 * The inline script. On one of the pages, with the parameter in the address: the parameter is
 * removed from the address (everything else kept, in order) and its value — still encoded, and
 * only if a cookie can carry it — is kept for the page's server. Anywhere else, nothing.
 */
export function privateAddressScript(): string {
  const map = JSON.stringify(
    Object.fromEntries(
      PRIVATE_ADDRESS.map((p) => [p.path, [p.param, p.cookie]]),
    ),
  );
  return "(function(){try{" +
    `var M=${map},p=location.pathname.replace(/\\/+$/,"")||"/",m=M[p];if(!m)return;` +
    'var q=location.search.replace(/^\\?/,"").split("&"),k=[],v=null,i,n;' +
    'for(i=0;i<q.length;i++){if(!q[i])continue;n=q[i].split("=");' +
    'if(decodeURIComponent(n[0])===m[0]){if(v===null)v=n.slice(1).join("=")}else k.push(q[i])}' +
    "if(v===null)return;" +
    `if(/^[A-Za-z0-9%._~+-]{1,${MAX_VALUE}}$/.test(v))` +
    `document.cookie=m[1]+"="+v+";path="+p+";max-age=${PRIVATE_ADDRESS_TTL_S};samesite=lax"+` +
    '(location.protocol==="https:"?";secure":"");' +
    'history.replaceState(history.state,"",location.pathname+(k.length?"?"+k.join("&"):"")+location.hash)' +
    "}catch(e){}})();";
}

/**
 * The value the script kept for this page, read off the request's Cookie header and decoded the
 * way the address's own query would have been. Undefined for another page, no cookie, an empty,
 * over-long or undecodable value.
 */
export function heldAddressValue(
  cookieHeader: string | null | undefined,
  path: string,
): string | undefined {
  const page = PRIVATE_ADDRESS.find((p) => p.path === path);
  if (!page) return undefined;
  for (const part of (cookieHeader ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at < 0 || part.slice(0, at).trim() !== page.cookie) continue;
    const raw = part.slice(at + 1).trim();
    if (!raw || raw.length > MAX_VALUE) return undefined;
    try {
      return decodeURIComponent(raw.replace(/\+/g, " ")) || undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
