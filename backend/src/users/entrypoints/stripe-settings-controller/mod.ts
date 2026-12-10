/**
 * REQ-212 — /me/stripe: the business's own Stripe connection.
 *   GET    → the status (never the secret)
 *   PUT    { publishableKey, secretKey } → checked, sealed, stored; 422 with the reason otherwise
 *          (REQ-803: 409 square_connected while the business's Square is connected)
 *   DELETE → forgotten
 *   GET/PUT /me/stripe/fee — REQ-1228: the card fee added to CREDIT-card payments
 *          `{ enabled, percent? }` → `{ enabled, percentTenths, percent }`; 422 with the reason
 *          (`too_high` above 3%, `too_low` under 0.1%, `not_tenth`, `invalid`)
 */
import { Body, Context, Controller, Delete, Get, Put } from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import { IsString } from "#class-validator";
import { plainToInstance } from "#class-transformer";
import { requireUser } from "@users/domain/coordinators/require-user/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import {
  ConnectStripe,
  StripeConnectError,
} from "@users/domain/coordinators/connect-stripe/mod.ts";
import {
  type CardFeeSetting,
  parseCardFeeSetting,
} from "#payments/card-fee.ts"; // REQ-1228

/** REQ-1228 — what the settings card reads back */
function feeView(s: CardFeeSetting) {
  return {
    enabled: s.enabled,
    percentTenths: s.percentTenths,
    percent: s.percentTenths / 10,
  };
}

const FEE_MESSAGES: Record<string, string> = {
  too_high:
    "The card fee can be at most 3% — the most the card networks allow in the US.",
  too_low: "The card fee must be at least 0.1%.",
  not_tenth: "Use a percent in tenths, like 2.5 or 3.",
  invalid: "Send { enabled: true|false, percent?: number }.",
};

class ConnectStripeDto {
  @IsString()
  publishableKey!: string;
  @IsString()
  secretKey!: string;
}

@Controller("me/stripe")
export class StripeSettingsController {
  constructor(
    private sessions: SessionStore,
    private users: UserStore,
    private stripe: ConnectStripe,
  ) {}

  @Get()
  async status(@Context() ctx: ExecutionContext) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return ctx.json(await this.stripe.status(user.id));
  }

  @Put()
  async connect(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const dto = plainToInstance(ConnectStripeDto, body ?? {});
    const pk = typeof dto.publishableKey === "string" ? dto.publishableKey : "";
    const sk = typeof dto.secretKey === "string" ? dto.secretKey : "";
    try {
      return ctx.json(await this.stripe.connect(user.id, pk, sk));
    } catch (e) {
      if (e instanceof StripeConnectError) {
        return ctx.json(
          { error: e.code, message: e.message },
          e.status === 503 ? 503 : e.status === 409 ? 409 : 422, // REQ-803: 409 square_connected
        );
      }
      throw e;
    }
  }

  /** REQ-1228 — the card fee (declared before nothing that could shadow it: no :param routes) */
  @Get("fee")
  async fee(@Context() ctx: ExecutionContext) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return ctx.json(feeView(await this.stripe.cardFee(user.id)));
  }

  @Put("fee")
  async setFee(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const parsed = parseCardFeeSetting(body);
    if (!parsed.ok) {
      return ctx.json(
        { error: parsed.reason, message: FEE_MESSAGES[parsed.reason] },
        422,
      );
    }
    // no percent in the body: the switch alone moves, the stored percent (3% until chosen) stays
    const b = (body ?? {}) as { percent?: unknown };
    const setting = b.percent === undefined || b.percent === null ||
        b.percent === ""
      ? {
        ...parsed.setting,
        percentTenths: (await this.stripe.cardFee(user.id)).percentTenths,
      }
      : parsed.setting;
    return ctx.json(feeView(await this.stripe.setCardFee(user.id, setting)));
  }

  @Delete()
  async disconnect(@Context() ctx: ExecutionContext) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return ctx.json(await this.stripe.disconnect(user.id));
  }
}
