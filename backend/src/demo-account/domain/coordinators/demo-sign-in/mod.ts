/**
 * DemoSignIn — REQ-1181: the demo address and its fixed code open the demo account.
 *
 * Hans, 2026-11-28: "the Marvel demo account … probably the hello@documonster.com with password
 * 1984". The address and the code are core's rule (demo-sign-in); this is the door:
 *
 *   - the address is not the demo's, or the code is not the demo's → invalid_code (one answer for
 *     both, so the door does not say which addresses are demos);
 *   - nobody signs in with the address yet → the demo account is made and filled (SeedDemoAccount),
 *     which is how a release brings the demo to a deploy: the first sign-in makes it;
 *   - the demo account is there → a session on it, nothing re-seeded;
 *   - a REAL account signs in with the address → account_in_use: the demo code is never a way
 *     into a real account ("Do not overwrite a real account or its data").
 *
 * No attempt limit, on purpose: a lock would let anyone who knows the address keep the team out of
 * its own demo, and four digits are no secret anyway — what protects everything else is that the
 * account behind this door holds only fiction and can reach nobody (REQ-1180).
 */
import { Injectable } from "#danet/core";
import {
  demoCodeMatches,
  isDemoSignInEmail,
} from "@core/business/demo-sign-in/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { normalizeEmail } from "#quote-flow/normalize-email.ts";
import { SeedDemoAccount } from "@demo-account/domain/coordinators/seed-demo-account/mod.ts";

export class DemoSignInRefused extends Error {
  readonly status = 401;
  readonly code = "invalid_code";
  constructor() {
    super("invalid_code");
    this.name = "DemoSignInRefused";
  }
}

export interface DemoSignInResult {
  sessionId: string;
  userId: string;
  /** the account was made by this sign-in */
  created: boolean;
}

@Injectable()
export class DemoSignIn {
  constructor(private seed: SeedDemoAccount, private sessions: SessionStore) {}

  /**
   * @throws DemoSignInRefused — not the demo address, or not its code
   * @throws DemoAccountInUse — a real account signs in with the demo address
   */
  async run(input: { email: string; code: string }): Promise<DemoSignInResult> {
    const email = normalizeEmail(input.email ?? "");
    if (
      !email || !isDemoSignInEmail(email) || !demoCodeMatches(input.code ?? "")
    ) throw new DemoSignInRefused();
    const { userId, created } = await this.seed.provision(email);
    const session = await this.sessions.create(userId);
    return { sessionId: session.id, userId, created };
  }
}
