import "#reflect-metadata";
import { DanetApplication, Module } from "#danet/core";
import { loadConfig } from "./config.ts";
import { UsersModule } from "@users/mod-root.ts";
import { CrmLeadCapture } from "@users/domain/coordinators/crm-lead-capture/mod.ts";
import { AgentsModule } from "@agents/mod-root.ts";
import { CrmModule } from "@crm/mod-root.ts";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { FilesModule } from "@files/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { FieldModule } from "@field/mod-root.ts";
import { FieldNotices } from "@field/domain/coordinators/field-notices/mod.ts";
import { ScheduleInvoiceNudges } from "@paperwork/domain/coordinators/schedule-invoice-nudges/mod.ts";
import { DemoModeModule } from "@demo-mode/mod-root.ts";
import { TimeclockModule } from "@timeclock/mod-root.ts";
import { RoofModule } from "@roof/mod-root.ts";
import { HrModule } from "@hr/mod-root.ts";
import { DemoAccountModule } from "@demo-account/mod-root.ts";
import { HrNotices } from "@hr/domain/coordinators/hr-notices/mod.ts";
import { LeadDrafts } from "@communication/domain/coordinators/lead-drafts/mod.ts";
import { CommunicationsModule } from "@communications/mod-root.ts";

@Module({
  imports: [
    UsersModule,
    AgentsModule,
    CrmModule,
    PaperworkModule,
    CommunicationModule,
    FilesModule,
    AnalyticsModule,
    FieldModule,
    DemoModeModule, // REQ-153
    TimeclockModule, // REQ-192
    RoofModule, // REQ-856
    HrModule, // REQ-883
    DemoAccountModule, // REQ-1178..1182 — the shared sales demo account
    CommunicationsModule, // REQ-899..901 — the business line: texting, softphone, AI receptionist
  ],
})
class AppModule {}

/**
 * Worker-style entry: build a Danet app and expose its underlying Hono
 * `fetch` so the composed root (`/v2/mod.ts`) can route requests through
 * the backend without spinning up an HTTP listener.
 */
const app = new DanetApplication();
await app.init(AppModule);

// REQ-072 — the CRM lead-capture outbox: whatever a dead isolate left pending is swept at boot,
// a timer sweeps every minute while the isolate lives (REQ-074 — never Deno.cron: a revision that
// calls it never routes on Deno Deploy), and every login sweeps too.
// REQ-073 — neither can end the process: drain() never rejects, registerSweep() never throws.
{
  const leads = app.get(CrmLeadCapture);
  const minute = leads.registerSweep();
  console.log(
    `[crm-lead-capture] boot sweep started; minute sweep ${
      minute ? "on a timer" : "not available"
    }`,
  );
  void leads.drain();
}
// REQ-1188 — the landing form's drafts: a request started and never sent is mailed to the team ten
// minutes after its last change — the same minute sweep (never Deno.cron); every save sweeps too
{
  const drafts = app.get(LeadDrafts);
  const minute = drafts.registerSweep();
  console.log(
    `[lead-drafts] minute sweep ${minute ? "on a timer" : "not available"}`,
  );
  void drafts.sweep().catch(() => {});
}
// REQ-889 — the HR module's 24-hour signing reminders: the same minute sweep (never Deno.cron);
// every roster read sweeps the account's own too
{
  const hr = app.get(HrNotices);
  const minute = hr.registerSweep();
  console.log(
    `[hr/notices] reminder sweep ${minute ? "on a timer" : "not available"}`,
  );
}
// REQ-172 — the field's 9 am schedule texts: the same minute sweep, in each business's time zone
{
  const notices = app.get(FieldNotices);
  const minute = notices.registerSweep();
  console.log(
    `[field/notices] minute sweep ${minute ? "on a timer" : "not available"}`,
  );
}
// REQ-508 (demo cycle 3, m20) — the scheduled-invoice nudges: the same minute timer, a KV lease so
// one isolate sweeps every account per period; no page view triggers it any more
{
  const nudges = app.get(ScheduleInvoiceNudges);
  const minute = nudges.registerSweep();
  console.log(
    `[schedule-invoice-nudges] minute sweep ${
      minute ? "on a timer" : "not available"
    }`,
  );
}

const hono = (app as unknown as {
  app: {
    fetch: (
      req: Request,
      env?: unknown,
      ctx?: unknown,
    ) => Response | Promise<Response>;
    // Hono middleware signature — keep loose so we don't have to import hono types.
    // deno-lint-ignore no-explicit-any
    use: (handler: (c: any, next: () => Promise<void>) => unknown) => unknown;
  };
}).app;

function setCorsHeaders(
  headers: Headers,
  origin: string,
  reqHeaders: string,
): void {
  headers.set("access-control-allow-origin", origin);
  headers.set("access-control-allow-credentials", "true");
  headers.set(
    "access-control-allow-methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  );
  headers.set("access-control-allow-headers", reqHeaders);
  headers.set("access-control-expose-headers", "set-cookie, x-session-id");
  headers.append("vary", "Origin");
}

// Monkey-patch hono.fetch with an outer CORS layer. Hono auto-responds
// to OPTIONS based on registered routes BEFORE any user middleware runs,
// so wrapping at the request boundary is the only place we control all
// responses. This is what mod.ts (worker mode) AND bootstrapServer
// (standalone mode) both end up calling.
const innerFetch = hono.fetch.bind(hono);
hono.fetch = ((
  req: Request,
  env?: unknown,
  ctx?: unknown,
): Response | Promise<Response> => {
  const origin = req.headers.get("origin") ?? "*";
  const reqHeaders = req.headers.get("access-control-request-headers") ??
    "content-type, x-session-id, accept";
  if (req.method === "OPTIONS") {
    const headers = new Headers();
    setCorsHeaders(headers, origin, reqHeaders);
    return new Response(null, { status: 204, headers });
  }
  return Promise.resolve(innerFetch(req, env, ctx)).then((res) => {
    const headers = new Headers(res.headers);
    setCorsHeaders(headers, origin, reqHeaders);
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  });
}) as typeof hono.fetch;

export const fetch = hono.fetch.bind(hono);
export default { fetch };

/**
 * Standalone entry: when this file is run directly (`deno run … bootstrap/mod.ts`),
 * also start the Hono HTTP listener on the configured port. The composed
 * root imports this module and never sets `import.meta.main`, so the
 * worker path stays a no-op for it.
 */
if (import.meta.main) {
  const config = loadConfig();
  // Serve through the SAME monkey-patched hono.fetch so CORS applies
  // in standalone mode too. bootstrapServer would create a separate
  // app instance, bypassing our patch.
  Deno.serve(
    { port: config.port, hostname: "0.0.0.0" },
    (req) => hono.fetch(req),
  );
  console.log(`backendv2 listening on http://localhost:${config.port}`);
}
