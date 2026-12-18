/**
 * REQ-1274 — Raphael, 2026-12-11: "the biggest thing is register complete that happens when the
 * user lands on the dashboard." What the dashboard's gate asks on a landing: is THIS the
 * account's registration (Meta's CompleteRegistration)?
 *
 * The backend decides and keeps the answer: POST /me/registration (in process, like the gate's
 * profile read) stamps the account the one time it says yes, so it is yes once per account, on
 * any browser, ever. It also rules on WHO the session is — REQ-229's rule, kept: never a staff
 * login, never a staff member acting as the person (the demo stage's frame), never an invited
 * editor in someone else's account. This only spares the backend the question for an account /me
 * already shows is not due, and hands it what the browser said of itself (its address, its user
 * agent, the pixel's own cookies) for the server's copy of the event. A backend that does not
 * answer is null: a conversion that cannot be shown to be the account's own is not sent.
 *
 * Two pages ask. The dashboard, behind its gate (routes/dashboard/_middleware.ts). And the
 * assistant: the wizard hands a person who finished or skipped setup to /assistant, not to the
 * dashboard (REQ-797), so the first page of the app a new account lands on is usually that one.
 * The assistant is reachable mid-setup too, so it asks only once nothing keeps the dashboard shut
 * (`pastSetup`) — the same moment, whichever of the two pages the person reaches first.
 */
import { getSessionId } from "./auth.ts";
import { ssrBackendPostAuthed } from "./backend-fetch.ts";
import { isInternalCookie } from "../../shared/meta-pixel/internal-traffic.ts"; // REQ-1286
import { visitorIdOf } from "../../shared/meta-pixel/visitor-id.ts"; // REQ-1287
import { matchKeysOf } from "../../shared/meta-pixel/matching.ts"; // REQ-1290
import { isPlaceholderName } from "../../shared/quote-flow/outbound-identity.ts";
import {
  type PixelEvent,
  registrationDue,
  registrationEvent,
} from "../../shared/meta-pixel/pixel.ts";

/** the cookie's value off a Cookie header, as the browser sent it */
function cookieOf(header: string | null, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) {
      return part.slice(at + 1).trim() || undefined;
    }
  }
  return undefined;
}

export async function claimRegistration(
  req: Request,
  user: {
    id: string;
    superAdmin?: boolean;
    /** present while the session acts in someone else's account */
    actor?: unknown;
    /** the backend's ISO time (the front-end's own type still calls it a number) */
    createdAt?: unknown;
    registrationReportedAt?: string | null;
    /** REQ-1290 — who the account is: hashed for the pixel, as the server's copy hashes them */
    phoneNumber?: string | null;
    email?: string | null;
    name?: string | null;
  },
  clientIp = "",
  /** asked only for an account that may be due: is setup behind it? (the dashboard's gate already said so) */
  pastSetup: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<PixelEvent | null> {
  // a page load only: a form posted to the page is not a landing
  if (req.method !== "GET") return null;
  // …and a page the person is looking at: a script's fetch of the address, or a frame showing it,
  // would stamp the account for an event no page ever fires. Browsers say what a request is for
  // (`Sec-Fetch-Dest`); one that does not say is taken as the navigation it most likely is.
  const dest = req.headers.get("sec-fetch-dest");
  if (dest && dest !== "document") return null;
  const sessionId = getSessionId(req);
  if (!sessionId) return null;
  // REQ-1286 — a browser the team uses (a test account, an account made on a call): not counted
  // here; the account's own person still counts on their first landing in their own browser
  if (isInternalCookie(req.headers.get("cookie"))) return null;
  const made = typeof user.createdAt === "number"
    ? new Date(user.createdAt).toISOString()
    : typeof user.createdAt === "string"
    ? user.createdAt
    : undefined;
  // an impersonation is the session's, which /me does not show: the backend rules on it
  const maybe = registrationDue(
    { ...user, createdAt: made },
    { impersonating: false, acting: Boolean(user.actor) },
  );
  if (!maybe) return null;
  try {
    if (!(await pastSetup())) return null;
    const cookie = req.headers.get("cookie");
    const res = await ssrBackendPostAuthed<{ eventId: string | null }>(
      "/me/registration",
      {
        sourceUrl: req.url,
        userAgent: req.headers.get("user-agent") ?? undefined,
        clientIp: clientIp || undefined,
        fbp: cookieOf(cookie, "_fbp"),
        fbc: cookieOf(cookie, "_fbc"),
        externalId: visitorIdOf(cookie), // REQ-1287 — the browser's persistent id
      },
      sessionId,
    );
    const claimed = res.ok ? res.data?.eventId : null;
    // the event is built here, for the account the gate read: the backend's id must be that one
    const event = registrationEvent(user.id);
    if (claimed !== event.eventId) return null;
    // REQ-1290 — the browser's event names the account's person the way the server's copy does
    // (backend AccountConversions): phone, e-mail, name — hashed; a seeded placeholder is no name
    const who = await matchKeysOf({
      phone: user.phoneNumber,
      email: user.email,
      name: isPlaceholderName(user.name) ? undefined : user.name,
    }).catch(() => ({}));
    return Object.keys(who).length ? { ...event, who } : event;
  } catch {
    return null;
  }
}
