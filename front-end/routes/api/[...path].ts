/**
 * Generic backend proxy. Forwards `/api/<anything>` to the Danet backend at
 * BACKEND_URL with the user's session cookie attached. Used by every island
 * client (assistantClient, dashboardClient, ...) — without this, browser-side
 * fetches to `/api/agents/chat` 404 on Vite.
 */
import { define } from "../../utils.ts";

const BACKEND_URL = Deno.env.get("BACKEND_URL") ?? "http://localhost:3000";

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

/**
 * REQ-1211 — the address of the browser on this connection, for the backend (it only ever sees
 * this proxy's): the server-side copy of a conversion carries it to Meta, which matches the event
 * to the ad click with it. Always this proxy's own reading — a header of that name sent by a
 * browser is dropped, so it cannot be named from outside.
 */
export const CLIENT_IP_HEADER = "x-pm-client-ip";

/** the connection's remote address, when the server knows one */
export function remoteIp(info: unknown): string {
  const addr = (info as { remoteAddr?: { hostname?: unknown } } | undefined)
    ?.remoteAddr;
  return typeof addr?.hostname === "string" ? addr.hostname : "";
}

/** the headers the backend gets: the browser's, less the hop-by-hop ones, plus the browser's address */
export function forwardedHeaders(from: Headers, clientIp: string): Headers {
  const headers = new Headers();
  for (const [k, v] of from.entries()) {
    const key = k.toLowerCase();
    if (!HOP_BY_HOP.has(key) && key !== CLIENT_IP_HEADER) headers.set(k, v);
  }
  if (clientIp) headers.set(CLIENT_IP_HEADER, clientIp);
  return headers;
}

async function forward(
  req: Request,
  path: string,
  info?: unknown,
): Promise<Response> {
  const url = new URL(req.url);
  const target = `${BACKEND_URL}/${path}${url.search}`;

  const headers = forwardedHeaders(req.headers, remoteIp(info));

  const init: RequestInit = { method: req.method, headers };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = await req.arrayBuffer();
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, init);
  } catch {
    return new Response(
      JSON.stringify({ ok: false, error: "backend_unreachable" }),
      {
        status: 502,
        headers: { "content-type": "application/json" },
      },
    );
  }

  const respHeaders = new Headers();
  for (const [k, v] of upstream.headers.entries()) {
    const key = k.toLowerCase();
    // Deno's fetch transparently DECODES a gzip/br upstream body but leaves
    // the content-encoding header on the response — re-serving that header
    // over the decoded bytes makes strict clients (Cypress, node zlib) fail
    // with "incorrect header check", so it must never be forwarded.
    if (key === "content-encoding") continue;
    if (!HOP_BY_HOP.has(key)) respHeaders.set(k, v);
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: respHeaders,
  });
}

export const handler = define.handlers({
  GET: (ctx) => forward(ctx.req, ctx.params.path, ctx.info),
  POST: (ctx) => forward(ctx.req, ctx.params.path, ctx.info),
  PUT: (ctx) => forward(ctx.req, ctx.params.path, ctx.info),
  PATCH: (ctx) => forward(ctx.req, ctx.params.path, ctx.info),
  DELETE: (ctx) => forward(ctx.req, ctx.params.path, ctx.info),
});
