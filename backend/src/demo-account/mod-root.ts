import { Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { DemoAccountController } from "@demo-account/entrypoints/demo-account-controller/mod.ts";
import { SeedDemoAccount } from "@demo-account/domain/coordinators/seed-demo-account/mod.ts";
import { DemoSignIn } from "@demo-account/domain/coordinators/demo-sign-in/mod.ts";

/**
 * REQ-1178..1182 — the shared sales demo account (Hans's brief of 2026-11-28, "Xavier's School for
 * Gifted Youngsters"): its dataset, its seed and reset, its sign-in. What keeps it from reaching
 * anyone (REQ-1180) is not here — it is in the services that send, which ask core's demo mark.
 * Not to be confused with demo MODE (REQ-153, `@demo-mode/`): staff guiding a customer's screen.
 */
@Module({
  imports: [UsersModule],
  controllers: [DemoAccountController],
  injectables: [SeedDemoAccount, DemoSignIn],
})
export class DemoAccountModule {}
