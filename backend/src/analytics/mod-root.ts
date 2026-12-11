import { Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { CrmModule } from "@crm/mod-root.ts";
import { PaperworkModule } from "@paperwork/mod-root.ts";

import { AgentConversationStore } from "@agents/domain/data/agent-conversation-store/mod.ts";
import { ComputeDashboardStats } from "@analytics/domain/coordinators/compute-dashboard-stats/mod.ts";
import { ListActiveJobs } from "@analytics/domain/coordinators/list-active-jobs/mod.ts";
import { GlobalSearch } from "@analytics/domain/coordinators/global-search/mod.ts";
import { BuildCustomerCards } from "@analytics/domain/coordinators/build-customer-cards/mod.ts";
import { BuildCustomerWorkspace } from "@analytics/domain/coordinators/build-customer-workspace/mod.ts"; // REQ-924
import { FieldViews } from "@field/domain/coordinators/field-views/mod.ts";
import { ChecklistStore, CrewStore, FieldTaskStore, FieldWorkerStore, RegionStore, SubscriptionStore, TaskTypeStore } from "@field/domain/data/field-stores/mod.ts";
import { BuildQuoteCards } from "@analytics/domain/coordinators/build-quote-cards/mod.ts";
import { ComputeQuoteWinRate } from "@analytics/domain/coordinators/compute-quote-win-rate/mod.ts";
import { ComputeQuoteInsight } from "@analytics/domain/coordinators/compute-quote-insight/mod.ts";
import { DashboardController } from "@analytics/entrypoints/dashboard-controller/mod.ts";
import { JobsController } from "@analytics/entrypoints/jobs-controller/mod.ts";
import { SearchController } from "@analytics/entrypoints/search-controller/mod.ts";
import { ClientsController } from "@analytics/entrypoints/clients-controller/mod.ts";
import { QuotesController } from "@analytics/entrypoints/quotes-controller/mod.ts";
import { ReportsController } from "@analytics/entrypoints/reports-controller/mod.ts"; // REQ-1216
import { ComputeSalesByMonth } from "@analytics/domain/coordinators/compute-sales-by-month/mod.ts"; // REQ-1216

/**
 * AnalyticsModule — read-only fan-in views over CRM + Paperwork + Users.
 *
 * Owns all `/analytics/*` routes plus the page-aligned `/clients`, `/quotes`,
 * `/jobs`, and `/search` reads that need to compose data across modules.
 *
 * Imports CrmModule + PaperworkModule so the coordinators can reach the
 * data stores they synthesize. UsersModule is in for auth.
 */
@Module({
  imports: [UsersModule, CrmModule, PaperworkModule],
  controllers: [
    DashboardController,
    JobsController,
    SearchController,
    ClientsController,
    QuotesController,
    ReportsController,
  ],
  injectables: [
    // REQ-698 (demo-loop cycle 5, m14): the dashboard's "ready to send" count
    // reads each draft's thread (terms wizard) — the same stateless KV store
    // AgentsModule registers.
    AgentConversationStore,
    ComputeDashboardStats,
    ListActiveJobs,
    GlobalSearch,
    BuildCustomerCards,
    // REQ-924: the customer workspace reads the repeat visits (the field stores are stateless KV wrappers)
    BuildCustomerWorkspace,
    FieldViews,
    SubscriptionStore,
    FieldTaskStore,
    TaskTypeStore,
    FieldWorkerStore,
    RegionStore,
    ChecklistStore,
    CrewStore,
    BuildQuoteCards,
    ComputeQuoteWinRate,
    ComputeQuoteInsight,
    // REQ-1216: /reports' sales by month
    ComputeSalesByMonth,
  ],
})
export class AnalyticsModule {}
