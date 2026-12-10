/**
 * REQ-1226 — auto log-out that really logs out. The client's sheet
 * (12/2/2026): "Fix Log Out, Auto Log out, Alex initially wants 30 mins to 1
 * hour and automatically get logged out". Reproduced 2026-12-10: with 30
 * minutes chosen, a tab reopened after two idle hours stayed signed in (the
 * page's mount counted as activity and the server never looked), and the
 * setting was each person's own, default Never — the owner had no way to set
 * it for the account.
 */
import * as fs from "fs";
import * as path from "path";
import {
  accountIdleMinutes,
  IDLE_TOUCH_EVERY_MS,
  idleExpired,
  idleMinutesOf,
  ownIdleMinutes,
} from "../../shared/idle-logout/mod";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const MIN = 60_000;

describe("REQ-1226 whose minutes apply", () => {
  test("a person's own choice is theirs (the actor's while acting), as before", () => {
    expect(ownIdleMinutes({ idleLogoutMinutes: 30 })).toBe(30);
    expect(ownIdleMinutes({ idleLogoutMinutes: 30, actor: {} })).toBe(0);
    expect(
      ownIdleMinutes({ idleLogoutMinutes: 30, actor: { idleLogoutMinutes: 15 } }),
    ).toBe(15);
    expect(ownIdleMinutes(null)).toBe(0);
  });

  test("the account's rule is the owner's record's, whoever is signed in", () => {
    expect(accountIdleMinutes({ accountIdleLogoutMinutes: 60 })).toBe(60);
    expect(accountIdleMinutes({ accountIdleLogoutMinutes: 60, actor: {} })).toBe(60);
    expect(accountIdleMinutes({ accountIdleLogoutMinutes: 45 })).toBe(0);
    expect(accountIdleMinutes({})).toBe(0);
  });

  test("what applies is the shorter of the two; Never only when both are Never", () => {
    expect(idleMinutesOf({})).toBe(0);
    expect(idleMinutesOf({ idleLogoutMinutes: 30 })).toBe(30);
    expect(idleMinutesOf({ accountIdleLogoutMinutes: 60 })).toBe(60);
    expect(
      idleMinutesOf({ idleLogoutMinutes: 240, accountIdleLogoutMinutes: 30 }),
    ).toBe(30);
    expect(
      idleMinutesOf({ idleLogoutMinutes: 15, accountIdleLogoutMinutes: 60 }),
    ).toBe(15);
    // an invited person with no choice of their own follows the account's rule…
    expect(idleMinutesOf({ accountIdleLogoutMinutes: 30, actor: {} })).toBe(30);
    // …and may be stricter for themselves, never looser
    expect(
      idleMinutesOf({
        accountIdleLogoutMinutes: 30,
        actor: { idleLogoutMinutes: 15 },
      }),
    ).toBe(15);
    expect(
      idleMinutesOf({
        accountIdleLogoutMinutes: 30,
        actor: { idleLogoutMinutes: 240 },
      }),
    ).toBe(30);
    // the owner's OWN choice is never the invited person's
    expect(idleMinutesOf({ idleLogoutMinutes: 30, actor: {} })).toBe(0);
  });
});

describe("REQ-1226 the server's rule", () => {
  const now = 1_800_000_000_000;
  test("idle for the limit or longer is expired; a second less is not", () => {
    expect(idleExpired({ minutes: 30, lastSeenAt: now - 30 * MIN, now })).toBe(true);
    expect(idleExpired({ minutes: 30, lastSeenAt: now - 2 * 60 * MIN, now })).toBe(true);
    expect(idleExpired({ minutes: 30, lastSeenAt: now - 30 * MIN + 1000, now })).toBe(false);
    expect(idleExpired({ minutes: 60, lastSeenAt: now - 31 * MIN, now })).toBe(false);
  });

  test("Never expires no one; a session never seen yet is not expired", () => {
    expect(idleExpired({ minutes: 0, lastSeenAt: now - 9999 * MIN, now })).toBe(false);
    expect(idleExpired({ minutes: 30, lastSeenAt: null, now })).toBe(false);
    expect(idleExpired({ minutes: 30, now })).toBe(false);
  });

  test("a live session's stamp is rewritten at most once a minute", () => {
    expect(IDLE_TOUCH_EVERY_MS).toBe(60_000);
  });
});

describe("REQ-1226 wiring", () => {
  test("every request checks the limit, and a session that idled out says so", () => {
    const src = read("backend/src/users/domain/coordinators/require-user/mod.ts");
    expect(src).toMatch(/idleExpired\(/);
    expect(src).toMatch(/class IdleTimeoutError extends UnauthorizedError/);
    expect(src).toMatch(/expireIdle\(/);
  });

  test("the landing route sends an idled-out visitor to the login page with the notice", () => {
    const src = read("front-end/routes/index.tsx");
    expect(src).toMatch(/\/login\?idle=1/);
  });

  test("Settings has the owner's rule for the whole account, in both languages", () => {
    const src = read("front-end/islands/SettingsPage.tsx");
    expect(src).toMatch(/settings-idle-account/);
    expect(src).toMatch(/accountIdleLogoutMinutes/);
    for (const lang of ["en", "es"]) {
      const dict = JSON.parse(read(`lang/${lang}.json`));
      for (
        const key of [
          "settings.idleAccount",
          "settings.idleAccountHint",
          "settings.idleAccountEach",
          "settings.idleAccountRule",
        ]
      ) {
        expect(typeof dict[key]).toBe("string");
      }
    }
  });
});
