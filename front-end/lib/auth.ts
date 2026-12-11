/**
 * Auth helpers for Fresh routes / middlewares.
 *
 * Reads the `pm_session` cookie issued by the backend's /auth/verify-otp,
 * verifies session validity by hitting GET /me, and exposes the resolved User.
 *
 * No business logic — just plumbing between Fresh's request and the backend.
 */

import { api, ApiError, readSessionCookie } from "./api.ts";

export interface User {
  id: string;
  phoneNumber: string;
  name?: string;
  email?: string;
  language?: "en" | "es";
  /** Platform super-admin flag (projected from the backend User). Gates the
   *  /admin surface + the sidebar Admin tab. Server-enforced — the client
   *  only uses it to show/hide UI, never as the authority. */
  superAdmin?: boolean;
  /** REQ-624 — present while the session acts for someone else's account: the person signed in.
   *  Every greeting reads it over `name` (shared/person-name). */
  actor?: {
    id: string;
    name: string;
    needsName: boolean;
    phoneNumber: string;
    email?: string;
    /** REQ-631 — HER UI language (her own record's); every SSR route renders in it */
    language?: "en" | "es";
    /** REQ-929 — HER sign-out-after-inactivity minutes */
    idleLogoutMinutes?: number;
    /** REQ-1225 — HER top-bar search mode */
    searchMode?: "full" | "simple";
    /** REQ-1239 — HER text size */
    textSize?: "normal" | "large" | "larger";
  };
  /** REQ-929 — sign out after this many idle minutes (0/unset = Never) */
  idleLogoutMinutes?: number;
  /** REQ-1225 — the top-bar search: "simple" or "full" (unset = full) */
  searchMode?: "full" | "simple";
  /** REQ-1239 — the text size: "normal", "large" or "larger" (unset = normal) */
  textSize?: "normal" | "large" | "larger";
  /** REQ-1226 — the owner's rule for everyone on the account: sign out after this many idle
   *  minutes (0/unset = each person decides) */
  accountIdleLogoutMinutes?: number;
  createdAt: number;
  updatedAt: number;
}

// Defaults to OFF so a forgotten env var on prod can't accidentally render
// auth-gated pages with a stub user. Local dev opts in via
// DEV_BYPASS_AUTH=1 in .env.
const DEV_BYPASS =
  (typeof Deno !== "undefined"
    ? (Deno.env.get("DEV_BYPASS_AUTH") ?? "0")
    : "0") === "1";

/**
 * Resolve the current user from the request's pm_session cookie.
 * Returns undefined if the cookie is missing OR the backend says it's invalid (401/403).
 *
 * If the backend is unreachable AND DEV_BYPASS_AUTH=1 (opt-in for local dev),
 * returns a placeholder user so SSR can render the shell — the seed data in
 * /lib/dash-seed.ts and /lib/assistant-seed.ts fills the panels until the
 * backend is up. Production must NOT set this var.
 *
 * On Deno Deploy the frontend + backend are the same process (mod.ts routes
 * `/me` to the backend handler), so we self-fetch the same origin instead
 * of the dev `BACKEND_URL=http://localhost:3000` default. Falling back to a
 * non-existent localhost would 500 every SSR'd page.
 */
const DEV_USER: User = {
  id: "dev",
  phoneNumber: "+15125550000",
  name: "Diego",
  language: "en",
  createdAt: 0,
  updatedAt: 0,
};

type BackendFetch = (req: Request) => Response | Promise<Response>;

/** In-process backend handler set by /v2/mod.ts on Deno Deploy boot. When
 *  present, SSR dispatches /me directly to the backend without HTTP — the
 *  public URL self-fetch returns 508 (Loop Detected) on Deno Deploy. */
function getInProcessBackend(): BackendFetch | undefined {
  return (globalThis as { __backendFetch?: BackendFetch }).__backendFetch;
}

async function fetchMeInProcess(
  handler: BackendFetch,
  sessionId: string,
  onIdle?: () => void,
): Promise<User | undefined> {
  const probe = new Request("http://internal/me", {
    method: "GET",
    headers: { "x-session-id": sessionId, "accept": "application/json" },
  });
  const res = await handler(probe);
  if (res.ok) return await res.json() as User;
  // The backend currently serializes UnauthorizedError as 500 (it's a plain
  // Error with no status), so we can't rely on 401/403 alone — detect the
  // error by name in the body and treat it as "no session" instead of
  // throwing (which would log-spam and look like a transport failure).
  let bodyName = "";
  try {
    bodyName = ((await res.clone().json()) as { name?: string })?.name ?? "";
  } catch { /* non-JSON body */ }
  if (bodyName === "IdleTimeoutError") onIdle?.(); // REQ-1226
  if (
    res.status === 401 || res.status === 403 ||
    bodyName === "UnauthorizedError" || bodyName === "IdleTimeoutError"
  ) {
    return undefined;
  }
  throw new Error(`/me failed: ${res.status} ${bodyName}`);
}

/** REQ-1226 — requests whose session the server just signed out for inactivity (it answered
 *  401 `IdleTimeoutError`); the landing route sends those to the login page's notice */
const idledOut = new WeakSet<Request>();
export function signedOutForIdle(req: Request): boolean {
  return idledOut.has(req);
}
const isIdleBody = (body: unknown) =>
  (body as { name?: unknown } | null)?.name === "IdleTimeoutError";

export async function loadUser(req: Request): Promise<User | undefined> {
  const sessionId = readSessionCookie(req.headers.get("cookie"));

  // Same-process dispatch on Deno Deploy. Falls back to api.get (over the
  // dev proxy / BACKEND_URL) when running outside the composed mod.ts.
  const inProcess = getInProcessBackend();

  if (!sessionId) {
    if (DEV_BYPASS) return DEV_USER;
    return undefined;
  }

  try {
    if (inProcess) {
      return await fetchMeInProcess(
        inProcess,
        sessionId,
        () => idledOut.add(req),
      );
    }
    return await api.get<User>("/me", { sessionId });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      if (isIdleBody(err.body)) idledOut.add(req); // REQ-1226
      return undefined;
    }
    if (DEV_BYPASS) return DEV_USER;
    // Backend unreachable / network error — treat as "no session" so the
    // middleware can redirect to /verify instead of bubbling a 500. Real
    // auth errors above (401/403) already returned undefined; this catch
    // is for transport-level failures (DNS, connect refused, timeouts).
    console.error("[loadUser] backend lookup failed:", (err as Error).message);
    return undefined;
  }
}

export function getSessionId(req: Request): string | undefined {
  return readSessionCookie(req.headers.get("cookie"));
}

// NOTE: profile-completeness gating was removed. The app no longer blocks
// navigation on missing name/businessName — the assistant already lets users
// draft quotes without onboarding, so gating the rest only produced limbo.
// Setup is now a non-blocking nudge (dashboard SetupChecklist) and fields are
// re-asked at the point of use (e.g. the contract wizard's state step).
