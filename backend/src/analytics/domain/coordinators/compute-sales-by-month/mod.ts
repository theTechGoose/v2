import { Injectable } from "#danet/core";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { BusinessAddressStore } from "@profile/domain/data/business-address-store/mod.ts";
import { businessTimezone } from "@users/domain/business/timezone/mod.ts";
import { monthlySales } from "@analytics/domain/business/monthly-sales/mod.ts";
import type { SalesByMonth } from "@analytics/dto/sales-by-month.ts";

/**
 * ComputeSalesByMonth — REQ-1216. Reads the account's invoices and payments
 * (charged-back ones too; the pure function leaves them out) and the
 * business's time zone (REQ-172/255: picked → the address's state → New
 * York), then hands them to `monthlySales`. Read-only; stores nothing.
 */
@Injectable()
export class ComputeSalesByMonth {
  constructor(
    private invoices: InvoiceStore,
    private payments: PaymentStore,
    private identities: BusinessIdentityStore,
    private addresses: BusinessAddressStore,
  ) {}

  async run(
    userId: string,
    year?: number,
    now: Date = new Date(),
  ): Promise<SalesByMonth> {
    const [invoices, payments, identity, address] = await Promise.all([
      this.invoices.listByUser(userId),
      this.payments.listByUserAll(userId),
      this.identities.get(userId).catch(() => null),
      this.addresses.get(userId).catch(() => null),
    ]);
    const timeZone = businessTimezone({
      timezone: identity?.timezone,
      state: address?.state,
    });
    return monthlySales(invoices, payments, { year, timeZone, now });
  }
}
