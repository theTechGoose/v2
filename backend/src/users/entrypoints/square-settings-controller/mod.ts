/**
 * REQ-803 — /me/square: the business's own Square connection.
 *   GET    → the status (never the token)
 *   PUT    { accessToken, locationId? } → checked with Square, sealed, stored; 422 with the
 *          reason otherwise; 409 stripe_connected while Stripe is connected (one at a time)
 *   DELETE → forgotten
 *   GET/PUT /me/square/fee — REQ-1282: the card fee added to CREDIT-card payments on Square
 *          `{ enabled, percent?, applicationId? }` → `{ enabled, percentTenths, percent,
 *          applicationId }`; 422 with the reason (`too_high` above 3%, `too_low` under 0.1%,
 *          `not_tenth`, `invalid`, `application_id_invalid`, and `application_id_needed` when
 *          the token will not say which application it belongs to); 409 `not_connected` when
 *          it is turned on with no Square connected
 */
import { Body, Context, Controller, Delete, Get, Put } from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import { requireUser } from "@users/domain/coordinators/require-user/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import {
  ConnectSquare,
  SquareConnectError,
} from "@users/domain/coordinators/connect-square/mod.ts";
import {
  type CardFeeSetting,
  parseCardFeeSetting,
} from "#payments/card-fee.ts"; // REQ-1282
import { squareApplicationIdOk } from "#payments/square.ts"; // REQ-1282

/** REQ-1282 — what the settings card reads back */
function feeView(s: CardFeeSetting, applicationId: string | null) {
  return {
    enabled: s.enabled,
    percentTenths: s.percentTenths,
    percent: s.percentTenths / 10,
    applicationId,
  };
}

const FEE_MESSAGES: Record<string, string> = {
  too_high:
    "The card fee can be at most 3% — the most the card networks allow in the US.",
  too_low: "The card fee must be at least 0.1%.",
  not_tenth: "Use a percent in tenths, like 2.5 or 3.",
  invalid: "Send { enabled: true|false, percent?: number }.",
  not_connected: "Connect Square first, then turn the card fee on.",
  application_id_invalid:
    "That is not a Square application ID (it starts with sq0idp- or sandbox-sq0idb-).",
  application_id_needed:
    "Square would not say which application this token belongs to. Send applicationId (Square Developer → your app → Credentials → Application ID).",
};

@Controller("me/square")
export class SquareSettingsController {
  constructor(
    private sessions: SessionStore,
    private users: UserStore,
    private square: ConnectSquare,
  ) {}

  @Get()
  async status(@Context() ctx: ExecutionContext) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return ctx.json(await this.square.status(user.id));
  }

  @Put()
  async connect(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const b = (body && typeof body === "object" ? body : {}) as Record<
      string,
      unknown
    >;
    const token = typeof b.accessToken === "string" ? b.accessToken : "";
    const location = typeof b.locationId === "string" ? b.locationId : "";
    try {
      return ctx.json(await this.square.connect(user.id, token, location));
    } catch (e) {
      if (e instanceof SquareConnectError) {
        return ctx.json(
          { error: e.code, message: e.message },
          e.status === 503 ? 503 : e.status === 409 ? 409 : 422,
        );
      }
      throw e;
    }
  }

  /** REQ-1282 — the card fee on Square */
  @Get("fee")
  async fee(@Context() ctx: ExecutionContext) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return ctx.json(
      feeView(
        await this.square.cardFee(user.id),
        await this.square.applicationId(user.id),
      ),
    );
  }

  @Put("fee")
  async setFee(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const refuse = (code: string, status: 409 | 422 = 422) =>
      ctx.json({ error: code, message: FEE_MESSAGES[code] }, status);
    const parsed = parseCardFeeSetting(body);
    if (!parsed.ok) return refuse(parsed.reason);
    const b = (body ?? {}) as { percent?: unknown; applicationId?: unknown };
    // no percent in the body: the switch alone moves, the stored percent (3% until chosen) stays
    const setting = b.percent === undefined || b.percent === null ||
        b.percent === ""
      ? {
        ...parsed.setting,
        percentTenths: (await this.square.cardFee(user.id)).percentTenths,
      }
      : parsed.setting;
    const pasted = typeof b.applicationId === "string"
      ? b.applicationId.trim()
      : "";
    if (pasted && !squareApplicationIdOk(pasted)) {
      return refuse("application_id_invalid");
    }
    const connected = await this.square.isConnected(user.id);
    if (setting.enabled && !connected) return refuse("not_connected", 409);
    if (pasted && connected) {
      await this.square.setApplicationId(user.id, pasted);
    }
    // turned on: the card form needs the application id — on file, or asked of Square now
    const applicationId = await this.square.applicationId(user.id, {
      lookup: setting.enabled,
    });
    if (setting.enabled && !applicationId) {
      return refuse("application_id_needed");
    }
    return ctx.json(
      feeView(await this.square.setCardFee(user.id, setting), applicationId),
    );
  }

  @Delete()
  async disconnect(@Context() ctx: ExecutionContext) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return ctx.json(await this.square.disconnect(user.id));
  }
}
