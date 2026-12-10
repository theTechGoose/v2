/**
 * REQ-212 — a business's Stripe connection: its publishable key, its secret key SEALED
 * (core/business/secret-box; never in the clear in KV), and what Stripe said about the account.
 * One record per user. All data is user-owned.
 */
import { Injectable } from "#danet/core";
import { getKv } from "@core/data/kv/mod.ts";
import { CARD_FEE_DEFAULT, type CardFeeSetting } from "#payments/card-fee.ts"; // REQ-1228

const PREFIX = "stripe_settings";
/** REQ-1228 — the card fee, its own record so a Stripe disconnect/reconnect keeps the choice */
const FEE_PREFIX = "stripe_card_fee";

export interface StoredCardFee extends CardFeeSetting {
  userId: string;
  updatedAt: string;
}

export interface StripeSettings {
  userId: string;
  publishableKey: string;
  /** the secret key, sealed (secret-box `v1.…`) */
  secretSealed: string;
  secretLast4: string;
  mode: "test" | "live";
  fake: boolean;
  accountId: string;
  accountName: string;
  connectedAt: string;
  updatedAt: string;
}

@Injectable()
export class StripeSettingsStore {
  async get(userId: string): Promise<StripeSettings | null> {
    const kv = await getKv();
    const r = await kv.get<StripeSettings>([PREFIX, userId]);
    return r.value ?? null;
  }

  async put(settings: StripeSettings): Promise<StripeSettings> {
    const kv = await getKv();
    await kv.set([PREFIX, settings.userId], settings);
    return settings;
  }

  async delete(userId: string): Promise<void> {
    const kv = await getKv();
    await kv.delete([PREFIX, userId]);
  }

  /** REQ-1228 — the account's card fee (off at 3% when never set) */
  async getCardFee(userId: string): Promise<CardFeeSetting> {
    const kv = await getKv();
    const r = await kv.get<StoredCardFee>([FEE_PREFIX, userId]);
    return r.value
      ? { enabled: r.value.enabled, percentTenths: r.value.percentTenths }
      : { ...CARD_FEE_DEFAULT };
  }

  async putCardFee(
    userId: string,
    setting: CardFeeSetting,
  ): Promise<CardFeeSetting> {
    const kv = await getKv();
    const rec: StoredCardFee = {
      userId,
      enabled: setting.enabled,
      percentTenths: setting.percentTenths,
      updatedAt: new Date().toISOString(),
    };
    await kv.set([FEE_PREFIX, userId], rec);
    return { enabled: rec.enabled, percentTenths: rec.percentTenths };
  }
}
