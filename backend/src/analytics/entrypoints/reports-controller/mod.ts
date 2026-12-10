import { Context, Controller, Get, Query } from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import { ComputeSalesByMonth } from "@analytics/domain/coordinators/compute-sales-by-month/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { requireUser } from "@users/domain/coordinators/require-user/mod.ts";

/** REQ-1216 — the numbers on /reports. */
@Controller("analytics")
export class ReportsController {
  constructor(
    private flow: ComputeSalesByMonth,
    private users: UserStore,
    private sessions: SessionStore,
  ) {}

  /** GET /analytics/sales-by-month?year=YYYY — sold (invoices issued) and
   *  collected (payments received) per month of the year, the year's totals
   *  and the years with data. No `year` → the year of the latest sales month. */
  @Get("sales-by-month")
  async salesByMonth(
    @Context() ctx: ExecutionContext,
    @Query("year") yearQ?: string,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    let year: number | undefined;
    if (yearQ !== undefined && yearQ !== "") {
      if (!/^\d{4}$/.test(yearQ)) {
        return ctx.json({ ok: false, reason: "invalid", field: "year" }, 400);
      }
      year = Number(yearQ);
    }
    return await this.flow.run(user.id, year);
  }
}
