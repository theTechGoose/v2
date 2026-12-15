/**
 * REQ-803 — a business's Square connection: its access token SEALED (core/business/secret-box;
 * never in the clear in KV), the location its checkouts run on, and what Square said about the
 * seller. One record per user. All data is user-owned.
 *
 * REQ-1282 — and the card fee the business adds to CREDIT-card payments taken on its Square:
 * its own record (`["square_card_fee", userId]`), so disconnecting and reconnecting Square
 * keeps the business's choice. Separate from Stripe's (`stripe_card_fee`).
 */
import { Injectable } from "#danet/core";
import { getKv } from "@core/data/kv/mod.ts";
import type { SquareEnvironment } from "#payments/square.ts";
import { CARD_FEE_DEFAULT, type CardFeeSetting } from "#payments/card-fee.ts"; // REQ-1282

const PREFIX = "square_settings";
const FEE_PREFIX = "square_card_fee";

export interface StoredSquareCardFee extends CardFeeSetting {
  userId: string;
  updatedAt: string;
}

export interface SquareSettings {
  userId: string;
  /** the access token, sealed (secret-box `v1.…`) */
  tokenSealed: string;
  /** `EAAA••••WXYZ` */
  tokenMasked: string;
  environment: SquareEnvironment;
  fake: boolean;
  locationId: string;
  locationName: string;
  /** the seller's business name on Square (the location's `business_name`) */
  sellerName: string;
  merchantId?: string;
  /** REQ-1282 — the application the token belongs to (public; opens Square's card form) */
  applicationId?: string;
  connectedAt: string;
  updatedAt: string;
}

@Injectable()
export class SquareSettingsStore {
  async get(userId: string): Promise<SquareSettings | null> {
    const kv = await getKv();
    const r = await kv.get<SquareSettings>([PREFIX, userId]);
    return r.value ?? null;
  }

  async put(settings: SquareSettings): Promise<SquareSettings> {
    const kv = await getKv();
    await kv.set([PREFIX, settings.userId], settings);
    return settings;
  }

  async delete(userId: string): Promise<void> {
    const kv = await getKv();
    await kv.delete([PREFIX, userId]);
  }

  /** REQ-1282 — off by default; 3% until the business chooses another percent */
  async getCardFee(userId: string): Promise<CardFeeSetting> {
    const kv = await getKv();
    const r = await kv.get<StoredSquareCardFee>([FEE_PREFIX, userId]);
    return r.value
      ? { enabled: r.value.enabled, percentTenths: r.value.percentTenths }
      : { ...CARD_FEE_DEFAULT };
  }

  async putCardFee(
    userId: string,
    setting: CardFeeSetting,
  ): Promise<CardFeeSetting> {
    const kv = await getKv();
    const rec: StoredSquareCardFee = {
      userId,
      enabled: setting.enabled,
      percentTenths: setting.percentTenths,
      updatedAt: new Date().toISOString(),
    };
    await kv.set([FEE_PREFIX, userId], rec);
    return { enabled: rec.enabled, percentTenths: rec.percentTenths };
  }
}
