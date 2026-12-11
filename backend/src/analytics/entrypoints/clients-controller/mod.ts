import { Context, Controller, Get, Param, Query } from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import {
  BuildCustomerCards,
  unassignedOwedCents,
  unassignedPaidRevenue,
} from "@analytics/domain/coordinators/build-customer-cards/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { CLIENT_SEGMENTS, type ClientSegment } from "@crm/dto/customer.ts";
import type {
  ClientSegmentRow,
  ClientSegmentsResponse,
  TopClient,
  TopClientsResponse,
} from "@analytics/dto/clients-stats.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { requireUser } from "@users/domain/coordinators/require-user/mod.ts";
import { BuildCustomerWorkspace, CustomerNotFound } from "@analytics/domain/coordinators/build-customer-workspace/mod.ts"; // REQ-924
import { clientsPage, type ClientsPageResponse } from "@analytics/domain/business/clients-page/mod.ts"; // REQ-135
import { firstForNav } from "#customers/nav-order.ts"; // REQ-1240

const SEGMENT_LABELS: Record<ClientSegment | "unsorted", string> = {
  property_mgmt: "Property mgmt",
  homeowner:     "Homeowner",
  small_biz:     "Small biz",
  hoa:           "HOA",
  unsorted:      "Unsorted",
};

/**
 * ClientsController — page-aligned endpoint for the /clients UI surface.
 *
 *   GET /clients?page&pageSize&q&status → ClientsPageResponse (one page of cards + counts + totals, REQ-135)
 *   GET /analytics/clients/top         → TopClients leaderboard (right rail)
 *   GET /analytics/clients/segments    → segment-mix bar chart
 *
 * Lives in CoreModule because BuildCustomerCards needs to fan across
 * CrmModule + PaperworkModule stores. Putting it here avoids the
 * crm → core dependency cycle.
 *
 * The raw `/customers` CRUD route in CrmModule is unchanged — this
 * controller is the read-side companion for analytics-shaped views.
 */
@Controller()
export class ClientsController {
  constructor(
    private flow:     BuildCustomerCards,
    private users:    UserStore,
    private sessions: SessionStore,
    private invoices: InvoiceStore,
    private workspace: BuildCustomerWorkspace, // REQ-924
  ) {}

  /** REQ-924 — one customer's page: card, money summary, documents, payments, repeat visits, work orders; 404 when not hers */
  @Get("customers/:id/workspace")
  async customerWorkspace(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    try {
      return await this.workspace.run(user.id, id);
    } catch (err) {
      if (err instanceof CustomerNotFound) return ctx.json({ error: "customer_not_found" }, 404);
      throw err;
    }
  }

  /** REQ-1240 — the customer `/customers` opens: the first of the left bar's order, in one read */
  @Get("clients/first")
  async firstCustomer(@Context() ctx: ExecutionContext): Promise<{ id: string | null }> {
    const user = await requireUser(ctx, this.sessions, this.users);
    const cards = await this.flow.run(user.id, new Date());
    return { id: firstForNav(cards)?.id ?? null };
  }

  /** REQ-135 — one page of the roster: `?page=&pageSize=&q=&status=`, with the chip counts and the roster's totals */
  @Get("clients")
  async listCards(
    @Context() ctx: ExecutionContext,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
    @Query("q") q?: string,
    @Query("status") status?: string,
  ): Promise<ClientsPageResponse> {
    const user = await requireUser(ctx, this.sessions, this.users);
    // REQ-367: the cards are data — the client words them in the live language
    const [cards, invoices] = await Promise.all([
      this.flow.run(user.id, new Date()),
      this.invoices.listByUser(user.id),
    ]);
    // REQ-696 (cycle 5, M5): what is owed on invoices no card carries counts too
    const unassigned = unassignedOwedCents(invoices, new Set(cards.map((c) => c.id)));
    return clientsPage(cards, { page: Number(page), pageSize: Number(pageSize), q, status }, unassigned);
  }

  @Get("analytics/clients/top")
  async top(
    @Context() ctx: ExecutionContext,
    @Query("limit") limit?: string,
  ): Promise<TopClientsResponse> {
    const user  = await requireUser(ctx, this.sessions, this.users);
    const [cards, invoices] = await Promise.all([
      this.flow.run(user.id),
      this.invoices.listByUser(user.id),
    ]);
    const lim   = Math.max(1, Math.min(50, Number(limit ?? "5") || 5));

    const ranked = cards
      .filter((c) => c.revenue12moCents > 0)
      .sort((a, b) => b.revenue12moCents - a.revenue12moCents)
      .slice(0, lim);

    const leader = ranked[0]?.revenue12moCents ?? 0;
    const results: TopClient[] = ranked.map((c, idx) => ({
      customerId:       c.id,
      name:             c.name,
      revenue12moCents: c.revenue12moCents,
      rank:             idx + 1,
      barPct:           leader > 0 ? Math.round((c.revenue12moCents / leader) * 100) : 0,
    }));

    // REQ-551 (demo B2): paid invoices with no customer are not ranked —
    // say so, so the board never reads "no paid invoices" over them.
    const unassigned = unassignedPaidRevenue(invoices, new Set(cards.map((c) => c.id)));
    return unassigned.invoiceCount > 0 ? { results, unassigned } : { results };
  }

  @Get("analytics/clients/segments")
  async segments(@Context() ctx: ExecutionContext): Promise<ClientSegmentsResponse> {
    const user  = await requireUser(ctx, this.sessions, this.users);
    const cards = await this.flow.run(user.id);
    const total = cards.length;

    const counts = new Map<ClientSegment | "unsorted", number>();
    for (const c of cards) {
      const key: ClientSegment | "unsorted" = c.segment ?? "unsorted";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const ordered: (ClientSegment | "unsorted")[] = [...CLIENT_SEGMENTS, "unsorted"];
    const segments: ClientSegmentRow[] = ordered
      .filter((k) => (counts.get(k) ?? 0) > 0 || k !== "unsorted")
      .map((k) => {
        const count = counts.get(k) ?? 0;
        return {
          key:   k,
          label: SEGMENT_LABELS[k],
          count,
          pct:   total > 0 ? Math.round((count / total) * 100) : 0,
        };
      });

    return { segments };
  }
}
