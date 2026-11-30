/**
 * REQ-1179 / REQ-1181 / REQ-1182 — the demo account over HTTP.
 *
 *   POST /demo-account/sign-in { email, code }   the demo address + its fixed code → a session
 *                                                (the first one makes and fills the account)
 *   GET  /demo-account/status                    is the signed-in account a demo (the app's DEMO bar)
 *   POST /demo-account/reset                     the demo account's owner puts the original demo back
 */
import { Body, Context, Controller, Get, Post } from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import { demoMarkOf } from "@core/data/demo-account/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { requireUser } from "@users/domain/coordinators/require-user/mod.ts";
import { buildSessionCookie } from "@users/domain/business/session-cookie/mod.ts";
import {
  DemoSignIn,
  DemoSignInRefused,
} from "@demo-account/domain/coordinators/demo-sign-in/mod.ts";
import {
  DemoAccountInUse,
  NotADemoAccount,
  SeedDemoAccount,
} from "@demo-account/domain/coordinators/seed-demo-account/mod.ts";

/** a refusal as `{ ok:false, error }` under its status (a module function: Danet routes every controller method) */
function refusal(error: string, status: number): Response {
  return new Response(JSON.stringify({ ok: false, error }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

@Controller("demo-account")
export class DemoAccountController {
  constructor(
    private signIn: DemoSignIn,
    private seed: SeedDemoAccount,
    private users: UserStore,
    private sessions: SessionStore,
  ) {}

  /**
   * POST /demo-account/sign-in — REQ-1181. The same envelope as /auth/verify-email-otp:
   *   - 200 { ok:true, sessionId, userId, isNewUser:false, redirectTo:"/dashboard" } + cookie
   *   - 401 { ok:false, error:"invalid_code" }    not the demo address, or not its code
   *   - 409 { ok:false, error:"account_in_use" }  a real account signs in with the demo address
   */
  @Post("sign-in")
  async demoSignIn(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    const b = (body ?? {}) as { email?: unknown; code?: unknown };
    try {
      const out = await this.signIn.run({
        email: typeof b.email === "string" ? b.email : "",
        code: typeof b.code === "string" ? b.code : "",
      });
      ctx.header("Set-Cookie", buildSessionCookie(out.sessionId));
      // never the welcome wizard: the demo account is born with every question answered
      return {
        ok: true,
        sessionId: out.sessionId,
        userId: out.userId,
        isNewUser: false,
        redirectTo: "/dashboard",
      };
    } catch (err) {
      if (err instanceof DemoSignInRefused) {
        return refusal(err.code, err.status);
      }
      if (err instanceof DemoAccountInUse) return refusal(err.code, err.status);
      throw err;
    }
  }

  /** GET /demo-account/status — REQ-1182: `{ demo:false }`, or `{ demo:true, seededAt, seeds }` */
  @Get("status")
  async status(@Context() ctx: ExecutionContext) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const mark = await demoMarkOf(user.id);
    return mark
      ? { demo: true, seededAt: mark.seededAt, seeds: mark.seeds }
      : { demo: false };
  }

  /**
   * POST /demo-account/reset — REQ-1179: "a simple way to restore the original demo after sales
   * presentations. Reset only this demo's records, and refresh dates". The signed-in account's
   * own records, and only when it is a demo:
   *   - 200 { ok:true, …what was written }
   *   - 409 { ok:false, error:"not_a_demo_account" }
   */
  @Post("reset")
  async reset(@Context() ctx: ExecutionContext) {
    const user = await requireUser(ctx, this.sessions, this.users);
    try {
      const { ids: _ids, ...summary } = await this.seed.seed(user.id);
      return { ok: true, ...summary };
    } catch (err) {
      if (err instanceof NotADemoAccount) return refusal(err.code, err.status);
      throw err;
    }
  }
}
